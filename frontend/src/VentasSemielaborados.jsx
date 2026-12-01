// Módulo "Ventas de semielaborados": elegís uno o más semielaborados y un rango, y ves en vivo cuánto se
// vendió (según las ingenierías de los productos terminados facturados), separado por Conoplas, Serenplas y
// MercadoLibre. Los datos salen de las facturas reales (carpetas de Equal).
import { useEffect, useMemo, useState } from "react";
import { BarChart3, Building2, Calendar, Check, Loader2, Package, Search, Store, TrendingUp, Undo2, Users, X } from "lucide-react";
import { api, sinSemi } from "./produccion/util";

const n0 = (v) => Number(v || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
const n2 = (v) => Number(v || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const u = (v) => (Math.abs(v - Math.round(v)) < 0.005 ? n0(v) : n2(v));

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesLabel = (ym) => { const [a, m] = ym.split("-"); return `${MESES[Number(m) - 1]} ${String(a).slice(2)}`; };

const iso = (d) => d.toISOString().slice(0, 10);
function presetRango(id) {
  const hoy = new Date();
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  if (id === "mes") return { desde: iso(new Date(y, m, 1)), hasta: iso(hoy) };
  if (id === "mesPasado") return { desde: iso(new Date(y, m - 1, 1)), hasta: iso(new Date(y, m, 0)) };
  if (id === "anio") return { desde: iso(new Date(y, 0, 1)), hasta: iso(hoy) };
  if (id === "12m") return { desde: iso(new Date(y, m - 11, 1)), hasta: iso(hoy) };
  return { desde: iso(new Date(y, 0, 1)), hasta: iso(hoy) };
}
const PRESETS = [{ id: "mes", t: "Este mes" }, { id: "mesPasado", t: "Mes pasado" }, { id: "anio", t: "Este año" }, { id: "12m", t: "Últimos 12 meses" }];

const CANALES = [
  { k: "conoplas", t: "Conoplas", icon: Building2, color: "#FF5A00" },
  { k: "serenplas", t: "Serenplas", icon: Building2, color: "#3BA3FF" },
  { k: "ml", t: "MercadoLibre", icon: Store, color: "#FFD60A" },
];
const MAX_SEMIS = 4;
const COLORES_SEMI = ["#FF5A00", "#3BA3FF", "#FFD60A", "#34D399"];
const fmtFecha = (ymd) => { const [a, m, d] = String(ymd || "").split("-"); return d ? `${d}/${m}/${a.slice(2)}` : ymd; };

export default function VentasSemielaborados() {
  const [catalogo, setCatalogo] = useState([]);
  const [seleccion, setSeleccion] = useState([]);
  const [rango, setRango] = useState(() => presetRango("anio"));
  const [preset, setPreset] = useState("anio");
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/semielaborados?meses=1").then((lista) => setCatalogo(Array.isArray(lista) ? lista : [])).catch(() => {});
  }, []);

  const ids = useMemo(() => seleccion.map((s) => s.id).join(","), [seleccion]);

  // Fetch en vivo (con un pequeño debounce) cuando cambian los semielaborados o el rango.
  useEffect(() => {
    if (!ids || !rango.desde || !rango.hasta) return;
    let activo = true;
    const t = setTimeout(async () => {
      if (!activo) return;
      setCargando(true);
      try {
        const d = await api(`/api/informes/ventas-semielaborados?desde=${rango.desde}&hasta=${rango.hasta}&semis=${ids}`);
        if (activo) { setDatos(d); setError(""); }
      } catch (e) {
        if (activo) { setError(e.message || "No se pudo calcular."); setDatos(null); }
      } finally {
        if (activo) setCargando(false);
      }
    }, 300);
    return () => { activo = false; clearTimeout(t); };
  }, [ids, rango.desde, rango.hasta]);

  const aplicarPreset = (id) => { setPreset(id); setRango(presetRango(id)); };
  const setFecha = (campo, val) => { setPreset(""); setRango((r) => ({ ...r, [campo]: val })); };

  return (
    <div className="min-h-full bg-[#060608] text-zinc-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <header className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-[#FF5A00]/12 border border-[#FF5A00]/25 grid place-items-center"><TrendingUp size={22} className="text-[#FF5A00]" /></div>
          <div>
            <h1 className="text-2xl font-black tracking-tight">Ventas de semielaborados</h1>
            <p className="text-sm text-zinc-500">Según las facturas reales y las ingenierías de cada producto terminado.</p>
          </div>
        </header>

        {/* Controles */}
        <div className="rounded-3xl border border-white/[0.07] bg-white/[0.02] p-4 sm:p-5 flex flex-col gap-5">
          <Selector catalogo={catalogo} seleccion={seleccion} onCambio={setSeleccion} />
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p.id} onClick={() => aplicarPreset(p.id)} className={`min-h-[42px] px-3.5 rounded-xl text-sm font-bold border cursor-pointer transition-colors ${preset === p.id ? "bg-[#FF5A00] border-[#FF5A00] text-black" : "bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]"}`}>{p.t}</button>
              ))}
            </div>
            <div className="flex items-end gap-2 ml-auto">
              <Fecha etiqueta="Desde" valor={rango.desde} onCambio={(v) => setFecha("desde", v)} />
              <Fecha etiqueta="Hasta" valor={rango.hasta} onCambio={(v) => setFecha("hasta", v)} />
            </div>
          </div>
        </div>

        {/* Resultados */}
        <div className="mt-6">
          {!seleccion.length ? (
            <Vacio icono={Package} titulo="Elegí uno o más semielaborados" texto="Buscalos arriba. El total se calcula en vivo para el rango elegido." />
          ) : error ? (
            <Vacio icono={X} titulo="No se pudo calcular" texto={error} />
          ) : !datos ? (
            <div className="grid place-items-center py-20 text-zinc-500"><Loader2 className="animate-spin" /></div>
          ) : (
            <Resultados datos={datos} cargando={cargando} rango={rango} seleccion={seleccion} />
          )}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------- Selector de semis */
function Selector({ catalogo, seleccion, onCambio }) {
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState(false);
  const lleno = seleccion.length >= MAX_SEMIS;
  const resultados = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    const elegidos = new Set(seleccion.map((s) => s.id));
    return catalogo.filter((s) => !elegidos.has(s.id) && `${s.codigo || ""} ${s.nombre || ""}`.toLowerCase().includes(t)).slice(0, 8);
  }, [q, catalogo, seleccion]);

  const agregar = (s) => { if (lleno) return; onCambio([...seleccion, s]); setQ(""); setAbierto(false); };
  const quitar = (id) => onCambio(seleccion.filter((s) => s.id !== id));

  return (
    <div>
      <label className="text-[11px] font-bold uppercase tracking-[0.1em] text-zinc-500">Semielaborados <span className="text-zinc-600 normal-case tracking-normal">· hasta {MAX_SEMIS}</span></label>
      <div className="relative mt-2">
        <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setAbierto(true); }}
          onFocus={() => setAbierto(true)}
          disabled={lleno}
          placeholder={lleno ? `Máximo ${MAX_SEMIS} — quitá uno para agregar otro` : "Buscar por código o nombre…"}
          className="w-full min-h-[48px] rounded-2xl bg-white/[0.05] border border-white/[0.08] pl-11 pr-4 text-[15px] text-white placeholder:text-zinc-600 outline-none focus:border-[#FF5A00]/60 disabled:opacity-50"
        />
        {abierto && !lleno && resultados.length > 0 && (
          <div className="absolute z-30 mt-2 w-full rounded-2xl border border-white/[0.1] bg-[#15151a] shadow-2xl overflow-hidden">
            {resultados.map((s) => (
              <button key={s.id} onClick={() => agregar(s)} className="w-full text-left px-4 py-3 hover:bg-white/[0.06] cursor-pointer border-b border-white/[0.04] last:border-0">
                <span className="block text-sm font-bold text-white truncate">{sinSemi(s.nombre)}</span>
                <span className="block text-xs text-zinc-500">{s.codigo}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {seleccion.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {seleccion.map((s, i) => (
            <span key={s.id} className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] border border-white/[0.1] pl-2.5 pr-2 py-1.5 text-sm font-bold text-zinc-100">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORES_SEMI[i % COLORES_SEMI.length] }} />
              {sinSemi(s.nombre)}
              <button onClick={() => quitar(s.id)} aria-label="Quitar" className="w-5 h-5 grid place-items-center rounded-full hover:bg-white/[0.12] cursor-pointer"><X size={13} /></button>
            </span>
          ))}
          {seleccion.length > 1 && <button onClick={() => onCambio([])} className="text-xs font-bold text-zinc-500 hover:text-white px-2 cursor-pointer">Limpiar</button>}
        </div>
      )}
    </div>
  );
}

function Fecha({ etiqueta, valor, onCambio }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1"><Calendar size={11} /> {etiqueta}</span>
      <input type="date" value={valor} onChange={(e) => onCambio(e.target.value)} className="min-h-[42px] rounded-xl bg-white/[0.05] border border-white/[0.08] px-3 text-sm text-white outline-none focus:border-[#FF5A00]/60 [color-scheme:dark]" />
    </label>
  );
}

/* ----------------------------------------------------------- Resultados */
function Resultados({ datos, cargando, rango, seleccion }) {
  const { totales, sinReceta } = datos;
  // Ordenar por el orden de selección (para que los colores coincidan con los chips).
  const ordenados = seleccion.map((sel) => datos.semis.find((x) => x.id === sel.id)).filter(Boolean);
  const comparando = ordenados.length >= 2;
  const series = ordenados.map((s, i) => ({ ...s, color: COLORES_SEMI[i % COLORES_SEMI.length] }));
  return (
    <div className={`flex flex-col gap-5 transition-opacity ${cargando ? "opacity-50" : ""}`}>
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi destacado icono={BarChart3} etiqueta="Total vendido" valor={u(totales.vendidas)} sufijo="u." nota={totales.devueltas > 0 ? `${u(totales.devueltas)} u. devueltas` : null} />
        {CANALES.map((c) => <Kpi key={c.k} icono={c.icon} etiqueta={c.t} valor={u(totales[c.k])} sufijo="u." color={c.color} />)}
      </div>
      {totales.otros > 0 && <p className="text-xs text-zinc-500 -mt-2">Además hay {u(totales.otros)} u. en otras empresas (fuera de Conoplas, Serenplas y MercadoLibre).</p>}

      {sinReceta?.length > 0 && (
        <p className="text-sm text-amber-300/90 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-3">
          Sin receta activa (no se puede cruzar con productos terminados): {sinReceta.map((s) => sinSemi(s.nombre)).join(", ")}.
        </p>
      )}

      {comparando && <ComparacionMensual series={series} />}

      {series.map((s) => <SemiCard key={s.id} s={s} rango={rango} color={s.color} comparando={comparando} />)}
    </div>
  );
}

/** Gráfico de líneas comparando las ventas mensuales de 2 a 4 semielaborados. */
function ComparacionMensual({ series }) {
  const meses = [...new Set(series.flatMap((s) => s.porMes.map((m) => m.mes)))].sort();
  if (meses.length === 0) return null;
  const valores = series.map((s) => { const map = new Map(s.porMes.map((m) => [m.mes, m.unidades])); return meses.map((mes) => map.get(mes) || 0); });
  const max = Math.max(1, ...valores.flat());

  const W = 760, H = 260, padL = 44, padR = 16, padT = 16, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const x = (i) => (meses.length <= 1 ? padL + plotW / 2 : padL + (i / (meses.length - 1)) * plotW);
  const y = (v) => padT + plotH - (v / max) * plotH;
  const grid = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="rounded-3xl border border-white/[0.07] bg-white/[0.02] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.1em] text-zinc-400">Comparación mes a mes</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-300">
              <span className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }} /> {sinSemi(s.nombre)}
            </span>
          ))}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 300 }} role="img" aria-label="Comparación mensual">
        {grid.map((g) => {
          const yy = padT + plotH - g * plotH;
          return (
            <g key={g}>
              <line x1={padL} y1={yy} x2={W - padR} y2={yy} stroke="#ffffff" strokeOpacity="0.07" strokeWidth="1" />
              <text x={padL - 8} y={yy + 4} textAnchor="end" fontSize="11" fill="#71717a">{u(g * max)}</text>
            </g>
          );
        })}
        {meses.map((mes, i) => <text key={mes} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" fill="#71717a">{mesLabel(mes)}</text>)}
        {series.map((s, si) => {
          const pts = valores[si].map((v, i) => `${x(i)},${y(v)}`).join(" ");
          return (
            <g key={s.id}>
              <polyline points={pts} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              {valores[si].map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3.5" fill={s.color}><title>{`${sinSemi(s.nombre)} · ${mesLabel(meses[i])}: ${u(v)} u.`}</title></circle>)}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Kpi({ icono: Icono, etiqueta, valor, sufijo, destacado, color, nota }) {
  return (
    <div className={`rounded-2xl border p-4 ${destacado ? "border-[#FF5A00]/30 bg-[#FF5A00]/[0.06]" : "border-white/[0.07] bg-white/[0.03]"}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
        {Icono && <Icono size={13} style={color ? { color } : undefined} />} {etiqueta}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className={`text-3xl font-black tabular-nums ${destacado ? "text-white" : "text-zinc-100"}`}>{valor}</span>
        <span className="text-sm font-bold text-zinc-500">{sufijo}</span>
      </div>
      {nota && <p className="mt-1 text-[11px] font-bold text-rose-300/90">{nota}</p>}
    </div>
  );
}

function SemiCard({ s, rango, color = "#FF5A00", comparando = false }) {
  const [verClientes, setVerClientes] = useState(false);
  const [verDevol, setVerDevol] = useState(false);
  const max = Math.max(1, ...s.porMes.map((m) => Math.abs(m.unidades)));
  return (
    <div className="rounded-3xl border border-white/[0.07] bg-white/[0.02] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
            {comparando && <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: color }} />}
            {sinSemi(s.nombre)}
          </h3>
          <p className="text-xs text-zinc-500">{s.codigo}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={() => setVerClientes(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-xs font-bold text-zinc-200 hover:bg-white/[0.09] cursor-pointer"><Users size={13} /> Ver clientes</button>
            {s.devueltas > 0 && <button onClick={() => setVerDevol(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/[0.14] cursor-pointer"><Undo2 size={13} /> Ver devoluciones</button>}
          </div>
        </div>
        <div className="text-right">
          <span className="block text-3xl font-black tabular-nums" style={{ color }}>{u(s.vendidas)}</span>
          <span className="text-xs font-bold text-zinc-500">unidades vendidas en el rango</span>
          {s.devueltas > 0 && <span className="block text-[11px] font-bold text-rose-300/90 mt-0.5">{u(s.devueltas)} u. devueltas</span>}
        </div>
      </div>
      {verClientes && <ClientesModal semi={s} rango={rango} onCerrar={() => setVerClientes(false)} />}
      {verDevol && <DevolucionesModal semi={s} rango={rango} onCerrar={() => setVerDevol(false)} />}

      {/* Split por canal */}
      <div className="mt-4 grid grid-cols-3 gap-2">
        {CANALES.map((c) => (
          <div key={c.k} className="rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider" style={{ color: c.color }}>{c.t}</span>
            <strong className="block mt-0.5 text-xl font-extrabold tabular-nums text-zinc-100">{u(s[c.k])}</strong>
          </div>
        ))}
      </div>

      {/* Serie mensual (se oculta cuando hay varios semielaborados: ahí está el gráfico comparativo) */}
      {!comparando && s.porMes.length > 0 && (
        <div className="mt-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-zinc-500 mb-3">Por mes</p>
          <div className="flex items-end gap-1.5 h-36 border-b border-white/[0.07]">
            {s.porMes.map((m) => (
              <div key={m.mes} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center group">
                <span className="mb-1 text-[10px] font-bold text-zinc-400 tabular-nums opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">{u(m.unidades)}</span>
                <div className="w-full max-w-[34px] rounded-t-md bg-[#FF5A00]/75 group-hover:bg-[#FF5A00] transition-colors" style={{ height: `${Math.max(2, (Math.abs(m.unidades) / max) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="flex gap-1.5 mt-1.5">
            {s.porMes.map((m) => <span key={m.mes} className="flex-1 min-w-0 text-[9px] text-zinc-500 text-center truncate">{mesLabel(m.mes)}</span>)}
          </div>
        </div>
      )}

      {/* Top productos terminados que lo consumieron */}
      {s.topProductos.length > 0 && (
        <div className="mt-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-zinc-500 mb-2">Productos terminados que lo vendieron</p>
          <div className="flex flex-col gap-1">
            {s.topProductos.map((p) => (
              <div key={p.codigo} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 odd:bg-white/[0.02]">
                <div className="min-w-0">
                  <span className="block text-sm font-semibold text-zinc-200 truncate">{sinSemi(p.nombre) || p.codigo}</span>
                  <span className="block text-[11px] text-zinc-600">{p.codigo} · {u(p.unidadesPT)} u. facturadas{p.devueltasSemi > 0 ? ` · ${u(p.devueltasSemi)} devueltas` : ""}</span>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-[#FFD60A] shrink-0">{u(p.unidadesSemi)} u.</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ClientesModal({ semi, rango, onCerrar }) {
  const [clientes, setClientes] = useState(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(() => new Set()); // índices tildados; vacío = todos

  useEffect(() => {
    let vivo = true;
    api(`/api/informes/ventas-semielaborados/clientes?desde=${rango.desde}&hasta=${rango.hasta}&semi=${semi.id}`)
      .then((d) => vivo && setClientes(d.clientes || []))
      .catch((e) => vivo && setError(e.message || "No se pudo cargar."));
    return () => { vivo = false; };
  }, [semi.id, rango.desde, rango.hasta]);

  const toggle = (i) => setSel((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const t = q.trim().toLowerCase();
  const visibles = (clientes || []).map((c, i) => ({ c, i })).filter(({ c }) => !t || `${c.nombre || ""} ${c.cuit || ""}`.toLowerCase().includes(t));
  // Resumen: lo tildado, o todo si no hay nada tildado.
  const base = sel.size ? (clientes || []).filter((_, i) => sel.has(i)) : clientes || [];
  const resumen = base.reduce((a, c) => ({ vendidas: a.vendidas + c.vendidas, devueltas: a.devueltas + c.devueltas }), { vendidas: 0, devueltas: 0 });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4" onClick={onCerrar}>
      <div className="w-full sm:max-w-lg max-h-[85vh] flex flex-col bg-[#101014] border border-white/[0.1] rounded-t-3xl sm:rounded-3xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.07]">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-white truncate">Clientes · {sinSemi(semi.nombre)}</h3>
            <p className="text-xs text-zinc-500">Tildá uno o más para ver solo esos. Por defecto, todos.</p>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="w-9 h-9 grid place-items-center rounded-xl text-zinc-400 hover:bg-white/[0.08] cursor-pointer"><X size={18} /></button>
        </div>

        {clientes && clientes.length > 0 && (
          <div className="px-4 pt-3 pb-2 border-b border-white/[0.05]">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente por nombre…" className="w-full min-h-[42px] rounded-xl bg-white/[0.05] border border-white/[0.08] pl-9 pr-3 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-[#FF5A00]/60" />
            </div>
          </div>
        )}

        <div className="overflow-y-auto px-3 py-3 flex-1">
          {error ? (
            <p className="text-sm text-rose-300 px-2 py-6 text-center">{error}</p>
          ) : !clientes ? (
            <div className="grid place-items-center py-10 text-zinc-500"><Loader2 className="animate-spin" /></div>
          ) : clientes.length === 0 ? (
            <p className="text-sm text-zinc-500 px-2 py-6 text-center">No hay clientes con compras de este semielaborado en el rango.</p>
          ) : visibles.length === 0 ? (
            <p className="text-sm text-zinc-500 px-2 py-6 text-center">Ningún cliente coincide con “{q}”.</p>
          ) : (
            visibles.map(({ c, i }) => {
              const marcado = sel.has(i);
              return (
                <button key={i} onClick={() => toggle(i)} className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left odd:bg-white/[0.02] hover:bg-white/[0.05] cursor-pointer">
                  <span className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${marcado ? "bg-[#FF5A00] border-[#FF5A00]" : "border-white/20"}`}>{marcado && <Check size={13} className="text-black" strokeWidth={3} />}</span>
                  <div className="min-w-0 flex-1">
                    <span className={`block text-sm font-semibold truncate ${c.consumidorFinal ? "text-[#FFD60A]" : "text-zinc-100"}`}>{c.nombre || "Sin nombre"}</span>
                    {c.consumidorFinal ? (
                      <span className="block text-[11px] text-zinc-500">{c.compradores ? `${c.compradores} compradores distintos` : "Ventas a consumidor final"}</span>
                    ) : c.cuit ? (
                      <span className="block text-[11px] text-zinc-600 tabular-nums">CUIT {c.cuit}</span>
                    ) : null}
                  </div>
                  <div className="text-right shrink-0">
                    <span className="block text-sm font-extrabold tabular-nums text-[#FF5A00]">{u(c.vendidas)} u.</span>
                    {c.devueltas > 0 && <span className="block text-[11px] font-bold text-rose-300/90">{u(c.devueltas)} devueltas</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {clientes && clientes.length > 0 && (
          <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[#0c0c10] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500">{sel.size ? `${sel.size} seleccionado${sel.size > 1 ? "s" : ""}` : `Todos (${clientes.length})`}</span>
              {resumen.devueltas > 0 && <span className="block text-[11px] text-rose-300/90">{u(resumen.devueltas)} u. devueltas</span>}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {sel.size > 0 && <button onClick={() => setSel(new Set())} className="text-xs font-bold text-zinc-400 hover:text-white cursor-pointer">Limpiar</button>}
              <span className="text-xl font-black tabular-nums text-[#FF5A00]">{u(resumen.vendidas)}<span className="text-sm font-bold text-zinc-500"> u.</span></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function DevolucionesModal({ semi, rango, onCerrar }) {
  const [devoluciones, setDevoluciones] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let vivo = true;
    api(`/api/informes/ventas-semielaborados/devoluciones?desde=${rango.desde}&hasta=${rango.hasta}&semi=${semi.id}`)
      .then((d) => vivo && setDevoluciones(d.devoluciones || []))
      .catch((e) => vivo && setError(e.message || "No se pudo cargar."));
    return () => { vivo = false; };
  }, [semi.id, rango.desde, rango.hasta]);
  const total = (devoluciones || []).reduce((a, d) => a + d.unidades, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4" onClick={onCerrar}>
      <div className="w-full sm:max-w-lg max-h-[85vh] flex flex-col bg-[#101014] border border-white/[0.1] rounded-t-3xl sm:rounded-3xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.07]">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-white truncate flex items-center gap-2"><Undo2 size={16} className="text-rose-300" /> Devoluciones · {sinSemi(semi.nombre)}</h3>
            <p className="text-xs text-zinc-500">Qué cliente, cuántas y cuándo — en el rango elegido</p>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="w-9 h-9 grid place-items-center rounded-xl text-zinc-400 hover:bg-white/[0.08] cursor-pointer"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-3 py-3 flex-1">
          {error ? (
            <p className="text-sm text-rose-300 px-2 py-6 text-center">{error}</p>
          ) : !devoluciones ? (
            <div className="grid place-items-center py-10 text-zinc-500"><Loader2 className="animate-spin" /></div>
          ) : devoluciones.length === 0 ? (
            <p className="text-sm text-zinc-500 px-2 py-6 text-center">No hubo devoluciones de este semielaborado en el rango.</p>
          ) : (
            devoluciones.map((d, i) => (
              <div key={i} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 odd:bg-white/[0.02]">
                <div className="min-w-0">
                  <span className={`block text-sm font-semibold truncate ${d.consumidorFinal ? "text-[#FFD60A]" : "text-zinc-100"}`}>{d.cliente}</span>
                  <span className="block text-[11px] text-zinc-600">{fmtFecha(d.fecha)}{d.empresa ? ` · ${d.empresa}` : ""}{d.comprobante && d.comprobante !== "-" ? ` · ${d.comprobante}` : ""}</span>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-rose-300 shrink-0">{u(d.unidades)} u.</span>
              </div>
            ))
          )}
        </div>
        {devoluciones && devoluciones.length > 0 && (
          <div className="px-5 py-3.5 border-t border-white/[0.07] bg-[#0c0c10] flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">{devoluciones.length} devolucion{devoluciones.length > 1 ? "es" : ""}</span>
            <span className="text-xl font-black tabular-nums text-rose-300">{u(total)}<span className="text-sm font-bold text-zinc-500"> u.</span></span>
          </div>
        )}
      </div>
    </div>
  );
}

function Vacio({ icono: Icono, titulo, texto }) {
  return (
    <div className="grid place-items-center py-20 text-center">
      <div className="w-14 h-14 rounded-2xl bg-white/[0.04] border border-white/[0.07] grid place-items-center mb-3"><Icono size={26} className="text-zinc-500" /></div>
      <p className="text-lg font-bold text-zinc-200">{titulo}</p>
      <p className="text-sm text-zinc-500 mt-1 max-w-md">{texto}</p>
    </div>
  );
}
