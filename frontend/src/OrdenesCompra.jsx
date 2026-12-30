import { useState, useEffect, useMemo, useRef } from "react";
import {
  ShoppingBag, Search, Plus, X, Loader2, Trash2, FileText, Building2,
  Calendar, MessageCircle, Check, Phone, User, ChevronRight, PackageSearch, RotateCcw, Send,
} from "lucide-react";

const API_BASE_URL = import.meta.env?.VITE_API_URL || "";
const url = (p) => `${API_BASE_URL}${p}`;
async function pedir(path, opciones) {
  const res = await fetch(url(path), opciones && { ...opciones, headers: { "Content-Type": "application/json" }, body: JSON.stringify(opciones.body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "No se pudo completar.");
  return d;
}

const campo = "w-full bg-[#0d0d0d] border border-zinc-700/80 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-[#FF5A00] transition-colors";
const money = (n) => (n == null ? "—" : new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(n));
const fechaCorta = (f) => {
  if (!f) return null;
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? null : d.toLocaleDateString("es-AR", { day: "2-digit", month: "short" });
};
const fechaLarga = (f) => {
  if (!f) return null;
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? null : d.toLocaleDateString("es-AR");
};

const ESTADO = {
  BORRADOR: { txt: "Borrador", cls: "bg-zinc-800 text-zinc-300 border-zinc-700" },
  NEGOCIANDO: { txt: "Francisco negociando", cls: "bg-amber-950/60 text-amber-300 border-amber-800/60" },
  ACORDADO: { txt: "Acordado · falta aprobar", cls: "bg-sky-950/60 text-sky-300 border-sky-800/60" },
  APROBADA: { txt: "Aprobada", cls: "bg-emerald-950/60 text-emerald-300 border-emerald-800/60" },
  FACTURA: { txt: "Pidiendo factura", cls: "bg-violet-950/60 text-violet-300 border-violet-800/60" },
  ENVIADA: { txt: "OC enviada", cls: "bg-teal-950/60 text-teal-300 border-teal-800/60" },
  CANCELADA: { txt: "Anulada", cls: "bg-zinc-900 text-zinc-500 border-zinc-800 line-through" },
};
const EMPRESA_CLS = {
  CONOPLAS: "bg-blue-500/10 text-blue-300 border-blue-500/30",
  SERENPLAS: "bg-purple-500/10 text-purple-300 border-purple-500/30",
};

const Pill = ({ children, cls }) => <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${cls}`}>{children}</span>;

// Autocompletar genérico (proveedores, materias primas)
function Autocompletar({ valor, onTexto, onElegir, sugerencias, placeholder, render, autoFocus }) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <input className={campo} value={valor} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off"
        onChange={(e) => { onTexto(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)} />
      {abierto && sugerencias.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full max-h-56 overflow-y-auto bg-[#161616] border border-zinc-700 rounded-lg shadow-2xl">
          {sugerencias.map((s, i) => (
            <li key={s.id ?? i}>
              <button type="button" onClick={() => { onElegir(s); setAbierto(false); }} className="w-full text-left px-3 py-2 hover:bg-zinc-800 transition-colors">{render(s)}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function OrdenesCompra({ esAdmin }) {
  const [equipo, setEquipo] = useState(false);
  const [tab, setTab] = useState("ordenes"); // "ordenes" | "conversaciones" (solo admin)
  const [desde, setDesde] = useState(() => new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10));
  const [hasta, setHasta] = useState(() => new Date().toISOString().slice(0, 10));
  const [fProv, setFProv] = useState("");
  const [fProd, setFProd] = useState("");
  const [proveedores, setProveedores] = useState([]);
  const [resultado, setResultado] = useState(null); // null = sin buscar; {ordenes:[]}
  const [buscando, setBuscando] = useState(false);
  const [detalle, setDetalle] = useState(null); // OC abierta
  const [nueva, setNueva] = useState(false);

  useEffect(() => { pedir("/api/proveedores").then((p) => setProveedores(Array.isArray(p) ? p : [])).catch(() => {}); }, []);

  const buscar = async () => {
    setBuscando(true);
    try {
      const q = new URLSearchParams({ desde, hasta });
      if (fProv.trim()) q.set("proveedor", fProv.trim());
      if (fProd.trim()) q.set("producto", fProd.trim());
      setResultado(await pedir(`/api/ordenes-compra?${q.toString()}`));
    } catch { setResultado({ ordenes: [] }); } finally { setBuscando(false); }
  };

  const abrir = async (id) => { try { setDetalle(await pedir(`/api/ordenes-compra/${id}`)); } catch { /* */ } };
  const refrescar = async () => { if (resultado) await buscar(); };

  const provSug = useMemo(() => {
    const t = fProv.trim().toLowerCase();
    if (!t) return [];
    return proveedores.filter((p) => p.nombre?.toLowerCase().includes(t)).slice(0, 8);
  }, [fProv, proveedores]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
      {/* Encabezado */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-extrabold text-white flex items-center gap-2.5"><ShoppingBag className="text-[#FF5A00]" size={28} /> Órdenes de Compra</h1>
          <p className="text-sm text-zinc-500 mt-1">Una OC por proveedor, emitida desde Conoplas o Serenplas.</p>
        </div>
        <div className="shrink-0 flex items-center gap-2">
          {esAdmin && (
            <button onClick={() => setEquipo(true)} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-100 font-bold text-sm transition-colors" title="Equipo de compras que habla con Francisco">
              <User size={16} /> Equipo
            </button>
          )}
          <button onClick={() => setNueva(true)} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FF5A00] hover:bg-orange-500 text-black font-bold text-sm transition-colors">
            <Plus size={18} /> Nueva OC
          </button>
        </div>
      </div>

      {esAdmin && (
        <div className="flex items-center gap-1 mb-6 bg-white/[0.04] border border-white/[0.07] rounded-xl p-1 w-fit">
          <button onClick={() => setTab("ordenes")} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${tab === "ordenes" ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>Órdenes</button>
          <button onClick={() => setTab("conversaciones")} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${tab === "conversaciones" ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>Conversaciones</button>
        </div>
      )}

      {tab === "conversaciones" && esAdmin && <ConversacionesPanel />}

      {tab === "ordenes" && (<>
      {/* Búsqueda */}
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Desde</label>
            <input type="date" className={`${campo} mt-1`} value={desde} onChange={(e) => setDesde(e.target.value)} />
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Hasta</label>
            <input type="date" className={`${campo} mt-1`} value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Proveedor <span className="text-zinc-600 normal-case font-normal">(opcional)</span></label>
            <div className="mt-1">
              <Autocompletar valor={fProv} onTexto={setFProv} onElegir={(p) => setFProv(p.nombre)} sugerencias={provSug} placeholder="Todos" render={(p) => <span className="text-sm text-white">{p.nombre}</span>} />
            </div>
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Producto <span className="text-zinc-600 normal-case font-normal">(opcional)</span></label>
            <input className={`${campo} mt-1`} value={fProd} onChange={(e) => setFProd(e.target.value)} placeholder="Código o nombre" />
          </div>
          <div className="flex items-end">
            <button onClick={buscar} disabled={buscando} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white font-bold text-sm disabled:opacity-50 transition-colors">
              {buscando ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} Buscar
            </button>
          </div>
        </div>
      </div>

      {/* Resultados */}
      {resultado === null ? (
        <div className="text-center py-24 text-zinc-600">
          <PackageSearch size={40} className="mx-auto mb-3 opacity-50" />
          <p className="text-sm">Elegí un rango de fechas y tocá <span className="text-zinc-400 font-semibold">Buscar</span>.</p>
        </div>
      ) : resultado.ordenes.length === 0 ? (
        <div className="text-center py-24 text-zinc-600"><p className="text-sm">No hay órdenes de compra en ese período.</p></div>
      ) : (
        <div className="space-y-2">
          {resultado.ordenes.map((o) => {
            const e = ESTADO[o.estado] || ESTADO.BORRADOR;
            return (
              <button key={o.id} onClick={() => abrir(o.id)} className="w-full text-left rounded-xl border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04] hover:border-white/[0.12] transition-colors p-4 flex items-center gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-white text-sm">{o.numero}</span>
                    <Pill cls={EMPRESA_CLS[o.empresa] || "border-zinc-700 text-zinc-300"}>{o.empresa_nombre}</Pill>
                    <Pill cls={e.cls}>{e.txt}</Pill>
                  </div>
                  <p className="text-[15px] font-bold text-white mt-1.5 truncate">{o.proveedor_nombre}</p>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {o.cantidad_items} ítem{o.cantidad_items === 1 ? "" : "s"}
                    {o.fecha_preferente ? ` · entrega ${fechaCorta(o.fecha_preferente)}` : ""}
                    {o.total_referencia != null ? ` · ${money(o.total_referencia)}` : ""}
                  </p>
                </div>
                <ChevronRight size={18} className="text-zinc-600 shrink-0" />
              </button>
            );
          })}
        </div>
      )}
      </>)}

      {nueva && <NuevaOC proveedores={proveedores} onCerrar={() => setNueva(false)} onCreada={async () => { setNueva(false); await refrescar(); }} />}
      {detalle && <DetalleOC oc={detalle} esAdmin={esAdmin} onCerrar={() => setDetalle(null)} onCambio={async () => { await abrir(detalle.id); await refrescar(); }} />}
      {equipo && <EquipoCompras onCerrar={() => setEquipo(false)} />}
    </div>
  );
}

// ---------------- Nueva OC ----------------
// Pestaña admin: todas las conversaciones de Francisco (compras) en un lugar, con el chat y "limpiar pasado".
const TIPO_CONV = {
  EQUIPO: { t: "Equipo", cls: "bg-emerald-950/50 text-emerald-300 border-emerald-800/60" },
  PROVEEDOR: { t: "Proveedor", cls: "bg-sky-950/50 text-sky-300 border-sky-800/60" },
  OTRO: { t: "Sin identificar", cls: "bg-zinc-800 text-zinc-400 border-zinc-700" },
};
function ConversacionesPanel() {
  const [lista, setLista] = useState(null);
  const [sel, setSel] = useState(null);
  const [msgs, setMsgs] = useState(null);
  const [limpiando, setLimpiando] = useState(false);
  const [respondiendo, setRespondiendo] = useState(false);
  useEffect(() => {
    let vivo = true;
    (async () => { try { const d = await pedir("/api/ordenes-compra/conversaciones"); if (vivo) setLista(d); } catch { if (vivo) setLista([]); } })();
    return () => { vivo = false; };
  }, []);
  const abrir = async (c) => {
    setSel(c); setMsgs(null);
    try { const d = await pedir(`/api/ordenes-compra/conversaciones/${c.id}/mensajes`); setMsgs(d.mensajes || []); } catch { setMsgs([]); }
  };
  const limpiar = async () => {
    if (!sel) return;
    if (!confirm(`¿Limpiar el pasado de ${sel.nombre || sel.telefono}? Francisco deja de mirar lo que se habló antes (por ejemplo, cuando este número habló con Aldana como cliente).`)) return;
    setLimpiando(true);
    try { await pedir(`/api/ordenes-compra/conversaciones/${sel.id}/limpiar`, { method: "POST", body: {} }); } catch { /* */ } finally { setLimpiando(false); }
  };
  const responderAhora = async () => {
    if (!sel) return;
    setRespondiendo(true);
    try {
      await pedir(`/api/ordenes-compra/conversaciones/${sel.id}/responder-ahora`, { method: "POST", body: {} });
      const d = await pedir(`/api/ordenes-compra/conversaciones/${sel.id}/mensajes`); // refrescar: ya respondió
      setMsgs(d.mensajes || []);
    } catch { /* lo toma una persona si no pudo */ } finally { setRespondiendo(false); }
  };
  return (
    <div className="grid grid-cols-1 md:grid-cols-[320px_1fr] gap-4">
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden max-h-[70vh] overflow-y-auto">
        {lista === null ? (
          <p className="text-xs text-zinc-500 flex items-center gap-1.5 p-4"><Loader2 size={12} className="animate-spin" /> Cargando…</p>
        ) : lista.length === 0 ? (
          <p className="text-xs text-zinc-500 p-4 text-center">Todavía no hay conversaciones de compras.</p>
        ) : lista.map((c) => {
          const tp = TIPO_CONV[c.tipo] || TIPO_CONV.OTRO;
          return (
            <button key={c.id} onClick={() => abrir(c)} className={`w-full text-left px-3 py-3 border-b border-white/[0.05] hover:bg-white/[0.04] transition-colors ${sel?.id === c.id ? "bg-white/[0.06]" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white truncate">{c.nombre || c.telefono}</span>
                <Pill cls={tp.cls}>{tp.t}</Pill>
              </div>
              <p className="text-[11px] text-zinc-500 truncate mt-0.5">{c.ultimo_texto || c.telefono}</p>
            </button>
          );
        })}
      </div>
      <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4 min-h-[300px] max-h-[70vh] overflow-y-auto flex flex-col">
        {!sel ? (
          <p className="text-sm text-zinc-600 m-auto">Elegí una conversación para ver el chat.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 mb-3 pb-3 border-b border-white/[0.06]">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{sel.nombre || sel.telefono}</p>
                <p className="text-[11px] text-zinc-500 inline-flex items-center gap-1"><Phone size={11} /> {sel.telefono}</p>
              </div>
              <div className="shrink-0 flex items-center gap-2">
                <button onClick={responderAhora} disabled={respondiendo} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FF5A00]/15 hover:bg-[#FF5A00]/25 border border-[#FF5A00]/30 text-orange-100 text-xs font-bold disabled:opacity-50" title="Francisco responde ahora al último mensaje, sin esperar a que escriban de nuevo">
                  {respondiendo ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Responder ahora
                </button>
                <button onClick={limpiar} disabled={limpiando} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-300 text-xs font-bold disabled:opacity-50" title="Francisco deja de mirar lo anterior">
                  {limpiando ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Limpiar pasado
                </button>
              </div>
            </div>
            <div className="space-y-2 flex-1">
              {msgs === null ? (
                <p className="text-xs text-zinc-500 flex items-center gap-1.5 py-2"><Loader2 size={12} className="animate-spin" /> Cargando…</p>
              ) : msgs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-2 text-center">Sin mensajes.</p>
              ) : msgs.map((m) => {
                const saliente = m.direccion === "OUT";
                return (
                  <div key={m.id} className={`flex ${saliente ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${saliente ? "bg-[#FF5A00]/15 border border-[#FF5A00]/25 text-orange-50 rounded-br-sm" : "bg-white/[0.06] border border-white/[0.08] text-zinc-100 rounded-bl-sm"}`}>
                      <p className="text-[10px] font-bold uppercase tracking-wider mb-0.5 opacity-60">{saliente ? "Francisco" : (sel.tipo === "EQUIPO" ? "Equipo" : "Proveedor")}</p>
                      <p className="whitespace-pre-wrap break-words leading-snug">{m.texto}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Panel admin: equipo de compras (jefes/colegas que hablan con Francisco como parte del equipo).
function EquipoCompras({ onCerrar }) {
  const [lista, setLista] = useState(null);
  const [nombre, setNombre] = useState("");
  const [tel, setTel] = useState("");
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  const cargar = async () => { try { setLista(await pedir("/api/ordenes-compra/equipo")); } catch (e) { setMsg(e.message); setLista([]); } };
  useEffect(() => {
    let vivo = true;
    (async () => { try { const d = await pedir("/api/ordenes-compra/equipo"); if (vivo) setLista(d); } catch (e) { if (vivo) { setMsg(e.message); setLista([]); } } })();
    return () => { vivo = false; };
  }, []);
  const agregar = async () => {
    if (!nombre.trim() || !tel.trim()) { setMsg("Poné nombre y teléfono."); return; }
    setGuardando(true); setMsg("");
    try { await pedir("/api/ordenes-compra/equipo", { method: "POST", body: { nombre: nombre.trim(), telefono: tel.trim() } }); setNombre(""); setTel(""); await cargar(); }
    catch (e) { setMsg(e.message); } finally { setGuardando(false); }
  };
  const borrar = async (id) => { try { await pedir(`/api/ordenes-compra/equipo/${id}`, { method: "DELETE" }); await cargar(); } catch (e) { setMsg(e.message); } };
  return (
    <div className="fixed inset-0 z-[2000] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCerrar}>
      <div onClick={(e) => e.stopPropagation()} className="bg-[#141414] border border-zinc-800 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 sticky top-0 bg-[#141414] z-10">
          <div>
            <h3 className="text-white font-bold flex items-center gap-2"><User size={18} className="text-[#FF5A00]" /> Equipo de compras</h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">Estos números hablan con Francisco como parte del equipo, no como proveedores.</p>
          </div>
          <button onClick={onCerrar} className="text-zinc-500 hover:text-white"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input className={campo} placeholder="Nombre (ej: Laura)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
              <input className={campo} placeholder="WhatsApp (ej: 11 2589 3277)" value={tel} onChange={(e) => setTel(e.target.value)} inputMode="tel" />
            </div>
            <button onClick={agregar} disabled={guardando || !nombre.trim() || !tel.trim()} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#FF5A00] hover:bg-orange-500 text-black text-sm font-bold disabled:opacity-50">
              {guardando ? <Loader2 size={14} className="animate-spin" /> : <Plus size={16} />} Agregar al equipo
            </button>
          </div>
          {msg && <p className="text-xs text-rose-300">{msg}</p>}
          <div className="space-y-1.5">
            {lista === null ? (
              <p className="text-xs text-zinc-500 flex items-center gap-1.5 py-2"><Loader2 size={12} className="animate-spin" /> Cargando…</p>
            ) : lista.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2 text-center">Todavía no hay nadie cargado.</p>
            ) : lista.map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm text-white font-semibold truncate">{j.nombre}</p>
                  <p className="text-xs text-zinc-500 inline-flex items-center gap-1"><Phone size={11} /> {j.telefono}</p>
                </div>
                <button onClick={() => { if (confirm(`¿Quitar a ${j.nombre} del equipo?`)) borrar(j.id); }} className="shrink-0 p-1.5 rounded-md text-zinc-500 hover:text-red-400 hover:bg-white/[0.05]" title="Quitar"><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function NuevaOC({ proveedores, onCerrar, onCreada }) {
  const [empresa, setEmpresa] = useState("");
  const [empresas, setEmpresas] = useState([]);
  const [prov, setProv] = useState(null);
  const [provTxt, setProvTxt] = useState("");
  const [fecha, setFecha] = useState("");
  const [obs, setObs] = useState("");
  const [items, setItems] = useState([]); // {materia_prima_id, codigo, nombre, unidad, cantidad}
  const [mps, setMps] = useState([]);
  const [mpTxt, setMpTxt] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    pedir("/api/ordenes-compra/empresas").then(setEmpresas).catch(() => setEmpresas([]));
    fetch(url("/api/materias-primas")).then((r) => r.json()).then((d) => setMps(Array.isArray(d) ? d : (d.items || d.materias || []))).catch(() => setMps([]));
  }, []);

  const provSug = useMemo(() => {
    const t = provTxt.trim().toLowerCase();
    if (!t) return [];
    return proveedores.filter((p) => p.nombre?.toLowerCase().includes(t)).slice(0, 8);
  }, [provTxt, proveedores]);

  const mpSug = useMemo(() => {
    const t = mpTxt.trim().toLowerCase();
    if (!t) return [];
    const puestos = new Set(items.map((i) => i.materia_prima_id));
    return mps.filter((m) => !puestos.has(m.id) && (`${m.codigo || ""} ${m.nombre || ""}`.toLowerCase().includes(t))).slice(0, 8);
  }, [mpTxt, mps, items]);

  const agregar = (m) => { setItems((x) => [...x, { materia_prima_id: m.id, codigo: m.codigo, nombre: m.nombre, unidad: m.unidad_medida || m.unidad || "", cantidad: 1 }]); setMpTxt(""); };
  const quitar = (id) => setItems((x) => x.filter((i) => i.materia_prima_id !== id));
  const setCant = (id, v) => setItems((x) => x.map((i) => (i.materia_prima_id === id ? { ...i, cantidad: v } : i)));

  const crear = async () => {
    setError("");
    if (!empresa) return setError("Elegí desde qué empresa se emite.");
    if (!prov) return setError("Elegí un proveedor.");
    if (!items.length) return setError("Agregá al menos una materia prima.");
    setGuardando(true);
    try {
      await pedir("/api/ordenes-compra", { method: "POST", body: { empresa, proveedor_id: prov.id, fecha_preferente: fecha || null, observaciones: obs, items: items.map((i) => ({ materia_prima_id: i.materia_prima_id, cantidad: Number(i.cantidad) || 0 })) } });
      onCreada();
    } catch (e) { setError(e.message); } finally { setGuardando(false); }
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onCerrar}>
      <div onClick={(e) => e.stopPropagation()} className="bg-[#141414] border border-zinc-800 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 sticky top-0 bg-[#141414] z-10">
          <h3 className="text-white font-bold text-lg">Nueva orden de compra</h3>
          <button onClick={onCerrar} className="p-1.5 rounded-md text-zinc-400 hover:bg-zinc-800"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-5">
          {/* Empresa emisora */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Se emite desde</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {empresas.map((e) => (
                <button key={e.id} onClick={() => setEmpresa(e.id)} className={`rounded-xl border px-4 py-3 text-left transition-colors ${empresa === e.id ? "border-[#FF5A00] bg-[#FF5A00]/10" : "border-zinc-700 bg-[#0d0d0d] hover:bg-zinc-900"}`}>
                  <span className="flex items-center gap-2 text-sm font-bold text-white"><Building2 size={15} className="text-zinc-400" /> {e.nombre}</span>
                  <span className="block text-[11px] text-zinc-500 mt-0.5">CUIT {e.cuit}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Proveedor */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Proveedor</label>
            <div className="mt-1.5">
              {prov ? (
                <div className="flex items-center justify-between rounded-lg border border-zinc-700 bg-[#0d0d0d] px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{prov.nombre}</p>
                    <p className="text-[11px] text-zinc-500 flex items-center gap-2">{prov.telefono ? <span className="inline-flex items-center gap-1"><Phone size={11} /> {prov.telefono}</span> : <span className="text-amber-400">Sin WhatsApp cargado</span>}{prov.contacto ? <span className="inline-flex items-center gap-1"><User size={11} /> {prov.contacto}</span> : null}</p>
                  </div>
                  <button onClick={() => { setProv(null); setProvTxt(""); }} className="text-zinc-500 hover:text-white p-1"><X size={16} /></button>
                </div>
              ) : (
                <Autocompletar valor={provTxt} onTexto={setProvTxt} onElegir={(p) => { setProv(p); setProvTxt(p.nombre); }} sugerencias={provSug} placeholder="Buscá el proveedor…" render={(p) => <span className="block"><span className="text-sm text-white font-semibold">{p.nombre}</span>{p.telefono ? <span className="block text-[11px] text-zinc-500">{p.telefono}</span> : null}</span>} />
              )}
            </div>
          </div>

          {/* Materias primas */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Materias primas</label>
            <div className="mt-1.5 space-y-1.5">
              {items.map((i) => (
                <div key={i.materia_prima_id} className="flex items-start gap-2 rounded-lg border border-zinc-800 bg-[#0d0d0d] px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-mono text-[#FF5A00] break-all">{i.codigo}</p>
                    <p className="text-sm text-white font-semibold break-words leading-snug">{i.nombre}</p>
                  </div>
                  <input type="number" min="0" step="any" value={i.cantidad} onChange={(e) => setCant(i.materia_prima_id, e.target.value)} className="w-24 bg-[#0d0d0d] border border-zinc-700 rounded-md px-2 py-1.5 text-sm text-white text-right focus:outline-none focus:border-[#FF5A00]" />
                  <span className="text-xs text-zinc-500 w-10 shrink-0">{i.unidad || "u"}</span>
                  <button onClick={() => quitar(i.materia_prima_id)} className="text-zinc-500 hover:text-red-400 p-1 shrink-0"><Trash2 size={15} /></button>
                </div>
              ))}
              <Autocompletar valor={mpTxt} onTexto={setMpTxt} onElegir={agregar} sugerencias={mpSug} placeholder="Buscá una materia prima por código o nombre…" render={(m) => <span className="block"><span className="text-[#FF5A00] font-mono text-xs mr-1.5">{m.codigo}</span><span className="text-sm text-white">{m.nombre}</span></span>} />
            </div>
          </div>

          {/* Fecha preferente + observaciones */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Fecha preferente de entrega</label>
              <input type="date" className={`${campo} mt-1.5`} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Observaciones <span className="text-zinc-600 normal-case font-normal">(opcional)</span></label>
            <textarea rows={2} className={`${campo} mt-1.5 resize-none`} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Condiciones, aclaraciones…" />
          </div>

          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-zinc-800 sticky bottom-0 bg-[#141414]">
          <button onClick={onCerrar} className="px-4 py-2 rounded-lg text-sm text-zinc-300 hover:bg-zinc-800">Cancelar</button>
          <button onClick={crear} disabled={guardando} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF5A00] hover:bg-orange-500 text-black text-sm font-bold disabled:opacity-50">
            {guardando ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Crear OC
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- Detalle OC ----------------
const PRESETS_ALDANA = [
  { chip: "Fecha exacta", txt: "Preguntale qué día exacto puede tener la entrega lista." },
  { chip: "Precio elevado", txt: "Decile con tacto y respeto que el precio nos quedó algo elevado, a ver si puede mejorarlo." },
  { chip: "No nos alcanza", txt: "Decile cordialmente que esa disponibilidad no nos alcanza para la fecha que necesitamos." },
];

// Chat de Francisco con el proveedor de esta OC. Se ve solo acá, dentro del panel de OC.
function ConversacionProveedor({ ocId }) {
  const [msgs, setMsgs] = useState(null);
  const [cargando, setCargando] = useState(false);
  const cargar = async () => {
    setCargando(true);
    try { const d = await pedir(`/api/ordenes-compra/${ocId}/conversacion`); setMsgs(d.mensajes || []); }
    catch { setMsgs([]); } finally { setCargando(false); }
  };
  useEffect(() => {
    let vivo = true;
    (async () => {
      setCargando(true);
      try { const d = await pedir(`/api/ordenes-compra/${ocId}/conversacion`); if (vivo) setMsgs(d.mensajes || []); }
      catch { if (vivo) setMsgs([]); } finally { if (vivo) setCargando(false); }
    })();
    return () => { vivo = false; };
  }, [ocId]);
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Conversación con el proveedor</span>
        <button onClick={cargar} className="text-[11px] text-zinc-500 hover:text-white inline-flex items-center gap-1">
          {cargando ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />} Actualizar
        </button>
      </div>
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 space-y-2 max-h-72 overflow-y-auto">
        {msgs === null ? (
          <p className="text-xs text-zinc-500 flex items-center gap-1.5 py-2"><Loader2 size={12} className="animate-spin" /> Cargando…</p>
        ) : msgs.length === 0 ? (
          <p className="text-xs text-zinc-500 py-2 text-center">Todavía no hay conversación con el proveedor.</p>
        ) : msgs.map((m) => {
          const saliente = m.direccion === "OUT";
          return (
            <div key={m.id} className={`flex ${saliente ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${saliente ? "bg-[#FF5A00]/15 border border-[#FF5A00]/25 text-orange-50 rounded-br-sm" : "bg-white/[0.06] border border-white/[0.08] text-zinc-100 rounded-bl-sm"}`}>
                <p className="text-[10px] font-bold uppercase tracking-wider mb-0.5 opacity-60">{saliente ? "Francisco" : "Proveedor"}</p>
                <p className="whitespace-pre-wrap break-words leading-snug">{m.texto}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DetalleOC({ oc, esAdmin, onCerrar, onCambio }) {
  const [acc, setAcc] = useState("");
  const [instr, setInstr] = useState("");
  const [instrMsg, setInstrMsg] = useState("");

  const reiniciar = async () => {
    if (!confirm("Reiniciar para probar de nuevo: borra la conversación de WhatsApp con el proveedor y deja la OC en borrador. ¿Seguís?")) return;
    setAcc("reiniciar");
    try { await pedir(`/api/ordenes-compra/${oc.id}/reiniciar-chat`, { method: "POST", body: {} }); await onCambio(); }
    catch (e2) { alert(e2.message); } finally { setAcc(""); }
  };
  const e = ESTADO[oc.estado] || ESTADO.BORRADOR;
  const enGestion = oc.estado === "NEGOCIANDO" || oc.estado === "ACORDADO";

  const pedirAldana = async () => {
    if (!instr.trim()) return;
    setAcc("instruir"); setInstrMsg("");
    try {
      const d = await pedir(`/api/ordenes-compra/${oc.id}/instruir`, { method: "POST", body: { instruccion: instr.trim() } });
      setInstr(""); setInstrMsg(d.enviado ? "Francisco se lo transmitió al proveedor ✓" : "Enviado ✓");
      await onCambio();
    } catch (e2) { setInstrMsg(e2.message); } finally { setAcc(""); }
  };

  const accion = async (path, label) => {
    setAcc(label);
    try { await pedir(`/api/ordenes-compra/${oc.id}/${path}`, { method: "POST", body: {} }); await onCambio(); }
    catch (err) { alert(err.message); } finally { setAcc(""); }
  };

  const verPdf = () => {
    const filas = (oc.items || []).map((i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${i.codigo || ""}</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${i.nombre || ""}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${Number(i.cantidad)} ${i.unidad || ""}</td></tr>`).join("");
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${oc.numero}</title></head>
      <body style="font-family:Arial,Helvetica,sans-serif;color:#111;max-width:720px;margin:24px auto;padding:0 16px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:12px">
          <div><div style="font-size:20px;font-weight:800">${oc.empresa_nombre}</div><div style="font-size:12px;color:#555">CUIT ${oc.empresa_cuit || ""}</div></div>
          <div style="text-align:right"><div style="font-size:12px;color:#555">ORDEN DE COMPRA</div><div style="font-size:18px;font-weight:800;font-family:monospace">${oc.numero}</div></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:14px;font-size:13px">
          <div><b>Proveedor</b><br>${oc.proveedor_nombre || ""}<br>${oc.proveedor_contacto || ""}</div>
          <div style="text-align:right"><b>Entrega preferente</b><br>${fechaLarga(oc.fecha_preferente) || "A convenir"}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:13px">
          <thead><tr style="background:#f3f3f3"><th style="padding:6px 8px;text-align:left">Código</th><th style="padding:6px 8px;text-align:left">Descripción</th><th style="padding:6px 8px;text-align:right">Cantidad</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
        ${oc.observaciones ? `<p style="margin-top:14px;font-size:12px;color:#555"><b>Observaciones:</b> ${oc.observaciones}</p>` : ""}
        <p style="margin-top:28px;font-size:11px;color:#999">Documento generado desde el sistema de gestión · ${oc.numero}</p>
        <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    w.document.close();
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-black/70 flex justify-end" onClick={onCerrar}>
      <div onClick={(ev) => ev.stopPropagation()} className="bg-[#141414] border-l border-zinc-800 w-full max-w-lg h-full overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 sticky top-0 bg-[#141414] z-10">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-white">{oc.numero}</span>
            <Pill cls={EMPRESA_CLS[oc.empresa] || "border-zinc-700 text-zinc-300"}>{oc.empresa_nombre}</Pill>
            <Pill cls={e.cls}>{e.txt}</Pill>
          </div>
          <button onClick={onCerrar} className="p-1.5 rounded-md text-zinc-400 hover:bg-zinc-800"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-5">
          {/* Proveedor */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
            <p className="text-sm font-bold text-white">{oc.proveedor_nombre}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs text-zinc-500">
              {oc.proveedor_telefono ? <span className="inline-flex items-center gap-1"><Phone size={12} /> {oc.proveedor_telefono}</span> : <span className="text-amber-400">Sin WhatsApp cargado</span>}
              {oc.proveedor_contacto ? <span className="inline-flex items-center gap-1"><User size={12} /> {oc.proveedor_contacto}</span> : null}
              {oc.fecha_preferente ? <span className="inline-flex items-center gap-1"><Calendar size={12} /> Entrega {fechaCorta(oc.fecha_preferente)}</span> : null}
            </div>
            <p className="text-[11px] text-zinc-600 mt-1">CUIT emisor: {oc.empresa_cuit}</p>
          </div>

          {/* Ítems */}
          <div>
            <div className="flex items-center justify-between mb-2"><span className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Materias primas</span><span className="text-[11px] text-zinc-600">precio de referencia interno</span></div>
            <div className="rounded-xl border border-white/[0.07] overflow-hidden">
              {(oc.items || []).map((i, idx) => (
                <div key={i.id} className={`flex items-start gap-3 px-3 py-2.5 ${idx ? "border-t border-white/[0.06]" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-mono text-[#FF5A00] break-all">{i.codigo}</p>
                    <p className="text-sm text-white break-words leading-snug">{i.nombre}</p>
                    <p className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">{Number(i.cantidad)} {i.unidad || "u"} × {i.precio_unitario != null ? money(i.precio_unitario) : "s/ costo"}</p>
                  </div>
                  <span className="text-sm text-zinc-200 tabular-nums shrink-0 text-right">{i.subtotal != null ? money(i.subtotal) : "—"}</span>
                </div>
              ))}
              <div className="flex items-center justify-between px-3 py-2.5 border-t border-white/[0.1] bg-white/[0.02]">
                <span className="text-xs font-bold text-zinc-400 uppercase tracking-wider">Total referencia</span>
                <span className="text-sm font-bold text-white tabular-nums">{money(oc.total_referencia)}</span>
              </div>
            </div>
          </div>

          {oc.observaciones && <div><span className="text-[11px] font-bold uppercase tracking-widest text-zinc-500">Observaciones</span><p className="text-sm text-zinc-300 mt-1 whitespace-pre-wrap">{oc.observaciones}</p></div>}

          {(oc.precio_acordado != null || oc.disponibilidad_acordada) && (
            <div className="rounded-xl border border-sky-800/40 bg-sky-950/20 p-4">
              <p className="text-[11px] font-bold uppercase tracking-widest text-sky-300 mb-1.5">Acordado con el proveedor</p>
              {oc.precio_acordado != null && <p className="text-sm text-white">Precio: <b>{money(oc.precio_acordado)}</b>{oc.precio_variacion ? <span className="text-sky-300/80 text-xs ml-1.5">({oc.precio_variacion})</span> : null}</p>}
              {oc.disponibilidad_acordada && <p className="text-sm text-white">Disponibilidad: <b>{oc.disponibilidad_acordada}</b></p>}
              <p className="text-[11px] text-sky-300/70 mt-1.5">Dale el visto bueno para que Francisco envíe la OC y pida la factura.</p>
            </div>
          )}
          {enGestion && (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <p className="text-[11px] font-bold uppercase tracking-widest text-zinc-500 mb-2">Pedirle algo a Francisco</p>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {PRESETS_ALDANA.map((p) => (
                  <button key={p.chip} onClick={() => setInstr(p.txt)} className="text-[11px] px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.08] text-zinc-300 hover:bg-white/[0.1] transition-colors">{p.chip}</button>
                ))}
              </div>
              <textarea rows={2} value={instr} onChange={(ev) => setInstr(ev.target.value)} placeholder="Ej: preguntale qué día exacto puede entregar…" className={`${campo} resize-none`} />
              <div className="flex items-center justify-between gap-2 mt-2">
                <span className={`text-[11px] ${/no se|error|escribí|cargado|gestionando/i.test(instrMsg) ? "text-rose-300" : "text-emerald-400"}`}>{instrMsg}</span>
                <button onClick={pedirAldana} disabled={acc === "instruir" || !instr.trim()} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white text-sm font-bold disabled:opacity-50">
                  {acc === "instruir" ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} />} Pedir a Francisco
                </button>
              </div>
            </div>
          )}
          {oc.proveedor_telefono && oc.estado !== "BORRADOR" && <ConversacionProveedor ocId={oc.id} />}
        </div>

        {/* Acciones */}
        <div className="px-5 py-4 border-t border-zinc-800 sticky bottom-0 bg-[#141414] space-y-2">
          <div className="flex gap-2">
            <button onClick={verPdf} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-100 text-sm font-bold"><FileText size={16} /> Ver PDF</button>
            {oc.estado === "BORRADOR" && (
              <button onClick={() => accion("aldana", "aldana")} disabled={!!acc} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#FF5A00] hover:bg-orange-500 text-black text-sm font-bold disabled:opacity-50">
                {acc === "aldana" ? <Loader2 size={16} className="animate-spin" /> : <MessageCircle size={16} />} Francisco entra en acción
              </button>
            )}
            {oc.estado === "ACORDADO" && (
              <button onClick={() => accion("aprobar", "aprobar")} disabled={!!acc} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50">
                {acc === "aprobar" ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Dar visto bueno
              </button>
            )}
          </div>
          {oc.estado === "NEGOCIANDO" && <p className="text-[12px] text-amber-400/90 text-center">Francisco está gestionando precio y disponibilidad con el proveedor.</p>}
          {!["CANCELADA", "ENVIADA"].includes(oc.estado) && (
            <button onClick={() => { if (confirm("¿Anular esta orden de compra?")) accion("anular", "anular"); }} disabled={!!acc} className="w-full text-center text-[12px] text-zinc-500 hover:text-red-400 py-1">Anular OC</button>
          )}
          {esAdmin && (
            <button onClick={reiniciar} disabled={!!acc} className="w-full inline-flex items-center justify-center gap-1.5 text-center text-[11px] text-zinc-600 hover:text-amber-300 py-1 border-t border-white/[0.05] mt-1 pt-2">
              {acc === "reiniciar" ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Reiniciar conversación (prueba)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
