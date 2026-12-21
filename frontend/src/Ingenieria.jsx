// Ingenierías: las recetas de cada semielaborado (fórmula por tachada) y la lista de materiales de cada producto terminado.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, BellRing, Boxes, CheckCircle2, ChevronRight, Clock, DownloadCloud, FlaskConical, Loader2, RefreshCw, Search, X } from "lucide-react";
import { api } from "./produccion/util";
import { useToast } from "./produccion/useToast";
import Confirmacion from "./ingenieria/Confirmacion";
import EditorReceta from "./ingenieria/EditorReceta";
import LibroRecetas from "./ingenieria/LibroRecetas";
import ConfirmarBorrado from "./produccion/ConfirmarBorrado";
import { fechaCorta, kgLindo, norm } from "./ingenieria/formato";

const suave = [0.22, 1, 0.36, 1];
const PASO = 40;
const FILTROS = [
  { id: "todos", label: "Todos" },
  { id: "con", label: "Con receta" },
  { id: "sin", label: "Sin receta" },
  { id: "avisos", label: "Con aviso" },
];
const ORDENES = [
  { id: "codigo", label: "Código" },
  { id: "nombre", label: "Nombre" },
  { id: "recetas", label: "Más recetas" },
  { id: "reciente", label: "Modificadas hace poco" },
];
const PROCESOS = { INYECCION: "Inyección", ROTOMOLDEO: "Rotomoldeo", EXTRUSION: "Extrusión", TERCERIZADO: "Tercerizado" };
const natural = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true, sensitivity: "base" });

// Estado visual de la receta activa de un producto.
function estadoReceta(r) {
  if (!r?.ingenieria_id) return { label: "Sin receta", c: "#FFD60A", vacio: true };
  if (r.con_formula) return { label: "Fórmula", c: "#34d399" };
  return { label: "Por pieza", c: "#38bdf8" };
}

// Tarjeta de indicador con degradé, ícono e (opcional) barra de progreso.
function Kpi({ icono: Icono, label, valor, color, pct, pulso }) {
  return (
    <motion.div whileHover={{ y: -3 }} transition={{ type: "spring", stiffness: 420, damping: 30 }}
      className="relative rounded-2xl border p-4 overflow-hidden"
      style={{ borderColor: `${color}33`, background: `linear-gradient(135deg, ${color}14 0%, #111114 62%)` }}>
      <div className="flex items-center justify-between">
        <span className="w-10 h-10 rounded-xl grid place-items-center" style={{ background: `${color}22`, color }}><Icono size={18} /></span>
        {pct != null && <span className="text-[12px] font-extrabold tabular-nums" style={{ color }}>{pct}%</span>}
        {pulso && <span className="relative flex w-2.5 h-2.5"><span className="absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping" style={{ background: color }} /><span className="relative inline-flex rounded-full w-2.5 h-2.5" style={{ background: color }} /></span>}
      </div>
      <p className="mt-3 text-[26px] font-extrabold tabular-nums text-white leading-none">{valor}</p>
      <p className="mt-1 text-[12px] font-semibold text-zinc-400">{label}</p>
      {pct != null && (
        <div className="mt-2.5 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
          <motion.div className="h-full rounded-full" style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.7, ease: suave }} />
        </div>
      )}
    </motion.div>
  );
}

export default function Ingenieria({ usuarioActual }) {
  const admin = String(usuarioActual?.rol || "").toUpperCase() === "ADMIN";
  const [tab, setTab] = useState("SE");
  const [listas, setListas] = useState({ SE: null, PT: null });
  const [resumen, setResumen] = useState({ SE: {}, PT: {} });
  const [materias, setMaterias] = useState([]);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [cargando, setCargando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState("todos");
  const [orden, setOrden] = useState("codigo");
  const [limite, setLimite] = useState(PASO);
  const [parent, setParent] = useState(null);
  const [libroAbierto, setLibroAbierto] = useState(false);
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState({ k: 0, receta: null, cantidad: 0 });
  const [editorAbierto, setEditorAbierto] = useState(false);
  const [conf, setConf] = useState(null);
  const [borrarProd, setBorrarProd] = useState(null);
  const [alertaPendiente, setAlertaPendiente] = useState(() => new URLSearchParams(window.location.search).get("alerta"));
  const buscarRef = useRef(null);
  const { mostrar: toast, nodo: toastNodo } = useToast();

  // Catálogos + resumen de recetas activas (se recarga con el botón o al guardar cambios).
  useEffect(() => {
    let vivo = true;
    queueMicrotask(() => vivo && setCargando(true));
    Promise.all([
      api("/api/semielaborados"),
      api("/api/productos-terminados"),
      api("/api/materias-primas"),
      api("/api/ingenierias/resumen?parent_type=SE").catch(() => ({})),
      api("/api/ingenierias/resumen?parent_type=PT").catch(() => ({})),
    ])
      .then(([se, pt, mp, rse, rpt]) => {
        if (!vivo) return;
        setListas({ SE: se, PT: pt });
        setMaterias(mp);
        setResumen({ SE: rse, PT: rpt });
        setError("");
      })
      .catch((e) => vivo && setError(e.message))
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
  }, [tick]);

  // Entrada desde la campanita: /ingenieria?alerta=ID abre el producto con el aviso.
  useEffect(() => {
    const alCambiar = () => setAlertaPendiente(new URLSearchParams(window.location.search).get("alerta"));
    window.addEventListener("popstate", alCambiar);
    return () => window.removeEventListener("popstate", alCambiar);
  }, []);
  useEffect(() => {
    if (!alertaPendiente || !listas.SE) return undefined;
    let vivo = true;
    api("/api/ingenierias/alertas?estado=todas")
      .then((todas) => {
        if (!vivo) return;
        window.history.replaceState({}, document.title, "/ingenieria");
        setAlertaPendiente(null);
        const a = todas.find((x) => String(x.id) === String(alertaPendiente));
        const se = a && listas.SE.find((x) => x.id === a.semielaborado_id);
        if (!se) {
          toast("No encontré ese aviso. Puede que ya se haya resuelto.", "error");
          return;
        }
        setTab("SE");
        setParent({ ...se, type: "SE" });
        setLibroAbierto(true);
      })
      .catch(() => vivo && setAlertaPendiente(null));
    return () => {
      vivo = false;
    };
  }, [alertaPendiente, listas.SE, toast]);

  // Atajo: "/" enfoca el buscador (como en apps de escritorio).
  useEffect(() => {
    const h = (e) => {
      if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { e.preventDefault(); buscarRef.current?.focus(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const lista = listas[tab];
  const res = resumen[tab];

  const visibles = useMemo(() => {
    if (!lista) return [];
    const t = norm(q).trim();
    let r = lista.filter((x) => {
      if (t && !norm(`${x.codigo} ${x.nombre}`).includes(t)) return false;
      const tiene = !!res[x.id]?.ingenieria_id || Number(x.recetas_count) > 0;
      if (filtro === "con") return tiene;
      if (filtro === "sin") return !tiene;
      if (filtro === "avisos") return (res[x.id]?.alertas || 0) > 0;
      return true;
    });
    r = [...r].sort((a, b) => {
      if (orden === "nombre") return natural(a.nombre, b.nombre);
      if (orden === "recetas") return (Number(b.recetas_count) || 0) - (Number(a.recetas_count) || 0) || natural(a.codigo, b.codigo);
      if (orden === "reciente") return new Date(res[b.id]?.actualizado_at || 0) - new Date(res[a.id]?.actualizado_at || 0) || natural(a.codigo, b.codigo);
      return natural(a.codigo, b.codigo);
    });
    return r;
  }, [lista, q, filtro, orden, res]);

  const conteo = useMemo(() => {
    const l = lista || [];
    const con = l.filter((x) => !!res[x.id]?.ingenieria_id || Number(x.recetas_count) > 0).length;
    return { total: l.length, con, sin: l.length - con, avisos: Object.values(res).reduce((a, r) => a + (r.alertas || 0), 0) };
  }, [lista, res]);
  const pctCon = conteo.total ? Math.round((conteo.con / conteo.total) * 100) : 0;

  const abrir = (x) => {
    setParent({ ...x, type: tab });
    setLibroAbierto(true);
  };
  const abrirEditor = (receta, cantidad) => {
    setEditor((e) => ({ k: e.k + 1, receta, cantidad }));
    setEditorAbierto(true);
  };
  // Borrar el producto abierto (PT o SE).
  const rutaBorrar = (p) => (p.type === "PT" ? `/api/productos-terminados/${p.id}` : `/api/semielaborados/${p.id}`);
  const pedirBorrarProd = async (p) => {
    setBorrarProd({ prod: p, impacto: null, borrando: false });
    try {
      // DELETE sin ?forzar=1 no borra: solo devuelve el impacto para confirmar.
      const imp = await api(rutaBorrar(p), { method: "DELETE" });
      setBorrarProd((b) => (b && b.prod.id === p.id ? { ...b, impacto: imp } : b));
    } catch (e) {
      setBorrarProd(null);
      toast(e.message || "No se pudo preparar el borrado.", "error");
    }
  };
  const confirmarBorrarProd = async () => {
    if (!borrarProd) return;
    const p = borrarProd.prod;
    setBorrarProd((b) => ({ ...b, borrando: true }));
    try {
      await api(`${rutaBorrar(p)}?forzar=1`, { method: "DELETE" });
      setBorrarProd(null);
      setLibroAbierto(false);
      setTick((t) => t + 1);
      toast(`${p.codigo} eliminado`);
    } catch (e) {
      setBorrarProd((b) => (b ? { ...b, borrando: false } : b));
      toast(e.message || "No se pudo eliminar.", "error");
    }
  };
  const avisar = useCallback((texto, detalle) => {
    setConf({ texto, detalle });
    setTimeout(() => setConf(null), 1700);
    setTick((t) => t + 1);
  }, []);

  const sincronizarVentas = async () => {
    setSincronizando(true);
    try {
      const r = await api("/api/productos-terminados/sincronizar-ventas", { method: "POST" });
      toast(`Sincronización exitosa: ${r.count} modelos de productos terminados.`);
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setSincronizando(false);
    }
  };

  const cambiarTab = (t) => {
    setTab(t);
    setFiltro("todos");
    setLimite(PASO);
  };
  const mostrados = visibles.slice(0, limite);

  return (
    <div className="h-full overflow-y-auto custom-scrollbar">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-28 lg:pb-10">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-6">
          <div className="flex items-center gap-3.5">
            <span aria-hidden className="shrink-0 w-12 h-12 rounded-2xl grid place-items-center bg-gradient-to-br from-[#FFD60A]/25 to-[#FF5A00]/15 border border-[#FFD60A]/25 text-[#FFD60A]">
              <FlaskConical size={22} />
            </span>
            <div>
              <h1 className="cf-h1-largo text-2xl sm:text-3xl font-extrabold text-white leading-none">Ingenierías</h1>
              <p className="mt-1.5 text-sm text-zinc-400">Recetas por tachada de cada semielaborado y materiales de cada producto.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tab === "PT" && (
              <button onClick={sincronizarVentas} disabled={sincronizando} className="min-h-[46px] px-4 rounded-2xl bg-[#FFD60A] text-black text-sm font-extrabold inline-flex items-center gap-2 hover:bg-white disabled:opacity-60 cursor-pointer transition-colors">
                {sincronizando ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />} Sincronizar ventas
              </button>
            )}
            <button onClick={() => setTick((t) => t + 1)} aria-label="Recargar catálogo" title="Recargar catálogo" className="w-[46px] h-[46px] grid place-items-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.09] cursor-pointer transition-colors">
              <RefreshCw size={17} className={cargando ? "animate-spin text-[#FF5A00]" : ""} />
            </button>
          </div>
        </header>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <Kpi icono={Boxes} label={tab === "SE" ? "Semielaborados" : "Productos terminados"} valor={conteo.total} color="#8b8b94" />
          <Kpi icono={CheckCircle2} label="Con receta activa" valor={conteo.con} color="#34d399" pct={pctCon} />
          <Kpi icono={AlertTriangle} label="Sin receta" valor={conteo.sin} color="#FFD60A" />
          <Kpi icono={BellRing} label="Avisos abiertos" valor={conteo.avisos} color="#FF5A00" pulso={conteo.avisos > 0} />
        </div>

        <div className="sticky top-0 z-30 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-3 mb-4 bg-[#09090b]/90 backdrop-blur-md border-b border-white/[0.05]">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="inline-flex rounded-2xl border border-white/[0.1] bg-white/[0.04] p-1 shrink-0 self-start" role="tablist" aria-label="Tipo de producto">
              {[["SE", "Semielaborados", listas.SE?.length], ["PT", "Terminados", listas.PT?.length]].map(([id, label, n]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => cambiarTab(id)} className="relative min-h-[42px] px-4 rounded-xl text-sm font-bold cursor-pointer whitespace-nowrap transition-colors">
                  {tab === id && <motion.span layoutId="ing-tab" className="absolute inset-0 rounded-xl bg-[#FF5A00]" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
                  <span className={`relative z-10 ${tab === id ? "text-black" : "text-zinc-400 hover:text-white"}`}>{label}{n != null ? ` (${n})` : ""}</span>
                </button>
              ))}
            </div>
            <div className="relative flex-1 min-w-0">
              <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input ref={buscarRef} value={q} onChange={(e) => { setQ(e.target.value); setLimite(PASO); }} onKeyDown={(e) => e.key === "Escape" && q && setQ("")} placeholder="Buscar por código o nombre…   ( / )" aria-label="Buscar" className="w-full min-h-[48px] rounded-2xl bg-[#17171c] border border-white/[0.1] pl-11 pr-11 text-base text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#FF5A00]/70 transition-colors" />
              {q && <button onClick={() => setQ("")} aria-label="Borrar búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-lg text-zinc-500 hover:text-white cursor-pointer"><X size={16} /></button>}
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5 flex-1 min-w-0" role="tablist" aria-label="Filtrar">
              {FILTROS.filter((f) => f.id !== "avisos" || tab === "SE").map((f) => (
                <button key={f.id} role="tab" aria-selected={filtro === f.id} onClick={() => { setFiltro(f.id); setLimite(PASO); }} className="relative shrink-0 min-h-[38px] px-4 rounded-full text-sm font-bold cursor-pointer transition-colors">
                  {filtro === f.id && <motion.span layoutId="ing-filtro" className="absolute inset-0 rounded-full bg-[#FF5A00]" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
                  <span className={`relative z-10 ${filtro === f.id ? "text-black" : "text-zinc-300"}`}>{f.label}</span>
                </button>
              ))}
            </div>
            <select value={orden} onChange={(e) => setOrden(e.target.value)} aria-label="Ordenar" className="shrink-0 min-h-[38px] rounded-full bg-white/[0.04] border border-white/[0.08] px-3 text-sm font-bold text-zinc-300 focus:outline-none cursor-pointer">
              {ORDENES.map((o) => <option key={o.id} value={o.id} className="bg-[#111114]">{o.label}</option>)}
            </select>
          </div>
        </div>

        {error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-rose-100 flex items-start gap-3">
            <AlertTriangle className="shrink-0 mt-0.5" size={20} />
            <div><b>No se pudo cargar.</b><p className="text-sm mt-1">{error}</p><button onClick={() => setTick((t) => t + 1)} className="mt-3 min-h-[44px] px-4 rounded-xl bg-white/10 font-bold cursor-pointer">Reintentar</button></div>
          </div>
        ) : !lista ? (
          <div className="flex flex-col gap-2.5" aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[72px] rounded-2xl bg-white/[0.04] animate-pulse" />)}
          </div>
        ) : visibles.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/[0.12] bg-white/[0.02] px-6 py-14 text-center">
            <span className="mx-auto w-16 h-16 rounded-2xl bg-white/[0.05] grid place-items-center text-zinc-500"><Search size={26} /></span>
            <p className="mt-4 text-lg font-extrabold text-white">No encontré nada</p>
            <p className="mt-1 text-sm text-zinc-500">Probá con otra búsqueda o cambiá el filtro.</p>
            <button onClick={() => { setQ(""); setFiltro("todos"); }} className="mt-4 min-h-[44px] px-5 rounded-xl bg-white/[0.08] text-sm font-bold text-white cursor-pointer">Ver todos</button>
          </div>
        ) : (
          <>
            <p className="text-xs text-zinc-500 mb-3 px-1">{visibles.length === lista.length ? `${lista.length} ${lista.length === 1 ? "producto" : "productos"}` : `${visibles.length} de ${lista.length} productos`}</p>

            <div className="flex flex-col gap-2">
              {mostrados.map((x, i) => {
                const r = res[x.id];
                const e = estadoReceta(r);
                const versiones = Number(x.recetas_count) || 0;
                return (
                  <motion.button key={x.id} initial={i < 16 ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay: i < 16 ? i * 0.02 : 0, ease: suave }}
                    whileHover={{ y: -2 }} onClick={() => abrir(x)}
                    className="group relative w-full text-left rounded-2xl border border-white/[0.08] bg-[#121216] hover:bg-[#16161c] hover:border-white/[0.16] transition-colors overflow-hidden flex items-center gap-3 sm:gap-4 pl-4 pr-3 py-3">
                    <span className="absolute inset-y-0 left-0 w-1 rounded-r" style={{ background: e.c, opacity: e.vacio ? 0.5 : 1 }} />
                    <span className="shrink-0 font-mono text-[11px] font-extrabold text-[#ff9a63] bg-[#FF5A00]/10 border border-[#FF5A00]/25 rounded-lg px-2.5 py-1.5 truncate max-w-[130px] group-hover:bg-[#FF5A00] group-hover:text-black group-hover:border-[#FF5A00] transition-colors">{x.codigo}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold text-white truncate">{x.nombre}</p>
                      <p className="mt-0.5 text-[12px] text-zinc-500 flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                        <span>{versiones} {versiones === 1 ? "versión" : "versiones"}</span>
                        {r?.ingenieria_id && r.proceso && <><span className="text-zinc-700">·</span><span className="font-semibold text-zinc-400">{PROCESOS[r.proceso]}</span></>}
                        {r?.ingenieria_id && r.peso_pieza_kg ? <><span className="text-zinc-700">·</span><span>pieza {kgLindo(r.peso_pieza_kg)}</span></> : null}
                        {r?.ingenieria_id && r.tiempo_pieza_seg ? <><span className="text-zinc-700">·</span><span>{r.tiempo_pieza_seg}s/u</span></> : null}
                        {r?.alertas ? <span className="inline-flex items-center gap-1 font-bold text-[#FFD60A]"><BellRing size={11} /> {r.alertas} {r.alertas === 1 ? "aviso" : "avisos"}</span> : null}
                      </p>
                    </div>
                    <span className="shrink-0 hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold"
                      style={{ background: `${e.c}1a`, color: e.c, border: `1px solid ${e.c}44` }}>
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: e.c }} />{e.label}
                    </span>
                    {r?.ingenieria_id && r.actualizado_at ? (
                      <span className="shrink-0 hidden lg:flex flex-col items-end leading-tight w-[150px]">
                        <span className="text-[12px] font-semibold text-zinc-300 truncate max-w-full">{r.actualizado_por || "—"}</span>
                        <span className="text-[11px] text-zinc-500 inline-flex items-center gap-1"><Clock size={10} /> {fechaCorta(r.actualizado_at)}</span>
                      </span>
                    ) : <span className="shrink-0 hidden lg:block w-[150px] text-right text-[12px] text-zinc-600">—</span>}
                    <ChevronRight size={18} className="shrink-0 text-zinc-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                  </motion.button>
                );
              })}
            </div>

            {visibles.length > mostrados.length && (
              <div className="mt-5 text-center">
                <button onClick={() => setLimite((l) => l + PASO)} className="min-h-[50px] px-6 rounded-2xl bg-white/[0.07] border border-white/[0.1] text-base font-bold text-white hover:bg-white/[0.12] cursor-pointer transition-colors">Mostrar {Math.min(PASO, visibles.length - mostrados.length)} más <span className="text-zinc-500">({visibles.length - mostrados.length} restantes)</span></button>
              </div>
            )}
          </>
        )}
      </div>

      <LibroRecetas parent={parent} abierto={libroAbierto} onCerrar={() => setLibroAbierto(false)} onCambio={avisar} onNueva={(n) => abrirEditor(null, n)} onEditar={abrirEditor} version={version} admin={admin} toast={toast} onEliminarProducto={pedirBorrarProd} />
      <EditorReceta
        abierto={editorAbierto}
        clave={editor.k}
        parent={parent}
        receta={editor.receta}
        cantidadRecetas={editor.cantidad ?? 0}
        materias={materias}
        semis={listas.SE || []}
        procesoSugerido={parent?.type === "SE" ? resumen.SE?.[parent.id]?.proceso : undefined}
        onCerrar={() => setEditorAbierto(false)}
        onGuardado={(nueva, nombre) => {
          setEditorAbierto(false);
          setVersion((v) => v + 1);
          avisar(nueva ? "¡Receta creada!" : "¡Cambios guardados!", `“${nombre}”`);
        }}
        toast={toast}
      />
      <Confirmacion texto={conf?.texto} detalle={conf?.detalle} />
      <ConfirmarBorrado
        abierto={!!borrarProd}
        titulo={borrarProd ? `¿Eliminar ${borrarProd.prod.codigo}?` : ""}
        mensaje={borrarProd ? `Se elimina “${borrarProd.prod.nombre}”${borrarProd.prod.type === "PT" ? " (producto terminado)" : " (semielaborado)"}. Esta acción no se puede deshacer.` : ""}
        lineas={borrarProd?.impacto ? (
          borrarProd.prod.type === "PT"
            ? (borrarProd.impacto.recetas > 0
                ? [`Se borran sus ${borrarProd.impacto.recetas} ${borrarProd.impacto.recetas === 1 ? "receta" : "recetas"}.`]
                : ["No tiene recetas cargadas."])
            : [
                ...(borrarProd.impacto.recetas_usan > 0 ? [`Se quita de ${borrarProd.impacto.recetas_usan} ${borrarProd.impacto.recetas_usan === 1 ? "receta que lo usa" : "recetas que lo usan"}.`] : []),
                ...(borrarProd.impacto.recetas_propias > 0 ? [`Se borran sus ${borrarProd.impacto.recetas_propias} ${borrarProd.impacto.recetas_propias === 1 ? "receta propia" : "recetas propias"}.`] : []),
                ...(!borrarProd.impacto.recetas_usan && !borrarProd.impacto.recetas_propias ? ["No está en ninguna receta."] : []),
              ]
        ) : (borrarProd ? ["Calculando impacto…"] : [])}
        borrando={borrarProd?.borrando}
        onConfirmar={confirmarBorrarProd}
        onCancelar={() => setBorrarProd(null)}
        textoConfirmar="Eliminar"
      />
      {toastNodo}
    </div>
  );
}
