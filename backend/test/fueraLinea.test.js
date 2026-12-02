"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { limpiarCanales, recomendacion, validar, stockTotal } = require("../fueraLinea");

test("limpiarCanales: deja solo canales válidos, sin repetidos y en orden canónico", () => {
  assert.deepEqual(limpiarCanales(["ML", "MAYORISTA"]), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales("mayorista, ml, basura"), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales(["ML", "ML"]), ["ML"]);
  assert.deepEqual(limpiarCanales(null), []);
});

test("stockTotal: suma depósitos y nunca da negativo", () => {
  assert.equal(stockTotal({ stock_33: 10, stock_26: 5, stock_ayolas: 0, stock_37: 2 }), 17);
  assert.equal(stockTotal({ stock_33: -100 }), 0);
});

test("recomendacion: cubre pausado, sin stock, sin canal, poco stock y en salida", () => {
  assert.equal(recomendacion({ stock_total: 100, canales: ["MAYORISTA"], estado: "PAUSADO" }).nivel, "pausado");
  assert.equal(recomendacion({ stock_total: 0, canales: ["MAYORISTA"], estado: "ACTIVO" }).nivel, "baja");
  assert.equal(recomendacion({ stock_total: 50, canales: [], estado: "ACTIVO" }).nivel, "accion");
  assert.equal(recomendacion({ stock_total: 5, stock_minimo: 10, canales: ["ML"], estado: "ACTIVO" }).nivel, "aviso");
  const ok = recomendacion({ stock_total: 500, stock_minimo: 10, canales: ["MAYORISTA", "ML"], estado: "ACTIVO" });
  assert.equal(ok.nivel, "ok");
  assert.match(ok.texto, /Lista Mayorista y MercadoLibre/);
});

test("validar: exige modelo, rechaza auto-reemplazo y normaliza campos", () => {
  assert.ok(validar({}).error);
  assert.ok(validar({ semielaborado_id: 4, reemplaza_a_id: 4 }).error);
  const v = validar({ semielaborado_id: "7", reemplaza_a_id: "3", canales: ["MAYORISTA", "x"], estado: "RARO", fecha_inicio: "2026-12-01", nota: "  hasta agotar  " });
  assert.deepEqual(v.valor, { semielaborado_id: 7, reemplaza_a_id: 3, canales: ["MAYORISTA"], estado: "ACTIVO", fecha_inicio: "2026-12-01", nota: "hasta agotar" });
  assert.equal(validar({ semielaborado_id: 7, fecha_inicio: "01/12/2026" }).valor.fecha_inicio, null);
});
