// Movimientos de semielaborados entre plantas, en dos pasos y con stock real.
// Armás el movimiento en el origen (varios productos) -> sale del origen y queda EN TRÁNSITO,
// con un código de 6 dígitos y un QR. En el destino se escanea el QR o se tipea el código y se recibe.
import { useEffect, useMemo, useRef, useState } from "react";
import { QRCode } from "react-qr-code";
import { Html5Qrcode } from "html5-qrcode";
import { Loader2, Trash2, X, Printer, QrCode, ScanLine, ArrowRight, PackageCheck, Search, Ban } from "lucide-react";
import { api } from "./produccion/util";

const DEPS = [["26", "Depósito 26", "stock_26"], ["ayolas", "Ayolas", "stock_ayolas"], ["37", "Depósito 37", "stock_37"], ["33", "Depósito 33", "stock_33"]];
const nombreDep = (v) => DEPS.find((d) => d[0] === v)?.[1] || v;
const colDep = (v) => DEPS.find((d) => d[0] === v)?.[2];
const n0 = (x) => Number(x || 0).toLocaleString("es-AR");

function RemitoModal({ remito, onClose }) {
  const qrRef = useRef(null);
  const imprimir = () => {
    const svg = qrRef.current?.querySelector("svg")?.outerHTML || "";
    const filas = remito.items.map((i) => `<tr><td>${i.codigo || ""}</td><td>${i.nombre}</td><td style="text-align:right">${n0(i.cantidad)}</td></tr>`).join("");
    const w = window.open("", "_blank", "width=420,height=640");
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Remito ${remito.codigo}</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#111}h1{font-size:18px;margin:0}table{width:100%;border-collapse:collapse;margin-top:12px;font-size:13px}td,th{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left}.cod{font-size:34px;font-weight:800;letter-spacing:6px;text-align:center;margin:10px 0}.qr{text-align:center;margin:12px 0}</style>
      </head><body>
      <h1>CONOFLEX · Movimiento de semielaborados</h1>
      <p style="margin:4px 0 0;color:#555">De <b>${nombreDep(remito.desde)}</b> a <b>${nombreDep(remito.hasta)}</b></p>
      <div class="qr">${svg}</div>
      <p style="text-align:center;margin:0;color:#555;font-size:12px">Código de recepción</p>
      <div class="cod">${remito.codigo}</div>
      <table><thead><tr><th>Código</th><th>Producto</th><th style="text-align:right">Cant.</th></tr></thead><tbody>${filas}</tbody></table>
      <p style="margin-top:16px;color:#777;font-size:12px">En destino: escaneá el QR o ingresá el código de 6 dígitos para recibir.</p>
      <script>window.onload=function(){window.print()}</scr${""}ipt></body></html>`);
    w.document.close();
  };
  return (
    <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm grid place-items-center p-4" onClick={onClose}>
      <div className="bg-[#0D0D0D] border border-zinc-700 rounded-2xl w-full max-w-sm p-5 text-center" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm font-bold text-white">Movimiento en tránsito</p>
          <button onClick={onClose} className="w-8 h-8 grid place-items-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"><X size={18} /></button>
        </div>
        <p className="text-xs text-zinc-400 mb-3 flex items-center justify-center gap-1.5">{nombreDep(remito.desde)} <ArrowRight size={13} /> {nombreDep(remito.hasta)}</p>
        <div ref={qrRef} className="bg-white rounded-xl p-3 w-max mx-auto"><QRCode value={remito.codigo} size={150} /></div>
        <p className="text-[11px] text-zinc-500 mt-3">Código de recepción</p>
        <p className="text-3xl font-black tracking-[0.3em] text-[#FF5A00] mt-0.5 mb-3">{remito.codigo}</p>
        <ul className="text-left text-[12px] text-zinc-300 bg-white/[0.03] rounded-lg p-2.5 max-h-40 overflow-y-auto divide-y divide-white/[0.05]">
          {remito.items.map((i) => (
            <li key={i.semielaborado_id} className="flex items-center justify-between py-1"><span className="truncate pr-2">{i.nombre}</span><span className="font-mono font-bold text-white shrink-0">{n0(i.cantidad)}</span></li>
          ))}
        </ul>
        <button onClick={imprimir} className="mt-4 w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#FF5A00] hover:bg-[#ff6d1f] text-black font-bold cursor-pointer"><Printer size={16} /> Imprimir remito</button>
      </div>
    </div>
  );
}

function Escaner({ onCodigo, onCerrar }) {
  const [idEl] = useState(() => "qr-reader-" + Math.random().toString(36).slice(2));
  const scRef = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let vivo = true;
    const sc = new Html5Qrcode(idEl, { verbose: false });
    scRef.current = sc;
    sc.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 220, height: 220 } },
      (txt) => { const c = String(txt).replace(/\D/g, "").slice(0, 6); if (vivo && /^\d{6}$/.test(c)) { onCodigo(c); } },
      () => {})
      .catch(() => { if (vivo) setError("No se pudo abrir la cámara. Usá el código a mano."); });
    return () => { vivo = false; sc.stop().then(() => sc.clear()).catch(() => {}); };
  }, [onCodigo, idEl]);
  return (
    <div className="rounded-xl border border-white/[0.08] bg-black p-2">
      <div id={idEl} className="w-full max-w-[280px] mx-auto rounded-lg overflow-hidden" />
      {error && <p className="text-xs text-rose-300 text-center mt-2">{error}</p>}
      <button onClick={onCerrar} className="mt-2 w-full py-2 rounded-lg text-xs font-bold text-zinc-400 hover:text-white cursor-pointer">Cerrar cámara</button>
    </div>
  );
}

export default function MovimientosPlanta() {
  const [tab, setTab] = useState("armar");
  const [semis, setSemis] = useState([]);
  const [remitoNuevo, setRemitoNuevo] = useState(null); // recién creado -> muestra QR
  const [verRemito, setVerRemito] = useState(null);

  // Armar
  const [desde, setDesde] = useState("26");
  const [hasta, setHasta] = useState("33");
  const [busca, setBusca] = useState("");
  const [lineas, setLineas] = useState([]); // { semielaborado_id, nombre, codigo, cantidad, hay }
  const [creando, setCreando] = useState(false);
  const [msg, setMsg] = useState("");

  // En tránsito
  const [enTransito, setEnTransito] = useState([]);

  // Recibir
  const [escaneando, setEscaneando] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [preview, setPreview] = useState(null);
  const [recibiendo, setRecibiendo] = useState(false);
  const [recMsg, setRecMsg] = useState("");

  const cargarSemis = async () => { try { setSemis(await api("/api/semielaborados")); } catch { setSemis([]); } };
  const cargarTransito = async () => { try { setEnTransito(await api("/api/semielaborados/remitos?estado=EN_TRANSITO")); } catch { setEnTransito([]); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- setState tras el await
  useEffect(() => { cargarSemis(); cargarTransito(); }, []);

  const resultados = useMemo(() => {
    const t = busca.trim().toLowerCase();
    const col = colDep(desde);
    const yaPuestos = new Set(lineas.map((l) => l.semielaborado_id));
    return (semis || [])
      .filter((s) => (Number(s[col]) || 0) > 0 && !yaPuestos.has(s.id))
      .filter((s) => !t || `${s.codigo} ${s.nombre}`.toLowerCase().includes(t))
      .slice(0, 8);
  }, [semis, busca, desde, lineas]);

  const agregar = (s) => {
    const hay = Number(s[colDep(desde)]) || 0;
    setLineas((p) => [...p, { semielaborado_id: s.id, nombre: s.nombre, codigo: s.codigo, cantidad: Math.min(1, hay) || 1, hay }]);
    setBusca("");
  };
  const setCant = (id, v) => setLineas((p) => p.map((l) => (l.semielaborado_id === id ? { ...l, cantidad: v } : l)));
  const quitar = (id) => setLineas((p) => p.filter((l) => l.semielaborado_id !== id));

  const valido = lineas.length > 0 && lineas.every((l) => Number(l.cantidad) > 0 && Number(l.cantidad) <= l.hay) && desde !== hasta;

  const crear = async () => {
    setCreando(true); setMsg("");
    try {
      const r = await api("/api/semielaborados/remitos", { method: "POST", body: { desde, hasta, items: lineas.map((l) => ({ semielaborado_id: l.semielaborado_id, cantidad: Number(l.cantidad) })) } });
      setRemitoNuevo(r); setLineas([]); await cargarSemis(); await cargarTransito();
    } catch (e) { setMsg(e.message || "No se pudo armar el movimiento."); } finally { setCreando(false); }
  };

  const anular = async (rem) => {
    if (!window.confirm(`¿Anular el movimiento ${rem.codigo}? El stock vuelve a ${nombreDep(rem.desde)}.`)) return;
    try { await api(`/api/semielaborados/remitos/${rem.id}/anular`, { method: "POST" }); await cargarTransito(); await cargarSemis(); } catch (e) { alert(e.message); }
  };

  const buscarCodigo = async (c) => {
    setEscaneando(false); setCodigo(c); setRecMsg(""); setPreview(null);
    try { setPreview(await api(`/api/semielaborados/remitos/${c}`)); }
    catch (e) { setRecMsg(e.message || "No se encontró ese movimiento."); }
  };
  const recibir = async () => {
    if (!preview) return;
    setRecibiendo(true); setRecMsg("");
    try {
      await api(`/api/semielaborados/remitos/${preview.codigo}/recibir`, { method: "POST" });
      setRecMsg(`¡Recibido! Entró a ${preview.hasta_nombre}.`); setPreview(null); setCodigo("");
      await cargarTransito(); await cargarSemis();
    } catch (e) { setRecMsg(e.message || "No se pudo recibir."); } finally { setRecibiendo(false); }
  };

  const TABS = [["armar", "Armar movimiento"], ["transito", `En tránsito${enTransito.length ? ` (${enTransito.length})` : ""}`], ["recibir", "Recibir"]];

  return (
    <div className="max-w-[1000px] mx-auto px-4 py-6">
      <h1 className="text-[32px] sm:text-5xl font-extrabold tracking-tight text-white">Movimientos <span className="text-[#FF5A00]">entre plantas</span></h1>
      <p className="text-zinc-400 mt-1 mb-5">Mové semielaborados de un depósito a otro con control: sale del origen, viaja con QR y código, y entra al destino al recibirlo.</p>

      <div className="flex gap-1 mb-5 p-1 rounded-xl bg-white/[0.05] border border-white/[0.08] w-max">
        {TABS.map(([k, t]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors cursor-pointer ${tab === k ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>{t}</button>
        ))}
      </div>

      {tab === "armar" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111114] p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <label className="text-xs font-bold text-zinc-400 uppercase tracking-wider">Origen</label>
            <select value={desde} onChange={(e) => { const v = e.target.value; setDesde(v); setLineas([]); if (v === hasta) setHasta(DEPS.find((d) => d[0] !== v)[0]); }} className="bg-[#18181b] border border-zinc-700 text-white text-sm p-2 rounded-lg outline-none focus:border-[#FF5A00]">
              {DEPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
            <ArrowRight size={16} className="text-zinc-500" />
            <label className="text-xs font-bold text-zinc-400 uppercase tracking-wider">Destino</label>
            <select value={hasta} onChange={(e) => setHasta(e.target.value)} className="bg-[#18181b] border border-zinc-700 text-white text-sm p-2 rounded-lg outline-none focus:border-[#FF5A00]">
              {DEPS.filter(([v]) => v !== desde).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>

          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={`Buscar producto con stock en ${nombreDep(desde)}…`} className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white/[0.05] border border-white/[0.08] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FF5A00]/50" />
            {busca && (
              <div className="absolute z-10 mt-1 w-full rounded-xl border border-zinc-700 bg-[#161616] shadow-2xl max-h-64 overflow-y-auto">
                {resultados.length === 0 ? <p className="px-3 py-2.5 text-sm text-zinc-500">Sin productos con stock acá.</p> : resultados.map((s) => (
                  <button key={s.id} onClick={() => agregar(s)} className="w-full text-left px-3 py-2 hover:bg-white/[0.06] flex items-center justify-between gap-2 cursor-pointer">
                    <span className="min-w-0"><span className="font-mono text-[11px] text-zinc-400">{s.codigo}</span> <span className="text-sm text-zinc-200">{s.nombre}</span></span>
                    <span className="text-[11px] text-zinc-500 shrink-0">hay {n0(s[colDep(desde)])}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {lineas.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-6">Agregá productos que estén en {nombreDep(desde)}.</p>
          ) : (
            <div className="rounded-xl border border-white/[0.08] overflow-hidden divide-y divide-white/[0.05]">
              {lineas.map((l) => (
                <div key={l.semielaborado_id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1"><span className="font-mono text-[11px] text-zinc-500">{l.codigo}</span> <span className="text-sm text-white">{l.nombre}</span><span className="block text-[11px] text-zinc-500">en {nombreDep(desde)} hay {n0(l.hay)}</span></div>
                  <input type="number" inputMode="numeric" min="1" max={l.hay} value={l.cantidad} onChange={(e) => setCant(l.semielaborado_id, e.target.value)} className={`w-24 text-right bg-[#18181b] border rounded-lg px-2 py-1.5 text-sm text-white outline-none ${Number(l.cantidad) > l.hay || !(Number(l.cantidad) > 0) ? "border-rose-500/60" : "border-zinc-700 focus:border-[#FF5A00]"}`} />
                  <button onClick={() => quitar(l.semielaborado_id)} className="w-8 h-8 grid place-items-center rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"><Trash2 size={15} /></button>
                </div>
              ))}
            </div>
          )}

          {msg && <p className="text-sm text-rose-300">{msg}</p>}
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] text-zinc-500">{lineas.length} producto{lineas.length === 1 ? "" : "s"} · {n0(lineas.reduce((a, l) => a + (Number(l.cantidad) || 0), 0))} unidades</p>
            <button onClick={crear} disabled={!valido || creando} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF5A00] hover:bg-[#ff6d1f] text-black font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default">
              {creando ? <Loader2 size={16} className="animate-spin" /> : <QrCode size={16} />} Armar y generar QR
            </button>
          </div>
        </div>
      )}

      {tab === "transito" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111114] overflow-hidden">
          {enTransito.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-16">No hay movimientos en tránsito.</p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {enTransito.map((r) => (
                <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="font-mono text-lg font-black text-[#ff8a4d] tabular-nums shrink-0 w-20">{r.codigo}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-white flex items-center gap-1.5">{r.desde_nombre} <ArrowRight size={13} className="text-zinc-500" /> {r.hasta_nombre}</div>
                    <div className="text-[11px] text-zinc-500">{r.lineas} producto{r.lineas === 1 ? "" : "s"} · {n0(r.unidades)} u.{r.autor ? ` · por ${r.autor}` : ""}</div>
                  </div>
                  <button onClick={() => setVerRemito(r.id)} className="inline-flex items-center gap-1.5 text-[12px] font-bold text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer"><QrCode size={14} /> QR</button>
                  <button onClick={() => anular(r)} title="Anular (devuelve el stock al origen)" className="w-8 h-8 grid place-items-center rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-white/[0.06] cursor-pointer"><Ban size={15} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "recibir" && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#111114] p-4 sm:p-5 max-w-md mx-auto flex flex-col gap-4">
          {!preview ? (
            <>
              {escaneando ? (
                <Escaner onCodigo={buscarCodigo} onCerrar={() => setEscaneando(false)} />
              ) : (
                <button onClick={() => { setRecMsg(""); setEscaneando(true); }} className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-white font-bold cursor-pointer"><ScanLine size={18} /> Escanear QR</button>
              )}
              <div className="flex items-center gap-3 text-[11px] text-zinc-600"><div className="flex-1 h-px bg-white/[0.08]" /> o con el código <div className="flex-1 h-px bg-white/[0.08]" /></div>
              <div className="flex items-end gap-2">
                <input value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="6 dígitos" className="flex-1 text-center tracking-[0.3em] font-mono text-xl bg-[#18181b] border border-zinc-700 focus:border-[#FF5A00] rounded-xl px-3 py-2.5 text-white outline-none" />
                <button onClick={() => buscarCodigo(codigo)} disabled={!/^\d{6}$/.test(codigo)} className="px-4 py-2.5 rounded-xl bg-[#FF5A00] hover:bg-[#ff6d1f] text-black font-bold cursor-pointer disabled:opacity-40">Buscar</button>
              </div>
              {recMsg && <p className={`text-sm text-center ${/recibido/i.test(recMsg) ? "text-emerald-300" : "text-rose-300"}`}>{recMsg}</p>}
            </>
          ) : (
            <>
              <div className="text-center">
                <p className="text-xs text-zinc-400 flex items-center justify-center gap-1.5">{preview.desde_nombre} <ArrowRight size={13} /> {preview.hasta_nombre}</p>
                <p className="text-2xl font-black tracking-[0.2em] text-[#ff8a4d] mt-1">{preview.codigo}</p>
              </div>
              <ul className="text-[13px] text-zinc-200 bg-white/[0.03] rounded-xl p-3 divide-y divide-white/[0.05] max-h-72 overflow-y-auto">
                {preview.items.map((i) => (
                  <li key={i.semielaborado_id} className="flex items-center justify-between py-1.5"><span className="truncate pr-2"><span className="font-mono text-[11px] text-zinc-500">{i.codigo}</span> {i.nombre}</span><span className="font-mono font-bold text-white shrink-0">{n0(i.cantidad)}</span></li>
                ))}
              </ul>
              <div className="flex items-center gap-2">
                <button onClick={() => { setPreview(null); setCodigo(""); }} className="px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-300 hover:text-white hover:bg-white/[0.06] cursor-pointer">Cancelar</button>
                <button onClick={recibir} disabled={recibiendo} className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold cursor-pointer disabled:opacity-50">
                  {recibiendo ? <Loader2 size={16} className="animate-spin" /> : <PackageCheck size={16} />} Confirmar recepción en {preview.hasta_nombre}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* QR del movimiento recién creado */}
      {remitoNuevo && <RemitoModal remito={remitoNuevo} onClose={() => setRemitoNuevo(null)} />}
      {/* QR de un movimiento en tránsito */}
      {verRemito && (() => {
        const r = enTransito.find((x) => x.id === verRemito);
        if (!r) return null;
        return <RemitoVerModal id={verRemito} onClose={() => setVerRemito(null)} />;
      })()}
    </div>
  );
}

// Carga el detalle (items) de un remito en tránsito para mostrar su QR.
function RemitoVerModal({ id, onClose }) {
  const [rem, setRem] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const lista = await api("/api/semielaborados/remitos?estado=EN_TRANSITO");
        const base = lista.find((x) => x.id === id);
        if (!base) { if (vivo) setErr("Ese movimiento ya no está en tránsito."); return; }
        const full = await api(`/api/semielaborados/remitos/${base.codigo}`);
        if (vivo) setRem(full);
      } catch (e) { if (vivo) setErr(e.message || "No se pudo cargar."); }
    })();
    return () => { vivo = false; };
  }, [id]);
  if (err) return (
    <div className="fixed inset-0 z-[70] bg-black/75 grid place-items-center p-4" onClick={onClose}>
      <div className="bg-[#0D0D0D] border border-zinc-700 rounded-2xl p-5 text-zinc-300" onClick={(e) => e.stopPropagation()}>{err}</div>
    </div>
  );
  if (!rem) return (
    <div className="fixed inset-0 z-[70] bg-black/75 grid place-items-center p-4"><Loader2 className="animate-spin text-zinc-400" /></div>
  );
  return <RemitoModal remito={rem} onClose={onClose} />;
}
