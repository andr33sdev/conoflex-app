// Visor de PDF 100% dentro de la app: dibuja las páginas en <canvas>.
// No abre lectores externos ni navega fuera, así no rompe el modo kiosco (FreeKiosk).
import { useEffect, useRef, useState } from "react";
import { Loader2, X, ZoomIn, ZoomOut, FileWarning } from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { getApiUrl } from "./apiConfig";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export default function VisorPdf({ src, titulo, onClose }) {
  const [estado, setEstado] = useState("cargando"); // cargando | ok | error
  const [zoom, setZoom] = useState(1);
  const cont = useRef(null);
  const body = useRef(null);

  useEffect(() => {
    let cancelado = false;
    let doc = null;
    (async () => {
      try {
        const r = await fetch(getApiUrl(src));
        if (!r.ok) throw new Error("HTTP " + r.status);
        const buf = await r.arrayBuffer();
        if (cancelado) return;
        doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        if (cancelado || !cont.current) return;
        cont.current.innerHTML = "";
        // Ancho de referencia tomado del cuerpo del modal (siempre visible),
        // nunca del contenedor del PDF que arranca oculto (mediría 0).
        const anchoBody = (body.current?.clientWidth || window.innerWidth || 800) - 48;
        const anchoBase = Math.max(320, Math.min(anchoBody, 900));
        const nitidez = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages; n++) {
          const pagina = await doc.getPage(n);
          if (cancelado) return;
          const base = pagina.getViewport({ scale: 1 });
          const escala = (anchoBase / base.width) * nitidez;
          const vp = pagina.getViewport({ scale: escala });
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          canvas.className = "block w-full h-auto rounded-xl shadow-lg mx-auto mb-4 bg-white";
          cont.current.appendChild(canvas);
          await pagina.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
        }
        if (!cancelado) setEstado("ok");
      } catch {
        if (!cancelado) setEstado("error");
      }
    })();
    return () => { cancelado = true; if (doc) doc.destroy(); };
  }, [src]);

  return (
    <div className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex flex-col" onClick={onClose}>
      {/* Barra superior */}
      <div className="shrink-0 flex items-center gap-2 px-4 py-3 bg-[#111114] border-b border-white/[0.08]" onClick={(e) => e.stopPropagation()}>
        <span className="font-bold text-white truncate flex-1 text-sm">{titulo || "PDF"}</span>
        <button onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))} aria-label="Alejar" className="w-9 h-9 grid place-items-center rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"><ZoomOut size={18} /></button>
        <span className="text-xs text-zinc-400 w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.2).toFixed(2)))} aria-label="Acercar" className="w-9 h-9 grid place-items-center rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"><ZoomIn size={18} /></button>
        <button onClick={onClose} aria-label="Cerrar" className="w-9 h-9 grid place-items-center rounded-lg text-zinc-200 hover:text-white bg-white/[0.06] hover:bg-white/[0.12] cursor-pointer ml-1"><X size={18} /></button>
      </div>

      {/* Cuerpo con scroll propio (siempre visible: de acá se mide el ancho) */}
      <div ref={body} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6" onClick={(e) => e.stopPropagation()}>
        {estado === "cargando" && (
          <div className="h-full grid place-items-center text-zinc-400"><Loader2 className="animate-spin" /></div>
        )}
        {estado === "error" && (
          <div className="h-full grid place-items-center text-center text-zinc-400">
            <div><FileWarning size={34} className="mx-auto mb-3 opacity-50" />No se pudo abrir el PDF.</div>
          </div>
        )}
        <div
          ref={cont}
          style={{ width: `${zoom * 100}%`, maxWidth: zoom <= 1 ? "900px" : "none", margin: "0 auto", display: estado === "ok" ? "block" : "none" }}
        />
      </div>
    </div>
  );
}
