"use strict";
// Análisis de ventas de semielaborados a partir de las facturas reales (Conoplas/Serenplas, MercadoLibre incluido)
// y las ingenierías activas de los productos terminados. Para cada semielaborado elegido y un rango de fechas,
// calcula cuántas unidades se "vendieron" (según la receta activa de cada PT facturado), separadas por canal.
const { esMercadoLibre, pvsMercadoLibre } = require("./facturas");

const fechaOk = (f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f || ""));
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// CUIT genéricos de "consumidor final" (ventas de mostrador / MercadoLibre facturadas con un CUIT comodín).
// Se agrupan todos bajo una sola fila en vez de mostrarse como un cliente real. Configurable por env.
const CUITS_GENERICOS = new Set(
  String(process.env.FACTURAS_CUIT_GENERICOS || "20222222223")
    .split(/[,;\s]+/)
    .map((s) => s.replace(/\D/g, ""))
    .filter(Boolean),
);
const LABEL_CONSUMIDOR_FINAL = "Consumidor final";
const esCuitGenerico = (cuit) => CUITS_GENERICOS.has(String(cuit || "").replace(/\D/g, ""));

/** Canal de una línea: MercadoLibre tiene prioridad; si no, por empresa. */
function canalDe(item, pvML) {
  if (esMercadoLibre(item, pvML)) return "ml";
  const e = String(item.empresa || "").toUpperCase();
  if (e.includes("CONOPLAS")) return "conoplas";
  if (e.includes("SERENPLAS")) return "serenplas";
  return "otros";
}

/**
 * Agrupa las líneas de factura por semielaborado.
 * @param semis   [{ id, codigo, nombre }] elegidos.
 * @param recetas Map ptCodigo(UPPER) -> [{ semiId, recetaQty, ptNombre }] (solo de los semis elegidos).
 * @param items   [{ codigo(UPPER), cantidad, signo, empresa, punto_venta, fecha }] del rango.
 * @param pvML    puntos de venta de MercadoLibre.
 */
function agruparVentasSemis({ semis, recetas, items, pvML = pvsMercadoLibre() }) {
  const porSemi = new Map();
  for (const s of semis) {
    porSemi.set(s.id, { id: s.id, codigo: s.codigo, nombre: s.nombre, vendidas: 0, devueltas: 0, conoplas: 0, serenplas: 0, ml: 0, otros: 0, meses: new Map(), productos: new Map() });
  }

  for (const it of items) {
    const recs = recetas.get(it.codigo);
    if (!recs || !recs.length) continue;
    const signo = Number(it.signo) || 0;
    const cant = Number(it.cantidad) || 0;
    if (!signo || !cant) continue;
    const esVenta = signo > 0; // signo < 0 = nota de crédito (devolución)
    const canal = canalDe(it, pvML);
    const mes = it.ym || String(it.fecha || "").slice(0, 7);

    for (const rec of recs) {
      const acc = porSemi.get(rec.semiId);
      if (!acc) continue;
      const uSemi = cant * (Number(rec.recetaQty) || 0); // unidades de semielaborado (siempre positivas)
      if (!uSemi) continue;
      if (esVenta) {
        acc.vendidas += uSemi;
        acc[canal] += uSemi;
        if (mes) acc.meses.set(mes, (acc.meses.get(mes) || 0) + uSemi);
      } else {
        acc.devueltas += uSemi;
      }
      const p = acc.productos.get(it.codigo) || { codigo: it.codigo, nombre: rec.ptNombre || "", unidadesPT: 0, unidadesSemi: 0, devueltasSemi: 0 };
      if (esVenta) { p.unidadesPT += cant; p.unidadesSemi += uSemi; } else { p.devueltasSemi += uSemi; }
      acc.productos.set(it.codigo, p);
    }
  }

  const semisOut = [...porSemi.values()].map((a) => ({
    id: a.id,
    codigo: a.codigo,
    nombre: a.nombre,
    vendidas: r2(a.vendidas),
    devueltas: r2(a.devueltas),
    conoplas: r2(a.conoplas),
    serenplas: r2(a.serenplas),
    ml: r2(a.ml),
    otros: r2(a.otros),
    porMes: [...a.meses.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([mes, unidades]) => ({ mes, unidades: r2(unidades) })),
    topProductos: [...a.productos.values()]
      .map((p) => ({ ...p, unidadesPT: r2(p.unidadesPT), unidadesSemi: r2(p.unidadesSemi), devueltasSemi: r2(p.devueltasSemi) }))
      .sort((x, y) => y.unidadesSemi - x.unidadesSemi || y.devueltasSemi - x.devueltasSemi)
      .slice(0, 10),
  }));

  const totales = semisOut.reduce(
    (t, s) => ({ vendidas: t.vendidas + s.vendidas, devueltas: t.devueltas + s.devueltas, conoplas: t.conoplas + s.conoplas, serenplas: t.serenplas + s.serenplas, ml: t.ml + s.ml, otros: t.otros + s.otros }),
    { vendidas: 0, devueltas: 0, conoplas: 0, serenplas: 0, ml: 0, otros: 0 },
  );
  for (const k of Object.keys(totales)) totales[k] = r2(totales[k]);

  return { semis: semisOut, totales };
}

/**
 * Agrupa las líneas de factura por cliente, en unidades de semielaborado (cantidad × receta del PT).
 * Los CUIT comodín de consumidor final se juntan todos en una sola fila "Consumidor final / MercadoLibre".
 * @param items  [{ codigo(UPPER), cantidad, signo, cliente_cuit, cliente_nombre }]
 * @param receta Map ptCodigo(UPPER) -> recetaQty del semielaborado.
 */
function agruparClientes(items, receta) {
  const porCliente = new Map();
  for (const it of items) {
    const rq = receta.get(it.codigo);
    if (!rq) continue;
    const cant = Number(it.cantidad) || 0;
    if (!cant) continue;
    const uSemi = cant * rq;
    const generico = esCuitGenerico(it.cliente_cuit);
    const key = generico ? "__CONSUMIDOR_FINAL__" : (it.cliente_cuit || "").trim() || (it.cliente_nombre || "").trim().toUpperCase() || "SIN CLIENTE";
    const c = porCliente.get(key) || {
      cuit: generico ? "" : it.cliente_cuit || "",
      nombre: generico ? LABEL_CONSUMIDOR_FINAL : it.cliente_nombre || "Sin nombre",
      consumidorFinal: generico,
      compradores: generico ? new Set() : null,
      vendidas: 0,
      devueltas: 0,
    };
    if (Number(it.signo) > 0) c.vendidas += uSemi;
    else c.devueltas += uSemi;
    if (!generico && !c.nombre && it.cliente_nombre) c.nombre = it.cliente_nombre;
    if (generico && it.cliente_nombre) c.compradores.add(it.cliente_nombre.trim());
    porCliente.set(key, c);
  }
  return [...porCliente.values()]
    .map((c) => ({ cuit: c.cuit, nombre: c.nombre, consumidorFinal: !!c.consumidorFinal, compradores: c.compradores ? c.compradores.size : undefined, vendidas: r2(c.vendidas), devueltas: r2(c.devueltas) }))
    .sort((a, b) => b.vendidas - a.vendidas || b.devueltas - a.devueltas);
}

/** Receta activa de un semielaborado: Map ptCodigo(UPPER) -> cantidad por producto terminado. */
async function recetaDeSemi(db, semiId) {
  const [rows] = await db.query(
    `SELECT d.cantidad AS recetaQty, UPPER(TRIM(pt.codigo)) AS ptCodigo
       FROM ingenieria_detalles d
       JOIN ingenierias ing ON ing.id = d.ingenieria_id AND ing.es_activa = 1 AND ing.producto_terminado_id IS NOT NULL
       JOIN productos_terminados pt ON pt.id = ing.producto_terminado_id
      WHERE d.semielaborado_id = ?`,
    [semiId],
  );
  const receta = new Map();
  for (const r of rows) if (r.ptCodigo) receta.set(r.ptCodigo, Number(r.recetaQty) || 0);
  return receta;
}

/** Devoluciones (notas de crédito) de un semielaborado en el rango: qué cliente, cuántas y cuándo. */
async function detalleDevolucionesSemi(db, { desde, hasta, semiId }) {
  if (!fechaOk(desde) || !fechaOk(hasta)) throw Object.assign(new Error("Fechas inválidas."), { status: 400 });
  const id = Number(semiId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error("Semielaborado inválido."), { status: 400 });

  const receta = await recetaDeSemi(db, id);
  if (!receta.size) return { devoluciones: [] };

  const [items] = await db.query(
    `SELECT UPPER(TRIM(i.codigo)) AS codigo, i.cantidad, f.cliente_cuit, f.cliente_nombre, f.empresa,
            f.punto_venta, f.numero, DATE_FORMAT(f.fecha, '%Y-%m-%d') AS fecha
       FROM factura_items i JOIN facturas f ON f.id = i.factura_id
      WHERE f.fecha BETWEEN ? AND ? AND f.signo < 0`,
    [desde, hasta],
  );

  const devoluciones = [];
  for (const it of items) {
    const rq = receta.get(it.codigo);
    if (!rq) continue;
    const cant = Number(it.cantidad) || 0;
    if (!cant) continue;
    const generico = esCuitGenerico(it.cliente_cuit);
    devoluciones.push({
      fecha: it.fecha,
      cliente: generico ? LABEL_CONSUMIDOR_FINAL : it.cliente_nombre || "Sin nombre",
      cuit: generico ? "" : it.cliente_cuit || "",
      consumidorFinal: generico,
      unidades: r2(cant * rq),
      empresa: it.empresa || "",
      comprobante: `${it.punto_venta || ""}-${it.numero || ""}`,
    });
  }
  devoluciones.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)); // más recientes primero
  return { devoluciones };
}

/** Clientes que compraron (o devolvieron) un semielaborado en el rango. Devuelve [{ cuit, nombre, vendidas, devueltas }]. */
async function detalleClientesSemi(db, { desde, hasta, semiId }) {
  if (!fechaOk(desde) || !fechaOk(hasta)) throw Object.assign(new Error("Fechas inválidas."), { status: 400 });
  const id = Number(semiId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error("Semielaborado inválido."), { status: 400 });

  const receta = await recetaDeSemi(db, id);
  if (!receta.size) return { clientes: [] };

  const [items] = await db.query(
    `SELECT UPPER(TRIM(i.codigo)) AS codigo, i.cantidad, f.signo, f.cliente_cuit, f.cliente_nombre
       FROM factura_items i JOIN facturas f ON f.id = i.factura_id
      WHERE f.fecha BETWEEN ? AND ? AND f.signo <> 0`,
    [desde, hasta],
  );

  return { clientes: agruparClientes(items, receta) };
}

/** Corre las consultas y devuelve el análisis para el rango y los semielaborados pedidos. */
async function analizarVentasSemis(db, { desde, hasta, semiIds }) {
  if (!fechaOk(desde) || !fechaOk(hasta)) throw Object.assign(new Error("Fechas inválidas (usá AAAA-MM-DD)."), { status: 400 });
  if (desde > hasta) throw Object.assign(new Error("La fecha inicial es posterior a la final."), { status: 400 });
  const ids = (Array.isArray(semiIds) ? semiIds : []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) throw Object.assign(new Error("Elegí al menos un semielaborado."), { status: 400 });

  const [semis] = await db.query(`SELECT id, codigo, nombre FROM semielaborados WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
  if (!semis.length) throw Object.assign(new Error("No se encontraron esos semielaborados."), { status: 404 });

  // Recetas activas: qué productos terminados usan cada semielaborado elegido y en qué cantidad.
  const [recetaRows] = await db.query(
    `SELECT d.semielaborado_id AS semiId, d.cantidad AS recetaQty, UPPER(TRIM(pt.codigo)) AS ptCodigo, pt.nombre AS ptNombre
       FROM ingenieria_detalles d
       JOIN ingenierias ing ON ing.id = d.ingenieria_id AND ing.es_activa = 1 AND ing.producto_terminado_id IS NOT NULL
       JOIN productos_terminados pt ON pt.id = ing.producto_terminado_id
      WHERE d.semielaborado_id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  const recetas = new Map();
  for (const r of recetaRows) {
    if (!r.ptCodigo) continue;
    if (!recetas.has(r.ptCodigo)) recetas.set(r.ptCodigo, []);
    recetas.get(r.ptCodigo).push({ semiId: r.semiId, recetaQty: r.recetaQty, ptNombre: r.ptNombre });
  }

  // Líneas de factura (y notas de crédito, signo negativo) del rango.
  const [items] = await db.query(
    `SELECT UPPER(TRIM(i.codigo)) AS codigo, i.cantidad, f.signo, f.empresa, f.punto_venta, DATE_FORMAT(f.fecha, '%Y-%m') AS ym
       FROM factura_items i JOIN facturas f ON f.id = i.factura_id
      WHERE f.fecha BETWEEN ? AND ? AND f.signo <> 0`,
    [desde, hasta],
  );

  const pvML = pvsMercadoLibre();
  const resultado = agruparVentasSemis({ semis, recetas, items, pvML });
  const sinReceta = semis.filter((s) => !recetaRows.some((r) => r.semiId === s.id)).map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre }));
  return { desde, hasta, ...resultado, sinReceta, pvMercadoLibre: pvML };
}

module.exports = { agruparVentasSemis, analizarVentasSemis, detalleClientesSemi, detalleDevolucionesSemi, agruparClientes, canalDe, esCuitGenerico, LABEL_CONSUMIDOR_FINAL };
