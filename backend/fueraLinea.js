// Módulo "Fuera de línea" para VENTAS: lista de PRODUCTOS (terminados, del catálogo comercial) que están
// discontinuos y hay que darles salida hasta agotar stock. Ejemplo: un producto hecho con una base distinta,
// compatible, que se ofrece solo en la Lista Mayorista en reemplazo de uno o más productos habituales, con el
// cliente al tanto. Está pensado para gente de ventas: habla de productos, no de semielaborados (eso es de
// producción). El stock disponible se deriva por detrás de la ingeniería del producto, sin exponer bases.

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
  const producto_id = Number(b.producto_id);
  if (!Number.isInteger(producto_id) || producto_id <= 0) return { error: "Elegí el producto fuera de línea." };
  const reemplaza = limpiarIds(b.reemplaza).filter((id) => id !== producto_id);
  const canales = limpiarCanales(b.canales);
  const estado = ESTADOS.includes(b.estado) ? b.estado : "ACTIVO";
  const fecha_inicio = b.fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_inicio) ? b.fecha_inicio : null;
  const nota = b.nota ? String(b.nota).trim().slice(0, 500) : null;
  return { valor: { producto_id, reemplaza, canales, estado, fecha_inicio, nota } };
}

async function asegurarTablaFueraLinea(db) {
  // Versión vieja (apuntaba a semielaborados): se descarta para rehacer el modelo sobre productos terminados.
  const [vieja] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'productos_fuera_linea' AND column_name = 'semielaborado_id'");
  if (vieja[0].n) await db.query("DROP TABLE IF EXISTS productos_fuera_linea");

  await db.query(`CREATE TABLE IF NOT EXISTS productos_fuera_linea (
    id INT AUTO_INCREMENT PRIMARY KEY,
    producto_id INT NOT NULL,
    canales VARCHAR(120) NOT NULL DEFAULT '',
    fecha_inicio DATE NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'ACTIVO',
    nota TEXT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    autor_nombre VARCHAR(120) NULL,
    UNIQUE KEY uq_producto (producto_id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS fuera_linea_reemplaza (
    fuera_id INT NOT NULL,
    producto_id INT NOT NULL,
    PRIMARY KEY (fuera_id, producto_id),
    KEY idx_fuera (fuera_id)
  )`);
}

/** Unidades disponibles por código de producto (match con producto terminado + su receta activa). */
async function disponiblesPorCodigo(db, codigos) {
  const up = [...new Set((codigos || []).map((c) => String(c || "").toUpperCase().trim()).filter(Boolean))];
  const res = new Map();
  if (!up.length) return res;
  const [rows] = await db.query(
    `SELECT UPPER(TRIM(pt.codigo)) AS modelo, i.id AS ingenieria_id, d.cantidad, s.stock_33
       FROM productos_terminados pt
       JOIN ingenierias i ON i.producto_terminado_id = pt.id AND i.es_activa = 1
       JOIN ingenieria_detalles d ON d.ingenieria_id = i.id AND d.semielaborado_id IS NOT NULL
       JOIN semielaborados s ON s.id = d.semielaborado_id
      WHERE UPPER(TRIM(pt.codigo)) IN (?)
      ORDER BY i.id DESC`,
    [up],
  );
  const elegida = new Map();
  const comps = new Map();
  for (const r of rows) {
    if (!elegida.has(r.modelo)) elegida.set(r.modelo, r.ingenieria_id);
    if (elegida.get(r.modelo) !== r.ingenieria_id) continue; // solo la receta activa más nueva
    if (!comps.has(r.modelo)) comps.set(r.modelo, []);
    comps.get(r.modelo).push({ cantidad: r.cantidad, stock: r.stock_33 });
  }
  for (const cod of up) res.set(cod, unidadesDisponibles(comps.get(cod)));
  return res;
}

function registrarRutasFueraLinea(app, db, requirePermiso) {
  const PERM = requirePermiso("fuera-de-linea");
  const quien = (req) => req.user?.nombre || req.user?.email || null;
  const prod = (p) => (p ? { id: p.id, codigo: p.codigo, nombre: p.nombre, medidas: p.medidas || null, precio_lista: p.precio_lista || null, foto: p.foto_catalogo || p.foto_tecnica || null, foto_tecnica: p.foto_tecnica || null } : null);

  async function listar() {
    const [rows] = await db.query(
      `SELECT f.id, f.producto_id, f.canales, DATE_FORMAT(f.fecha_inicio, '%Y-%m-%d') AS fecha_inicio, f.estado, f.nota, f.autor_nombre,
              p.codigo, p.nombre, p.medidas, p.precio_lista, p.foto_catalogo, p.foto_tecnica
         FROM productos_fuera_linea f
         JOIN productos p ON p.id = f.producto_id
        ORDER BY FIELD(f.estado, 'ACTIVO', 'PAUSADO'), p.nombre ASC`,
    );
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [reemp] = await db.query(
      `SELECT r.fuera_id, p.id, p.codigo, p.nombre, p.medidas, p.precio_lista, p.foto_catalogo, p.foto_tecnica
         FROM fuera_linea_reemplaza r JOIN productos p ON p.id = r.producto_id
        WHERE r.fuera_id IN (?) ORDER BY p.nombre ASC`,
      [ids],
    );
    const porFuera = new Map();
    for (const r of reemp) (porFuera.get(r.fuera_id) || porFuera.set(r.fuera_id, []).get(r.fuera_id)).push(prod(r));
    const disp = await disponiblesPorCodigo(db, rows.map((r) => r.codigo));
    return rows.map((x) => {
      const canales = limpiarCanales(x.canales);
      const unidades = disp.get(String(x.codigo || "").toUpperCase().trim());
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
      await db.query("INSERT INTO fuera_linea_reemplaza (fuera_id, producto_id) VALUES ?", [ids.map((pid) => [fueraId, pid])]);
    }
  }

  app.get("/api/fuera-de-linea", PERM, async (req, res) => {
    try {
      res.json({ canales: CANALES, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Catálogo de productos para elegir (producto fuera de línea y los que reemplaza), con foto.
  app.get("/api/fuera-de-linea/productos", PERM, async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT id, codigo, nombre, medidas, precio_lista, foto_catalogo, foto_tecnica,
                EXISTS(SELECT 1 FROM productos_fuera_linea f WHERE f.producto_id = productos.id) AS en_lista
           FROM productos WHERE codigo IS NOT NULL AND codigo <> '' ORDER BY nombre ASC`,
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
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE producto_id = ?", [d.producto_id]);
      if (ya) return res.status(409).json({ error: "Ese producto ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "INSERT INTO productos_fuera_linea (producto_id, canales, fecha_inicio, estado, nota, autor_nombre) VALUES (?,?,?,?,?,?)",
        [d.producto_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, quien(req)],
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
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE producto_id = ? AND id <> ?", [d.producto_id, id]);
      if (ya) return res.status(409).json({ error: "Ese producto ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "UPDATE productos_fuera_linea SET producto_id=?, canales=?, fecha_inicio=?, estado=?, nota=? WHERE id=?",
        [d.producto_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, id],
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
