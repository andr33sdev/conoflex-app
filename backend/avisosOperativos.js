"use strict";
// Dos recordatorios operativos para el jefe de producción (campanita + push), a hora fija:
//   - 16:00: si el turno DIA de hoy tiene plan pero todavía no está lanzado en la tablet,
//            para que los chicos puedan cargar su producción antes de terminar el turno.
//   - 08:30: si hay fichadas sin cerrar (entrada sin salida o salida sin entrada) en días pasados.
// El 08:30 corre recién a esa hora porque la PC sincroniza el calendario a las 07:00: antes
// marcaría como "error" lo que todavía no sincronizó.
const { leerConfig, guardarConfig } = require("./configApp");

const ROLES_AVISO = ["ADMIN", "PRODUCCION"];
const TURNO_DIA = "DIA";
const VENTANA_FICHADAS_DIAS = 45; // hasta dónde atrás se buscan fichadas abiertas
const MAX_TURNO_MS = 30 * 60 * 60 * 1000; // un turno puede durar hasta 30 hs; recién después una entrada sin salida es "rara"

// Hora local de Argentina: fecha YYYY-MM-DD y minutos transcurridos del día.
function horaArgentina(fecha = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(fecha).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]),
  );
  const h = Number(p.hour) % 24;
  return { fecha: `${p.year}-${p.month}-${p.day}`, min: h * 60 + Number(p.minute) };
}

const msDe = (v) => (v instanceof Date ? v.getTime() : new Date(String(v).replace(" ", "T")).getTime());
const diaDe = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const horaCorta = (v) => {
  const s = v instanceof Date ? v.toISOString().slice(0, 16).replace("T", " ") : String(v);
  return s.slice(11, 16) || s.slice(0, 16);
};

/**
 * Detecta fichadas sin cerrar. `filas` = [{ nombre, tipo: 'ENTRADA'|'SALIDA', fecha_hora }] ordenadas por fecha_hora.
 * Devuelve [{ nombre, tipo: 'SIN_SALIDA'|'SIN_ENTRADA', fecha_hora }].
 * - ENTRADA que nunca se cierra -> SIN_SALIDA (solo si ya pasaron más de 30 hs; así no marca el turno en curso).
 * - SALIDA sin una ENTRADA previa abierta -> SIN_ENTRADA.
 */
function fichadasAbiertas(filas, ahoraMs = Date.now()) {
  const porNombre = new Map();
  for (const f of filas) {
    if (!porNombre.has(f.nombre)) porNombre.set(f.nombre, []);
    porNombre.get(f.nombre).push(f);
  }
  const abiertas = [];
  for (const lista of porNombre.values()) {
    lista.sort((a, b) => msDe(a.fecha_hora) - msDe(b.fecha_hora));
    let abierto = null; // ENTRADA sin cerrar
    for (const f of lista) {
      if (f.tipo === "ENTRADA") {
        if (abierto) abiertas.push({ nombre: f.nombre, tipo: "SIN_SALIDA", fecha_hora: abierto.fecha_hora });
        abierto = f;
      } else if (f.tipo === "SALIDA") {
        if (abierto) abierto = null;
        else abiertas.push({ nombre: f.nombre, tipo: "SIN_ENTRADA", fecha_hora: f.fecha_hora });
      }
    }
    if (abierto && ahoraMs - msDe(abierto.fecha_hora) > MAX_TURNO_MS) {
      abiertas.push({ nombre: abierto.nombre, tipo: "SIN_SALIDA", fecha_hora: abierto.fecha_hora });
    }
  }
  return abiertas.sort((a, b) => msDe(a.fecha_hora) - msDe(b.fecha_hora));
}

// ¿El turno DIA de hoy tiene plan cargado pero sigue sin lanzar?
async function turnoDiaSinLanzar(db, fecha) {
  const [[plan]] = await db.query("SELECT COUNT(*) AS n FROM prod_asignaciones WHERE fecha = ? AND turno = ?", [fecha, TURNO_DIA]);
  if (!Number(plan.n)) return false; // no hay nada planificado para hoy: no hay qué lanzar
  const [[t]] = await db.query("SELECT lanzado, sin_produccion FROM prod_turnos WHERE fecha = ? AND turno = ?", [fecha, TURNO_DIA]);
  if (t && (Number(t.lanzado) || Number(t.sin_produccion))) return false; // ya lanzado o marcado sin producción
  return true;
}

async function revisarTurnoSinLanzar(db, { crearNotificacion, fecha }) {
  if (!(await turnoDiaSinLanzar(db, fecha))) return null;
  return crearNotificacion(db, {
    tipo: "PROD_SIN_LANZAR",
    titulo: "Falta activar la producción de hoy",
    texto: "El turno de día todavía no está lanzado en la tablet. Activalo para que los chicos puedan cargar su producción antes de terminar el turno.",
    ruta: "/planificacion",
    roles: ROLES_AVISO,
    push: true,
  });
}

async function revisarFichadasAbiertas(db, { crearNotificacion, ahoraMs = Date.now() }) {
  const desde = new Date(ahoraMs - VENTANA_FICHADAS_DIAS * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");
  const [filas] = await db.query(
    "SELECT nombre, tipo, fecha_hora FROM fichadas WHERE fecha_hora >= ? ORDER BY fecha_hora",
    [desde],
  );
  const abiertas = fichadasAbiertas(filas, ahoraMs);
  if (!abiertas.length) return null;
  const etiqueta = (a) => `${a.nombre} (${diaDe(a.fecha_hora).slice(8)}/${diaDe(a.fecha_hora).slice(5, 7)} ${a.tipo === "SIN_SALIDA" ? "sin salida" : "sin entrada"})`;
  const muestra = abiertas.slice(0, 4).map(etiqueta).join(", ");
  const resto = abiertas.length > 4 ? ` y ${abiertas.length - 4} más` : "";
  return crearNotificacion(db, {
    tipo: "FICHADAS_ABIERTAS",
    titulo: abiertas.length === 1 ? "Hay una fichada sin cerrar" : `Hay ${abiertas.length} fichadas sin cerrar`,
    texto: `${muestra}${resto}. Revisalas en Control de asistencia.`,
    ruta: "/control-asistencia",
    roles: ROLES_AVISO,
    push: true,
  });
}

// Corre una tarea "una vez por día a las HH:MM" (hora Argentina). Guarda la última fecha en que corrió
// para no repetir ni volver a dispararse si el servidor se reinicia el mismo día.
async function correrUnaVezPorDia(db, { clave, minObjetivo, ahora, tarea }) {
  const { fecha, min } = horaArgentina(ahora);
  if (min < minObjetivo) return false;
  const ultimo = await leerConfig(db, clave);
  if (ultimo === fecha) return false;
  await guardarConfig(db, clave, fecha);
  await tarea();
  return true;
}

/** Deja corriendo los dos avisos: revisa cada pocos minutos y dispara cuando llega la hora. */
function iniciarAvisosOperativos(db, { crearNotificacion, cadaMin = 5 } = {}) {
  if (String(process.env.AVISOS_OPERATIVOS || "").toLowerCase() === "off") return () => {};
  const tick = async () => {
    try {
      await correrUnaVezPorDia(db, { clave: "aviso_fichadas_ultimo", minObjetivo: 8 * 60 + 30, ahora: new Date(),
        tarea: () => revisarFichadasAbiertas(db, { crearNotificacion }).catch((e) => console.error("[avisos] fichadas:", e.message)) });
      await correrUnaVezPorDia(db, { clave: "aviso_prod_lanzar_ultimo", minObjetivo: 16 * 60, ahora: new Date(),
        tarea: () => revisarTurnoSinLanzar(db, { crearNotificacion, fecha: horaArgentina().fecha }).catch((e) => console.error("[avisos] prod:", e.message)) });
    } catch (e) {
      console.error("[avisos] tick:", e.message);
    }
  };
  const t = setInterval(tick, Math.max(1, cadaMin) * 60 * 1000);
  t.unref?.();
  const t0 = setTimeout(tick, 15000);
  t0.unref?.();
  return () => { clearInterval(t); clearTimeout(t0); };
}

module.exports = { fichadasAbiertas, turnoDiaSinLanzar, revisarTurnoSinLanzar, revisarFichadasAbiertas, correrUnaVezPorDia, iniciarAvisosOperativos, horaArgentina, TIPOS_OPERATIVOS: ["PROD_SIN_LANZAR", "FICHADAS_ABIERTAS"] };
