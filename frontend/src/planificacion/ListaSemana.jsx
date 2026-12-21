import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, ClipboardList, Pencil, Plus, Tag, Trash2, X } from "lucide-react";
import { Boton, Vacio, Barra } from "../produccion/ui";
import { api, num, sinSemi } from "../produccion/util";

const EASE = [0.22, 1, 0.36, 1];

function Renglon({ item, i, onCambio, toast }) {
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState(false);
  const [cant, setCant] = useState(String(item.cantidad_semana));
  const [quitar, setQuitar] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const deMas = item.asignado > item.cantidad_semana;
  const restante = Math.max(0, item.cantidad_semana - item.asignado);
  const estado = deMas
    ? { c: "#fb7185", bg: "rgba(251,113,133,0.12)", bd: "rgba(251,113,133,0.35)", texto: "Asignado de más" }
    : restante > 0
      ? { c: "#a1a1aa", bg: "rgba(255,255,255,0.05)", bd: "rgba(255,255,255,0.1)", texto: `Falta repartir ${num(restante)}` }
      : { c: "#34d399", bg: "rgba(52,211,153,0.12)", bd: "rgba(52,211,153,0.35)", texto: "Repartido" };

  const guardar = async () => {
    setOcupado(true);
    try {
      await api(`/api/prod/plan/items/${item.id}`, { method: "PUT", body: { cantidad: Number(cant) } });
      setEditando(false);
      onCambio();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setOcupado(false);
    }
  };
  const [conCargas, setConCargas] = useState(null);
  const borrar = async (forzar = false) => {
    setOcupado(true);
    try {
      const r = await api(`/api/prod/plan/items/${item.id}${forzar ? "?con_cargas=1" : ""}`, { method: "DELETE" });
      if (r?.cargas_eliminadas) toast(`${item.lote} quitado, con ${r.cargas_eliminadas} ${r.cargas_eliminadas === 1 ? "carga" : "cargas"}${r.materiales_devueltos ? " (materia prima devuelta al stock)" : ""}.`);
      setConCargas(null);
      onCambio();
    } catch (e) {
      // Ya hay producción cargada: se pide confirmar antes de borrarla.
      if (e.status === 409 && e.datos?.tiene_cargas) setConCargas(e.message);
      else {
        toast(e.message, "error");
        setQuitar(false);
      }
    } finally {
      setOcupado(false);
    }
  };

  return (
    <motion.li
      layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: EASE, delay: Math.min(i * 0.04, 0.3) }}
      className="rounded-2xl border border-white/[0.08] bg-[#121216] overflow-hidden hover:border-white/[0.14] transition-colors">
      <button onClick={() => setAbierto((v) => !v)} aria-expanded={abierto} className="w-full flex items-center gap-3 px-4 py-3.5 text-left cursor-pointer">
        <span className="shrink-0 font-mono text-[10.5px] font-extrabold text-[#FFD60A] bg-[#FFD60A]/[0.1] border border-[#FFD60A]/25 rounded-lg px-2 py-1 tracking-tight">{item.lote}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-bold text-white truncate">{sinSemi(item.nombre)}</span>
          <span className="mt-1 flex items-center gap-2">
            <span className="flex-1 max-w-[220px]"><Barra total={item.cantidad_semana} hecho={item.producido} asignado={item.asignado} /></span>
            <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">{num(item.producido)}/{num(item.cantidad_semana)}</span>
          </span>
        </span>
        <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold tabular-nums"
          style={{ background: estado.bg, color: estado.c, border: `1px solid ${estado.bd}` }}>
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: estado.c }} />{estado.texto}
        </span>
        <ChevronDown size={16} className={`shrink-0 text-zinc-500 transition-transform duration-300 ${abierto ? "rotate-180" : ""}`} />
      </button>

      <AnimatePresence initial={false}>
        {abierto && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: EASE }} className="overflow-hidden">
            <div className="px-4 pb-4 pt-1 border-t border-white/[0.05]">
              <p className="text-[13px] text-zinc-400 tabular-nums mt-2.5">
                Se pidieron <b className="text-zinc-100">{num(item.cantidad_semana)}</b> · producidas <b className="text-emerald-300">{num(item.producido)}</b>
                {item.por_aprobar > 0 && <> · <b className="text-[#FFD60A]">{num(item.por_aprobar)}</b> esperan aprobación</>}
              </p>
              {item.notas && (
                <p className="mt-1.5 inline-flex items-start gap-1.5 text-[12.5px] text-zinc-400 italic">
                  <Tag size={12} className="shrink-0 mt-0.5 text-zinc-500" /> “{item.notas}”
                </p>
              )}
              {editando ? (
                <div className="mt-3 flex items-center gap-2">
                  <input type="number" inputMode="numeric" min="1" value={cant} onChange={(e) => setCant(e.target.value)} onKeyDown={(e) => e.key === "Enter" && guardar()} autoFocus className="w-28 min-h-[40px] rounded-xl bg-[#17171c] border border-white/[0.12] px-3 text-sm text-white focus:outline-none focus:border-[#FF5A00]/70" />
                  <Boton variante="naranja" onClick={guardar} disabled={ocupado} icono={Check}>Guardar</Boton>
                  <Boton variante="fantasma" onClick={() => { setEditando(false); setCant(String(item.cantidad_semana)); }} icono={X} aria-label="Cancelar" />
                </div>
              ) : quitar ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-[13px] text-rose-200 basis-full sm:basis-auto">{conCargas || `¿Quitar ${item.lote} de la semana? También sale de sus turnos (y de la tablet).`}</span>
                  <Boton variante="peligro" onClick={() => borrar(!!conCargas)} disabled={ocupado} className="!min-h-[34px] !px-3 !text-xs">{conCargas ? "Quitar igual" : "Quitar"}</Boton>
                  <Boton variante="fantasma" onClick={() => { setQuitar(false); setConCargas(null); }} className="!min-h-[34px] !px-3 !text-xs">No</Boton>
                </div>
              ) : (
                <div className="mt-2.5 flex gap-1.5 -ml-2">
                  <button onClick={() => setEditando(true)} className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"><Pencil size={14} /> Cambiar cantidad</button>
                  <button onClick={() => setQuitar(true)} className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-semibold text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"><Trash2 size={14} /> Quitar</button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

export default function ListaSemana({ items, onAgregar, onCambio, toast }) {
  return (
    <section aria-label="Lo que se produce esta semana" className="mt-6">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-[16px] font-extrabold text-white flex items-center gap-2">
          Qué se produce esta semana
          <span className="inline-grid place-items-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-white/[0.08] text-[12px] font-bold text-zinc-300">{items.length}</span>
        </h2>
        {items.length > 0 && <Boton variante="fantasma" icono={Plus} onClick={onAgregar} className="!min-h-[36px] !px-3 !text-[13px]">Agregar</Boton>}
      </div>
      {items.length === 0 ? (
        <Vacio icono={ClipboardList} titulo="Nada planificado todavía" texto="">
          <Boton variante="primario" icono={Plus} onClick={onAgregar}>Agregar a la lista</Boton>
        </Vacio>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {items.map((it, i) => (
            <Renglon key={it.id} item={it} i={i} onCambio={onCambio} toast={toast} />
          ))}
        </ul>
      )}
    </section>
  );
}
