// Módulo "Fuera de línea" para VENTAS: lista de PRODUCTOS TERMINADOS (los de las ingenierías) que están
// discontinuos y hay que darles salida hasta agotar stock. Se reemplaza un producto terminado por uno o más
// productos terminados (nunca del catálogo/lista de precios: no tendría sentido). Ejemplo: un producto hecho
// con una base distinta, compatible, que se ofrece solo en la Lista Mayorista en reemplazo de uno o más
// productos habituales, con el cliente al tanto. Pensado para ventas: habla de productos, no de semielaborados.
// El stock disponible se deriva por detrás de la ingeniería del producto; la foto se toma del catálogo por
// código, cuando el producto tiene una cargada.

const CANALES = [
  { id: "MAYORISTA", nombre: "Lista Mayorista" },
  { id: "ML", nombre: "MercadoLibre" },
];
const CANAL_IDS = CANALES.map((c) => c.id);
const ESTADOS = ["ACTIVO", "PAUSADO"];

/** Deja solo canales válidos, sin repetidos, en el orden canónico. Acepta array o "MAYORISTA,ML". */
function limpiarCanales(v) {
  const crudos = (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim().toUpperCase());
  return CANAL_IDS.filter((id) => crudos.includes(id));
}

/** Ids de productos: enteros positivos, sin repetidos. */
function limpiarIds(v) {
  return [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

/** Unidades disponibles de un producto a partir de los componentes de su receta activa (el que limita manda).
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
  const producto_terminado_id = Number(b.producto_terminado_id);
  if (!Number.isInteger(producto_terminado_id) || producto_terminado_id <= 0) return { error: "Elegí el producto fuera de línea." };
  const reemplaza = limpiarIds(b.reemplaza).filter((id) => id !== producto_terminado_id);
  const canales = limpiarCanales(b.canales);
  const estado = ESTADOS.includes(b.estado) ? b.estado : "ACTIVO";
  const fecha_inicio = b.fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_inicio) ? b.fecha_inicio : null;
  const nota = b.nota ? String(b.nota).trim().slice(0, 500) : null;
  return { valor: { producto_terminado_id, reemplaza, canales, estado, fecha_inicio, nota } };
}

async function asegurarTablaFueraLinea(db) {
  // Si la tabla no apunta a productos terminados (modelos anteriores: semielaborado_id o producto_id del
  // catálogo), se descarta para rehacer el modelo. Es un módulo nuevo, sin datos reales que preservar.
  const [col] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = 'producto_terminado_id'");
  if (!col[0].n) {
    await db.query("DROP TABLE IF EXISTS fuera_linea_reemplaza");
    await db.query("DROP TABLE IF EXISTS productos_fuera_linea");
  }

  await db.query(`CREATE TABLE IF NOT EXISTS productos_fuera_linea (
    id INT AUTO_INCREMENT PRIMARY KEY,
    producto_terminado_id INT NOT NULL,
    canales VARCHAR(120) NOT NULL DEFAULT '',
    fecha_inicio DATE NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'ACTIVO',
    nota TEXT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    autor_nombre VARCHAR(120) NULL,
    UNIQUE KEY uq_pt (producto_terminado_id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS fuera_linea_reemplaza (
    fuera_id INT NOT NULL,
    producto_terminado_id INT NOT NULL,
    PRIMARY KEY (fuera_id, producto_terminado_id),
    KEY idx_fuera (fuera_id)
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
    if (elegida.get(r.pt) !== r.ingenieria_id) continue; // solo la receta activa más nueva
    if (!comps.has(r.pt)) comps.set(r.pt, []);
    comps.get(r.pt).push({ cantidad: r.cantidad, stock: r.stock_33 });
  }
  for (const id of ids) res.set(id, unidadesDisponibles(comps.get(id)));
  return res;
}

function registrarRutasFueraLinea(app, db, requirePermiso) {
  const PERM = requirePermiso("fuera-de-linea");
  const quien = (req) => req.user?.nombre || req.user?.email || null;
  const prod = (p) => (p ? { id: p.id, codigo: p.codigo, nombre: p.nombre, medidas: p.medidas || null, precio_lista: p.precio_lista || null, foto: p.foto_catalogo || p.foto_tecnica || null, foto_tecnica: p.foto_tecnica || null } : null);
  // Producto terminado + foto/medidas/precio del catálogo (match por código, cuando hay).
  const SEL_PT = `pt.id, pt.codigo, pt.nombre,
    MAX(p.foto_catalogo) AS foto_catalogo, MAX(p.foto_tecnica) AS foto_tecnica, MAX(p.medidas) AS medidas, MAX(p.precio_lista) AS precio_lista`;
  const JOIN_CAT = "LEFT JOIN productos p ON UPPER(TRIM(p.codigo)) = UPPER(TRIM(pt.codigo))";

  async function listar() {
    const [rows] = await db.query(
      `SELECT f.id, f.producto_terminado_id, f.canales, DATE_FORMAT(f.fecha_inicio, '%Y-%m-%d') AS fecha_inicio, f.estado, f.nota, f.autor_nombre, ${SEL_PT}
         FROM productos_fuera_linea f
         JOIN productos_terminados pt ON pt.id = f.producto_terminado_id
         ${JOIN_CAT}
        GROUP BY f.id, pt.id, pt.codigo, pt.nombre
        ORDER BY FIELD(f.estado, 'ACTIVO', 'PAUSADO'), pt.nombre ASC`,
    );
    if (!rows.length) return [];
    const [reemp] = await db.query(
      `SELECT r.fuera_id, ${SEL_PT}
         FROM fuera_linea_reemplaza r JOIN productos_terminados pt ON pt.id = r.producto_terminado_id
         ${JOIN_CAT}
        WHERE r.fuera_id IN (?)
        GROUP BY r.fuera_id, pt.id, pt.codigo, pt.nombre ORDER BY pt.nombre ASC`,
      [rows.map((r) => r.id)],
    );
    const porFuera = new Map();
    for (const r of reemp) (porFuera.get(r.fuera_id) || porFuera.set(r.fuera_id, []).get(r.fuera_id)).push(prod(r));
    const disp = await disponiblesPorPT(db, rows.map((r) => r.producto_terminado_id));
    return rows.map((x) => {
      const canales = limpiarCanales(x.canales);
      const unidades = disp.get(x.producto_terminado_id);
      return {
        id: x.id,
        producto: prod(x),
        stock: unidades, // null = no se pudo calcular
        reemplaza: porFuera.get(x.id) || [],
        canales,
        fecha_inicio: x.fecha_inicio,
        estado: x.estado,
        nota: x.nota,
        autor_nombre: x.autor_nombre,
        recomendacion: recomendacion({ unidades, canales, estado: x.estado }),
      };
    });
  }

  async function fijarReemplazos(fueraId, ids) {
    await db.query("DELETE FROM fuera_linea_reemplaza WHERE fuera_id = ?", [fueraId]);
    if (ids.length) {
      await db.query("INSERT INTO fuera_linea_reemplaza (fuera_id, producto_terminado_id) VALUES ?", [ids.map((pid) => [fueraId, pid])]);
    }
  }

  app.get("/api/fuera-de-linea", PERM, async (req, res) => {
    try {
      res.json({ canales: CANALES, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Productos terminados para elegir (el fuera de línea y los que reemplaza), con foto del catálogo si tiene.
  app.get("/api/fuera-de-linea/productos", PERM, async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT ${SEL_PT}, EXISTS(SELECT 1 FROM productos_fuera_linea f WHERE f.producto_terminado_id = pt.id) AS en_lista
           FROM productos_terminados pt
           ${JOIN_CAT}
          GROUP BY pt.id, pt.codigo, pt.nombre ORDER BY pt.nombre ASC`,
      );
      res.json(rows.map((p) => ({ ...prod(p), en_lista: !!p.en_lista })));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/fuera-de-linea", PERM, async (req, res) => {
    const v = validar(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const d = v.valor;
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE producto_terminado_id = ?", [d.producto_terminado_id]);
      if (ya) return res.status(409).json({ error: "Ese producto ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "INSERT INTO productos_fuera_linea (producto_terminado_id, canales, fecha_inicio, estado, nota, autor_nombre) VALUES (?,?,?,?,?,?)",
        [d.producto_terminado_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, quien(req)],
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
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE producto_terminado_id = ? AND id <> ?", [d.producto_terminado_id, id]);
      if (ya) return res.status(409).json({ error: "Ese producto ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "UPDATE productos_fuera_linea SET producto_terminado_id=?, canales=?, fecha_inicio=?, estado=?, nota=? WHERE id=?",
        [d.producto_terminado_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, id],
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
}

module.exports = { asegurarTablaFueraLinea, registrarRutasFueraLinea, limpiarCanales, limpiarIds, recomendacion, validar, unidadesDisponibles, CANALES };
