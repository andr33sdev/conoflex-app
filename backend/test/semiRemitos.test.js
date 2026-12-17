"use strict";
// Verifica el impacto de stock de los remitos entre depósitos con un db simulado en memoria.
const test = require("node:test");
const assert = require("node:assert/strict");
const { crearRemito, recibirRemito, anularRemito, remitoPorCodigo } = require("../semiRemitos");

// db falso: una tablita de semielaborados + remitos en memoria. Resuelve solo las queries que usa el módulo.
function fakeDb(semis) {
  const estado = {
    semis: new Map(semis.map((s) => [s.id, { stock_33: 0, stock_26: 0, stock_ayolas: 0, stock_37: 0, ...s }])),
    remitos: [], items: [], seqR: 0, seqI: 0,
  };
  const query = async (sql, params = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    // SELECT de un semielaborado con una columna de depósito (FOR UPDATE)
    let m = s.match(/^SELECT id, nombre, (stock_\w+) AS hay FROM semielaborados WHERE id = \? FOR UPDATE$/);
    if (m) { const r = estado.semis.get(params[0]); return [r ? [{ id: r.id, nombre: r.nombre, hay: r[m[1]] }] : []]; }
    // UPDATE de stock (resta o suma)
    m = s.match(/^UPDATE semielaborados SET (stock_\w+) = COALESCE\(stock_\w+,0\) ([+-]) \? WHERE id = \?$/);
    if (m) { const r = estado.semis.get(params[1]); r[m[1]] = (Number(r[m[1]]) || 0) + (m[2] === "+" ? 1 : -1) * Number(params[0]); return [{}]; }
    if (/^SELECT 1 FROM semi_remitos WHERE codigo = \? AND estado = 'EN_TRANSITO' LIMIT 1$/.test(s)) {
      return [estado.remitos.filter((r) => r.codigo === params[0] && r.estado === "EN_TRANSITO").map(() => ({ 1: 1 }))];
    }
    if (/^INSERT INTO semi_remitos/.test(s)) {
      const r = { id: ++estado.seqR, codigo: params[0], desde: params[1], hasta: params[2], nota: params[3], autor: params[4], estado: "EN_TRANSITO", receptor: null };
      estado.remitos.push(r); return [{ insertId: r.id }];
    }
    if (/^INSERT INTO semi_remito_items/.test(s)) { estado.items.push({ id: ++estado.seqI, remito_id: params[0], semielaborado_id: params[1], cantidad: params[2] }); return [{}]; }
    if (/^SELECT ri.semielaborado_id, ri.cantidad, s.codigo, s.nombre FROM semi_remito_items/.test(s)) {
      return [estado.items.filter((i) => i.remito_id === params[0]).map((i) => { const se = estado.semis.get(i.semielaborado_id); return { semielaborado_id: i.semielaborado_id, cantidad: i.cantidad, codigo: se.codigo, nombre: se.nombre }; })];
    }
    if (/^SELECT \* FROM semi_remitos WHERE codigo = \? AND estado = 'EN_TRANSITO'/.test(s)) {
      const r = estado.remitos.find((x) => x.codigo === params[0] && x.estado === "EN_TRANSITO"); return [r ? [r] : []];
    }
    if (/^SELECT \* FROM semi_remitos WHERE id = \? AND estado = 'EN_TRANSITO'/.test(s)) {
      const r = estado.remitos.find((x) => x.id === params[0] && x.estado === "EN_TRANSITO"); return [r ? [r] : []];
    }
    if (/^SELECT semielaborado_id, cantidad FROM semi_remito_items WHERE remito_id = \?$/.test(s)) {
      return [estado.items.filter((i) => i.remito_id === params[0]).map((i) => ({ semielaborado_id: i.semielaborado_id, cantidad: i.cantidad }))];
    }
    if (/^UPDATE semi_remitos SET estado = 'RECIBIDO'/.test(s)) { const r = estado.remitos.find((x) => x.id === params[1]); r.estado = "RECIBIDO"; r.receptor = params[0]; return [{}]; }
    if (/^UPDATE semi_remitos SET estado = 'ANULADO'/.test(s)) { const r = estado.remitos.find((x) => x.id === params[1]); r.estado = "ANULADO"; r.receptor = params[0]; return [{}]; }
    throw new Error("Query no simulada: " + s);
  };
  const conn = { query, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
  return { estado, query, getConnection: async () => conn };
}

test("remito: crear resta del origen y deja en tránsito; recibir suma al destino", async () => {
  const db = fakeDb([
    { id: 1, codigo: "A1", nombre: "Base Cono", stock_26: 100, stock_33: 10 },
    { id: 2, codigo: "A2", nombre: "Tapa", stock_26: 50, stock_33: 0 },
  ]);
  const r = await crearRemito(db, { desde: "26", hasta: "33", items: [{ semielaborado_id: 1, cantidad: 30 }, { semielaborado_id: 2, cantidad: 20 }], usuario: "Ana" });
  assert.match(r.codigo, /^\d{6}$/);
  // El origen (26) bajó; el destino (33) TODAVÍA no subió (está en tránsito).
  assert.equal(db.estado.semis.get(1).stock_26, 70);
  assert.equal(db.estado.semis.get(2).stock_26, 30);
  assert.equal(db.estado.semis.get(1).stock_33, 10);
  assert.equal(db.estado.semis.get(2).stock_33, 0);

  const rec = await recibirRemito(db, { codigo: r.codigo, usuario: "Beto" });
  assert.equal(rec.recibidos, 2);
  // Ahora sí el destino subió.
  assert.equal(db.estado.semis.get(1).stock_33, 40);
  assert.equal(db.estado.semis.get(2).stock_33, 20);
  // El 26 quedó como estaba tras el envío.
  assert.equal(db.estado.semis.get(1).stock_26, 70);
});

test("remito: no se puede mover más de lo que hay en el origen", async () => {
  const db = fakeDb([{ id: 1, codigo: "A1", nombre: "Base", stock_26: 5 }]);
  await assert.rejects(() => crearRemito(db, { desde: "26", hasta: "33", items: [{ semielaborado_id: 1, cantidad: 10 }] }), /hay 5/);
  assert.equal(db.estado.semis.get(1).stock_26, 5); // no tocó el stock
});

test("remito: anular en tránsito devuelve el stock al origen", async () => {
  const db = fakeDb([{ id: 1, codigo: "A1", nombre: "Base", stock_ayolas: 80, stock_33: 0 }]);
  const r = await crearRemito(db, { desde: "ayolas", hasta: "33", items: [{ semielaborado_id: 1, cantidad: 50 }] });
  assert.equal(db.estado.semis.get(1).stock_ayolas, 30);
  await anularRemito(db, { id: r.id, usuario: "Ana" });
  assert.equal(db.estado.semis.get(1).stock_ayolas, 80); // volvió
  assert.equal(db.estado.semis.get(1).stock_33, 0);      // nunca entró al destino
});

test("remito: validaciones de origen/destino y productos", async () => {
  const db = fakeDb([{ id: 1, codigo: "A1", nombre: "Base", stock_26: 10 }]);
  await assert.rejects(() => crearRemito(db, { desde: "26", hasta: "26", items: [{ semielaborado_id: 1, cantidad: 1 }] }), /mismo depósito/);
  await assert.rejects(() => crearRemito(db, { desde: "26", hasta: "33", items: [] }), /al menos un producto/);
  await assert.rejects(() => remitoPorCodigo(db, "12"), /6 dígitos/);
});
