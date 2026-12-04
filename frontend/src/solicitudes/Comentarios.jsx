// Hilo de comentarios plegable para una solicitud interna (tipo red social).
// Plegado por defecto: muestra un ícono y un contador cuando hay mensajes.
import { useState } from "react";
import { Loader2, MessageSquare, Send, Trash2 } from "lucide-react";
import { getApiUrl, getNowLocal, hace } from "./util";

export default function Comentarios({ solicitudId, usuarioActual, count = 0 }) {
  const [abierto, setAbierto] = useState(false);
  const [lista, setLista] = useState(null);
  const [n, setN] = useState(Number(count) || 0);
  const [texto, setTexto] = useState("");
  const [cargando, setCargando] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const cargar = async () => {
    setCargando(true);
    try {
      const r = await fetch(getApiUrl(`/api/solicitudes-internas/${solicitudId}/comentarios`));
      const d = await r.json();
      const arr = Array.isArray(d) ? d : [];
      setLista(arr); setN(arr.length);
    } catch { setLista([]); } finally { setCargando(false); }
  };
  const toggle = () => { const v = !abierto; setAbierto(v); if (v && lista === null) cargar(); };

  const enviar = async (e) => {
    e?.preventDefault?.();
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    try {
      const r = await fetch(getApiUrl(`/api/solicitudes-internas/${solicitudId}/comentarios`), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autor: usuarioActual?.nombre || "—", texto: t, creadoEn: getNowLocal() }),
      });
      if (!r.ok) throw new Error();
      setTexto(""); await cargar();
    } catch { /* se mantiene el texto para reintentar */ } finally { setEnviando(false); }
  };
  const borrar = async (id) => {
    try { await fetch(getApiUrl(`/api/solicitudes-internas/${solicitudId}/comentarios/${id}`), { method: "DELETE" }); await cargar(); } catch { /* noop */ }
  };

  return (
    <div>
      <button type="button" onClick={toggle} aria-expanded={abierto}
        className={`inline-flex items-center gap-1.5 text-[12px] font-semibold rounded-lg px-2 py-1 transition-colors ${n > 0 ? "text-[#ff8a4d] hover:bg-[#ff5a00]/10" : "text-zinc-500 hover:bg-white/[0.05]"}`}>
        <MessageSquare size={14} />
        {n > 0
          ? <>Aclaración<span className="ml-0.5 inline-grid place-items-center min-w-[16px] h-[16px] px-1 rounded-full bg-[#ff5a00] text-black text-[10px] font-extrabold leading-none">{n}</span></>
          : "Comentar"}
      </button>

      {abierto && (
        <div className="mt-1.5 rounded-xl border border-white/[0.07] bg-black/20 p-2.5 flex flex-col gap-2">
          {cargando && lista === null ? (
            <div className="py-2 grid place-items-center text-zinc-500"><Loader2 size={15} className="animate-spin" /></div>
          ) : (lista && lista.length ? lista.map((c) => (
            <div key={c.id} className="group flex gap-2 text-[13px]">
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="font-bold text-zinc-200">{c.autor}</span>
                  <span className="text-[11px] text-zinc-500">{hace(c.creadoEn)}</span>
                </div>
                <p className="text-zinc-300 whitespace-pre-wrap break-words">{c.texto}</p>
              </div>
              <button type="button" onClick={() => borrar(c.id)} aria-label="Borrar comentario"
                className="opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-rose-400 shrink-0 transition-opacity cursor-pointer"><Trash2 size={13} /></button>
            </div>
          )) : <p className="text-[12px] text-zinc-600 px-0.5">Sin comentarios todavía.</p>)}

          <form onSubmit={enviar} className="flex items-center gap-1.5 pt-1 border-t border-white/[0.06]">
            <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribí una aclaración…"
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-black/40 border border-white/[0.1] text-[13px] text-white placeholder-zinc-600 outline-none focus:border-[#ff5a00]/50" />
            <button type="submit" disabled={enviando || !texto.trim()}
              className="h-8 w-8 grid place-items-center rounded-lg bg-[#ff5a00] text-black disabled:opacity-40 cursor-pointer disabled:cursor-default">
              {enviando ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
