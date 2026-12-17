// Chat flotante del calendario: preguntarle a la IA (Lía) sobre la liquidación del operario
// seleccionado (por qué dio ese monto, por qué se liquidó así). Usa /api/fichero/liquidacion-chat.
import { useEffect, useRef, useState } from "react";
import { MessageCircle, X, Send, Loader2, Sparkles } from "lucide-react";
import Markdown from "../agentes/Markdown";

const API_BASE_URL = import.meta.env?.VITE_API_URL || "";
const getApiUrl = (p) => `${API_BASE_URL}${p.startsWith("/") ? p : "/" + p}`;

const SUGERENCIAS = [
  "¿Por qué el total del período dio ese monto?",
  "¿Por qué este día quedó todo al 100%?",
  "¿Cuántas horas extra tiene en la primera quincena?",
];

export default function LiquidacionChat({ operario, mes }) {
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const finRef = useRef(null);

  // Al cambiar de operario se limpia la conversación (es sobre esa persona).
  useEffect(() => { setMensajes([]); }, [operario]);
  useEffect(() => { finRef.current?.scrollIntoView({ behavior: "smooth" }); }, [mensajes, enviando]);

  const enviar = async (preset) => {
    const t = (preset ?? texto).trim();
    if (!t || enviando || !operario) return;
    const nuevos = [...mensajes, { rol: "user", texto: t }];
    setMensajes(nuevos);
    setTexto("");
    setEnviando(true);
    try {
      const res = await fetch(getApiUrl("/api/fichero/liquidacion-chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operario, mes, mensaje: t, historial: nuevos.slice(-20).map(({ rol, texto: x }) => ({ rol, texto: x })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo responder.");
      setMensajes([...nuevos, { rol: "assistant", texto: data.respuesta || "…" }]);
    } catch (e) {
      setMensajes([...nuevos, { rol: "assistant", texto: e.message, error: true }]);
    } finally {
      setEnviando(false);
    }
  };

  if (!operario) return null;

  return (
    <>
      {!abierto && (
        <button onClick={() => setAbierto(true)} title={`Preguntar sobre la liquidación de ${operario}`}
          className="fixed bottom-5 right-5 z-[60] inline-flex items-center gap-2 pl-3.5 pr-4 py-3 rounded-full bg-[#FF5A00] hover:bg-[#ff6d1f] text-black font-bold shadow-xl shadow-black/40 cursor-pointer print:hidden">
          <MessageCircle size={20} /> <span className="hidden sm:inline text-sm">Dudas de liquidación</span>
        </button>
      )}

      {abierto && (
        <div className="fixed bottom-5 right-5 z-[60] w-[min(400px,calc(100vw-2rem))] h-[min(620px,calc(100vh-6rem))] flex flex-col rounded-2xl border border-zinc-700 bg-[#0E0E0E] shadow-2xl shadow-black/60 overflow-hidden print:hidden">
          <div className="shrink-0 flex items-center gap-2 px-4 py-3 bg-[#141418] border-b border-white/[0.08]">
            <div className="w-8 h-8 grid place-items-center rounded-full bg-[#FF5A00]/15 text-[#ff8a4d] shrink-0"><Sparkles size={16} /></div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-white leading-tight">Dudas de liquidación</p>
              <p className="text-[11px] text-zinc-500 truncate">Sobre {operario}</p>
            </div>
            <button onClick={() => setAbierto(false)} aria-label="Cerrar" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={18} /></button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {mensajes.length === 0 && (
              <div className="text-zinc-500 text-[13px] py-4 px-1">
                <p className="text-center">Preguntale a la IA por qué dio ese monto o por qué se liquidó así. Responde sobre <span className="text-zinc-300 font-semibold">{operario}</span>.</p>
                <div className="mt-3 flex flex-col gap-1.5">
                  {SUGERENCIAS.map((s) => (
                    <button key={s} onClick={() => enviar(s)} className="text-left text-[12px] text-zinc-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] rounded-lg px-2.5 py-1.5 cursor-pointer">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {mensajes.map((m, i) => (
              <div key={i} className={m.rol === "user" ? "flex justify-end" : "flex justify-start"}>
                {m.rol === "user" ? (
                  <div className="max-w-[85%] bg-[#26262d] text-zinc-100 text-[13.5px] leading-relaxed px-3.5 py-2 rounded-2xl rounded-br-md whitespace-pre-wrap break-words">{m.texto}</div>
                ) : (
                  <div className={`max-w-[94%] text-[13.5px] leading-relaxed ${m.error ? "text-rose-300" : "text-zinc-100"}`}>{m.error ? m.texto : <Markdown texto={m.texto} />}</div>
                )}
              </div>
            ))}
            {enviando && <div className="flex items-center gap-2 text-zinc-500 text-[13px]"><Loader2 size={14} className="animate-spin" /> Pensando…</div>}
            <div ref={finRef} />
          </div>

          <div className="shrink-0 p-2.5 border-t border-white/[0.08] flex items-end gap-2">
            <textarea value={texto} onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(); } }}
              rows={1} placeholder={`Preguntá sobre ${operario}…`}
              className="flex-1 resize-none max-h-24 bg-[#18181b] border border-zinc-700 focus:border-[#FF5A00] rounded-xl px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-600 [color-scheme:dark]" />
            <button onClick={() => enviar()} disabled={enviando || !texto.trim()} aria-label="Enviar" className="w-9 h-9 grid place-items-center rounded-xl bg-[#FF5A00] hover:bg-[#ff6d1f] text-black disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"><Send size={16} /></button>
          </div>
        </div>
      )}
    </>
  );
}
