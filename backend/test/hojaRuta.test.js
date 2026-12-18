"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validarDespacho, cambiarEstado, editarDespacho, normalizarOp, listarDespachos, pedidosPendientes } = require("../hojaRuta");

const base = { op: "OP-1234", cliente: "Vial SA", fecha_despacho: "2026-11-10", tipo_entrega: "ENTREGA", direccion: "Calle 1", prioridad: 4 };

test("normaliza la OP y limpia los campos", () => {
  assert.equal(normalizarOp(" OP-1234 "), "1234");
  const d = validarDespacho({ ...base, contacto_nombre: " Ana ", contacto_telefono: "" });
  assert.equal(d.op, "1234");
  assert.equal(d.contacto_nombre, "Ana");
  assert.equal(d.contacto_telefono, null);
});

test("exige dirección, transporte y prioridad válida", () => {
  assert.throws(() => validarDespacho({ ...base, direccion: "" }), /dirección/);
  assert.throws(() => validarDespacho({ ...base, tipo_entrega: "TRANSPORTE", direccion: "X" }), /transporte/);
  assert.throws(() => validarDespacho({ ...base, tipo_entrega: "TRANSPORTE", transporte_nombre: "T", direccion: "" }), /dirección del transporte/);
  assert.throws(() => validarDespacho({ ...base, prioridad: 6 }), /1 a 5/);
  assert.throws(() => validarDespacho({ ...base, fecha_despacho: "10/11" }), /día/);
  assert.throws(() => validarDespacho({ ...base, op: "" }), /OP/);
  const r = validarDespacho({ ...base, tipo_entrega: "RETIRA", direccion: "" });
  assert.equal(r.direccion, null);
});

function dbFalsa(fila) {
  const llamadas = [];
  return {
    llamadas,
    async query(sql, p) {
      llamadas.push(sql);
      if (/^SELECT/.test(sql)) return [[{ ...fila }]];
      return [{}];
    },
  };
}
const fila = { id: 1, estado: "PROGRAMADO", creado_por_id: 7, creado_por: "Vero", articulos: null };

test("solo quien cargó o un admin cancela y edita; cualquiera marca despachado", async () => {
  await assert.rejects(cambiarEstado(dbFalsa(fila), { id: 1, estado: "CANCELADO", motivo: "x", usuario: { id: 9, rol: "COMERCIAL" } }), /Vero/);
  await assert.rejects(editarDespacho(dbFalsa(fila), { id: 1, datos: base, usuario: { id: 9, rol: "COMERCIAL" } }), /Vero/);
  await assert.rejects(cambiarEstado(dbFalsa(fila), { id: 1, estado: "CANCELADO", motivo: "", usuario: { id: 7, rol: "COMERCIAL" } }), /por qué/);
  const db = dbFalsa(fila);
  await cambiarEstado(db, { id: 1, estado: "DESPACHADO", usuario: { id: 9, nombre: "Depo", rol: "DEPOSITO" } });
  assert.ok(db.llamadas.some((s) => /estado='DESPACHADO'/.test(s)));
  const adm = dbFalsa(fila);
  await cambiarEstado(adm, { id: 1, estado: "CANCELADO", motivo: "cliente pospuso", usuario: { id: 1, rol: "ADMIN" } });
  assert.ok(adm.llamadas.some((s) => /estado='CANCELADO'/.test(s)));
});

test("un despacho ya hecho no se edita", async () => {
  await assert.rejects(editarDespacho(dbFalsa({ ...fila, estado: "DESPACHADO" }), { id: 1, datos: base, usuario: { id: 7 } }), /reabrilo/);
});

test("'solo los míos' filtra por creado_por_id; por nombre usa creado_por", async () => {
  const cap = (filtro) => {
    let sql = "", params = [];
    const db = { async query(s, p) { sql = s; params = p; return [[]]; } };
    return listarDespachos(db, { desde: "2026-12-01", hasta: "2026-12-31", ...filtro }).then(() => ({ sql, params }));
  };
  const porId = await cap({ cargoId: "7", cargo: "Vero" }); // el id manda sobre el nombre
  assert.match(porId.sql, /creado_por_id = \?/);
  assert.ok(!/creado_por = \?/.test(porId.sql));
  assert.ok(porId.params.includes(7));

  const porNombre = await cap({ cargo: "Vero" });
  assert.match(porNombre.sql, /creado_por = \?/);
  assert.ok(porNombre.params.includes("Vero"));

  const todos = await cap({});
  assert.ok(!/creado_por(_id)? = \?/.test(todos.sql));
});

// Doble seguridad: una OP marcada DESPACHADO en la hoja de ruta no vuelve a salir como pendiente.
function dbPendientes({ ya = [] }) {
  return {
    async query(sql) {
      if (/FROM estado_pedidos/.test(sql) && /GROUP BY op/.test(sql)) return [[{ op: "100", mx: "2026-12-10" }]];
      if (/FROM estado_pedidos/.test(sql)) return [[{ op: "100", cliente: "La Meseta", modelo: "Cono 50", detalles: "", cantidad: 10, fecha: "2026-12-10" }]];
      if (/FROM hoja_ruta/.test(sql)) return [ya];
      return [[]];
    },
  };
}

test("pedidosPendientes: sin despacho en hoja de ruta, la OP aparece como pendiente", async () => {
  const r = await pedidosPendientes(dbPendientes({ ya: [] }), { q: "meseta" });
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].ops.map((o) => o.op), ["100"]);
});

test("pedidosPendientes: si la OP ya está DESPACHADA en la hoja de ruta, no vuelve a salir", async () => {
  const ya = [{ op: "100", fecha_despacho: "2026-12-12", estado: "DESPACHADO", creado_por: "Carina" }];
  const r = await pedidosPendientes(dbPendientes({ ya }), { q: "meseta" });
  assert.equal(r.length, 0); // el cliente queda sin OP pendientes -> no se lista
});

test("pedidosPendientes: un despacho solo PROGRAMADO no la oculta (sigue pendiente, con aviso)", async () => {
  const ya = [{ op: "100", fecha_despacho: "2026-12-20", estado: "PROGRAMADO", creado_por: "Carina" }];
  const r = await pedidosPendientes(dbPendientes({ ya }), { q: "meseta" });
  assert.equal(r.length, 1);
  assert.equal(r[0].ops[0].ya[0].estado, "PROGRAMADO");
});

test("opsDespachadas: devuelve las OP marcadas DESPACHADO (expande despachos agrupados)", async () => {
  const db = { async query(sql) {
    assert.match(sql, /estado = 'DESPACHADO'/);
    return [[{ op: "100, 102" }]]; // un despacho que junta 100 y 102
  } };
  const set = await require("../hojaRuta").opsDespachadas(db, ["OP-100", "101"]);
  assert.ok(set.has("100"));
  assert.ok(set.has("102"));
  assert.ok(!set.has("101"));
});

test("opsDespachadas: sin OP devuelve set vacío y no consulta", async () => {
  let consulto = false;
  const db = { async query() { consulto = true; return [[]]; } };
  const set = await require("../hojaRuta").opsDespachadas(db, []);
  assert.equal(set.size, 0);
  assert.equal(consulto, false);
});

const { fechaMinimaDespacho } = require("../hojaRuta");
test("fechaMinimaDespacho: antes de las 15:00 habilita el próximo día hábil; después, el siguiente", () => {
  // Viernes 18/12/2026
  assert.equal(fechaMinimaDespacho(new Date("2026-12-18T14:00:00Z")), "2026-12-21"); // 11:00 ARG -> lunes
  assert.equal(fechaMinimaDespacho(new Date("2026-12-18T18:15:00Z")), "2026-12-22"); // 15:15 ARG -> martes (lunes cerró)
  // Martes 22/12/2026
  assert.equal(fechaMinimaDespacho(new Date("2026-12-22T17:40:00Z")), "2026-12-23"); // 14:40 ARG -> miércoles
  assert.equal(fechaMinimaDespacho(new Date("2026-12-22T18:20:00Z")), "2026-12-24"); // 15:20 ARG -> jueves
  // Sábado 19/12/2026: el lunes ya está cerrado -> martes
  assert.equal(fechaMinimaDespacho(new Date("2026-12-19T13:00:00Z")), "2026-12-22");
});

const { crearParadaManual, validarParadaManual } = require("../hojaRuta");
function dbParada() {
  let ins = null;
  return {
    insertado: () => ins,
    async query(sql, params) {
      if (/INSERT INTO hoja_ruta \(/.test(sql)) { ins = params; return [{ insertId: 7 }]; }
      if (/FROM hoja_ruta WHERE id = \?/.test(sql)) {
        return [[{ id: 7, op: "", cliente: ins[0], fecha_despacho: ins[1], tipo_entrega: "ENTREGA", direccion: ins[2], prioridad: ins[3], observaciones: ins[6], manual: 1, articulos: null }]];
      }
      return [[]]; // geocodificación u otras
    },
  };
}

test("crearParadaManual: solo un administrador puede agregarla", async () => {
  const datos = { cliente: "Proveedor X", direccion: "Av. Siempreviva 742, Haedo", fecha_despacho: "2026-12-30" };
  await assert.rejects(crearParadaManual(dbParada(), { datos, usuario: { rol: "PRODUCCION", id: 2 } }), /administrador/);
});

test("crearParadaManual: inserta sin OP, con manual=1 (sin corte de horario)", async () => {
  const datos = { cliente: "Curtiembre Sur", direccion: "San Martín 1200, Lanús", fecha_despacho: "2026-12-30", observaciones: "Retirar cuero", prioridad: 2 };
  const db = dbParada();
  const r = await crearParadaManual(db, { datos, usuario: { rol: "ADMIN", id: 1, nombre: "Andrés" } });
  assert.equal(r.manual, true);
  assert.equal(r.op, "");
  assert.equal(r.cliente, "Curtiembre Sur");
  assert.equal(db.insertado()[0], "Curtiembre Sur"); // cliente
  assert.equal(db.insertado()[2], "San Martín 1200, Lanús"); // direccion
});

test("validarParadaManual: exige nombre y dirección", () => {
  assert.throws(() => validarParadaManual({ direccion: "x", fecha_despacho: "2026-12-30" }), /proveedor o destino/);
  assert.throws(() => validarParadaManual({ cliente: "X", fecha_despacho: "2026-12-30" }), /dirección/);
});
