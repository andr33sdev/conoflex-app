// Vista principal del día: una grilla que se lee de un vistazo, MÁQUINA por TURNO.
// Para cada máquina se ve qué produce de día y de noche, en qué estado, y las acciones
// (activar en tablet, aprobar lo cargado) quedan a la mano.
import { useRef, useState } from "react";
import { AnimatePresence, motion, Reorder, useDragControls } from "framer-motion";
import { AlertTriangle, Check, Cog, Copy, GripVertical, Moon, Rocket, Sun, User } from "lucide-react";
import { Boton, Chip, Barra } from "../produccion/ui";
import { api, diaCorto, diaMes, nombreDia, num, sinSemi } from "../produccion/util";
import { estadoTurno, problemasDeTurno } from "./reglas";

const SIN_MAQUINA = "sin-maquina";
const EASE = [0.22, 1, 0.36, 1];
const SPRING = { type: "spring", stiffness: 440, damping: 34 };
const COLS = "minmax(112px, 176px) 1fr 1fr";

// Estado visual de una asignación (color + etiqueta corta).
function estadoAsig(a, lanzado) {
  if (a.real && a.real.estado === "APROBADA") return { c: "#34d399", texto: "Aprobado" };
  if (a.real) return { c: "#FFD60A", texto: "Por aprobar" };
  if (lanzado) return { c: "#38bdf8", texto: "En tablet" };
  if (problemasDeTurno([a]).length) return { c: "#ff8a4d", texto: "Faltan datos" };
  return { c: "#FF5A00", texto: "Planificado" };
}

const iniciales = (n) => (n ? n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() : "");

function Tarjeta({ a, lanzado, onAbrir, onAprobar, onSoltarCard }) {
  const e = estadoAsig(a, lanzado);
  const cant = a.real ? a.real.buenas : a.cantidad;
  const pendientes = a.real?.cargas_pendientes?.length ? a.real.cargas_pendientes : null;
  const enMarcha = a.real || lanzado;
  // Evita que el click abra el panel del turno cuando en realidad se estaba arrastrando la tarjeta.
  const arrastrado = useRef(false);
  return (
    <motion.div
      drag={!!onSoltarCard} dragSnapToOrigin dragElastic={0.18} dragMomentum={false}
      onDragStart={() => { arrastrado.current = true; }}
      onDragEnd={(ev, info) => { if (onSoltarCard) onSoltarCard(a, info.point); setTimeout(() => { arrastrado.current = false; }, 60); }}
      whileHover={{ y: -2 }} whileDrag={{ scale: 1.04, zIndex: 50, boxShadow: "0 24px 50px -12px rgba(0,0,0,0.9)" }} transition={SPRING}
      className="group relative rounded-2xl overflow-hidden border border-white/[0.09] shadow-[0_6px_20px_-12px_rgba(0,0,0,0.9)]"
      style={{ background: `linear-gradient(135deg, ${e.c}18 0%, #16161b 46%)` }}>
      <span className="absolute inset-y-0 left-0 w-[4px]" style={{ background: e.c, boxShadow: `0 0 14px ${e.c}cc` }} />
      <button onClick={() => { if (arrastrado.current) return; onAbrir(); }} className="w-full text-left pl-4 pr-3 pt-2.5 pb-2.5 cursor-pointer">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[14px] font-bold text-white leading-snug min-w-0 truncate">{sinSemi(a.semielaborado_nombre)}</p>
          <span className="shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[10px] font-extrabold uppercase tracking-wide"
            style={{ background: `${e.c}1f`, color: e.c, border: `1px solid ${e.c}55` }}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: e.c }} />{e.texto}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-2 flex-wrap">
          <span className="text-[15px] font-extrabold text-white tabular-nums leading-none">{num(cant)}<span className="text-[11px] font-bold text-zinc-500 ml-0.5">u</span></span>
          {a.operario ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] border border-white/[0.08] pl-0.5 pr-2 py-0.5">
              <span className="w-4 h-4 rounded-full grid place-items-center text-[8px] font-extrabold bg-gradient-to-br from-[#FF5A00] to-[#ff8a4d] text-black">{iniciales(a.operario)}</span>
              <span className="text-[11px] font-semibold text-zinc-300 max-w-[110px] truncate">{a.operario}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500"><User size={11} /> sin operario</span>
          )}
        </div>
        {a.motivo && <p className="mt-1 text-[11.5px] text-zinc-500 truncate" title={a.motivo}>· {a.motivo}</p>}
        {enMarcha && (
          <div className="mt-2">
            <Barra total={a.cantidad} hecho={a.real ? a.real.buenas : 0} asignado={a.cantidad} />
          </div>
        )}
      </button>
      {pendientes && (
        <div className="px-3 pb-2.5 -mt-0.5">
          <button onClick={() => onAprobar(pendientes)} className="w-full inline-flex items-center justify-center gap-1.5 text-[12px] font-bold text-emerald-200 bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 rounded-lg py-1.5 cursor-pointer transition-colors">
            <Check size={14} /> Aprobar carga
          </button>
        </div>
      )}
    </motion.div>
  );
}

// Una celda = lo que hace una máquina en un turno. Vacía => "Libre" (abre el turno para asignar).
// Los data-attrs permiten detectar sobre qué turno/máquina se suelta una tarjeta arrastrada.
function Celda({ asigs, lanzado, sinProd, onAbrir, onAprobar, turno, maqId, onSoltarCard }) {
  const attrs = { "data-celda": "1", "data-turno": turno, "data-maq": String(maqId) };
  if (sinProd) return <div {...attrs} className="rounded-2xl border border-white/[0.05] bg-white/[0.015] grid place-items-center text-[12px] text-zinc-600 min-h-[76px]">No se produce</div>;
  if (!asigs.length)
    return (
      <button {...attrs} onClick={onAbrir} className="group w-full h-full min-h-[76px] rounded-2xl border border-dashed border-white/[0.12] hover:border-[#FF5A00]/60 hover:bg-[#FF5A00]/[0.05] grid place-items-center cursor-pointer transition-colors">
        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-zinc-600 group-hover:text-[#ff8a4d] transition-colors">
          <span className="w-5 h-5 rounded-full grid place-items-center border border-white/[0.14] group-hover:border-[#FF5A00]/60 text-lg leading-none pb-0.5">+</span> Libre
        </span>
      </button>
    );
  return (
    <div {...attrs} className="flex flex-col gap-2">
      {asigs.map((a) => (
        <Tarjeta key={a.id} a={a} lanzado={lanzado} onAbrir={onAbrir} onAprobar={onAprobar} onSoltarCard={onSoltarCard} />
      ))}
    </div>
  );
}

// Encabezado de una columna de turno: su estado y el botón de activar en tablet cuando está listo.
function CabeceraTurno({ turno, info, asigs, ocupado, onActivar }) {
  const noche = turno === "NOCHE";
  const Icono = noche ? Moon : Sun;
  const est = estadoTurno(info, asigs);
  const problemas = problemasDeTurno(asigs);
  const listo = !info?.lanzado && !info?.sin_produccion && asigs.length > 0 && problemas.length === 0;
  const faltan = !info?.lanzado && asigs.length > 0 && problemas.length > 0;
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border px-3 py-2"
      style={noche
        ? { background: "linear-gradient(135deg, rgba(56,189,248,0.14), transparent 70%)", borderColor: "rgba(56,189,248,0.22)" }
        : { background: "linear-gradient(135deg, rgba(255,214,10,0.14), transparent 70%)", borderColor: "rgba(255,214,10,0.22)" }}>
      <span className={`inline-flex items-center gap-2 text-[12.5px] font-extrabold uppercase tracking-wider ${noche ? "text-sky-300" : "text-[#FFD60A]"}`}>
        <span className={`w-6 h-6 rounded-lg grid place-items-center ${noche ? "bg-sky-400/15" : "bg-[#FFD60A]/15"}`}><Icono size={14} /></span>
        {noche ? "Noche" : "Día"}
      </span>
      {listo ? (
        <Boton variante="naranja" icono={Rocket} onClick={onActivar} disabled={ocupado} className="!min-h-[32px] !px-3 !text-[11.5px]">Activar en tablet</Boton>
      ) : faltan ? (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FFD60A]"><AlertTriangle size={12} /> faltan datos</span>
      ) : (
        <Chip tono={est.tono}>{est.texto}</Chip>
      )}
    </div>
  );
}

// Una fila = una máquina, con su etiqueta y las celdas de Día y Noche.
function Fila({ maq, i, asigsDia, asigsDe, infoDe, onAbrirTurno, diaSel, aprobar, onSoltarCard }) {
  const id = maq === SIN_MAQUINA ? SIN_MAQUINA : maq.id;
  const nombre = maq === SIN_MAQUINA ? "Sin máquina" : maq.nombre;
  const sinMaq = maq === SIN_MAQUINA;
  const cuenta = asigsDia.filter((a) => (sinMaq ? !a.maquina_id : a.maquina_id === id)).length;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: EASE, delay: Math.min(i * 0.035, 0.3) }}
      className="grid gap-2.5 items-stretch" style={{ gridTemplateColumns: COLS }}>
      <div className={`flex items-center gap-2.5 rounded-2xl px-3 py-2.5 border ${sinMaq ? "border-[#FFD60A]/25 bg-[#FFD60A]/[0.06]" : "border-white/[0.07] bg-[#131317]"}`}>
        <span className={`shrink-0 w-9 h-9 rounded-xl grid place-items-center ${sinMaq ? "bg-[#FFD60A]/15 text-[#FFD60A]" : "bg-gradient-to-br from-white/[0.12] to-white/[0.02] text-zinc-300"}`}>
          <Cog size={17} />
        </span>
        <div className="min-w-0">
          <span className={`block text-[13.5px] font-bold truncate ${sinMaq ? "text-[#FFD60A]" : "text-white"}`}>{nombre}</span>
          <span className="block text-[11px] text-zinc-500">{cuenta ? `${cuenta} ${cuenta === 1 ? "producción" : "producciones"}` : "libre hoy"}</span>
        </div>
      </div>
      {["DIA", "NOCHE"].map((turno) => (
        <Celda key={turno} turno={turno} maqId={id} onSoltarCard={onSoltarCard} asigs={asigsDe(id, turno)} lanzado={!!infoDe(turno)?.lanzado} sinProd={!!infoDe(turno)?.sin_produccion} onAbrir={() => onAbrirTurno(diaSel, turno)} onAprobar={aprobar} />
      ))}
    </motion.div>
  );
}

// Fila arrastrable (↕) para reordenar máquinas. Solo el handle (⋮⋮) inicia el arrastre,
// así los clics en las tarjetas siguen funcionando.
function FilaReorder({ maq, asigsDia, asigsDe, infoDe, onAbrirTurno, diaSel, aprobar, onSoltar, onSoltarCard }) {
  const controls = useDragControls();
  const id = maq.id;
  const cuenta = asigsDia.filter((a) => a.maquina_id === id).length;
  return (
    <Reorder.Item value={maq} dragListener={false} dragControls={controls} onDragEnd={onSoltar}
      whileDrag={{ scale: 1.012, boxShadow: "0 18px 40px -12px rgba(0,0,0,0.85)", zIndex: 30 }}
      className="grid gap-2.5 items-stretch list-none" style={{ gridTemplateColumns: COLS }}>
      <div className="flex items-center gap-2 rounded-2xl pl-2 pr-3 py-2.5 border border-white/[0.07] bg-[#131317]">
        <button onPointerDown={(e) => { e.preventDefault(); controls.start(e); }} style={{ touchAction: "none" }}
          className="shrink-0 text-zinc-600 hover:text-zinc-300 cursor-grab active:cursor-grabbing transition-colors" aria-label="Arrastrar para reordenar">
          <GripVertical size={16} />
        </button>
        <span className="shrink-0 w-9 h-9 rounded-xl grid place-items-center bg-gradient-to-br from-white/[0.12] to-white/[0.02] text-zinc-300"><Cog size={16} /></span>
        <div className="min-w-0">
          <span className="block text-[13.5px] font-bold truncate text-white">{maq.nombre}</span>
          <span className="block text-[11px] text-zinc-500">{cuenta ? `${cuenta} ${cuenta === 1 ? "producción" : "producciones"}` : "libre hoy"}</span>
        </div>
      </div>
      {["DIA", "NOCHE"].map((turno) => (
        <Celda key={turno} turno={turno} maqId={id} onSoltarCard={onSoltarCard} asigs={asigsDe(id, turno)} lanzado={!!infoDe(turno)?.lanzado} sinProd={!!infoDe(turno)?.sin_produccion} onAbrir={() => onAbrirTurno(diaSel, turno)} onAprobar={aprobar} />
      ))}
    </Reorder.Item>
  );
}

export default function VistaDia({ plan, maquinas, onAbrirTurno, onCambio, onMaquinasCambio, toast }) {
  const [elegido, setElegido] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const hoy = new Date().toISOString().slice(0, 10);
  const dias = plan.dias;
  const diaSel = elegido && dias.includes(elegido) ? elegido : dias.includes(hoy) ? hoy : dias[0];

  const infoDe = (turno) => plan.turnos.find((t) => t.fecha === diaSel && t.turno === turno);
  const asigsDia = plan.asignaciones.filter((a) => a.fecha === diaSel);

  // Filas = máquinas activas + las que tengan algo asignado ese día + "Sin máquina" si hace falta.
  const activas = maquinas.filter((m) => m.activa);
  const idsConAsig = new Set(asigsDia.map((a) => a.maquina_id).filter(Boolean));
  const extras = maquinas.filter((m) => !m.activa && idsConAsig.has(m.id));
  const filas = [...activas, ...extras];
  const haySinMaquina = asigsDia.some((a) => !a.maquina_id);

  // Orden local de las máquinas (se arrastran ↕). Se guarda como una lista de ids; las máquinas nuevas
  // o las que no estén en esa lista se agregan al final, respetando el orden del servidor.
  const [idsManual, setIdsManual] = useState(null);
  const orden = idsManual
    ? [...idsManual.map((id) => filas.find((m) => m.id === id)).filter(Boolean), ...filas.filter((m) => !idsManual.includes(m.id))]
    : filas;
  const reordenar = (nuevo) => setIdsManual(nuevo.map((m) => m.id));
  const guardarOrden = async () => {
    const ids = (idsManual || filas.map((m) => m.id)).filter(Boolean);
    try {
      await api("/api/prod/maquinas/orden", { method: "PUT", body: { ids } });
      if (onMaquinasCambio) onMaquinasCambio();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  const asigsDe = (maqId, turno) =>
    asigsDia.filter((a) => a.turno === turno && (maqId === SIN_MAQUINA ? !a.maquina_id : a.maquina_id === maqId));

  const llamar = async (fn, ok) => {
    setOcupado(true);
    try {
      await fn();
      if (ok) toast(ok);
      onCambio();
    } catch (e) {
      toast(e.problemas?.length ? `${e.message} ${e.problemas[0]}` : e.message, "error");
    } finally {
      setOcupado(false);
    }
  };
  const activar = (turno) => llamar(() => api("/api/prod/turnos/lanzar", { method: "POST", body: { fecha: diaSel, turno } }), "Turno activado: ya aparece en la tablet");
  const aprobar = (ids) => llamar(async () => { for (const id of ids) await api(`/api/prod/cargas/${id}/aprobar`, { method: "PUT" }); }, ids.length > 1 ? "Cargas aprobadas" : "Carga aprobada");

  // Arrastrar una tarjeta al otro turno de la MISMA máquina ofrece replicarla (sin operario).
  const [replica, setReplica] = useState(null); // { a, turnoDestino }
  const onSoltarCard = (a, point) => {
    for (const el of document.elementsFromPoint(point.x, point.y)) {
      const celda = el.closest?.("[data-celda]");
      if (celda && celda.dataset.turno && celda.dataset.turno !== a.turno) {
        const maqA = a.maquina_id == null ? SIN_MAQUINA : String(a.maquina_id);
        if (celda.dataset.maq === maqA) setReplica({ a, turnoDestino: celda.dataset.turno });
        return;
      }
    }
  };
  const replicar = async () => {
    if (!replica) return;
    const { a, turnoDestino } = replica;
    setReplica(null);
    await llamar(
      () => api("/api/prod/asignaciones", { method: "POST", body: { item_id: a.item_id, fecha: a.fecha, turno: turnoDestino, cantidad: a.cantidad, maquina_id: a.maquina_id } }),
      `Replicado en el turno ${turnoDestino === "NOCHE" ? "noche" : "día"}`,
    );
  };

  const filaProps = { asigsDia, asigsDe, infoDe, onAbrirTurno, diaSel, aprobar, onSoltarCard };

  return (
    <section aria-label="Producción del día por máquina">
      {/* Selector de día */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-2 mb-4">
        {dias.map((fecha) => {
          const sel = fecha === diaSel;
          const conCosas = plan.asignaciones.some((a) => a.fecha === fecha);
          return (
            <motion.button key={fecha} whileTap={{ scale: 0.95 }} onClick={() => setElegido(fecha)}
              className={`relative shrink-0 min-w-[62px] py-2.5 rounded-2xl border text-center cursor-pointer transition-colors ${sel ? "bg-gradient-to-b from-[#FF5A00] to-[#e64e00] border-[#FF5A00] text-black shadow-[0_10px_26px_-8px_rgba(255,90,0,0.6)]" : "bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]"}`}>
              <span className="block text-[11px] font-extrabold uppercase">{diaCorto(fecha)}</span>
              <span className={`block text-xl font-extrabold tabular-nums leading-tight ${sel ? "text-black" : "text-white"}`}>{diaMes(fecha).split(" ")[0]}</span>
              {fecha === hoy && <span className={`absolute top-1 right-1.5 text-[8px] font-extrabold ${sel ? "text-black/70" : "text-[#FF5A00]"}`}>HOY</span>}
              {conCosas && !sel && <span className="absolute left-1/2 -translate-x-1/2 bottom-1.5 w-1 h-1 rounded-full bg-[#FF5A00]" />}
            </motion.button>
          );
        })}
      </div>

      <p className="text-[15px] font-extrabold text-white mb-3 capitalize">{nombreDia(diaSel)} {diaMes(diaSel)}</p>

      {filas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.12] p-6 text-center text-sm text-zinc-500">
          Todavía no hay máquinas cargadas. Agregalas desde el botón “Máquinas”.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {/* Encabezados de turno */}
          <div className="grid gap-2.5 items-stretch" style={{ gridTemplateColumns: COLS }}>
            <div className="flex items-end px-1 pb-1"><span className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-zinc-600">Máquina</span></div>
            <CabeceraTurno turno="DIA" info={infoDe("DIA")} asigs={asigsDia.filter((a) => a.turno === "DIA")} ocupado={ocupado} onActivar={() => activar("DIA")} />
            <CabeceraTurno turno="NOCHE" info={infoDe("NOCHE")} asigs={asigsDia.filter((a) => a.turno === "NOCHE")} ocupado={ocupado} onActivar={() => activar("NOCHE")} />
          </div>
          {haySinMaquina && <Fila maq={SIN_MAQUINA} i={0} {...filaProps} />}
          <Reorder.Group axis="y" values={orden} onReorder={reordenar} className="flex flex-col gap-2.5 m-0 p-0">
            {orden.map((m) => (
              <FilaReorder key={m.id} maq={m} {...filaProps} onSoltar={guardarOrden} />
            ))}
          </Reorder.Group>
        </div>
      )}

      <div className="flex gap-x-4 gap-y-1 flex-wrap mt-5 pt-3 border-t border-white/[0.08] text-[11px] text-zinc-500">
        {[["#FF5A00", "Planificado"], ["#38bdf8", "En tablet"], ["#FFD60A", "Cargado · por aprobar"], ["#34d399", "Aprobado"]].map(([c, t]) => (
          <span key={t} className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm" style={{ background: c }} />{t}</span>
        ))}
      </div>

      {/* Confirmación de réplica al otro turno */}
      <AnimatePresence>
        {replica && (
          <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setReplica(null)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.div initial={{ scale: 0.92, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} transition={SPRING}
              className="relative w-full max-w-sm rounded-3xl border border-white/[0.1] bg-[#141418] p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
              <div className="flex items-center gap-3 mb-4">
                <span className={`w-11 h-11 rounded-2xl grid place-items-center ${replica.turnoDestino === "NOCHE" ? "bg-sky-400/15 text-sky-300" : "bg-[#FFD60A]/15 text-[#FFD60A]"}`}>
                  {replica.turnoDestino === "NOCHE" ? <Moon size={20} /> : <Sun size={20} />}
                </span>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-extrabold text-white leading-tight">Replicar en el turno {replica.turnoDestino === "NOCHE" ? "noche" : "día"}</h3>
                  <p className="text-[12px] text-zinc-500">Se copia la misma producción, sin operario.</p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3 mb-4">
                <p className="text-[14px] font-bold text-white truncate">{sinSemi(replica.a.semielaborado_nombre)}</p>
                <p className="text-[12px] text-zinc-400 mt-0.5 tabular-nums">{num(replica.a.cantidad)} u · misma ingeniería · sin operario</p>
              </div>
              <div className="flex gap-2">
                <Boton variante="suave" onClick={() => setReplica(null)} className="flex-1">No</Boton>
                <Boton variante="naranja" icono={Copy} onClick={replicar} disabled={ocupado} className="flex-1">Sí, replicar</Boton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
