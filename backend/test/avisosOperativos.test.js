"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fichadasAbiertas, turnoDiaSinLanzar, correrUnaVezPorDia } = require("../avisosOperativos");

const HORA = 3600 * 1000;
const F = (s, tipo, nombre = "Juan") => ({ nombre, tipo, fecha_hora: s });

test("fichadasAbiertas: entrada + salida en orden no marca nada", () => {
  const filas = [F("2026-12-10 07:00:00", "ENTRADA"), F("2026-12-10 16:00:00", "SALIDA")];
  assert.equal(fichadasAbiertas(filas, Date.parse("2026-12-15T12:00:00")).length, 0);
});

test("fichadasAbiertas: entrada sin salida de hace más de 30 hs = SIN_SALIDA", () => {
  const filas = [F("2026-12-10 07:00:00", "ENTRADA")];
  const r = fichadasAbiertas(filas, Date.parse("2026-12-12T12:00:00"));
  assert.equal(r.length, 1);
  assert.equal(r[0].tipo, "SIN_SALIDA");
});

test("fichadasAbiertas: entrada reciente (turno en curso, < 30 hs) no se marca", () => {
  const ahora = Date.parse("2026-12-10T12:00:00");
  const filas = [F(new Date(ahora - 3 * HORA).toISOString(), "ENTRADA")];
  assert.equal(fichadasAbiertas(filas, ahora).length, 0);
});

test("fichadasAbiertas: salida sin entrada previa = SIN_ENTRADA", () => {
  const filas = [F("2026-12-10 16:00:00", "SALIDA")];
  const r = fichadasAbiertas(filas, Date.parse("2026-12-15T12:00:00"));
  assert.equal(r.length, 1);
  assert.equal(r[0].tipo, "SIN_ENTRADA");
});

test("fichadasAbiertas: dos entradas seguidas marcan la primera como SIN_SALIDA", () => {
  const filas = [F("2026-12-10 07:00:00", "ENTRADA"), F("2026-12-11 07:00:00", "ENTRADA"), F("2026-12-11 16:00:00", "SALIDA")];
  const r = fichadasAbiertas(filas, Date.parse("2026-12-15T12:00:00"));
  assert.equal(r.length, 1);
  assert.equal(r[0].tipo, "SIN_SALIDA");
  assert.ok(String(r[0].fecha_hora).startsWith("2026-12-10"));
});

test("fichadasAbiertas: cada operario se evalúa por separado", () => {
  const filas = [F("2026-12-10 07:00:00", "ENTRADA", "Ana"), F("2026-12-10 16:00:00", "SALIDA", "Ana"), F("2026-12-10 08:00:00", "SALIDA", "Beto")];
  const r = fichadasAbiertas(filas, Date.parse("2026-12-15T12:00:00"));
  assert.equal(r.length, 1);
  assert.equal(r[0].nombre, "Beto");
  assert.equal(r[0].tipo, "SIN_ENTRADA");
});

function dbTurno({ plan, turno }) {
  return {
    async query(sql) {
      if (/FROM prod_asignaciones/.test(sql)) return [[{ n: plan }]];
      if (/FROM prod_turnos/.test(sql)) return [turno ? [turno] : []];
      return [[]];
    },
  };
}

test("turnoDiaSinLanzar: hay plan y el turno no está lanzado -> true", async () => {
  assert.equal(await turnoDiaSinLanzar(dbTurno({ plan: 3, turno: null }), "2026-12-18"), true);
  assert.equal(await turnoDiaSinLanzar(dbTurno({ plan: 3, turno: { lanzado: 0, sin_produccion: 0 } }), "2026-12-18"), true);
});

test("turnoDiaSinLanzar: ya lanzado, sin producción, o sin plan -> false", async () => {
  assert.equal(await turnoDiaSinLanzar(dbTurno({ plan: 3, turno: { lanzado: 1, sin_produccion: 0 } }), "2026-12-18"), false);
  assert.equal(await turnoDiaSinLanzar(dbTurno({ plan: 3, turno: { lanzado: 0, sin_produccion: 1 } }), "2026-12-18"), false);
  assert.equal(await turnoDiaSinLanzar(dbTurno({ plan: 0, turno: null }), "2026-12-18"), false);
});

function dbConfig() {
  const store = new Map();
  return {
    store,
    async query(sql, p) {
      if (/SELECT clave, valor FROM app_config/.test(sql)) return [[...store.entries()].map(([clave, valor]) => ({ clave, valor }))];
      if (/INSERT INTO app_config/.test(sql)) { store.set(p[0], p[1]); return [{}]; }
      return [[]];
    },
  };
}

test("correrUnaVezPorDia: no corre antes de la hora, corre una sola vez a la hora", async () => {
  const db = dbConfig();
  let corridas = 0;
  const tarea = async () => { corridas += 1; };
  // 07:00 Argentina (10:00 UTC): antes de las 16:00, no corre.
  assert.equal(await correrUnaVezPorDia(db, { clave: "k", minObjetivo: 16 * 60, ahora: new Date("2026-12-18T10:00:00Z"), tarea }), false);
  // 16:30 Argentina (19:30 UTC): corre.
  assert.equal(await correrUnaVezPorDia(db, { clave: "k", minObjetivo: 16 * 60, ahora: new Date("2026-12-18T19:30:00Z"), tarea }), true);
  // El mismo día no vuelve a correr.
  assert.equal(await correrUnaVezPorDia(db, { clave: "k", minObjetivo: 16 * 60, ahora: new Date("2026-12-18T20:00:00Z"), tarea }), false);
  assert.equal(corridas, 1);
});
