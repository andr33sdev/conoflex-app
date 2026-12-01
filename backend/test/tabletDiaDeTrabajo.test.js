"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { elegirDiaDeTrabajo } = require("../produccionRutas");

test("día de trabajo de la tablet: no avanza si quedó producción sin cargar", () => {
  const base = "2026-12-01";

  // Sin pendientes: se queda en el día base (hoy), sin retener.
  assert.deepEqual(elegirDiaDeTrabajo([], base), { fecha: base, turno: null, pendientes: 0, retenida: false });

  // Pendiente de un día anterior: la tablet se queda ahí (retenida) con su turno y total.
  const atras = [
    { fecha: "2026-11-30", turno: "NOCHE", pendientes: 2 },
    { fecha: "2026-12-01", turno: "DIA", pendientes: 5 },
  ];
  assert.deepEqual(elegirDiaDeTrabajo(atras, base), { fecha: "2026-11-30", turno: "NOCHE", pendientes: 2, retenida: true });

  // Varios turnos del mismo día más viejo: suma los pendientes de ese día, toma el primer turno.
  const dosTurnos = [
    { fecha: "2026-11-30", turno: "DIA", pendientes: 1 },
    { fecha: "2026-11-30", turno: "NOCHE", pendientes: 3 },
  ];
  assert.deepEqual(elegirDiaDeTrabajo(dosTurnos, base), { fecha: "2026-11-30", turno: "DIA", pendientes: 4, retenida: true });

  // Pendiente solo del día de hoy: no está retenida.
  const hoy = [{ fecha: base, turno: "NOCHE", pendientes: 2 }];
  assert.deepEqual(elegirDiaDeTrabajo(hoy, base), { fecha: base, turno: "NOCHE", pendientes: 2, retenida: false });
});
