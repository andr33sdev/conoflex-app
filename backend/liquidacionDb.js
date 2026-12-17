"use strict";
// Carga de datos (fichadas, feriados, ajustes, escala de valor hora) y liquidación.
const { HORAS_MENSUALES, esMensual, valorHoraOrdinaria, asegurarColumnaPagoMensual } = require("./escala");
const { analizarPresentismo } = require("./presentismo");
const { emparejarTurnos, liquidarPeriodo, liquidarTurno, redondear, REGLAS, CATEGORIAS, DIAS, jornadaNormalDe } = require("./liquidacion");

const sinAcentos = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const pad = (n) => String(n).padStart(2, "0");
const RE_FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fechaDe = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  const f = new Date(y, m - 1, d);
  return f.getFullYear() === y && f.getMonth() === m - 1 && f.getDate() === d ? f : null; // rechaza 2026-02-31
};
const ultimoDiaDelMes = (mes) => {
  const [y, m] = mes.split("-").map(Number);
  return new Date(y, m, 0).getDate();
};

/**
 * Resuelve qué fechas hay que liquidar. Todas las puntas son INCLUSIVE.
 * Prioridad: fechas sueltas > desde/hasta > mes + quincena > mes completo.
 *   quincena 1 = del 1 al 15; quincena 2 = del 16 al último día del mes.
 */
function resolverFechas({ fechas, desde, hasta, mes, quincena }) {
  if (Array.isArray(fechas) && fechas.length) {
    const set = new Set();
    for (const f of fechas.slice(0, 62)) {
      if (!RE_FECHA.test(String(f)) || !fechaDe(String(f))) return { error: `Fecha inválida: "${f}". Usá AAAA-MM-DD.` };
      set.add(String(f));
    }
    const orden = [...set].sort();
    return { fechas: set, desde: orden[0], hasta: orden[orden.length - 1], descripcion: `días ${orden.join(", ")}`, sueltas: true };
  }
  let d1, d2, desc;
  if (desde || hasta) {
    d1 = String(desde || hasta);
    d2 = String(hasta || desde);
    if (!RE_FECHA.test(d1) || !fechaDe(d1) || !RE_FECHA.test(d2) || !fechaDe(d2)) {
      return { error: "desde y hasta deben tener formato AAAA-MM-DD." };
    }
    if (d1 > d2) return { error: "'desde' no puede ser posterior a 'hasta'." };
    desc = d1 === d2 ? `el día ${d1}` : `del ${d1} al ${d2} (ambos inclusive)`;
  } else if (mes) {
    if (!RE_MES.test(String(mes))) return { error: "El mes debe tener formato AAAA-MM (por ejemplo 2026-10)." };
    const q = quincena === undefined || quincena === null || quincena === "" ? null : Number(quincena);
    if (q !== null && q !== 1 && q !== 2) return { error: "quincena debe ser 1 (del 1 al 15) o 2 (del 16 al fin de mes)." };
    const ult = ultimoDiaDelMes(mes);
    if (q === 1) { d1 = `${mes}-01`; d2 = `${mes}-15`; desc = `primera quincena de ${mes} (del 1 al 15, ambos inclusive)`; }
    else if (q === 2) { d1 = `${mes}-16`; d2 = `${mes}-${pad(ult)}`; desc = `segunda quincena de ${mes} (del 16 al ${ult}, ambos inclusive)`; }
    else { d1 = `${mes}-01`; d2 = `${mes}-${pad(ult)}`; desc = `mes completo ${mes} (del 1 al ${ult})`; }
  } else {
    return { error: "No se indicó el período a liquidar. NO elijas uno por tu cuenta: preguntale al usuario de qué fechas quiere la información (un día, días sueltos, una quincena, el mes o un rango).", faltaPeriodo: true };
  }
  const set = new Set();
  for (let f = fechaDe(d1); iso(f) <= d2; f = new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1)) {
    set.add(iso(f));
    if (set.size > 400) return { error: "El rango es demasiado largo (máximo 400 días)." };
  }
  return { fechas: set, desde: d1, hasta: d2, descripcion: desc, sueltas: false };
}

/** Elige el período de la escala: el del mes, o el último anterior, o el más nuevo. */
function elegirPeriodo(periodos, mes) {
  const lista = periodos.map((p) => p.periodo).sort();
  if (lista.includes(mes)) return mes;
  const anteriores = lista.filter((p) => p <= mes);
  return anteriores.length ? anteriores[anteriores.length - 1] : lista[lista.length - 1] || null;
}

function margen(desde, hasta) {
  const a = fechaDe(desde);
  const b = fechaDe(hasta);
  // Se leen los meses completos (el presentismo se evalúa por mes) y unos días de margen para los turnos que cruzan.
  const ini = new Date(a.getFullYear(), a.getMonth(), 1 - 2);
  const fin = new Date(b.getFullYear(), b.getMonth() + 1, 3);
  return { ini: `${iso(ini)} 00:00:00`, fin: `${iso(fin)} 00:00:00` };
}

async function cargarContexto(pool) {
  const [feriadosRows] = await pool.query("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion FROM fichero_feriados");
  const [ajustesRows] = await pool.query(
    "SELECT nombre_operario, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, TIME_FORMAT(hora_inicio_pactada, '%H:%i') AS hora_inicio_pactada, horas_normales, todas_extra FROM fichero_ajustes_dias",
  );
  const [asigRows] = await pool.query("SELECT nombre_operario, categoria_codigo FROM fichero_operarios_categorias");
  const conMarca = await asegurarColumnaPagoMensual(pool);
  const [catRows] = await pool.query(`SELECT codigo, nombre${conMarca ? ", pago_mensual" : ""} FROM fichero_uoyep_categorias`);
  const [perRows] = await pool.query("SELECT periodo, label FROM fichero_uoyep_periodos");
  const [valRows] = await pool.query("SELECT categoria_codigo, periodo, valor_hora, suma_no_remunerativa FROM fichero_uoyep_valores");
  return {
    feriados: new Map(feriadosRows.map((r) => [r.fecha, r.descripcion || ""])),
    ajustes: ajustesRows,
    asignaciones: new Map(asigRows.map((a) => [a.nombre_operario, a.categoria_codigo])),
    categorias: new Map(catRows.map((c) => [c.codigo, c.nombre])),
    marcasPago: new Map(catRows.map((c) => [c.codigo, c.pago_mensual == null ? null : Number(c.pago_mensual)])),
    periodos: perRows,
    valores: valRows,
  };
}

/**
 * Valor de la escala de una categoría para la fecha (período del mes de esa fecha) y cómo se paga:
 * por hora o mensual (sueldo del mes; la hora ordinaria es sueldo / 180).
 */
function infoValor(ctx, codigo, fecha) {
  if (!codigo) return null;
  const periodo = elegirPeriodo(ctx.periodos, fecha.slice(0, 7));
  if (!periodo) return null;
  const v = ctx.valores.find((x) => x.categoria_codigo === codigo && x.periodo === periodo);
  if (!v) return null;
  const valorEscala = Number(v.valor_hora);
  const mensual = esMensual(ctx.marcasPago.get(codigo), valorEscala);
  return { periodo, valorEscala, mensual, valorHora: valorHoraOrdinaria(valorEscala, mensual) };
}

/** valorHoraDe(fecha) (hora diurna ordinaria) y mensualDe(fecha) para una categoría. */
function valorHoraPara(ctx, codigo, periodosUsados) {
  return {
    valorHoraDe: (fecha) => {
      const i = infoValor(ctx, codigo, fecha);
      if (!i) return 0;
      periodosUsados.add(i.periodo);
      return i.valorHora;
    },
    mensualDe: (fecha) => !!infoValor(ctx, codigo, fecha)?.mensual,
  };
}

function ajustesDe(ctx, nombre) {
  const out = {};
  for (const a of ctx.ajustes) {
    if (a.nombre_operario !== nombre) continue;
    out[a.fecha] = {
      horaInicio: a.hora_inicio_pactada || null,
      // 9 es el valor "estándar" que guarda el Fichero: no pisa la jornada de la categoría (8 en Nivel_1 a Nivel_5).
      horasNormales: a.horas_normales != null && Number(a.horas_normales) !== 9 ? Number(a.horas_normales) : null,
      todasExtra: !!a.todas_extra,
    };
  }
  return out;
}

const NOTA_REGLAS =
  "Reglas de Conoflex: hora diurna 06:00–21:00, nocturna 21:00–06:00 con +13,33%; jornada normal de 9 hs desde el ingreso (8 hs en las categorías administrativas Nivel_1 a Nivel_5), el resto es extra al 50% (sobre la hora diurna o nocturna que corresponda); si el turno ingresa un sábado, hasta las 13:00 todas las horas son extra al 50% (un turno que ingresa de lunes a viernes mantiene sus primeras 9 hs normales aunque crucen al sábado); sábados desde las 13:00, domingos y feriados todo es extra al 100%; además cada feriado paga la jornada normal diurna (9 hs; 8 en administrativas) como feriado pago solo a los operarios por hora (los mensuales ya lo tienen en el sueldo), haya venido o no, caiga sábado o domingo también (si vino, esas 9 hs normales diurnas se suman a lo que hizo al 100%); sin tope de horas extra. Operarios MENSUALES (categoría con sueldo mensual): la hora normal ordinaria es el sueldo mensual / 180 y los recargos se aplican sobre esa hora; las horas normales ya están en el sueldo. Un turno dura desde el ingreso hasta la primera salida registrada (hasta 30 hs después, p. ej. entra 19:00 y sale 17:00 del día siguiente = 22 hs seguidas). Cada minuto se clasifica por su fecha y hora reales y cada turno se asigna al día en que ingresó. Redondeo: el ingreso va a la hora en punto más cercana (de :00 a :29 baja, de :30 a :59 sube: 07:11 -> 07:00, 07:40 -> 08:00) y la duración se cuenta en bloques de media hora completos (salida 19:08 con ingreso 07:00 = 12 hs).";

async function liquidarDesdeBD(pool, { operario, mes, quincena, desde, hasta, fechas, detalle, solo_con_categoria, solo_extras } = {}) {
  const rango = resolverFechas({ fechas, desde, hasta, mes, quincena });
  if (rango.error) return { error: rango.error, ...(rango.faltaPeriodo ? { falta_periodo: true } : {}) };

  const { ini, fin } = margen(rango.desde, rango.hasta);
  const [filas] = await pool.query(
    "SELECT nombre, tipo, fecha_hora FROM fichadas WHERE fecha_hora >= ? AND fecha_hora < ? ORDER BY fecha_hora",
    [ini, fin],
  );
  // Los operarios del período son los que tienen fichadas en el rango pedido (el resto del mes se lee solo
  // para evaluar el presentismo).
  const diaDe = (f) => {
    const v = f.fecha_hora;
    return v instanceof Date ? iso(v) : String(v).slice(0, 10);
  };
  const hastaMas1 = iso(new Date(fechaDe(rango.hasta).getFullYear(), fechaDe(rango.hasta).getMonth(), fechaDe(rango.hasta).getDate() + 1));
  const nombres = [...new Set(filas.filter((f) => diaDe(f) >= rango.desde && diaDe(f) <= hastaMas1).map((f) => f.nombre))].sort();

  let elegidos = nombres.slice();
  if (operario) {
    const q = sinAcentos(operario);
    const exactos = nombres.filter((n) => sinAcentos(n) === q);
    const coinciden = exactos.length ? exactos : nombres.filter((n) => sinAcentos(n).includes(q));
    if (!coinciden.length) {
      return { error: `No hay fichadas de "${operario}" en ${rango.descripcion}.`, operarios_con_fichadas: nombres.slice(0, 60) };
    }
    if (coinciden.length > 1) {
      return { error: `"${operario}" coincide con varios operarios. Indicá cuál.`, coincidencias: coinciden };
    }
    elegidos = coinciden;
  }
  if (!elegidos.length) return { error: `No hay fichadas en ${rango.descripcion}.` };

  const ctx = await cargarContexto(pool);
  const periodosUsados = new Set();
  const modoDetalle = detalle === "compacto" || detalle === "completo"
    ? detalle
    : operario && rango.fechas.size <= 8 ? "completo" : "compacto";

  const ctx0 = ctx;
  const sinCategoria = [];
  if (!operario) {
    // Sin 'operario' se liquida al plantel; con solo_con_categoria se dejan afuera los que no tienen categoría.
    const con = elegidos.filter((n) => ctx0.asignaciones.get(n));
    for (const n of elegidos) if (!ctx0.asignaciones.get(n)) sinCategoria.push(n);
    if (solo_con_categoria) elegidos = con;
    if (!elegidos.length) return { error: "No hay operarios con categoría asignada con fichadas en ese período.", operarios_sin_categoria: sinCategoria };
  }

  const resultados = elegidos.map((nombre) => {
    const codigo = ctx.asignaciones.get(nombre) || null;
    const vh = valorHoraPara(ctx, codigo, periodosUsados);
    const liq = liquidarPeriodo({
      fichadas: filas.filter((f) => f.nombre === nombre),
      fechasIncluidas: rango.fechas,
      feriados: new Set(ctx.feriados.keys()),
      ajustes: ajustesDe(ctx, nombre),
      valorHoraDe: vh.valorHoraDe,
      mensualDe: vh.mensualDe,
      jornadaHoras: jornadaNormalDe(codigo, ctx.categorias.get(codigo)),
      detalle: operario ? modoDetalle : "compacto",
    });
    const ref = infoValor(ctx, codigo, rango.hasta);
    const fichadasOp = filas.filter((f) => f.nombre === nombre);
    const ajustesOp = ajustesDe(ctx, nombre);
    const pres = analizarPresentismo({
      turnos: emparejarTurnos(fichadasOp).map((t) => ({ fecha: t.fecha, ingreso: t.ingreso })),
      esFeriado: (f) => ctx.feriados.has(f),
      getAjuste: (f) => ajustesOp[f] || null,
      desde: rango.desde,
      hasta: rango.hasta,
    });
    const sinValor = !codigo || (liq.importe_total === 0 && liq.horas_totales > 0 && !(infoValor(ctx, codigo, rango.hasta)?.mensual));
    return {
      operario: nombre,
      categoria: codigo ? ctx.categorias.get(codigo) || codigo : "SIN CATEGORÍA ASIGNADA",
      ...(ref ? { pago: descripcionPago(ref) } : {}),
      ...liq,
      presentismo: pres.meses.length ? pres : { llegadas_tarde_en_el_periodo: 0, pierde_presentismo: false, nota: "Sin llegadas tarde (más de 5 min) en el mes." },
      ...(sinValor ? { aviso_importes: "El operario no tiene categoría asignada o la escala no tiene valor de hora para el período: los importes salen en 0 (las horas sí están calculadas)." } : {}),
    };
  });

  // Resumen que siempre se muestra por operario: horas y valor de normales y de extras (o solo extras).
  for (const r of resultados) {
    const mensual = r.pago?.tipo === "mensual";
    r.resumen = solo_extras
      ? { horas_extra: r.horas_extra, valor_extras: r.importe_extras }
      : {
          horas_normales: r.horas_normales,
          horas_extra: r.horas_extra,
          horas_totales: r.horas_totales,
          valor_normales: r.importe_normales,
          valor_extras: r.importe_extras,
          total: r.importe_total,
          ...(mensual ? { nota_mensual: `Categoría mensual: las horas normales están incluidas en el sueldo mensual de $${r.pago.sueldo_mensual}; el valor de normales es solo el recargo nocturno.` } : {}),
        };
    if (solo_extras) {
      delete r.horas_normales; delete r.importe_normales; delete r.horas_totales; delete r.importe_total; delete r.turnos_liquidados;
      r.por_categoria = Object.fromEntries(Object.entries(r.por_categoria).filter(([k]) => k.startsWith("extra")));
      r.dias = r.dias
        .filter((d) => d.sin_salida || d.horas_extra > 0)
        .map((d) => {
          if (d.sin_salida) return d;
          const { horas_totales, horas_normales, importe_normales, importe, ...resto } = d;
          return {
            ...resto,
            horas_por_categoria: Object.fromEntries(Object.entries(d.horas_por_categoria).filter(([k]) => k.startsWith("extra"))),
            ...(d.desglose ? { desglose: d.desglose.filter((x) => x.categoria.startsWith("extra")) } : {}),
          };
        });
    }
  }

  const feriadosEnRango = [...ctx.feriados.entries()]
    .filter(([f]) => f >= rango.desde && f <= rango.hasta)
    .map(([f, d]) => `${f}${d ? " (" + d + ")" : ""}`);

  const avisosPresentismo = resultados.filter((r) => r.presentismo?.pierde_presentismo).map((r) => `${r.operario}: ${r.presentismo.aviso}`);
  const base = {
    liquidacion_de: rango.descripcion,
    modo_detalle: operario ? modoDetalle : "resumen por operario",
    informe: solo_extras ? "SOLO HORAS EXTRA (no mostrar horas ni valores de horas normales)" : "horas normales y extra, con el valor de normales y de extras",
    ...(avisosPresentismo.length ? { avisos_presentismo: avisosPresentismo } : {}),
    periodos_de_escala_usados: [...periodosUsados].sort(),
    feriados_en_el_rango: feriadosEnRango,
    reglas: NOTA_REGLAS,
  };
  if (operario) {
    const r = resultados[0];
    return { ...base, ...r, valor_hora_diurno: r.pago ? r.pago.valor_hora_ordinaria : null };
  }
  // El detalle por día va solo si no es enorme; si no, se pide por operario. Así el modelo nunca
  // tiene que inventar días: o están en el resultado o no se muestran.
  const totalTurnos = resultados.reduce((a, r) => a + r.dias.length, 0);
  const conDias = totalTurnos <= 450;
  const resumen = resultados.map((r) => {
    const { dias, ...resto } = r;
    return { ...resto, dias_con_turno: dias.length, ...(conDias ? { dias } : {}) };
  });
  return {
    ...base,
    cantidad_de_operarios: resumen.length,
    operarios: resumen,
    ...(!solo_con_categoria && sinCategoria.length ? { operarios_sin_categoria: sinCategoria } : {}),
    ...(conDias ? {} : { aviso_detalle: "Son demasiados turnos para listar día por día: no hay detalle diario en este resultado. Si lo piden, volvé a llamar con 'operario'." }),
    total_horas_extra: redondear(resultados.reduce((a, r) => a + r.horas_extra, 0)),
    total_importe_extras: redondear(resultados.reduce((a, r) => a + r.importe_extras, 0)),
    ...(solo_extras ? {} : {
      total_horas_normales: redondear(resultados.reduce((a, r) => a + r.horas_normales, 0)),
      total_importe_normales: redondear(resultados.reduce((a, r) => a + r.importe_normales, 0)),
      total_importe: redondear(resultados.reduce((a, r) => a + r.importe_total, 0)),
    }),
  };
}

function descripcionPago(i) {
  return i.mensual
    ? {
        tipo: "mensual",
        sueldo_mensual: i.valorEscala,
        divisor_horas_mensuales: HORAS_MENSUALES,
        valor_hora_ordinaria: redondear(i.valorHora),
        nota: `Categoría mensual: la hora normal ordinaria es el sueldo mensual dividido ${HORAS_MENSUALES}; los recargos (nocturno, 50%, 100%) se aplican sobre esa hora. Las horas normales ya están incluidas en el sueldo (de ellas solo se paga el recargo nocturno).`,
      }
    : { tipo: "por hora", valor_hora_ordinaria: redondear(i.valorHora) };
}

/**
 * Simula UN turno hipotético con el mismo motor: "si entra el sábado 7 a las 22 y sale a las 6,
 * ¿cuánto cobra?". Usa valor_hora o la categoría de un operario.
 */
async function simularTurno(pool, { fecha, entrada, salida, valor_hora, sueldo_mensual, operario, feriado, horas_normales, todas_extra } = {}) {
  if (!RE_FECHA.test(String(fecha || "")) || !fechaDe(String(fecha))) return { error: "fecha debe ser AAAA-MM-DD." };
  const re = /^([01]?\d|2[0-3]):([0-5]\d)$/;
  if (!re.test(String(entrada || "")) || !re.test(String(salida || ""))) return { error: "entrada y salida deben ser HH:MM (24 hs)." };
  const [y, m, d] = String(fecha).split("-").map(Number);
  const [eh, em] = entrada.split(":").map(Number);
  const [sh, sm] = salida.split(":").map(Number);
  const entradaTs = new Date(y, m - 1, d, eh, em).getTime();
  let salidaTs = new Date(y, m - 1, d, sh, sm).getTime();
  if (salidaTs <= entradaTs) salidaTs += 24 * 3600000; // cruza la medianoche

  const ctx = await cargarContexto(pool);
  let vh = Number(valor_hora) || 0;
  let mensual = false;
  let pago = null;
  if (Number(sueldo_mensual) > 0) {
    mensual = true;
    vh = valorHoraOrdinaria(Number(sueldo_mensual), true);
    pago = descripcionPago({ mensual: true, valorEscala: Number(sueldo_mensual), valorHora: vh });
  }
  let categoria = null;
  let jornadaHoras = REGLAS.jornadaNormalHoras;
  if (operario) {
    const nombres = [...ctx.asignaciones.keys()];
    const q = sinAcentos(operario);
    const hit = nombres.filter((n) => sinAcentos(n).includes(q));
    if (hit.length !== 1) return { error: hit.length ? `"${operario}" coincide con varios operarios: ${hit.join(", ")}.` : `No encuentro al operario "${operario}" con categoría asignada.` };
    const codigo = ctx.asignaciones.get(hit[0]);
    categoria = `${hit[0]} – ${ctx.categorias.get(codigo) || codigo}`;
    jornadaHoras = jornadaNormalDe(codigo, ctx.categorias.get(codigo));
    const info = infoValor(ctx, codigo, fecha);
    vh = info ? info.valorHora : 0;
    mensual = !!info?.mensual;
    if (info) pago = descripcionPago(info);
  }
  if (!(vh > 0)) return { error: "Falta el valor hora: pasá valor_hora o un operario con categoría y escala cargada." };

  const feriadosSet = new Set(ctx.feriados.keys());
  if (feriado) feriadosSet.add(String(fecha));
  const liq = liquidarTurno({
    entradaTs, salidaTs, esFeriado: (f) => feriadosSet.has(f),
    ajuste: { horaInicio: null, horasNormales: horas_normales ? Number(horas_normales) : null, todasExtra: !!todas_extra },
    valorHora: vh, mensual, jornadaHoras,
  });
  return {
    fecha, dia: DIAS[new Date(y, m - 1, d).getDay()], entrada, salida,
    feriado: feriadosSet.has(String(fecha)) || undefined,
    ...(categoria ? { categoria } : {}),
    valor_hora_diurno: redondear(vh),
    ...(pago ? { pago } : {}),
    horas_totales: liq.horasTotales,
    desglose: liq.segmentos,
    por_categoria: Object.fromEntries(Object.entries(liq.porCategoria).map(([k, v]) => [k, { horas: v.horas, importe: v.importe }])),
    importe_total: liq.importe,
    reglas: NOTA_REGLAS,
  };
}

module.exports = { liquidarDesdeBD, simularTurno, resolverFechas, elegirPeriodo, REGLAS, CATEGORIAS };
