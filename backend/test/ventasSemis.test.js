"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { agruparVentasSemis, canalDe, agruparClientes, esCuitGenerico } = require("../ventasSemis");

const semis = [
  { id: 1, codigo: "SE_BASE", nombre: "Base cono" },
  { id: 2, codigo: "SE_CUERPO", nombre: "Cuerpo cono" },
];
// PT "CONO50" usa 1 base + 1 cuerpo; PT "CONO75" usa 2 bases.
const recetas = new Map([
  ["CONO50", [{ semiId: 1, recetaQty: 1, ptNombre: "Cono 50" }, { semiId: 2, recetaQty: 1, ptNombre: "Cono 50" }]],
  ["CONO75", [{ semiId: 1, recetaQty: 2, ptNombre: "Cono 75" }]],
]);
const pvML = [6];

test("canalDe separa MercadoLibre, Conoplas y Serenplas", () => {
  assert.equal(canalDe({ empresa: "CONOPLAS", punto_venta: "0001" }, pvML), "conoplas");
  assert.equal(canalDe({ empresa: "SERENPLAS", punto_venta: "0002" }, pvML), "serenplas");
  assert.equal(canalDe({ empresa: "CONOPLAS", punto_venta: "0006" }, pvML), "ml"); // ML gana aunque sea Conoplas
});

test("multiplica por la receta y separa por canal", () => {
  const items = [
    { codigo: "CONO50", cantidad: 10, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-03-10" }, // 10 base, 10 cuerpo
    { codigo: "CONO75", cantidad: 5, signo: 1, empresa: "SERENPLAS", punto_venta: "0002", fecha: "2026-03-12" }, // 10 base
    { codigo: "CONO50", cantidad: 4, signo: 1, empresa: "CONOPLAS", punto_venta: "0006", fecha: "2026-04-01" }, // ML: 4 base, 4 cuerpo
  ];
  const { semis: out, totales } = agruparVentasSemis({ semis, recetas, items, pvML });
  const base = out.find((s) => s.id === 1);
  const cuerpo = out.find((s) => s.id === 2);
  // base: 10 (conoplas) + 10 (serenplas) + 4 (ml) = 24 vendidas
  assert.equal(base.vendidas, 24);
  assert.equal(base.conoplas, 10);
  assert.equal(base.serenplas, 10);
  assert.equal(base.ml, 4);
  // cuerpo: 10 (conoplas) + 4 (ml) = 14
  assert.equal(cuerpo.vendidas, 14);
  assert.equal(cuerpo.serenplas, 0);
  // totales combinados
  assert.equal(totales.vendidas, 38);
  assert.equal(totales.ml, 8);
});

test("las notas de crédito (signo -1) van a devueltas, no restan lo vendido", () => {
  const items = [
    { codigo: "CONO75", cantidad: 10, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-05-01" }, // +20 base vendidas
    { codigo: "CONO75", cantidad: 3, signo: -1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-05-05" }, // 6 base devueltas
  ];
  const base = agruparVentasSemis({ semis, recetas, items, pvML }).semis.find((s) => s.id === 1);
  assert.equal(base.vendidas, 20);
  assert.equal(base.devueltas, 6);
});

test("una devolución sola no da vendido negativo", () => {
  const items = [{ codigo: "CONO75", cantidad: 3, signo: -1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-11-05" }];
  const base = agruparVentasSemis({ semis, recetas, items, pvML }).semis.find((s) => s.id === 1);
  assert.equal(base.vendidas, 0);
  assert.equal(base.devueltas, 6);
  assert.equal(base.porMes.length, 0); // no hay ventas para graficar
});

test("arma serie mensual y top de productos", () => {
  const items = [
    { codigo: "CONO50", cantidad: 10, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-03-10" },
    { codigo: "CONO75", cantidad: 10, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-04-10" },
  ];
  const base = agruparVentasSemis({ semis, recetas, items, pvML }).semis.find((s) => s.id === 1);
  assert.deepEqual(base.porMes, [{ mes: "2026-03", unidades: 10 }, { mes: "2026-04", unidades: 20 }]);
  // CONO75 aporta 20 a la base, CONO50 aporta 10 → CONO75 primero
  assert.equal(base.topProductos[0].codigo, "CONO75");
  assert.equal(base.topProductos[0].unidadesSemi, 20);
});

test("agrupa por mes usando el campo ym (como lo manda el backend)", () => {
  const items = [
    { codigo: "CONO75", cantidad: 5, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", ym: "2026-01" },
    { codigo: "CONO75", cantidad: 3, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", ym: "2026-01" },
    { codigo: "CONO75", cantidad: 1, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", ym: "2026-02" },
  ];
  const base = agruparVentasSemis({ semis, recetas, items, pvML }).semis.find((s) => s.id === 1);
  assert.deepEqual(base.porMes, [{ mes: "2026-01", unidades: 16 }, { mes: "2026-02", unidades: 2 }]);
});

test("agrupa los CUIT comodín de consumidor final en una sola fila", () => {
  const receta = new Map([["CONO50", 1]]);
  const items = [
    { codigo: "CONO50", cantidad: 4, signo: 1, cliente_cuit: "20222222223", cliente_nombre: "Carlos Silva" },
    { codigo: "CONO50", cantidad: 10, signo: 1, cliente_cuit: "20-22222222-3", cliente_nombre: "Sofia Carreras" },
    { codigo: "CONO50", cantidad: 2, signo: -1, cliente_cuit: "20222222223", cliente_nombre: "Juan Pérez" },
    { codigo: "CONO50", cantidad: 5, signo: 1, cliente_cuit: "30711577390", cliente_nombre: "SOSTEN S.A." },
  ];
  const clientes = agruparClientes(items, receta);
  const cf = clientes.find((c) => c.consumidorFinal);
  assert.ok(cf, "debe existir la fila de consumidor final");
  assert.equal(cf.nombre, "Consumidor final / MercadoLibre");
  assert.equal(cf.vendidas, 14); // 4 + 10, la devolución va aparte
  assert.equal(cf.devueltas, 2);
  assert.equal(cf.compradores, 3); // Carlos, Sofia, Juan
  assert.equal(cf.cuit, ""); // no muestra el CUIT comodín
  // el cliente real sigue separado
  const real = clientes.find((c) => c.cuit === "30711577390");
  assert.equal(real.nombre, "SOSTEN S.A.");
  assert.equal(real.vendidas, 5);
});

test("esCuitGenerico reconoce el comodín con o sin guiones", () => {
  assert.equal(esCuitGenerico("20222222223"), true);
  assert.equal(esCuitGenerico("20-22222222-3"), true);
  assert.equal(esCuitGenerico("30711577390"), false);
  assert.equal(esCuitGenerico(""), false);
});

test("ignora códigos que no son de ningún producto con receta", () => {
  const items = [{ codigo: "OTRO_PRODUCTO", cantidad: 99, signo: 1, empresa: "CONOPLAS", punto_venta: "0001", fecha: "2026-03-10" }];
  const { totales } = agruparVentasSemis({ semis, recetas, items, pvML });
  assert.equal(totales.vendidas, 0);
  assert.equal(totales.devueltas, 0);
});
