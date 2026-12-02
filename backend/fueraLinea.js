// Módulo "Fuera de línea" para VENTAS: lista de MODELOS (productos terminados agrupados sin importar color ni
// pack) que están discontinuos y hay que darles salida hasta agotar stock. Se reemplaza un modelo por uno o más
// modelos. Un "modelo" es el código base del producto terminado: lo que va antes del primer espacio del código
// (ej.: "2071LE-2R NA X10" → modelo "2071LE-2R"), que agrupa todas sus variantes de color y pack. Pensado para
// ventas: habla de modelos de producto, no de semielaborados. El stock disponible se deriva por detrás de las
// ingenierías de las variantes; la foto/medidas/precio se toman del catálogo por código cuando hay.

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
  return { valor: { modelo, reemplaza, canales, estado, fecha_inicio, nota, semielaborado_id } };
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
  await db.query(`CREATE TABLE IF NOT EXISTS fuera_linea_reemplaza (
    fuera_id INT NOT NULL,
    modelo VARCHAR(100) NOT NULL,
    PRIMARY KEY (fuera_id, modelo),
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
      "SELECT id, modelo, canales, DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS fecha_inicio, estado, nota, foto_actual, foto_reemplazo, semielaborado_id, autor_nombre FROM productos_fuera_linea",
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
        "INSERT INTO productos_fuera_linea (modelo, canales, fecha_inicio, estado, nota, semielaborado_id, autor_nombre) VALUES (?,?,?,?,?,?,?)",
        [d.modelo, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, d.semielaborado_id, quien(req)],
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
        "UPDATE productos_fuera_linea SET modelo=?, canales=?, fecha_inicio=?, estado=?, nota=?, semielaborado_id=? WHERE id=?",
        [d.modelo, d.canales.join(","), d.fecha_inicio, d.estado, d.nota, d.semielaborado_id, id],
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

module.exports = { asegurarTablaFueraLinea, registrarRutasFueraLinea, limpiarCanales, limpiarModelos, modeloDeCodigo, nombreModelo, recomendacion, validar, unidadesDisponibles, sumaDisponibles, CANALES };
