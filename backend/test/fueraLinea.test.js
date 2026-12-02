"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { limpiarCanales, limpiarIds, recomendacion, validar, unidadesDisponibles } = require("../fueraLinea");

test("limpiarCanales: deja solo canales válidos, sin repetidos y en orden canónico", () => {
  assert.deepEqual(limpiarCanales(["ML", "MAYORISTA"]), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales("mayorista, ml, basura"), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales(["ML", "ML"]), ["ML"]);
  assert.deepEqual(limpiarCanales(null), []);
});

test("limpiarIds: enteros positivos únicos", () => {
  assert.deepEqual(limpiarIds([3, 3, 2, 0, -1, "5"]), [3, 2, 5]);
  assert.deepEqual(limpiarIds(null), []);
});

test("unidadesDisponibles: el componente que limita manda; null sin receta", () => {
  assert.equal(unidadesDisponibles([{ cantidad: 2, stock: 10 }, { cantidad: 1, stock: 3 }]), 3); // min(5,3)
  assert.equal(unidadesDisponibles([{ cantidad: 4, stock: 0 }]), 0);
  assert.equal(unidadesDisponibles([]), null);
  assert.equal(unidadesDisponibles(null), null);
  assert.equal(unidadesDisponibles([{ cantidad: 0, stock: 100 }]), null); // cantidad 0 se ignora → sin componente válido
});

test("recomendacion: pausado, sin stock, sin canal, sin cálculo y en salida", () => {
  assert.equal(recomendacion({ unidades: 100, canales: ["MAYORISTA"], estado: "PAUSADO" }).nivel, "pausado");
  assert.equal(recomendacion({ unidades: 0, canales: ["MAYORISTA"], estado: "ACTIVO" }).nivel, "baja");
  assert.equal(recomendacion({ unidades: 50, canales: [], estado: "ACTIVO" }).nivel, "accion");
  assert.equal(recomendacion({ unidades: null, canales: ["ML"], estado: "ACTIVO" }).nivel, "aviso");
  const ok = recomendacion({ unidades: 500, canales: ["MAYORISTA", "ML"], estado: "ACTIVO" });
  assert.equal(ok.nivel, "ok");
  assert.match(ok.texto, /Lista Mayorista y MercadoLibre/);
});

test("validar: exige producto, saca el propio de los reemplazos y normaliza", () => {
  assert.ok(validar({}).error);
  const v = validar({ producto_terminado_id: "7", reemplaza: [7, 3, 3, 9], canales: ["MAYORISTA", "x"], estado: "RARO", fecha_inicio: "2026-12-01", nota: "  hasta agotar  " });
  assert.deepEqual(v.valor, { producto_terminado_id: 7, reemplaza: [3, 9], canales: ["MAYORISTA"], estado: "ACTIVO", fecha_inicio: "2026-12-01", nota: "hasta agotar" });
  assert.equal(validar({ producto_terminado_id: 7, fecha_inicio: "01/12/2026" }).valor.fecha_inicio, null);
});
