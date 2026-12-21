// Gantt de producción de la semana: cada máquina es una fila (swimlane) y cada día una columna,
// dividida en Día / Noche. Se lee de un vistazo qué produce cada máquina en cada turno y en qué
// estado. Tocar un turno abre el panel para asignar/editar.
import { motion } from "framer-motion";
import { Moon, Sun } from "lucide-react";
import { diaMes, nombreDia, num, sinSemi, hoyISO } from "../produccion/util";
import { estadoTurno } from "./reglas";

// Mismo criterio de color que la Vista del día, para que todo el módulo hable el mismo idioma.
function colorAsig(a, lanzado) {
  if (a.real && a.real.estado === "APROBADA") return "#34d399"; // aprobado
  if (a.real) return "#FFD60A"; // cargado, por aprobar
  if (lanzado) return "#38bdf8"; // en tablet
  return "#FF5A00"; // planificado
}

const TURNOS = [
  { id: "DIA", label: "Día", Icono: Sun, color: "#FFD60A" },
  { id: "NOCHE", label: "Noche", Icono: Moon, color: "#38bdf8" },
];

const LEYENDA = [
  ["#FF5A00", "Planificado"],
  ["#38bdf8", "En tablet"],
  ["#FFD60A", "Cargado"],
  ["#34d399", "Aprobado"],
];

function Barra({ a, lanzado, onAbrir }) {
  const color = colorAsig(a, lanzado);
  const cant = a.real ? a.real.buenas : a.cantidad;
  return (
    <button
      onClick={onAbrir}
      style={{ borderLeftColor: color }}
      className="w-full text-left rounded-md border border-white/[0.08] border-l-[3px] bg-[#16161b] hover:bg-[#1c1c22] px-2 py-1.5 transition-colors cursor-pointer"
      title={`${sinSemi(a.semielaborado_nombre)} · ${num(cant)} u${a.operario ? ` · ${a.operario}` : ""}`}
    >
      <p className="text-[12px] font-semibold text-white leading-tight truncate">{sinSemi(a.semielaborado_nombre)}</p>
      <p className="text-[11px] text-zinc-500 tabular-nums leading-tight truncate">{num(cant)} u{a.operario ? ` · ${a.operario}` : ""}</p>
    </button>
  );
}

function Celda({ asigs, turnos, fecha, maquinaId, onAbrir }) {
  return (
    <div className="flex flex-col gap-1 p-1.5 border-l border-white/[0.05] min-w-0">
      {TURNOS.map(({ id, Icono, color }) => {
        const info = turnos.find((t) => t.fecha === fecha && t.turno === id);
        const lanzado = !!info?.lanzado;
        const sinProd = info && estadoTurno(info, []) === "sin_produccion";
        const del = asigs.filter((a) => a.fecha === fecha && a.turno === id && (a.maquina_id || null) === maquinaId);
        return (
          <div key={id} className="min-h-[40px] rounded-lg bg-white/[0.015] p-1 flex flex-col gap-1">
            <div className="flex items-center gap-1 px-0.5" style={{ color }}>
              <Icono size={10} />
              <span className="text-[9px] font-bold uppercase tracking-wider opacity-70">{id === "DIA" ? "Día" : "Noche"}</span>
            </div>
            {sinProd ? (
              <span className="text-[11px] text-zinc-600 px-1">No se produce</span>
            ) : del.length ? (
              del.map((a) => <Barra key={a.id} a={a} lanzado={lanzado} onAbrir={() => onAbrir(fecha, id)} />)
            ) : (
              <button onClick={() => onAbrir(fecha, id)} className="w-full rounded-md border border-dashed border-white/[0.08] hover:border-[#FF5A00]/40 text-[11px] text-zinc-600 hover:text-[#FF5A00] py-1 transition-colors cursor-pointer">+</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function GanttSemana({ plan, maquinas, onAbrirTurno }) {
  if (!plan) return null;
  const dias = plan.dias || [];
  const asigs = plan.asignaciones || [];
  const turnos = plan.turnos || [];
  const hoy = hoyISO();

  // Máquinas a mostrar: las activas más cualquiera que tenga algo asignado esta semana.
  const idsConAsig = new Set(asigs.map((a) => a.maquina_id).filter(Boolean));
  const filas = maquinas.filter((m) => m.activa || idsConAsig.has(m.id));
  const haySinMaquina = asigs.some((a) => !a.maquina_id);
  if (haySinMaquina) filas.push({ id: null, nombre: "Sin máquina", activa: true });

  const cols = `180px repeat(${dias.length}, minmax(150px, 1fr))`;
  const minWidth = 180 + dias.length * 150;

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}
      className="rounded-2xl border border-white/[0.07] bg-[#0f0f12] overflow-hidden">
      <div className="overflow-x-auto custom-scrollbar">
        <div style={{ minWidth }}>
          {/* Encabezado: días */}
          <div className="grid sticky top-0 z-10 bg-[#121216]/95 backdrop-blur border-b border-white/[0.07]" style={{ gridTemplateColumns: cols }}>
            <div className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">Máquina</div>
            {dias.map((d) => {
              const esHoy = d === hoy;
              return (
                <div key={d} className={`px-2 py-2.5 text-center border-l border-white/[0.05] ${esHoy ? "bg-[#FF5A00]/[0.06]" : ""}`}>
                  <div className={`text-[12px] font-extrabold capitalize ${esHoy ? "text-[#ff8a4d]" : "text-white"}`}>{nombreDia(d)}</div>
                  <div className="text-[11px] text-zinc-500 tabular-nums">{diaMes(d)}</div>
                </div>
              );
            })}
          </div>

          {/* Filas: una por máquina */}
          {filas.length === 0 ? (
            <div className="px-4 py-10 text-center text-zinc-500 text-sm">No hay máquinas activas ni asignaciones esta semana.</div>
          ) : (
            filas.map((m, i) => (
              <div key={m.id ?? "sin"} className={`grid ${i % 2 ? "bg-white/[0.012]" : ""}`} style={{ gridTemplateColumns: cols }}>
                <div className="px-3 py-2 flex items-center sticky left-0 bg-[#0f0f12] border-r border-white/[0.05]">
                  <span className="text-[13px] font-semibold text-zinc-200 leading-tight">{m.nombre}</span>
                </div>
                {dias.map((d) => (
                  <Celda key={d} asigs={asigs} turnos={turnos} fecha={d} maquinaId={m.id ?? null} onAbrir={onAbrirTurno} />
                ))}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5 border-t border-white/[0.06] text-[11px] text-zinc-400">
        {LEYENDA.map(([c, t]) => (
          <span key={t} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{t}</span>
        ))}
      </div>
    </motion.div>
  );
}
