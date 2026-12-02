// Productos "fuera de línea" (discontinuos): semielaborados que hay que darles salida hasta agotar stock.
// Ejemplo: una base compatible con un producto se ofrece SOLO en la Lista Mayorista en reemplazo de la base
// habitual, siempre con el cliente al tanto. El módulo lista esos modelos con su stock disponible, el canal de
// salida, desde cuándo se ofrece y en reemplazo de qué, y da una recomendación simple.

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

/** Stock disponible total de un semielaborado (nunca negativo). */
function stockTotal(s) {
  return Math.max(0, (Number(s.stock_33) || 0) + (Number(s.stock_26) || 0) + (Number(s.stock_ayolas) || 0) + (Number(s.stock_37) || 0));
}

/** Recomendación simple según stock y canales. nivel: ok | aviso | accion | baja | pausado. */
function recomendacion({ stock_total, stock_minimo, canales, estado }) {
  if (estado === "PAUSADO") return { nivel: "pausado", texto: "Pausado: no se está ofreciendo." };
  if (stock_total <= 0) return { nivel: "baja", texto: "Sin stock: ya se agotó. Podés darlo de baja." };
  if (!canales.length) return { nivel: "accion", texto: "Falta asignarle un canal de salida." };
  if (stock_minimo > 0 && stock_total <= stock_minimo) return { nivel: "aviso", texto: "Queda poco stock, se agota pronto." };
  const nombres = canales.map((id) => (CANALES.find((c) => c.id === id) || {}).nombre).join(" y ");
  return { nivel: "ok", texto: `En salida por ${nombres}.` };
}

/** Valida y normaliza el cuerpo de alta/edición. Devuelve {valor} o {error}. */
function validar(b) {
  const semielaborado_id = Number(b.semielaborado_id);
  if (!Number.isInteger(semielaborado_id) || semielaborado_id <= 0) return { error: "Elegí el modelo fuera de línea." };
  const reemplaza_a_id = b.reemplaza_a_id ? Number(b.reemplaza_a_id) : null;
  if (reemplaza_a_id !== null && (!Number.isInteger(reemplaza_a_id) || reemplaza_a_id <= 0)) return { error: "El modelo que reemplaza no es válido." };
  if (reemplaza_a_id === semielaborado_id) return { error: "Un modelo no puede reemplazarse a sí mismo." };
  const canales = limpiarCanales(b.canales);
  const estado = ESTADOS.includes(b.estado) ? b.estado : "ACTIVO";
  const fecha_inicio = b.fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_inicio) ? b.fecha_inicio : null;
  const nota = b.nota ? String(b.nota).trim().slice(0, 500) : null;
  return { valor: { semielaborado_id, reemplaza_a_id, canales, estado, fecha_inicio, nota } };
}

async function asegurarTablaFueraLinea(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS productos_fuera_linea (
    id INT AUTO_INCREMENT PRIMARY KEY,
    semielaborado_id INT NOT NULL,
    reemplaza_a_id INT NULL,
    canales VARCHAR(120) NOT NULL DEFAULT '',
    fecha_inicio DATE NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'ACTIVO',
    nota TEXT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    autor_nombre VARCHAR(120) NULL,
    UNIQUE KEY uq_semi (semielaborado_id)
  )`);
}

function registrarRutasFueraLinea(app, db, requirePermiso) {
  const PERM = requirePermiso("fuera-de-linea");
  const quien = (req) => req.user?.nombre || req.user?.email || null;

  async function listar() {
    const [rows] = await db.query(
      `SELECT f.id, f.semielaborado_id, f.reemplaza_a_id, f.canales, DATE_FORMAT(f.fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
              f.estado, f.nota, f.autor_nombre,
              s.codigo, s.nombre, s.stock_33, s.stock_26, s.stock_ayolas, s.stock_37, s.stock_minimo,
              r.codigo AS reemplaza_codigo, r.nombre AS reemplaza_nombre
         FROM productos_fuera_linea f
         JOIN semielaborados s ON s.id = f.semielaborado_id
         LEFT JOIN semielaborados r ON r.id = f.reemplaza_a_id
        ORDER BY FIELD(f.estado, 'ACTIVO', 'PAUSADO'), s.codigo ASC`,
    );
    return rows.map((x) => {
      const canales = limpiarCanales(x.canales);
      const stock_total = stockTotal(x);
      const stock_minimo = Number(x.stock_minimo) || 0;
      return {
        id: x.id,
        semielaborado_id: x.semielaborado_id,
        codigo: x.codigo,
        nombre: x.nombre,
        stock: { total: stock_total, dep33: Number(x.stock_33) || 0, dep26: Number(x.stock_26) || 0, ayolas: Number(x.stock_ayolas) || 0, dep37: Number(x.stock_37) || 0 },
        reemplaza: x.reemplaza_a_id ? { id: x.reemplaza_a_id, codigo: x.reemplaza_codigo, nombre: x.reemplaza_nombre } : null,
        canales,
        fecha_inicio: x.fecha_inicio,
        estado: x.estado,
        nota: x.nota,
        autor_nombre: x.autor_nombre,
        recomendacion: recomendacion({ stock_total, stock_minimo, canales, estado: x.estado }),
      };
    });
  }

  app.get("/api/fuera-de-linea", PERM, async (req, res) => {
    try {
      res.json({ canales: CANALES, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Semielaborados para elegir (el modelo fuera de línea y el que reemplaza), con su stock disponible.
  app.get("/api/fuera-de-linea/semielaborados", PERM, async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.id, s.codigo, s.nombre, s.stock_33, s.stock_26, s.stock_ayolas, s.stock_37,
                EXISTS(SELECT 1 FROM productos_fuera_linea f WHERE f.semielaborado_id = s.id) AS en_lista
           FROM semielaborados s ORDER BY s.codigo ASC`,
      );
      res.json(rows.map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre, stock_total: stockTotal(s), en_lista: !!s.en_lista })));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/fuera-de-linea", PERM, async (req, res) => {
    const v = validar(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    try {
      const d = v.valor;
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE semielaborado_id = ?", [d.semielaborado_id]);
      if (ya) return res.status(409).json({ error: "Ese modelo ya está en la lista de fuera de línea." });
      await db.query(
        "INSERT INTO productos_fuera_linea (semielaborado_id, reemplaza_a_id, canales, fecha_inicio, estado, nota, autor_nombre) VALUES (?,?,?,?,?,?,?)",
        [d.semielaborado_id, d.reemplaza_a_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, quien(req)],
      );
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
      const [[ya]] = await db.query("SELECT id FROM productos_fuera_linea WHERE semielaborado_id = ? AND id <> ?", [d.semielaborado_id, id]);
      if (ya) return res.status(409).json({ error: "Ese modelo ya está en la lista de fuera de línea." });
      const [r] = await db.query(
        "UPDATE productos_fuera_linea SET semielaborado_id=?, reemplaza_a_id=?, canales=?, fecha_inicio=?, estado=?, nota=? WHERE id=?",
        [d.semielaborado_id, d.reemplaza_a_id, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, id],
      );
      if (!r.affectedRows) return res.status(404).json({ error: "No se encontró ese registro." });
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/fuera-de-linea/:id", PERM, async (req, res) => {
    try {
      await db.query("DELETE FROM productos_fuera_linea WHERE id = ?", [Number(req.params.id)]);
      res.json({ ok: true, items: await listar() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
}

module.exports = { asegurarTablaFueraLinea, registrarRutasFueraLinea, limpiarCanales, recomendacion, validar, stockTotal, CANALES };
