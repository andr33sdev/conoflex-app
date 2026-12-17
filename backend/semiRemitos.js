"use strict";
// Remitos de movimiento de semielaborados entre depósitos/plantas, en DOS pasos y con stock real:
//  1) Se arma el remito en el origen (varios productos a la vez). El stock SALE del origen y queda
//     EN TRÁNSITO. Se genera un código único de 6 dígitos (y con ese código se imprime el QR).
//  2) En el destino se escanea el QR o se tipea el código y se RECIBE: el stock entra al destino.
// Si se anula, el stock vuelve al origen. Todo con transacción (FOR UPDATE), igual que las transferencias.

const DEPOSITOS = { "33": "stock_33", "26": "stock_26", ayolas: "stock_ayolas", "37": "stock_37" };
const NOMBRE_DEPOSITO = { "33": "Depósito 33", "26": "Depósito 26", ayolas: "Ayolas", "37": "Depósito 37" };

async function asegurarRemitos(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS semi_remitos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      codigo CHAR(6) NOT NULL,
      desde VARCHAR(10) NOT NULL,
      hasta VARCHAR(10) NOT NULL,
      estado ENUM('EN_TRANSITO','RECIBIDO','ANULADO') NOT NULL DEFAULT 'EN_TRANSITO',
      nota VARCHAR(255) NULL,
      autor VARCHAR(255) NULL,
      receptor VARCHAR(255) NULL,
      creado DATETIME DEFAULT CURRENT_TIMESTAMP,
      recibido_en DATETIME NULL,
      UNIQUE KEY uq_codigo_estado (codigo, estado),
      KEY idx_estado (estado)
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS semi_remito_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      remito_id INT NOT NULL,
      semielaborado_id INT NOT NULL,
      cantidad DOUBLE NOT NULL,
      KEY idx_remito (remito_id)
    )`);
}

const err = (msg, status = 400) => Object.assign(new Error(msg), { status });

// Código de 6 dígitos que no esté en uso por otro remito EN TRÁNSITO.
async function codigoLibre(conn) {
  for (let i = 0; i < 30; i++) {
    const c = String(Math.floor(100000 + Math.random() * 900000));
    const [[ya]] = await conn.query("SELECT 1 FROM semi_remitos WHERE codigo = ? AND estado = 'EN_TRANSITO' LIMIT 1", [c]);
    if (!ya) return c;
  }
  throw err("No se pudo generar un código. Probá de nuevo.", 500);
}

async function itemsDe(db, remitoId) {
  const [rows] = await db.query(
    `SELECT ri.semielaborado_id, ri.cantidad, s.codigo, s.nombre
       FROM semi_remito_items ri JOIN semielaborados s ON s.id = ri.semielaborado_id
      WHERE ri.remito_id = ? ORDER BY s.nombre`,
    [remitoId],
  );
  return rows.map((r) => ({ semielaborado_id: r.semielaborado_id, codigo: r.codigo, nombre: r.nombre, cantidad: Number(r.cantidad) }));
}

// Arma el remito: valida stock en origen, lo descuenta y lo deja en tránsito. Devuelve el código.
async function crearRemito(db, { desde, hasta, items, nota, usuario }) {
  if (!DEPOSITOS[desde] || !DEPOSITOS[hasta]) throw err("Elegí el depósito de origen y el de destino.");
  if (desde === hasta) throw err("El origen y el destino no pueden ser el mismo depósito.");
  const limpios = (Array.isArray(items) ? items : [])
    .map((x) => ({ semielaborado_id: Number(x.semielaborado_id), cantidad: Number(x.cantidad) }))
    .filter((x) => x.semielaborado_id && x.cantidad > 0);
  if (!limpios.length) throw err("Agregá al menos un producto con cantidad.");
  // Un mismo semielaborado no puede venir repetido (sumá las cantidades antes).
  const vistos = new Set();
  for (const x of limpios) {
    if (vistos.has(x.semielaborado_id)) throw err("Hay un producto repetido en el movimiento.");
    vistos.add(x.semielaborado_id);
  }

  const colDesde = DEPOSITOS[desde];
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Valida y descuenta cada producto del origen.
    for (const it of limpios) {
      const [[s]] = await conn.query(`SELECT id, nombre, ${colDesde} AS hay FROM semielaborados WHERE id = ? FOR UPDATE`, [it.semielaborado_id]);
      if (!s) throw err("Un producto del movimiento no existe.", 404);
      const hay = Number(s.hay) || 0;
      if (it.cantidad > hay) throw err(`${s.nombre}: en ${NOMBRE_DEPOSITO[desde]} hay ${hay} y querés mover ${it.cantidad}.`, 409);
    }
    for (const it of limpios) {
      await conn.query(`UPDATE semielaborados SET ${colDesde} = COALESCE(${colDesde},0) - ? WHERE id = ?`, [it.cantidad, it.semielaborado_id]);
    }
    const codigo = await codigoLibre(conn);
    const [r] = await conn.query(
      "INSERT INTO semi_remitos (codigo, desde, hasta, nota, autor) VALUES (?,?,?,?,?)",
      [codigo, desde, hasta, (nota || "").slice(0, 255) || null, usuario || null],
    );
    for (const it of limpios) {
      await conn.query("INSERT INTO semi_remito_items (remito_id, semielaborado_id, cantidad) VALUES (?,?,?)", [r.insertId, it.semielaborado_id, it.cantidad]);
    }
    await conn.commit();
    return { id: r.insertId, codigo, desde, hasta, estado: "EN_TRANSITO", items: await itemsDe(db, r.insertId) };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function remitoPorCodigo(db, codigo) {
  const c = String(codigo || "").trim();
  if (!/^\d{6}$/.test(c)) throw err("El código es de 6 dígitos.");
  const [[r]] = await db.query("SELECT * FROM semi_remitos WHERE codigo = ? AND estado = 'EN_TRANSITO' ORDER BY id DESC LIMIT 1", [c]);
  if (!r) throw err("No hay ningún movimiento en tránsito con ese código.", 404);
  return {
    id: r.id, codigo: r.codigo, desde: r.desde, hasta: r.hasta, estado: r.estado,
    desde_nombre: NOMBRE_DEPOSITO[r.desde], hasta_nombre: NOMBRE_DEPOSITO[r.hasta],
    autor: r.autor, creado: r.creado, nota: r.nota, items: await itemsDe(db, r.id),
  };
}

// Recibe el remito: suma el stock al destino y lo cierra.
async function recibirRemito(db, { codigo, usuario }) {
  const c = String(codigo || "").trim();
  if (!/^\d{6}$/.test(c)) throw err("El código es de 6 dígitos.");
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[r]] = await conn.query("SELECT * FROM semi_remitos WHERE codigo = ? AND estado = 'EN_TRANSITO' FOR UPDATE", [c]);
    if (!r) throw err("No hay ningún movimiento en tránsito con ese código.", 404);
    const colHasta = DEPOSITOS[r.hasta];
    const [its] = await conn.query("SELECT semielaborado_id, cantidad FROM semi_remito_items WHERE remito_id = ?", [r.id]);
    for (const it of its) {
      await conn.query(`UPDATE semielaborados SET ${colHasta} = COALESCE(${colHasta},0) + ? WHERE id = ?`, [Number(it.cantidad), it.semielaborado_id]);
    }
    await conn.query("UPDATE semi_remitos SET estado = 'RECIBIDO', receptor = ?, recibido_en = NOW() WHERE id = ?", [usuario || null, r.id]);
    await conn.commit();
    return { id: r.id, codigo: r.codigo, desde: r.desde, hasta: r.hasta, hasta_nombre: NOMBRE_DEPOSITO[r.hasta], recibidos: its.length };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// Anula un remito en tránsito: el stock vuelve al origen.
async function anularRemito(db, { id, usuario }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[r]] = await conn.query("SELECT * FROM semi_remitos WHERE id = ? AND estado = 'EN_TRANSITO' FOR UPDATE", [Number(id)]);
    if (!r) throw err("Ese movimiento no está en tránsito (ya se recibió o se anuló).", 404);
    const colDesde = DEPOSITOS[r.desde];
    const [its] = await conn.query("SELECT semielaborado_id, cantidad FROM semi_remito_items WHERE remito_id = ?", [r.id]);
    for (const it of its) {
      await conn.query(`UPDATE semielaborados SET ${colDesde} = COALESCE(${colDesde},0) + ? WHERE id = ?`, [Number(it.cantidad), it.semielaborado_id]);
    }
    await conn.query("UPDATE semi_remitos SET estado = 'ANULADO', receptor = ? WHERE id = ?", [usuario || null, r.id]);
    await conn.commit();
    return { id: r.id, codigo: r.codigo, desde: r.desde, devueltos: its.length };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function listarRemitos(db, { estado = "EN_TRANSITO", limite = 100 } = {}) {
  const est = ["EN_TRANSITO", "RECIBIDO", "ANULADO"].includes(estado) ? estado : "EN_TRANSITO";
  const [rows] = await db.query(
    `SELECT r.id, r.codigo, r.desde, r.hasta, r.estado, r.autor, r.receptor, r.creado, r.recibido_en, r.nota,
            COUNT(ri.id) AS lineas, COALESCE(SUM(ri.cantidad),0) AS unidades
       FROM semi_remitos r LEFT JOIN semi_remito_items ri ON ri.remito_id = r.id
      WHERE r.estado = ? GROUP BY r.id ORDER BY r.creado DESC, r.id DESC LIMIT ?`,
    [est, Number(limite) || 100],
  );
  return rows.map((r) => ({
    id: r.id, codigo: r.codigo, desde: r.desde, hasta: r.hasta, estado: r.estado,
    desde_nombre: NOMBRE_DEPOSITO[r.desde], hasta_nombre: NOMBRE_DEPOSITO[r.hasta],
    autor: r.autor, receptor: r.receptor, creado: r.creado, recibido_en: r.recibido_en, nota: r.nota,
    lineas: Number(r.lineas), unidades: Number(r.unidades),
  }));
}

function registrarRutasRemitos(app, db, requirePermiso, { nombreDeUsuario = async (req) => req.user?.nombre || null } = {}) {
  const PERM = requirePermiso ? requirePermiso("movimientos-planta") : (req, res, next) => next();
  const manejar = (fn) => async (req, res) => {
    try { res.json(await fn(req)); }
    catch (e) { res.status(e.status || 500).json({ error: e.message || "Error" }); }
  };
  app.post("/api/semielaborados/remitos", PERM, manejar(async (req) => crearRemito(db, { ...req.body, usuario: await nombreDeUsuario(req) })));
  app.get("/api/semielaborados/remitos", PERM, manejar((req) => listarRemitos(db, { estado: req.query.estado })));
  app.get("/api/semielaborados/remitos/:codigo", PERM, manejar((req) => remitoPorCodigo(db, req.params.codigo)));
  app.post("/api/semielaborados/remitos/:codigo/recibir", PERM, manejar(async (req) => recibirRemito(db, { codigo: req.params.codigo, usuario: await nombreDeUsuario(req) })));
  app.post("/api/semielaborados/remitos/:id/anular", PERM, manejar(async (req) => anularRemito(db, { id: Number(req.params.id), usuario: await nombreDeUsuario(req) })));
}

module.exports = { asegurarRemitos, crearRemito, remitoPorCodigo, recibirRemito, anularRemito, listarRemitos, registrarRutasRemitos, DEPOSITOS, NOMBRE_DEPOSITO };
