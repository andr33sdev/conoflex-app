// Gantt de producción con eje de tiempo y zoom (de 1 hora a 1 día).
// Cada máquina es una fila; dentro de la fila, lo planificado para un turno arranca al inicio del
// turno (Día 06–18, Noche 18–06). El ancho de cada barra es la duración real = cantidad × tiempo por
// pieza (de la ingeniería del semielaborado); si no hay tiempo cargado, se reparte la ventana del turno.
// Las cosas que se pisan en el tiempo se apilan en carriles, así se ven en simultáneo.
// El zoom cambia la densidad del eje. Tocar una barra abre el panel del turno.
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { diaMes, nombreDia, num, sinSemi, hoyISO } from "../produccion/util";

// Ventana horaria de cada turno (horas del día; Noche cruza a la madrugada siguiente).
const TURNO = { DIA: [6, 18], NOCHE: [18, 30] };

// Niveles de zoom: cuántas horas abarca cada marca del eje y cuántos px mide una hora.
const ZOOMS = [
  { id: "1h", label: "1 h", paso: 1, px: 54 },
  { id: "3h", label: "3 h", paso: 3, px: 24 },
  { id: "6h", label: "6 h", paso: 6, px: 15 },
  { id: "12h", label: "Turno", paso: 12, px: 10 },
  { id: "dia", label: "Día", paso: 24, px: 6 },
];

const COLOR = { planificado: "#FF5A00", tablet: "#38bdf8", cargado: "#FFD60A", aprobado: "#34d399" };
const LEYENDA = [["planificado", "Planificado"], ["tablet", "En tablet"], ["cargado", "Cargado"], ["aprobado", "Aprobado"]];

function estadoDe(a, lanzado) {
  if (a.real && a.real.estado === "APROBADA") return "aprobado";
  if (a.real) return "cargado";
  if (lanzado) return "tablet";
  return "planificado";
}

const RULER_H = 52;
const ROW_H = 48; // alto mínimo de una fila (1 carril)
const LANE_H = 42; // alto de cada carril apilado

const altoFila = (lanes) => Math.max(ROW_H, lanes * LANE_H + 8);

export default function GanttSemana({ plan, maquinas, onAbrirTurno }) {
  const [zoomId, setZoomId] = useState("3h");
  const zoom = ZOOMS.find((z) => z.id === zoomId) || ZOOMS[1];
  const px = zoom.px;

  const dias = useMemo(() => plan?.dias || [], [plan]);
  const asigs = useMemo(() => plan?.asignaciones || [], [plan]);
  const turnos = useMemo(() => plan?.turnos || [], [plan]);
  const hoy = hoyISO();

  // Máquinas: las activas + cualquiera con asignaciones esta semana (+ "sin máquina" si hace falta).
  const filas = useMemo(() => {
    const idsConAsig = new Set(asigs.map((a) => a.maquina_id).filter(Boolean));
    const l = maquinas.filter((m) => m.activa || idsConAsig.has(m.id));
    if (asigs.some((a) => !a.maquina_id)) l.push({ id: null, nombre: "Sin máquina" });
    return l;
  }, [maquinas, asigs]);

  const totalHoras = dias.length * 24;
  const ancho = totalHoras * px;
  const lanzadoDe = (fecha, turno) => !!turnos.find((t) => t.fecha === fecha && t.turno === turno)?.lanzado;

  // Barras + alto de cada fila. Cada asignación arranca al inicio de su turno; su ancho es la duración
  // real (cantidad × tiempo por pieza de la ingeniería). Si no hay tiempo cargado, se reparte la ventana
  // del turno (∝ cantidad). Lo que se pisa en el tiempo se apila en carriles → se ve en simultáneo.
  const porFila = useMemo(() => {
    const calc = (maquinaId) => {
      const raw = [];
      for (let d = 0; d < dias.length; d++) {
        for (const turno of ["DIA", "NOCHE"]) {
          const [ini, fin] = TURNO[turno];
          const dur = fin - ini;
          const grupo = asigs.filter((a) => a.fecha === dias[d] && a.turno === turno && (a.maquina_id || null) === maquinaId);
          if (!grupo.length) continue;
          const lanzado = lanzadoDe(dias[d], turno);
          const totCant = grupo.reduce((s, a) => s + (a.real ? a.real.buenas : a.cantidad || 0), 0) || grupo.length;
          for (const a of grupo) {
            const cant = a.real ? a.real.buenas : a.cantidad || 0;
            const t = Number(a.tiempo_pieza_seg) || 0;
            const durH = t > 0 ? Math.max((cant * t) / 3600, 0.25) : (totCant ? (cant || 1) / totCant : 1 / grupo.length) * dur;
            const startH = d * 24 + ini;
            raw.push({ a, startH, endH: startH + durH, estado: estadoDe(a, lanzado), fecha: dias[d], turno });
          }
        }
      }
      // Reparto en carriles: cada barra va al primer carril libre a esa altura de tiempo.
      raw.sort((x, y) => x.startH - y.startH || y.endH - x.endH);
      const laneEnds = [];
      for (const b of raw) {
        let lane = laneEnds.findIndex((e) => e <= b.startH + 1e-6);
        if (lane < 0) { lane = laneEnds.length; laneEnds.push(b.endH); } else laneEnds[lane] = b.endH;
        b.lane = lane;
      }
      const lanes = Math.max(1, laneEnds.length);
      const barras = raw.map((b) => ({ a: b.a, estado: b.estado, fecha: b.fecha, turno: b.turno, lane: b.lane, left: b.startH * px, width: Math.max((b.endH - b.startH) * px, 6) }));
      return { barras, lanes };
    };
    return filas.map((m) => {
      const { barras, lanes } = calc(m.id ?? null);
      return { m, barras, lanes, alto: altoFila(lanes) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filas, asigs, dias, turnos, px]);

  // Marcas del eje (según el zoom) y líneas divisorias por día.
  const marcas = [];
  for (let h = 0; h <= totalHoras; h += zoom.paso) {
    const d = Math.floor(h / 24);
    const horaDia = h % 24;
    marcas.push({ left: h * px, dia: dias[d], horaDia, finDia: horaDia === 0 });
  }

  // Línea de "ahora" si la semana incluye hoy.
  const idxHoy = dias.indexOf(hoy);
  const ahora = new Date();
  const nowLeft = idxHoy >= 0 ? (idxHoy * 24 + ahora.getHours() + ahora.getMinutes() / 60) * px : -1;

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}
      className="rounded-2xl border border-white/[0.07] bg-[#0f0f12] overflow-hidden">
      {/* Controles de zoom */}
      <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b border-white/[0.06]">
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Gantt de producción</span>
        <div className="flex items-center gap-1 rounded-xl bg-white/[0.05] border border-white/[0.07] p-0.5">
          {ZOOMS.map((z) => (
            <button key={z.id} onClick={() => setZoomId(z.id)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer ${zoom.id === z.id ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>
              {z.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex">
        {/* Columna fija de máquinas */}
        <div className="shrink-0 w-[150px] sm:w-[170px] border-r border-white/[0.07] bg-[#0f0f12] z-10">
          <div style={{ height: RULER_H }} className="border-b border-white/[0.07] flex items-end px-3 pb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Máquina</span>
          </div>
          {porFila.map(({ m, alto }, i) => (
            <div key={m.id ?? "sin"} style={{ height: alto }} className={`flex items-center px-3 border-b border-white/[0.04] ${i % 2 ? "bg-white/[0.012]" : ""}`}>
              <span className="text-[13px] font-semibold text-zinc-200 leading-tight truncate">{m.nombre}</span>
            </div>
          ))}
        </div>

        {/* Eje de tiempo + barras (scroll horizontal) */}
        <div className="overflow-x-auto custom-scrollbar flex-1">
          <div style={{ width: ancho, minWidth: "100%" }} className="relative">
            {/* Regla: día arriba, hora abajo */}
            <div style={{ height: RULER_H }} className="relative border-b border-white/[0.07]">
              {dias.map((d, i) => (
                <div key={d} style={{ left: i * 24 * px, width: 24 * px }}
                  className={`absolute top-0 h-[26px] flex items-center justify-center text-[12px] font-extrabold capitalize border-l border-white/[0.06] ${d === hoy ? "text-[#ff8a4d] bg-[#FF5A00]/[0.06]" : "text-zinc-200"}`}>
                  <span className="truncate px-1">{nombreDia(d)} {diaMes(d)}</span>
                </div>
              ))}
              {marcas.map((mk, i) => (
                !mk.finDia && mk.dia && (
                  <div key={i} style={{ left: mk.left }} className="absolute bottom-1 text-[10px] text-zinc-500 tabular-nums -translate-x-1/2">
                    {String(mk.horaDia).padStart(2, "0")}
                  </div>
                )
              ))}
            </div>

            {/* Filas con barras */}
            {porFila.map(({ m, barras, alto }, i) => (
              <div key={m.id ?? "sin"} style={{ height: alto }} className={`relative border-b border-white/[0.04] ${i % 2 ? "bg-white/[0.012]" : ""}`}>
                {/* líneas verticales de la grilla */}
                {marcas.map((mk, j) => (
                  <div key={j} style={{ left: mk.left }} className={`absolute top-0 bottom-0 border-l ${mk.finDia ? "border-white/[0.07]" : "border-white/[0.03]"}`} />
                ))}
                {barras.map((b, k) => {
                  const color = COLOR[b.estado];
                  const cant = b.a.real ? b.a.real.buenas : b.a.cantidad;
                  return (
                    <button key={k} onClick={() => onAbrirTurno(b.fecha, b.turno)}
                      style={{ left: b.left + 2, width: b.width - 4, top: 5 + b.lane * LANE_H, height: LANE_H - 10, background: `${color}22`, borderColor: `${color}99`, borderLeft: `3px solid ${color}` }}
                      title={`${sinSemi(b.a.semielaborado_nombre)} · ${num(cant)} u${b.a.operario ? ` · ${b.a.operario}` : ""}`}
                      className="absolute rounded-md border overflow-hidden px-1.5 text-left hover:brightness-125 transition-all cursor-pointer flex flex-col justify-center">
                      <span className="block text-[11px] font-semibold text-white leading-[1.15] truncate">{sinSemi(b.a.semielaborado_nombre)}</span>
                      {b.width > 64 && <span className="block text-[10px] text-zinc-300/80 tabular-nums leading-none truncate mt-0.5">{num(cant)} u</span>}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* Línea de ahora */}
            {nowLeft >= 0 && (
              <div style={{ left: nowLeft, top: RULER_H }} className="absolute bottom-0 w-px bg-[#FF5A00] z-20 pointer-events-none">
                <span className="absolute -top-1 -left-1 w-2 h-2 rounded-full bg-[#FF5A00]" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5 border-t border-white/[0.06] text-[11px] text-zinc-400">
        {LEYENDA.map(([k, t]) => (
          <span key={k} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: COLOR[k] }} />{t}</span>
        ))}
        <span className="inline-flex items-center gap-1.5 ml-auto text-zinc-500"><span className="w-2.5 h-2.5 rounded-full bg-[#FF5A00]" /> Ahora</span>
      </div>
    </motion.div>
  );
}
