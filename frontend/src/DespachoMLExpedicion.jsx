// Despacho ML · Expedición — la usan los de expedición: ven los pedidos cargados (producto, SKU,
// foto, cantidad, envío, cliente, razón social, fecha), abren el PDF, y marcan Preparado / Despachado
// con un estado visual delicado. Objetivo: armar pedidos sin papel.
import { useEffect, useState } from "react";
import { Loader2, Package, Truck, FileText, MapPin, User, Building2, Hash, Check, Trash2, ImageOff } from "lucide-react";
import { api } from "./produccion/util";
import { getApiUrl } from "./apiConfig";
import VisorPdf from "./VisorPdf";

function Foto({ src, alt }) {
  const [err, setErr] = useState(false);
  if (!src || err) return (
    <div className="w-full h-full grid place-items-center bg-white/[0.04] text-zinc-600"><ImageOff size={22} /></div>
  );
  return <img src={getApiUrl(src)} alt={alt} onError={() => setErr(true)} className="w-full h-full object-contain bg-white" />;
}

export default function DespachoMLExpedicion({ usuarioActual }) {
  const [items, setItems] = useState(null);
  const [filtro, setFiltro] = useState("pendientes"); // pendientes | todos
  const [busy, setBusy] = useState({});
  const [pdfVer, setPdfVer] = useState(null); // {id, titulo} del PDF abierto en el visor interno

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

  const lista = (items || []).filter((it) => filtro === "todos" || !it.despachado);
  const pend = (items || []).filter((it) => !it.despachado).length;

  if (items === null) return <div className="grid place-items-center py-24 text-zinc-500"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="max-w-[1100px] mx-auto px-4 py-6">
      <div className="flex items-end justify-between flex-wrap gap-3 mb-5">
        <div>
          <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-white">Despacho <span className="text-[#FF5A00]">ML</span></h1>
          <p className="text-zinc-400 mt-1">{pend} pedido{pend === 1 ? "" : "s"} para armar y despachar.</p>
        </div>
        <div className="flex p-1 rounded-xl bg-white/[0.05] border border-white/[0.08]">
          {[["pendientes", "Por despachar"], ["todos", "Todos"]].map(([k, t]) => (
            <button key={k} onClick={() => setFiltro(k)} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors cursor-pointer ${filtro === k ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>{t}</button>
          ))}
        </div>
      </div>

      {lista.length === 0 ? (
        <div className="py-20 text-center text-zinc-500">
          <Package size={34} className="mx-auto mb-3 opacity-40" />
          {filtro === "pendientes" ? "No hay pedidos pendientes. Todo despachado 🎉" : "Todavía no hay pedidos cargados."}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {lista.map((it) => {
            const estado = it.despachado ? "despachado" : it.preparado ? "preparado" : "pendiente";
            const acc = it.despachado ? "#6366f1" : it.preparado ? "#10b981" : "transparent";
            return (
              <div key={it.id} className={`relative rounded-2xl border bg-[#111114] border-white/[0.08] overflow-hidden transition-all ${it.despachado ? "opacity-[0.72]" : ""}`}
                style={{ borderLeft: `4px solid ${acc}` }}>
                <div className="flex gap-4 p-4">
                  {/* Foto */}
                  <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-white/[0.08] shrink-0"><Foto src={it.foto} alt={it.producto} /></div>

                  {/* Datos */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-[15px] font-bold text-white leading-snug">{it.producto || "Producto sin nombre"}</h3>
                      {estado !== "pendiente" && (
                        <span className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full ${it.despachado ? "bg-indigo-500/15 text-indigo-300" : "bg-emerald-500/15 text-emerald-300"}`}>
                          <Check size={12} /> {it.despachado ? "Despachado" : "Preparado"}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[12px]">
                      {it.sku && <span className="font-mono font-bold text-[#ff8a4d] bg-[#FF5A00]/10 border border-[#FF5A00]/20 px-2 py-0.5 rounded-md">{it.sku}</span>}
                      {it.color && <span className="text-zinc-400">{it.color}</span>}
                      <span className="inline-flex items-center gap-1 font-bold text-white"><Hash size={12} className="text-zinc-500" />{it.cantidad} u.</span>
                      {it.fecha_venta && <span className="text-zinc-500">{it.fecha_venta}</span>}
                    </div>
                    <div className="mt-2 flex flex-col gap-1 text-[13px] text-zinc-300">
                      {it.envio && <div className="flex gap-1.5"><MapPin size={14} className="text-zinc-500 shrink-0 mt-0.5" /><span>{it.envio}</span></div>}
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-400">
                        {(it.recibe || it.comprador) && <span className="inline-flex items-center gap-1"><User size={13} className="text-zinc-500" />{it.recibe || it.comprador}</span>}
                        {it.razon_social && <span className="inline-flex items-center gap-1"><Building2 size={13} className="text-zinc-500" />{it.razon_social}{it.cuit ? ` · ${it.cuit}` : ""}</span>}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Acciones */}
                <div className="flex items-center gap-2 px-4 py-3 border-t border-white/[0.06] bg-white/[0.02] flex-wrap">
                  <button onClick={() => abrirPdf(it)} disabled={!it.tienePdf} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg hover:bg-white/[0.06] cursor-pointer disabled:opacity-40 disabled:cursor-default"><FileText size={15} /> Ver PDF</button>
                  <div className="flex-1" />
                  <button onClick={() => marcar(it.id, "preparado", !it.preparado)}
                    className={`inline-flex items-center gap-1.5 text-[13px] font-bold px-3.5 py-2 rounded-xl transition-colors cursor-pointer ${it.preparado ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30" : "bg-white/[0.06] text-zinc-200 hover:bg-white/[0.11] border border-white/[0.08]"}`}>
                    {busy[`${it.id}-preparado`] ? <Loader2 size={15} className="animate-spin" /> : <Package size={15} />} {it.preparado ? "Preparado" : "Marcar preparado"}
                  </button>
                  <button onClick={() => marcar(it.id, "despachado", !it.despachado)}
                    className={`inline-flex items-center gap-1.5 text-[13px] font-bold px-3.5 py-2 rounded-xl transition-colors cursor-pointer ${it.despachado ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30" : "bg-white/[0.06] text-zinc-200 hover:bg-white/[0.11] border border-white/[0.08]"}`}>
                    {busy[`${it.id}-despachado`] ? <Loader2 size={15} className="animate-spin" /> : <Truck size={15} />} {it.despachado ? "Despachado" : "Marcar despachado"}
                  </button>
                  <button onClick={() => borrar(it.id)} aria-label="Borrar" className="w-9 h-9 grid place-items-center rounded-lg text-zinc-600 hover:text-rose-400 hover:bg-white/[0.06] cursor-pointer"><Trash2 size={15} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pdfVer && (
        <VisorPdf
          src={`/api/despacho-ml/${pdfVer.id}/pdf`}
          titulo={pdfVer.titulo}
          onClose={() => setPdfVer(null)}
        />
      )}
    </div>
  );
}
