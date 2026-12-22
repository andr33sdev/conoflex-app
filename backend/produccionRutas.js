"use strict";
// Tablas y rutas del plan de producción (ver produccionPlan.js para la lógica y el flujo).

const P = require("./produccionPlan");
const { demandaSemielaborados } = require("./demanda");
const F = require("./ingenieriaFormula");
const { moverStock } = require("./stockMovimientos");
const { asegurarSemiStockCarga, sumarPorCarga, devolverPorCarga } = require("./semiStockCarga");
const { registrarAlertaDeCarga, fotoIngenieria, formulaDeFoto } = require("./ingenieriasRutas");
const { partePdf } = require("./produccion/partePdf");

const FECHA = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d')`;
const esISO = (v) => !!P.parseISO(v);
const esRoto = (categoria) => /ROTO/i.test(String(categoria || ""));
// Lo que dice la receta (en qué se hace el semielaborado) manda; si no lo dice, se mira la categoría de la máquina.
const llevaCiclos = (proceso, categoria) => (proceso ? proceso === "ROTOMOLDEO" : esRoto(categoria));
const parseJSON = (t) => {
  if (t == null) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function asegurarTablasProduccion(db) {
  await asegurarSemiStockCarga(db);
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_maquinas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(100) NOT NULL UNIQUE,
      categoria VARCHAR(100) DEFAULT NULL,
      activa TINYINT DEFAULT 1,
      orden INT DEFAULT 0
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_plan_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      semana_inicio DATE NOT NULL,
      lote VARCHAR(40) NOT NULL UNIQUE,
      semielaborado_id INT NOT NULL,
      semielaborado_codigo VARCHAR(255),
      semielaborado_nombre VARCHAR(255),
      cantidad_semana INT NOT NULL,
      origen VARCHAR(20) DEFAULT 'MANUAL',
      notas VARCHAR(500),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      KEY idx_semana (semana_inicio)
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_turnos (
      fecha DATE NOT NULL,
      turno VARCHAR(5) NOT NULL,
      sin_produccion TINYINT DEFAULT 0,
      motivo VARCHAR(255),
      lanzado TINYINT DEFAULT 0,
      lanzado_at DATETIME NULL,
      comentario TEXT NULL,
      comentario_por VARCHAR(255) NULL,
      comentario_at DATETIME NULL,
      PRIMARY KEY (fecha, turno)
    )`);
  // Instalaciones que ya crearon la tabla sin el comentario del turno.
  const [colC] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_turnos' AND column_name = 'comentario'");
  if (!Number(colC[0].n)) {
    await db.query("ALTER TABLE prod_turnos ADD COLUMN comentario TEXT NULL, ADD COLUMN comentario_por VARCHAR(255) NULL, ADD COLUMN comentario_at DATETIME NULL");
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_asignaciones (
      id INT AUTO_INCREMENT PRIMARY KEY,
      item_id INT NOT NULL,
      fecha DATE NOT NULL,
      turno VARCHAR(5) NOT NULL,
      maquina_id INT NULL,
      cantidad INT NOT NULL,
      operario VARCHAR(255),
      ingenieria_id INT NULL,
      receta_confirmada TINYINT DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      KEY idx_turno (fecha, turno),
      KEY idx_item (item_id)
    )`);
  // Hora de arranque dentro del turno (minutos desde el inicio del turno), para mover la barra en el Gantt.
  const [colI] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_asignaciones' AND column_name = 'inicio_min'");
  if (!Number(colI[0].n)) {
    await db.query("ALTER TABLE prod_asignaciones ADD COLUMN inicio_min INT NULL");
  }
  // Carril (fila vertical) dentro de la máquina en el Gantt, para ordenar y apilar a gusto.
  const [colCar] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_asignaciones' AND column_name = 'carril'");
  if (!Number(colCar[0].n)) {
    await db.query("ALTER TABLE prod_asignaciones ADD COLUMN carril INT NULL");
  }
  // Tiempo real que ocupó esta producción en la máquina (minutos), independiente de la receta: sirve para
  // mostrar en el Gantt que la máquina estuvo ocupada aunque el operario haya ido más lento.
  const [colDR] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_asignaciones' AND column_name = 'dur_real_min'");
  if (!Number(colDR[0].n)) {
    await db.query("ALTER TABLE prod_asignaciones ADD COLUMN dur_real_min INT NULL");
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_cargas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      asignacion_id INT NULL,
      item_id INT NULL,
      lote VARCHAR(40),
      fecha DATE NOT NULL,
      turno VARCHAR(5),
      operario VARCHAR(255) NOT NULL,
      maquina VARCHAR(100),
      maquina_categoria VARCHAR(100),
      modelo_codigo VARCHAR(255),
      modelo_nombre VARCHAR(255),
      ciclos INT DEFAULT 0,
      total_producido INT NOT NULL,
      fallas INT DEFAULT 0,
      kg_por_producto DOUBLE DEFAULT 0,
      color VARCHAR(100),
      codigo_material VARCHAR(255),
      observaciones TEXT,
      estado VARCHAR(20) DEFAULT 'PENDIENTE',
      motivo_rechazo VARCHAR(500),
      ingenieria_id INT NULL,
      aprobado_por VARCHAR(255),
      aprobado_at DATETIME NULL,
      registro_id INT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      KEY idx_fecha (fecha),
      KEY idx_estado (estado),
      KEY idx_asig (asignacion_id)
    )`);
  // Eventos de máquina en el Gantt: paradas, reparaciones, mantenimiento. No son producción, pero ocupan
  // tiempo real de la máquina (para que no quede un hueco sin explicar).
  await db.query(`
    CREATE TABLE IF NOT EXISTS prod_eventos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      maquina_id INT NULL,
      fecha DATE NOT NULL,
      turno VARCHAR(5) NOT NULL,
      inicio_min INT NOT NULL DEFAULT 0,
      dur_min INT NOT NULL DEFAULT 120,
      carril INT NULL,
      titulo VARCHAR(120) NOT NULL,
      tipo VARCHAR(20) NOT NULL DEFAULT 'parada',
      creado_por VARCHAR(255),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      KEY idx_fecha (fecha)
    )`);
  // Tipo de evento (para instalaciones que ya crearon la tabla sin la columna).
  const [colTipo] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_eventos' AND column_name = 'tipo'");
  if (!Number(colTipo[0].n)) {
    await db.query("ALTER TABLE prod_eventos ADD COLUMN tipo VARCHAR(20) NOT NULL DEFAULT 'parada'");
  }

  const [colF] = await db.query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'prod_cargas' AND column_name = 'formula_usada'");
  if (!Number(colF[0].n)) await db.query("ALTER TABLE prod_cargas ADD COLUMN formula_usada LONGTEXT NULL");

  // Primera vez: las máquinas que ya aparecían en órdenes de trabajo anteriores.
  const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM prod_maquinas");
  if (Number(n) === 0) {
    try {
      const [viejas] = await db.query("SELECT DISTINCT TRIM(maquina) AS m FROM ordenes_trabajo WHERE maquina IS NOT NULL AND TRIM(maquina) <> '' ORDER BY m");
      for (const [i, v] of viejas.entries()) {
        await db.query("INSERT IGNORE INTO prod_maquinas (nombre, orden) VALUES (?, ?)", [v.m.slice(0, 100), i]);
      }
    } catch (e) {
      console.error("[produccion] no se pudieron importar las máquinas anteriores:", e.message);
    }
  }
}

/**
 * Partes cargadas de una producción (la misma puede cargarla más de un operario: uno se retira y otro la continúa).
 * propias: cargas de la asignación, más nueva primero. Devuelve las partes vigentes (sin rechazadas), de la más vieja a la más nueva,
 * y el estado y totales de conjunto.
 */
// Elige el día que la tablet debe mostrar a partir de las filas (día+turno con pendientes, ordenadas
// de más vieja a más nueva). Si no hay pendientes, el día base (hoy). retenida = quedó en un día anterior.
function elegirDiaDeTrabajo(filas, base) {
  if (!filas || !filas.length) return { fecha: base, turno: null, pendientes: 0, retenida: false };
  const f = filas[0];
  const pendientes = filas.filter((x) => x.fecha === f.fecha).reduce((t, x) => t + Number(x.pendientes), 0);
  return { fecha: f.fecha, turno: f.turno, pendientes, retenida: f.fecha < base };
}

function partesDe(propias) {
  const vigentes = propias.filter((c) => c.estado !== "RECHAZADA").reverse();
  const partes = vigentes.map((c) => ({ id: c.id, operario: c.operario, estado: c.estado, total_producido: Number(c.total_producido), fallas: Number(c.fallas), buenas: Number(c.total_producido) - Number(c.fallas) }));
  return {
    cargas: partes,
    carga_estado: !partes.length ? null : partes.some((c) => c.estado === "PENDIENTE") ? "PENDIENTE" : "APROBADA",
    buenas_total: partes.reduce((t, c) => t + c.buenas, 0),
    fallas_total: partes.reduce((t, c) => t + c.fallas, 0),
  };
}

function registrarRutasProduccion(app, db, requirePermiso) {
  // Acepta a quien tenga CUALQUIERA de los módulos (ADMIN siempre pasa).
  const requireAlguno = (...ids) => async (req, res, next) => {
    let denegado = null;
    for (const id of ids) {
      let pasa = false;
      await requirePermiso(id)(req, { status: () => ({ json: (b) => { denegado = b; } }) }, () => { pasa = true; });
      if (pasa) return next();
    }
    return res.status(403).json(denegado || { error: "Tu rol no tiene acceso a este módulo." });
  };
  const PLAN = requirePermiso("planificacion");
  const TABLET = requireAlguno("carga-produccion", "planificacion");

  const seguro = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      console.error(`[produccion] ${req.method} ${req.path}:`, e);
      if (!res.headersSent) res.status(500).json({ error: "No se pudo completar la operación." });
    }
  };
  const quien = async (req) => {
    const [r] = await db.query("SELECT nombre FROM usuarios WHERE id = ?", [req.user?.id]);
    return r[0]?.nombre || "Usuario";
  };
  const entero = (v) => (v === "" || v == null ? NaN : Number(v));

  /** Fórmula que informa el operario: se valida y se completan código y nombre desde la base. Devuelve { error } o { json }. */
  async function prepararFormulaUsada(body, kgPorProducto) {
    const f = body.formula_usada;
    if (f == null) return { json: null };
    const v = F.validarLineas(f.lineas);
    if (v.error) return { error: v.error };
    const [mps] = await db.query("SELECT id, codigo, nombre FROM materias_primas WHERE id IN (?)", [v.lineas.map((l) => l.mp_id)]);
    if (mps.length !== v.lineas.length) return { error: "Algún material de la fórmula ya no existe." };
    const lineas = v.lineas.map((l) => {
      const m = mps.find((x) => x.id === l.mp_id);
      return { mp_id: l.mp_id, codigo: m.codigo, nombre: m.nombre, kg_tachada: l.kg_tachada };
    });
    return { json: JSON.stringify({ peso: kgPorProducto, lineas }) };
  }

  // ---------------------------------------------------------------- máquinas y catálogo
  app.get("/api/prod/maquinas", TABLET, seguro(async (req, res) => {
    const [rows] = await db.query("SELECT id, nombre, categoria, activa, orden FROM prod_maquinas ORDER BY activa DESC, orden, nombre");
    res.json(rows);
  }));

  app.post("/api/prod/maquinas", PLAN, seguro(async (req, res) => {
    const nombre = String(req.body.nombre || "").trim().slice(0, 100);
    if (!nombre) return res.status(400).json({ error: "Poné un nombre para la máquina." });
    const categoria = String(req.body.categoria || "").trim().slice(0, 100) || null;
    const [dup] = await db.query("SELECT id FROM prod_maquinas WHERE nombre = ?", [nombre]);
    if (dup.length) return res.status(409).json({ error: `Ya existe una máquina llamada "${nombre}".` });
    const [r] = await db.query("INSERT INTO prod_maquinas (nombre, categoria, orden) VALUES (?, ?, (SELECT COALESCE(MAX(m.orden), 0) + 1 FROM prod_maquinas m))", [nombre, categoria]);
    res.json({ id: r.insertId });
  }));

  // Guarda el orden en que quedaron las máquinas (se arrastran en la grilla del día).
  app.put("/api/prod/maquinas/orden", PLAN, seguro(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
    if (!ids.length) return res.status(400).json({ error: "Faltan las máquinas a ordenar." });
    for (let i = 0; i < ids.length; i++) await db.query("UPDATE prod_maquinas SET orden = ? WHERE id = ?", [i, ids[i]]);
    res.json({ ok: true });
  }));

  app.put("/api/prod/maquinas/:id", PLAN, seguro(async (req, res) => {
    const sets = [];
    const vals = [];
    if (req.body.nombre !== undefined) {
      const nombre = String(req.body.nombre || "").trim().slice(0, 100);
      if (!nombre) return res.status(400).json({ error: "El nombre no puede quedar vacío." });
      const [dup] = await db.query("SELECT id FROM prod_maquinas WHERE nombre = ? AND id <> ?", [nombre, req.params.id]);
      if (dup.length) return res.status(409).json({ error: `Ya existe una máquina llamada "${nombre}".` });
      sets.push("nombre = ?"); vals.push(nombre);
    }
    if (req.body.categoria !== undefined) { sets.push("categoria = ?"); vals.push(String(req.body.categoria || "").trim().slice(0, 100) || null); }
    if (req.body.activa !== undefined) { sets.push("activa = ?"); vals.push(req.body.activa ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ error: "Nada para actualizar." });
    const [r] = await db.query(`UPDATE prod_maquinas SET ${sets.join(", ")} WHERE id = ?`, [...vals, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ error: "Máquina no encontrada." });
    res.json({ ok: true });
  }));

  app.get("/api/prod/operarios", TABLET, seguro(async (req, res) => {
    const [rows] = await db.query(
      `SELECT nombre FROM (
         SELECT TRIM(nombre) AS nombre FROM fichadas WHERE nombre IS NOT NULL AND TRIM(nombre) <> ''
         UNION SELECT TRIM(nombre_operario) FROM fichero_operarios_categorias
       ) t WHERE nombre <> '' ORDER BY nombre`,
    );
    res.json(rows.map((r) => r.nombre));
  }));

  app.get("/api/prod/catalogo", PLAN, seguro(async (req, res) => {
    const [rows] = await db.query(
      `SELECT s.id, s.codigo, s.nombre, s.origen,
              COALESCE(s.stock_33,0)+COALESCE(s.stock_26,0)+COALESCE(s.stock_ayolas,0)+COALESCE(s.stock_37,0) AS stock_total,
              EXISTS(SELECT 1 FROM ingenierias i WHERE i.semielaborado_id = s.id AND i.es_activa = 1) AS tiene_receta
         FROM semielaborados s ORDER BY s.nombre`,
    );
    res.json(rows.map((r) => ({ ...r, origen: String(r.origen || "FABRICA").toUpperCase(), stock_total: Math.max(0, Number(r.stock_total) || 0), tiene_receta: !!r.tiene_receta })));
  }));

  // ---------------------------------------------------------------- plan semanal
  async function cargarSemana(lunes) {
    const fin = P.sumarDias(lunes, 6);
    const [items] = await db.query(
      `SELECT i.id, i.lote, ${FECHA("i.semana_inicio")} AS semana_inicio, i.semielaborado_id, i.semielaborado_codigo AS codigo,
              i.semielaborado_nombre AS nombre, i.cantidad_semana, i.origen, i.notas,
              (SELECT COALESCE(SUM(a.cantidad),0) FROM prod_asignaciones a WHERE a.item_id = i.id) AS asignado,
              (SELECT COALESCE(SUM(c.total_producido - c.fallas),0) FROM prod_cargas c WHERE c.item_id = i.id AND c.estado = 'APROBADA') AS producido,
              (SELECT COALESCE(SUM(c.total_producido - c.fallas),0) FROM prod_cargas c WHERE c.item_id = i.id AND c.estado = 'PENDIENTE') AS por_aprobar
         FROM prod_plan_items i WHERE i.semana_inicio = ? ORDER BY i.lote`,
      [lunes],
    );
    const [turnos] = await db.query(
      `SELECT ${FECHA("fecha")} AS fecha, turno, sin_produccion, motivo, lanzado, comentario, comentario_por FROM prod_turnos WHERE fecha BETWEEN ? AND ?`,
      [lunes, fin],
    );
    const [asig] = await db.query(
      `SELECT a.id, a.item_id, ${FECHA("a.fecha")} AS fecha, a.turno, a.maquina_id, m.nombre AS maquina, a.cantidad, a.operario, a.inicio_min, a.carril, a.dur_real_min,
              a.ingenieria_id, ing.nombre_version AS receta_version, a.receta_confirmada,
              COALESCE(ing.tiempo_pieza_seg, inga.tiempo_pieza_seg) AS tiempo_pieza_seg,
              i.semielaborado_id, i.lote, i.semielaborado_codigo, i.semielaborado_nombre, i.notas AS motivo, i.origen
         FROM prod_asignaciones a
         JOIN prod_plan_items i ON i.id = a.item_id
         LEFT JOIN prod_maquinas m ON m.id = a.maquina_id
         LEFT JOIN ingenierias ing ON ing.id = a.ingenieria_id
         LEFT JOIN ingenierias inga ON inga.semielaborado_id = i.semielaborado_id AND inga.es_activa = 1
        WHERE a.fecha BETWEEN ? AND ? ORDER BY a.fecha, a.turno, a.id`,
      [lunes, fin],
    );
    const [[{ pend }]] = await db.query("SELECT COUNT(*) AS pend FROM prod_cargas WHERE estado = 'PENDIENTE'");
    // Lo realmente producido por cada asignación (la carga vigente: pendiente o aprobada).
    const ids = asig.map((a) => a.id);
    const realPorAsig = new Map();
    if (ids.length) {
      const [cs] = await db.query(
        "SELECT id, asignacion_id, estado, operario, total_producido, fallas FROM prod_cargas WHERE asignacion_id IN (?) AND estado <> 'RECHAZADA' ORDER BY id",
        [ids],
      );
      // Una producción puede tener varias partes (otro operario la continúa): se suman.
      for (const c of cs) {
        const buenas = Number(c.total_producido) - Number(c.fallas);
        const r = realPorAsig.get(c.asignacion_id);
        // cargas_pendientes: ids de las partes PENDIENTES, para poder aprobarlas desde el tablero.
        if (!r) realPorAsig.set(c.asignacion_id, { estado: c.estado, operario: c.operario, total: Number(c.total_producido), fallas: Number(c.fallas), buenas, partes: 1, cargas_pendientes: c.estado === "PENDIENTE" ? [c.id] : [] });
        else {
          r.total += Number(c.total_producido);
          r.fallas += Number(c.fallas);
          r.buenas += buenas;
          r.partes += 1;
          if (c.estado === "PENDIENTE") { r.estado = "PENDIENTE"; r.cargas_pendientes.push(c.id); }
          if (c.operario && !r.operario.split(", ").includes(c.operario)) r.operario += `, ${c.operario}`;
        }
      }
    }
    const [evs] = await db.query(
      `SELECT id, maquina_id, ${FECHA("fecha")} AS fecha, turno, inicio_min, dur_min, carril, titulo, tipo FROM prod_eventos WHERE fecha BETWEEN ? AND ? ORDER BY id`,
      [lunes, P.sumarDias(lunes, 6)],
    );
    return {
      semana: lunes,
      dias: Array.from({ length: 7 }, (_, i) => P.sumarDias(lunes, i)),
      items: items.map((i) => ({ ...i, asignado: Number(i.asignado), producido: Number(i.producido), por_aprobar: Number(i.por_aprobar) })),
      turnos: turnos.map((t) => ({ ...t, sin_produccion: !!t.sin_produccion, lanzado: !!t.lanzado })),
      asignaciones: asig.map((a) => ({ ...a, receta_confirmada: !!a.receta_confirmada, real: realPorAsig.get(a.id) || null })),
      eventos: evs,
      cargas_pendientes: Number(pend),
    };
  }

  app.get("/api/prod/plan", PLAN, seguro(async (req, res) => {
    const base = esISO(req.query.semana) ? req.query.semana : hoyISO();
    res.json(await cargarSemana(P.lunesDe(base)));
  }));

  app.get("/api/prod/sugerencias", PLAN, seguro(async (req, res) => {
    const base = esISO(req.query.semana) ? req.query.semana : hoyISO();
    const lunes = P.lunesDe(base);
    const cobertura = Math.min(120, Math.max(7, Math.round(Number(req.query.cobertura) || 30)));
    const meses = Math.min(12, Math.max(1, Math.round(Number(req.query.meses) || 3)));
    const dem = await demandaSemielaborados(db, { meses });
    if (dem.error) return res.status(400).json({ error: dem.error });

    const [plan] = await db.query("SELECT semielaborado_id, SUM(cantidad_semana) AS c FROM prod_plan_items WHERE semana_inicio = ? GROUP BY semielaborado_id", [lunes]);
    const planificado = Object.fromEntries(plan.map((p) => [p.semielaborado_id, Number(p.c)]));

    const [det] = await db.query(
      `SELECT ing.semielaborado_id, ing.id AS ingenieria_id, ing.nombre_version, d.materia_prima_id, d.cantidad, d.unidad_medida,
              mp.codigo, mp.nombre, mp.stock_actual
         FROM ingenierias ing
         JOIN ingenieria_detalles d ON d.ingenieria_id = ing.id AND d.materia_prima_id IS NOT NULL
         JOIN materias_primas mp ON mp.id = d.materia_prima_id
        WHERE ing.es_activa = 1 AND ing.semielaborado_id IS NOT NULL`,
    );
    const recetas = {};
    for (const r of det) {
      const k = r.semielaborado_id;
      if (!recetas[k]) recetas[k] = { ingenieria_id: r.ingenieria_id, version: r.nombre_version, ingredientes: [] };
      recetas[k].ingredientes.push({ mp_id: r.materia_prima_id, codigo: r.codigo, nombre: r.nombre, cantidad: r.cantidad, stock: r.stock_actual });
    }
    // La demanda identifica al semielaborado por código; acá hace falta su id.
    // Solo se sugiere fabricar lo que se hace acá y al que se le sigue la demanda (no lo comprado ni lo de Paraguay).
    const [ids] = await db.query("SELECT id, codigo FROM semielaborados WHERE COALESCE(origen,'FABRICA') = 'FABRICA' AND COALESCE(seguir_demanda,1) = 1");
    const idPorCodigo = new Map(ids.map((x) => [String(x.codigo), x.id]));
    const demanda = dem.semielaborados.filter((f) => idPorCodigo.has(String(f.codigo))).map((f) => ({ ...f, id: idPorCodigo.get(String(f.codigo)) }));
    const sugerencias = P.sugerirProduccion({ demanda, planificado, recetas, coberturaDias: cobertura });
    res.json({ semana: lunes, cobertura_dias: cobertura, meses, periodo: dem.periodo, sugerencias });
  }));

  app.post("/api/prod/plan/items", PLAN, seguro(async (req, res) => {
    const lunes = P.lunesDe(req.body.semana);
    if (!lunes) return res.status(400).json({ error: "Semana inválida." });
    const cantidad = entero(req.body.cantidad);
    if (!Number.isInteger(cantidad) || cantidad <= 0) return res.status(400).json({ error: "La cantidad debe ser un entero mayor a cero." });
    const [se] = await db.query("SELECT id, codigo, nombre FROM semielaborados WHERE id = ?", [req.body.semielaborado_id]);
    if (!se.length) return res.status(404).json({ error: "No encontré ese semielaborado." });
    const origen = req.body.origen === "SUGERIDO" ? "SUGERIDO" : "MANUAL";
    const notas = String(req.body.notas || "").trim().slice(0, 500) || null;

    for (let intento = 0; intento < 5; intento++) {
      const [lotes] = await db.query("SELECT lote FROM prod_plan_items WHERE semana_inicio = ?", [lunes]);
      const lote = P.generarLote(lunes, P.siguienteSecuencia(lotes.map((l) => l.lote)));
      try {
        const [r] = await db.query(
          "INSERT INTO prod_plan_items (semana_inicio, lote, semielaborado_id, semielaborado_codigo, semielaborado_nombre, cantidad_semana, origen, notas) VALUES (?,?,?,?,?,?,?,?)",
          [lunes, lote, se[0].id, se[0].codigo, se[0].nombre, cantidad, origen, notas],
        );
        return res.json({ id: r.insertId, lote });
      } catch (e) {
        if (e.code !== "ER_DUP_ENTRY") throw e; // dos personas agregando a la vez: reintenta con el número siguiente
      }
    }
    res.status(409).json({ error: "No se pudo asignar un número de lote. Probá de nuevo." });
  }));

  app.put("/api/prod/plan/items/:id", PLAN, seguro(async (req, res) => {
    const sets = [];
    const vals = [];
    if (req.body.cantidad !== undefined) {
      const c = entero(req.body.cantidad);
      if (!Number.isInteger(c) || c <= 0) return res.status(400).json({ error: "La cantidad debe ser un entero mayor a cero." });
      sets.push("cantidad_semana = ?"); vals.push(c);
    }
    if (req.body.notas !== undefined) { sets.push("notas = ?"); vals.push(String(req.body.notas || "").trim().slice(0, 500) || null); }
    if (!sets.length) return res.status(400).json({ error: "Nada para actualizar." });
    const [r] = await db.query(`UPDATE prod_plan_items SET ${sets.join(", ")} WHERE id = ?`, [...vals, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ error: "Renglón no encontrado." });
    res.json({ ok: true });
  }));

  // Quita un lote de la lista de la semana junto con sus turnos. Si ya tiene producción cargada, pide confirmación.
  app.delete("/api/prod/plan/items/:id", PLAN, seguro(async (req, res) => {
    const [[it]] = await db.query("SELECT id FROM prod_plan_items WHERE id = ?", [req.params.id]);
    if (!it) return res.status(404).json({ error: "Renglón no encontrado." });
    const [as] = await db.query("SELECT id FROM prod_asignaciones WHERE item_id = ?", [it.id]);
    const r = await borrarAsignaciones(as.map((a) => a.id), { conCargas: req.query.con_cargas === "1", usuario: await quien(req) });
    if (r.confirmar) return res.status(409).json(r.confirmar);
    await db.query("DELETE FROM prod_plan_items WHERE id = ?", [it.id]);
    res.json({ ok: true, turnos_quitados: as.length, ...r });
  }));

  // ---------------------------------------------------------------- turnos y asignaciones
  const turnoOk = (t) => P.TURNOS.includes(t);

  async function turnoLanzado(fecha, turno) {
    const [r] = await db.query("SELECT lanzado FROM prod_turnos WHERE fecha = ? AND turno = ?", [fecha, turno]);
    return !!r[0]?.lanzado;
  }
  const bloqueado = (res) => res.status(409).json({ error: "Este turno ya fue lanzado a la tablet. Retiralo de la tablet para modificarlo." });

  app.put("/api/prod/turnos", PLAN, seguro(async (req, res) => {
    const { fecha, turno } = req.body;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    if (await turnoLanzado(fecha, turno)) return bloqueado(res);
    const sin = req.body.sin_produccion ? 1 : 0;
    if (sin) {
      const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM prod_asignaciones WHERE fecha = ? AND turno = ?", [fecha, turno]);
      if (Number(n) > 0) return res.status(409).json({ error: "Este turno tiene producción asignada. Sacala antes de marcarlo como \"sin producción\"." });
    }
    const motivo = String(req.body.motivo || "").trim().slice(0, 255) || null;
    await db.query(
      "INSERT INTO prod_turnos (fecha, turno, sin_produccion, motivo) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE sin_produccion = VALUES(sin_produccion), motivo = VALUES(motivo)",
      [fecha, turno, sin, sin ? motivo : null],
    );
    res.json({ ok: true });
  }));

  app.post("/api/prod/asignaciones", PLAN, seguro(async (req, res) => {
    const { item_id, fecha, turno } = req.body;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    const cantidad = entero(req.body.cantidad);
    if (!Number.isInteger(cantidad) || cantidad <= 0) return res.status(400).json({ error: "La cantidad debe ser un entero mayor a cero." });
    const [it] = await db.query("SELECT id, semielaborado_id, " + FECHA("semana_inicio") + " AS semana_inicio FROM prod_plan_items WHERE id = ?", [item_id]);
    if (!it.length) return res.status(404).json({ error: "Ese renglón de la lista semanal no existe." });
    if (P.lunesDe(fecha) !== it[0].semana_inicio) return res.status(400).json({ error: "El día elegido no pertenece a la semana de ese lote." });
    // Aunque el turno ya esté en la tablet se puede sumar producción: aparece en planta cuando tenga máquina, operario y receta.
    const [filaTurno] = await db.query("SELECT sin_produccion FROM prod_turnos WHERE fecha = ? AND turno = ?", [fecha, turno]);
    if (filaTurno[0]?.sin_produccion) return res.status(409).json({ error: "Ese turno está marcado como \"sin producción\"." });

    let maquina_id = null;
    if (req.body.maquina_id) {
      const [m] = await db.query("SELECT id FROM prod_maquinas WHERE id = ? AND activa = 1", [req.body.maquina_id]);
      if (!m.length) return res.status(400).json({ error: "Esa máquina no existe o está desactivada." });
      maquina_id = m[0].id;
    }
    // Receta propuesta: la activa del semielaborado (queda sin confirmar hasta que el jefe la confirme).
    const [rec] = await db.query("SELECT id FROM ingenierias WHERE semielaborado_id = ? AND es_activa = 1 ORDER BY id DESC LIMIT 1", [it[0].semielaborado_id]);
    const operario = String(req.body.operario || "").trim().slice(0, 255) || null;
    const [r] = await db.query(
      "INSERT INTO prod_asignaciones (item_id, fecha, turno, maquina_id, cantidad, operario, ingenieria_id, receta_confirmada) VALUES (?,?,?,?,?,?,?,0)",
      [item_id, fecha, turno, maquina_id, cantidad, operario, rec[0]?.id || null],
    );
    res.json({ id: r.insertId, ingenieria_id: rec[0]?.id || null });
  }));

  async function asignacion(id) {
    const [r] = await db.query(`SELECT a.*, ${FECHA("a.fecha")} AS fecha_iso, i.semielaborado_id FROM prod_asignaciones a JOIN prod_plan_items i ON i.id = a.item_id WHERE a.id = ?`, [id]);
    return r[0] || null;
  }

  app.put("/api/prod/asignaciones/:id", PLAN, seguro(async (req, res) => {
    const a = await asignacion(req.params.id);
    if (!a) return res.status(404).json({ error: "Asignación no encontrada." });
    // Editable aunque el turno esté en la tablet o ya tenga producción cargada (lo cargado guarda sus propios datos).
    const sets = [];
    const vals = [];
    if (req.body.cantidad !== undefined) {
      const c = entero(req.body.cantidad);
      if (!Number.isInteger(c) || c <= 0) return res.status(400).json({ error: "La cantidad debe ser un entero mayor a cero." });
      sets.push("cantidad = ?"); vals.push(c);
    }
    if (req.body.maquina_id !== undefined) {
      if (req.body.maquina_id) {
        const [m] = await db.query("SELECT id FROM prod_maquinas WHERE id = ? AND activa = 1", [req.body.maquina_id]);
        if (!m.length) return res.status(400).json({ error: "Esa máquina no existe o está desactivada." });
      }
      sets.push("maquina_id = ?"); vals.push(req.body.maquina_id || null);
    }
    if (req.body.operario !== undefined) { sets.push("operario = ?"); vals.push(String(req.body.operario || "").trim().slice(0, 255) || null); }
    // Mover la producción a otra hora/turno/día (arrastre en el Gantt).
    if (req.body.turno !== undefined) {
      const t = String(req.body.turno || "").toUpperCase();
      if (!["DIA", "NOCHE"].includes(t)) return res.status(400).json({ error: "Turno inválido." });
      sets.push("turno = ?"); vals.push(t);
    }
    if (req.body.fecha !== undefined) {
      const f = String(req.body.fecha || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return res.status(400).json({ error: "Fecha inválida." });
      sets.push("fecha = ?"); vals.push(f);
    }
    if (req.body.inicio_min !== undefined) {
      if (req.body.inicio_min === null) { sets.push("inicio_min = ?"); vals.push(null); }
      else {
        const mi = entero(req.body.inicio_min);
        if (!Number.isInteger(mi) || mi < 0 || mi > 24 * 60) return res.status(400).json({ error: "Hora de inicio inválida." });
        sets.push("inicio_min = ?"); vals.push(mi);
      }
    }
    // Carril (fila vertical) en el Gantt.
    if (req.body.carril !== undefined) {
      if (req.body.carril === null) { sets.push("carril = ?"); vals.push(null); }
      else {
        const ca = entero(req.body.carril);
        if (!Number.isInteger(ca) || ca < 0 || ca > 20) return res.status(400).json({ error: "Carril inválido." });
        sets.push("carril = ?"); vals.push(ca);
      }
    }
    // Tiempo real que ocupó la producción (minutos) — para el Gantt, no toca la receta.
    if (req.body.dur_real_min !== undefined) {
      if (req.body.dur_real_min === null) { sets.push("dur_real_min = ?"); vals.push(null); }
      else {
        const dr = entero(req.body.dur_real_min);
        if (!Number.isInteger(dr) || dr < 0 || dr > 1440) return res.status(400).json({ error: "Tiempo real inválido." });
        sets.push("dur_real_min = ?"); vals.push(dr);
      }
    }
    if (!sets.length) return res.status(400).json({ error: "Nada para actualizar." });
    await db.query(`UPDATE prod_asignaciones SET ${sets.join(", ")} WHERE id = ?`, [...vals, req.params.id]);
    res.json({ ok: true });
  }));

  // Recalibra el tiempo por pieza de la ingeniería activa del semielaborado, según lo realmente producido
  // (se estira la barra cargada en el Gantt a la duración real: seg/pieza = horas × 3600 / unidades buenas).
  app.put("/api/prod/asignaciones/:id/tiempo-real", PLAN, seguro(async (req, res) => {
    const t = Number(req.body.tiempo_pieza_seg);
    if (!(t > 0)) return res.status(400).json({ error: "Tiempo inválido." });
    const [[a]] = await db.query("SELECT item_id FROM prod_asignaciones WHERE id = ?", [req.params.id]);
    if (!a) return res.status(404).json({ error: "Producción no encontrada." });
    const [[it]] = await db.query("SELECT semielaborado_id FROM prod_plan_items WHERE id = ?", [a.item_id]);
    if (!it?.semielaborado_id) return res.status(400).json({ error: "Esta producción no tiene semielaborado." });
    const [r] = await db.query("UPDATE ingenierias SET tiempo_pieza_seg = ?, updated_at = NOW() WHERE semielaborado_id = ? AND es_activa = 1", [Math.round(t), it.semielaborado_id]);
    if (!r.affectedRows) return res.status(404).json({ error: "El semielaborado no tiene una receta activa para actualizar." });
    res.json({ ok: true });
  }));

  // --- Eventos de máquina en el Gantt (paradas, reparaciones, mantenimiento) ---
  app.post("/api/prod/eventos", PLAN, seguro(async (req, res) => {
    const b = req.body || {};
    const turno = String(b.turno || "").toUpperCase();
    if (!["DIA", "NOCHE"].includes(turno)) return res.status(400).json({ error: "Turno inválido." });
    if (!esISO(b.fecha)) return res.status(400).json({ error: "Fecha inválida." });
    const titulo = String(b.titulo || "").trim().slice(0, 120) || "Parada";
    const tipo = String(b.tipo || "parada").trim().slice(0, 20) || "parada";
    const inicio_min = Math.max(0, Math.min(720, entero(b.inicio_min) || 0));
    const dur_min = Math.max(15, Math.min(1440, entero(b.dur_min) || 120));
    const carril = b.carril == null ? null : Math.max(0, Math.min(20, entero(b.carril)));
    const [r] = await db.query(
      "INSERT INTO prod_eventos (maquina_id, fecha, turno, inicio_min, dur_min, carril, titulo, tipo, creado_por) VALUES (?,?,?,?,?,?,?,?,?)",
      [b.maquina_id || null, b.fecha, turno, inicio_min, dur_min, carril, titulo, tipo, await quien(req)],
    );
    res.json({ ok: true, id: r.insertId });
  }));

  app.put("/api/prod/eventos/:id", PLAN, seguro(async (req, res) => {
    const b = req.body || {};
    const sets = [], vals = [];
    if (b.titulo !== undefined) { sets.push("titulo = ?"); vals.push(String(b.titulo || "").trim().slice(0, 120) || "Parada"); }
    if (b.tipo !== undefined) { sets.push("tipo = ?"); vals.push(String(b.tipo || "parada").trim().slice(0, 20) || "parada"); }
    if (b.turno !== undefined) { const t = String(b.turno).toUpperCase(); if (!["DIA", "NOCHE"].includes(t)) return res.status(400).json({ error: "Turno inválido." }); sets.push("turno = ?"); vals.push(t); }
    if (b.fecha !== undefined) { if (!esISO(b.fecha)) return res.status(400).json({ error: "Fecha inválida." }); sets.push("fecha = ?"); vals.push(b.fecha); }
    if (b.inicio_min !== undefined) { sets.push("inicio_min = ?"); vals.push(Math.max(0, Math.min(720, entero(b.inicio_min) || 0))); }
    if (b.dur_min !== undefined) { sets.push("dur_min = ?"); vals.push(Math.max(15, Math.min(1440, entero(b.dur_min) || 120))); }
    if (b.carril !== undefined) { sets.push("carril = ?"); vals.push(b.carril == null ? null : Math.max(0, Math.min(20, entero(b.carril)))); }
    if (!sets.length) return res.status(400).json({ error: "Nada para actualizar." });
    await db.query(`UPDATE prod_eventos SET ${sets.join(", ")} WHERE id = ?`, [...vals, req.params.id]);
    res.json({ ok: true });
  }));

  app.delete("/api/prod/eventos/:id", PLAN, seguro(async (req, res) => {
    await db.query("DELETE FROM prod_eventos WHERE id = ?", [req.params.id]);
    res.json({ ok: true });
  }));

  // Saca una producción del turno aunque esté en la tablet. Si ya tiene producción cargada, pide confirmación
  // (con_cargas=1) y la elimina también, deshaciendo lo aprobado (stock, métricas, alertas).
  app.delete("/api/prod/asignaciones/:id", PLAN, seguro(async (req, res) => {
    const a = await asignacion(req.params.id);
    if (!a) return res.status(404).json({ error: "Asignación no encontrada." });
    const r = await borrarAsignaciones([a.id], { conCargas: req.query.con_cargas === "1", usuario: await quien(req) });
    if (r.confirmar) return res.status(409).json(r.confirmar);
    res.json({ ok: true, ...r });
  }));

  /**
   * Borra asignaciones en una transacción. Si alguna tiene cargas y no se confirmó, no borra nada y devuelve
   * { confirmar: { error, tiene_cargas, aprobadas } }. Si un turno lanzado queda vacío, sale de la tablet.
   */
  async function borrarAsignaciones(ids, { conCargas, usuario }) {
    if (!ids.length) return { cargas_eliminadas: 0 };
    const [cs] = await db.query("SELECT estado FROM prod_cargas WHERE asignacion_id IN (?)", [ids]);
    const vivas = cs.filter((c) => c.estado !== "RECHAZADA");
    if (vivas.length && !conCargas) {
      const aprobadas = vivas.filter((c) => c.estado === "APROBADA").length;
      return {
        confirmar: {
          error: `Ya tiene producción cargada por los operarios (${vivas.length} ${vivas.length === 1 ? "carga" : "cargas"}${aprobadas ? `, ${aprobadas} aprobada${aprobadas === 1 ? "" : "s"}` : ""}). Si seguís, también se elimina lo cargado${aprobadas ? " y se devuelve la materia prima al stock" : ""}.`,
          tiene_cargas: vivas.length,
          aprobadas,
        },
      };
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [cargas] = await conn.query(`SELECT *, ${FECHA("fecha")} AS fecha_iso FROM prod_cargas WHERE asignacion_id IN (?) FOR UPDATE`, [ids]);
      let materiales = 0;
      for (const c of cargas) materiales += (await deshacerCarga(conn, c, usuario)).devueltos.length;
      const [turnos] = await conn.query(`SELECT DISTINCT ${FECHA("fecha")} AS fecha, turno FROM prod_asignaciones WHERE id IN (?)`, [ids]);
      await conn.query("DELETE FROM prod_asignaciones WHERE id IN (?)", [ids]);
      for (const t of turnos) {
        const [[{ quedan }]] = await conn.query("SELECT COUNT(*) AS quedan FROM prod_asignaciones WHERE fecha = ? AND turno = ?", [t.fecha, t.turno]);
        if (!Number(quedan)) await conn.query("UPDATE prod_turnos SET lanzado = 0, lanzado_at = NULL WHERE fecha = ? AND turno = ?", [t.fecha, t.turno]);
      }
      await conn.commit();
      return { cargas_eliminadas: cargas.length, materiales_devueltos: materiales };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  // Versiones de receta del semielaborado de esa asignación, con sus ingredientes, para confirmarla.
  app.get("/api/prod/asignaciones/:id/recetas", PLAN, seguro(async (req, res) => {
    const a = await asignacion(req.params.id);
    if (!a) return res.status(404).json({ error: "Asignación no encontrada." });
    const [ings] = await db.query("SELECT id, nombre_version, es_activa FROM ingenierias WHERE semielaborado_id = ? ORDER BY es_activa DESC, id DESC", [a.semielaborado_id]);
    const out = [];
    for (const ing of ings) {
      const [ingredientes] = await db.query(
        `SELECT d.cantidad, d.unidad_medida, mp.codigo, mp.nombre, mp.stock_actual
           FROM ingenieria_detalles d JOIN materias_primas mp ON mp.id = d.materia_prima_id
          WHERE d.ingenieria_id = ? ORDER BY mp.nombre`,
        [ing.id],
      );
      out.push({ id: ing.id, version: ing.nombre_version, activa: !!ing.es_activa, ingredientes });
    }
    res.json({ elegida: a.ingenieria_id, confirmada: !!a.receta_confirmada, recetas: out });
  }));

  app.put("/api/prod/asignaciones/:id/confirmar-receta", PLAN, seguro(async (req, res) => {
    const a = await asignacion(req.params.id);
    if (!a) return res.status(404).json({ error: "Asignación no encontrada." });
    const [ing] = await db.query("SELECT id FROM ingenierias WHERE id = ? AND semielaborado_id = ?", [req.body.ingenieria_id, a.semielaborado_id]);
    if (!ing.length) return res.status(400).json({ error: "Esa receta no corresponde a este producto." });
    await db.query("UPDATE prod_asignaciones SET ingenieria_id = ?, receta_confirmada = 1 WHERE id = ?", [ing[0].id, req.params.id]);
    res.json({ ok: true });
  }));

  app.post("/api/prod/turnos/lanzar", PLAN, seguro(async (req, res) => {
    const { fecha, turno } = req.body;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    const [filaTurno] = await db.query("SELECT sin_produccion, lanzado FROM prod_turnos WHERE fecha = ? AND turno = ?", [fecha, turno]);
    if (filaTurno[0]?.lanzado) return res.status(409).json({ error: "Este turno ya está lanzado." });
    const [asig] = await db.query(
      `SELECT a.id, a.maquina_id, a.cantidad, a.operario, a.receta_confirmada, i.lote, i.semielaborado_codigo, i.semielaborado_nombre
         FROM prod_asignaciones a JOIN prod_plan_items i ON i.id = a.item_id WHERE a.fecha = ? AND a.turno = ?`,
      [fecha, turno],
    );
    const problemas = P.validarLanzamiento(filaTurno[0] || { sin_produccion: 0 }, asig);
    if (problemas.length) return res.status(400).json({ error: "No se puede lanzar todavía.", problemas });
    await db.query(
      "INSERT INTO prod_turnos (fecha, turno, lanzado, lanzado_at) VALUES (?,?,1,NOW()) ON DUPLICATE KEY UPDATE lanzado = 1, lanzado_at = NOW()",
      [fecha, turno],
    );
    res.json({ ok: true });
  }));

  // Aviso de materia prima: ¿alcanza el stock para producir lo planificado en este turno?
  // Suma, por materia prima, lo que piden todas las asignaciones (con receta confirmada) y lo
  // compara con el stock. Devuelve los faltantes y los productos sin receta confirmada.
  app.get("/api/prod/turnos/materiales", PLAN, seguro(async (req, res) => {
    const { fecha, turno } = req.query;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    const [asigs] = await db.query(
      `SELECT a.cantidad, a.ingenieria_id, a.receta_confirmada, i.semielaborado_nombre AS nombre
         FROM prod_asignaciones a JOIN prod_plan_items i ON i.id = a.item_id
        WHERE a.fecha = ? AND a.turno = ?`,
      [fecha, turno],
    );
    const necesita = new Map(); // mp_id -> { codigo, nombre, unidad, necesita, stock }
    const sinReceta = [];
    for (const a of asigs) {
      if (!a.ingenieria_id || !a.receta_confirmada) { sinReceta.push(a.nombre); continue; }
      const [det] = await db.query(
        `SELECT d.materia_prima_id AS id, d.cantidad, d.unidad_medida AS unidad, mp.codigo, mp.nombre, mp.stock_actual AS stock
           FROM ingenieria_detalles d JOIN materias_primas mp ON mp.id = d.materia_prima_id
          WHERE d.ingenieria_id = ? AND d.materia_prima_id IS NOT NULL`,
        [a.ingenieria_id],
      );
      for (const d of det) {
        const pide = (Number(a.cantidad) || 0) * (Number(d.cantidad) || 0);
        if (pide <= 0) continue;
        const cur = necesita.get(d.id) || { codigo: d.codigo, nombre: d.nombre, unidad: d.unidad, necesita: 0, stock: Number(d.stock) || 0 };
        cur.necesita += pide;
        necesita.set(d.id, cur);
      }
    }
    const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
    const faltantes = [...necesita.values()]
      .filter((m) => m.necesita > m.stock + 1e-6)
      .map((m) => ({ codigo: m.codigo, nombre: m.nombre, unidad: m.unidad, necesita: r3(m.necesita), stock: r3(m.stock), falta: r3(m.necesita - m.stock) }))
      .sort((a, b) => b.falta - a.falta);
    res.json({ ok: faltantes.length === 0, faltantes, sin_receta: [...new Set(sinReceta)] });
  }));

  // Parte de producción de un día en PDF (lo producido por máquina y operario).
  app.get("/api/prod/parte-pdf", PLAN, seguro(async (req, res) => {
    const fecha = String(req.query.fecha || "");
    if (!esISO(fecha)) return res.status(400).json({ error: "Fecha inválida." });
    const [cargas] = await db.query(
      `SELECT turno, lote, modelo_nombre, maquina, operario, total_producido, fallas, estado
         FROM prod_cargas WHERE fecha = ? AND estado <> 'RECHAZADA'
        ORDER BY turno, maquina, id`,
      [fecha],
    );
    const { nombre, datos } = partePdf({ fecha, cargas, usuario: req.user?.nombre || req.user?.usuario || "" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(datos);
  }));

  // Calidad: % de fallas por máquina y por producto en un mes (solo cargas aprobadas).
  // Trazabilidad por lote: toda la historia de un lote en una ficha.
  // ?q=texto -> busca lotes; ?lote=XXX -> ficha completa (producción + materia prima usada).
  app.get("/api/prod/trazabilidad", PLAN, seguro(async (req, res) => {
    const lote = String(req.query.lote || "").trim();
    if (!lote) {
      const q = `%${String(req.query.q || "").trim()}%`;
      const [filas] = await db.query(
        `SELECT lote, semielaborado_nombre AS nombre, semielaborado_codigo AS codigo, ${FECHA("semana_inicio")} AS semana
           FROM prod_plan_items
          WHERE lote LIKE ? OR semielaborado_nombre LIKE ? OR semielaborado_codigo LIKE ?
          ORDER BY semana_inicio DESC, id DESC LIMIT 25`,
        [q, q, q],
      );
      return res.json({ resultados: filas });
    }
    const [its] = await db.query(
      `SELECT lote, semielaborado_nombre AS nombre, semielaborado_codigo AS codigo, cantidad_semana, notas AS motivo, origen, ${FECHA("semana_inicio")} AS semana
         FROM prod_plan_items WHERE lote = ? LIMIT 1`,
      [lote],
    );
    if (!its.length) return res.status(404).json({ error: "No existe ese lote." });
    const [cargas] = await db.query(
      `SELECT ${FECHA("fecha")} AS fecha, turno, maquina, operario, total_producido, fallas, (total_producido - fallas) AS buenas,
              estado, color, codigo_material, aprobado_por, registro_id
         FROM prod_cargas WHERE lote = ? AND estado <> 'RECHAZADA' ORDER BY fecha, id`,
      [lote],
    );
    const regIds = cargas.map((c) => c.registro_id).filter(Boolean);
    let materiales = [];
    if (regIds.length) {
      const [mats] = await db.query(
        `SELECT materia_prima_codigo AS codigo, materia_prima_nombre AS nombre, SUM(cantidad_usada) AS cantidad, unidad_medida AS unidad
           FROM registro_produccion_materiales WHERE registro_id IN (?)
          GROUP BY materia_prima_codigo, materia_prima_nombre, unidad_medida ORDER BY materia_prima_nombre`,
        [regIds],
      );
      materiales = mats.map((m) => ({ ...m, cantidad: Number(m.cantidad) || 0 }));
    }
    res.json({
      item: { ...its[0], cantidad_semana: Number(its[0].cantidad_semana) || 0 },
      cargas: cargas.map((c) => ({ fecha: c.fecha, turno: c.turno, maquina: c.maquina, operario: c.operario, buenas: Number(c.buenas) || 0, fallas: Number(c.fallas) || 0, total_producido: Number(c.total_producido) || 0, estado: c.estado, color: c.color, codigo_material: c.codigo_material, aprobado_por: c.aprobado_por })),
      materiales,
    });
  }));

  app.get("/api/prod/calidad", PLAN, seguro(async (req, res) => {
    const mes = String(req.query.mes || "").match(/^\d{4}-\d{2}$/) ? req.query.mes : new Date().toISOString().slice(0, 7);
    const [anio, m] = mes.split("-").map(Number);
    const desde = `${mes}-01`;
    const hasta = `${mes}-${String(new Date(anio, m, 0).getDate()).padStart(2, "0")}`;
    const where = "WHERE estado = 'APROBADA' AND fecha BETWEEN ? AND ?";
    const pct = (f, t) => (t > 0 ? Math.round((f / t) * 1000) / 10 : 0);
    const [[tot]] = await db.query(`SELECT COALESCE(SUM(total_producido),0) AS producido, COALESCE(SUM(fallas),0) AS fallas FROM prod_cargas ${where}`, [desde, hasta]);
    const [maqs] = await db.query(
      `SELECT COALESCE(NULLIF(maquina,''),'Sin máquina') AS maquina, SUM(total_producido) AS producido, SUM(fallas) AS fallas
         FROM prod_cargas ${where} GROUP BY COALESCE(NULLIF(maquina,''),'Sin máquina') ORDER BY fallas DESC`,
      [desde, hasta],
    );
    const [prods] = await db.query(
      `SELECT modelo_nombre AS nombre, modelo_codigo AS codigo, SUM(total_producido) AS producido, SUM(fallas) AS fallas
         FROM prod_cargas ${where} GROUP BY modelo_codigo, modelo_nombre ORDER BY fallas DESC LIMIT 40`,
      [desde, hasta],
    );
    const arma = (r) => ({ ...r, producido: Number(r.producido) || 0, fallas: Number(r.fallas) || 0, pct: pct(Number(r.fallas) || 0, Number(r.producido) || 0) });
    res.json({
      mes,
      total: { producido: Number(tot.producido) || 0, fallas: Number(tot.fallas) || 0, pct: pct(Number(tot.fallas) || 0, Number(tot.producido) || 0) },
      maquinas: maqs.map(arma),
      productos: prods.map(arma),
    });
  }));

  app.post("/api/prod/turnos/retirar", PLAN, seguro(async (req, res) => {
    const { fecha, turno } = req.body;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    const [[{ n }]] = await db.query(
      "SELECT COUNT(*) AS n FROM prod_cargas c JOIN prod_asignaciones a ON a.id = c.asignacion_id WHERE a.fecha = ? AND a.turno = ? AND c.estado <> 'RECHAZADA'",
      [fecha, turno],
    );
    if (Number(n) > 0) return res.status(409).json({ error: "Ya hay producción cargada en este turno: no se puede retirar de la tablet." });
    await db.query("UPDATE prod_turnos SET lanzado = 0, lanzado_at = NULL WHERE fecha = ? AND turno = ?", [fecha, turno]);
    res.json({ ok: true });
  }));

  // El día que la tablet debe mostrar: no avanza sola al día nuevo si quedó producción
  // lanzada sin cargar en un día anterior. Devuelve el día más viejo (dentro de una ventana)
  // que tenga al menos una producción lanzada sin carga; si no hay ninguno, el día base (hoy).
  const TABLET_DIAS_ATRAS = Math.max(0, Number(process.env.TABLET_DIAS_ATRAS) || 3);
  app.get("/api/prod/tablet/dia-actual", TABLET, seguro(async (req, res) => {
    const base = esISO(req.query.base) ? req.query.base : hoyISO();
    const desde = P.sumarDias(base, -TABLET_DIAS_ATRAS);
    const [filas] = await db.query(
      `SELECT ${FECHA("a.fecha")} AS fecha, a.turno, COUNT(*) AS pendientes
         FROM prod_asignaciones a
         JOIN prod_turnos t ON t.fecha = a.fecha AND t.turno = a.turno AND t.lanzado = 1
        WHERE a.fecha BETWEEN ? AND ?
          AND a.maquina_id IS NOT NULL AND a.operario IS NOT NULL AND a.operario <> '' AND a.receta_confirmada = 1
          AND NOT EXISTS (SELECT 1 FROM prod_cargas c WHERE c.asignacion_id = a.id AND c.estado <> 'RECHAZADA')
        GROUP BY a.fecha, a.turno
        ORDER BY a.fecha ASC, FIELD(a.turno, 'DIA', 'NOCHE')`,
      [desde, base],
    );
    res.json(elegirDiaDeTrabajo(filas, base));
  }));

  // ---------------------------------------------------------------- tablet de planta
  app.get("/api/prod/tablet", TABLET, seguro(async (req, res) => {
    const fecha = esISO(req.query.fecha) ? req.query.fecha : hoyISO();
    const [turnos] = await db.query(`SELECT turno, sin_produccion, motivo, lanzado, comentario, comentario_por FROM prod_turnos WHERE fecha = ?`, [fecha]);
    const [asig] = await db.query(
      `SELECT a.id, a.turno, a.cantidad, a.operario, a.ingenieria_id, ing.nombre_version AS receta_version, ing.proceso AS receta_proceso,
              i.lote, i.semielaborado_codigo AS modelo_codigo, i.semielaborado_nombre AS modelo_nombre, m.nombre AS maquina, m.categoria AS maquina_categoria
         FROM prod_asignaciones a
         JOIN prod_plan_items i ON i.id = a.item_id
         JOIN prod_turnos t ON t.fecha = a.fecha AND t.turno = a.turno AND t.lanzado = 1
         LEFT JOIN prod_maquinas m ON m.id = a.maquina_id
         LEFT JOIN ingenierias ing ON ing.id = a.ingenieria_id
        WHERE a.fecha = ? AND a.maquina_id IS NOT NULL AND a.operario IS NOT NULL AND a.operario <> '' AND a.receta_confirmada = 1
        ORDER BY a.turno, m.nombre, a.id`,
      [fecha],
    );
    const ids = asig.map((a) => a.id);
    let cargas = [];
    if (ids.length) {
      [cargas] = await db.query(
        `SELECT id, asignacion_id, operario, ciclos, total_producido, fallas, kg_por_producto, color, codigo_material, observaciones, estado, motivo_rechazo, formula_usada
           FROM prod_cargas WHERE asignacion_id IN (?) ORDER BY id DESC`,
        [ids],
      );
    }
    const recetas = {};
    const ingIds = [...new Set(asig.map((a) => a.ingenieria_id).filter(Boolean))];
    if (ingIds.length) {
      const [det] = await db.query(
        `SELECT d.ingenieria_id, mp.codigo, mp.nombre, d.cantidad, d.unidad_medida FROM ingenieria_detalles d JOIN materias_primas mp ON mp.id = d.materia_prima_id WHERE d.ingenieria_id IN (?) ORDER BY mp.nombre`,
        [ingIds],
      );
      for (const d of det) (recetas[d.ingenieria_id] ||= []).push({ codigo: d.codigo, nombre: d.nombre, cantidad: d.cantidad, unidad: d.unidad_medida });
    }
    const formulas = {};
    for (const id of ingIds) {
      const f = formulaDeFoto(await fotoIngenieria(db, id));
      if (f) formulas[id] = { peso: f.peso, con_tachada: f.con_tachada, lineas: F.conPorcentajes(f.lineas) };
    }
    res.json({
      fecha,
      turnos: ["DIA", "NOCHE"].map((tn) => {
        const t = turnos.find((x) => x.turno === tn);
        return {
          turno: tn,
          sin_produccion: !!t?.sin_produccion,
          motivo: t?.motivo || null,
          lanzado: !!t?.lanzado,
          comentario: t?.comentario || null,
          comentario_por: t?.comentario_por || null,
          asignaciones: asig
            .filter((a) => a.turno === tn)
            .map((a) => {
              const propias = cargas.filter((c) => c.asignacion_id === a.id);
              const vigente = propias.find((c) => c.estado !== "RECHAZADA") || null;
              const rechazada = !vigente ? propias.find((c) => c.estado === "RECHAZADA") || null : null;
              return { ...a, es_roto: llevaCiclos(a.receta_proceso, a.maquina_categoria), proceso: a.receta_proceso || null, receta: recetas[a.ingenieria_id] || [], formula: formulas[a.ingenieria_id] || null, carga: vigente ? { ...vigente, formula_usada: parseJSON(vigente.formula_usada) } : null, ...partesDe(propias), rechazo: rechazada ? rechazada.motivo_rechazo || "La carga fue rechazada. Volvé a cargarla." : null };
            }),
        };
      }),
    });
  }));

  // Materias primas para elegir al corregir la fórmula usada en la tablet.
  app.get("/api/prod/materias-primas", TABLET, seguro(async (req, res) => {
    const [rows] = await db.query("SELECT id, codigo, nombre FROM materias_primas ORDER BY nombre");
    res.json(rows);
  }));

  // Comentario libre del operario sobre su turno (queda guardado junto al turno).
  app.put("/api/prod/turnos/comentario", TABLET, seguro(async (req, res) => {
    const { fecha, turno } = req.body;
    if (!esISO(fecha) || !turnoOk(turno)) return res.status(400).json({ error: "Fecha o turno inválido." });
    const [t] = await db.query("SELECT lanzado FROM prod_turnos WHERE fecha = ? AND turno = ?", [fecha, turno]);
    if (!t.length || !t[0].lanzado) return res.status(409).json({ error: "Ese turno no está lanzado." });
    const comentario = String(req.body.comentario || "").trim().slice(0, 2000) || null;
    const por = String(req.body.operario || "").trim().slice(0, 255) || null;
    await db.query("UPDATE prod_turnos SET comentario = ?, comentario_por = ?, comentario_at = NOW() WHERE fecha = ? AND turno = ?", [comentario, comentario ? por : null, fecha, turno]);
    res.json({ ok: true });
  }));

  async function datosParaCarga(asignacion_id) {
    const [r] = await db.query(
      `SELECT a.id, a.item_id, a.turno, ${FECHA("a.fecha")} AS fecha, a.ingenieria_id, i.lote, i.semielaborado_codigo, i.semielaborado_nombre,
              m.nombre AS maquina, m.categoria AS maquina_categoria, t.lanzado, ing.proceso AS receta_proceso
         FROM prod_asignaciones a
         JOIN prod_plan_items i ON i.id = a.item_id
         LEFT JOIN ingenierias ing ON ing.id = a.ingenieria_id
         LEFT JOIN prod_maquinas m ON m.id = a.maquina_id
         LEFT JOIN prod_turnos t ON t.fecha = a.fecha AND t.turno = a.turno
        WHERE a.id = ?`,
      [asignacion_id],
    );
    return r[0] || null;
  }

  app.post("/api/prod/cargas", TABLET, seguro(async (req, res) => {
    const a = await datosParaCarga(req.body.asignacion_id);
    if (!a) return res.status(404).json({ error: "Esa producción no existe." });
    if (!a.lanzado) return res.status(409).json({ error: "Ese turno no está lanzado." });
    const v = P.validarCarga(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const operario = String(req.body.operario || "").trim().slice(0, 255);
    if (!operario) return res.status(400).json({ error: "Indicá quién cargó la producción." });
    // Una producción ya cargada solo admite otra carga si se pide expresamente como "otra parte" (otro operario la continúa).
    const [ya] = await db.query("SELECT id FROM prod_cargas WHERE asignacion_id = ? AND estado <> 'RECHAZADA'", [a.id]);
    if (ya.length && req.body.otra_parte !== true) return res.status(409).json({ error: "Esta producción ya fue cargada." });
    if (!ya.length && req.body.otra_parte === true) return res.status(409).json({ error: "Todavía no hay una primera carga de esta producción." });
    const x = v.valores;
    // Los ciclos son solo de rotomoldeo: en las demás máquinas no se registran.
    if (!llevaCiclos(a.receta_proceso, a.maquina_categoria)) x.ciclos = 0;
    const fu = await prepararFormulaUsada(req.body, x.kg_por_producto);
    if (fu.error) return res.status(400).json({ error: fu.error });
    const [r] = await db.query(
      `INSERT INTO prod_cargas (asignacion_id, item_id, lote, fecha, turno, operario, maquina, maquina_categoria, modelo_codigo, modelo_nombre,
                                ciclos, total_producido, fallas, kg_por_producto, color, codigo_material, observaciones, ingenieria_id, formula_usada)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [a.id, a.item_id, a.lote, a.fecha, a.turno, operario, a.maquina, a.maquina_categoria, a.semielaborado_codigo, a.semielaborado_nombre,
       x.ciclos, x.total_producido, x.fallas, x.kg_por_producto, x.color, x.codigo_material, x.observaciones, a.ingenieria_id, fu.json],
    );
    res.json({ id: r.insertId });
  }));

  app.put("/api/prod/cargas/:id", TABLET, seguro(async (req, res) => {
    const [c] = await db.query("SELECT c.id, c.estado, c.maquina_categoria, ing.proceso AS receta_proceso FROM prod_cargas c LEFT JOIN ingenierias ing ON ing.id = c.ingenieria_id WHERE c.id = ?", [req.params.id]);
    if (!c.length) return res.status(404).json({ error: "Carga no encontrada." });
    if (c[0].estado !== "PENDIENTE") return res.status(409).json({ error: "Esta carga ya fue revisada y no se puede modificar." });
    const v = P.validarCarga(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const x = v.valores;
    const operario = String(req.body.operario || "").trim().slice(0, 255);
    if (!operario) return res.status(400).json({ error: "Indicá quién cargó la producción." });
    if (!llevaCiclos(c[0].receta_proceso, c[0].maquina_categoria)) x.ciclos = 0;
    const fu = await prepararFormulaUsada(req.body, x.kg_por_producto);
    if (fu.error) return res.status(400).json({ error: fu.error });
    await db.query(
      "UPDATE prod_cargas SET operario=?, ciclos=?, total_producido=?, fallas=?, kg_por_producto=?, color=?, codigo_material=?, observaciones=?, formula_usada=? WHERE id=? AND estado='PENDIENTE'",
      [operario, x.ciclos, x.total_producido, x.fallas, x.kg_por_producto, x.color, x.codigo_material, x.observaciones, fu.json, req.params.id],
    );
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------- revisión del jefe
  app.get("/api/prod/cargas", PLAN, seguro(async (req, res) => {
    const estado = ["PENDIENTE", "APROBADA", "RECHAZADA"].includes(req.query.estado) ? req.query.estado : null;
    const [rows] = await db.query(
      `SELECT id, ${FECHA("fecha")} AS fecha, turno, lote, operario, maquina, modelo_codigo, modelo_nombre, ciclos, total_producido, fallas,
              kg_por_producto, color, codigo_material, observaciones, estado, motivo_rechazo, aprobado_por
         FROM prod_cargas ${estado ? "WHERE estado = ?" : ""} ORDER BY fecha DESC, id DESC LIMIT 200`,
      estado ? [estado] : [],
    );
    res.json(rows);
  }));

  // Calendario de producción realizada: por cada día del mes, lo producido (aprobado) y lo que
  // está por aprobar, con cuántos productos y máquinas intervinieron. Solo cargas no rechazadas.
  app.get("/api/prod/producido", PLAN, seguro(async (req, res) => {
    const mes = String(req.query.mes || "").match(/^\d{4}-\d{2}$/) ? req.query.mes : new Date().toISOString().slice(0, 7);
    const [anio, m] = mes.split("-").map(Number);
    const desde = `${mes}-01`;
    const hasta = `${mes}-${String(new Date(anio, m, 0).getDate()).padStart(2, "0")}`;
    // Filtro opcional por un semielaborado (su código): limita calendario, totales y detalle a ese.
    const semi = String(req.query.semi || "").trim();
    const filtroSemi = semi ? " AND modelo_codigo = ?" : "";
    const argsSemi = semi ? [semi] : [];
    const [filas] = await db.query(
      `SELECT ${FECHA("fecha")} AS fecha,
              SUM(CASE WHEN estado = 'APROBADA' THEN total_producido - fallas ELSE 0 END) AS buenas,
              SUM(CASE WHEN estado = 'PENDIENTE' THEN total_producido - fallas ELSE 0 END) AS por_aprobar,
              COUNT(DISTINCT CASE WHEN estado = 'APROBADA' THEN modelo_codigo END) AS productos,
              COUNT(DISTINCT CASE WHEN estado = 'APROBADA' THEN maquina END) AS maquinas
         FROM prod_cargas
        WHERE fecha BETWEEN ? AND ? AND estado <> 'RECHAZADA'${filtroSemi}
        GROUP BY ${FECHA("fecha")} ORDER BY fecha`,
      [desde, hasta, ...argsSemi],
    );
    const dias = filas.map((f) => ({ fecha: f.fecha, buenas: Number(f.buenas) || 0, por_aprobar: Number(f.por_aprobar) || 0, productos: Number(f.productos) || 0, maquinas: Number(f.maquinas) || 0 }));
    // Semielaborados producidos en el mes (para poblar el selector). Ordenados por lo producido.
    const [semisMes] = await db.query(
      `SELECT modelo_codigo AS codigo, MAX(modelo_nombre) AS nombre,
              SUM(CASE WHEN estado = 'APROBADA' THEN total_producido - fallas ELSE 0 END) AS buenas
         FROM prod_cargas
        WHERE fecha BETWEEN ? AND ? AND estado <> 'RECHAZADA' AND modelo_codigo IS NOT NULL AND modelo_codigo <> ''
        GROUP BY modelo_codigo ORDER BY buenas DESC, nombre`,
      [desde, hasta],
    );
    res.json({
      mes,
      desde,
      hasta,
      semi: semi || null,
      total_buenas: dias.reduce((t, d) => t + d.buenas, 0),
      total_por_aprobar: dias.reduce((t, d) => t + d.por_aprobar, 0),
      dias,
      semis: semisMes.map((s) => ({ codigo: s.codigo, nombre: s.nombre, buenas: Number(s.buenas) || 0 })),
    });
  }));

  // Detalle de un día: cada carga (producto, máquina, operario, buenas, fallas, estado).
  app.get("/api/prod/producido/dia", PLAN, seguro(async (req, res) => {
    const fecha = String(req.query.fecha || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: "Fecha inválida." });
    const semi = String(req.query.semi || "").trim();
    const filtroSemi = semi ? " AND modelo_codigo = ?" : "";
    const [rows] = await db.query(
      `SELECT id, turno, lote, modelo_nombre, modelo_codigo, maquina, operario,
              total_producido, fallas, (total_producido - fallas) AS buenas, estado
         FROM prod_cargas
        WHERE fecha = ? AND estado <> 'RECHAZADA'${filtroSemi}
        ORDER BY turno, maquina, id`,
      semi ? [fecha, semi] : [fecha],
    );
    res.json({ fecha, cargas: rows.map((r) => ({ ...r, total_producido: Number(r.total_producido), fallas: Number(r.fallas), buenas: Number(r.buenas) })) });
  }));

  app.put("/api/prod/cargas/:id/aprobar", PLAN, seguro(async (req, res) => {
    const nombre = await quien(req);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [cs] = await conn.query(`SELECT *, ${FECHA("fecha")} AS fecha_iso FROM prod_cargas WHERE id = ? FOR UPDATE`, [req.params.id]);
      const c = cs[0];
      if (!c) { await conn.rollback(); return res.status(404).json({ error: "Carga no encontrada." }); }
      if (c.estado !== "PENDIENTE") { await conn.rollback(); return res.status(409).json({ error: "Esta carga ya fue revisada." }); }
      const fecha = c.fecha_iso;

      // Qué materiales se gastaron: la fórmula que informó el operario (porcentajes × peso de la pieza) o, si no la hay, la receta del producto.
      let ingredientes = [];
      const usada = parseJSON(c.formula_usada);
      if (usada && Array.isArray(usada.lineas) && usada.lineas.length) {
        let peso = Number(c.kg_por_producto) || 0;
        if (!(peso > 0) && c.ingenieria_id) peso = formulaDeFoto(await fotoIngenieria(conn, c.ingenieria_id))?.peso || 0;
        if (peso > 0) ingredientes = F.cantidadesPorPieza(usada.lineas, peso).map((l) => ({ mp_id: l.mp_id, codigo: l.codigo, nombre: l.nombre, cantidad: l.kg_pieza, unidad: "Kg" }));
      }
      if (!ingredientes.length && c.ingenieria_id) {
        const [det] = await conn.query(
          `SELECT d.materia_prima_id AS mp_id, d.cantidad, d.unidad_medida AS unidad, mp.codigo, mp.nombre
             FROM ingenieria_detalles d JOIN materias_primas mp ON mp.id = d.materia_prima_id WHERE d.ingenieria_id = ?`,
          [c.ingenieria_id],
        );
        ingredientes = det;
      }
      const ef = P.calcularEfectosCarga(c, ingredientes);

      const [reg] = await conn.query(
        `INSERT INTO registro_produccion (fecha, categoria_maq, codigo_ot, codigo, articulo, cant_buenos, segunda_calidad, cant_fallas, kg_total, kg_fallas, ingenieria_id)
         VALUES (?,?,?,?,?,?,0,?,?,?,?)`,
        [fecha, (c.maquina_categoria || c.maquina || "GENERAL").toUpperCase(), c.lote, c.modelo_codigo, c.modelo_nombre, ef.buenas, c.fallas, ef.kg_total, ef.kg_fallas, c.ingenieria_id],
      );
      const total = Number(c.total_producido) || 0;
      for (const k of ef.consumos) {
        // El consumo cubre todas las piezas (buenas + fallas): el detalle separa cuánto fue a cada grupo.
        const kgFallas = total > 0 ? F.redondear((k.cantidad * c.fallas) / total, 4) : 0;
        await moverStock(conn, {
          mp_id: k.mp_id,
          delta: -k.cantidad,
          tipo: "CONSUMO_PRODUCCION",
          usuario: nombre,
          referencia_tipo: "CARGA",
          referencia_id: c.id,
          referencia_texto: `${c.lote || "Sin lote"} · ${c.modelo_nombre || c.modelo_codigo || ""}`.trim(),
          detalle: {
            lote: c.lote, fecha, turno: c.turno, maquina: c.maquina, modelo_codigo: c.modelo_codigo, modelo_nombre: c.modelo_nombre,
            operario: c.operario, total: c.total_producido, buenas: ef.buenas, fallas: c.fallas, kg_por_pieza: Number(c.kg_por_producto) || null,
            kg_buenas: F.redondear(k.cantidad - kgFallas, 4), kg_fallas: kgFallas, unidad: k.unidad,
          },
        });
        await conn.query(
          "INSERT INTO registro_produccion_materiales (registro_id, codigo_ot, materia_prima_codigo, materia_prima_nombre, cantidad_usada, unidad_medida, fecha) VALUES (?,?,?,?,?,?,?)",
          [reg.insertId, c.lote, k.codigo || "", k.nombre || "", k.cantidad, k.unidad, fecha],
        );
      }
      // Si lo que se usó no coincide con la receta definida, queda un aviso para el admin.
      await registrarAlertaDeCarga(conn, { ...c, fecha_iso: fecha });
      await conn.query("UPDATE prod_cargas SET estado='APROBADA', aprobado_por=?, aprobado_at=NOW(), registro_id=? WHERE id=?", [nombre, reg.insertId, c.id]);
      const semiSumado = await sumarPorCarga(conn, c, ef.buenas);
      await conn.commit();
      res.json({ ok: true, buenas: ef.buenas, consumos: ef.consumos, semielaborado_sumado: semiSumado });
    } catch (e) {
      await conn.rollback();
      console.error("[produccion] aprobar carga:", e);
      res.status(500).json({ error: "No se pudo aprobar la carga." });
    } finally {
      conn.release();
    }
  }));

  app.put("/api/prod/cargas/:id/rechazar", PLAN, seguro(async (req, res) => {
    const motivo = String(req.body.motivo || "").trim().slice(0, 500) || null;
    const [r] = await db.query("UPDATE prod_cargas SET estado='RECHAZADA', motivo_rechazo=?, aprobado_por=? WHERE id=? AND estado='PENDIENTE'", [motivo, await quien(req), req.params.id]);
    if (!r.affectedRows) return res.status(409).json({ error: "La carga no existe o ya fue revisada." });
    res.json({ ok: true });
  }));

  /** Deshace una carga y la borra: si estaba aprobada, devuelve la materia prima, la saca de métricas y cierra su alerta. */
  async function deshacerCarga(conn, c, nombre) {
    const devueltos = [];
    let semiDevuelto = 0;
    if (c.estado === "APROBADA") {
      const [movs] = await conn.query(
        "SELECT materia_prima_id, cantidad FROM mp_movimientos WHERE referencia_tipo = 'CARGA' AND referencia_id = ? AND tipo = 'CONSUMO_PRODUCCION'",
        [c.id],
      );
      for (const m of movs) {
        const r = await moverStock(conn, {
          mp_id: m.materia_prima_id,
          delta: -Number(m.cantidad),
          tipo: "REVERSA_PRODUCCION",
          usuario: nombre,
          referencia_tipo: "CARGA",
          referencia_id: c.id,
          referencia_texto: `${c.lote || "Sin lote"} · ${c.modelo_nombre || c.modelo_codigo || ""}`.trim(),
          detalle: { lote: c.lote, fecha: c.fecha_iso, turno: c.turno, maquina: c.maquina, modelo_nombre: c.modelo_nombre, operario: c.operario, total: c.total_producido, fallas: c.fallas },
        });
        if (r) devueltos.push({ materia_prima_id: m.materia_prima_id, cantidad: -Number(m.cantidad) });
      }
      if (c.registro_id) await conn.query("DELETE FROM registro_produccion WHERE id = ?", [c.registro_id]); // sus materiales se borran en cascada
      await conn.query("DELETE FROM ingenieria_alertas WHERE carga_id = ? AND estado = 'ABIERTA'", [c.id]);
      semiDevuelto = await devolverPorCarga(conn, c.id);
    }
    await conn.query("DELETE FROM prod_cargas WHERE id = ?", [c.id]);
    return { devueltos, semiDevuelto };
  }

  // Elimina una carga. Si estaba aprobada, deshace todo lo que hizo al aprobarse: sale de métricas,
  // se devuelve la materia prima al stock (queda en su historial) y se cierra su alerta de receta.
  // Con sacar_de_tablet también se borra la producción asignada, así deja de aparecer en la tablet.
  app.delete("/api/prod/cargas/:id", PLAN, seguro(async (req, res) => {
    const sacar = req.query.sacar_de_tablet === "1" || req.body?.sacar_de_tablet === true;
    const nombre = await quien(req);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [cs] = await conn.query(`SELECT *, ${FECHA("fecha")} AS fecha_iso FROM prod_cargas WHERE id = ? FOR UPDATE`, [req.params.id]);
      const c = cs[0];
      if (!c) { await conn.rollback(); return res.status(404).json({ error: "Esa carga no existe (puede que ya la hayan eliminado)." }); }

      const { devueltos, semiDevuelto } = await deshacerCarga(conn, c, nombre);

      let sacada = false;
      let quedanPartes = 0;
      if (sacar && c.asignacion_id) {
        const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM prod_cargas WHERE asignacion_id = ? AND estado <> 'RECHAZADA'", [c.asignacion_id]);
        quedanPartes = Number(n);
      }
      if (sacar && c.asignacion_id && !quedanPartes) {
        const [[a]] = await conn.query(`SELECT id, ${FECHA("fecha")} AS fecha_iso, turno FROM prod_asignaciones WHERE id = ?`, [c.asignacion_id]);
        if (a) {
          await conn.query("DELETE FROM prod_asignaciones WHERE id = ?", [a.id]);
          const [[{ quedan }]] = await conn.query("SELECT COUNT(*) AS quedan FROM prod_asignaciones WHERE fecha = ? AND turno = ?", [a.fecha_iso, a.turno]);
          if (!Number(quedan)) await conn.query("UPDATE prod_turnos SET lanzado = 0, lanzado_at = NULL WHERE fecha = ? AND turno = ?", [a.fecha_iso, a.turno]);
          sacada = true;
        }
      }
      await conn.commit();
      res.json({ ok: true, estado_anterior: c.estado, materiales_devueltos: devueltos.length, semielaborado_devuelto: semiDevuelto, sacada_de_tablet: sacada });
    } catch (e) {
      await conn.rollback();
      console.error("[produccion] eliminar carga:", e);
      res.status(500).json({ error: "No se pudo eliminar la carga." });
    } finally {
      conn.release();
    }
  }));
}

module.exports = { asegurarTablasProduccion, registrarRutasProduccion, partesDe, elegirDiaDeTrabajo };
