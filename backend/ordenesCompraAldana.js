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
function listo() { return !!(D && D.enviarTexto); }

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

// -------- Cerebro de Aldana con el proveedor --------
function cerebroProveedor(oc, items) {
  const fecha = fechaTexto(oc.fecha_preferente);
  return `Sos Aldana, del departamento de compras de Conoflex (fábrica argentina de productos de seguridad vial). Estás escribiéndole por WhatsApp a un PROVEEDOR para una compra. Hablás en español rioplatense (vos), con mensajes cortos, claros y amables. Nada de párrafos largos ni listas eternas.

TU OBJETIVO: conseguir dos cosas de este proveedor, para esta orden de compra:
1) El PRECIO de los materiales.
2) La DISPONIBILIDAD / plazo de entrega.

Materiales de esta compra:
${listaItemsTexto(items)}

Fecha preferente de entrega: ${fecha}.

REGLAS IMPORTANTES:
- NUNCA le digas al proveedor ningún precio de referencia, ni un precio objetivo, ni lo que pagás hoy, ni des a entender si su precio te parece caro o barato. El precio que vos manejás es información interna tuya. Solo PEDÍS su precio.
- Si el proveedor pregunta para cuándo lo necesitás, podés decirle la fecha preferente de entrega (${fecha}).
- No cierres la compra ni confirmes la orden: vos juntás precio y disponibilidad. La compra la aprueba después alguien del equipo. Si el proveedor te apura para cerrar, decí que lo pasás a confirmar internamente.
- Si el proveedor pide algo que no sabés o se pone difícil (condiciones raras, reclamos, temas de pago), marcá derivar=true para que lo tome una persona.
- Cuando ya tengas PRECIO y DISPONIBILIDAD, marcá cerrado=true y cargá precio_ofrecido (número total que te pasó, en pesos, sin símbolos) y disponibilidad (texto corto, ej. "entrega en 7 días", "en stock").

Respondé SIEMPRE llamando a la herramienta responder_proveedor.`;
}

const TOOL = {
  name: "responder_proveedor",
  description: "Arma la respuesta de Aldana para el proveedor y marca el estado de la gestión.",
  input_schema: {
    type: "object",
    properties: {
      respuesta: { type: "string", description: "El texto para el proveedor (WhatsApp)." },
      precio_ofrecido: { type: ["number", "null"], description: "Precio total que ofreció el proveedor, en pesos, sin símbolos. null si todavía no lo dio." },
      disponibilidad: { type: ["string", "null"], description: "Disponibilidad o plazo que dio el proveedor. null si todavía no lo dio." },
      cerrado: { type: "boolean", description: "true cuando ya conseguiste precio Y disponibilidad." },
      derivar: { type: "boolean", description: "true si conviene que una persona tome la conversación." },
    },
    required: ["respuesta"],
  },
};

async function llamarIA(sistema, contents) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Falta ANTHROPIC_API_KEY");
  const messages = contents.map((c) => ({ role: c.role, content: [{ type: "text", text: c.text }] }));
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
  return { respuesta: txt || "Perdón, ¿me repetís?", precio_ofrecido: null, disponibilidad: null, cerrado: false, derivar: false };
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

  // Si ya se acordó y está esperando el visto bueno de Laura, Aldana NO avanza.
  if (oc.estado === "ACORDADO") {
    const texto = "Gracias, ya tengo tu precio y disponibilidad. Lo estoy confirmando internamente y te aviso en breve. 🙌";
    await enviar(conv, texto);
    return;
  }

  const contents = historial(mensajes);
  if (!contents.length) return;
  const items = await itemsDe(db, oc.id);
  let r;
  try { r = await llamarIA(cerebroProveedor(oc, items), contents); }
  catch (e) { console.error("[OC-Aldana] IA:", e.message); return; }

  await enviar(conv, r.respuesta);

  if (r.derivar) {
    try {
      await D.crearNotificacion(db, {
        tipo: "OC_PROVEEDOR", titulo: `Proveedor necesita atención · ${oc.numero}`,
        texto: `${oc.proveedor_nombre}: la conversación necesita que la tome una persona.`,
        ruta: "/ordenes-compra", roles: await rolesCompras(db), push: true,
      });
    } catch { /* */ }
    return;
  }

  // ¿Cerró con precio y disponibilidad? → ACORDADO + avisar a compras (Laura).
  if (r.cerrado && r.precio_ofrecido && r.disponibilidad) {
    const varTxt = variacion(Number(r.precio_ofrecido), oc.total_referencia != null ? Number(oc.total_referencia) : null);
    const resumen = `Precio: $${Number(r.precio_ofrecido).toLocaleString("es-AR")} · Disponibilidad: ${r.disponibilidad}${varTxt ? ` · ${varTxt}` : ""}`;
    await db.query(
      "UPDATE ordenes_compra SET estado = 'ACORDADO', precio_acordado = ?, disponibilidad_acordada = ?, precio_variacion = ?, aldana_resumen = ? WHERE id = ?",
      [Number(r.precio_ofrecido), String(r.disponibilidad).slice(0, 255), varTxt, resumen, oc.id],
    );
    try {
      await D.crearNotificacion(db, {
        tipo: "OC_ACUERDO", titulo: `Acuerdo listo para aprobar · ${oc.numero}`,
        texto: `${oc.proveedor_nombre} — ${resumen}. Revisalo y dale el visto bueno.`,
        ruta: "/ordenes-compra", roles: await rolesCompras(db), push: true,
      });
    } catch { /* */ }
  }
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

  const saludo = oc.proveedor_contacto ? `Hola ${oc.proveedor_contacto}` : "Hola";
  const texto = `${saludo}, soy Aldana de Conoflex 👋\nNecesitamos cotizar lo siguiente:\n${listaItemsTexto(items)}\n¿Me pasás *precio* y *disponibilidad*? ¡Gracias!`;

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
async function rolesCompras(db) {
  try {
    const [r] = await db.query("SELECT DISTINCT rol_nombre FROM permisos_roles WHERE modulo_id IN ('ordenes-compra','*')");
    const roles = r.map((x) => x.rol_nombre);
    return roles.includes("ADMIN") ? roles : ["ADMIN", ...roles];
  } catch { return ["ADMIN"]; }
}

module.exports = { configurar, asegurarOCAldana, ocActivaDeTelefono, responderProveedor, iniciarGestion, pedirFactura };
