// Módulo "Fuera de línea" para VENTAS: tabla de productos (del catálogo) discontinuos que buscan un canal de
// salida hasta agotar stock. Cada fila se abre para ver el detalle: foto, en reemplazo de qué productos (con
// foto), desde cuándo y la nota. Habla de productos terminados, no de semielaborados (eso es de producción).
// El stock disponible llega ya calculado del backend.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, FileDown, Image as ImageIcon, Info, Loader2, MessageCircle, PackageX, Pencil, Plus, Search, Send, Trash2, X } from "lucide-react";
import { api, num } from "./produccion/util";
import { getApiUrl } from "./apiConfig";

// Resuelve la URL de una imagen para que pase por la base del API (Vercel proxya /imagenes al backend).
// Normaliza también URLs absolutas mal armadas (ej. con localhost) tomando desde "/imagenes/".
function imgUrl(u) {
  if (!u) return null;
  const i = u.indexOf("/imagenes/");
  if (i >= 0) return getApiUrl(u.slice(i));
  if (u.startsWith("/")) return getApiUrl(u);
  return u;
}

async function subirImagen(id, tipo, file) {
  const fd = new FormData();
  fd.append("tipo", tipo); // antes del archivo: multer usa req.body.tipo para el nombre
  fd.append("imagen", file);
  const res = await fetch(getApiUrl(`/api/fuera-de-linea/${id}/imagen`), { method: "POST", body: fd });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || "No se pudo subir la imagen.");
  return j;
}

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
const POR_PAGINA = 10;

const COLOR_REC = {
  ok: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
  aviso: "text-amber-300 bg-amber-500/10 border-amber-500/30",
  accion: "text-sky-300 bg-sky-500/10 border-sky-500/30",
  baja: "text-rose-300 bg-rose-500/10 border-rose-500/30",
  pausado: "text-zinc-400 bg-white/[0.04] border-white/[0.1]",
};
const DOT_REC = { ok: "bg-emerald-400", aviso: "bg-amber-400", accion: "bg-sky-400", baja: "bg-rose-400", pausado: "bg-zinc-500" };

// Muestra la foto si existe; si no hay o falla, no renderiza nada (sin placeholder gris).
function Foto({ url, nombre, size = "h-12 w-12", rounded = "rounded-lg", onZoom }) {
  const [err, setErr] = useState(false);
  const src = imgUrl(url);
  if (!src || err) return null;
  return <img src={src} alt={nombre || ""} onError={() => setErr(true)} onClick={onZoom ? () => onZoom(src) : undefined} className={`${size} ${rounded} object-cover bg-white border border-white/[0.08] shrink-0 ${onZoom ? "cursor-zoom-in" : ""}`} />;
}

// Imagen ampliada a pantalla completa.
function Lightbox({ url, onClose }) {
  if (!url) return null;
  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-black/85 grid place-items-center p-6 cursor-zoom-out">
      <img src={url} alt="" className="max-h-[90vh] max-w-[90vw] rounded-xl object-contain shadow-2xl" />
      <button onClick={onClose} aria-label="Cerrar" className="absolute top-4 right-4 w-10 h-10 grid place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer"><X size={20} /></button>
    </div>
  );
}

function StockPill({ u }) {
  const cls = u == null ? "bg-white/[0.05] text-zinc-400" : u <= 0 ? "bg-rose-500/15 text-rose-300" : "bg-emerald-500/15 text-emerald-300";
  return <span className={`inline-flex items-center justify-center min-w-[46px] px-2 py-1 rounded-md text-xs font-bold tabular-nums ${cls}`}>{u == null ? "s/d" : num(u)}</span>;
}

function StockTxt({ u }) {
  if (u == null) return <span className="text-zinc-500">s/d</span>;
  return <span className={u <= 0 ? "text-rose-300" : "text-emerald-300"}>{num(u)}</span>;
}

// Buscador de un producto del catálogo (con foto). Sirve para el producto y para los reemplazos.
function BuscadorProductos({ productos, onElegir, placeholder, bloquearIds = [], marcarEnLista }) {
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
  const lista = (filtro ? productos.filter((p) => (p.nombre || "").toLowerCase().includes(filtro) || String(p.codigo || "").toLowerCase().includes(filtro)) : productos).slice(0, 60);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setAbierto((v) => !v)} className="w-full inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-white/[0.1] bg-[#111114] text-left text-sm text-zinc-400 hover:border-[#FF5A00]/50 cursor-pointer">
        <Search size={15} className="text-zinc-500 shrink-0" />
        <span className="truncate flex-1">{placeholder}</span>
        <ChevronDown size={15} className="text-zinc-500 shrink-0" />
      </button>
      {abierto && (
        <div className="absolute z-30 mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#15151a] shadow-xl shadow-black/50 p-1.5">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o código…" className="w-full h-9 px-3 mb-1.5 rounded-lg bg-black/40 border border-white/[0.08] text-sm text-white placeholder-zinc-600 outline-none focus:border-[#FF5A00]/50" />
          <div className="max-h-[300px] overflow-y-auto custom-scrollbar flex flex-col gap-0.5">
            {lista.map((p) => {
              const bloqueado = bloquearIds.includes(p.id) || (marcarEnLista && p.en_lista);
              return (
                <button key={p.id} type="button" disabled={bloqueado} onClick={() => { onElegir(p); setAbierto(false); setQ(""); }} className={`flex items-center gap-2.5 w-full text-left px-2 py-1.5 rounded-lg ${bloqueado ? "opacity-40 cursor-not-allowed" : "hover:bg-white/[0.06] cursor-pointer"}`}>
                  <Foto url={p.foto} nombre={p.nombre} size="h-9 w-9" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white">{p.nombre}</span>
                    <span className="block text-[11px] text-zinc-500">{p.codigo}{p.variantes > 1 ? ` · ${p.variantes} variantes` : ""}{bloqueado && marcarEnLista && p.en_lista ? " · ya en la lista" : ""}</span>
                  </span>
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

const vacio = { id: null, producto: null, reemplaza: [], canales: [], fecha_inicio: hoyISO(), estado: "ACTIVO", nota: "", semielaborado: null, descuento: "", imagenes: { actual: null, reemplazo: null }, fileActual: null, fileReemplazo: null, quitarActual: false, quitarReemplazo: false };

// Selector de un semielaborado para enlazar el stock de referencia (ej. la base).
function SelectorSemi({ semis, valor, onElegir }) {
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
  const lista = (filtro ? semis.filter((s) => (s.nombre || "").toLowerCase().includes(filtro) || String(s.codigo || "").toLowerCase().includes(filtro)) : semis).slice(0, 60);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setAbierto((v) => !v)} className="w-full inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-white/[0.1] bg-[#111114] text-left text-sm hover:border-[#FF5A00]/50 cursor-pointer">
        <Search size={15} className="text-zinc-500 shrink-0" />
        <span className="flex-1 min-w-0">{valor ? <span className="text-white">{valor.nombre} <span className="text-zinc-500">· stock {num(valor.stock ?? 0)}</span></span> : <span className="text-zinc-400">Calcular desde la ingeniería (variantes)</span>}</span>
        {valor && <X size={15} className="text-zinc-500 hover:text-white shrink-0" onClick={(e) => { e.stopPropagation(); onElegir(null); }} />}
        <ChevronDown size={15} className="text-zinc-500 shrink-0" />
      </button>
      {abierto && (
        <div className="absolute z-30 mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#15151a] shadow-xl shadow-black/50 p-1.5">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar semielaborado…" className="w-full h-9 px-3 mb-1.5 rounded-lg bg-black/40 border border-white/[0.08] text-sm text-white placeholder-zinc-600 outline-none focus:border-[#FF5A00]/50" />
          <div className="max-h-[260px] overflow-y-auto custom-scrollbar flex flex-col gap-0.5">
            <button type="button" onClick={() => { onElegir(null); setAbierto(false); setQ(""); }} className={`w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-white/[0.06] cursor-pointer ${!valor ? "text-[#FF5A00] font-semibold" : "text-zinc-300"}`}>Calcular desde la ingeniería (variantes)</button>
            {lista.map((s) => (
              <button key={s.id} type="button" onClick={() => { onElegir(s); setAbierto(false); setQ(""); }} className={`w-full text-left px-3 py-2 rounded-lg hover:bg-white/[0.06] cursor-pointer ${s.id === valor?.id ? "bg-[#FF5A00]/[0.12]" : ""}`}>
                <span className="block text-sm font-semibold text-white">{s.nombre}</span>
                <span className="block text-[11px] text-zinc-500">{s.codigo} · stock {num(s.stock ?? 0)}</span>
              </button>
            ))}
            {lista.length === 0 && <p className="px-3 py-3 text-xs text-zinc-600">Sin resultados.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

// Carga/preview de una imagen del cambio.
function Uploader({ titulo, url, file, onFile, onQuitar }) {
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : imgUrl(url)), [file, url]);
  return (
    <div className="rounded-xl border border-white/[0.1] bg-[#111114] p-2.5 flex items-center gap-3">
      {preview ? <img src={preview} alt={titulo} className="h-16 w-16 rounded-lg object-cover bg-white border border-white/[0.08]" /> : <div className="h-16 w-16 rounded-lg bg-white/[0.04] border border-white/[0.08] grid place-items-center text-zinc-600"><ImageIcon size={18} /></div>}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-zinc-300">{titulo}</p>
        <div className="flex items-center gap-3 mt-1.5">
          <label className="text-[11px] font-bold text-[#FF5A00] cursor-pointer hover:underline">
            {preview ? "Cambiar" : "Subir imagen"}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) onFile(fl); e.target.value = ""; }} />
          </label>
          {preview && <button type="button" onClick={onQuitar} className="text-[11px] text-zinc-500 hover:text-rose-300 cursor-pointer">Quitar</button>}
        </div>
      </div>
    </div>
  );
}

function Formulario({ productos, semis, canales, inicial, onGuardar, onCerrar, guardando, error }) {
  const [f, setF] = useState(inicial);
  const toggleCanal = (id) => setF((x) => ({ ...x, canales: x.canales.includes(id) ? x.canales.filter((c) => c !== id) : [...x.canales, id] }));
  const agregarReemplazo = (p) => setF((x) => (x.reemplaza.some((r) => r.id === p.id) ? x : { ...x, reemplaza: [...x.reemplaza, p] }));
  const sacarReemplazo = (id) => setF((x) => ({ ...x, reemplaza: x.reemplaza.filter((r) => r.id !== id) }));

  return (
    <div className="rounded-2xl border border-white/[0.1] bg-[#0f0f12] p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-white">{inicial.id ? "Editar producto fuera de línea" : "Agregar producto fuera de línea"}</h3>
        <button onClick={onCerrar} aria-label="Cerrar" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={16} /></button>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Producto fuera de línea</label>
        {f.producto ? (
          <div className="flex items-center gap-3 rounded-xl border border-[#FF5A00]/40 bg-[#FF5A00]/[0.06] p-2.5">
            <Foto url={f.producto.foto} nombre={f.producto.nombre} />
            <div className="min-w-0 flex-1"><p className="text-sm font-bold text-white">{f.producto.nombre}</p><p className="text-[11px] text-zinc-500">{f.producto.codigo}</p></div>
            {!inicial.id && <button onClick={() => setF((x) => ({ ...x, producto: null }))} className="text-xs text-zinc-400 hover:text-white cursor-pointer px-2">Cambiar</button>}
          </div>
        ) : (
          <BuscadorProductos productos={productos} onElegir={(p) => setF((x) => ({ ...x, producto: p }))} placeholder="Elegí el producto…" marcarEnLista />
        )}
      </div>

      <div>
        <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Se ofrece como alternativa a <span className="text-zinc-600">(opcional — dejalo vacío si se ofrece solo, sin reemplazar nada)</span></label>
        <BuscadorProductos productos={productos} onElegir={agregarReemplazo} placeholder="Agregá los productos a los que se ofrece como alternativa…" bloquearIds={[f.producto?.id, ...f.reemplaza.map((r) => r.id)].filter(Boolean)} />
        {f.reemplaza.length > 0 && (
          <div className="flex flex-col gap-1.5 mt-2">
            {f.reemplaza.map((r) => (
              <div key={r.id} className="flex items-center gap-2.5 rounded-lg border border-white/[0.08] bg-[#121214] p-2">
                <Foto url={r.foto} nombre={r.nombre} size="h-8 w-8" />
                <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-white">{r.nombre}</p><p className="text-[10px] text-zinc-500">{r.codigo}</p></div>
                <button onClick={() => sacarReemplazo(r.id)} aria-label="Quitar" className="w-7 h-7 grid place-items-center rounded text-zinc-500 hover:text-rose-300 cursor-pointer"><X size={14} /></button>
              </div>
            ))}
          </div>
        )}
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

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Stock de referencia <span className="text-zinc-600">(semielaborado, ej. la base; si no, se calcula de la ingeniería)</span></label>
          <SelectorSemi semis={semis} valor={f.semielaborado} onElegir={(s) => setF((x) => ({ ...x, semielaborado: s }))} />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Descuento adicional <span className="text-zinc-600">(%, opcional — se suma al del presupuesto)</span></label>
          <div className="relative">
            <input type="number" min="0" max="100" step="0.5" value={f.descuento} onChange={(e) => setF((x) => ({ ...x, descuento: e.target.value }))} placeholder="Sin descuento" className="w-full h-11 px-3 pr-8 rounded-xl bg-[#111114] border border-white/[0.1] text-sm text-white outline-none focus:border-[#FF5A00] placeholder:text-zinc-600" />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 text-sm">%</span>
          </div>
        </div>
      </div>

      {f.canales.includes("MAYORISTA") && (
        <div className="flex items-start gap-2 rounded-xl border border-[#FFD60A]/30 bg-[#FFD60A]/[0.06] px-3.5 py-2.5 text-[#FFE27A] text-xs">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <span>En <b>Lista Mayorista</b> este producto <b>se ofrece</b> al cliente (no es un cambio por regla){f.descuento ? <> con <b>{f.descuento}% de descuento adicional</b></> : ""}, hasta agotar stock.</span>
        </div>
      )}

      <div>
        <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Nota <span className="text-zinc-600">(ej: avisar al cliente que es un modelo compatible, hasta agotar stock)</span></label>
        <textarea value={f.nota} onChange={(e) => setF((x) => ({ ...x, nota: e.target.value }))} rows={2} className="w-full rounded-xl bg-[#111114] border border-white/[0.1] focus:border-[#FF5A00] p-3 text-sm text-white outline-none resize-y placeholder:text-zinc-600" placeholder="Opcional" />
      </div>

      <div>
        <label className="block text-[11px] font-bold text-zinc-400 mb-1.5">Imágenes del cambio <span className="text-zinc-600">(opcional)</span></label>
        <div className="grid sm:grid-cols-2 gap-3">
          <Uploader titulo="Actual (lo que es hoy)" url={f.imagenes.actual} file={f.fileActual} onFile={(file) => setF((x) => ({ ...x, fileActual: file, quitarActual: false }))} onQuitar={() => setF((x) => ({ ...x, fileActual: null, imagenes: { ...x.imagenes, actual: null }, quitarActual: true }))} />
          <Uploader titulo="Reemplazo (lo que lo reemplaza)" url={f.imagenes.reemplazo} file={f.fileReemplazo} onFile={(file) => setF((x) => ({ ...x, fileReemplazo: file, quitarReemplazo: false }))} onQuitar={() => setF((x) => ({ ...x, fileReemplazo: null, imagenes: { ...x.imagenes, reemplazo: null }, quitarReemplazo: true }))} />
        </div>
      </div>

      {error && <p className="text-sm text-rose-300 flex items-center gap-1.5"><AlertTriangle size={14} /> {error}</p>}
      <div className="flex items-center gap-2">
        <button onClick={() => onGuardar(f)} disabled={guardando || !f.producto} className="inline-flex items-center gap-1.5 px-4 h-11 rounded-xl bg-[#FF5A00] hover:bg-[#ff7a2e] text-black text-sm font-bold cursor-pointer disabled:opacity-50">{guardando && <Loader2 size={15} className="animate-spin" />} Guardar</button>
        <button onClick={onCerrar} className="px-4 h-11 rounded-xl text-sm text-zinc-400 hover:text-white cursor-pointer">Cancelar</button>
      </div>
    </div>
  );
}

// Detalle que se abre al clickear la fila.
function Detalle({ it, onEditar, onBaja, onZoom }) {
  const rec = it.recomendacion || {};
  const stockLabel = it.semielaborado ? `Stock de ${it.semielaborado.codigo}` : it.producto.variantes > 1 ? "Stock disponible (variantes)" : "Stock disponible";
  return (
    <div className="bg-[#0d0d10] border-t border-white/[0.06] px-4 py-4">
      <div className="grid md:grid-cols-[auto_1fr] gap-4">
        <Foto url={it.imagenes?.actual || it.producto.foto} nombre={it.producto.nombre} size="h-32 w-32" rounded="rounded-xl" onZoom={onZoom} />
        <div className="flex flex-col gap-3 min-w-0">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-zinc-400">
            {it.producto.variantes > 1 && <span>Agrupa: <span className="text-zinc-200">{it.producto.variantes} variantes (colores/packs)</span></span>}
            {it.producto.medidas && <span>Medidas: <span className="text-zinc-200">{it.producto.medidas}</span></span>}
            {it.producto.precio_lista && <span>Precio lista: <span className="text-zinc-200">{it.producto.precio_lista}</span></span>}
            <span>{stockLabel}: <span className="font-bold"><StockTxt u={it.stock} /></span></span>
            {it.descuento != null && <span>Descuento adicional: <span className="font-bold text-amber-300">{num(it.descuento, 2)}%</span></span>}
            {it.fecha_inicio && <span>Desde: <span className="text-zinc-200">{fmtFecha(it.fecha_inicio)}</span></span>}
          </div>
          {it.semielaborado && <p className="text-[11px] text-zinc-500 -mt-1.5">Stock enlazado al semielaborado <span className="text-zinc-400">{it.semielaborado.nombre}</span>.</p>}

          {it.canales.includes("MAYORISTA") && (
            <div className="self-start flex items-start gap-2 rounded-lg border border-[#FFD60A]/30 bg-[#FFD60A]/[0.06] px-3 py-2 text-[#FFE27A] text-xs">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>En <b>Lista Mayorista</b> se <b>ofrece</b> al cliente (no es un cambio por regla){it.descuento != null ? <>, con <b>{num(it.descuento, 2)}% de descuento adicional</b> sobre el del presupuesto</> : ""}, hasta agotar stock.</span>
            </div>
          )}

          {rec.texto && <div className={`self-start text-xs font-semibold rounded-lg border px-3 py-1.5 ${COLOR_REC[rec.nivel] || COLOR_REC.pausado}`}>{rec.texto}</div>}

          <div>
            <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mb-1.5">Se ofrece como alternativa a</p>
            {it.reemplaza.length === 0 ? (
              <p className="text-xs text-zinc-500">Se ofrece solo, sin reemplazar ningún producto.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {it.reemplaza.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#121214] p-1.5 pr-3">
                    <Foto url={r.foto} nombre={r.nombre} size="h-9 w-9" />
                    <div className="min-w-0"><p className="text-xs font-semibold text-white">{r.nombre}</p><p className="text-[10px] text-zinc-500">{r.codigo}</p></div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {it.nota && <div><p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mb-1">Nota</p><p className="text-sm text-zinc-300 bg-black/30 rounded-lg px-3 py-2 whitespace-pre-line">{it.nota}</p></div>}

          {(it.imagenes?.actual || it.imagenes?.reemplazo) && (
            <div>
              <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mb-1.5">El cambio en imágenes <span className="normal-case font-normal text-zinc-600">(tocá para ampliar)</span></p>
              <div className="flex items-center gap-3 flex-wrap">
                {it.imagenes.actual && (
                  <figure className="flex flex-col items-center gap-1">
                    <img src={imgUrl(it.imagenes.actual)} alt="Actual" onClick={() => onZoom(imgUrl(it.imagenes.actual))} className="h-28 w-28 rounded-xl object-cover bg-white border border-white/[0.08] cursor-zoom-in" />
                    <figcaption className="text-[11px] text-zinc-400">Actual</figcaption>
                  </figure>
                )}
                {it.imagenes.actual && it.imagenes.reemplazo && <ArrowRight size={18} className="text-zinc-500 shrink-0" />}
                {it.imagenes.reemplazo && (
                  <figure className="flex flex-col items-center gap-1">
                    <img src={imgUrl(it.imagenes.reemplazo)} alt="Reemplazo" onClick={() => onZoom(imgUrl(it.imagenes.reemplazo))} className="h-28 w-28 rounded-xl object-cover bg-white border border-[#FF5A00]/40 cursor-zoom-in" />
                    <figcaption className="text-[11px] text-[#FFB184]">Reemplazo</figcaption>
                  </figure>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button onClick={() => onEditar(it)} className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-white/[0.1] text-xs font-bold text-zinc-300 hover:text-white hover:border-white/25 cursor-pointer"><Pencil size={13} /> Editar</button>
            <button onClick={() => onBaja(it)} className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-rose-900/50 text-xs font-bold text-rose-300/80 hover:text-rose-200 hover:border-rose-800 cursor-pointer"><Trash2 size={13} /> Dar de baja</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Modal para elegir qué productos activos exportar al PDF.
function ExportModal({ activos, onCerrar }) {
  const [sel, setSel] = useState(() => new Set(activos.map((i) => i.id)));
  const [q, setQ] = useState("");
  const [bajando, setBajando] = useState(false);
  const [err, setErr] = useState("");
  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const filtro = q.trim().toLowerCase();
  const lista = filtro ? activos.filter((i) => (i.producto.nombre || "").toLowerCase().includes(filtro) || String(i.producto.codigo || "").toLowerCase().includes(filtro)) : activos;
  const exportar = async () => {
    if (!sel.size) return;
    setBajando(true); setErr("");
    try {
      const res = await fetch(getApiUrl(`/api/fuera-de-linea/export.pdf?ids=${[...sel].join(",")}`));
      if (!res.ok) throw new Error("No se pudo generar el PDF.");
      const url = URL.createObjectURL(await res.blob());
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      onCerrar();
    } catch (e) { setErr(e.message); setBajando(false); }
  };
  return (
    <div className="fixed inset-0 z-40 bg-black/60 grid place-items-center p-4" onClick={onCerrar}>
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#15151a] flex flex-col max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-white/[0.06]">
          <div>
            <h3 className="text-sm font-bold text-white">Exportar PDF</h3>
            <p className="text-[11px] text-zinc-500">Elegí los productos activos a incluir.</p>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={16} /></button>
        </div>
        <div className="flex items-center gap-2 px-4 pt-3">
          <button onClick={() => setSel(new Set(activos.map((i) => i.id)))} className="text-[11px] font-bold text-[#FF5A00] hover:underline cursor-pointer">Todos</button>
          <span className="text-zinc-600">·</span>
          <button onClick={() => setSel(new Set())} className="text-[11px] font-bold text-zinc-400 hover:text-white cursor-pointer">Ninguno</button>
          <div className="relative ml-auto">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" className="h-8 w-40 pl-7 pr-2 rounded-lg bg-black/40 border border-white/[0.08] text-xs text-white placeholder-zinc-600 outline-none focus:border-[#FF5A00]/50" />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar p-2 flex flex-col gap-0.5">
          {lista.map((i) => {
            const marcado = sel.has(i.id);
            return (
              <button key={i.id} onClick={() => toggle(i.id)} className="flex items-center gap-3 w-full text-left px-2 py-2 rounded-lg hover:bg-white/[0.05] cursor-pointer">
                <span className={`w-4 h-4 rounded grid place-items-center shrink-0 border ${marcado ? "bg-[#FF5A00] border-[#FF5A00]" : "border-white/20"}`}>{marcado && <Check size={12} className="text-black" />}</span>
                <span className="min-w-0 flex-1"><span className="block text-sm text-white">{i.producto.nombre}</span><span className="block text-[11px] text-zinc-500">{i.producto.codigo}</span></span>
                <StockPill u={i.stock} />
              </button>
            );
          })}
          {lista.length === 0 && <p className="px-3 py-6 text-center text-xs text-zinc-600">No hay productos activos.</p>}
        </div>
        {err && <p className="px-4 text-xs text-rose-300">{err}</p>}
        <div className="flex items-center justify-between gap-2 p-4 border-t border-white/[0.06]">
          <span className="text-xs text-zinc-500">{sel.size} seleccionado{sel.size === 1 ? "" : "s"}</span>
          <button onClick={exportar} disabled={bajando || sel.size === 0} className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-[#FF5A00] hover:bg-[#ff7a2e] text-black text-sm font-bold cursor-pointer disabled:opacity-50">{bajando ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={16} />} Exportar PDF</button>
        </div>
      </div>
    </div>
  );
}

// Envía la lista de productos activos por WhatsApp a las vendedoras elegidas (plantilla de Meta con el PDF).
function EnviarWhatsappModal({ activosCount, onCerrar }) {
  const [vendedoras, setVendedoras] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [novedad, setNovedad] = useState("");
  const [nuevo, setNuevo] = useState({ nombre: "", telefono: "" });
  const [editId, setEditId] = useState(null);
  const [editVal, setEditVal] = useState({ nombre: "", telefono: "" });
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);
  const [diag, setDiag] = useState(null);
  const [diagCargando, setDiagCargando] = useState(false);

  const cargar = async () => {
    try {
      const d = await api("/api/fuera-de-linea/vendedoras");
      setVendedoras(d.vendedoras);
      setSel((prev) => (prev.size ? prev : new Set(d.vendedoras.filter((v) => v.activo).map((v) => v.id))));
    } catch (e) { setErr(e.message); setVendedoras([]); }
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- cargar hace setState recién tras el await
  useEffect(() => { cargar(); }, []);

  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const agregar = async () => {
    const nombre = nuevo.nombre.trim(), telefono = nuevo.telefono.trim();
    if (!nombre || !telefono) return;
    try { await api("/api/fuera-de-linea/vendedoras", { method: "POST", body: { nombre, telefono } }); setNuevo({ nombre: "", telefono: "" }); await cargar(); }
    catch (e) { setErr(e.message); }
  };
  const guardarEdit = async (id) => {
    try { await api(`/api/fuera-de-linea/vendedoras/${id}`, { method: "PUT", body: { nombre: editVal.nombre.trim(), telefono: editVal.telefono.trim() } }); setEditId(null); await cargar(); }
    catch (e) { setErr(e.message); }
  };
  const borrar = async (id) => {
    if (!window.confirm("¿Borrar esta vendedora de la lista?")) return;
    try { await api(`/api/fuera-de-linea/vendedoras/${id}`, { method: "DELETE" }); await cargar(); }
    catch (e) { setErr(e.message); }
  };
  const enviar = async () => {
    if (!novedad.trim() || !sel.size) return;
    setEnviando(true); setErr(""); setResult(null);
    try { setResult(await api("/api/fuera-de-linea/enviar-whatsapp", { method: "POST", body: { novedad: novedad.trim(), vendedoras: [...sel] } })); }
    catch (e) { setErr(e.message); }
    finally { setEnviando(false); }
  };
  const verDiag = async () => {
    setDiagCargando(true);
    try { setDiag(await api("/api/fuera-de-linea/whatsapp-diagnostico")); }
    catch (e) { setDiag({ error: e.message }); }
    finally { setDiagCargando(false); }
  };

  const inputCls = "h-9 px-3 rounded-lg bg-black/40 border border-white/[0.1] text-sm text-white placeholder-zinc-600 outline-none focus:border-[#25D366]/60";

  return (
    <div className="fixed inset-0 z-40 bg-black/60 grid place-items-center p-4" onClick={onCerrar}>
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#15151a] flex flex-col max-h-[88vh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 grid place-items-center rounded-lg bg-[#25D366]/15"><MessageCircle size={16} className="text-[#25D366]" /></span>
            <div>
              <h3 className="text-sm font-bold text-white">Enviar lista por WhatsApp</h3>
              <p className="text-[11px] text-zinc-500">Se manda la lista de {activosCount} producto{activosCount === 1 ? "" : "s"} activo{activosCount === 1 ? "" : "s"} con el PDF adjunto.</p>
            </div>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={16} /></button>
        </div>

        {result ? (
          <div className="p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar">
            <div className="text-center">
              <span className="w-12 h-12 mx-auto grid place-items-center rounded-full bg-[#25D366]/15 mb-2"><Check size={24} className="text-[#25D366]" /></span>
              <p className="text-sm font-bold text-white">Se enviaron {result.enviados} de {result.total}</p>
            </div>
            <div className="flex flex-col gap-1">
              {result.resultados.map((r) => (
                <div key={r.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/[0.03] text-sm">
                  {r.ok ? <Check size={15} className="text-[#25D366] shrink-0" /> : <X size={15} className="text-rose-400 shrink-0" />}
                  <span className="text-zinc-200 flex-1">{r.nombre}</span>
                  {!r.ok && <span className="text-[11px] text-rose-300 truncate max-w-[55%]" title={r.error}>{r.error}</span>}
                </div>
              ))}
            </div>
            <button onClick={onCerrar} className="h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-sm font-bold text-white cursor-pointer">Listo</button>
          </div>
        ) : (
          <div className="p-4 flex flex-col gap-4 overflow-y-auto custom-scrollbar">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-zinc-300">Novedad <span className="font-normal text-zinc-500">(qué cambió)</span></label>
              <input value={novedad} onChange={(e) => setNovedad(e.target.value)} placeholder="Ej: se agregó el cono 2071-2R" className={inputCls} />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-zinc-300">Vendedoras</label>
                <span className="text-[11px] text-zinc-500">{sel.size} elegida{sel.size === 1 ? "" : "s"}</span>
              </div>
              {vendedoras == null ? (
                <div className="py-6 grid place-items-center text-zinc-500"><Loader2 size={18} className="animate-spin" /></div>
              ) : (
                <div className="flex flex-col gap-1">
                  {vendedoras.map((v) => (
                    editId === v.id ? (
                      <div key={v.id} className="flex items-center gap-1.5 px-1 py-1">
                        <input value={editVal.nombre} onChange={(e) => setEditVal((x) => ({ ...x, nombre: e.target.value }))} className={`${inputCls} flex-1 min-w-0`} placeholder="Nombre" />
                        <input value={editVal.telefono} onChange={(e) => setEditVal((x) => ({ ...x, telefono: e.target.value }))} className={`${inputCls} w-36`} placeholder="Número" />
                        <button onClick={() => guardarEdit(v.id)} className="w-8 h-8 grid place-items-center rounded-lg bg-[#25D366]/20 text-[#25D366] cursor-pointer"><Check size={15} /></button>
                        <button onClick={() => setEditId(null)} className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"><X size={15} /></button>
                      </div>
                    ) : (
                      <div key={v.id} className="flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-white/[0.04] group">
                        <button onClick={() => toggle(v.id)} className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer">
                          <span className={`w-4 h-4 rounded grid place-items-center shrink-0 border ${sel.has(v.id) ? "bg-[#25D366] border-[#25D366]" : "border-white/20"}`}>{sel.has(v.id) && <Check size={12} className="text-black" />}</span>
                          <span className="min-w-0"><span className="block text-sm text-white truncate">{v.nombre}</span><span className="block text-[11px] text-zinc-500">{v.telefono}</span></span>
                        </button>
                        <button onClick={() => { setEditId(v.id); setEditVal({ nombre: v.nombre, telefono: v.telefono }); }} className="w-7 h-7 grid place-items-center rounded-lg text-zinc-500 hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"><Pencil size={13} /></button>
                        <button onClick={() => borrar(v.id)} className="w-7 h-7 grid place-items-center rounded-lg text-zinc-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 cursor-pointer"><Trash2 size={13} /></button>
                      </div>
                    )
                  ))}
                  {vendedoras.length === 0 && <p className="px-2 py-3 text-xs text-zinc-600">Todavía no cargaste vendedoras. Agregá la primera abajo.</p>}
                </div>
              )}
              <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.06] mt-1">
                <input value={nuevo.nombre} onChange={(e) => setNuevo((x) => ({ ...x, nombre: e.target.value }))} placeholder="Nombre" className={`${inputCls} flex-1 min-w-0`} />
                <input value={nuevo.telefono} onChange={(e) => setNuevo((x) => ({ ...x, telefono: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && agregar()} placeholder="11 2345 6789" className={`${inputCls} w-36`} />
                <button onClick={agregar} disabled={!nuevo.nombre.trim() || !nuevo.telefono.trim()} className="w-9 h-9 grid place-items-center rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white disabled:opacity-40 cursor-pointer disabled:cursor-default"><Plus size={16} /></button>
              </div>
              <p className="text-[11px] text-zinc-600">Número con código de área, sin 0 y sin 15 (ej: 11 2345 6789).</p>
            </div>

            {err && <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">{err}</p>}

            <button onClick={enviar} disabled={enviando || !novedad.trim() || !sel.size} className="h-11 rounded-xl bg-[#25D366] hover:bg-[#2ee077] text-black text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-default">
              {enviando ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Enviar a {sel.size || "…"} vendedora{sel.size === 1 ? "" : "s"}
            </button>

            <div className="pt-1 border-t border-white/[0.06]">
              <button onClick={verDiag} disabled={diagCargando} className="text-[11px] text-zinc-500 hover:text-zinc-300 underline underline-offset-2 cursor-pointer">
                {diagCargando ? "Consultando…" : "Ver diagnóstico de WhatsApp"}
              </button>
              {diag && (
                <div className="mt-2 rounded-lg bg-black/40 border border-white/[0.08] p-2.5 text-[11px] text-zinc-400 font-mono leading-relaxed break-all">
                  <div>Número del backend: <span className="text-zinc-200">{diag.numero || "—"}</span> (ID {diag.phoneId})</div>
                  {diag.errorDebug && <div className="text-rose-300 mt-1">No se pudieron listar las cuentas: {diag.errorDebug}</div>}
                  {Array.isArray(diag.wabas) && diag.wabas.length ? diag.wabas.map((w, i) => (
                    <div key={i} className="mt-2 pt-1.5 border-t border-white/[0.06]">
                      <div>Cuenta: <span className="text-zinc-200">{w.nombre || w.id}</span></div>
                      <div>{w.tieneNumero ? <span className="text-[#4fe28a]">✓ contiene el número del backend</span> : <span className="text-zinc-600">no contiene ese número</span>}</div>
                      <div>Plantilla conoflex_fuera_de_linea: {Array.isArray(w.plantilla) && w.plantilla.length
                        ? w.plantilla.map((t, j) => <span key={j} className="text-[#4fe28a]">[{t.language} · {t.status}]</span>)
                        : <span className="text-rose-300">no está acá ❌</span>}</div>
                    </div>
                  )) : !diag.errorDebug && <div className="text-rose-300 mt-1">No se encontraron cuentas de WhatsApp.</div>}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function FueraDeLinea() {
  const [data, setData] = useState(null);
  const [productos, setProductos] = useState([]);
  const [semis, setSemis] = useState([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [errForm, setErrForm] = useState("");
  const [abierta, setAbierta] = useState(null); // id de fila expandida
  const [pagina, setPagina] = useState(1);
  const [zoom, setZoom] = useState(null); // url de imagen ampliada
  const [exportando, setExportando] = useState(false); // modal de export abierto
  const [waOpen, setWaOpen] = useState(false); // modal de envío por WhatsApp

  const cargar = async () => {
    try {
      const [d, p, s] = await Promise.all([api("/api/fuera-de-linea"), api("/api/fuera-de-linea/productos"), api("/api/fuera-de-linea/semielaborados")]);
      setData(d); setProductos(p); setSemis(s); setError("");
    } catch (e) { setError(e.message); }
  };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- cargar hace setState recién tras el await
  useEffect(() => { cargar(); }, []);

  const guardar = async (f) => {
    setGuardando(true); setErrForm("");
    try {
      const body = { modelo: f.producto?.id, reemplaza: f.reemplaza.map((r) => r.id), canales: f.canales, fecha_inicio: f.fecha_inicio, estado: f.estado, nota: f.nota, semielaborado_id: f.semielaborado?.id || null, descuento: f.descuento };
      const d = f.id ? await api(`/api/fuera-de-linea/${f.id}`, { method: "PUT", body }) : await api("/api/fuera-de-linea", { method: "POST", body });
      let items = d.items;
      // La entrada guardada (para colgarle las imágenes): la editada, o la recién creada (por su modelo).
      const id = f.id || items.find((it) => it.producto?.id === f.producto?.id)?.id;
      if (id) {
        if (f.fileActual) items = (await subirImagen(id, "actual", f.fileActual)).items;
        else if (f.quitarActual) items = (await api(`/api/fuera-de-linea/${id}/imagen?tipo=actual`, { method: "DELETE" })).items;
        if (f.fileReemplazo) items = (await subirImagen(id, "reemplazo", f.fileReemplazo)).items;
        else if (f.quitarReemplazo) items = (await api(`/api/fuera-de-linea/${id}/imagen?tipo=reemplazo`, { method: "DELETE" })).items;
      }
      setData((prev) => ({ ...prev, items })); setForm(null);
      setProductos(await api("/api/fuera-de-linea/productos"));
    } catch (e) { setErrForm(e.message); } finally { setGuardando(false); }
  };

  const baja = async (it) => {
    if (!window.confirm(`¿Dar de baja "${it.producto.nombre}" de la lista de fuera de línea?`)) return;
    try {
      const d = await api(`/api/fuera-de-linea/${it.id}`, { method: "DELETE" });
      setData((prev) => ({ ...prev, items: d.items }));
      setProductos(await api("/api/fuera-de-linea/productos"));
    } catch (e) { setError(e.message); }
  };

  const items = data?.items || [];
  const canalesDef = data?.canales || [];
  const activos = useMemo(() => (data?.items || []).filter((i) => i.estado === "ACTIVO").length, [data]);
  const totalPaginas = Math.max(1, Math.ceil(items.length / POR_PAGINA));
  const pag = Math.min(pagina, totalPaginas);
  const visibles = items.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);
  const nombreCanal = (id) => (canalesDef.find((c) => c.id === id) || {}).nombre || id;

  const abrirForm = (inicial) => { setErrForm(""); setForm(inicial); setAbierta(null); };

  return (
    <div className="h-full overflow-y-auto custom-scrollbar bg-black text-zinc-200 relative selection:bg-[#FF5A00]/30">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[300px] bg-[radial-gradient(60%_100%_at_15%_0%,rgba(255,90,0,0.16),transparent_70%),radial-gradient(40%_80%_at_95%_0%,rgba(255,214,10,0.07),transparent_70%)]" />
      <div className="relative max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-9 pb-24 flex flex-col gap-5">
        <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="mr-auto min-w-0">
            <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-white leading-none">Fuera <span className="text-[#FF5A00]">de línea</span></h1>
            <p className="mt-2.5 text-[15px] text-zinc-500">{items.length > 0 ? (<><b className="text-zinc-200 font-bold">{items.length}</b> producto{items.length === 1 ? "" : "s"} · <b className="text-zinc-200 font-bold">{activos}</b> activo{activos === 1 ? "" : "s"}</>) : "Sin productos cargados todavía"}</p>
          </div>
          {!form && (
            <div className="flex items-center gap-2.5">
              {activos > 0 && <button onClick={() => setWaOpen(true)} className="min-h-[46px] px-4 rounded-xl bg-[#25D366]/[0.12] hover:bg-[#25D366]/[0.2] border border-[#25D366]/30 text-sm font-bold text-[#4fe28a] inline-flex items-center gap-2 cursor-pointer transition-colors"><MessageCircle size={16} /> Enviar por WhatsApp</button>}
              {activos > 0 && <button onClick={() => setExportando(true)} className="min-h-[46px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] text-sm font-bold text-zinc-100 inline-flex items-center gap-2 cursor-pointer transition-colors"><FileDown size={16} /> Exportar PDF</button>}
              <button onClick={() => abrirForm({ ...vacio })} className="min-h-[46px] px-4 rounded-xl bg-[#FF5A00] text-black text-sm font-extrabold inline-flex items-center gap-2 hover:bg-[#ff7a2e] active:scale-[0.98] transition-all cursor-pointer"><Plus size={18} /> Agregar</button>
            </div>
          )}
        </header>

        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-sm text-zinc-400 flex items-start gap-2.5">
          <Info size={16} className="text-[#FF5A00] mt-0.5 shrink-0" />
          <span>Estos productos se <b className="text-zinc-100 font-semibold">ofrecen</b> al cliente hasta agotar stock — no son cambios automáticos. El vendedor los ofrece como alternativa y, si corresponde, con un descuento adicional.</span>
        </div>

      {error && <p className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-3">{error}</p>}
      {form && <Formulario productos={productos} semis={semis} canales={canalesDef} inicial={form} onGuardar={guardar} onCerrar={() => setForm(null)} guardando={guardando} error={errForm} />}

      {!data ? (
        <div className="flex items-center justify-center py-20 text-zinc-500"><Loader2 size={22} className="animate-spin" /></div>
      ) : items.length === 0 && !form ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0f0f12] p-10 text-center">
          <PackageX size={34} className="mx-auto text-zinc-600 mb-3" />
          <p className="text-sm text-zinc-400">Todavía no hay productos fuera de línea. Tocá <span className="font-bold text-white">Agregar</span> para sumar el primero.</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#121214] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-zinc-500 border-b border-white/[0.06]">
                  <th className="text-left font-semibold px-4 py-2.5">Producto</th>
                  <th className="text-right font-semibold px-3">Stock</th>
                  <th className="text-left font-semibold px-3">Canal</th>
                  <th className="text-left font-semibold px-3">Alternativa a</th>
                  <th className="text-left font-semibold px-3">Desde</th>
                  <th className="text-left font-semibold px-3">Estado</th>
                  <th className="px-3" />
                </tr>
              </thead>
              <tbody>
                {visibles.map((it) => {
                  const open = abierta === it.id;
                  return (
                    <Fragment key={it.id}>
                      <tr onClick={() => setAbierta(open ? null : it.id)} className={`border-b border-white/[0.05] cursor-pointer hover:bg-white/[0.02] ${open ? "bg-white/[0.03]" : ""} ${it.estado === "PAUSADO" ? "opacity-70" : ""}`}>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            <Foto url={it.imagenes?.actual || it.producto.foto} nombre={it.producto.nombre} size="h-11 w-11" />
                            <div className="min-w-[220px]"><p className="font-semibold text-white break-words">{it.producto.nombre}</p><p className="text-[11px] text-zinc-500">{it.producto.codigo}</p></div>
                          </div>
                        </td>
                        <td className="px-3 text-right"><StockPill u={it.stock} /></td>
                        <td className="px-3">
                          <div className="flex flex-wrap gap-1">
                            {it.canales.length ? it.canales.map((c) => <span key={c} className="inline-flex items-center px-2 py-0.5 rounded bg-[#FF5A00]/[0.1] border border-[#FF5A00]/30 text-[10px] font-bold text-[#FFB184] whitespace-nowrap">{nombreCanal(c)}</span>) : <span className="text-[11px] text-zinc-600">—</span>}
                            {it.descuento != null && <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300 whitespace-nowrap">−{num(it.descuento, 2)}% adic.</span>}
                          </div>
                        </td>
                        <td className="px-3 text-zinc-400 text-xs">{it.reemplaza.length ? `${it.reemplaza.length} producto${it.reemplaza.length === 1 ? "" : "s"}` : "Solo oferta"}</td>
                        <td className="px-3 text-zinc-400 text-xs whitespace-nowrap">{fmtFecha(it.fecha_inicio) || "—"}</td>
                        <td className="px-3"><span className="inline-flex items-center gap-1.5 text-xs text-zinc-300"><span className={`w-1.5 h-1.5 rounded-full ${DOT_REC[it.recomendacion?.nivel] || "bg-zinc-500"}`} />{it.estado === "PAUSADO" ? "Pausado" : "Activo"}</span></td>
                        <td className="px-3 text-right"><ChevronDown size={16} className={`text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} /></td>
                      </tr>
                      {open && <tr><td colSpan={7} className="p-0"><Detalle it={it} onZoom={setZoom} onEditar={(x) => abrirForm({ id: x.id, producto: x.producto, reemplaza: x.reemplaza, canales: x.canales, fecha_inicio: x.fecha_inicio || "", estado: x.estado, nota: x.nota || "", semielaborado: x.semielaborado || null, descuento: x.descuento != null ? String(x.descuento) : "", imagenes: { actual: x.imagenes?.actual || null, reemplazo: x.imagenes?.reemplazo || null }, fileActual: null, fileReemplazo: null, quitarActual: false, quitarReemplazo: false })} onBaja={baja} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPaginas > 1 && (
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-white/[0.06] text-xs text-zinc-400">
              <span>Página {pag} de {totalPaginas} · {items.length} productos</span>
              <div className="flex items-center gap-1">
                <button onClick={() => setPagina((p) => Math.max(1, p - 1))} disabled={pag <= 1} className="w-8 h-8 grid place-items-center rounded-lg border border-white/[0.1] hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronLeft size={16} /></button>
                <button onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))} disabled={pag >= totalPaginas} className="w-8 h-8 grid place-items-center rounded-lg border border-white/[0.1] hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronRight size={16} /></button>
              </div>
            </div>
          )}
        </div>
      )}

      </div>
      <Lightbox url={zoom} onClose={() => setZoom(null)} />
      {exportando && <ExportModal activos={items.filter((i) => i.estado === "ACTIVO")} onCerrar={() => setExportando(false)} />}
      {waOpen && <EnviarWhatsappModal activosCount={activos} onCerrar={() => setWaOpen(false)} />}
    </div>
  );
}
