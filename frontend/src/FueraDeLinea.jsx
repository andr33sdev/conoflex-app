// Módulo "Fuera de línea": lista de semielaborados discontinuos que hay que darles salida hasta agotar stock.
// Por ejemplo, una base compatible que se ofrece solo en la Lista Mayorista en reemplazo de la base habitual,
// con el cliente al tanto. Para cada modelo se ve su stock disponible, el canal de salida, desde cuándo se
// ofrece, en reemplazo de qué y una recomendación simple. Pensado para ser simple de mantener.
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Loader2, PackageX, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { api, num, sinSemi } from "./produccion/util";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmtFecha = (iso) => {
  if (!iso) return null;
  const [a, m, d] = iso.split("-").map(Number);
  return `${d} ${MESES[m - 1]} ${a}`;
};
const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const COLOR_REC = {
  ok: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
  aviso: "text-amber-300 bg-amber-500/10 border-amber-500/30",
  accion: "text-sky-300 bg-sky-500/10 border-sky-500/30",
  baja: "text-rose-300 bg-rose-500/10 border-rose-500/30",
  pausado: "text-zinc-400 bg-white/[0.04] border-white/[0.1]",
};

// Selector buscable de un semielaborado.
function PickerSemi({ semis, valor, onElegir, placeholder, marcarEnLista }) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    if (!abierto) return undefined;
    const cerrar = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false); };
    document.addEventListener("mousedown", cerrar);
    return () => document.removeEventListener("mousedown", cerrar);
  }, [abierto]);
  const filtro = q.trim().toLowerCase();
  const lista = filtro ? semis.filter((s) => sinSemi(s.nombre).toLowerCase().includes(filtro) || String(s.codigo).toLowerCase().includes(filtro)) : semis;
  const sel = semis.find((s) => s.id === valor);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setAbierto((v) => !v)} className="w-full inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-white/[0.1] bg-[#111114] text-left text-sm text-white hover:border-[#FF5A00]/50 cursor-pointer">
        <span className="truncate flex-1">{sel ? `${sel.codigo} · ${sinSemi(sel.nombre)}` : <span className="text-zinc-500">{placeholder}</span>}</span>
        {valor && <X size={15} className="text-zinc-500 hover:text-white shrink-0" onClick={(e) => { e.stopPropagation(); onElegir(null); }} />}
        <ChevronDown size={15} className="text-zinc-500 shrink-0" />
      </button>
      {abierto && (
        <div className="absolute z-30 mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#15151a] shadow-xl shadow-black/50 p-1.5">
          <div className="relative mb-1.5">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o código…" className="w-full h-9 pl-8 pr-3 rounded-lg bg-black/40 border border-white/[0.08] text-sm text-white placeholder-zinc-600 outline-none focus:border-[#FF5A00]/50" />
          </div>
          <div className="max-h-[260px] overflow-y-auto custom-scrollbar">
            {lista.map((s) => {
              const bloqueado = marcarEnLista && s.en_lista && s.id !== valor;
              return (
                <button key={s.id} type="button" disabled={bloqueado} onClick={() => { onElegir(s.id); setAbierto(false); setQ(""); }} className={`w-full text-left px-3 py-2 rounded-lg ${bloqueado ? "opacity-40 cursor-not-allowed" : "hover:bg-white/[0.06] cursor-pointer"} ${s.id === valor ? "bg-[#FF5A00]/[0.12]" : ""}`}>
                  <span className="block text-sm font-semibold text-white truncate">{sinSemi(s.nombre)}</span>
                  <span className="block text-[11px] text-zinc-500">{s.codigo} · stock {num(s.stock_total)}{bloqueado ? " · ya en la lista" : ""}</span>
                </button>
              );
            })}
            {lista.length === 0 && <p className="px-3 py-3 text-xs text-zinc-600">Sin resultados.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

const vacio = { id: null, semielaborado_id: null, reemplaza_a_id: null, canales: [], fecha_inicio: hoyISO(), estado: "ACTIVO", nota: "" };

// Formulario de alta/edición.
function Formulario({ semis, canales, inicial, onGuardar, onCerrar, guardando, error }) {
  const [f, setF] = useState(inicial);
  const toggleCanal = (id) => setF((x) => ({ ...x, canales: x.canales.includes(id) ? x.canales.filter((c) => c !== id) : [...x.canales, id] }));
  return (
    <div className="rounded-2xl border border-white/[0.1] bg-[#0f0f12] p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-white">{inicial.id ? "Editar producto fuera de línea" : "Agregar producto fuera de línea"}</h3>
        <button onClick={onCerrar} aria-label="Cerrar" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={16} /></button>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Modelo fuera de línea</label>
          <PickerSemi semis={semis} valor={f.semielaborado_id} onElegir={(id) => setF((x) => ({ ...x, semielaborado_id: id }))} placeholder="Elegí el modelo…" marcarEnLista={!inicial.id} />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">En reemplazo de <span className="text-zinc-600">(opcional)</span></label>
          <PickerSemi semis={semis} valor={f.reemplaza_a_id} onElegir={(id) => setF((x) => ({ ...x, reemplaza_a_id: id }))} placeholder="La base habitual…" />
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Canal de salida</label>
          <div className="flex flex-wrap gap-2">
            {canales.map((c) => {
              const act = f.canales.includes(c.id);
              return (
                <button key={c.id} type="button" onClick={() => toggleCanal(c.id)} className={`inline-flex items-center gap-1.5 px-3 h-11 rounded-xl border text-sm font-semibold cursor-pointer ${act ? "border-[#FF5A00] bg-[#FF5A00]/[0.1] text-white" : "border-white/[0.1] bg-[#111114] text-zinc-400 hover:border-white/20"}`}>
                  {act && <Check size={14} className="text-[#FF5A00]" />} {c.nombre}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Se ofrece desde</label>
            <input type="date" value={f.fecha_inicio || ""} max={hoyISO()} onChange={(e) => setF((x) => ({ ...x, fecha_inicio: e.target.value }))} className="w-full h-11 px-3 rounded-xl bg-[#111114] border border-white/[0.1] text-sm text-white outline-none focus:border-[#FF5A00] [color-scheme:dark]" />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Estado</label>
            <div className="flex gap-1.5 h-11">
              {[["ACTIVO", "Activo"], ["PAUSADO", "Pausado"]].map(([k, t]) => (
                <button key={k} type="button" onClick={() => setF((x) => ({ ...x, estado: k }))} className={`flex-1 rounded-xl border text-xs font-bold cursor-pointer ${f.estado === k ? (k === "ACTIVO" ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300" : "border-white/20 bg-white/[0.06] text-zinc-200") : "border-white/[0.1] bg-[#111114] text-zinc-500 hover:text-white"}`}>{t}</button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Nota <span className="text-zinc-600">(ej: avisarle al cliente que es base compatible, hasta agotar stock)</span></label>
        <textarea value={f.nota} onChange={(e) => setF((x) => ({ ...x, nota: e.target.value }))} rows={2} className="w-full rounded-xl bg-[#111114] border border-white/[0.1] focus:border-[#FF5A00] p-3 text-sm text-white outline-none resize-y placeholder:text-zinc-600" placeholder="Opcional" />
      </div>

      {error && <p className="text-sm text-rose-300 flex items-center gap-1.5"><AlertTriangle size={14} /> {error}</p>}
      <div className="flex items-center gap-2">
        <button onClick={() => onGuardar(f)} disabled={guardando || !f.semielaborado_id} className="inline-flex items-center gap-1.5 px-4 h-11 rounded-xl bg-[#FF5A00] hover:bg-[#ff7a2e] text-black text-sm font-bold cursor-pointer disabled:opacity-50">{guardando && <Loader2 size={15} className="animate-spin" />} Guardar</button>
        <button onClick={onCerrar} className="px-4 h-11 rounded-xl text-sm text-zinc-400 hover:text-white cursor-pointer">Cancelar</button>
      </div>
    </div>
  );
}

// Tarjeta de un modelo fuera de línea.
function Tarjeta({ it, canalesDef, onEditar, onBaja }) {
  const rec = it.recomendacion || {};
  const nombreCanal = (id) => (canalesDef.find((c) => c.id === id) || {}).nombre || id;
  const stockCero = it.stock.total <= 0;
  return (
    <div className={`rounded-2xl border bg-[#121214] p-4 flex flex-col gap-3 ${it.estado === "PAUSADO" ? "border-white/[0.06] opacity-80" : "border-white/[0.1]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-extrabold text-white truncate">{sinSemi(it.nombre)}</p>
          <p className="text-[11px] text-zinc-500">{it.codigo}{it.estado === "PAUSADO" ? " · pausado" : ""}</p>
        </div>
        <div className="text-right shrink-0">
          <p className={`text-xl font-extrabold tabular-nums ${stockCero ? "text-rose-300" : "text-emerald-300"}`}>{num(it.stock.total)}</p>
          <p className="text-[10px] text-zinc-500 uppercase tracking-wide">en stock</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {it.canales.length ? it.canales.map((c) => (
          <span key={c} className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#FF5A00]/[0.1] border border-[#FF5A00]/30 text-[11px] font-bold text-[#FFB184]">{nombreCanal(c)}</span>
        )) : <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.1] text-[11px] text-zinc-500">Sin canal asignado</span>}
      </div>

      {it.reemplaza && <p className="text-xs text-zinc-400">En reemplazo de <span className="font-semibold text-zinc-200">{it.reemplaza.codigo} · {sinSemi(it.reemplaza.nombre)}</span></p>}
      {it.fecha_inicio && <p className="text-xs text-zinc-500">Se ofrece desde el {fmtFecha(it.fecha_inicio)}</p>}
      {it.nota && <p className="text-xs text-zinc-400 bg-black/30 rounded-lg px-3 py-2">{it.nota}</p>}

      {rec.texto && <div className={`text-xs font-semibold rounded-lg border px-3 py-2 ${COLOR_REC[rec.nivel] || COLOR_REC.pausado}`}>{rec.texto}</div>}

      <div className="flex items-center gap-2 pt-1">
        <button onClick={() => onEditar(it)} className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-white/[0.1] text-xs font-bold text-zinc-300 hover:text-white hover:border-white/25 cursor-pointer"><Pencil size={13} /> Editar</button>
        <button onClick={() => onBaja(it)} className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-rose-900/50 text-xs font-bold text-rose-300/80 hover:text-rose-200 hover:border-rose-800 cursor-pointer"><Trash2 size={13} /> Dar de baja</button>
      </div>
    </div>
  );
}

export default function FueraDeLinea() {
  const [data, setData] = useState(null);
  const [semis, setSemis] = useState([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null); // objeto inicial del formulario, o null = cerrado
  const [guardando, setGuardando] = useState(false);
  const [errForm, setErrForm] = useState("");

  const cargar = async () => {
    try {
      const [d, s] = await Promise.all([api("/api/fuera-de-linea"), api("/api/fuera-de-linea/semielaborados")]);
      setData(d); setSemis(s); setError("");
    } catch (e) { setError(e.message); }
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- cargar hace setState recién tras el await
  useEffect(() => { cargar(); }, []);

  const guardar = async (f) => {
    setGuardando(true); setErrForm("");
    try {
      const body = { semielaborado_id: f.semielaborado_id, reemplaza_a_id: f.reemplaza_a_id, canales: f.canales, fecha_inicio: f.fecha_inicio, estado: f.estado, nota: f.nota };
      const d = f.id ? await api(`/api/fuera-de-linea/${f.id}`, { method: "PUT", body }) : await api("/api/fuera-de-linea", { method: "POST", body });
      setData((prev) => ({ ...prev, items: d.items })); setForm(null);
      const s = await api("/api/fuera-de-linea/semielaborados"); setSemis(s);
    } catch (e) { setErrForm(e.message); } finally { setGuardando(false); }
  };

  const baja = async (it) => {
    if (!window.confirm(`¿Dar de baja "${sinSemi(it.nombre)}" de la lista de fuera de línea?`)) return;
    try {
      const d = await api(`/api/fuera-de-linea/${it.id}`, { method: "DELETE" });
      setData((prev) => ({ ...prev, items: d.items }));
      const s = await api("/api/fuera-de-linea/semielaborados"); setSemis(s);
    } catch (e) { setError(e.message); }
  };

  const items = data?.items || [];
  const canalesDef = data?.canales || [];
  const activos = useMemo(() => (data?.items || []).filter((i) => i.estado === "ACTIVO").length, [data]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2"><PackageX size={24} className="text-[#FF5A00]" /> Fuera de línea</h1>
          <p className="text-sm text-zinc-400 mt-1">Modelos discontinuos que buscan un canal de salida hasta agotar stock. {items.length > 0 && <span className="text-zinc-500">{activos} activo{activos === 1 ? "" : "s"} de {items.length}.</span>}</p>
        </div>
        {!form && <button onClick={() => { setErrForm(""); setForm({ ...vacio }); }} className="inline-flex items-center gap-1.5 px-4 h-11 rounded-xl bg-[#FF5A00] hover:bg-[#ff7a2e] text-black text-sm font-bold cursor-pointer"><Plus size={17} /> Agregar</button>}
      </div>

      {error && <p className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-3">{error}</p>}

      {form && <Formulario semis={semis} canales={canalesDef} inicial={form} onGuardar={guardar} onCerrar={() => setForm(null)} guardando={guardando} error={errForm} />}

      {!data ? (
        <div className="flex items-center justify-center py-20 text-zinc-500"><Loader2 size={22} className="animate-spin" /></div>
      ) : items.length === 0 && !form ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f0f12] p-10 text-center">
          <PackageX size={34} className="mx-auto text-zinc-600 mb-3" />
          <p className="text-sm text-zinc-400">Todavía no hay modelos fuera de línea. Tocá <span className="font-bold text-white">Agregar</span> para sumar el primero.</p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((it) => (
            <Tarjeta key={it.id} it={it} canalesDef={canalesDef} onEditar={(x) => { setErrForm(""); setForm({ id: x.id, semielaborado_id: x.semielaborado_id, reemplaza_a_id: x.reemplaza?.id || null, canales: x.canales, fecha_inicio: x.fecha_inicio || "", estado: x.estado, nota: x.nota || "" }); }} onBaja={baja} />
          ))}
        </div>
      )}
    </div>
  );
}
