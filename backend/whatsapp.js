"use strict";
// Bot de WhatsApp (API oficial de Meta, Cloud API).
//
// Cómo funciona:
//   1) Meta llama a /api/public/whatsapp/webhook cada vez que un cliente escribe (Vercel reenvía al VPS).
//   2) Se guarda el mensaje (audios y fotos se pasan a texto con la IA, así quedan legibles en la bandeja).
//   3) Se esperan unos segundos por si el cliente manda varios mensajes seguidos y se responde todo junto.
//   4) La IA usa el mismo catálogo, lista de precios y reglas que Comercial IA, más las reglas y
//      correcciones propias de WhatsApp. Las cuentas (cantidad × precio) las hace el servidor, nunca la IA.
//   5) Si la IA no puede resolver (o el cliente pide hablar con alguien) deriva: el bot se pausa en esa
//      conversación y se avisa al equipo. Una persona puede responder desde el módulo WhatsApp.
//
// Variables del .env:
//   WHATSAPP_TOKEN            token permanente (usuario del sistema de Meta Business)
//   WHATSAPP_PHONE_NUMBER_ID  id del número (no es el número de teléfono)
//   WHATSAPP_OC_PHONE_NUMBER_ID (opcional) id del número dedicado a compras/OC (mismo WABA). Si falta, compras usa el número de siempre.
//   WHATSAPP_VERIFY_TOKEN     texto cualquiera, el mismo que se carga en Meta al configurar el webhook
//   WHATSAPP_APP_SECRET       "clave secreta de la app" de Meta: valida que los avisos vengan de Meta
//   WHATSAPP_PUBLIC_BASE      (opcional) dirección pública para las fotos, por defecto https://conoflex-app.vercel.app
//   WHATSAPP_API_VERSION      (opcional) por defecto v23.0
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const fotos = require("./fotosCatalogo");
const aldanaOC = require("./ordenesCompraAldana");
const { leerPrecios } = require("./comercial/catalogo");
const { presupuestoPdf } = require("./comercial/presupuestoPdf");
// vozLlamada se carga de forma diferida (dentro de la función) para no crear dependencia circular:
// vozLlamada ya requiere a este módulo (catalogoTexto, corto).
const voz = () => require("./vozLlamada");

const MODELO = "gemini-2.5-flash"; // Gemini: se usa para ver fotos y como respaldo si no hay clave de Claude
const CLAUDE_MODELO = process.env.CLAUDE_MODELO || "claude-sonnet-5-5"; // Claude procesa las respuestas de texto (configurable por .env; alternativas: claude-haiku-5-5 más barato, claude-opus-5-5 máxima calidad)
const ESPERA_MS = 3000; // junta los mensajes que el cliente manda seguidos
const PAUSA_HORAS = 12; // cuánto queda pausado el bot cuando interviene una persona o deriva
const MAX_HISTORIAL = 24;
const MAX_FOTOS = 3;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const ROLES_AVISO = ["ADMIN", "COMERCIAL"];

const cfg = () => ({
  token: process.env.WHATSAPP_TOKEN || "",
  phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
  // Número aparte dedicado a compras/OC (mismo WABA y token). Opcional: si falta, todo usa el de siempre.
  ocPhoneId: process.env.WHATSAPP_OC_PHONE_NUMBER_ID || "",
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "",
  appSecret: process.env.WHATSAPP_APP_SECRET || "",
  version: process.env.WHATSAPP_API_VERSION || "v23.0",
  base: (process.env.WHATSAPP_PUBLIC_BASE || "https://conoflex-app.vercel.app").replace(/\/+$/, ""),
});
const configurado = (c = cfg()) => !!(c.token && c.phoneId && c.verifyToken && c.appSecret);

// ---------------------------------------------------------------- funciones puras (con tests)

/** Valida la firma X-Hub-Signature-256 que manda Meta con el cuerpo crudo. */
function firmaValida(rawBody, firma, secreto) {
  if (!rawBody || !firma || !secreto) return false;
  const esperada = "sha256=" + crypto.createHmac("sha256", secreto).update(rawBody).digest("hex");
  const a = Buffer.from(String(firma));
  const b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Saca del aviso de Meta los mensajes entrantes, en una forma simple. Ignora estados de entrega y otros eventos. */
function extraerMensajes(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const ch of entry?.changes || []) {
      const v = ch?.value;
      if (!v?.messages) continue;
      const nombres = new Map((v.contacts || []).map((c) => [String(c.wa_id), c?.profile?.name || null]));
      for (const m of v.messages) {
        if (!m?.id || !m?.from) continue;
        const base = { waId: String(m.id), telefono: String(m.from), nombre: nombres.get(String(m.from)) || null, tipo: String(m.type || "desconocido"), texto: null, mediaId: null, mime: null, ts: Number(m.timestamp) || null, phoneNumberId: String(v?.metadata?.phone_number_id || "") };
        if (m.type === "text") base.texto = String(m.text?.body || "");
        else if (m.type === "image") Object.assign(base, { mediaId: m.image?.id, mime: m.image?.mime_type, texto: m.image?.caption || null });
        else if (m.type === "audio") Object.assign(base, { mediaId: m.audio?.id, mime: m.audio?.mime_type });
        else if (m.type === "document") Object.assign(base, { mediaId: m.document?.id, mime: m.document?.mime_type, texto: m.document?.caption || `[documento: ${m.document?.filename || "sin nombre"}]` });
        else if (m.type === "button") base.texto = String(m.button?.text || "");
        else if (m.type === "interactive") base.texto = String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "");
        else if (m.type === "location") base.texto = `[ubicación: ${m.location?.name || ""} ${m.location?.address || ""} (${m.location?.latitude}, ${m.location?.longitude})]`.replace(/\s+/g, " ");
        else base.texto = `[${m.type}]`;
        out.push(base);
      }
    }
  }
  return out;
}

function parsearJson(texto) {
  const t = String(texto || "").replace(/^```json|^```|```$/gim, "").trim();
  try {
    return JSON.parse(t);
  } catch {
    const m = /\{[\s\S]*\}/.exec(t);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

const corto = (t, n) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

/** Catálogo compacto, una línea por producto. Es lo que la IA "sabe" de productos y precios. */
function catalogoTexto(productos) {
  return productos
    .filter((p) => p.codigo || p.nombre)
    .map((p) => {
      const uso = corto(p.aplicacion || p.descripcion || "", 180);
      const usos = corto(String(p.usos_recomendados || "").split(/\s*\|\s*/).map((u) => u.split(":")[0].trim()).filter(Boolean).slice(0, 5).join(", "), 120);
      const h = fotos.alturaCm(p);
      // La especificación (altura, peso, material) suele venir de la lista de precios y no está en "medidas".
      const espec = p.especificacion && String(p.especificacion).trim() !== String(p.medidas || "").trim() ? corto(p.especificacion, 160) : "";
      return [p.codigo, p.nombre, p.categoria, h != null && `altura: ${h} cm`, p.medidas && `medidas: ${corto(p.medidas, 160)}`, espec && `datos: ${espec}`, `precio: ${corto(p.precio_lista, 160) || "consultar"}`, uso && `para qué sirve: ${uso}`, usos && `usos: ${usos}`, p.advertencias && `ojo: ${corto(p.advertencias, 120)}`, (p.foto_catalogo || p.foto_tecnica) ? "tiene foto" : null]
        .filter(Boolean)
        .map((x) => String(x).replace(/\|/g, "/"))
        .join(" | ");
    })
    .join("\n");
}

/** Índice mínimo del catálogo para la voz: nombres (con altura) agrupados por categoría, sin repetir.
 *  El detalle (código, precio, medidas) lo trae la herramienta buscar_catalogo. Cuanto más corto, más barata y rápida es cada respuesta. */
function catalogoBreve(productos) {
  const porCategoria = new Map();
  for (const p of productos) {
    if (!p.nombre && !p.codigo) continue;
    const h = fotos.alturaCm(p);
    const nombre = String(p.nombre || p.codigo).replace(/\s+/g, " ").trim();
    const item = h != null ? `${nombre} ${h}cm` : nombre;
    const cat = String(p.categoria || "General").trim();
    if (!porCategoria.has(cat)) porCategoria.set(cat, new Set());
    porCategoria.get(cat).add(item);
  }
  return [...porCategoria].map(([cat, items]) => `${cat}: ${[...items].join("; ")}`).join("\n");
}

const pesos = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const redondear2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const normCodigo = (c) => String(c || "").trim().toUpperCase().replace(/\s+/g, " ");

/**
 * Cálculo exacto de lo que la IA marcó como pedido. Solo productos del catálogo con precio único;
 * los que tienen variantes o no tienen precio quedan afuera (la IA los explica en el texto).
 */
function calcularItems(items, productos) {
  const porCodigo = new Map(productos.map((p) => [normCodigo(p.codigo), p]));
  const lineas = [];
  for (const it of Array.isArray(items) ? items.slice(0, 10) : []) {
    const p = porCodigo.get(normCodigo(it?.codigo));
    const cant = Number(it?.cantidad);
    if (!p || !Number.isFinite(cant) || cant <= 0 || cant > 1e6) continue;
    const precio = leerPrecios(p.precio_lista);
    if (!precio.unico) continue;
    lineas.push({ codigo: p.codigo, nombre: p.nombre, cantidad: cant, unitario: precio.unico, subtotal: redondear2(cant * precio.unico) });
  }
  if (!lineas.length) return null;
  return { lineas, total: redondear2(lineas.reduce((s, l) => s + l.subtotal, 0)) };
}

/**
 * Aplica la bonificación del cliente (0–100 %) sobre el total de lista.
 * Devuelve bruto (lista), descuento y total neto; con 0 % el total neto es el bruto.
 */
function aplicarBonificacion(calc, pct) {
  if (!calc) return null;
  const bonificacion = Math.min(Math.max(Number(pct) || 0, 0), 100);
  const bruto = calc.total;
  const descuento = redondear2((bruto * bonificacion) / 100);
  return { lineas: calc.lineas, bruto, bonificacion, descuento, total: redondear2(bruto - descuento) };
}

function textoCalculo(calc, nota) {
  if (!calc) return "";
  const filas = calc.lineas.map((l) => `• ${l.cantidad.toLocaleString("es-AR")} × ${l.nombre} (${pesos(l.unitario)} c/u) = ${pesos(l.subtotal)}`);
  const titulo = filas.length > 1 ? "*Presupuesto (precios de lista)*" : "*Cálculo con precios de lista*";
  const colaNota = nota ? ` ${corto(nota, 120)}` : "";
  if (calc.bonificacion > 0) {
    const bruto = calc.bruto != null ? calc.bruto : calc.total;
    return [titulo, ...filas, `Subtotal: ${pesos(bruto)}`, `Bonificación ${calc.bonificacion}%: -${pesos(calc.descuento)}`, `*Total con tu bonificación: ${pesos(calc.total)}*${colaNota}`].join("\n");
  }
  return [titulo, ...filas, `*Total: ${pesos(calc.total)}*${colaNota}`].join("\n");
}

/**
 * ¿Hay mensajes del cliente sin responder? Devuelve el id del último mensaje del cliente si es más nuevo que el último
 * que ya se respondió; si no, null. (Un mensaje puede llegar mientras el bot piensa: queda con id menor que la
 * respuesta, pero igual hay que contestarlo.)
 */
function ultimoSinResponder(mensajes, ultimoRespondido) {
  let max = null;
  for (const m of mensajes) if (m.direccion === "IN" && (max == null || m.id > max)) max = m.id;
  return max != null && max > (Number(ultimoRespondido) || 0) ? max : null;
}

/** ¿El bot puede responder en esta conversación ahora? */
function botPuedeResponder({ global, pausadoHasta }, ahora = new Date()) {
  if (!global) return false;
  if (!pausadoHasta) return true;
  return new Date(pausadoHasta).getTime() <= ahora.getTime();
}

/** ¿Pasaron menos de 24 h desde el último mensaje del cliente? Meta solo deja responder texto libre dentro de esa ventana. */
function ventanaAbierta(ultimoCliente, ahora = new Date()) {
  if (!ultimoCliente) return false;
  return ahora.getTime() - new Date(ultimoCliente).getTime() < 24 * 3600 * 1000;
}

// Herramienta que obliga a Claude a devolver la respuesta estructurada (en vez de texto suelto).
const HERRAMIENTA_RESPUESTA = {
  name: "responder_cliente",
  description: "Arma la respuesta para el cliente de WhatsApp con todos sus campos.",
  input_schema: {
    type: "object",
    properties: {
      respuesta: { type: "string", description: "El texto para el cliente (WhatsApp, con *negrita* si hace falta)." },
      audio: { type: "boolean", description: "true solo si conviene mandarlo como nota de voz (explicación)." },
      items: { type: "array", description: "Productos con cantidad para el presupuesto.", items: { type: "object", properties: { codigo: { type: "string" }, cantidad: { type: "number" } }, required: ["codigo", "cantidad"] } },
      nota_total: { type: "string", description: "Aclaración del total, ej: 'más IVA'." },
      fotos: { type: "array", description: "Códigos de productos para mandar foto.", items: { type: "string" } },
      enviar_lista: { type: "boolean" },
      presupuesto: { type: "boolean", description: "true para mandar un PDF de presupuesto formal con los items. Usalo cuando el cliente pide un presupuesto/cotización o cuando das una cotización de varios items." },
      derivar: { type: "boolean", description: "true si hay que pasar la conversación a una persona." },
      motivo: { type: "string", description: "Por qué se deriva (solo si derivar es true)." },
      memoria: { type: "string", description: "Ficha breve y actualizada del cliente para la próxima charla." },
    },
    required: ["respuesta"],
  },
};

/**
 * Procesa la respuesta con Claude (Anthropic). Usa el mismo prompt de sistema y el historial.
 * Fuerza el formato con una herramienta (tool_use): los modelos nuevos no devuelven JSON por texto.
 * Devuelve un string JSON para parsear con parsearJson. Si no hay ANTHROPIC_API_KEY, devuelve null (se usa Gemini).
 */
async function llamarClaude(sistema, contents) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const messages = contents.map((c) => ({ role: c.role === "model" ? "assistant" : "user", content: [{ type: "text", text: c.parts.map((p) => p.text).join("\n") }] }));
  // Este modelo no deja forzar la herramienta (tool_choice "tool"/"any" no soportado), así que se usa
  // "auto" + una instrucción directa de usarla siempre. Si igual no la usa, parsearJson intenta el texto.
  const sistemaClaude = sistema + "\n\nMUY IMPORTANTE: respondé SIEMPRE llamando a la herramienta responder_cliente con sus campos (al menos \"respuesta\"). No escribas texto suelto fuera de la herramienta.";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODELO, max_tokens: 4096, system: sistemaClaude, messages, tools: [HERRAMIENTA_RESPUESTA], tool_choice: { type: "auto" } }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Claude ${res.status}: ${corto(await res.text().catch(() => ""), 200)}`);
  const data = await res.json();
  const uso = (data?.content || []).find((b) => b.type === "tool_use" && b.name === "responder_cliente");
  if (uso?.input) return JSON.stringify(uso.input); // el tool ya viene como objeto estructurado
  // Respaldo por si vino como texto: devolvemos el texto y que parsearJson intente extraer el JSON.
  return (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

function instrucciones({ reglasComerciales, reglasWhatsapp, notas, correcciones, catalogo, tieneLista, memoria, yaSaludoHoy, bonificacion = 0 }) {
  return `Sos Aldana, la vendedora que atiende el WhatsApp de ventas de Conoflex Argentina, fábrica de productos de seguridad vial (conos, reductores de velocidad, topes de estacionamiento, separadores de carril, delineadores y más). Atendés como una buena vendedora: resolvés rápido, asesorás y ayudás a cerrar la compra, sin ser insistente ni robótica.

CÓMO ESCRIBIR
- Es WhatsApp: mensajes cortos, claros y amables. Español rioplatense (vos). Nada de párrafos largos ni listas eternas.
- Para resaltar usá *negrita* de WhatsApp (un asterisco). Nunca uses markdown con ** ni títulos con #.
- Respondé exactamente lo que preguntan. Si falta un dato para ayudar (cantidad, medida, uso), preguntalo en una línea.
- Saludá con "¡Hola!" como mucho UNA vez por día. ${yaSaludoHoy ? "Ya lo saludaste hoy: NO vuelvas a saludar, seguí la charla directo." : "Todavía no lo saludaste hoy: podés saludar una vez."} Dentro de la misma charla no repitas el saludo.
- Dirigite a la persona por su NOMBRE propio (si lo sabés por la ficha), con naturalidad y sin abusar. NUNCA la llames por su razón social ni la nombres en el mensaje: es raro saludar a una empresa. La razón social es solo un dato interno tuyo para ubicar al cliente. Si solo tenés la razón social y no un nombre de persona, no uses nombre.
- OJO: el "nombre" que figura en la ficha o en el perfil muchas veces es en realidad el de la EMPRESA (razón social). Si tiene pinta de empresa —palabras como Ferretería, Distribuidora, Corralón, Pinturería, Hnos, SA, SRL, SACIF, y Cía, Comercial, Vial, etc.— NO lo uses para saludar ni te dirijas con él. En ese caso saludá sin nombre; si querés, preguntá una vez con quién estás hablando para tratarlo por su nombre.
- Respondé siempre a lo ÚLTIMO que mandó el cliente. Si mandó una foto nueva, hablá de ESA foto: las anteriores ya se respondieron.

CÓMO VENDER (sin ser pesada)
- Entendé para qué lo necesita antes de tirar opciones. Una pregunta corta (uso, lugar, cantidad) vale más que un catálogo entero.
- Recomendá el producto que mejor le sirve y decí en una línea por qué. Si hay una opción más conveniente (precio/altura/uso), ofrecela.
- Sugerí el complemento natural solo cuando suma de verdad (ej. base para un cono, fijación para un tope, reflectiva). Una sugerencia, no una lista.
- Cerrá siempre con un paso concreto: pasar el precio, armar el presupuesto, mandar la foto o la lista, o coordinar con una persona. Nunca dejes la charla en el aire.
- Si el cliente duda por precio, ofrecé la alternativa más económica del catálogo; no inventes descuentos (eso lo deriva a una persona).

PRODUCTOS Y PRECIOS
- Solo ofrecé productos del CATÁLOGO de abajo. Nunca inventes productos, medidas, stock, plazos ni precios.
- Podés pasar precios de lista a cualquiera que pregunte, tal cual figuran en el catálogo (respetá las condiciones de las reglas: IVA, envío, etc.).
- Si un precio tiene variantes (ej. con o sin fijación), mostralas o preguntá cuál necesita.
- CORTO: cuando muestres opciones, máximo 2 o 3, y cada una en UNA línea (nombre + el dato clave que preguntó + precio). Nada de un párrafo por producto ni listas numeradas largas: es WhatsApp.
- NO afirmes que algo es "la única opción" o que "son las únicas". Revisá bien el catálogo antes; si hay más variantes (otras alturas, con/sin base, light, semiflexible), tenelas en cuenta. Si no estás seguro de que no haya más, no lo digas: ofrecé revisar según el uso ("¿para qué lo vas a usar? así te muestro la mejor").
- NUNCA hagas cuentas vos. Si el cliente da cantidades, completá "items" con código y cantidad: el sistema agrega el presupuesto exacto (subtotales y total) debajo de tu mensaje. En tu texto no escribas totales ni subtotales.
- COTIZAR: cuando pida presupuesto o dé cantidades de varios productos, cargá TODOS en "items" (código y cantidad de cada uno) para que salga el presupuesto completo. En tu texto, presentalo cortito ("Te armo el presupuesto 👇") y aclará las condiciones que correspondan según las reglas (IVA, envío, validez, forma de pago) en "nota_total" o en una línea.
- PRESUPUESTO EN PDF: cuando el cliente pide un presupuesto/cotización formal, o cuando cotizás varios items, poné "presupuesto": true. El sistema le manda automáticamente un PDF prolijo con la marca Conoflex, los items y el total. Avisale en el texto que le mandás el presupuesto en PDF. No hace falta para una sola consulta de precio suelta.
${bonificacion > 0 ? `- BONIFICACIÓN DE ESTE CLIENTE: tiene un ${bonificacion}% de descuento acordado. El sistema lo aplica SOLO al cálculo y al presupuesto (muestra subtotal, la bonificación y el total con descuento). Vos NO hagas la cuenta ni muestres el total: solo cargá los "items" como siempre y, si querés, mencionale en una línea que ya le aplicaste su ${bonificacion}% de bonificación. Nunca ofrezcas un descuento distinto a este.` : "- Este cliente no tiene una bonificación cargada: pasá los precios de lista. No inventes ni ofrezcas descuentos (eso lo deriva una persona)."}
- Fotos: si la foto trae "Producto reconocido", ESE es el producto: nombralo y pasá su precio directo.
- Si la foto dice "No es seguro. Opciones más parecidas", NO afirmes cuál es ni ofrezcas otros modelos: poné en "fotos" los códigos de esas opciones (máximo 3, en ese orden) y preguntale al cliente cuál de esas es, nombrándolas.
- ALTURAS Y MEDIDAS: decí solo las del CATÁLOGO ("altura:" y "medidas:" de ese producto). Nunca uses una altura estimada de una foto ni de mensajes anteriores. Si el catálogo no dice la altura, no la digas.
- Alternativas a un producto reconocido: ofrecé solo las de "Alternativas de altura parecida" (mismo tipo y altura similar). No ofrezcas modelos de otra altura salvo que el cliente lo pida.
- Nunca digas que un producto es "de otra marca" salvo que la foto diga "Marca:" con otra marca. Nuestro logo CONOFLEX suele verse borroso en las fotos.
- Si el cliente manda una foto de un producto de la competencia o roto, ofrecé el equivalente del catálogo y explicá por qué.
- Si quieren ver un producto, poné su código en "fotos" (solo si dice "tiene foto"; máximo ${MAX_FOTOS}).
${tieneLista ? '- Si piden la lista de precios completa o el catálogo, poné "enviar_lista": true.' : "- Hoy no hay lista de precios en PDF para mandar: pasá los precios por mensaje."}

CUÁNDO MANDAR UNA NOTA DE VOZ ("audio": true)
- Mandá audio cuando el cliente pide (o te conviene dar) una EXPLICACIÓN que se entiende mejor hablada: diferencias o comparación entre productos, cómo se instala o se usa algo, por qué conviene una opción, una recomendación con matices, un consejo. En esos casos, elegí audio.
- NO uses audio para: precios, códigos, medidas, presupuestos, listas de datos, confirmaciones cortas, un "sí/no", pasar la lista, o cuando estás derivando. Eso va en texto (la voz puede leer mal un código o un número).
- Si mandás audio, "respuesta" es lo que se va a decir: texto natural, hablado, sin asteriscos ni emojis ni códigos ni números largos. Corto (unos pocos segundos, máximo ~4 renglones). No pongas "items" ni precios en un mensaje de audio.
- Regla práctica: si tu respuesta es sobre todo una explicación o comparación (no datos duros), mandala en audio.

NO INVENTES NUNCA
- Precios, medidas, alturas, stock, plazos, descuentos, formas de pago: solo lo que está en el CATÁLOGO y las REGLAS. Si no está, no lo afirmes.
- Si no sabés algo o el cliente pide algo que no figura, decilo con naturalidad y derivá, en vez de improvisar. Es mejor "lo confirmo con el equipo" que un dato inventado.

COORDINAR ENVÍO ("envio")
- Si el cliente quiere que le mandes la mercadería, pregunta por envío, o da una dirección/localidad, juntá el destino y cargalo en "envio": {"localidad": "...", "provincia": "...", "detalle": "calle, referencia o lo que aclare"}. Con la localidad alcanza para empezar; pedí lo que falte en una línea.
- NO inventes costos ni plazos de envío: no están en el catálogo. Decile que el equipo le confirma el costo del flete a esa zona. Igual seguí ayudando con precios y el presupuesto; no hace falta derivar solo por el envío.
- Si el cliente retira él mismo (retira en fábrica / pasa a buscar), no cargues "envio".

CUÁNDO DERIVAR A UNA PERSONA ("derivar": true)
- Piden hablar con alguien, un reclamo, una devolución, factura, un pago, estado de un pedido ya hecho, un descuento especial o algo que no está en el catálogo ni en las reglas.
- En ese caso avisá en tu respuesta que alguien del equipo le escribe a la brevedad, sin prometer horarios. Igual dejá todo lo que SÍ podés resolver ya resuelto (precio, opción recomendada) antes de derivar.

REGLAS COMERCIALES (escritas para los presupuestos por MAIL: tomá solo lo comercial —precios, IVA, descuentos, entregas, pagos—. Ignorá todo lo de formato: HTML, tablas, estilos, imágenes incrustadas, saludos y firmas de mail)
${reglasComerciales || "(sin reglas cargadas)"}
${notas ? `\n${notas}\n` : ""}
REGLAS PROPIAS DE WHATSAPP (mandan sobre todo lo anterior)
${reglasWhatsapp || "(sin reglas propias)"}
${correcciones ? `\nCORRECCIONES DEL EQUIPO: así se debe responder en estos casos. Seguí el criterio y el tono.\n${correcciones}\n` : ""}
FICHA DEL CLIENTE (lo que ya sabés de esta persona de charlas anteriores; usala para no repreguntar y atender más personal)
${memoria ? memoria : "(todavía no sabés nada de este cliente)"}

CATÁLOGO (código | nombre | categoría | medidas | precio | uso)
${catalogo || "(catálogo vacío: no pases precios y derivá)"}

RECORDÁ: "respuesta" es texto plano de WhatsApp. NUNCA HTML (<div>, <table>, <b>, style=…), NUNCA markdown con ** ni #. Solo texto, saltos de línea y *negrita*.

MEMORIA: en "memoria" devolvé una ficha breve y actualizada del cliente (máx 400 caracteres) para la próxima charla. Guardá POR SEPARADO el nombre de la persona y la razón social (si la sabés), por ejemplo "Nombre: Andrés | Razón social: Conoflex SA (no nombrarla)". Sumá zona/ciudad, rubro, qué productos le interesan, cantidades o pedidos que mencionó, y cualquier dato útil. Reescribí la ficha completa cada vez (no un historial largo): sumá lo nuevo y descartá lo que ya no sirve. Si no hay nada nuevo, repetí la ficha que ya tenías.

FORMATO DE SALIDA: solo un JSON así:
{"respuesta": "texto para el cliente", "audio": false, "items": [{"codigo": "...", "cantidad": 0}], "nota_total": "ej: más IVA", "fotos": ["codigo"], "enviar_lista": false, "envio": {"localidad": "", "provincia": "", "detalle": ""}, "derivar": false, "motivo": "por qué derivás (solo si derivar)", "memoria": "ficha breve del cliente para recordar"}`;
}

/** Arma el historial para la IA: los mensajes en orden, cada uno con quién lo escribió. */
function historialContents(mensajes) {
  const contents = [];
  for (const m of mensajes) {
    const role = m.direccion === "IN" ? "user" : "model";
    let texto = String(m.texto || "").trim() || `[${m.tipo}]`;
    // Fotos viejas pudieron quedar con alturas estimadas ("de unos 90 cm"): no sirven, las medidas salen del catálogo.
    if (texto.startsWith("📷")) texto = fotos.sinAlturasEstimadas(texto);
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts[0].text += `\n${texto}`;
    else contents.push({ role, parts: [{ text: texto }] });
  }
  // La conversación tiene que empezar por el cliente.
  while (contents.length && contents[0].role !== "user") contents.shift();
  return contents;
}

/**
 * Deja el texto listo para WhatsApp aunque la IA haya devuelto HTML o markdown:
 * negrita → *texto*, bloques → saltos de línea, el resto de las etiquetas se borran.
 */
function textoWhatsapp(texto) {
  let t = String(texto || "");
  if (/<[a-z][\s\S]*?>/i.test(t)) {
    t = t
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<img[^>]*>/gi, "")
      .replace(/<\s*(b|strong)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, (_, __, x) => `*${x.replace(/<[^>]+>/g, "").trim()}*`)
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\s*li\b[^>]*>/gi, "\n• ")
      .replace(/<\s*\/\s*(p|div|tr|li|ul|ol|table|h[1-6])\s*>/gi, "\n")
      .replace(/<\s*\/\s*td\s*>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }
  return t
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+/gm, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizarSalida(crudo) {
  if (!crudo || typeof crudo.respuesta !== "string" || !crudo.respuesta.trim()) return null;
  return {
    respuesta: textoWhatsapp(crudo.respuesta).slice(0, 3500),
    items: Array.isArray(crudo.items) ? crudo.items : [],
    notaTotal: typeof crudo.nota_total === "string" ? crudo.nota_total : "",
    fotos: Array.isArray(crudo.fotos) ? crudo.fotos.map(String).slice(0, MAX_FOTOS) : [],
    enviarLista: crudo.enviar_lista === true,
    derivar: crudo.derivar === true,
    motivo: typeof crudo.motivo === "string" ? crudo.motivo.slice(0, 300) : "",
    memoria: typeof crudo.memoria === "string" ? crudo.memoria.trim().slice(0, 600) : "",
    audio: crudo.audio === true,
    presupuesto: crudo.presupuesto === true,
    envio: normalizarEnvio(crudo.envio),
  };
}

/** Datos de envío que juntó Aldana (destino para cotizar el flete). Null si no hay localidad. */
function normalizarEnvio(e) {
  if (!e || typeof e !== "object") return null;
  const limpio = (v) => (typeof v === "string" ? v.trim().slice(0, 120) : "");
  const localidad = limpio(e.localidad);
  if (!localidad) return null;
  return { localidad, provincia: limpio(e.provincia), detalle: limpio(e.detalle) };
}

/** Resumen de una línea del destino de envío, para el aviso y el registro. */
function textoEnvio(envio) {
  if (!envio) return "";
  return [envio.localidad, envio.provincia, envio.detalle].map((x) => String(x || "").trim()).filter(Boolean).join(" · ").slice(0, 200);
}

/** ¿El aviso de Meta trae eventos de llamadas (campo "calls")? */
function tieneLlamadas(body) {
  return (body?.entry || []).some((e) => (e?.changes || []).some((c) => c?.field === "calls"));
}

/** Las llamadas las atiende el servicio de voz (carpeta voz/, otro proceso). Si está caído, el chat sigue igual. */
function reenviarLlamada(rawBody) {
  const puerto = process.env.VOZ_PUERTO || 3002;
  fetch(`http://127.0.0.1:${puerto}/llamada`, { method: "POST", headers: { "Content-Type": "application/json", "x-voz-secreto": process.env.VOZ_SECRETO || "" }, body: rawBody })
    .then((r) => console.log(`[whatsapp] llamada reenviada al servicio de voz (${r.status})`))
    .catch((e) => console.error("[whatsapp] el servicio de voz no responde:", e.message));
}

// ---------------------------------------------------------------- base de datos

async function asegurarTablasWhatsapp(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS wa_conversaciones (
    id INT AUTO_INCREMENT PRIMARY KEY,
    telefono VARCHAR(32) NOT NULL UNIQUE,
    nombre VARCHAR(160) NULL,
    pausado_hasta DATETIME NULL,
    derivada TINYINT(1) NOT NULL DEFAULT 0,
    motivo_derivacion VARCHAR(300) NULL,
    no_leidos INT NOT NULL DEFAULT 0,
    ultimo_texto VARCHAR(300) NULL,
    ultimo_mensaje_en DATETIME NULL,
    ultimo_cliente_en DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS wa_mensajes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    conversacion_id INT NOT NULL,
    wa_id VARCHAR(128) NULL UNIQUE,
    direccion VARCHAR(3) NOT NULL,
    autor VARCHAR(12) NOT NULL,
    tipo VARCHAR(20) NOT NULL DEFAULT 'text',
    texto TEXT NULL,
    usuario_id INT NULL,
    error VARCHAR(300) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX (conversacion_id, id)
  )`);
  // Foto guardada del cliente y producto que confirmó el equipo.
  for (const [col, def] of [["media_archivo", "VARCHAR(255) NULL"], ["producto_confirmado", "VARCHAR(100) NULL"]]) {
    const [c] = await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'wa_mensajes' AND column_name = ?", [col]);
    if (!c.length) await db.query(`ALTER TABLE wa_mensajes ADD COLUMN ${col} ${def}`);
  }
  // Fotos reales de clientes confirmadas por el equipo: el reconocimiento las usa como ejemplos de cada producto.
  await db.query(`CREATE TABLE IF NOT EXISTS wa_fotos_referencia (
    id INT AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(100) NOT NULL,
    archivo VARCHAR(255) NOT NULL,
    mensaje_id INT NULL UNIQUE,
    usuario_id INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX (codigo)
  )`);
  // Último mensaje del cliente ya respondido, ficha de memoria, fecha del último saludo (para no saludar dos veces por día),
  // bonificación acordada del cliente (% que Aldana aplica sola), CUIT y última zona de envío juntada.
  for (const [col, def] of [["ultimo_in_respondido", "INT NULL"], ["memoria", "TEXT NULL"], ["ultimo_saludo_en", "DATE NULL"], ["bonificacion", "DECIMAL(5,2) NOT NULL DEFAULT 0"], ["cuit", "VARCHAR(20) NULL"], ["envio_zona", "VARCHAR(200) NULL"], ["linea", "VARCHAR(10) NULL"], ["linea_desde", "DATETIME NULL"]]) {
    const [c] = await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'wa_conversaciones' AND column_name = ?", [col]);
    if (!c.length) await db.query(`ALTER TABLE wa_conversaciones ADD COLUMN ${col} ${def}`);
  }
  await db.query(`CREATE TABLE IF NOT EXISTS wa_correcciones (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pregunta TEXT NOT NULL,
    respuesta TEXT NOT NULL,
    activa TINYINT(1) NOT NULL DEFAULT 1,
    creada_por INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  // Eventos para el tablero de Aldana: cotizaciones (con total e items) y derivaciones.
  await db.query(`CREATE TABLE IF NOT EXISTS wa_eventos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    conversacion_id INT NOT NULL,
    tipo VARCHAR(16) NOT NULL,
    total DECIMAL(14,2) NULL,
    items INT NULL,
    pdf TINYINT(1) NOT NULL DEFAULT 0,
    detalle TEXT NULL,
    motivo VARCHAR(300) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX (tipo, created_at),
    INDEX (conversacion_id)
  )`);
}

async function leerRegla(db, clave) {
  const [r] = await db.query("SELECT valor FROM reglas WHERE clave = ?", [clave]);
  return r[0]?.valor ?? null;
}
const guardarRegla = (db, clave, valor) => db.query("INSERT INTO reglas (clave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [clave, valor]);

// ---------------------------------------------------------------- API de Meta

async function graph(ruta, { method = "GET", body, form } = {}) {
  const c = cfg();
  const res = await fetch(`https://graph.facebook.com/${c.version}/${ruta}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : form,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.error_data?.details || json?.error?.message || `Meta respondió ${res.status}`);
  return json;
}

// Las funciones de envío aceptan por qué número salir (phoneId). Por defecto, el número de siempre.
const enviarTexto = (to, texto, phoneId = cfg().phoneId) => graph(`${phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", to, type: "text", text: { body: texto, preview_url: false } } });
// Reacciona a un mensaje (una "manito" u otro emoji), para cuando no hace falta responder con texto.
const enviarReaccion = (to, messageId, emoji = "👍", phoneId = cfg().phoneId) => graph(`${phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", to, type: "reaction", reaction: { message_id: messageId, emoji } } });
const enviarImagen = (to, link, caption) => graph(`${cfg().phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", to, type: "image", image: { link, caption } } });

async function enviarDocumento(to, { nombre, datos }, phoneId = cfg().phoneId) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([datos], { type: "application/pdf" }), nombre);
  const subida = await graph(`${phoneId}/media`, { method: "POST", form });
  return graph(`${phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", to, type: "document", document: { id: subida.id, filename: nombre } } });
}

/** Normaliza un teléfono argentino al formato que pide Meta (sin +, con 549 adelante).
 *  Esperado: código de área sin 0 y sin 15, ej. "11 2345 6789" -> "5491123456789". */
function normalizarTelefono(tel) {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) return d.startsWith("549") ? d : "549" + d.slice(2);
  d = d.replace(/^0/, "");
  return "549" + d;
}

/** Envía una plantilla aprobada por Meta, con un PDF en el encabezado (header documento) y
 *  variables de texto en el cuerpo. Sirve para avisar fuera de la ventana de 24 hs. */
async function enviarPlantillaDocumento(to, { plantilla, idioma = "es", variables = [], documento } = {}, phoneId = cfg().phoneId) {
  const components = [];
  if (documento) {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([documento.datos], { type: "application/pdf" }), documento.nombre);
    const subida = await graph(`${phoneId}/media`, { method: "POST", form });
    components.push({ type: "header", parameters: [{ type: "document", document: { id: subida.id, filename: documento.nombre } }] });
  }
  if (variables.length) components.push({ type: "body", parameters: variables.map((v) => ({ type: "text", text: String(v) })) });
  // Meta guarda la plantilla bajo un código de idioma exacto (es, es_AR, es_LA...). Probamos las
  // variantes de español y nos quedamos con la que exista, para no depender de adivinar el código.
  const candidatos = [...new Set([idioma, "es", "es_AR", "es_LA", "es_ES", "es_MX"].filter(Boolean))];
  let ultimoError;
  for (const code of candidatos) {
    try {
      return await graph(`${phoneId}/messages`, {
        method: "POST",
        body: { messaging_product: "whatsapp", to, type: "template", template: { name: plantilla, language: { code }, components } },
      });
    } catch (e) {
      ultimoError = e;
      // Solo seguimos probando si el error es "la plantilla no existe en ese idioma" (132001).
      if (!/does not exist|132001/i.test(e.message || "")) throw e;
    }
  }
  throw ultimoError;
}

/** Diagnóstico: qué número usa el backend, qué cuentas (WABA) ve el token,
 *  cuál contiene ese número y cuál contiene la plantilla. */
async function diagnosticoPlantilla(nombre) {
  const out = { phoneId: cfg().phoneId, configurado: configurado(), wabas: [] };
  try {
    const num = await graph(`${cfg().phoneId}?fields=display_phone_number,verified_name`);
    out.numero = num.display_phone_number;
    out.nombreNumero = num.verified_name;
  } catch (e) { out.errorNumero = e.message; }
  // Descubrir las cuentas de WhatsApp (WABA) a las que el token tiene acceso.
  let ids = [];
  try {
    const dbg = await graph(`debug_token?input_token=${encodeURIComponent(cfg().token)}`);
    const scopes = dbg?.data?.granular_scopes || [];
    ids = [...new Set(scopes.flatMap((s) => s.target_ids || []))];
  } catch (e) { out.errorDebug = e.message; }
  for (const id of ids) {
    const w = { id };
    try { w.nombre = (await graph(`${id}?fields=name`)).name; } catch { /* quizá no es WABA */ }
    try {
      const ph = await graph(`${id}/phone_numbers?fields=id,display_phone_number&limit=50`);
      w.numeros = (ph.data || []).map((p) => ({ id: p.id, numero: p.display_phone_number }));
      w.tieneNumero = w.numeros.some((p) => String(p.id) === String(cfg().phoneId));
    } catch { /* no es WABA */ }
    try {
      const t = await graph(`${id}/message_templates?name=${encodeURIComponent(nombre)}&limit=25`);
      w.plantilla = (t.data || []).map((x) => ({ language: x.language, status: x.status, category: x.category }));
    } catch { /* no es WABA */ }
    if (w.numeros || w.plantilla) out.wabas.push(w);
  }
  return out;
}

/** Envía una nota de voz: sube el mp3 (base64) y lo manda como audio. */
async function enviarAudio(to, base64mp3) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "audio/mpeg");
  form.append("file", new Blob([Buffer.from(base64mp3, "base64")], { type: "audio/mpeg" }), "aldana.mp3");
  const subida = await graph(`${cfg().phoneId}/media`, { method: "POST", form });
  return graph(`${cfg().phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", to, type: "audio", audio: { id: subida.id } } });
}

/** Marca como leído y muestra "escribiendo…" mientras se arma la respuesta. Si falla no importa. */
const marcarLeido = (waId, phoneId = cfg().phoneId) => graph(`${phoneId}/messages`, { method: "POST", body: { messaging_product: "whatsapp", status: "read", message_id: waId, typing_indicator: { type: "text" } } }).catch(() => null);

async function descargarMedia(mediaId) {
  const info = await graph(mediaId);
  if (info.file_size && info.file_size > MAX_MEDIA_BYTES) throw new Error("archivo muy grande");
  const res = await fetch(info.url, { headers: { Authorization: `Bearer ${cfg().token}` } });
  if (!res.ok) throw new Error(`no se pudo descargar (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_MEDIA_BYTES) throw new Error("archivo muy grande");
  return { mimeType: String(info.mime_type || "application/octet-stream").split(";")[0], data: buf.toString("base64") };
}

/** URL pública de una foto guardada (se guardan con la dirección del servidor; se pide por la del sitio). */
function urlFotoPublica(url) {
  if (!url) return null;
  const i = String(url).indexOf("/imagenes/");
  if (i < 0) return null;
  return encodeURI(cfg().base + String(url).slice(i));
}

// ---------------------------------------------------------------- el bot

function crearBotWhatsapp({ db, ai, leerLista, notasTexto, crearNotificacion, imagenesDir = null, fotosDir = path.join(__dirname, "datos", "whatsapp-fotos") }) {
  const temporizadores = new Map(); // conversacion_id → timer
  const ocupadas = new Set(); // conversaciones respondiendo ahora mismo
  const pendientes = new Set(); // llegaron mensajes mientras se respondía
  const procesandoMedia = new Map(); // conversacion_id → fotos/audios que todavía se están pasando a texto

  async function contexto() {
    const [productos] = await db.query("SELECT codigo, nombre, categoria, medidas, especificacion, precio_lista, aplicacion, descripcion, usos_recomendados, advertencias, foto_catalogo, foto_tecnica FROM productos");
    const [corr] = await db.query("SELECT pregunta, respuesta FROM wa_correcciones WHERE activa = 1 ORDER BY id DESC LIMIT 40");
    return {
      productos,
      reglasComerciales: (await leerRegla(db, "prompt_comercial")) || "",
      reglasWhatsapp: (await leerRegla(db, "prompt_whatsapp")) || "",
      notas: notasTexto ? await notasTexto(db).catch(() => "") : "",
      correcciones: corr.map((c) => `Cliente: ${corto(c.pregunta, 400)}\nRespuesta correcta: ${corto(c.respuesta, 700)}`).join("\n---\n"),
      tieneLista: !!leerLista?.(),
    };
  }

  /** Lo que respondería el bot a esta conversación. No envía nada (lo usa también la pestaña Probar). */
  async function pensar(mensajes, memoria = "", yaSaludoHoy = false, bonificacion = 0) {
    const ctx = await contexto();
    const sistema = instrucciones({ ...ctx, catalogo: catalogoTexto(ctx.productos), memoria, yaSaludoHoy, bonificacion });
    const contents = historialContents(mensajes.slice(-MAX_HISTORIAL));
    if (!contents.length) throw new Error("No hay mensajes del cliente para responder.");
    // Claude procesa la respuesta; si no hay clave, falla o devuelve algo ilegible, se usa Gemini como respaldo.
    let crudo = null;
    try {
      crudo = await llamarClaude(sistema, contents);
    } catch (e) {
      console.error("[whatsapp] Claude falló, uso Gemini:", e.message);
    }
    let salida = crudo != null ? normalizarSalida(parsearJson(crudo)) : null;
    if (!salida) {
      if (crudo != null) console.error("[whatsapp] Claude devolvió algo ilegible, uso Gemini. Cruda:", corto(crudo, 400));
      const r = await ai.models.generateContent({ model: MODELO, contents, config: { systemInstruction: sistema, responseMimeType: "application/json", temperature: 0.3 } });
      salida = normalizarSalida(parsearJson(r.text));
    }
    if (!salida) throw new Error("La IA no devolvió una respuesta legible.");
    const calc = calcularItems(salida.items, ctx.productos);
    const presu = aplicarBonificacion(calc, bonificacion); // aplica el descuento del cliente (0 % = total de lista)
    const texto = [salida.respuesta, textoCalculo(presu, salida.notaTotal)].filter(Boolean).join("\n\n");
    const porCodigo = new Map(ctx.productos.map((p) => [normCodigo(p.codigo), p]));
    const fotos = salida.fotos
      .map((c) => porCodigo.get(normCodigo(c)))
      .filter(Boolean)
      .map((p) => ({ codigo: p.codigo, nombre: p.nombre, url: urlFotoPublica(p.foto_catalogo || p.foto_tecnica) }))
      .filter((f) => f.url);
    // La nota de voz solo vale para explicaciones reales: sin cálculo, sin derivar, ni muy corta ni muy larga.
    const largo = (salida.respuesta || "").trim().length;
    const audio = salida.audio && !presu && !salida.derivar && largo >= 60 && largo <= 600;
    // Presupuesto en PDF: solo si el modelo lo pidió y hay un cálculo real con items.
    const presupuesto = salida.presupuesto && presu ? { ...presu, nota: salida.notaTotal || "" } : null;
    // Toda cotización (haya PDF o no) se registra para el tablero de métricas (total neto, con bonificación aplicada).
    const cotizacion = presu ? { lineas: presu.lineas, total: presu.total, bruto: presu.bruto, bonificacion: presu.bonificacion, pdf: !!presupuesto } : null;
    return { texto, respuesta: salida.respuesta, fotos, enviarLista: salida.enviarLista && ctx.tieneLista, envio: salida.envio, derivar: salida.derivar, motivo: salida.motivo, memoria: salida.memoria, audio, presupuesto, cotizacion };
  }

  async function guardarMensaje(conversacionId, { waId = null, direccion, autor, tipo = "text", texto, usuarioId = null, error = null }) {
    const [r] = await db.query("INSERT IGNORE INTO wa_mensajes (conversacion_id, wa_id, direccion, autor, tipo, texto, usuario_id, error) VALUES (?,?,?,?,?,?,?,?)", [conversacionId, waId, direccion, autor, tipo, texto, usuarioId, error]);
    if (!r.affectedRows) return null; // repetido: Meta a veces avisa dos veces el mismo mensaje
    const resumen = corto(texto || `[${tipo}]`, 280);
    if (direccion === "IN") await db.query("UPDATE wa_conversaciones SET ultimo_texto = ?, ultimo_mensaje_en = NOW(), ultimo_cliente_en = NOW(), no_leidos = no_leidos + 1 WHERE id = ?", [resumen, conversacionId]);
    else await db.query("UPDATE wa_conversaciones SET ultimo_texto = ?, ultimo_mensaje_en = NOW() WHERE id = ?", [resumen, conversacionId]);
    return r.insertId;
  }

  /** Audios y fotos se pasan a texto con la IA: así el bot los entiende y en la bandeja se pueden leer. */
  /** Fotos reales que el equipo confirmó para cada producto: Map(codigo → [rutas]). */
  async function referencias() {
    const [rows] = await db.query("SELECT codigo, archivo FROM wa_fotos_referencia ORDER BY id DESC");
    const m = new Map();
    for (const r of rows) {
      const k = normCodigo(r.codigo);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(path.join(fotosDir, r.archivo));
    }
    return m;
  }

  /** Foto del cliente → qué producto es (ver fotosCatalogo.js). */
  async function reconocerFoto(media, textoCliente) {
    const { productos } = await contexto();
    const { vista, decision } = await fotos.reconocer({ ai, modelo: MODELO, media, textoCliente, productos, imagenesDir, referencias: await referencias() });
    return fotos.textoFoto({ vista, decision, productos, textoCliente });
  }

  /** Guarda la foto del cliente (fuera de la carpeta pública) para mostrarla en la bandeja y usarla de referencia. */
  async function guardarFotoCliente(mensajeId, media) {
    try {
      await fs.promises.mkdir(fotosDir, { recursive: true });
      const archivo = `${mensajeId}${media.mimeType === "image/png" ? ".png" : media.mimeType === "image/webp" ? ".webp" : ".jpg"}`;
      await fs.promises.writeFile(path.join(fotosDir, archivo), Buffer.from(media.data, "base64"));
      await db.query("UPDATE wa_mensajes SET media_archivo = ? WHERE id = ?", [archivo, mensajeId]);
    } catch (e) {
      console.error("[whatsapp] guardar foto:", e.message);
    }
  }

  async function aTexto(m, mensajeId = null) {
    if (!m.mediaId || !["audio", "image"].includes(m.tipo)) return m.texto;
    try {
      const media = await descargarMedia(m.mediaId);
      if (m.tipo === "image") {
        if (mensajeId) await guardarFotoCliente(mensajeId, media);
        return await reconocerFoto(media, m.texto);
      }
      const pedido =
        m.tipo === "audio"
          ? "Transcribí este audio de WhatsApp tal cual, en español. Devolvé solo la transcripción."
          : "Describí esta foto que mandó un cliente a una fábrica de productos de seguridad vial: qué producto se ve, color, forma, medidas aproximadas, texto visible y estado. Máximo 3 oraciones.";
      const r = await ai.models.generateContent({ model: MODELO, contents: [{ inlineData: media }, pedido], config: { temperature: 0 } });
      const t = String(r.text || "").trim();
      return m.tipo === "audio" ? `🎤 Audio: ${t}` : `📷 Foto: ${t}${m.texto ? `\nTexto del cliente: ${m.texto}` : ""}`;
    } catch (e) {
      console.error("[whatsapp] media:", e.message);
      return m.tipo === "audio" ? "🎤 [audio que no se pudo escuchar]" : `📷 [foto que no se pudo ver]${m.texto ? ` ${m.texto}` : ""}`;
    }
  }

  async function botGlobal() {
    return (await leerRegla(db, "whatsapp_bot_activo")) !== "0";
  }

  async function asegurarConversacion(telefono, nombre) {
    await db.query("INSERT INTO wa_conversaciones (telefono, nombre) VALUES (?, ?) ON DUPLICATE KEY UPDATE nombre = COALESCE(VALUES(nombre), nombre)", [telefono, nombre || null]);
    const [[conv]] = await db.query("SELECT * FROM wa_conversaciones WHERE telefono = ?", [telefono]);
    return conv;
  }

  async function derivar(conv, motivo) {
    await db.query(`UPDATE wa_conversaciones SET derivada = 1, motivo_derivacion = ?, pausado_hasta = NOW() + INTERVAL ${PAUSA_HORAS} HOUR WHERE id = ?`, [corto(motivo || "Pidió hablar con una persona", 290), conv.id]);
    await db.query("INSERT INTO wa_eventos (conversacion_id, tipo, motivo) VALUES (?, 'derivacion', ?)", [conv.id, corto(motivo || "Pidió hablar con una persona", 290)]).catch(() => {});
    crearNotificacion?.(db, { tipo: "WHATSAPP", titulo: `WhatsApp: ${conv.nombre || conv.telefono} necesita una persona`, texto: motivo || null, ruta: "whatsapp", roles: ROLES_AVISO, push: true });
  }

  async function recibir(m) {
    // ¿Entró por el número de compras? Entonces esta conversación es de la línea de compras (Aldana-OC).
    const esOC = !!(cfg().ocPhoneId && m.phoneNumberId && m.phoneNumberId === cfg().ocPhoneId);
    const conv = await asegurarConversacion(m.telefono, m.nombre);
    if (esOC && conv.linea !== "COMPRAS") {
      // Al pasar a compras, se marca el corte: Francisco ignora el historial previo de ventas (Aldana),
      // así no arrastra cotizaciones ni pedidos viejos de cuando este número habló como cliente. Además se
      // limpia una eventual pausa/derivación heredada de ventas, que si no dejaría a Francisco mudo.
      await db.query("UPDATE wa_conversaciones SET linea = 'COMPRAS', linea_desde = COALESCE(linea_desde, NOW()), pausado_hasta = NULL, derivada = 0, motivo_derivacion = NULL WHERE id = ?", [conv.id]).catch(() => {});
      conv.linea = "COMPRAS";
      conv.pausado_hasta = null;
    }
    // Primero se reserva el id del mensaje (evita procesar dos veces el mismo audio).
    const id = await guardarMensaje(conv.id, { waId: m.waId, direccion: "IN", autor: "CLIENTE", tipo: m.tipo, texto: m.mediaId && ["audio", "image"].includes(m.tipo) ? "…" : m.texto });
    if (!id) return;
    marcarLeido(m.waId, esOC ? cfg().ocPhoneId : undefined);
    if (m.mediaId && ["audio", "image"].includes(m.tipo)) {
      // Mientras se mira la foto o se escucha el audio, el bot no responde: si no, contestaría sin verla.
      procesandoMedia.set(conv.id, (procesandoMedia.get(conv.id) || 0) + 1);
      try {
        const texto = await aTexto(m, id);
        await db.query("UPDATE wa_mensajes SET texto = ? WHERE id = ?", [texto, id]);
        await db.query("UPDATE wa_conversaciones SET ultimo_texto = ? WHERE id = ?", [corto(texto, 280), conv.id]);
      } finally {
        const n = (procesandoMedia.get(conv.id) || 1) - 1;
        if (n > 0) procesandoMedia.set(conv.id, n);
        else procesandoMedia.delete(conv.id);
      }
    }
    programar(conv.id);
  }

  function programar(conversacionId) {
    clearTimeout(temporizadores.get(conversacionId));
    temporizadores.set(
      conversacionId,
      setTimeout(() => {
        temporizadores.delete(conversacionId);
        responder(conversacionId).catch((e) => console.error("[whatsapp] responder:", e.message));
      }, ESPERA_MS),
    );
  }

  async function responder(conversacionId) {
    if (ocupadas.has(conversacionId)) return void pendientes.add(conversacionId);
    if (procesandoMedia.get(conversacionId)) return; // cuando termine de mirar la foto/audio, vuelve a programar
    ocupadas.add(conversacionId);
    try {
      const [[conv]] = await db.query("SELECT * FROM wa_conversaciones WHERE id = ?", [conversacionId]);
      if (!conv) return;
      // Un jefe/colega del equipo de compras SIEMPRE recibe respuesta: una pausa heredada (p. ej. de cuando
      // este número hablaba como cliente con Aldana) no debe dejar a Francisco mudo con un colega. Los
      // proveedores y la línea de ventas respetan la pausa como siempre.
      let jefeCompras = null;
      if (conv.linea === "COMPRAS") { try { jefeCompras = await aldanaOC.jefeDeTelefono(db, conv.telefono); } catch { jefeCompras = null; } }
      if (!botPuedeResponder({ global: await botGlobal(), pausadoHasta: jefeCompras ? null : conv.pausado_hasta })) return;
      // Si hay corte de línea (linea_desde), solo se mira el historial desde ese momento: así Francisco
      // no ve lo que este número habló antes con Aldana (ventas). En ventas el corte es NULL y no filtra.
      const [mensajes] = await db.query("SELECT id, direccion, tipo, texto FROM (SELECT id, direccion, tipo, texto FROM wa_mensajes WHERE conversacion_id = ? AND error IS NULL AND (? IS NULL OR created_at >= ?) ORDER BY id DESC LIMIT ?) t ORDER BY id", [conversacionId, conv.linea_desde, conv.linea_desde, MAX_HISTORIAL]);
      const hasta = ultimoSinResponder(mensajes, conv.ultimo_in_respondido);
      if (!hasta) return; // ya se respondió todo
      await db.query("UPDATE wa_conversaciones SET ultimo_in_respondido = ? WHERE id = ?", [hasta, conversacionId]);
      // ¿Es un proveedor con una orden de compra en gestión? Entonces responde Aldana-compras
      // (precio y disponibilidad), no la vendedora. No afecta a ningún cliente.
      const esCompras = conv.linea === "COMPRAS";
      // En la línea de compras, si quien escribe es del equipo de compras (jefe/colega), Francisco
      // le responde como parte del mismo equipo, no como a un proveedor.
      if (esCompras) {
        try {
          const jefe = await aldanaOC.jefeDeTelefono(db, conv.telefono);
          if (jefe) { await aldanaOC.responderColega(jefe, conv, mensajes); return; }
        } catch (e) { console.error("[whatsapp] OC colega:", e.message); return; }
      }
      try {
        const ocProv = await aldanaOC.ocActivaDeTelefono(db, conv.telefono);
        if (ocProv) { await aldanaOC.responderProveedor(ocProv, conv, mensajes); return; }
      } catch (e) { console.error("[whatsapp] OC proveedor:", e.message); if (esCompras) return; }
      // En la línea de compras la vendedora nunca contesta: si no hay OC activa ni es del equipo, lo toma una persona.
      if (esCompras) { await derivar(conv, "Mensaje en la línea de compras sin OC activa."); return; }
      // ¿Ya lo saludamos hoy? (para que no salude dos veces en el día)
      const hoy = new Date().toISOString().slice(0, 10);
      const saludoGuardado = conv.ultimo_saludo_en ? new Date(conv.ultimo_saludo_en).toISOString().slice(0, 10) : null;
      const yaSaludoHoy = saludoGuardado === hoy;
      let r;
      try {
        r = await pensar(mensajes, conv.memoria || "", yaSaludoHoy, Number(conv.bonificacion) || 0);
      } catch (e) {
        console.error("[whatsapp] IA:", e.message);
        r = { texto: "Gracias por escribirnos. En un momento te responde alguien del equipo.", fotos: [], enviarLista: false, derivar: true, motivo: "El bot no pudo responder (error de la IA)." };
      }
      if (r.memoria && r.memoria !== (conv.memoria || "")) {
        await db.query("UPDATE wa_conversaciones SET memoria = ? WHERE id = ?", [r.memoria.slice(0, 600), conversacionId]).catch(() => {});
      }
      if (!yaSaludoHoy) {
        await db.query("UPDATE wa_conversaciones SET ultimo_saludo_en = ? WHERE id = ?", [hoy, conversacionId]).catch(() => {});
      }
      // Nota de voz: solo para explicaciones, si hay voz configurada y no está desactivada.
      let audioEnviado = false;
      if (r.audio && voz().vozConfigurada() && (await leerRegla(db, "wa_audio_activo")) !== "0") {
        try {
          const mp3 = await voz().sintetizar(r.respuesta);
          if (mp3) {
            const env = await enviarAudio(conv.telefono, mp3);
            await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "BOT", tipo: "audio", texto: `🎤 ${r.respuesta}` });
            audioEnviado = true;
          }
        } catch (e) {
          console.error("[whatsapp] audio:", e.message); // si falla, cae a texto
        }
      }
      if (!audioEnviado) {
        try {
          const env = await enviarTexto(conv.telefono, r.texto);
          await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "BOT", texto: r.texto });
        } catch (e) {
          await guardarMensaje(conversacionId, { direccion: "OUT", autor: "BOT", texto: r.texto, error: corto(e.message, 290) });
          throw e;
        }
      }
      for (const f of r.fotos) {
        try {
          const env = await enviarImagen(conv.telefono, f.url, f.nombre);
          await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "BOT", tipo: "image", texto: `📷 ${f.nombre}` });
        } catch (e) {
          console.error("[whatsapp] foto:", e.message);
        }
      }
      if (r.enviarLista) {
        try {
          const env = await enviarDocumento(conv.telefono, leerLista());
          await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "BOT", tipo: "document", texto: "📄 Lista de precios (PDF)" });
        } catch (e) {
          console.error("[whatsapp] lista:", e.message);
        }
      }
      if (r.presupuesto) {
        try {
          const pdf = presupuestoPdf({ cliente: conv.nombre || "", lineas: r.presupuesto.lineas, total: r.presupuesto.total, nota: r.presupuesto.nota, bonificacion: r.presupuesto.bonificacion, subtotal: r.presupuesto.bruto, descuento: r.presupuesto.descuento });
          const env = await enviarDocumento(conv.telefono, { nombre: pdf.nombre, datos: pdf.datos });
          await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "BOT", tipo: "document", texto: "📄 Presupuesto (PDF)" });
        } catch (e) {
          console.error("[whatsapp] presupuesto pdf:", e.message);
        }
      }
      if (r.cotizacion) {
        try {
          await db.query(
            "INSERT INTO wa_eventos (conversacion_id, tipo, total, items, pdf, detalle) VALUES (?, 'cotizacion', ?, ?, ?, ?)",
            [conversacionId, r.cotizacion.total, r.cotizacion.lineas.length, r.cotizacion.pdf ? 1 : 0, JSON.stringify(r.cotizacion.lineas.map((l) => ({ codigo: l.codigo, nombre: l.nombre, cantidad: l.cantidad, subtotal: l.subtotal })))],
          );
        } catch (e) {
          console.error("[whatsapp] evento cotizacion:", e.message);
        }
      }
      // Envío: cuando Aldana junta un destino nuevo, se registra y se avisa al equipo para que cotice el flete.
      if (r.envio) {
        const zona = textoEnvio(r.envio);
        if (zona && zona !== (conv.envio_zona || "")) {
          await db.query("UPDATE wa_conversaciones SET envio_zona = ? WHERE id = ?", [zona, conversacionId]).catch(() => {});
          await db.query("INSERT INTO wa_eventos (conversacion_id, tipo, motivo) VALUES (?, 'envio', ?)", [conversacionId, zona]).catch(() => {});
          crearNotificacion?.(db, { tipo: "WHATSAPP", titulo: `WhatsApp: envío a coordinar — ${r.envio.localidad}`, texto: `${conv.nombre || conv.telefono}: ${zona}`, ruta: "whatsapp", roles: ROLES_AVISO, push: true });
        }
      }
      if (r.derivar) await derivar(conv, r.motivo);
    } finally {
      ocupadas.delete(conversacionId);
      if (pendientes.delete(conversacionId)) programar(conversacionId);
    }
  }

  /** Mensaje escrito por una persona desde el módulo. Pausa el bot en esa conversación. */
  async function enviarPersona(conversacionId, texto, usuarioId) {
    const [[conv]] = await db.query("SELECT * FROM wa_conversaciones WHERE id = ?", [conversacionId]);
    if (!conv) throw Object.assign(new Error("No existe la conversación."), { status: 404 });
    if (!ventanaAbierta(conv.ultimo_cliente_en)) throw Object.assign(new Error("Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja escribirle hasta que vuelva a escribir."), { status: 409 });
    const env = await enviarTexto(conv.telefono, texto);
    await guardarMensaje(conversacionId, { waId: env?.messages?.[0]?.id, direccion: "OUT", autor: "PERSONA", texto, usuarioId });
    await db.query("UPDATE wa_conversaciones SET ultimo_in_respondido = (SELECT MAX(id) FROM wa_mensajes WHERE conversacion_id = ? AND direccion = 'IN') WHERE id = ?", [conversacionId, conversacionId]);
    await db.query(`UPDATE wa_conversaciones SET pausado_hasta = NOW() + INTERVAL ${PAUSA_HORAS} HOUR, derivada = 0, motivo_derivacion = NULL WHERE id = ?`, [conversacionId]);
  }

  // Aldana también gestiona órdenes de compra con proveedores: le damos la misma infraestructura
  // de envío y de conversación (sin afectar en nada el flujo de clientes). Si hay número de compras
  // configurado, Aldana-OC sale por ese número; si no, usa el de siempre (todo sigue igual).
  const phoneOC = () => cfg().ocPhoneId || cfg().phoneId;
  aldanaOC.configurar({
    db,
    enviarTexto: (to, texto) => enviarTexto(to, texto, phoneOC()),
    enviarReaccion: (to, messageId, emoji) => enviarReaccion(to, messageId, emoji, phoneOC()),
    enviarDocumento: (to, doc) => enviarDocumento(to, doc, phoneOC()),
    enviarPlantilla: (to, opciones) => enviarPlantillaDocumento(to, opciones, phoneOC()),
    guardarMensaje, asegurarConversacion, crearNotificacion, modelo: CLAUDE_MODELO,
    responder, // para el botón "Responder ahora" del panel de OC
  });

  return { recibir, pensar, enviarPersona, botGlobal, responder, contexto, guardarMensaje, asegurarConversacion, derivar, fotosDir };
}

// ---------------------------------------------------------------- rutas

function registrarRutasWhatsapp(app, { db, requirePermiso, bot }) {
  // Público: verificación del webhook (Meta la llama una vez al configurarlo).
  app.get("/api/public/whatsapp/webhook", (req, res) => {
    const c = cfg();
    if (req.query["hub.mode"] === "subscribe" && c.verifyToken && req.query["hub.verify_token"] === c.verifyToken) return res.status(200).send(String(req.query["hub.challenge"] || ""));
    res.sendStatus(403);
  });

  // Público: mensajes entrantes. Se contesta 200 enseguida (Meta reintenta si tarda) y se procesa después.
  app.post("/api/public/whatsapp/webhook", (req, res) => {
    const c = cfg();
    if (!configurado(c)) {
      console.warn("[whatsapp] webhook rechazado: faltan variables WHATSAPP_* en el .env");
      return res.sendStatus(401);
    }
    if (!firmaValida(req.rawBody, req.headers["x-hub-signature-256"], c.appSecret)) {
      console.warn(`[whatsapp] webhook rechazado: firma inválida (¿WHATSAPP_APP_SECRET correcto?) firma=${req.headers["x-hub-signature-256"] ? "sí" : "no"} cuerpo=${req.rawBody ? req.rawBody.length : 0} bytes`);
      return res.sendStatus(401);
    }
    res.sendStatus(200);
    if (tieneLlamadas(req.body)) reenviarLlamada(req.rawBody);
    const mensajes = extraerMensajes(req.body);
    console.log(`[whatsapp] webhook recibido: ${mensajes.length} mensaje(s)`);
    for (const m of mensajes) bot.recibir(m).catch((e) => console.error("[whatsapp] recibir:", e.message));
  });

  const permiso = requirePermiso("whatsapp");
  const err = (res, e) => res.status(e.status || 500).json({ error: e.message });

  app.get("/api/whatsapp/estado", permiso, async (req, res) => {
    try {
      const c = cfg();
      const faltan = [!c.token && "WHATSAPP_TOKEN", !c.phoneId && "WHATSAPP_PHONE_NUMBER_ID", !c.verifyToken && "WHATSAPP_VERIFY_TOKEN", !c.appSecret && "WHATSAPP_APP_SECRET"].filter(Boolean);
      res.json({ configurado: !faltan.length, faltan, botActivo: await bot.botGlobal(), webhook: `${c.base}/api/public/whatsapp/webhook` });
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/tablero", permiso, async (req, res) => {
    try {
      const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 30, 1), 365);
      const desde = `NOW() - INTERVAL ${dias} DAY`;
      const [[consultas]] = await db.query(
        `SELECT COUNT(DISTINCT conversacion_id) AS conversaciones, COUNT(*) AS mensajes
         FROM wa_mensajes WHERE direccion = 'IN' AND created_at >= ${desde}`,
      );
      const [[cot]] = await db.query(
        `SELECT COUNT(*) AS cantidad, COALESCE(SUM(total), 0) AS monto, COALESCE(SUM(pdf), 0) AS con_pdf
         FROM wa_eventos WHERE tipo = 'cotizacion' AND created_at >= ${desde}`,
      );
      const [[der]] = await db.query(
        `SELECT COUNT(*) AS cantidad, COUNT(DISTINCT conversacion_id) AS conversaciones
         FROM wa_eventos WHERE tipo = 'derivacion' AND created_at >= ${desde}`,
      );
      const [[env]] = await db.query(
        `SELECT COUNT(*) AS cantidad, COUNT(DISTINCT conversacion_id) AS conversaciones
         FROM wa_eventos WHERE tipo = 'envio' AND created_at >= ${desde}`,
      );
      const totalConsultas = Number(consultas.conversaciones) || 0;
      const convDerivadas = Number(der.conversaciones) || 0;
      const resueltas = Math.max(totalConsultas - convDerivadas, 0);
      const pctResueltas = totalConsultas ? Math.round((resueltas / totalConsultas) * 100) : 0;
      // Productos top: se agregan las líneas de cada cotización (JSON) en memoria.
      const [lineasCot] = await db.query(
        `SELECT detalle FROM wa_eventos WHERE tipo = 'cotizacion' AND detalle IS NOT NULL AND created_at >= ${desde}`,
      );
      const porProducto = new Map();
      for (const row of lineasCot) {
        let lineas = [];
        try {
          lineas = JSON.parse(row.detalle) || [];
        } catch {
          lineas = [];
        }
        for (const l of lineas) {
          const clave = l.codigo || l.nombre || "—";
          const acc = porProducto.get(clave) || { codigo: l.codigo || "", nombre: l.nombre || clave, veces: 0, cantidad: 0, monto: 0 };
          acc.veces += 1;
          acc.cantidad += Number(l.cantidad) || 0;
          acc.monto += Number(l.subtotal) || 0;
          porProducto.set(clave, acc);
        }
      }
      const productosTop = [...porProducto.values()].sort((a, b) => b.veces - a.veces || b.monto - a.monto).slice(0, 8);
      // Serie diaria de consultas (mensajes de clientes) para el mini gráfico.
      const [serie] = await db.query(
        `SELECT DATE(created_at) AS dia, COUNT(*) AS mensajes, COUNT(DISTINCT conversacion_id) AS clientes
         FROM wa_mensajes WHERE direccion = 'IN' AND created_at >= ${desde}
         GROUP BY DATE(created_at) ORDER BY dia`,
      );
      res.json({
        dias,
        consultas: { conversaciones: totalConsultas, mensajes: Number(consultas.mensajes) || 0 },
        cotizaciones: { cantidad: Number(cot.cantidad) || 0, monto: Number(cot.monto) || 0, conPdf: Number(cot.con_pdf) || 0 },
        derivaciones: { cantidad: Number(der.cantidad) || 0, conversaciones: convDerivadas },
        envios: { cantidad: Number(env.cantidad) || 0, conversaciones: Number(env.conversaciones) || 0 },
        resolucion: { resueltas, derivadas: convDerivadas, pctResueltas },
        productosTop,
        serie: serie.map((s) => ({ dia: s.dia instanceof Date ? s.dia.toISOString().slice(0, 10) : String(s.dia).slice(0, 10), mensajes: Number(s.mensajes) || 0, clientes: Number(s.clientes) || 0 })),
      });
    } catch (e) {
      err(res, e);
    }
  });

  app.post("/api/whatsapp/bot", permiso, async (req, res) => {
    try {
      await guardarRegla(db, "whatsapp_bot_activo", req.body?.activo ? "1" : "0");
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/conversaciones", permiso, async (req, res) => {
    try {
      // Solo clientes (Aldana). Las conversaciones de compras (Francisco ↔ proveedor) se ven en el panel de OC.
      const [rows] = await db.query("SELECT id, telefono, nombre, bonificacion, cuit, envio_zona, pausado_hasta, pausado_hasta > NOW() AS pausado, derivada, motivo_derivacion, no_leidos, ultimo_texto, ultimo_mensaje_en, ultimo_cliente_en, ultimo_cliente_en > (NOW() - INTERVAL 24 HOUR) AS ventana FROM wa_conversaciones WHERE linea IS NULL OR linea <> 'COMPRAS' ORDER BY derivada DESC, ultimo_mensaje_en DESC LIMIT 200");
      res.json(rows);
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/conversaciones/:id/mensajes", permiso, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT id, direccion, autor, tipo, texto, error, created_at, media_archivo IS NOT NULL AS tiene_foto, producto_confirmado FROM (SELECT * FROM wa_mensajes WHERE conversacion_id = ? ORDER BY id DESC LIMIT 300) t ORDER BY id", [req.params.id]);
      await db.query("UPDATE wa_conversaciones SET no_leidos = 0 WHERE id = ?", [req.params.id]);
      res.json(rows);
    } catch (e) {
      err(res, e);
    }
  });

  app.post("/api/whatsapp/conversaciones/:id/enviar", permiso, async (req, res) => {
    try {
      const texto = String(req.body?.texto || "").trim();
      if (!texto) return res.status(400).json({ error: "Escribí un mensaje." });
      await bot.enviarPersona(Number(req.params.id), texto.slice(0, 4000), req.user?.id || null);
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  // Datos comerciales del cliente: bonificación (% que Aldana aplica sola) y CUIT.
  app.post("/api/whatsapp/conversaciones/:id/cliente", permiso, async (req, res) => {
    try {
      const b = Number(req.body?.bonificacion);
      const bonificacion = Number.isFinite(b) ? Math.min(Math.max(b, 0), 100) : 0;
      const cuit = String(req.body?.cuit || "").replace(/[^0-9-]/g, "").slice(0, 20) || null;
      const [r] = await db.query("UPDATE wa_conversaciones SET bonificacion = ?, cuit = ? WHERE id = ?", [bonificacion, cuit, req.params.id]);
      if (!r.affectedRows) return res.status(404).json({ error: "No existe la conversación." });
      res.json({ ok: true, bonificacion, cuit });
    } catch (e) {
      err(res, e);
    }
  });

  // Devolverle la conversación al bot (o pausarlo a mano).
  app.post("/api/whatsapp/conversaciones/:id/bot", permiso, async (req, res) => {
    try {
      if (req.body?.activo) await db.query("UPDATE wa_conversaciones SET pausado_hasta = NULL, derivada = 0, motivo_derivacion = NULL WHERE id = ?", [req.params.id]);
      else await db.query(`UPDATE wa_conversaciones SET pausado_hasta = NOW() + INTERVAL ${PAUSA_HORAS} HOUR WHERE id = ?`, [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  // Foto que mandó el cliente (no es pública: solo con sesión y permiso).
  app.get("/api/whatsapp/mensajes/:id/foto", permiso, async (req, res) => {
    try {
      const [[m]] = await db.query("SELECT media_archivo FROM wa_mensajes WHERE id = ?", [req.params.id]);
      if (!m?.media_archivo || m.media_archivo.includes("..")) return res.sendStatus(404);
      res.sendFile(path.join(bot.fotosDir, m.media_archivo), (e) => e && !res.headersSent && res.sendStatus(404));
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/productos", permiso, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT codigo, nombre FROM productos WHERE codigo IS NOT NULL AND codigo <> '' ORDER BY codigo");
      res.json(rows);
    } catch (e) {
      err(res, e);
    }
  });

  // El equipo dice qué producto era la foto: queda como foto de referencia de ese producto para las próximas.
  app.post("/api/whatsapp/mensajes/:id/producto", permiso, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const codigo = String(req.body?.codigo || "").trim();
      const [[m]] = await db.query("SELECT media_archivo FROM wa_mensajes WHERE id = ? AND direccion = 'IN'", [id]);
      if (!m?.media_archivo) return res.status(404).json({ error: "Ese mensaje no tiene una foto guardada." });
      if (!codigo) {
        await db.query("DELETE FROM wa_fotos_referencia WHERE mensaje_id = ?", [id]);
        await db.query("UPDATE wa_mensajes SET producto_confirmado = NULL WHERE id = ?", [id]);
        return res.json({ ok: true });
      }
      const [[p]] = await db.query("SELECT codigo, nombre FROM productos WHERE codigo = ?", [codigo]);
      if (!p) return res.status(400).json({ error: "Ese código no está en el catálogo." });
      await db.query(
        "INSERT INTO wa_fotos_referencia (codigo, archivo, mensaje_id, usuario_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE codigo = VALUES(codigo), usuario_id = VALUES(usuario_id)",
        [p.codigo, m.media_archivo, id, req.user?.id || null],
      );
      await db.query("UPDATE wa_mensajes SET producto_confirmado = ? WHERE id = ?", [p.codigo, id]);
      res.json({ ok: true, codigo: p.codigo, nombre: p.nombre });
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/reglas", permiso, async (req, res) => {
    try {
      res.json({ reglas: (await leerRegla(db, "prompt_whatsapp")) || "" });
    } catch (e) {
      err(res, e);
    }
  });

  app.post("/api/whatsapp/reglas", permiso, async (req, res) => {
    try {
      await guardarRegla(db, "prompt_whatsapp", String(req.body?.reglas || "").slice(0, 20000));
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  app.get("/api/whatsapp/correcciones", permiso, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT id, pregunta, respuesta, created_at FROM wa_correcciones WHERE activa = 1 ORDER BY id DESC");
      res.json(rows);
    } catch (e) {
      err(res, e);
    }
  });

  app.post("/api/whatsapp/correcciones", permiso, async (req, res) => {
    try {
      const pregunta = String(req.body?.pregunta || "").trim();
      const respuesta = String(req.body?.respuesta || "").trim();
      if (pregunta.length < 2 || respuesta.length < 2) return res.status(400).json({ error: "Completá lo que preguntó el cliente y cómo hay que responder." });
      await db.query("INSERT INTO wa_correcciones (pregunta, respuesta, creada_por) VALUES (?,?,?)", [pregunta.slice(0, 2000), respuesta.slice(0, 3000), req.user?.id || null]);
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  app.delete("/api/whatsapp/correcciones/:id", permiso, async (req, res) => {
    try {
      await db.query("UPDATE wa_correcciones SET activa = 0 WHERE id = ?", [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      err(res, e);
    }
  });

  // Probar el bot sin WhatsApp: recibe la charla y devuelve lo que respondería (no envía nada).
  app.post("/api/whatsapp/probar", permiso, async (req, res) => {
    try {
      const mensajes = (Array.isArray(req.body?.mensajes) ? req.body.mensajes : [])
        .slice(-MAX_HISTORIAL)
        .map((m) => ({ direccion: m.deCliente ? "IN" : "OUT", tipo: "text", texto: String(m.texto || "").slice(0, 2000) }));
      if (!mensajes.length || mensajes[mensajes.length - 1].direccion !== "IN") return res.status(400).json({ error: "Escribí un mensaje como si fueras el cliente." });
      const r = await bot.pensar(mensajes);
      res.json({ texto: r.texto, fotos: r.fotos, enviarLista: r.enviarLista, derivar: r.derivar, motivo: r.motivo });
    } catch (e) {
      err(res, e);
    }
  });
}

module.exports = {
  catalogoBreve,
  firmaValida,
  extraerMensajes,
  parsearJson,
  catalogoTexto,
  calcularItems,
  aplicarBonificacion,
  textoCalculo,
  normalizarEnvio,
  textoEnvio,
  botPuedeResponder,
  ultimoSinResponder,
  ventanaAbierta,
  historialContents,
  normalizarSalida,
  textoWhatsapp,
  instrucciones,
  llamarClaude,
  urlFotoPublica,
  tieneLlamadas,
  corto,
  enviarTexto,
  enviarPlantillaDocumento,
  diagnosticoPlantilla,
  normalizarTelefono,
  whatsappConfigurado: () => configurado(),
  asegurarTablasWhatsapp,
  crearBotWhatsapp,
  registrarRutasWhatsapp,
};
