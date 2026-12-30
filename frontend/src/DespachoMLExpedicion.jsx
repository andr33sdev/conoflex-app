// Despacho ML · Expedición — tabla prolija para armar y despachar sin papel.
// Vista por estado (Por preparar / Por despachar / Despachados) y acciones en lote.
import { useEffect, useMemo, useState } from "react";
import { Loader2, Package, Truck, FileText, Trash2, Search, Tag, ListChecks, Check, MoreVertical, ArrowUp } from "lucide-react";
import { api } from "./produccion/util";
import { getApiUrl } from "./apiConfig";
import VisorPdf from "./VisorPdf";

const COLS = "grid-cols-[minmax(250px,1.3fr)_56px_minmax(160px,1fr)_132px_minmax(150px,auto)]";

// Etiquetas que puede poner la oficina de MercadoLibre: FLEX (azul) y RETIRO (rosa).
const ETQ = {
  FLEX: "text-sky-300 bg-sky-500/15 border-sky-500/40",
  RETIRO: "text-pink-300 bg-pink-500/15 border-pink-500/40",
};
function EtiquetaPill({ tipo }) {
  if (!ETQ[tipo]) return null;
  // Mismo ancho que el pill del N° de envío (w-full en la columna) y palabra centrada.
  return <span className={`flex w-full items-center justify-center text-[11px] font-extrabold uppercase tracking-wide px-2 py-1 rounded-lg border ${ETQ[tipo]}`}>{tipo}</span>;
}

// En qué columna de trabajo cae cada pedido.
const estadoDe = (it) => (it.despachado ? "despachados" : it.preparado ? "despachar" : "preparar");

const TABS = [
  ["preparar", "Por preparar"],
  ["despachar", "Por despachar"],
  ["despachados", "Despachados"],
];

function Foto({ src, alt }) {
  const [err, setErr] = useState(false);
  if (!src || err) return (
    <div className="w-full h-full grid place-items-center bg-gradient-to-br from-white/[0.06] to-white/[0.02] text-zinc-500"><Package size={18} /></div>
  );
  return <img src={getApiUrl(src)} alt={alt} onError={() => setErr(true)} className="w-full h-full object-contain bg-white" />;
}

export default function DespachoMLExpedicion({ usuarioActual }) {
  const [items, setItems] = useState(null);
  const [filtro, setFiltro] = useState("preparar"); // preparar | despachar | despachados
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState({});
  const [pdfVer, setPdfVer] = useState(null);
  const [sel, setSel] = useState(null);       // null = sin selección; Set = modo selección
  const [loteBusy, setLoteBusy] = useState(false);
  const [menu, setMenu] = useState(null);     // id del pedido con el menú de etiquetas abierto
  const [modoSel, setModoSel] = useState("lote"); // qué se hace con la selección: "lote" (preparar/despachar) o "etiqueta"
  const [flexArriba, setFlexArriba] = useState(false); // agrupar los pedidos con etiqueta FLEX arriba de todo

  // Solo el rol MERCADOLIBRE OFICINA puede ver el menú y aplicar etiquetas.
  const puedeEtiquetar = String(usuarioActual?.rol || "").toUpperCase().trim() === "MERCADOLIBRE OFICINA";

  const aplicarEtiqueta = async (id, etiqueta) => {
    setMenu(null);
    setItems((xs) => (xs || []).map((x) => (x.id === id ? { ...x, etiqueta } : x))); // optimista
    try {
      // El número de envío puede cambiar (FLEX usa el del medio), así que lo actualizamos con lo que
      // devuelve el server; si no vino, recargamos para reflejar el valor real.
      const r = await api(`/api/despacho-ml/${id}/etiqueta`, { method: "PATCH", body: { etiqueta } });
      if (r?.envio_id) setItems((xs) => (xs || []).map((x) => (x.id === id ? { ...x, envio_id: r.envio_id } : x)));
      else cargar();
    } catch { cargar(); }
  };

  const cargar = async () => {
    try { setItems(await api("/api/despacho-ml")); } catch { setItems([]); }
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- setState ocurre tras el await
  useEffect(() => { cargar(); }, []);

  // Cerrar el menú de etiquetas al tocar en cualquier otro lado o al scrollear.
  useEffect(() => {
    if (!menu) return undefined;
    const cerrar = () => setMenu(null);
    document.addEventListener("click", cerrar);
    window.addEventListener("scroll", cerrar, true);
    return () => { document.removeEventListener("click", cerrar); window.removeEventListener("scroll", cerrar, true); };
  }, [menu]);

  const marcar = async (id, campo, valor) => {
    setBusy((b) => ({ ...b, [`${id}-${campo}`]: true }));
    try {
      await api(`/api/despacho-ml/${id}/${campo}`, { method: "PATCH", body: { valor, autor: usuarioActual?.nombre } });
      await cargar();
    } catch { /* noop */ } finally { setBusy((b) => ({ ...b, [`${id}-${campo}`]: false })); }
  };
  const borrar = async (id) => {
    if (!window.confirm("¿Borrar este pedido de la lista?")) return;
    try { await api(`/api/despacho-ml/${id}`, { method: "DELETE" }); await cargar(); } catch { /* noop */ }
  };
  const abrirPdf = (it) => setPdfVer({ id: it.id, titulo: it.producto || "PDF del pedido" });

  const cambiarFiltro = (k) => { setFiltro(k); setSel(null); };

  const term = q.trim().toLowerCase();
  const base = useMemo(() => items || [], [items]);
  const cuenta = useMemo(() => {
    const c = { preparar: 0, despachar: 0, despachados: 0 };
    base.forEach((it) => { c[estadoDe(it)]++; });
    return c;
  }, [base]);
  const lista = useMemo(() => {
    const l = base
      .filter((it) => estadoDe(it) === filtro)
      .filter((it) => !term
        || (it.sku || "").toLowerCase().includes(term)
        || (it.envio_id || "").toLowerCase().includes(term)
        || (it.producto || "").toLowerCase().includes(term));
    // Con FLEX arriba: los pedidos con etiqueta FLEX van primero (orden estable para el resto).
    if (flexArriba) return [...l].sort((a, b) => (b.etiqueta === "FLEX") - (a.etiqueta === "FLEX"));
    return l;
  }, [base, filtro, term, flexArriba]);

  // Lote: en "preparar" se prepara, en "despachar" se despacha.
  const campoLote = filtro === "preparar" ? "preparado" : "despachado";
  const puedeLote = filtro === "preparar" || filtro === "despachar";
  const seleccionando = sel !== null;

  const toggleSel = (id) => setSel((s) => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  const seleccionarTodo = () => setSel((s) => {
    const todos = lista.map((it) => it.id);
    return s && s.size === todos.length ? new Set() : new Set(todos);
  });
  const aplicarLote = async () => {
    const ids = [...(sel || [])];
    if (!ids.length) { setSel(null); return; }
    setLoteBusy(true);
    await Promise.all(ids.map((id) =>
      api(`/api/despacho-ml/${id}/${campoLote}`, { method: "PATCH", body: { valor: true, autor: usuarioActual?.nombre } }).catch(() => {})));
    setLoteBusy(false);
    setSel(null);
    await cargar();
  };

  // Aplicar la misma etiqueta a todos los seleccionados a la vez.
  const abrirSel = (modo) => { setModoSel(modo); setSel(new Set()); };
  const aplicarEtiquetaLote = async (etiqueta) => {
    const ids = [...(sel || [])];
    if (!ids.length) { setSel(null); return; }
    setLoteBusy(true);
    setItems((xs) => (xs || []).map((x) => (ids.includes(x.id) ? { ...x, etiqueta } : x))); // optimista
    await Promise.all(ids.map((id) =>
      api(`/api/despacho-ml/${id}/etiqueta`, { method: "PATCH", body: { etiqueta } }).catch(() => {})));
    setLoteBusy(false);
    setSel(null);
    await cargar();
  };

  if (items === null) return <div className="grid place-items-center py-24 text-zinc-500"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-6">
      {/* Encabezado */}
      <div className="flex items-end justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="text-[32px] sm:text-5xl font-extrabold tracking-tight text-white">Despacho <span className="text-[#FF5A00]">ML</span></h1>
          <p className="text-zinc-400 mt-1">{cuenta.preparar + cuenta.despachar} pedido{cuenta.preparar + cuenta.despachar === 1 ? "" : "s"} para armar y despachar.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por SKU o N° de envío…"
              className="w-full sm:w-72 pl-9 pr-3 py-2.5 rounded-xl bg-white/[0.05] border border-white/[0.08] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A00]/50" />
          </div>
          <div className="flex p-1 rounded-xl bg-white/[0.05] border border-white/[0.08]">
            {TABS.map(([k, t]) => (
              <button key={k} onClick={() => cambiarFiltro(k)} className={`px-3.5 py-2 rounded-lg text-[13px] font-bold transition-colors cursor-pointer ${filtro === k ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>
                {t}<span className={`ml-1.5 tabular-nums ${filtro === k ? "text-black/55" : "text-zinc-500"}`}>{cuenta[k]}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Barra de acciones en lote */}
      {lista.length > 0 && (puedeLote || puedeEtiquetar) && (
        <div className="flex items-center justify-between gap-3 mb-3 min-h-[40px]">
          {!seleccionando ? (
            <div className="flex items-center gap-2 flex-wrap">
              {puedeLote && (
                <button onClick={() => abrirSel("lote")} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.05] border border-white/[0.08] text-sm font-bold text-zinc-200 hover:bg-white/[0.1] cursor-pointer">
                  <ListChecks size={16} /> {filtro === "preparar" ? "Preparar varios" : "Despachar varios"}
                </button>
              )}
              {puedeEtiquetar && (
                <button onClick={() => abrirSel("etiqueta")} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.05] border border-white/[0.08] text-sm font-bold text-zinc-200 hover:bg-white/[0.1] cursor-pointer">
                  <Tag size={16} /> Etiquetar varios
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 text-sm">
                <span className="font-bold text-white">{sel.size} seleccionado{sel.size === 1 ? "" : "s"}</span>
                <button onClick={seleccionarTodo} className="text-[13px] text-[#ff8a4d] font-semibold hover:underline cursor-pointer">
                  {sel.size === lista.length ? "Quitar todo" : "Seleccionar todo"}
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button onClick={() => setSel(null)} className="px-3.5 py-2 rounded-xl text-sm font-bold text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer">Cancelar</button>
                {modoSel === "lote" ? (
                  <button onClick={aplicarLote} disabled={sel.size === 0 || loteBusy}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default ${filtro === "preparar" ? "bg-emerald-500 text-black hover:bg-emerald-400" : "bg-indigo-500 text-white hover:bg-indigo-400"}`}>
                    {loteBusy ? <Loader2 size={15} className="animate-spin" /> : (filtro === "preparar" ? <Package size={15} /> : <Truck size={15} />)}
                    {filtro === "preparar" ? `Preparar ${sel.size}` : `Despachar ${sel.size}`}
                  </button>
                ) : (
                  <>
                    <button onClick={() => aplicarEtiquetaLote("FLEX")} disabled={sel.size === 0 || loteBusy} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default bg-sky-500/20 text-sky-200 border border-sky-500/40 hover:bg-sky-500/30"><span className="w-2.5 h-2.5 rounded-full bg-sky-400" />FLEX {sel.size}</button>
                    <button onClick={() => aplicarEtiquetaLote("RETIRO")} disabled={sel.size === 0 || loteBusy} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default bg-pink-500/20 text-pink-200 border border-pink-500/40 hover:bg-pink-500/30"><span className="w-2.5 h-2.5 rounded-full bg-pink-400" />RETIRO {sel.size}</button>
                    <button onClick={() => aplicarEtiquetaLote(null)} disabled={sel.size === 0 || loteBusy} className="px-3.5 py-2 rounded-xl text-sm font-bold text-zinc-300 border border-white/[0.1] hover:bg-white/[0.06] cursor-pointer disabled:opacity-40 disabled:cursor-default">Quitar</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {lista.length === 0 ? (
        <div className="py-20 text-center text-zinc-500">
          <Package size={34} className="mx-auto mb-3 opacity-40" />
          {term ? "Ningún pedido coincide con la búsqueda."
            : filtro === "preparar" ? "No hay pedidos por preparar 🎉"
            : filtro === "despachar" ? "No hay pedidos por despachar."
            : "Todavía no hay pedidos despachados."}
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111114] overflow-hidden">
          <div className="overflow-x-auto">
            <div className="min-w-[820px]">
              {/* Cabecera de tabla */}
              <div className={`grid ${COLS} items-center gap-3 px-4 py-2.5 bg-white/[0.03] border-b border-white/[0.08] text-[11px] font-bold uppercase tracking-wide text-zinc-500 sticky top-0 z-10`}>
                <div>Producto</div>
                <div className="text-center">Cant.</div>
                <div>Cliente</div>
                <button onClick={() => setFlexArriba((v) => !v)} title="Agrupar los FLEX arriba (tocá de nuevo para volver al orden normal)"
                  className={`inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide cursor-pointer transition-colors ${flexArriba ? "text-sky-300" : "text-zinc-500 hover:text-zinc-300"}`}>
                  N° Envío {flexArriba && <ArrowUp size={13} />}
                </button>
                <div className="text-right pr-1">Acciones</div>
              </div>

              {/* Filas */}
              <div className="max-h-[calc(100vh-290px)] min-h-[260px] overflow-y-auto">
                {lista.map((it) => {
                  const acc = it.despachado ? "#6366f1" : it.preparado ? "#10b981" : "transparent";
                  const marcado = seleccionando && sel.has(it.id);
                  return (
                    <div key={it.id} style={{ borderLeft: `3px solid ${acc}` }}
                      onClick={seleccionando ? () => toggleSel(it.id) : undefined}
                      className={`grid ${COLS} items-center gap-3 px-4 py-2.5 border-b border-white/[0.05] transition-colors ${seleccionando ? "cursor-pointer select-none" : ""} ${marcado ? "bg-[#FF5A00]/[0.08]" : "hover:bg-white/[0.02]"} ${it.despachado ? "opacity-[0.55]" : ""}`}>
                      {/* Producto */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-lg overflow-hidden border border-white/[0.08] shrink-0 relative">
                          <Foto src={it.foto} alt={it.producto} />
                          {seleccionando && (
                            <div className={`absolute inset-0 grid place-items-center ${marcado ? "bg-[#FF5A00]/70" : "bg-black/45"}`}>
                              {marcado ? <Check size={20} className="text-white" /> : <div className="w-5 h-5 rounded-md border-2 border-white/80" />}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-white text-[13px] leading-tight line-clamp-2">{it.producto || "Producto sin nombre"}</div>
                          <div className="flex items-center gap-2 mt-1">
                            {it.sku && <span className="font-mono text-[11px] font-bold text-zinc-300 bg-white/[0.06] border border-white/[0.06] px-1.5 py-0.5 rounded">{it.sku}</span>}
                            {it.fecha_venta && <span className="text-[11px] text-zinc-500 truncate">{it.fecha_venta}</span>}
                          </div>
                        </div>
                      </div>

                      {/* Cantidad */}
                      <div className="text-center">
                        <span className="text-[15px] font-extrabold text-white tabular-nums">{it.cantidad}</span>
                      </div>

                      {/* Cliente + CUIT */}
                      <div className="min-w-0">
                        <div className="text-[12.5px] text-zinc-200 truncate">{it.razon_social || it.comprador || "—"}</div>
                        {it.cuit && <div className="text-[11px] text-zinc-500 font-mono mt-0.5 truncate">CUIT {it.cuit}</div>}
                      </div>

                      {/* N° de envío — bien visible; si hay etiqueta, va justo debajo */}
                      <div className="min-w-0 flex flex-col items-stretch gap-1.5">
                        {it.envio_id ? (
                          <span className="flex w-full items-center justify-center gap-1 font-mono text-[13px] font-extrabold text-[#ff8a4d] bg-[#FF5A00]/[0.12] border border-[#FF5A00]/40 px-2 py-1.5 rounded-lg" title="N° de envío">
                            <Tag size={12} className="shrink-0" /><span className="truncate">{it.envio_id}</span>
                          </span>
                        ) : <span className="text-zinc-600 text-xs">—</span>}
                        {it.etiqueta && <EtiquetaPill tipo={it.etiqueta} />}
                      </div>

                      {/* Acciones (se desactivan en modo selección) */}
                      <div className={`flex items-center justify-end gap-2 ${seleccionando ? "pointer-events-none opacity-40" : ""}`}>
                        <div className="flex flex-col gap-1.5">
                          <button onClick={() => marcar(it.id, "preparado", !it.preparado)}
                            className={`inline-flex items-center justify-center gap-1.5 w-[116px] text-[12px] font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${it.preparado ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30" : "bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1] border border-white/[0.08]"}`}>
                            {busy[`${it.id}-preparado`] ? <Loader2 size={13} className="animate-spin" /> : <Package size={13} />} {it.preparado ? "Preparado" : "Preparar"}
                          </button>
                          <button onClick={() => marcar(it.id, "despachado", !it.despachado)}
                            className={`inline-flex items-center justify-center gap-1.5 w-[116px] text-[12px] font-bold px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${it.despachado ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30" : "bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1] border border-white/[0.08]"}`}>
                            {busy[`${it.id}-despachado`] ? <Loader2 size={13} className="animate-spin" /> : <Truck size={13} />} {it.despachado ? "Despachado" : "Despachar"}
                          </button>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <button onClick={() => abrirPdf(it)} disabled={!it.tienePdf} title="Ver PDF"
                            className="w-8 h-8 grid place-items-center rounded-lg text-zinc-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer disabled:opacity-30 disabled:cursor-default">
                            <FileText size={15} />
                          </button>
                          <button onClick={() => borrar(it.id)} aria-label="Borrar" title="Borrar"
                            className="w-8 h-8 grid place-items-center rounded-lg text-zinc-600 hover:text-rose-400 bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer">
                            <Trash2 size={14} />
                          </button>
                        </div>
                        {puedeEtiquetar && (
                          <div className="self-center">
                            <button onClick={(e) => { e.stopPropagation(); if (menu?.id === it.id) { setMenu(null); return; } const r = e.currentTarget.getBoundingClientRect(); const alto = 150; const y = r.bottom + alto > window.innerHeight ? r.top - alto : r.bottom + 6; setMenu({ id: it.id, x: r.right, y }); }} title="Etiqueta" aria-label="Etiqueta"
                              className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer">
                              <MoreVertical size={16} />
                            </button>
                            {menu?.id === it.id && (
                              <div onClick={(e) => e.stopPropagation()} style={{ top: menu.y, left: menu.x - 176 }} className="fixed z-50 w-44 rounded-xl border border-white/[0.1] bg-[#17171b] shadow-[0_18px_50px_rgba(0,0,0,0.6)] p-1">
                                <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Etiqueta</p>
                                <button onClick={() => aplicarEtiqueta(it.id, "FLEX")} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-semibold text-zinc-200 hover:bg-white/[0.06] cursor-pointer"><span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" />FLEX</button>
                                <button onClick={() => aplicarEtiqueta(it.id, "RETIRO")} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-semibold text-zinc-200 hover:bg-white/[0.06] cursor-pointer"><span className="w-2.5 h-2.5 rounded-full bg-pink-400 shrink-0" />RETIRO</button>
                                {it.etiqueta && <button onClick={() => aplicarEtiqueta(it.id, null)} className="w-full flex items-center gap-2.5 px-2.5 py-2 mt-1 pt-2 rounded-lg text-sm text-zinc-400 hover:bg-white/[0.06] border-t border-white/[0.06] cursor-pointer">Quitar etiqueta</button>}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {pdfVer && (
        <VisorPdf src={`/api/despacho-ml/${pdfVer.id}/pdf`} titulo={pdfVer.titulo} onClose={() => setPdfVer(null)} />
      )}
    </div>
  );
}
