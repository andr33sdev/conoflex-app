// Módulo "Fuera de línea" para VENTAS: lista de MODELOS (productos terminados agrupados sin importar color ni
// pack) que están discontinuos y hay que darles salida hasta agotar stock. Se reemplaza un modelo por uno o más
// modelos. Un "modelo" es el código base del producto terminado: lo que va antes del primer espacio del código
// (ej.: "2071LE-2R NA X10" → modelo "2071LE-2R"), que agrupa todas sus variantes de color y pack. Pensado para
// ventas: habla de modelos de producto, no de semielaborados. El stock disponible se deriva por detrás de las
// ingenierías de las variantes; la foto/medidas/precio se toman del catálogo por código cuando hay.

const fs = require("fs");
const path = require("path");
let sharp = null;
try { sharp = require("sharp"); } catch { sharp = null; }
const { Pdf, ancho, logoConoflex } = require("./agentes/pdf");

const IMAGENES_DIR = path.join(__dirname, "public/imagenes");
/** Lee una imagen de /imagenes y la devuelve como JPEG cuadrado (buffer) para el PDF. null si no se puede. */
async function imagenJpeg(url, w = 660, h = 450) {
  if (!url || !sharp) return null;
  const i = String(url).indexOf("/imagenes/");
  if (i < 0) return null;
  const nombre = path.basename(String(url).slice(i + "/imagenes/".length).split(/[?#]/)[0]);
  try {
    // Marco apaisado con "contain" sobre fondo blanco: se ve el producto entero,
    // sin recortar ni "zoomear", y sin deformar al dibujarlo en el PDF (mismo aspecto).
    return await sharp(path.join(IMAGENES_DIR, nombre)).resize(w, h, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
  } catch {
    return null;
  }
}

const CANALES = [
  { id: "MAYORISTA", nombre: "Lista Mayorista" },
  { id: "ML", nombre: "MercadoLibre" },
];
const CANAL_IDS = CANALES.map((c) => c.id);
const ESTADOS = ["ACTIVO", "PAUSADO"];

/** Código base (modelo) de un producto terminado: lo que va antes del primer espacio, en mayúsculas. */
function modeloDeCodigo(codigo) {
  return String(codigo || "").trim().toUpperCase().split(/\s+/)[0] || "";
}

/** Nombre del modelo a partir del nombre de una variante: saca la parte de color ("… C: NARANJA") y el pack. */
function nombreModelo(nombre) {
  let s = String(nombre || "").trim();
  const i = s.search(/\s+C:\s*/i); // marca de color, ej "REF. C: NARANJA"
  if (i >= 0) s = s.slice(0, i);
  s = s.replace(/\s+PACK\s+X?\d+\s*$/i, ""); // por las dudas, pack suelto al final
  return s.trim();
}

/** Deja solo canales válidos, sin repetidos, en el orden canónico. Acepta array o "MAYORISTA,ML". */
function limpiarCanales(v) {
  const crudos = (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim().toUpperCase());
  return CANAL_IDS.filter((id) => crudos.includes(id));
}

/** Lista de modelos (códigos base) válidos, sin repetidos. */
function limpiarModelos(v) {
  return [...new Set((Array.isArray(v) ? v : []).map((x) => modeloDeCodigo(x)).filter(Boolean))];
}

/** Unidades disponibles de una variante a partir de los componentes de su receta activa (el que limita manda).
 *  componentes: [{ cantidad, stock }]. Devuelve null si no hay receta utilizable. */
function unidadesDisponibles(componentes) {
  if (!componentes || !componentes.length) return null;
  let min = Infinity;
  for (const c of componentes) {
    const cant = Number(c.cantidad) || 0;
    if (cant <= 0) continue;
    min = Math.min(min, Math.floor((Number(c.stock) || 0) / cant));
  }
  return min === Infinity ? null : Math.max(0, min);
}

/** Suma las unidades disponibles de las variantes de un modelo. null si ninguna se pudo calcular. */
function sumaDisponibles(ptIds, dispMap) {
  let any = false;
  let total = 0;
  for (const id of ptIds || []) {
    const u = dispMap.get(id);
    if (u != null) { any = true; total += u; }
  }
  return any ? total : null;
}

/** Recomendación simple y en lenguaje de ventas. nivel: ok | accion | aviso | baja | pausado. */
function recomendacion({ unidades, canales, estado }) {
  if (estado === "PAUSADO") return { nivel: "pausado", texto: "Pausado: no se está ofreciendo." };
  if (unidades === 0) return { nivel: "baja", texto: "Sin stock: ya se agotó. Podés darlo de baja." };
  if (!canales.length) return { nivel: "accion", texto: "Falta asignarle un canal de salida." };
  if (unidades == null) return { nivel: "aviso", texto: "No se pudo calcular el stock disponible." };
  const nombres = canales.map((id) => (CANALES.find((c) => c.id === id) || {}).nombre).join(" y ");
  return { nivel: "ok", texto: `En salida por ${nombres}.` };
}

/** Valida y normaliza el cuerpo de alta/edición. Devuelve {valor} o {error}. */
function validar(b) {
  const modelo = modeloDeCodigo(b.modelo);
  if (!modelo) return { error: "Elegí el modelo fuera de línea." };
  const reemplaza = limpiarModelos(b.reemplaza).filter((m) => m !== modelo);
  const canales = limpiarCanales(b.canales);
  const estado = ESTADOS.includes(b.estado) ? b.estado : "ACTIVO";
  const fecha_inicio = b.fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_inicio) ? b.fecha_inicio : null;
  const nota = b.nota ? String(b.nota).trim().slice(0, 500) : null;
  const semielaborado_id = b.semielaborado_id ? Number(b.semielaborado_id) : null;
  if (semielaborado_id !== null && (!Number.isInteger(semielaborado_id) || semielaborado_id <= 0)) return { error: "El semielaborado elegido no es válido." };
  let descuento = null;
  if (b.descuento !== undefined && b.descuento !== null && String(b.descuento).trim() !== "") {
    descuento = Number(b.descuento);
    if (!Number.isFinite(descuento) || descuento < 0 || descuento > 100) return { error: "El descuento adicional debe ser un porcentaje entre 0 y 100." };
    descuento = Math.round(descuento * 100) / 100;
  }
  return { valor: { modelo, reemplaza, canales, estado, fecha_inicio, nota, semielaborado_id, descuento } };
}

/** Stock total disponible de un semielaborado (suma de depósitos, nunca negativo). */
function stockSemi(s) {
  return Math.max(0, (Number(s.stock_33) || 0) + (Number(s.stock_26) || 0) + (Number(s.stock_ayolas) || 0) + (Number(s.stock_37) || 0));
}

async function asegurarTablaFueraLinea(db) {
  // Si la tabla no está a nivel modelo (versiones anteriores: semielaborado_id, producto_id o
  // producto_terminado_id), se descarta para rehacer el modelo. Módulo nuevo, sin datos reales que preservar.
  const [col] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = 'modelo'");
  if (!col[0].n) {
    await db.query("DROP TABLE IF EXISTS fuera_linea_reemplaza");
    await db.query("DROP TABLE IF EXISTS productos_fuera_linea");
  }
  await db.query(`CREATE TABLE IF NOT EXISTS productos_fuera_linea (
    id INT AUTO_INCREMENT PRIMARY KEY,
    modelo VARCHAR(100) NOT NULL,
    canales VARCHAR(120) NOT NULL DEFAULT '',
    fecha_inicio DATE NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'ACTIVO',
    nota TEXT NULL,
    foto_actual TEXT NULL,
    foto_reemplazo TEXT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    autor_nombre VARCHAR(120) NULL,
    UNIQUE KEY uq_modelo (modelo)
  )`);
  // Imágenes del cambio (qué es hoy / qué lo reemplaza): se agregan si la tabla ya existía sin ellas.
  for (const c of ["foto_actual", "foto_reemplazo"]) {
    const [ex] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = ?", [c]);
    if (!ex[0].n) await db.query(`ALTER TABLE productos_fuera_linea ADD COLUMN ${c} TEXT NULL`);
  }
  // Semielaborado del que se toma el stock de referencia (ej. la base). Opcional.
  const [sc] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = 'semielaborado_id'");
  if (!sc[0].n) await db.query("ALTER TABLE productos_fuera_linea ADD COLUMN semielaborado_id INT NULL");
  // Descuento adicional (%) opcional: se suma al descuento que ya tenga el presupuesto.
  const [dc] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = 'descuento'");
  if (!dc[0].n) await db.query("ALTER TABLE productos_fuera_linea ADD COLUMN descuento DECIMAL(5,2) NULL");
  await db.query(`CREATE TABLE IF NOT EXISTS fuera_linea_reemplaza (
    fuera_id INT NOT NULL,
    modelo VARCHAR(100) NOT NULL,
    PRIMARY KEY (fuera_id, modelo),
    KEY idx_fuera (fuera_id)
  )`);
  // Vendedoras a las que se les manda la lista por WhatsApp (nombre + número).
  await db.query(`CREATE TABLE IF NOT EXISTS fuera_linea_vendedoras (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(120) NOT NULL,
    telefono VARCHAR(40) NOT NULL,
    activo TINYINT(1) NOT NULL DEFAULT 1,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
}

/** Unidades disponibles por id de producto terminado (según su receta activa más nueva). */
async function disponiblesPorPT(db, ptIds) {
  const ids = [...new Set((ptIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const res = new Map();
  if (!ids.length) return res;
  const [rows] = await db.query(
    `SELECT i.producto_terminado_id AS pt, i.id AS ingenieria_id, d.cantidad, s.stock_33
       FROM ingenierias i
       JOIN ingenieria_detalles d ON d.ingenieria_id = i.id AND d.semielaborado_id IS NOT NULL
       JOIN semielaborados s ON s.id = d.semielaborado_id
      WHERE i.producto_terminado_id IN (?) AND i.es_activa = 1
      ORDER BY i.id DESC`,
    [ids],
  );
  const elegida = new Map();
  const comps = new Map();
  for (const r of rows) {
    if (!elegida.has(r.pt)) elegida.set(r.pt, r.ingenieria_id);
    if (elegida.get(r.pt) !== r.ingenieria_id) continue;
    if (!comps.has(r.pt)) comps.set(r.pt, []);
    comps.get(r.pt).push({ cantidad: r.cantidad, stock: r.stock_33 });
  }
  for (const id of ids) res.set(id, unidadesDisponibles(comps.get(id)));
  return res;
}

/** Agrupa los productos terminados por modelo (código base). Devuelve Map(modelo → info) y la lista ordenada. */
async function cargarModelos(db) {
  const [rows] = await db.query(
    `SELECT pt.id, pt.codigo, pt.nombre,
            MAX(p.foto_catalogo) AS foto_catalogo, MAX(p.foto_tecnica) AS foto_tecnica, MAX(p.medidas) AS medidas, MAX(p.precio_lista) AS precio_lista
       FROM productos_terminados pt
       LEFT JOIN productos p ON UPPER(TRIM(p.codigo)) = UPPER(TRIM(pt.codigo))
      GROUP BY pt.id, pt.codigo, pt.nombre`,
  );
  const porModelo = new Map();
  for (const r of rows) {
    const modelo = modeloDeCodigo(r.codigo);
    if (!modelo) continue;
    let m = porModelo.get(modelo);
    if (!m) {
      m = { modelo, nombre: nombreModelo(r.nombre), foto: null, foto_tecnica: null, medidas: null, precio_lista: null, variantes: [] };
      porModelo.set(modelo, m);
    }
    m.variantes.push(r.id);
    // El nombre del modelo "limpio" más corto suele ser el más representativo.
    const nm = nombreModelo(r.nombre);
    if (nm && (!m.nombre || nm.length < m.nombre.length)) m.nombre = nm;
    if (!m.foto && (r.foto_catalogo || r.foto_tecnica)) m.foto = r.foto_catalogo || r.foto_tecnica;
    if (!m.foto_tecnica && r.foto_tecnica) m.foto_tecnica = r.foto_tecnica;
    if (!m.medidas && r.medidas) m.medidas = r.medidas;
    if (!m.precio_lista && r.precio_lista) m.precio_lista = r.precio_lista;
  }
  const lista = [...porModelo.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return { porModelo, lista };
}

function registrarRutasFueraLinea(app, db, requirePermiso, opts = {}) {
  const PERM = requirePermiso("fuera-de-linea");
  const uploadFoto = opts.uploadFoto;
  const quien = (req) => req.user?.nombre || req.user?.email || null;
  // Objeto "producto" que consume el front (identificado por su código de modelo).
  const prodDe = (m) => (m ? { id: m.modelo, modelo: m.modelo, codigo: m.modelo, nombre: m.nombre || m.modelo, foto: m.foto || null, foto_tecnica: m.foto_tecnica || null, medidas: m.medidas || null, precio_lista: m.precio_lista || null, variantes: m.variantes ? m.variantes.length : 0 } : null);

  async function listar() {
    const [rows] = await db.query(
      "SELECT id, modelo, canales, DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS fecha_inicio, estado, nota, foto_actual, foto_reemplazo, semielaborado_id, descuento, autor_nombre FROM productos_fuera_linea",
    );
    if (!rows.length) return [];
    const [reemp] = await db.query("SELECT fuera_id, modelo FROM fuera_linea_reemplaza WHERE fuera_id IN (?)", [rows.map((r) => r.id)]);
    const { porModelo } = await cargarModelos(db);
    // Stock por modelo: suma de las variantes del modelo y de los modelos que aparecen.
    const idsVariantes = [];
    for (const r of rows) { const m = porModelo.get(r.modelo); if (m) idsVariantes.push(...m.variantes); }
    const disp = await disponiblesPorPT(db, idsVariantes);
    // Stock de los semielaborados enlazados (si los hay): el stock mostrado es el de ese semielaborado.
    const semiIds = [...new Set(rows.map((r) => r.semielaborado_id).filter(Boolean))];
    const semiStock = new Map();
    if (semiIds.length) {
      const [ss] = await db.query("SELECT id, codigo, nombre, stock_33, stock_26, stock_ayolas, stock_37 FROM semielaborados WHERE id IN (?)", [semiIds]);
      for (const s of ss) semiStock.set(s.id, { id: s.id, codigo: s.codigo, nombre: s.nombre, stock: stockSemi(s) });
    }
    const porFuera = new Map();
    for (const r of reemp) (porFuera.get(r.fuera_id) || porFuera.set(r.fuera_id, []).get(r.fuera_id)).push(r.modelo);
    const items = rows.map((x) => {
      const m = porModelo.get(x.modelo);
      const canales = limpiarCanales(x.canales);
      const semi = x.semielaborado_id && semiStock.has(x.semielaborado_id) ? semiStock.get(x.semielaborado_id) : null;
      const unidades = semi ? semi.stock : m ? sumaDisponibles(m.variantes, disp) : null;
      const reemplaza = (porFuera.get(x.id) || []).map((mod) => prodDe(porModelo.get(mod)) || { id: mod, modelo: mod, codigo: mod, nombre: mod, foto: null, variantes: 0 });
      return {
        id: x.id,
        producto: prodDe(m) || { id: x.modelo, modelo: x.modelo, codigo: x.modelo, nombre: x.modelo, foto: null, variantes: 0 },
        stock: unidades,
        stock_origen: semi ? "semielaborado" : "ingenieria",
        semielaborado: semi ? { id: semi.id, codigo: semi.codigo, nombre: semi.nombre } : null,
        reemplaza,
        canales,
        fecha_inicio: x.fecha_inicio,
        estado: x.estado,
        nota: x.nota,
        descuento: x.descuento != null ? Number(x.descuento) : null,
        imagenes: { actual: x.foto_actual || null, reemplazo: x.foto_reemplazo || null },
        autor_nombre: x.autor_nombre,
        recomendacion: recomendacion({ unidades, canales, estado: x.estado }),
      };
    });
    return items.sort((a, b) => (a.estado === b.estado ? a.producto.nombre.localeCompare(b.producto.nombre, "es") : a.estado === "ACTIVO" ? -1 : 1));
  }

  app.get("/api/fuera-de-linea", PERM, async (req, res) => {
    try {
      res.json({ canales: CANALES, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Arma el PDF de la lista. idsParam: "1,2,3" o array; vacío o "all" => todos los ACTIVOS.
  async function construirPdf(idsParam, req) {
    const all = await listar();
    const s = String(idsParam ?? "").trim();
    let sel;
    if (s && s !== "all") {
      const set = new Set(s.split(",").map(Number).filter(Boolean));
      sel = all.filter((it) => set.has(it.id));
    } else {
      sel = all.filter((it) => it.estado === "ACTIVO");
    }
    // Fotos visibles por producto: "actual" (o la del catálogo) y la de "reemplazo", para mostrar el cambio.
    const imagenes = {};
    for (const it of sel) {
      const a = await imagenJpeg(it.imagenes?.actual || it.producto?.foto);
      const b = await imagenJpeg(it.imagenes?.reemplazo);
      if (a || b) imagenes[it.id] = { a, b };
    }
    const buf = fueraLineaPdf(sel, { usuario: quien(req), generado: new Date(), imagenes });
    const stamp = new Date().toLocaleDateString("es-AR").replace(/\//g, "-");
    return { buf, nombre: `Fuera de linea ${stamp}.pdf`, cantidad: sel.length };
  }

  // Export a PDF (con logo). ?ids=1,2,3 para elegir; sin ids o ids=all, todos los ACTIVOS.
  app.get("/api/fuera-de-linea/export.pdf", PERM, async (req, res) => {
    try {
      const { buf, nombre } = await construirPdf(req.query.ids, req);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(buf);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- Vendedoras (lista de contactos para mandar la lista por WhatsApp) ---
  app.get("/api/fuera-de-linea/vendedoras", PERM, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT id, nombre, telefono, activo FROM fuera_linea_vendedoras ORDER BY nombre");
      res.json({ vendedoras: rows.map((r) => ({ id: r.id, nombre: r.nombre, telefono: r.telefono, activo: !!r.activo })) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/fuera-de-linea/vendedoras", PERM, async (req, res) => {
    try {
      const nombre = String(req.body?.nombre || "").trim();
      const telefono = String(req.body?.telefono || "").trim();
      if (!nombre || !telefono) return res.status(400).json({ error: "Poné nombre y número." });
      const [r] = await db.query("INSERT INTO fuera_linea_vendedoras (nombre, telefono) VALUES (?, ?)", [nombre.slice(0, 120), telefono.slice(0, 40)]);
      res.json({ id: r.insertId });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put("/api/fuera-de-linea/vendedoras/:id", PERM, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const campos = [];
      const vals = [];
      if (req.body?.nombre != null) { campos.push("nombre = ?"); vals.push(String(req.body.nombre).trim().slice(0, 120)); }
      if (req.body?.telefono != null) { campos.push("telefono = ?"); vals.push(String(req.body.telefono).trim().slice(0, 40)); }
      if (req.body?.activo != null) { campos.push("activo = ?"); vals.push(req.body.activo ? 1 : 0); }
      if (!campos.length) return res.json({ ok: true });
      vals.push(id);
      await db.query(`UPDATE fuera_linea_vendedoras SET ${campos.join(", ")} WHERE id = ?`, vals);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/fuera-de-linea/vendedoras/:id", PERM, async (req, res) => {
    try {
      await db.query("DELETE FROM fuera_linea_vendedoras WHERE id = ?", [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- Enviar la lista por WhatsApp a las vendedoras elegidas (plantilla de Meta con el PDF adjunto) ---
  // Diagnóstico: qué número/cuenta usa el backend y si Meta ve la plantilla.
  app.get("/api/fuera-de-linea/whatsapp-diagnostico", PERM, async (req, res) => {
    try {
      const wa = require("./whatsapp");
      if (typeof wa.diagnosticoPlantilla !== "function") return res.status(400).json({ error: "Diagnóstico no disponible." });
      res.json(await wa.diagnosticoPlantilla("conoflex_fuera_de_linea"));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/fuera-de-linea/enviar-whatsapp", PERM, async (req, res) => {
    try {
      const wa = require("./whatsapp");
      if (typeof wa.whatsappConfigurado === "function" && !wa.whatsappConfigurado()) {
        return res.status(400).json({ error: "WhatsApp no está configurado en el servidor." });
      }
      const novedad = String(req.body?.novedad || "").trim();
      const vendedoraIds = Array.isArray(req.body?.vendedoras) ? req.body.vendedoras.map(Number).filter(Boolean) : [];
      if (!novedad) return res.status(400).json({ error: "Escribí la novedad (qué cambió)." });
      if (!vendedoraIds.length) return res.status(400).json({ error: "Elegí al menos una vendedora." });
      const [vs] = await db.query("SELECT id, nombre, telefono FROM fuera_linea_vendedoras WHERE id IN (?) AND activo = 1", [vendedoraIds]);
      if (!vs.length) return res.status(400).json({ error: "No hay vendedoras válidas seleccionadas." });
      const { buf, nombre, cantidad } = await construirPdf(req.body?.ids, req);
      if (!cantidad) return res.status(400).json({ error: "No hay productos para enviar." });
      const idioma = process.env.WHATSAPP_PLANTILLA_IDIOMA || "es";
      const resultados = [];
      for (const v of vs) {
        const to = wa.normalizarTelefono(v.telefono);
        try {
          await wa.enviarPlantillaDocumento(to, {
            plantilla: "conoflex_fuera_de_linea",
            idioma,
            variables: [v.nombre, novedad],
            documento: { nombre, datos: buf },
          });
          resultados.push({ id: v.id, nombre: v.nombre, ok: true });
        } catch (e) {
          resultados.push({ id: v.id, nombre: v.nombre, ok: false, error: e.message });
        }
      }
      res.json({ enviados: resultados.filter((r) => r.ok).length, total: resultados.length, resultados });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Modelos de producto para elegir (el fuera de línea y los que reemplaza).
  app.get("/api/fuera-de-linea/productos", PERM, async (req, res) => {
    try {
      const { lista } = await cargarModelos(db);
      const [usados] = await db.query("SELECT modelo FROM productos_fuera_linea");
      const enLista = new Set(usados.map((u) => u.modelo));
      res.json(lista.map((m) => ({ ...prodDe(m), en_lista: enLista.has(m.modelo) })));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Semielaborados para enlazar el stock de referencia (ej. la base), con su stock total.
  app.get("/api/fuera-de-linea/semielaborados", PERM, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT id, codigo, nombre, stock_33, stock_26, stock_ayolas, stock_37 FROM semielaborados ORDER BY codigo ASC");
      res.json(rows.map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre, stock: stockSemi(s) })));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/fuera-de-linea", PERM, async (req, res) => {
    const v = validar(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const d = v.valor;
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE modelo = ?", [d.modelo]);
      if (ya) return res.status(409).json({ error: "Ese modelo ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "INSERT INTO productos_fuera_linea (modelo, canales, fecha_inicio, estado, nota, semielaborado_id, descuento, autor_nombre) VALUES (?,?,?,?,?,?,?,?)",
        [d.modelo, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, d.semielaborado_id, d.descuento, quien(req)],
      );
      await fijarReemplazos(r.insertId, d.reemplaza);
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put("/api/fuera-de-linea/:id", PERM, async (req, res) => {
    const id = Number(req.params.id);
    const v = validar(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const d = v.valor;
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE modelo = ? AND id <> ?", [d.modelo, id]);
      if (ya) return res.status(409).json({ error: "Ese modelo ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "UPDATE productos_fuera_linea SET modelo=?, canales=?, fecha_inicio=?, estado=?, nota=?, semielaborado_id=?, descuento=? WHERE id=?",
        [d.modelo, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, d.semielaborado_id, d.descuento, id],
      );
      if (!r.affectedRows) return res.status(404).json({ error: "No se encontró ese registro." });
      await fijarReemplazos(id, d.reemplaza);
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/fuera-de-linea/:id", PERM, async (req, res) => {
    try {
      const id = Number(req.params.id);
      await db.query("DELETE FROM fuera_linea_reemplaza WHERE fuera_id = ?", [id]);
      await db.query("DELETE FROM productos_fuera_linea WHERE id = ?", [id]);
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Imagen del cambio: tipo "actual" (lo que es hoy) o "reemplazo" (lo que lo reemplaza).
  const campoFoto = (tipo) => (tipo === "reemplazo" ? "foto_reemplazo" : "foto_actual");
  if (uploadFoto) {
    app.post("/api/fuera-de-linea/:id/imagen", PERM, uploadFoto.single("imagen"), async (req, res) => {
      try {
        const id = Number(req.params.id);
        if (!req.file) return res.status(400).json({ error: "No se recibió ninguna imagen." });
        // Ruta relativa: el frontend la resuelve contra la base del API (Vercel proxya /imagenes al backend).
        const url = `/imagenes/${req.file.filename}`;
        const [r] = await db.query(`UPDATE productos_fuera_linea SET ${campoFoto(req.body.tipo)} = ? WHERE id = ?`, [url, id]);
        if (!r.affectedRows) return res.status(404).json({ error: "No se encontró ese registro." });
        res.json({ ok: true, items: await listar() });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });
  }

  app.delete("/api/fuera-de-linea/:id/imagen", PERM, async (req, res) => {
    try {
      await db.query(`UPDATE productos_fuera_linea SET ${campoFoto(req.query.tipo)} = NULL WHERE id = ?`, [Number(req.params.id)]);
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  async function fijarReemplazos(fueraId, modelos) {
    await db.query("DELETE FROM fuera_linea_reemplaza WHERE fuera_id = ?", [fueraId]);
    if (modelos.length) {
      await db.query("INSERT INTO fuera_linea_reemplaza (fuera_id, modelo) VALUES ?", [modelos.map((m) => [fueraId, m])]);
    }
  }
}

// ---------------------------------------------------------------- PDF (con logo oficial de Conoflex)
const A4 = { w: 595.28, h: 841.89 };
const M = 36;
const PDF_NARANJA = "#E85C0D";
const PDF_AMARILLO = "#FFD60A";
const PDF_TINTA = "#1f2430";
const PDF_GRIS = "#6b7280";
const MESES_PDF = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const n0 = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
const pct = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const fechaPdf = (iso) => {
  if (!iso) return null;
  const [a, m, d] = String(iso).split("-").map(Number);
  return `${d} ${MESES_PDF[m - 1]} ${a}`;
};
const cortarPdf = (txt, size, neg, max) => {
  let t = String(txt ?? "");
  if (ancho(t, size, neg) <= max) return t;
  while (t.length > 1 && ancho(t + "…", size, neg) > max) t = t.slice(0, -1);
  return t.trimEnd() + "…";
};
// Envuelve el texto en hasta `maxLineas` líneas (la última se recorta si no entra). Así el nombre sale entero.
const envolverPdf = (txt, size, neg, max, maxLineas = 2) => {
  const palabras = String(txt ?? "").split(/\s+/).filter(Boolean);
  const lineas = [];
  let actual = "";
  for (let i = 0; i < palabras.length; i++) {
    const prueba = actual ? actual + " " + palabras[i] : palabras[i];
    if (ancho(prueba, size, neg) <= max || !actual) {
      actual = prueba;
    } else {
      lineas.push(actual);
      if (lineas.length === maxLineas - 1) { actual = palabras.slice(i).join(" "); break; }
      actual = palabras[i];
    }
  }
  lineas.push(actual);
  const u = lineas.length - 1;
  if (ancho(lineas[u], size, neg) > max) lineas[u] = cortarPdf(lineas[u], size, neg, max);
  return lineas.filter(Boolean);
};
const canalNombre = (id) => (CANALES.find((c) => c.id === id) || {}).nombre || id;
// Convierte una nota en líneas para el PDF: respeta los saltos de línea del usuario y envuelve cada párrafo.
const lineasNotaPdf = (nota, size, max, maxTotal = 8) => {
  const salida = [];
  for (const parrafo of String(nota ?? "").split(/\r?\n/)) {
    if (!parrafo.trim()) continue; // evita líneas en blanco de más
    for (const l of envolverPdf(parrafo, size, false, max, 6)) {
      salida.push(l);
      if (salida.length >= maxTotal) return salida;
    }
  }
  return salida;
};

/** PDF estético de la lista de productos fuera de línea (para ventas). items: salida de listar().
 *  imagenes: mapa id→buffer JPEG (foto del producto) para mostrar visible en cada tarjeta. */
function fueraLineaPdf(items, { usuario = "", generado = new Date(), imagenes = {} } = {}) {
  const pdf = new Pdf();
  const W = A4.w - 2 * M;
  const emitido = generado.toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", dateStyle: "short", timeStyle: "short" });
  let y = 0;
  let pagina = 0;

  const cabecera = () => {
    pdf.rect(0, 0, A4.w, 74, "#14141a");
    pdf.rect(0, 74, A4.w, 4, PDF_NARANJA);
    logoConoflex(pdf);
    pdf.texto(96, 38, "CONOFLEX", { size: 18, negrita: true, color: "#ffffff" });
    pdf.texto(96, 52, "Ventas", { size: 9, color: PDF_AMARILLO });
    pdf.texto(A4.w - M, 38, "FUERA DE LÍNEA", { size: 13, negrita: true, color: "#ffffff", alinear: "der" });
    pdf.texto(A4.w - M, 52, "Se ofrecen al cliente hasta agotar stock · no son cambios automáticos", { size: 8.5, color: "#c9ccd6", alinear: "der" });
  };
  const pie = () => {
    pdf.linea(M, 806, A4.w - M, 806);
    pdf.texto(M, 820, `Ventas · emitido ${emitido}${usuario ? " por " + usuario : ""} · ${items.length} producto${items.length === 1 ? "" : "s"}`, { size: 8, color: PDF_GRIS });
    pdf.texto(A4.w - M, 820, `Página ${pagina}`, { size: 8, color: PDF_GRIS, alinear: "der" });
  };
  const nuevaPagina = () => {
    if (pagina > 0) { pie(); pdf.nueva(); }
    pagina++;
    cabecera();
    y = 94;
  };
  nuevaPagina();

  if (!items.length) {
    pdf.texto(M, y + 10, "No hay productos fuera de línea para mostrar.", { size: 11, color: PDF_GRIS });
  }

  for (const it of items) {
    const reempl = (it.reemplaza || []).map((r) => (r.codigo ? `${r.codigo} · ${r.nombre}` : r.nombre)).filter(Boolean);
    const canales = (it.canales || []).map(canalNombre);
    const hayReempl = reempl.length > 0;
    const img = imagenes[it.id] || {};
    const imgA = img.a || null;
    const imgB = img.b || null;
    const dosFotos = imgA && imgB;
    const unaFoto = imgA || imgB;

    const tx = M + 14;
    const derStock = A4.w - M - 14; // ancla derecha del stock
    const anchoNom = derStock - tx - 70; // nombre/código (reserva el stock)
    const anchoFila = derStock - tx; // líneas (meta, alternativa, nota)
    const nombreLineas = envolverPdf(it.producto?.nombre || "—", 11.5, true, anchoNom, 2);
    // Nota del usuario: se respetan los saltos de línea que escribió, y cada párrafo se envuelve.
    const etqNota = "Nota:  ";
    const sangriaNota = ancho(etqNota, 9, true);
    const notaLineas = it.nota ? lineasNotaPdf(it.nota, 9, anchoFila - sangriaNota, 8) : [];

    // Alto del bloque de texto.
    const offCodigo = 34 + (nombreLineas.length - 1) * 15;
    const offMeta = offCodigo + 16;
    let off = offMeta;
    const offReempl = hayReempl ? (off += 16) : null;
    let offNota = null;
    if (notaLineas.length) { offNota = (off += 16); off += (notaLineas.length - 1) * 12; }
    const textoH = off + 12;

    // Banda de fotos DEBAJO del texto. Cada foto ocupa ~la mitad del ancho del bloque
    // (con "contain" el producto se ve entero, nunca recortado ni "zoomeado").
    const gapFoto = 40;
    const fotoW = Math.floor((W - 28 - gapFoto) / 2); // ~mitad del ancho del bloque
    const fotoH = Math.round((fotoW * 450) / 660);    // apaisado, mismo aspecto que el buffer (no deforma)
    const bandaH = unaFoto ? fotoH + 30 : 0;
    const h = textoH + bandaH;
    if (y + h > 800) nuevaPagina();

    // Tarjeta con barra de acento.
    pdf.rect(M, y, W, h, "#f7f7fa");
    pdf.rect(M, y, 3, h, it.estado === "PAUSADO" ? "#9aa0ac" : PDF_NARANJA);

    // --- Texto (ancho completo) ---
    nombreLineas.forEach((ln, i) => pdf.texto(tx, y + 20 + i * 15, ln, { size: 11.5, negrita: true, color: PDF_TINTA }));
    pdf.texto(tx, y + offCodigo, cortarPdf(it.producto?.codigo || "", 8.5, false, anchoNom), { size: 8.5, color: PDF_GRIS });

    const st = it.stock;
    const stColor = st == null ? PDF_GRIS : st <= 0 ? "#a32121" : "#1c6b3a";
    pdf.texto(derStock, y + 24, st == null ? "s/d" : n0(st), { size: 17, negrita: true, color: stColor, alinear: "der" });
    pdf.texto(derStock, y + 38, "en stock", { size: 7.5, color: PDF_GRIS, alinear: "der" });

    let mx = tx;
    const my = y + offMeta;
    const seg = (txt, opts) => { pdf.texto(mx, my, txt, opts); mx += ancho(txt, opts.size || 9, !!opts.negrita) + 8; };
    if (canales.length) { seg(canales.join(" / "), { size: 9, negrita: true, color: PDF_NARANJA }); seg("·", { size: 9, color: PDF_GRIS }); }
    if (it.fecha_inicio) seg(`desde ${fechaPdf(it.fecha_inicio)}`, { size: 9, color: PDF_GRIS });
    else if (!canales.length) seg("sin canal asignado", { size: 9, color: PDF_GRIS });
    if (it.descuento != null) { seg("·", { size: 9, color: PDF_GRIS }); seg(`${pct(it.descuento)}% de descuento adicional`, { size: 9, negrita: true, color: "#b45309" }); }

    if (hayReempl) {
      const etq = "Alternativa a:  ";
      pdf.texto(tx, y + offReempl, etq, { size: 9, negrita: true, color: PDF_TINTA });
      pdf.texto(tx + ancho(etq, 9, true), y + offReempl, cortarPdf(reempl.join(",  "), 9, false, anchoFila - ancho(etq, 9, true)), { size: 9, color: PDF_TINTA });
    }
    if (notaLineas.length) {
      pdf.texto(tx, y + offNota, etqNota, { size: 9, negrita: true, color: PDF_TINTA });
      notaLineas.forEach((ln, i) => pdf.texto(tx + sangriaNota, y + offNota + i * 12, ln, { size: 9, color: "#374151" }));
    }

    // --- Banda de fotos (debajo, sin línea separadora, fotos grandes) ---
    if (unaFoto) {
      const by = y + textoH;
      const iy = by + 6;
      if (dosFotos) {
        const leftX = M + 14;
        const rightX = A4.w - M - 14 - fotoW;
        pdf.imagen(leftX, iy, fotoW, fotoH, imgA);
        pdf.imagen(rightX, iy, fotoW, fotoH, imgB);
        const ay = iy + fotoH / 2;
        const ix0 = leftX + fotoW + 12;
        const ix1 = rightX - 12;
        pdf.linea(ix0, ay, ix1, ay, "#9aa0ac", 2);
        pdf.linea(ix1 - 10, ay - 6, ix1, ay, "#9aa0ac", 2);
        pdf.linea(ix1 - 10, ay + 6, ix1, ay, "#9aa0ac", 2);
        pdf.texto(leftX + fotoW / 2, iy + fotoH + 14, "Actual", { size: 9, color: PDF_GRIS, alinear: "centro" });
        pdf.texto(rightX + fotoW / 2, iy + fotoH + 14, "Reemplazo", { size: 9, negrita: true, color: "#b45309", alinear: "centro" });
      } else {
        const cx = M + (W - fotoW) / 2;
        pdf.imagen(cx, iy, fotoW, fotoH, imgA || imgB);
        pdf.texto(cx + fotoW / 2, iy + fotoH + 14, "Foto del producto", { size: 9, color: PDF_GRIS, alinear: "centro" });
      }
    }

    y += h + 8;
  }

  pie();
  return pdf.build();
}

module.exports = { asegurarTablaFueraLinea, registrarRutasFueraLinea, limpiarCanales, limpiarModelos, modeloDeCodigo, nombreModelo, recomendacion, validar, unidadesDisponibles, sumaDisponibles, fueraLineaPdf, imagenJpeg, CANALES };
