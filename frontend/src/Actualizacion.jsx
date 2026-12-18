/* global __BUILD_ID__ */
// Detecta cuándo se publicó una versión nueva y recarga sola, sin que haya que borrar caché.
// Compara el build que tiene cargado la app contra dist/version.json (que se pide siempre fresco).
// No recarga mientras estás escribiendo en un campo, para no perder lo que estás cargando.
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

const ACTUAL = typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : "dev";
const CADA_MS = 2 * 60 * 1000; // revisa cada 2 minutos
const ESPERA_MS = 6000; // tras detectar, da unos segundos y recarga sola

export default function Actualizacion() {
  const [hay, setHay] = useState(false);
  const recargando = useRef(false);

  useEffect(() => {
    let vivo = true;
    const chequear = async () => {
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) return;
        const d = await r.json();
        if (vivo && d && d.build && String(d.build) !== String(ACTUAL)) setHay(true);
      } catch {
        /* sin conexión: se reintenta en el próximo ciclo */
      }
    };
    chequear();
    const t = setInterval(chequear, CADA_MS);
    const alVolver = () => document.visibilityState === "visible" && chequear();
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", chequear);
    return () => {
      vivo = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("focus", chequear);
    };
  }, []);

  // Recarga automática segura: espera si estás tipeando en un input/textarea.
  useEffect(() => {
    if (!hay) return undefined;
    const escribiendo = () => {
      const el = document.activeElement;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    };
    const recargar = () => {
      if (recargando.current || escribiendo()) return;
      recargando.current = true;
      window.location.reload();
    };
    const t = setTimeout(recargar, ESPERA_MS);
    const iv = setInterval(recargar, 5000); // si estabas escribiendo, reintenta cuando termines
    return () => { clearTimeout(t); clearInterval(iv); };
  }, [hay]);

  if (!hay) return null;
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 rounded-2xl border border-[#FF5A00]/40 bg-[#17171b] px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.6)]">
      <RefreshCw size={16} className="text-[#FF5A00] animate-spin shrink-0" />
      <span className="text-sm text-zinc-200">Hay una versión nueva. Actualizando…</span>
      <button onClick={() => { recargando.current = true; window.location.reload(); }} className="text-sm font-bold text-black bg-[#FF5A00] hover:bg-[#ff6d1f] rounded-lg px-3 py-1.5 cursor-pointer">Actualizar ahora</button>
    </div>
  );
}
