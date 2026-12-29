"use strict";
// Espejo local de los productos comerciales del equipo web.
//
// La tabla "productos" de la web (base conoflex_ar_2, en OTRO servidor) es la fuente de verdad
// de los datos comerciales (código, modelo, precio, descripción, usos, prompt para IA). Para que
// la IA que redacta los borradores de mail trabaje con datos correctos y actualizados SIN consumir
// recursos del servidor del equipo web, ellos nos "empujan" cada cambio a un endpoint propio
// (push), y nosotros guardamos una copia local acá, en la tabla `productos_web`.
//
// - No se mezcla con el catálogo del ERP ni con la tabla `productos` local: es un espejo aparte.
// - El endpoint de ingreso va protegido por un token (PRODUCTOS_SYNC_TOKEN), no por sesión/JWT,
//   porque lo llama un sistema externo. La validación del token vive en server.js (requireAuth),
//   igual que el sync del reloj.
// - El HTML de las descripciones se limpia a texto plano (la IA no quiere etiquetas ni entidades).
//
// Todo lo "puro" (sin base de datos) se exporta para poder probarlo.

// --- Limpieza de HTML a texto plano -------------------------------------------------------------

// Entidades HTML más comunes en las descripciones de la web (español + símbolos técnicos).
const ENTIDADES = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  ntilde: "ñ", Ntilde: "Ñ", uuml: "ü", Uuml: "Ü", uml: "¨",
  ordm: "º", ordf: "ª", deg: "°", plusmn: "±", times: "×", divide: "÷",
  Oslash: "Ø", oslash: "ø", micro: "µ", frac12: "½", frac14: "¼", frac34: "¾",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…",
  ndash: "–", mdash: "—", middot: "·", bull: "•", laquo: "«", raquo: "»",
  euro: "€", pound: "£", cent: "¢", copy: "©", reg: "®", trade: "™",
};

/** Decodifica entidades HTML (nombradas conocidas + numéricas decimales y hexadecimales). */
function decodificarEntidades(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, cuerpo) => {
    if (cuerpo[0] === "#") {
      const cod = cuerpo[1] === "x" || cuerpo[1] === "X" ? parseInt(cuerpo.slice(2), 16) : parseInt(cuerpo.slice(1), 10);
      return Number.isFinite(cod) ? String.fromCodePoint(cod) : full;
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES, cuerpo) ? ENTIDADES[cuerpo] : full;
  });
}

/**
 * Convierte el HTML del campo descripción/usos en texto plano prolijo:
 *  - saca <style>/<script>, convierte <br>, </p>, </div> y fin de <li> en saltos de línea,
 *    y cada <li> en un guion ("- "),
 *  - borra el resto de las etiquetas, decodifica entidades y colapsa espacios y líneas en blanco.
 */
function limpiarHtml(html) {
  if (html == null) return "";
  let t = String(html);
  t = t.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "");
  t = t.replace(/<li[^>]*>/gi, "\u0001"); // marca de viñeta (sobrevive al colapso de espacios)
  t = t.replace(/<br\s*\/?>/gi, "\n");
  t = t.replace(/<\/(p|div|li|ul|ol|tr|h[1-6])>/gi, "\n");
  t = t.replace(/<[^>]+>/g, " ");
  t = decodificarEntidades(t);
  t = t.replace(/\r\n?/g, "\n");
  t = t.replace(/[ \t\u00a0]+/g, " "); // espacios repetidos (incluye &nbsp; ya decodificado)
  t = t.replace(/ *\n */g, "\n"); // sin espacios al borde de cada línea
  t = t.replace(/\s*\u0001\s*/g, "\n- "); // cada viñeta pega con su texto, en su propia línea
  t = t.replace(/ +([.,;:!?])/g, "$1"); // sin espacio antes de puntuación
  t = t.replace(/\n{3,}/g, "\n\n"); // como mucho una línea en blanco
  return t.trim();
}

// --- Mapeo de un producto de la web a nuestra fila -----------------------------------------------

/** Pasa 0/1, "0"/"1", true/false, "si"/"no" a 1 u 0. `porDefecto` si viene vacío. */
function aBooleano(v, porDefecto = 1) {
  if (v === undefined || v === null || v === "") return porDefecto;
  if (typeof v === "boolean") return v ? 1 : 0;
  const s = String(v).trim().toLowerCase();
  if (["1", "true", "si", "sí", "activo"].includes(s)) return 1;
  if (["0", "false", "no", "inactivo", "baja"].includes(s)) return 0;
  return porDefecto;
}

/** Número o null (acepta coma decimal). */
function aNumeroONull(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Normaliza un producto que manda la web a la fila de `productos_web`.
 * Tolerante: acepta tanto los nombres de columna de la web (prod_cod, prod_modelo, …) como alias
 * cortos (codigo, modelo, precio, descripcion, usos). Devuelve null si no hay prod_id usable.
 */
function mapearProducto(p, { monedaPorDefecto = "USD" } = {}) {
  if (!p || typeof p !== "object") return null;
  const prodId = Number(p.prod_id ?? p.id ?? p.prodId);
  if (!Number.isInteger(prodId) || prodId <= 0) return null;
  const moneda = String(p.moneda || p.prod_moneda || monedaPorDefecto).trim().toUpperCase().slice(0, 8) || monedaPorDefecto;
  return {
    prod_id: prodId,
    codigo: String(p.prod_cod ?? p.codigo ?? "").trim().slice(0, 100),
    modelo: String(p.prod_modelo ?? p.modelo ?? "").trim().slice(0, 150),
    precio: aNumeroONull(p.prod_precio ?? p.precio),
    moneda,
    descripcion: limpiarHtml(p.prod_desc ?? p.descripcion ?? ""),
    usos: limpiarHtml(p.usos_recomendados ?? p.usos ?? ""),
    prompt_ia: String(p.prompt_ia ?? "").trim(),
    activo: aBooleano(p.activo, 1),
  };
}

/** Toma el cuerpo del request (un producto o {productos:[...]} o un array) y devuelve filas válidas. */
function filasDesdeCuerpo(body, opts) {
  const crudos = Array.isArray(body) ? body : Array.isArray(body?.productos) ? body.productos : body ? [body] : [];
  const filas = [];
  for (const c of crudos) {
    const fila = mapearProducto(c, opts);
    if (fila) filas.push(fila);
  }
  return filas;
}

// --- Base de datos -------------------------------------------------------------------------------

async function asegurarTablaProductosWeb(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS productos_web (
    prod_id INT PRIMARY KEY,
    codigo VARCHAR(100) NOT NULL DEFAULT '',
    modelo VARCHAR(150) NOT NULL DEFAULT '',
    precio DECIMAL(20,7) NULL,
    moneda VARCHAR(8) NOT NULL DEFAULT 'USD',
    descripcion MEDIUMTEXT NULL,
    usos MEDIUMTEXT NULL,
    prompt_ia MEDIUMTEXT NULL,
    activo TINYINT(1) NOT NULL DEFAULT 1,
    actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    sincronizado_en DATETIME NULL,
    KEY idx_codigo (codigo),
    KEY idx_activo (activo)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

const COLUMNAS = ["prod_id", "codigo", "modelo", "precio", "moneda", "descripcion", "usos", "prompt_ia", "activo"];

/** Upsert (inserta o actualiza por prod_id) de un lote de filas ya mapeadas. Devuelve cuántas. */
async function upsertFilas(db, filas) {
  if (!filas.length) return 0;
  const valores = filas.map((f) => [...COLUMNAS.map((c) => f[c]), new Date()]);
  const asignaciones = COLUMNAS.filter((c) => c !== "prod_id").map((c) => `${c} = VALUES(${c})`).join(", ");
  await db.query(
    `INSERT INTO productos_web (${COLUMNAS.join(", ")}, sincronizado_en) VALUES ?
     ON DUPLICATE KEY UPDATE ${asignaciones}, sincronizado_en = VALUES(sincronizado_en)`,
    [valores],
  );
  return filas.length;
}

/**
 * Reconciliación (lista completa diaria, la "red de seguridad"): guarda todas las filas recibidas
 * y da de baja (activo = 0) las que ya no estén en la lista — así no quedan colgados productos que
 * la web borró y cuyo aviso se haya perdido. No borra filas: solo las desactiva.
 */
async function reconciliar(db, filas) {
  await upsertFilas(db, filas);
  const ids = filas.map((f) => f.prod_id);
  let desactivados = 0;
  if (ids.length) {
    const [r] = await db.query("UPDATE productos_web SET activo = 0 WHERE prod_id NOT IN (?) AND activo = 1", [ids]);
    desactivados = r.affectedRows || 0;
  }
  return { recibidos: filas.length, desactivados };
}

// --- Rutas ---------------------------------------------------------------------------------------

// Las dos rutas de ingreso (POST) las autoriza requireAuth en server.js con PRODUCTOS_SYNC_TOKEN
// (header x-sync-token). Acá se registran sin requirePermiso porque el que llama es el equipo web,
// no un usuario con sesión. La ruta de lectura (GET) sí es para la app, con sesión y rol.
function registrarRutasProductosWeb(app, { db, autenticarToken, autorizarRoles }) {
  const monedaPorDefecto = (process.env.PRODUCTOS_WEB_MONEDA || "USD").toUpperCase();

  // Cambio puntual: un producto o varios. Lo normal es que manden uno por cada alta/edición/baja.
  app.post("/api/productos-web/sync", async (req, res) => {
    try {
      const filas = filasDesdeCuerpo(req.body, { monedaPorDefecto });
      if (!filas.length) return res.status(400).json({ error: "No llegó ningún producto con prod_id válido." });
      await upsertFilas(db, filas);
      res.json({ ok: true, recibidos: filas.length });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Lista completa (red de seguridad, 1 vez al día): guarda todo y desactiva lo que ya no está.
  app.post("/api/productos-web/sync-completo", async (req, res) => {
    try {
      const filas = filasDesdeCuerpo(req.body, { monedaPorDefecto });
      if (!filas.length) return res.status(400).json({ error: "La lista completa llegó vacía." });
      const r = await reconciliar(db, filas);
      res.json({ ok: true, ...r });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Lectura para la app (ver qué se sincronizó / probar). Con sesión y rol.
  app.get("/api/productos-web", autenticarToken, autorizarRoles("ADMIN", "COMERCIAL"), async (req, res) => {
    try {
      const [[tot]] = await db.query("SELECT COUNT(*) AS total, SUM(activo = 1) AS activos, MAX(sincronizado_en) AS ultimo FROM productos_web");
      const [rows] = await db.query(
        "SELECT prod_id, codigo, modelo, precio, moneda, activo, actualizado_en, sincronizado_en FROM productos_web ORDER BY codigo ASC LIMIT 1000",
      );
      res.json({
        total: Number(tot.total || 0),
        activos: Number(tot.activos || 0),
        ultimo_sync: tot.ultimo,
        productos: rows.map((r) => ({ ...r, precio: r.precio != null ? Number(r.precio) : null, activo: !!r.activo })),
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
}

module.exports = {
  limpiarHtml,
  decodificarEntidades,
  mapearProducto,
  filasDesdeCuerpo,
  asegurarTablaProductosWeb,
  upsertFilas,
  reconciliar,
  registrarRutasProductosWeb,
};
