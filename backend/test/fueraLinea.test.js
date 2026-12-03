"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { limpiarCanales, limpiarModelos, modeloDeCodigo, nombreModelo, recomendacion, validar, unidadesDisponibles, sumaDisponibles } = require("../fueraLinea");

test("modeloDeCodigo: toma el código base (antes del primer espacio), en mayúsculas", () => {
  assert.equal(modeloDeCodigo("2071LE-2R NA X10"), "2071LE-2R");
  assert.equal(modeloDeCodigo("2071-2R AM"), "2071-2R");
  assert.equal(modeloDeCodigo("  2071le-2r az x8 "), "2071LE-2R");
  assert.equal(modeloDeCodigo(""), "");
});

test("nombreModelo: saca el color y el pack del nombre de la variante", () => {
  assert.equal(nombreModelo("CONO MOD. ECONO LE ALT. 70 CM 2 REF. C: NARANJA PACK X10"), "CONO MOD. ECONO LE ALT. 70 CM 2 REF.");
  assert.equal(nombreModelo("CONO MOD. ECONO SEMIFLEXIBLE CON BASE ALT. 70 CM 2 REF. C: AZUL"), "CONO MOD. ECONO SEMIFLEXIBLE CON BASE ALT. 70 CM 2 REF.");
  assert.equal(nombreModelo("SIN COLOR"), "SIN COLOR");
});

test("limpiarCanales: deja solo canales válidos, sin repetidos y en orden canónico", () => {
  assert.deepEqual(limpiarCanales(["ML", "MAYORISTA"]), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales("mayorista, ml, basura"), ["MAYORISTA", "ML"]);
  assert.deepEqual(limpiarCanales(null), []);
});

test("limpiarModelos: normaliza a código base, sin repetidos", () => {
  assert.deepEqual(limpiarModelos(["2071-2R AM", "2071-2R VE", "2071LE-2R na"]), ["2071-2R", "2071LE-2R"]);
  assert.deepEqual(limpiarModelos(null), []);
});

test("unidadesDisponibles / sumaDisponibles", () => {
  assert.equal(unidadesDisponibles([{ cantidad: 2, stock: 10 }, { cantidad: 1, stock: 3 }]), 3);
  assert.equal(unidadesDisponibles([]), null);
  const disp = new Map([[1, 5], [2, null], [3, 7]]);
  assert.equal(sumaDisponibles([1, 2, 3], disp), 12); // 5 + 7 (el null no suma)
  assert.equal(sumaDisponibles([2], disp), null); // todas null → null
  assert.equal(sumaDisponibles([], disp), null);
});

test("recomendacion: pausado, sin stock, sin canal, sin cálculo y en salida", () => {
  assert.equal(recomendacion({ unidades: 100, canales: ["MAYORISTA"], estado: "PAUSADO" }).nivel, "pausado");
  assert.equal(recomendacion({ unidades: 0, canales: ["MAYORISTA"], estado: "ACTIVO" }).nivel, "baja");
  assert.equal(recomendacion({ unidades: 50, canales: [], estado: "ACTIVO" }).nivel, "accion");
  assert.equal(recomendacion({ unidades: null, canales: ["ML"], estado: "ACTIVO" }).nivel, "aviso");
  assert.equal(recomendacion({ unidades: 500, canales: ["MAYORISTA", "ML"], estado: "ACTIVO" }).nivel, "ok");
});

test("validar: exige modelo, saca el propio de los reemplazos y normaliza a código base", () => {
  assert.ok(validar({}).error);
  const v = validar({ modelo: "2071LE-2R NA", reemplaza: ["2071LE-2R AZ", "2071-2R VE", "2071-2R AM"], canales: ["MAYORISTA", "x"], estado: "RARO", fecha_inicio: "2026-12-01", nota: "  hasta agotar  ", semielaborado_id: "15", descuento: "10" });
  assert.deepEqual(v.valor, { modelo: "2071LE-2R", reemplaza: ["2071-2R"], canales: ["MAYORISTA"], estado: "ACTIVO", fecha_inicio: "2026-12-01", nota: "hasta agotar", semielaborado_id: 15, descuento: 10 });
  assert.equal(validar({ modelo: "2071-2R", fecha_inicio: "01/12/2026" }).valor.fecha_inicio, null);
  assert.equal(validar({ modelo: "2071-2R" }).valor.semielaborado_id, null);
  assert.ok(validar({ modelo: "2071-2R", semielaborado_id: "-3" }).error);
  // Descuento adicional: opcional, 0–100.
  assert.equal(validar({ modelo: "2071-2R" }).valor.descuento, null);
  assert.equal(validar({ modelo: "2071-2R", descuento: "" }).valor.descuento, null);
  assert.equal(validar({ modelo: "2071-2R", descuento: "7.5" }).valor.descuento, 7.5);
  assert.ok(validar({ modelo: "2071-2R", descuento: "150" }).error);
  assert.ok(validar({ modelo: "2071-2R", descuento: "-5" }).error);
});
