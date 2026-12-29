"use strict";
const { ubicarEnSegundoPlano } = require("./hojaRutaMapa");
// Hoja de ruta: ventas carga los despachos pendientes (OP, cliente, día, dirección o transporte, prioridad 1 a 5, contacto y
// observaciones) y despacho/producción ve qué sale y cuándo. Cada despacho guarda qué usuario lo cargó.
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS = ["ENTREGA", "TRANSPORTE", "RETIRA"];
const ESTADOS = ["PROGRAMADO", "DESPACHADO", "CANCELADO"];
const err = (status, mensaje) => Object.assign(new Error(mensaje), { status });
const limpiar = (v, max) => String(v ?? "").trim().slice(0, max);

async function asegurarTablaHojaRuta(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS hoja_ruta (
    id INT AUTO_INCREMENT PRIMARY KEY,
    op VARCHAR(255) NOT NULL,
    cliente VARCHAR(255) NOT NULL,
    fecha_despacho DATE NOT NULL,
    tipo_entrega VARCHAR(12) NOT NULL DEFAULT 'ENTREGA',
    direccion VARCHAR(300) NULL,
    transporte_nombre VARCHAR(150) NULL,
    prioridad TINYINT NOT NULL DEFAULT 3,
    contacto_nombre VARCHAR(150) NULL,
    contacto_telefono VARCHAR(60) NULL,
    observaciones TEXT NULL,
    articulos TEXT NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'PROGRAMADO',
    despachado_por VARCHAR(120) NULL,
    despachado_en DATETIME NULL,
    cancelado_motivo VARCHAR(255) NULL,
    creado_por_id INT NULL,
    creado_por VARCHAR(120) NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    actualizado_por VARCHAR(120) NULL,
    actualizado_en DATETIME NULL,
    KEY idx_fecha (fecha_despacho, estado),
    KEY idx_op (op)
  )`);
  // Un despacho puede juntar varias OP ("1, 2, 3"): la columna tiene que alcanzar.
  const [col] = await db.query("SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hoja_ruta' AND COLUMN_NAME = 'op'");
  if (col[0] && Number(col[0].n) < 255) await db.query("ALTER TABLE hoja_ruta MODIFY op VARCHAR(255) NOT NULL");
  // Parada manual (proveedor o destino escrito a mano, sin OP): bandera para distinguirla de un despacho de pedido.
  const [man] = await db.query("SHOW COLUMNS FROM hoja_ruta LIKE 'manual'");
  if (!man.length) await db.query("ALTER TABLE hoja_ruta ADD COLUMN manual TINYINT NOT NULL DEFAULT 0");
}

const normalizarOp = (op) => limpiar(op, 40).replace(/^OP[-\s]*/i, "").trim();
/** "OP 1, 2 y 3" → ["1","2","3"] (sin repetidas). */
const listarOps = (texto) => [...new Set(String(texto || "").split(/[,;\n]+/).map(normalizarOp).filter(Boolean))].slice(0, 20);
/** Condición SQL: la OP está dentro de la lista guardada en hoja_ruta.op. */
const ENTRE_OPS = "FIND_IN_SET(?, REPLACE(op, ' ', '')) > 0";

// Cierre de carga de la hoja de ruta: cada día hábil cierra a las 15:00 del día hábil anterior.
// Antes de las 15:00 se puede cargar para el próximo día hábil; pasada esa hora, ese día ya cerró
// y el mínimo pasa al siguiente hábil. (Sábado/domingo: el próximo hábil ya está cerrado.)
const CIERRE_MIN = 15 * 60; // 15:00
const AVISO_MIN = 14 * 60; // 14:00 (desde acá se avisa que queda hasta las 15:00)
const DIAS_NOM = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
// Fecha (YYYY-MM-DD) y minutos del día, en hora de Argentina.
function horaArg(ahora = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(ahora).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
const esHabil = (iso) => ![0, 6].includes(new Date(`${iso}T12:00:00`).getDay());
/** Próximo día hábil (lunes a viernes) después de la fecha dada. */
function proximoHabil(iso) {
  const d = new Date(`${iso}T12:00:00`);
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Primer día para el que se puede cargar ruta ahora. */
function fechaMinimaDespacho(ahora = new Date()) {
  const { fecha, min } = horaArg(ahora);
  let candidato = proximoHabil(fecha);
  if (!esHabil(fecha) || min >= CIERRE_MIN) candidato = proximoHabil(candidato); // el próximo hábil ya cerró
  return candidato;
}
const diaBonito = (iso) => { const d = new Date(`${iso}T12:00:00`); return `${DIAS_NOM[d.getDay()]} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`; };

/** Valida y limpia lo que carga ventas. Devuelve los campos listos para guardar o lanza un error con el motivo. */
function validarDespacho(b = {}) {
  const op = listarOps(b.op).join(", ");
  if (!op) throw err(400, "Poné el número de OP.");
  const cliente = limpiar(b.cliente, 255);
  if (!cliente) throw err(400, "Falta el cliente.");
  const fecha = String(b.fecha_despacho || "");
  if (!FECHA.test(fecha) || Number.isNaN(new Date(`${fecha}T12:00:00`).getTime())) throw err(400, "Elegí el día del despacho.");
  const tipo = String(b.tipo_entrega || "ENTREGA").toUpperCase();
  if (!TIPOS.includes(tipo)) throw err(400, "El tipo de entrega no es válido.");
  const direccion = limpiar(b.direccion, 300);
  const transporte = limpiar(b.transporte_nombre, 150);
  if (tipo === "ENTREGA" && !direccion) throw err(400, "Falta la dirección de entrega.");
  if (tipo === "TRANSPORTE") {
    if (!transporte) throw err(400, "Poné el nombre del transporte.");
    if (!direccion) throw err(400, "Poné la dirección del transporte.");
  }
  const prioridad = Number(b.prioridad ?? 3);
  if (!Number.isInteger(prioridad) || prioridad < 1 || prioridad > 5) throw err(400, "La prioridad va de 1 a 5.");
  let articulos = null;
  if (Array.isArray(b.articulos) && b.articulos.length) {
    articulos = JSON.stringify(b.articulos.slice(0, 60).map((a) => ({ modelo: limpiar(a.modelo, 200), cantidad: Number(a.cantidad) || 0, ...(a.op ? { op: normalizarOp(a.op) } : {}) })).filter((a) => a.modelo));
  }
  return {
    op, cliente, fecha_despacho: fecha, tipo_entrega: tipo,
    direccion: tipo === "RETIRA" ? null : direccion || null,
    transporte_nombre: tipo === "TRANSPORTE" ? transporte : null,
    prioridad,
    contacto_nombre: limpiar(b.contacto_nombre, 150) || null,
    contacto_telefono: limpiar(b.contacto_telefono, 60) || null,
    observaciones: limpiar(b.observaciones, 2000) || null,
    articulos,
  };
}

const COLUMNAS = `id, op, cliente, DATE_FORMAT(fecha_despacho, '%Y-%m-%d') AS fecha_despacho, tipo_entrega, direccion, transporte_nombre, prioridad,
  contacto_nombre, contacto_telefono, observaciones, articulos, estado, despachado_por, DATE_FORMAT(despachado_en, '%Y-%m-%d %H:%i') AS despachado_en,
  cancelado_motivo, manual, creado_por_id, creado_por, DATE_FORMAT(creado_en, '%Y-%m-%d %H:%i') AS creado_en, actualizado_por, DATE_FORMAT(actualizado_en, '%Y-%m-%d %H:%i') AS actualizado_en`;

const aFila = (r) => {
  let articulos = [];
  try { articulos = r.articulos ? JSON.parse(r.articulos) : []; } catch { articulos = []; }
  return { ...r, articulos, manual: !!r.manual };
};

const esAdmin = (u) => String(u?.rol || "").toUpperCase() === "ADMIN";
const puedeEditar = (fila, u) => esAdmin(u) || (fila.creado_por_id != null && Number(fila.creado_por_id) === Number(u?.id));

async function leer(db, id) {
  const [rows] = await db.query(`SELECT ${COLUMNAS} FROM hoja_ruta WHERE id = ?`, [id]);
  if (!rows.length) throw err(404, "Ese despacho no existe.");
  return rows[0];
}

/** Despachos entre dos fechas (inclusive). `estado`: PROGRAMADO | DESPACHADO | CANCELADO | TODOS. */
async function listarDespachos(db, { desde, hasta, estado = "TODOS", cargo = "", cargoId = "" } = {}) {
  if (!FECHA.test(String(desde || "")) || !FECHA.test(String(hasta || ""))) throw err(400, "Elegí el rango de fechas.");
  if (hasta < desde) throw err(400, "El rango está al revés.");
  if ((new Date(`${hasta}T12:00:00`) - new Date(`${desde}T12:00:00`)) / 86400000 > 400) throw err(400, "El rango puede ser de hasta 13 meses.");
  const where = ["fecha_despacho BETWEEN ? AND ?"];
  const params = [desde, hasta];
  const est = String(estado || "TODOS").toUpperCase();
  if (ESTADOS.includes(est)) { where.push("estado = ?"); params.push(est); }
  else where.push("estado <> 'CANCELADO'"); // "todos" no incluye los cancelados
  // "Solo los míos": filtra por el id de quien cargó (exacto, sin confundir nombres iguales).
  if (cargoId && Number(cargoId)) { where.push("creado_por_id = ?"); params.push(Number(cargoId)); }
  else if (cargo) { where.push("creado_por = ?"); params.push(String(cargo).slice(0, 120)); }
  const [rows] = await db.query(`SELECT ${COLUMNAS} FROM hoja_ruta WHERE ${where.join(" AND ")} ORDER BY fecha_despacho, prioridad DESC, id`, params);
  return rows.map(aFila);
}

async function crearDespacho(db, { datos, usuario }) {
  const d = validarDespacho(datos);
  const minima = fechaMinimaDespacho();
  if (d.fecha_despacho < minima) {
    throw err(400, `La carga de la hoja de ruta cierra a las 15:00. El primer día que podés cargar ahora es el ${diaBonito(minima)}.`);
  }
  const [r] = await db.query(
    `INSERT INTO hoja_ruta (op, cliente, fecha_despacho, tipo_entrega, direccion, transporte_nombre, prioridad, contacto_nombre, contacto_telefono, observaciones, articulos, creado_por_id, creado_por)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [d.op, d.cliente, d.fecha_despacho, d.tipo_entrega, d.direccion, d.transporte_nombre, d.prioridad, d.contacto_nombre, d.contacto_telefono, d.observaciones, d.articulos, usuario?.id ?? null, limpiar(usuario?.nombre, 120) || null],
  );
  if (d.tipo_entrega !== "RETIRA") ubicarEnSegundoPlano(db, d.direccion);
  return aFila(await leer(db, r.insertId));
}

/** Valida una parada manual (proveedor o destino escrito a mano): no lleva OP, pero sí nombre y dirección. */
function validarParadaManual(b = {}) {
  const cliente = limpiar(b.cliente, 255);
  if (!cliente) throw err(400, "Poné el nombre del proveedor o destino.");
  const direccion = limpiar(b.direccion, 300);
  if (!direccion) throw err(400, "Falta la dirección.");
  const fecha = String(b.fecha_despacho || "");
  if (!FECHA.test(fecha) || Number.isNaN(new Date(`${fecha}T12:00:00`).getTime())) throw err(400, "Elegí el día.");
  const prioridad = Number(b.prioridad ?? 3);
  if (!Number.isInteger(prioridad) || prioridad < 1 || prioridad > 5) throw err(400, "La prioridad va de 1 a 5.");
  return {
    cliente, direccion, fecha_despacho: fecha, prioridad,
    observaciones: limpiar(b.observaciones, 2000) || null,
    contacto_nombre: limpiar(b.contacto_nombre, 150) || null,
    contacto_telefono: limpiar(b.contacto_telefono, 60) || null,
  };
}

/** Agrega una parada de proveedor/manual a la hoja de ruta. Solo un administrador, y sin el corte de las 15:00. */
async function crearParadaManual(db, { datos, usuario }) {
  if (!esAdmin(usuario)) throw err(403, "Solo un administrador puede agregar paradas de proveedor.");
  const d = validarParadaManual(datos);
  const [r] = await db.query(
    `INSERT INTO hoja_ruta (op, cliente, fecha_despacho, tipo_entrega, direccion, prioridad, contacto_nombre, contacto_telefono, observaciones, manual, creado_por_id, creado_por)
     VALUES ('', ?, ?, 'ENTREGA', ?, ?, ?, ?, ?, 1, ?, ?)`,
    [d.cliente, d.fecha_despacho, d.direccion, d.prioridad, d.contacto_nombre, d.contacto_telefono, d.observaciones, usuario?.id ?? null, limpiar(usuario?.nombre, 120) || null],
  );
  ubicarEnSegundoPlano(db, d.direccion);
  return aFila(await leer(db, r.insertId));
}

/** Edita un despacho (solo quien lo cargó o un administrador). Un despacho ya hecho o cancelado no se edita. */
async function editarDespacho(db, { id, datos, usuario }) {
  const f = await leer(db, id);
  if (!puedeEditar(f, usuario)) throw err(403, `Solo ${f.creado_por || "quien lo cargó"} o un administrador puede modificar este despacho.`);
  if (f.estado !== "PROGRAMADO") throw err(409, "Este despacho ya no está programado: reabrilo para modificarlo.");
  const d = validarDespacho({ ...datos, articulos: datos?.articulos ?? aFila(f).articulos });
  // Sumar OPs a un despacho es cargar trabajo nuevo: respeta el mismo corte de las 15:00 que crear.
  // Editar lo demás (dirección, prioridad, etc.) sin agregar OPs se puede siempre, aunque el día ya cerró.
  const opsAntes = new Set(listarOps(f.op));
  const agregaOps = listarOps(d.op).some((o) => !opsAntes.has(o));
  if (agregaOps) {
    const minima = fechaMinimaDespacho();
    if (d.fecha_despacho < minima) {
      throw err(400, `No podés sumar OPs a un día que ya cerró a las 15:00. El primer día que podés cargar ahora es el ${diaBonito(minima)}.`);
    }
  }
  await db.query(
    `UPDATE hoja_ruta SET op=?, cliente=?, fecha_despacho=?, tipo_entrega=?, direccion=?, transporte_nombre=?, prioridad=?, contacto_nombre=?, contacto_telefono=?, observaciones=?, articulos=?, actualizado_por=?, actualizado_en=NOW() WHERE id=?`,
    [d.op, d.cliente, d.fecha_despacho, d.tipo_entrega, d.direccion, d.transporte_nombre, d.prioridad, d.contacto_nombre, d.contacto_telefono, d.observaciones, d.articulos, limpiar(usuario?.nombre, 120) || null, id],
  );
  if (d.tipo_entrega !== "RETIRA") ubicarEnSegundoPlano(db, d.direccion);
  return aFila(await leer(db, id));
}

/**
 * Cambia el estado. Marcar como despachado (o reabrir) lo puede hacer cualquiera con acceso al módulo;
 * cancelar, solo quien lo cargó o un administrador (y con motivo).
 */
async function cambiarEstado(db, { id, estado, motivo, usuario }) {
  estado = String(estado || "").toUpperCase();
  if (!ESTADOS.includes(estado)) throw err(400, "El estado no es válido.");
  const f = await leer(db, id);
  if (f.estado === estado) return aFila(f);
  const nombre = limpiar(usuario?.nombre, 120) || null;
  if (estado === "CANCELADO") {
    if (!puedeEditar(f, usuario)) throw err(403, `Solo ${f.creado_por || "quien lo cargó"} o un administrador puede cancelar este despacho.`);
    const m = limpiar(motivo, 255);
    if (!m) throw err(400, "Poné por qué se cancela.");
    await db.query("UPDATE hoja_ruta SET estado='CANCELADO', cancelado_motivo=?, actualizado_por=?, actualizado_en=NOW() WHERE id=?", [m, nombre, id]);
  } else if (estado === "DESPACHADO") {
    if (f.estado === "CANCELADO") throw err(409, "Está cancelado: reabrilo primero.");
    await db.query("UPDATE hoja_ruta SET estado='DESPACHADO', despachado_por=?, despachado_en=NOW(), actualizado_por=?, actualizado_en=NOW() WHERE id=?", [nombre, nombre, id]);
  } else {
    if (f.estado === "CANCELADO" && !puedeEditar(f, usuario)) throw err(403, "Solo quien lo cargó o un administrador puede reabrir un despacho cancelado.");
    await db.query("UPDATE hoja_ruta SET estado='PROGRAMADO', despachado_por=NULL, despachado_en=NULL, cancelado_motivo=NULL, actualizado_por=?, actualizado_en=NOW() WHERE id=?", [nombre, id]);
  }
  return aFila(await leer(db, id));
}

/** Datos de una OP (de la planilla de ventas) para completar el cliente y mostrar qué lleva, y si ya tiene despachos cargados. */
async function buscarOp(db, opTexto) {
  const op = normalizarOp(opTexto);
  if (!op) throw err(400, "Poné el número de OP.");
  let articulos = [];
  let cliente = null;
  let fechaOp = null;
  try {
    const [rows] = await db.query("SELECT cliente, modelo, detalles, cantidad, fecha FROM estado_pedidos WHERE op = ? OR op = ? ORDER BY fecha DESC, id DESC", [op, `OP-${op}`]);
    if (rows.length) {
      const masReciente = new Date(rows[0].fecha).getTime();
      const vigentes = rows.filter((r) => !r.fecha || new Date(r.fecha).getTime() === masReciente);
      cliente = vigentes[0].cliente || null;
      fechaOp = vigentes[0].fecha ? new Date(vigentes[0].fecha).toISOString().slice(0, 10) : null;
      articulos = vigentes.map((r) => ({ modelo: r.modelo || r.detalles || "Artículo sin especificar", cantidad: Number(r.cantidad) || 0 }));
    }
  } catch {
    /* sin planilla de ventas: se carga a mano */
  }
  const [ya] = await db.query(`SELECT id, DATE_FORMAT(fecha_despacho, '%Y-%m-%d') AS fecha_despacho, estado, creado_por FROM hoja_ruta WHERE ${ENTRE_OPS} AND estado <> 'CANCELADO' ORDER BY fecha_despacho`, [op]);
  return { op, encontrada: !!cliente, cliente, fecha_op: fechaOp, articulos, ya_cargados: ya };
}

// Un pedido está sin despachar cuando su "despacho" en la planilla de ventas está vacío (misma regla que Despachar Pedidos).
const SIN_DESPACHO = "(despacho IS NULL OR TRIM(despacho) = '' OR TRIM(despacho) = '-' OR UPPER(despacho) LIKE '%SIN DESPACHAR%')";
const NO_CANCELADO = "(estado IS NULL OR UPPER(TRIM(estado)) NOT LIKE 'CANCELAD%')";

/**
 * Clientes con pedidos sin despachar (según estado_pedidos) y sus OP. Se busca por cliente, no por OP.
 * Por cada OP solo cuentan sus renglones sin despachar, de la versión más reciente de la OP.
 * `exacto`: el nombre completo del cliente (para traer sus OP después de elegirlo).
 */
async function pedidosPendientes(db, { q = "", exacto = false } = {}) {
  const texto = limpiar(q, 120).toLowerCase();
  if (texto.length < 2) return [];
  let rows;
  try {
    [rows] = await db.query(
      `SELECT op, cliente, modelo, detalles, cantidad, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha
         FROM estado_pedidos
        WHERE ${exacto ? "LOWER(TRIM(cliente)) = ?" : "LOWER(cliente) LIKE ?"} AND ${SIN_DESPACHO} AND ${NO_CANCELADO}
          AND op IS NOT NULL AND TRIM(op) <> '' AND fecha >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
        ORDER BY fecha DESC, id DESC LIMIT 800`,
      [exacto ? texto : `%${texto.replace(/[%_]/g, "")}%`],
    );
  } catch { return []; } // sin planilla de ventas
  if (!rows.length) return [];
  // La versión vigente de cada OP: la de fecha más reciente (las anteriores son de OP viejas con el mismo número).
  const opsCrudas = [...new Set(rows.map((r) => r.op))];
  const [vigentes] = await db.query("SELECT op, DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS mx FROM estado_pedidos WHERE op IN (?) GROUP BY op", [opsCrudas]);
  const mx = Object.fromEntries(vigentes.map((v) => [v.op, v.mx]));
  const clientes = new Map();
  for (const r of rows) {
    if (mx[r.op] && r.fecha && r.fecha !== mx[r.op]) continue;
    const k = r.cliente.trim().toLowerCase();
    if (!clientes.has(k)) clientes.set(k, { cliente: r.cliente.trim(), ops: new Map() });
    const ops = clientes.get(k).ops;
    const num = normalizarOp(r.op);
    if (!ops.has(num)) ops.set(num, { op: num, fecha: r.fecha, articulos: [] });
    ops.get(num).articulos.push({ modelo: r.modelo || r.detalles || "Artículo sin especificar", cantidad: Number(r.cantidad) || 0 });
  }
  const lista = [...clientes.values()].sort((a, b) => a.cliente.localeCompare(b.cliente, "es")).slice(0, exacto ? 1 : 8)
    .map((c) => ({ cliente: c.cliente, ops: [...c.ops.values()].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 40) }));
  const todas = lista.flatMap((c) => c.ops.map((o) => o.op));
  if (todas.length) {
    const [ya] = await db.query(`SELECT op, DATE_FORMAT(fecha_despacho, '%Y-%m-%d') AS fecha_despacho, estado, creado_por FROM hoja_ruta WHERE estado <> 'CANCELADO' AND (${todas.map(() => ENTRE_OPS).join(" OR ")}) ORDER BY fecha_despacho`, todas);
    for (const c of lista) for (const o of c.ops) o.ya = ya.filter((y) => listarOps(y.op).includes(o.op)).map(({ fecha_despacho, estado, creado_por }) => ({ fecha_despacho, estado, creado_por }));
    // Doble seguridad con el Sheets: si una OP ya tiene un despacho marcado DESPACHADO en la hoja de ruta
    // (botón "Despachado"), no vuelve a salir como pendiente. Si la marcó el Sheets (fecha de despacho),
    // ya quedó afuera por SIN_DESPACHO. Lo que pase primero la saca; reabrir el despacho la vuelve a mostrar.
    for (const c of lista) c.ops = c.ops.filter((o) => !(o.ya || []).some((y) => y.estado === "DESPACHADO"));
    return lista.filter((c) => c.ops.length);
  }
  return lista;
}

/** Quiénes cargaron despachos (para el filtro "cargó"). */
async function quienesCargaron(db) {
  const [rows] = await db.query("SELECT DISTINCT creado_por FROM hoja_ruta WHERE creado_por IS NOT NULL AND creado_por <> '' ORDER BY creado_por");
  return rows.map((r) => r.creado_por);
}

/**
 * De una lista de OP, cuáles ya tienen un despacho marcado DESPACHADO en la hoja de ruta.
 * Devuelve un Set de números de OP normalizados. Sirve para que "Despachar pedidos" también
 * oculte lo despachado por el botón (misma regla que la hoja de ruta), además de lo del Sheets.
 */
async function opsDespachadas(db, ops) {
  const nums = [...new Set((ops || []).map(normalizarOp).filter(Boolean))];
  if (!nums.length) return new Set();
  const [rows] = await db.query(
    `SELECT op FROM hoja_ruta WHERE estado = 'DESPACHADO' AND (${nums.map(() => ENTRE_OPS).join(" OR ")})`,
    nums,
  );
  const set = new Set();
  for (const r of rows) for (const n of listarOps(r.op)) set.add(n);
  return set;
}

function registrarRutasHojaRuta(app, db, requirePermiso) {
  const acceso = requirePermiso("hoja-de-ruta");
  const quien = async (req) => {
    const [r] = await db.query("SELECT id, nombre, rol FROM usuarios WHERE id = ?", [req.user?.id]);
    return r[0] || { id: req.user?.id, nombre: null, rol: null };
  };
  const salir = (res, error) => {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("Error en la hoja de ruta:", error);
    return res.status(500).json({ error: "No se pudo completar la operación." });
  };
  app.get("/api/hoja-ruta", acceso, async (req, res) => {
    try {
      res.json({ despachos: await listarDespachos(db, { desde: req.query.desde, hasta: req.query.hasta, estado: req.query.estado, cargo: req.query.cargo, cargoId: req.query.cargo_id }), cargadores: await quienesCargaron(db) });
    } catch (e) { salir(res, e); }
  });
  app.get("/api/hoja-ruta/pendientes", acceso, async (req, res) => {
    try { res.json({ clientes: await pedidosPendientes(db, { q: req.query.q, exacto: req.query.exacto === "1" }) }); } catch (e) { salir(res, e); }
  });
  app.get("/api/hoja-ruta/op/:op", acceso, async (req, res) => {
    try { res.json(await buscarOp(db, req.params.op)); } catch (e) { salir(res, e); }
  });
  app.post("/api/hoja-ruta", acceso, async (req, res) => {
    try { res.json(await crearDespacho(db, { datos: req.body, usuario: await quien(req) })); } catch (e) { salir(res, e); }
  });
  app.post("/api/hoja-ruta/parada", acceso, async (req, res) => {
    try { res.json(await crearParadaManual(db, { datos: req.body, usuario: await quien(req) })); } catch (e) { salir(res, e); }
  });
  app.put("/api/hoja-ruta/:id", acceso, async (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) return next();
    try { res.json(await editarDespacho(db, { id: Number(req.params.id), datos: req.body, usuario: await quien(req) })); } catch (e) { salir(res, e); }
  });
  app.post("/api/hoja-ruta/:id/estado", acceso, async (req, res, next) => {
    if (!/^\d+$/.test(req.params.id)) return next();
    try { res.json(await cambiarEstado(db, { id: Number(req.params.id), estado: req.body?.estado, motivo: req.body?.motivo, usuario: await quien(req) })); } catch (e) { salir(res, e); }
  });
}

module.exports = { pedidosPendientes, asegurarTablaHojaRuta, validarDespacho, validarParadaManual, crearParadaManual, normalizarOp, listarDespachos, opsDespachadas, crearDespacho, editarDespacho, cambiarEstado, buscarOp, quienesCargaron, registrarRutasHojaRuta, fechaMinimaDespacho, proximoHabil, TIPOS, ESTADOS };
