// Despacho ML · Cargar — la usan los de MercadoLibre: arrastran las hojas de venta (PDF)
// y se generan los ítems para expedición. Pantalla simple, sin tablero de marcado.
import { useRef, useState } from "react";
import { UploadCloud, FileText, Check, Loader2, AlertTriangle, CopyCheck, RefreshCw, Sparkles } from "lucide-react";
import { getApiUrl } from "./apiConfig";

export default function DespachoMLCargar({ usuarioActual }) {
  const [drag, setDrag] = useState(false);
  const [items, setItems] = useState([]); // {nombre, estado:'cargando'|'ok'|'dup'|'error', detalle}
  const inputRef = useRef(null);

  const subirUno = async (file, i) => {
    const fd = new FormData();
    fd.append("pdf", file);
    fd.append("autor", usuarioActual?.nombre || "—");
    try {
      const res = await fetch(getApiUrl("/api/despacho-ml"), { method: "POST", body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo cargar.");
      const extra = d.paquetes > 1 ? ` · ${d.paquetes} paquetes` : "";
      setItems((prev) => prev.map((it, k) => k === i ? { ...it, estado: d.duplicado ? "dup" : "ok", detalle: (d.producto || d.sku || "") + extra } : it));
    } catch (e) {
      setItems((prev) => prev.map((it, k) => k === i ? { ...it, estado: "error", detalle: e.message } : it));
    }
  };

  const recibir = (fileList) => {
    const pdfs = [...fileList].filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
    if (!pdfs.length) return;
    const base = items.length;
    setItems((prev) => [...prev, ...pdfs.map((f) => ({ nombre: f.name, estado: "cargando", detalle: "" }))]);
    pdfs.forEach((f, idx) => subirUno(f, base + idx));
  };

  const [repro, setRepro] = useState(null); // null | "run" | {fotos,skus,revisados,fallidos}
  const reprocesar = async () => {
    setRepro("run");
    try {
      const res = await fetch(getApiUrl("/api/despacho-ml/reprocesar"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rehacerFotos: true }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo reprocesar.");
      setRepro(d);
    } catch (e) {
      setRepro({ error: e.message });
    }
  };

  const cargando = items.some((i) => i.estado === "cargando");
  const ok = items.filter((i) => i.estado === "ok").length;

  return (
    <div className="max-w-[760px] mx-auto px-4 py-6">
      <div className="mb-6">
        <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-white">Despacho <span className="text-[#FF5A00]">ML</span></h1>
        <p className="text-zinc-400 mt-1">Arrastrá las hojas de MercadoLibre y se generan los pedidos para expedición.</p>
      </div>

      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); recibir(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}
        className={`rounded-3xl border-2 border-dashed p-12 text-center cursor-pointer transition-all ${drag ? "border-[#FF5A00] bg-[#FF5A00]/[0.06] scale-[1.01]" : "border-white/[0.14] bg-white/[0.02] hover:bg-white/[0.04]"}`}
      >
        <span className={`w-16 h-16 mx-auto grid place-items-center rounded-2xl mb-4 ${drag ? "bg-[#FF5A00] text-black" : "bg-white/[0.06] text-zinc-300"}`}>
          <UploadCloud size={30} />
        </span>
        <div className="text-lg font-bold text-white">Arrastrá los PDF acá</div>
        <div className="text-sm text-zinc-500 mt-1">o tocá para elegirlos · podés soltar varios a la vez</div>
        <input ref={inputRef} type="file" accept="application/pdf" multiple className="hidden" onChange={(e) => { recibir(e.target.files); e.target.value = ""; }} />
      </div>

      {/* Arreglar los pedidos que se cargaron sin foto (p. ej. desde la tablet), sin volver a subir nada */}
      <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.07]">
        <div className="min-w-0 flex items-start gap-2.5">
          <span className="w-8 h-8 grid place-items-center rounded-lg bg-white/[0.06] text-zinc-300 shrink-0"><Sparkles size={16} /></span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-100">Arreglar los ya cargados</p>
            <p className="text-[12px] text-zinc-500">Rehace las fotos (también las que tomaron la cara del comprador), corrige el SKU y separa los multi-paquete. No hace falta volver a subir nada.</p>
          </div>
        </div>
        <button
          onClick={reprocesar}
          disabled={repro === "run"}
          className="shrink-0 inline-flex items-center justify-center gap-2 px-4 min-h-[40px] rounded-xl text-sm font-bold bg-white/[0.06] border border-white/[0.09] text-zinc-100 hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
        >
          {repro === "run" ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {repro === "run" ? "Reprocesando…" : "Reprocesar"}
        </button>
      </div>
      {repro && repro !== "run" && (
        <p className={`mt-2 text-center text-[13px] font-semibold ${repro.error ? "text-rose-300" : "text-emerald-400"}`}>
          {repro.error
            ? repro.error
            : (repro.fotos || repro.skus || repro.nuevos)
              ? `Listo${repro.fotos ? ` · ${repro.fotos} foto${repro.fotos === 1 ? "" : "s"}` : ""}${repro.skus ? ` · ${repro.skus} SKU` : ""}${repro.nuevos ? ` · ${repro.nuevos} paquete${repro.nuevos === 1 ? "" : "s"} separado${repro.nuevos === 1 ? "" : "s"}` : ""}`
              : "Ya estaban todos bien ✓"}
        </p>
      )}

      {items.length > 0 && (
        <div className="mt-5 flex flex-col gap-2">
          {items.map((it, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
              <span className={`w-9 h-9 grid place-items-center rounded-lg shrink-0 ${
                it.estado === "ok" ? "bg-emerald-500/15 text-emerald-400" :
                it.estado === "dup" ? "bg-amber-500/15 text-amber-400" :
                it.estado === "error" ? "bg-rose-500/15 text-rose-400" : "bg-white/[0.06] text-zinc-400"}`}>
                {it.estado === "cargando" ? <Loader2 size={17} className="animate-spin" /> :
                 it.estado === "ok" ? <Check size={17} /> :
                 it.estado === "dup" ? <CopyCheck size={17} /> :
                 it.estado === "error" ? <AlertTriangle size={17} /> : <FileText size={17} />}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-sm text-zinc-200 truncate">{it.nombre}</div>
                <div className={`text-[12px] truncate ${it.estado === "error" ? "text-rose-300" : "text-zinc-500"}`}>
                  {it.estado === "cargando" ? "Leyendo la hoja…" :
                   it.estado === "ok" ? `Cargado${it.detalle ? " · " + it.detalle : ""}` :
                   it.estado === "dup" ? "Ya estaba cargado" :
                   it.detalle}
                </div>
              </div>
            </div>
          ))}
          {!cargando && ok > 0 && (
            <p className="text-center text-sm text-emerald-400 font-semibold mt-1">
              {ok} pedido{ok === 1 ? "" : "s"} listo{ok === 1 ? "" : "s"} para expedición ✓
            </p>
          )}
        </div>
      )}
    </div>
  );
}
