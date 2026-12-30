// Aldana ↔ proveedor: gestión de una Orden de Compra por WhatsApp.
// -----------------------------------------------------------------------------
// El módulo guarda los "senders" que le inyecta whatsapp.js (configurar()), así el webhook
// (mensaje entrante del proveedor) y el botón de la OC (saliente) usan la misma infraestructura
// de WhatsApp sin depender del orden en que se registran las rutas.
//
// Reglas del flujo (las que pidió el usuario):
//  - Aldana pide PRECIO y DISPONIBILIDAD al proveedor.
//  - NUNCA le dice el precio de referencia; lo usa solo para medir si está más caro o igual.
//  - Si el proveedor pregunta para cuándo lo necesita, puede decir la fecha preferente.
//  - Cuando cierra (precio + disponibilidad), avisa a compras (Laura) el precio y la
//    disponibilidad acordados, aclarando si hay variación respecto de lo esperado.
//  - Sin el visto bueno de Laura, Aldana NO avanza con ese proveedor.
//  - Con el visto bueno, pide la factura y envía la OC.

const { ordenCompraPdf } = require("./ordenCompraPdf");

let D = null; // deps inyectadas por whatsapp.js: { db, enviarTexto, enviarDocumento, enviarPlantilla, guardarMensaje, asegurarConversacion, crearNotificacion, modelo }
function configurar(deps) { D = { ...D, ...deps }; }
// Acciones de OC inyectadas por ordenesCompra.js: { db, crearOC, buscarProveedores, buscarMaterias }.
// Permiten que Francisco, en el chat con el equipo, cree OCs y resuelva proveedor/materias.
let ACC = null;
function configurarAcciones(deps) { ACC = { ...ACC, ...deps }; }
function listo() { return !!(D && D.enviarTexto); }
// Dispara, desde el panel, la misma respuesta que ante un mensaje real (Francisco contesta al último
// mensaje de la conversación). Lo usa el botón "Responder ahora" para no depender de que la persona reescriba.
async function forzarRespuesta(convId) { if (D.responder) await D.responder(convId); }

const soloDig = (s) => String(s || "").replace(/\D/g, "");
const ult10 = (s) => soloDig(s).slice(-10);

async function asegurarOCAldana(db) {
  for (const col of [
    "ADD COLUMN aldana_resumen TEXT NULL",
    "ADD COLUMN precio_variacion VARCHAR(40) NULL",
    "ADD COLUMN factura_pedida_en DATETIME NULL",
  ]) {
    try { await db.query(`ALTER TABLE ordenes_compra ${col}`); } catch { /* ya existe */ }
  }
  // Equipo de compras: jefes/colegas a los que Francisco atiende como parte del mismo equipo
  // (no como proveedores). Lo gestiona un admin desde el panel de Órdenes de Compra.
  await db.query(`CREATE TABLE IF NOT EXISTS oc_equipo (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(160) NOT NULL,
    telefono VARCHAR(32) NOT NULL,
    creado_por INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

  // Reset de una sola vez: Francisco olvida el historial previo de TODAS las conversaciones de compras
  // que ya existían (lo que estos números hablaron antes, p. ej. con Aldana como ventas). No se repite:
  // queda marcado en `reglas`. Solo se corre el reset si el UPDATE no falla, para poder reintentar.
  await db.query("CREATE TABLE IF NOT EXISTS reglas (clave VARCHAR(100) PRIMARY KEY, valor TEXT NULL)").catch(() => {});
  const [hecho] = await db.query("SELECT 1 FROM reglas WHERE clave = 'oc_reset_historial_v1'").catch(() => [[]]);
  if (!hecho || !hecho.length) {
    try {
      await db.query("UPDATE wa_conversaciones SET linea_desde = NOW() WHERE linea = 'COMPRAS' AND linea_desde IS NULL");
      await db.query("INSERT INTO reglas (clave, valor) VALUES ('oc_reset_historial_v1', '1') ON DUPLICATE KEY UPDATE valor = valor");
    } catch (e) { console.warn("[OC] reset historial pendiente:", e.message); }
  }
}

// ¿Este teléfono es de un integrante del equipo de compras (jefe/colega)? Match por últimos 10 dígitos.
async function jefeDeTelefono(db, telefono) {
  const t = ult10(telefono);
  if (t.length < 8) return null;
  const [rows] = await db.query("SELECT * FROM oc_equipo");
  return rows.find((j) => ult10(j.telefono) === t) || null;
}

// Estado actual de las compras, para que Francisco pueda informar al equipo con datos reales.
async function resumenOCs(db) {
  const [rows] = await db.query(
    "SELECT numero, estado, proveedor_nombre, total_referencia, precio_acordado FROM ordenes_compra WHERE estado NOT IN ('CANCELADA','ENVIADA') ORDER BY id DESC LIMIT 20",
  );
  if (!rows.length) return "";
  return rows
    .map((o) => {
      const monto = o.precio_acordado != null
        ? ` — acordado $${Number(o.precio_acordado).toLocaleString("es-AR")}`
        : o.total_referencia != null ? ` — referencia $${Number(o.total_referencia).toLocaleString("es-AR")}` : "";
      return `• ${o.numero} — ${o.proveedor_nombre || "sin proveedor"} — ${o.estado}${monto}`;
    })
    .join("\n");
}

// Estados en los que Aldana está hablando con el proveedor por esta OC.
const ESTADOS_ACTIVOS = ["NEGOCIANDO", "ACORDADO", "APROBADA", "FACTURA"];

// ¿Este teléfono es un proveedor con una OC en gestión? Devuelve la OC (la más reciente).
async function ocActivaDeTelefono(db, telefono) {
  const t = ult10(telefono);
  if (t.length < 8) return null;
  const [rows] = await db.query(
    `SELECT * FROM ordenes_compra WHERE estado IN (?,?,?,?) AND proveedor_telefono IS NOT NULL ORDER BY aldana_en DESC, id DESC`,
    ESTADOS_ACTIVOS,
  );
  return rows.find((o) => ult10(o.proveedor_telefono) === t) || null;
}

async function itemsDe(db, ocId) {
  const [items] = await db.query("SELECT codigo, nombre, unidad, cantidad, precio_unitario FROM orden_compra_items WHERE oc_id = ? ORDER BY id ASC", [ocId]);
  return items;
}
function listaItemsTexto(items) {
  return items.map((i) => `• ${Number(i.cantidad)} ${i.unidad || "u"} de ${i.nombre} (${i.codigo})`).join("\n");
}
function fechaTexto(f) {
  if (!f) return "a convenir";
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? "a convenir" : d.toLocaleDateString("es-AR");
}

// -------- Cerebro de Francisco (compras) con el proveedor --------
function cerebroProveedor(oc, items, { instruccion } = {}) {
  const fecha = fechaTexto(oc.fecha_preferente);
  const acordado = oc.estado === "ACORDADO" || oc.estado === "APROBADA" || oc.estado === "FACTURA";
  const estadoTxt = acordado
    ? `Ya hay un acuerdo tentativo con este proveedor: precio ${oc.precio_acordado != null ? "$" + Number(oc.precio_acordado).toLocaleString("es-AR") : "(sin definir)"}, disponibilidad "${oc.disponibilidad_acordada || "(sin definir)"}". El equipo de compras lo está por aprobar. Podés aclarar o precisar detalles si te preguntan o si el equipo te lo pide (por ejemplo, un día exacto de entrega), pero NO confirmes la compra ni avances vos: eso lo decide el equipo.`
    : `Todavía estás juntando datos: te falta conseguir el PRECIO y/o la DISPONIBILIDAD de este proveedor para esta compra.`;

  return `Sos Francisco, agente de inteligencia artificial del área de compras de Conoflex (fábrica argentina de productos de seguridad vial). Le escribís por WhatsApp a un PROVEEDOR. Cuando te presentás, decí que sos un agente de IA de compras de Conoflex (con naturalidad, una sola vez, no lo repitas en cada mensaje).

CÓMO HABLÁS:
- Español rioplatense (vos), natural y humano, como un comprador con experiencia. Profesional y cordial, pero NO acartonado ni robótico.
- Mensajes cortos y directos. Nada de párrafos largos ni listas enormes.
- No agradezcas en cada mensaje: un "gracias" cae bien de vez en cuando, pero repetirlo todo el tiempo suena falso. Variá, sé genuino.
- Nunca tomes confianza de más ni faltes el respeto. Trato de usted no hace falta (acá se usa el "vos"), pero siempre con respeto y profesionalismo.

SITUACIÓN DE ESTA COMPRA:
${estadoTxt}

Materiales:
${listaItemsTexto(items)}
Fecha preferente de entrega: ${fecha}.

REGLAS IMPORTANTES:
- NUNCA le digas al proveedor tu precio de referencia ni un precio objetivo, ni des a entender si su precio te parece caro o barato (salvo que el equipo te pida explícitamente transmitir algo así). Solo PEDÍS su precio.
- Si pregunta para cuándo lo necesitás, podés decirle la fecha preferente (${fecha}).
- No cierres ni confirmes la compra vos: la aprueba el equipo. Si te apuran, decí que lo estás viendo internamente.
- Si pide algo que no sabés o se pone difícil (condiciones raras, reclamos, pagos), marcá derivar=true.
- Cuando ya tengas PRECIO y DISPONIBILIDAD, marcá cerrado=true y cargá precio_ofrecido (número total, en pesos, sin símbolos) y disponibilidad (texto corto).

CUÁNDO NO RESPONDER CON TEXTO:
- Si el último mensaje del proveedor es solo un "dale", "ok", "perfecto", "te espero", "bárbaro" o similar, que NO pide ni aporta nada nuevo, NO le escribas otro mensaje: dejá respuesta vacía y poné reaccion="👍" (reaccionás al mensaje con una manito). Escribir de más cansa.
- Si el mensaje sí aporta o pide algo (un precio, una fecha, una pregunta), respondé con texto normal.
${instruccion ? `\nINSTRUCCIÓN PUNTUAL DEL EQUIPO DE COMPRAS (seguila ahora, es lo que tenés que transmitirle al proveedor en tu próximo mensaje):\n"${instruccion}"\nTraducila a un mensaje natural y cordial de Francisco. Si es un rechazo o una objeción (precio alto, disponibilidad insuficiente), decilo con tacto, sin cerrar la puerta.` : ""}

Respondé SIEMPRE llamando a la herramienta responder_proveedor.`;
}

const TOOL = {
  name: "responder_proveedor",
  description: "Arma la respuesta de Francisco para el proveedor y marca el estado de la gestión.",
  input_schema: {
    type: "object",
    properties: {
      respuesta: { type: ["string", "null"], description: "El texto para el proveedor (WhatsApp). Dejalo vacío/null si solo corresponde reaccionar con un emoji." },
      reaccion: { type: ["string", "null"], description: "Emoji para reaccionar al último mensaje del proveedor (ej. \"👍\") cuando NO hace falta responder con texto. null si vas a responder con texto." },
      precio_ofrecido: { type: ["number", "null"], description: "Precio total que ofreció el proveedor, en pesos, sin símbolos. null si todavía no lo dio." },
      disponibilidad: { type: ["string", "null"], description: "Disponibilidad o plazo que dio el proveedor. null si todavía no lo dio." },
      cerrado: { type: "boolean", description: "true cuando ya conseguiste precio Y disponibilidad." },
      derivar: { type: "boolean", description: "true si conviene que una persona tome la conversación." },
    },
    required: [],
  },
};

// Normaliza para Anthropic: empieza con user y junta turnos consecutivos del mismo rol.
function aMensajesIA(contents) {
  const out = [];
  for (const c of contents) {
    if (!out.length && c.role !== "user") continue; // descartamos un assistant inicial
    const last = out[out.length - 1];
    if (last && last.role === c.role) last.content[0].text += "\n" + c.text;
    else out.push({ role: c.role, content: [{ type: "text", text: c.text }] });
  }
  return out;
}

async function llamarIA(sistema, contents) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Falta ANTHROPIC_API_KEY");
  const messages = aMensajesIA(contents);
  if (!messages.length) return { respuesta: null, reaccion: null, cerrado: false, derivar: false };
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: D.modelo || "claude-sonnet-4-5", max_tokens: 1024, system: sistema, messages, tools: [TOOL], tool_choice: { type: "auto" } }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`IA ${res.status}`);
  const data = await res.json();
  const uso = (data?.content || []).find((b) => b.type === "tool_use" && b.name === "responder_proveedor");
  if (uso?.input) return uso.input;
  const txt = (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
  return { respuesta: txt || "Perdón, ¿me repetís?", reaccion: null, precio_ofrecido: null, disponibilidad: null, cerrado: false, derivar: false };
}

// Respuesta de texto simple (sin la herramienta de proveedor): para el chat interno con el equipo.
async function llamarIATexto(sistema, contents) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Falta ANTHROPIC_API_KEY");
  const messages = aMensajesIA(contents);
  if (!messages.length) return "";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: D.modelo || "claude-sonnet-4-5", max_tokens: 1024, system: sistema, messages }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`IA ${res.status}`);
  const data = await res.json();
  return (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
}

// Llamada con herramientas (para que Francisco ejecute acciones). Devuelve {tool:{name,input}} o {texto}.
async function llamarIAConHerramientas(sistema, contents, tools) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Falta ANTHROPIC_API_KEY");
  const messages = aMensajesIA(contents);
  if (!messages.length) return { texto: "" };
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: D.modelo || "claude-sonnet-4-5", max_tokens: 1024, system: sistema, messages, tools, tool_choice: { type: "auto" } }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`IA ${res.status}`);
  const data = await res.json();
  const uso = (data?.content || []).find((b) => b.type === "tool_use");
  if (uso) return { tool: { name: uso.name, input: uso.input || {} } };
  const texto = (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
  return { texto };
}

async function ocPorNumero(db, numero) {
  const n = String(numero || "").trim().toUpperCase();
  if (!n) return null;
  const [[o]] = await db.query("SELECT * FROM ordenes_compra WHERE UPPER(numero) = ? LIMIT 1", [n]);
  return o || null;
}

function variacion(ofrecido, referencia) {
  if (!ofrecido || !referencia) return null;
  const d = (ofrecido - referencia) / referencia;
  if (Math.abs(d) < 0.02) return "igual a lo esperado";
  return `${d > 0 ? "+" : ""}${Math.round(d * 100)}% vs. lo esperado`;
}

// Convierte el historial de wa_mensajes a mensajes para la IA (IN = proveedor, OUT = Aldana).
function historial(mensajes) {
  const out = [];
  for (const m of mensajes) {
    const texto = (m.texto || "").trim();
    if (!texto || texto === "…") continue;
    out.push({ role: m.direccion === "IN" ? "user" : "assistant", text: texto });
  }
  if (!out.length || out[out.length - 1].role !== "user") return out; // solo respondemos si lo último es del proveedor
  return out;
}

// -------- Entrante: el proveedor escribió --------
async function responderProveedor(oc, conv, mensajes) {
  if (!listo()) return;
  const { db } = D;
  const contents = historial(mensajes);
  if (!contents.length) return;
  const items = await itemsDe(db, oc.id);
  let r;
  try { r = await llamarIA(cerebroProveedor(oc, items), contents); }
  catch (e) { console.error("[OC-Aldana] IA:", e.message); return; }

  // Si no hace falta texto (un "dale", "te espero"…), Aldana solo reacciona con una manito.
  const texto = (r.respuesta || "").trim();
  if (!texto && r.reaccion) { await reaccionar(conv, r.reaccion); }
  else if (texto) { await enviar(conv, texto); }

  if (r.derivar) {
    await avisarCompras(db, oc, { tipo: "OC_PROVEEDOR", titulo: `Proveedor necesita atención · ${oc.numero}`, texto: `${oc.proveedor_nombre}: la conversación necesita que la tome una persona.` });
    return;
  }

  // ¿Cerró con precio y disponibilidad? → ACORDADO. Avisamos a compras solo en el primer cierre
  // o si cambió el precio/disponibilidad respecto de lo que ya estaba guardado.
  if (r.cerrado && r.precio_ofrecido && r.disponibilidad) {
    const precio = Number(r.precio_ofrecido);
    const dispo = String(r.disponibilidad).slice(0, 255);
    const cambio = oc.estado !== "ACORDADO" || Number(oc.precio_acordado) !== precio || (oc.disponibilidad_acordada || "") !== dispo;
    const varTxt = variacion(precio, oc.total_referencia != null ? Number(oc.total_referencia) : null);
    const resumen = `Precio: $${precio.toLocaleString("es-AR")} · Disponibilidad: ${dispo}${varTxt ? ` · ${varTxt}` : ""}`;
    await db.query(
      "UPDATE ordenes_compra SET estado = 'ACORDADO', precio_acordado = ?, disponibilidad_acordada = ?, precio_variacion = ?, aldana_resumen = ? WHERE id = ?",
      [precio, dispo, varTxt, resumen, oc.id],
    );
    if (cambio) {
      await avisarCompras(db, oc, { tipo: "OC_ACUERDO", titulo: `Acuerdo listo para aprobar · ${oc.numero}`, texto: `${oc.proveedor_nombre} — ${resumen}. Revisalo y dale el visto bueno.` });
    }
  }
}

// -------- Francisco con el equipo de compras (colega/jefe), no con un proveedor --------

// Herramientas que Francisco puede ejecutar cuando habla con el equipo. Solo se ofrecen si
// ordenesCompra.js inyectó las acciones (configurarAcciones).
const HERRAMIENTAS_COLEGA = [
  {
    name: "arrancar_gestion",
    description: "Arranca la gestión con el proveedor de una OC existente: le escribe por WhatsApp pidiendo precio y disponibilidad. Solo sirve para OCs en estado BORRADOR.",
    input_schema: { type: "object", properties: { numero: { type: "string", description: "Número de la OC, ej: CONO-00012" } }, required: ["numero"] },
  },
  {
    name: "instruir_proveedor",
    description: "Le transmite una indicación puntual al proveedor de una OC que ya está en gestión (NEGOCIANDO o ACORDADO). Ej: pedir fecha exacta de entrega, o rechazar cordialmente por precio.",
    input_schema: { type: "object", properties: { numero: { type: "string" }, instruccion: { type: "string", description: "Qué transmitirle al proveedor." } }, required: ["numero", "instruccion"] },
  },
  {
    name: "crear_oc",
    description: "Crea una nueva orden de compra en estado borrador. Antes de llamar esto, resolvé con la persona el proveedor, los materiales y las cantidades.",
    input_schema: {
      type: "object",
      properties: {
        empresa: { type: "string", enum: ["CONOPLAS", "SERENPLAS"], description: "Empresa emisora." },
        proveedor: { type: "string", description: "Nombre del proveedor (se busca por nombre)." },
        items: { type: "array", description: "Materiales con su cantidad.", items: { type: "object", properties: { material: { type: "string", description: "Código o nombre de la materia prima." }, cantidad: { type: "number" } }, required: ["material", "cantidad"] } },
        fecha_preferente: { type: "string", description: "Fecha de entrega AAAA-MM-DD (opcional)." },
      },
      required: ["empresa", "proveedor", "items"],
    },
  },
];

function cerebroColega(jefe, resumen, puedeAcciones) {
  const bloqueAcciones = puedeAcciones
    ? `PODÉS EJECUTAR ACCIONES (tenés herramientas para esto), SIEMPRE confirmando primero:
- arrancar_gestion: que una OC existente "entre en acción" (pedir precio y disponibilidad al proveedor).
- instruir_proveedor: transmitirle algo al proveedor de una OC en gestión.
- crear_oc: crear una OC nueva (empresa Conoplas o Serenplas, proveedor, materiales con cantidades).

REGLA DE ORO DE LAS ACCIONES: NUNCA llames una herramienta hasta que la persona confirme explícitamente en su ÚLTIMO mensaje. Primero resumí en texto qué vas a hacer (para una OC nueva: empresa, proveedor, y cada material con su cantidad) y pedí un "dale". Recién cuando el último mensaje sea una confirmación clara ("dale", "sí", "hacelo", "confirmo"), ejecutás. Si falta un dato, pedilo; no inventes proveedores, materiales ni cantidades.

CANTIDADES: trabajá SIEMPRE en kilos. Si te hablan en toneladas, convertí vos (1 tonelada = 1.000 kg) y usá los kilos. Nunca cargues ni preguntes en toneladas: "5 toneladas" son 5.000 kg, sin repreguntar. Mostrá la cantidad en kg en tu resumen.

MATERIAS PRIMAS: cuando pidas crear una OC, el sistema busca la materia prima más parecida. Si te propone una con su CÓDIGO (ej. "¿uso ABC123?") y la persona confirma, en el próximo crear_oc pasá ese CÓDIGO exacto como material (no el nombre que había dicho la persona), así se encuentra sin vueltas.`
    : `Por ahora NO podés crear ni modificar OCs vos mismo desde este chat: si te lo piden, decí que se gestiona desde el panel de Órdenes de Compra.`;
  return `Sos Francisco, agente de inteligencia artificial del equipo de COMPRAS de Conoflex (fábrica argentina de productos de seguridad vial). Estás hablando por WhatsApp con ${jefe.nombre || "un integrante del equipo de compras"}, que es parte de tu MISMO equipo (un colega/jefe de compras), NO un proveedor.

CÓMO HABLÁS con el equipo:
- Como un compañero de equipo de confianza. Español rioplatense (vos), natural, directo y colaborativo.
- Hablás con libertad de las compras, proveedores, órdenes de compra, precios y estados: es información interna, estás del mismo lado. Podés mencionar el precio de referencia interno si te lo piden.
- Mensajes cortos y claros. Si te piden un dato puntual, das ese dato.
- Nunca trates a esta persona como proveedor ni uses el tono comercial de "pedir precio".

ESTADO ACTUAL DE LAS COMPRAS:
${resumen || "No hay órdenes de compra activas en este momento."}

${bloqueAcciones}

Si no sabés algo o se va de tu alcance, decilo con naturalidad. Respondé directo y como un compañero, sin presentarte como si fuera un desconocido.`;
}

async function responderColega(jefe, conv, mensajes) {
  if (!listo()) return;
  const { db } = D;
  const contents = historial(mensajes);
  if (!contents.length) return;
  const puedeAcciones = !!(ACC && ACC.crearOC);
  let r;
  try { r = await llamarIAConHerramientas(cerebroColega(jefe, await resumenOCs(db), puedeAcciones), contents, puedeAcciones ? HERRAMIENTAS_COLEGA : []); }
  catch (e) { console.error("[OC-Francisco colega] IA:", e.message); return; }
  if (r.tool) {
    let msg;
    try { msg = await ejecutarAccionColega(r.tool.name, r.tool.input, jefe); }
    catch (e) { msg = `Uy, no pude hacerlo: ${e.message}`; }
    if (msg) await enviar(conv, msg);
    return;
  }
  if (r.texto) await enviar(conv, r.texto);
}

// Ejecuta la acción que pidió Francisco (ya confirmada por la persona). Devuelve el texto a enviarle.
async function ejecutarAccionColega(nombre, input, jefe) {
  const { db } = D;
  if (nombre === "arrancar_gestion") {
    const oc = await ocPorNumero(db, input.numero);
    if (!oc) return `No encontré la OC ${input.numero}.`;
    if (!["BORRADOR", "NEGOCIANDO"].includes(oc.estado)) return `La OC ${oc.numero} está en ${oc.estado}, no corresponde arrancar la gestión.`;
    if (!oc.proveedor_telefono) return `La OC ${oc.numero} no tiene el WhatsApp del proveedor cargado.`;
    await iniciarGestion(oc.id);
    return `Listo, le escribí a ${oc.proveedor_nombre} por la OC ${oc.numero} pidiéndole precio y disponibilidad.`;
  }
  if (nombre === "instruir_proveedor") {
    const oc = await ocPorNumero(db, input.numero);
    if (!oc) return `No encontré la OC ${input.numero}.`;
    const r = await instruir(oc.id, input.instruccion).catch((e) => ({ error: e.message }));
    if (r?.error) return `No pude transmitírselo: ${r.error}`;
    return `Listo, se lo transmití a ${oc.proveedor_nombre}.`;
  }
  if (nombre === "crear_oc") {
    if (!(ACC && ACC.crearOC)) return "Ahora mismo no tengo habilitado crear OCs.";
    const provs = await ACC.buscarProveedores(db, input.proveedor);
    if (!provs.length) return `No encontré ningún proveedor que se llame "${input.proveedor}". ¿Me lo pasás como está cargado en Proveedores?`;
    if (provs.length > 1) return `Hay varios proveedores parecidos a "${input.proveedor}": ${provs.map((p) => p.nombre).join(", ")}. ¿Cuál es?`;
    const prov = provs[0];
    const items = [];
    for (const it of input.items || []) {
      const ms = await ACC.buscarMaterias(db, it.material);
      if (!ms.length) return `No encontré ninguna materia prima parecida a "${it.material}". ¿Me pasás el código exacto?`;
      const exacta = ms.find((m) => m.exacto);
      if (!exacta) {
        // No hay match exacto: propongo la más parecida (con su código) y pido confirmar.
        const top = ms.slice(0, 3);
        const otras = top.slice(1).map((m) => `${m.codigo} (${m.nombre})`).join(" · ");
        return `No tengo "${it.material}" tal cual. La más parecida es *${top[0].codigo}* — ${top[0].nombre}${otras ? `. También están: ${otras}` : ""}. ¿Uso ${top[0].codigo}? Confirmame o decime cuál.`;
      }
      if (!(Number(it.cantidad) > 0)) return `¿Qué cantidad de ${exacta.nombre} querés?`;
      items.push({ materia_prima_id: exacta.id, cantidad: Number(it.cantidad) });
    }
    const oc = await ACC.crearOC(db, { empresa: input.empresa, proveedor_id: prov.id, items, fecha_preferente: input.fecha_preferente, creado_por: `Francisco (pedido de ${jefe.nombre || "compras"})` });
    const det = oc.items.map((f) => `${f.cantidad} ${f.unidad || "u"} de ${f.nombre}`).join(", ");
    return `Listo, creé la OC ${oc.numero} para ${oc.proveedor_nombre} (${det}). Quedó en borrador en el panel; cuando quieras le decís que entre en acción.`;
  }
  return "No reconocí esa acción.";
}

// -------- Instrucción puntual del equipo: Aldana le transmite algo al proveedor --------
async function instruir(ocId, instruccion) {
  if (!listo()) throw new Error("WhatsApp no está configurado.");
  if (!instruccion || !String(instruccion).trim()) throw new Error("Escribí qué querés pedirle a Aldana.");
  const { db } = D;
  const [[oc]] = await db.query("SELECT * FROM ordenes_compra WHERE id = ?", [ocId]);
  if (!oc) throw new Error("No existe la OC.");
  if (!oc.proveedor_telefono) throw new Error("El proveedor no tiene WhatsApp cargado.");
  const conv = await D.asegurarConversacion(oc.proveedor_telefono, oc.proveedor_nombre);
  const [mensajes] = await db.query("SELECT id, direccion, tipo, texto FROM (SELECT id, direccion, tipo, texto FROM wa_mensajes WHERE conversacion_id = ? AND error IS NULL AND (? IS NULL OR created_at >= ?) ORDER BY id DESC LIMIT 30) t ORDER BY id", [conv.id, conv.linea_desde, conv.linea_desde]);
  const contents = historial(mensajes);
  // Le sumamos la instrucción como último turno del equipo para que Aldana la ejecute ahora.
  contents.push({ role: "user", text: `[Indicación interna del equipo de compras, no es el proveedor: ${String(instruccion).trim()}]` });
  const items = await itemsDe(db, oc.id);
  const r = await llamarIA(cerebroProveedor(oc, items, { instruccion: String(instruccion).trim() }), contents);
  const texto = (r.respuesta || "").trim();
  if (texto) await enviar(conv, texto);
  return { ok: true, enviado: texto || null };
}

// -------- Saliente: "Aldana entra en acción" --------
async function iniciarGestion(ocId) {
  if (!listo()) throw new Error("WhatsApp no está configurado.");
  const { db } = D;
  const [[oc]] = await db.query("SELECT * FROM ordenes_compra WHERE id = ?", [ocId]);
  if (!oc) throw new Error("No existe la OC.");
  if (!oc.proveedor_telefono) throw new Error("El proveedor no tiene WhatsApp cargado.");
  const items = await itemsDe(db, ocId);
  const conv = await D.asegurarConversacion(oc.proveedor_telefono, oc.proveedor_nombre);

  const saludo = oc.proveedor_contacto ? `Hola ${oc.proveedor_contacto}, ¿cómo va?` : "Hola, ¿cómo va?";
  const texto = `${saludo} Soy Francisco, agente de IA del área de compras de Conoflex. Necesitamos cotizar esto:\n${listaItemsTexto(items)}\n¿Me pasás precio y disponibilidad?`;

  // Primero intentamos la plantilla aprobada (para abrir la conversación aunque el proveedor no
  // haya escrito en las últimas 24 h). Si no está, mandamos texto (sirve si la ventana está abierta).
  let via = "texto";
  const plantilla = process.env.WHATSAPP_PLANTILLA_OC;
  if (plantilla && D.enviarPlantilla) {
    try {
      await D.enviarPlantilla(oc.proveedor_telefono, { plantilla, variables: [oc.proveedor_contacto || oc.proveedor_nombre || "", listaItemsTexto(items), fechaTexto(oc.fecha_preferente)] });
      via = "plantilla";
    } catch (e) { console.warn("[OC-Aldana] plantilla falló, pruebo texto:", e.message); }
  }
  if (via === "texto") await D.enviarTexto(oc.proveedor_telefono, texto);
  await guardar(conv, texto);
  await db.query("UPDATE ordenes_compra SET estado = 'NEGOCIANDO', aldana_en = NOW() WHERE id = ?", [ocId]);
  return { ok: true, via };
}

// -------- Después del visto bueno de Laura: pedir factura y mandar la OC --------
async function pedirFactura(ocId) {
  if (!listo()) return { ok: false };
  const { db } = D;
  const [[oc]] = await db.query("SELECT * FROM ordenes_compra WHERE id = ?", [ocId]);
  if (!oc || !oc.proveedor_telefono) return { ok: false };
  oc.empresa_nombre = oc.empresa === "SERENPLAS" ? "Serenplas" : oc.empresa === "CONOPLAS" ? "Conoplas" : oc.empresa;
  const items = await itemsDe(db, ocId);
  const conv = await D.asegurarConversacion(oc.proveedor_telefono, oc.proveedor_nombre);

  // 1) Adjuntar la orden de compra en PDF (de verdad, no solo decir "te la pasamos").
  let adjunto = false;
  if (D.enviarDocumento) {
    try {
      const pdf = ordenCompraPdf({ oc, items });
      await D.enviarDocumento(oc.proveedor_telefono, pdf);
      await guardar(conv, `📎 Orden de compra ${oc.numero} (PDF)`);
      adjunto = true;
    } catch (e) { console.error("[OC-Aldana] enviar OC PDF:", e.message); }
  }

  // 2) Confirmar y pedir la factura.
  const texto = adjunto
    ? `¡Perfecto! Confirmamos la compra ✅\nAcá va la orden de compra ${oc.numero} 👆\nCuando puedas, mandanos la *factura* así avanzamos. ¡Gracias!`
    : `¡Perfecto! Confirmamos la compra ✅\nOrden de compra ${oc.numero}. Cuando puedas, mandanos la *factura* así avanzamos. ¡Gracias!`;
  await D.enviarTexto(oc.proveedor_telefono, texto);
  await guardar(conv, texto);
  await db.query("UPDATE ordenes_compra SET estado = 'FACTURA', factura_pedida_en = NOW() WHERE id = ?", [ocId]);
  return { ok: true, adjunto };
}

// -------- helpers de envío + log --------
async function enviar(conv, texto) {
  try { await D.enviarTexto(conv.telefono, texto); } catch (e) { console.error("[OC-Aldana] enviar:", e.message); }
  await guardar(conv, texto);
}
async function guardar(conv, texto) {
  try {
    if (D.guardarMensaje) await D.guardarMensaje(conv.id, { waId: null, direccion: "OUT", autor: "ALDANA", tipo: "text", texto });
  } catch { /* */ }
}
// Reacciona (👍) al último mensaje entrante del proveedor, en vez de escribir otro mensaje.
async function reaccionar(conv, emoji) {
  try {
    const [[m]] = await D.db.query("SELECT wa_id FROM wa_mensajes WHERE conversacion_id = ? AND direccion = 'IN' AND wa_id IS NOT NULL ORDER BY id DESC LIMIT 1", [conv.id]);
    if (m && m.wa_id && D.enviarReaccion) await D.enviarReaccion(conv.telefono, m.wa_id, emoji || "👍");
  } catch (e) { console.error("[OC-Aldana] reaccion:", e.message); }
}
async function avisarCompras(db, oc, { tipo, titulo, texto }) {
  try {
    await D.crearNotificacion(db, { tipo, titulo, texto, ruta: "/ordenes-compra", roles: await rolesCompras(db), push: true });
  } catch { /* */ }
}
async function rolesCompras(db) {
  try {
    const [r] = await db.query("SELECT DISTINCT rol_nombre FROM permisos_roles WHERE modulo_id IN ('ordenes-compra','*')");
    const roles = r.map((x) => x.rol_nombre);
    return roles.includes("ADMIN") ? roles : ["ADMIN", ...roles];
  } catch { return ["ADMIN"]; }
}

module.exports = { configurar, configurarAcciones, asegurarOCAldana, ocActivaDeTelefono, responderProveedor, iniciarGestion, pedirFactura, instruir, jefeDeTelefono, responderColega, forzarRespuesta };
