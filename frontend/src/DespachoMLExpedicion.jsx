// Despacho ML · Expedición — tabla prolija para armar y despachar sin papel.
// Cada fila: foto, producto + SKU, cantidad grande, cliente + CUIT, destino (pueblo, provincia),
// N° de envío bien visible junto a las acciones, y marcar Preparado / Despachado.
import { useEffect, useMemo, useState } from "react";
import { Loader2, Package, Truck, FileText, MapPin, Trash2, ImageOff, Search, Tag } from "lucide-react";
import { api } from "./produccion/util";
import { getApiUrl } from "./apiConfig";
import VisorPdf from "./VisorPdf";

const COLS = "grid-cols-[minmax(210px,1fr)_54px_minmax(124px,0.9fr)_minmax(104px,0.8fr)_124px_minmax(150px,auto)]";

function Foto({ src, alt }) {
  const [err, setErr] = useState(false);
  if (!src || err) return (
    <div className="w-full h-full grid place-items-center bg-white/[0.04] text-zinc-600"><ImageOff size={18} /></div>
  );
  return <img src={getApiUrl(src)} alt={alt} onError={() => setErr(true)} className="w-full h-full object-contain bg-white" />;
}

export default function DespachoMLExpedicion({ usuarioActual }) {
  const [items, setItems] = useState(null);
  const [filtro, setFiltro] = useState("pendientes"); // pendientes | todos
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState({});
  const [pdfVer, setPdfVer] = useState(null);

  const cargar = async () => {
    try { setItems(await api("/api/despacho-ml")); } catch { setItems([]); }
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- setState ocurre tras el await
  useEffect(() => { cargar(); }, []);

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

  const term = q.trim().toLowerCase();
  const lista = useMemo(() => (items || [])
    .filter((it) => filtro === "todos" || !it.despachado)
    .filter((it) => !term
      || (it.sku || "").toLowerCase().includes(term)
      || (it.envio_id || "").toLowerCase().includes(term)
      || (it.producto || "").toLowerCase().includes(term)),
    [items, filtro, term]);
  const pend = (items || []).filter((it) => !it.despachado).length;

  if (items === null) return <div className="grid place-items-center py-24 text-zinc-500"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="max-w-[1400px] mx-auto px-4 py-6">
      {/* Encabezado */}
      <div className="flex items-end justify-between flex-wrap gap-3 mb-5">
        <div>
          <h1 className="text-[32px] sm:text-5xl font-extrabold tracking-tight text-white">Despacho <span className="text-[#FF5A00]">ML</span></h1>
          <p className="text-zinc-400 mt-1">{pend} pedido{pend === 1 ? "" : "s"} para armar y despachar.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por SKU o N° de envío…"
              className="w-full sm:w-72 pl-9 pr-3 py-2.5 rounded-xl bg-white/[0.05] border border-white/[0.08] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A00]/50" />
          </div>
          <div className="flex p-1 rounded-xl bg-white/[0.05] border border-white/[0.08]">
            {[["pendientes", "Por despachar"], ["todos", "Todos"]].map(([k, t]) => (
              <button key={k} onClick={() => setFiltro(k)} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors cursor-pointer ${filtro === k ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>{t}</button>
            ))}
          </div>
        </div>
      </div>

      {lista.length === 0 ? (
        <div className="py-20 text-center text-zinc-500">
          <Package size={34} className="mx-auto mb-3 opacity-40" />
          {term ? "Ningún pedido coincide con la búsqueda." : filtro === "pendientes" ? "No hay pedidos pendientes. Todo despachado 🎉" : "Todavía no hay pedidos cargados."}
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
                <div>Destino</div>
                <div>N° Envío</div>
                <div className="text-right pr-1">Acciones</div>
              </div>

              {/* Filas */}
              <div className="max-h-[calc(100vh-250px)] min-h-[260px] overflow-y-auto">
                {lista.map((it) => {
                  const acc = it.despachado ? "#6366f1" : it.preparado ? "#10b981" : "transparent";
                  return (
                    <div key={it.id} style={{ borderLeft: `3px solid ${acc}` }}
                      className={`grid ${COLS} items-center gap-3 px-4 py-2.5 border-b border-white/[0.05] transition-colors hover:bg-white/[0.02] ${it.despachado ? "opacity-[0.55]" : ""}`}>
                      {/* Producto */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-lg overflow-hidden border border-white/[0.08] shrink-0"><Foto src={it.foto} alt={it.producto} /></div>
                        <div className="min-w-0">
                          <div className="font-semibold text-white text-[13px] leading-tight line-clamp-2">{it.producto || "Producto sin nombre"}</div>
                          <div className="flex items-center gap-2 mt-1">
                            {it.sku && <span className="font-mono text-[11px] font-bold text-zinc-300 bg-white/[0.06] border border-white/[0.06] px-1.5 py-0.5 rounded">{it.sku}</span>}
                            {it.color && <span className="text-[11px] text-zinc-500 truncate">{it.color}</span>}
                          </div>
                        </div>
                      </div>

                      {/* Cantidad — grande y clara */}
                      <div className="text-center leading-none">
                        <span className="text-[24px] font-extrabold text-white tabular-nums">{it.cantidad}</span>
                        <span className="block text-[10px] uppercase tracking-wide text-zinc-500 mt-0.5">u.</span>
                      </div>

                      {/* Cliente + CUIT */}
                      <div className="min-w-0">
                        <div className="text-[12.5px] text-zinc-200 truncate">{it.razon_social || it.comprador || "—"}</div>
                        {it.cuit && <div className="text-[11px] text-zinc-500 font-mono mt-0.5 truncate">CUIT {it.cuit}</div>}
                      </div>

                      {/* Destino — pueblo, provincia */}
                      <div className="flex items-center gap-1.5 text-[12.5px] text-zinc-300 min-w-0">
                        <MapPin size={13} className="text-zinc-500 shrink-0" />
                        <span className="truncate">{it.destino || "—"}</span>
                      </div>

                      {/* N° de envío — bien visible */}
                      <div className="min-w-0">
                        {it.envio_id ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[13px] font-extrabold text-[#ff8a4d] bg-[#FF5A00]/[0.12] border border-[#FF5A00]/40 px-2 py-1.5 rounded-lg max-w-full" title="N° de envío">
                            <Tag size={12} className="shrink-0" /><span className="truncate">{it.envio_id}</span>
                          </span>
                        ) : <span className="text-zinc-600 text-xs">—</span>}
                      </div>

                      {/* Acciones */}
                      <div className="flex items-center justify-end gap-2">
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
