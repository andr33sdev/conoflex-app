// Gantt de producción con eje de tiempo y zoom (de 1 hora a 1 día).
// Cada máquina es una fila; dentro de la fila, cada producción arranca a su hora (si se la movió) o al
// inicio de su turno (Día 06–18, Noche 18–06). El ancho de la barra es la duración real = cantidad ×
// tiempo por pieza; si no hay tiempo, se reparte la ventana del turno. Lo que se pisa se apila en carriles.
// Las producciones PLANIFICADAS se pueden arrastrar entre horas (drag & drop) y se reprograman solas.
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MoveHorizontal, Timer } from "lucide-react";
import { Boton } from "../produccion/ui";
import { api, diaMes, nombreDia, num, sinSemi } from "../produccion/util";

// Ventana horaria de cada turno (horas del día; Noche cruza a la madrugada siguiente).
const TURNO = { DIA: [6, 18], NOCHE: [18, 30] };

// Niveles de zoom: cuántas horas abarca cada marca del eje y cuántos px mide una hora.
const ZOOMS = [
  { id: "1h", label: "1 h", paso: 1, px: 54 },
  { id: "3h", label: "3 h", paso: 3, px: 24 },
  { id: "6h", label: "6 h", paso: 6, px: 15 },
  { id: "12h", label: "Turno", paso: 12, px: 10 },
  { id: "dia", label: "Día", paso: 24, px: 6 },
];

const COLOR = { planificado: "#FF5A00", tablet: "#38bdf8", cargado: "#FFD60A", aprobado: "#34d399" };
const LEYENDA = [["planificado", "Planificado"], ["tablet", "En tablet"], ["cargado", "Cargado"], ["aprobado", "Aprobado"]];

function estadoDe(a, lanzado) {
  if (a.real && a.real.estado === "APROBADA") return "aprobado";
  if (a.real) return "cargado";
  if (lanzado) return "tablet";
  return "planificado";
}

const RULER_H = 52;
const ROW_H = 48; // alto mínimo de una fila (1 carril)
const LANE_H = 42; // alto de cada carril apilado
const SNAP = 0.25; // imán cada 15 minutos
const altoFila = (lanes) => Math.max(ROW_H, lanes * LANE_H + 8);
const dos = (n) => String(n).padStart(2, "0");

export default function GanttSemana({ plan, maquinas, onAbrirTurno, onCambio, toast }) {
  const [zoomId, setZoomId] = useState("3h");
  const [drag, setDrag] = useState(null); // { id, startX, dx, baseH, fecha, turno }
  const [resize, setResize] = useState(null); // { id, startX, dx, baseW, tiempo, cant, nombre }
  const [confirmCant, setConfirmCant] = useState(null); // { id, cant, newCant, durH, nombre }
  const [confirmTiempo, setConfirmTiempo] = useState(null); // { id, buenas, durH, seg, porHora, nombre, segAntes }
  const [guardando, setGuardando] = useState(false);
  const zoom = ZOOMS.find((z) => z.id === zoomId) || ZOOMS[1];
  const px = zoom.px;

  const dias = useMemo(() => plan?.dias || [], [plan]);
  const asigs = useMemo(() => plan?.asignaciones || [], [plan]);
  const turnos = useMemo(() => plan?.turnos || [], [plan]);
  const hoy = new Date().toISOString().slice(0, 10);

  // Máquinas: las activas + cualquiera con asignaciones esta semana (+ "sin máquina" si hace falta).
  const filas = useMemo(() => {
    const idsConAsig = new Set(asigs.map((a) => a.maquina_id).filter(Boolean));
    const l = maquinas.filter((m) => m.activa || idsConAsig.has(m.id));
    if (asigs.some((a) => !a.maquina_id)) l.push({ id: null, nombre: "Sin máquina" });
    return l;
  }, [maquinas, asigs]);

  const totalHoras = dias.length * 24;
  const ancho = totalHoras * px;
  const lanzadoDe = (fecha, turno) => !!turnos.find((t) => t.fecha === fecha && t.turno === turno)?.lanzado;

  // Barras + alto de cada fila. Cada producción arranca a su inicio_min (si se la movió) o al inicio del
  // turno; su ancho es la duración real (cantidad × tiempo por pieza) o, sin tiempo, un reparto del turno.
  const porFila = useMemo(() => {
    const calc = (maquinaId) => {
      const raw = [];
      for (let d = 0; d < dias.length; d++) {
        for (const turno of ["DIA", "NOCHE"]) {
          const [ini, fin] = TURNO[turno];
          const dur = fin - ini;
          const grupo = asigs.filter((a) => a.fecha === dias[d] && a.turno === turno && (a.maquina_id || null) === maquinaId);
          if (!grupo.length) continue;
          const lanzado = lanzadoDe(dias[d], turno);
          const totCant = grupo.reduce((s, a) => s + (a.real ? a.real.buenas : a.cantidad || 0), 0) || grupo.length;
          for (const a of grupo) {
            const cant = a.real ? a.real.buenas : a.cantidad || 0;
            const t = Number(a.tiempo_pieza_seg) || 0;
            const durH = t > 0 ? Math.max((cant * t) / 3600, 0.25) : (totCant ? (cant || 1) / totCant : 1 / grupo.length) * dur;
            const startH = d * 24 + ini + (a.inicio_min != null ? a.inicio_min / 60 : 0);
            const estado = estadoDe(a, lanzado);
            // Movibles: planificadas y las que ya tienen producción cargada/aprobada (no las que están en tablet).
            raw.push({ a, startH, endH: startH + durH, estado, fecha: dias[d], turno, movible: estado !== "tablet", esReal: !!a.real });
          }
        }
      }
      // Reparto en carriles: cada barra va al primer carril libre a esa altura de tiempo.
      raw.sort((x, y) => x.startH - y.startH || y.endH - x.endH);
      const laneEnds = [];
      for (const b of raw) {
        let lane = laneEnds.findIndex((e) => e <= b.startH + 1e-6);
        if (lane < 0) { lane = laneEnds.length; laneEnds.push(b.endH); } else laneEnds[lane] = b.endH;
        b.lane = lane;
      }
      const lanes = Math.max(1, laneEnds.length);
      const barras = raw.map((b) => ({ a: b.a, estado: b.estado, fecha: b.fecha, turno: b.turno, lane: b.lane, movible: b.movible, esReal: b.esReal, startH: b.startH, left: b.startH * px, width: Math.max((b.endH - b.startH) * px, 6) }));
      return { barras, lanes };
    };
    return filas.map((m) => {
      const { barras, lanes } = calc(m.id ?? null);
      return { m, barras, lanes, alto: altoFila(lanes) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filas, asigs, dias, turnos, px]);

  // Convierte una hora absoluta de la semana en fecha + turno + minutos dentro del turno.
  const ubicar = (horaAbs) => {
    const h = Math.max(0, Math.min(totalHoras - SNAP, Math.round(horaAbs / SNAP) * SNAP));
    let d = Math.floor(h / 24);
    const hod = h - d * 24;
    let turno, inicio_min;
    if (hod >= 6 && hod < 18) { turno = "DIA"; inicio_min = Math.round((hod - 6) * 60); }
    else if (hod >= 18) { turno = "NOCHE"; inicio_min = Math.round((hod - 18) * 60); }
    else { turno = "NOCHE"; inicio_min = Math.round((hod + 6) * 60); d -= 1; } // madrugada = noche del día anterior
    if (d < 0) { d = 0; turno = "DIA"; inicio_min = 0; }
    return { fecha: dias[d], turno, inicio_min, horaAbs: h };
  };

  const fmtHora = (h) => {
    const d = Math.max(0, Math.min(dias.length - 1, Math.floor(((h % totalHoras) + totalHoras) % totalHoras / 24)));
    const hod = ((h % 24) + 24) % 24;
    return `${nombreDia(dias[d]).slice(0, 3)} ${dos(Math.floor(hod))}:${dos(Math.round((hod - Math.floor(hod)) * 60))}`;
  };

  const finalizar = async (clientX) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    const dx = clientX - d.startX;
    // Movimiento chico = fue un toque: abre el panel del turno.
    if (Math.abs(dx) < 5 && Math.abs(d.dy || 0) < 5) { onAbrirTurno(d.fecha, d.turno); return; }
    const newH = d.baseH + dx / px;
    const destino = ubicar(newH);
    // Imán suave: solo si cae muy cerca (±15 min) del arranque de otra producción de la misma máquina,
    // se alinea para que queden en simultáneo. Si no, va a la hora soltada (no traba moverla).
    const dayIdx = dias.indexOf(destino.fecha);
    let simultaneo = false;
    if (dayIdx >= 0) {
      const ini = TURNO[destino.turno][0];
      const hermanas = asigs.filter((x) => x.id !== d.id && (x.maquina_id || null) === d.maquinaId && x.fecha === destino.fecha && x.turno === destino.turno);
      for (const x of hermanas) {
        const xStart = dayIdx * 24 + ini + (x.inicio_min != null ? x.inicio_min / 60 : 0);
        if (Math.abs(newH - xStart) <= SNAP + 1e-6) {
          destino.inicio_min = x.inicio_min != null ? x.inicio_min : 0;
          simultaneo = true;
          break;
        }
      }
    }
    // Sin cambio real: no molesta al backend.
    if (destino.fecha === d.fecha && destino.turno === d.turno && destino.inicio_min === d.inicio_min) return;
    setGuardando(true);
    try {
      await api(`/api/prod/asignaciones/${d.id}`, { method: "PUT", body: { fecha: destino.fecha, turno: destino.turno, inicio_min: destino.inicio_min } });
      if (toast) toast(simultaneo ? "Puesto en simultáneo ⇊" : `Movido a ${fmtHora(destino.horaAbs)}`);
      if (onCambio) onCambio();
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  // Arrastre: escucha el puntero en toda la ventana para seguir el movimiento aunque salga de la barra.
  useEffect(() => {
    if (!drag) return undefined;
    const mover = (e) => setDrag((d) => (d ? { ...d, dx: e.clientX - d.startX, dy: e.clientY - d.startY } : d));
    const soltar = (e) => finalizar(e.clientX);
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  const empezarDrag = (e, b) => {
    if (!b.movible || guardando) return;
    e.preventDefault();
    const inicio_min = b.a.inicio_min != null ? b.a.inicio_min : 0;
    setDrag({ id: b.a.id, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, baseH: b.startH, maquinaId: b.a.maquina_id || null, fecha: b.fecha, turno: b.turno, inicio_min });
  };

  // Estirar/achicar una barra cambia la duración → la cantidad a producir (cantidad = duración / tiempo pieza).
  const cantDeDur = (durH, tiempo) => Math.max(1, Math.round((durH * 3600) / tiempo));
  const finalizarResize = (clientX) => {
    const r = resize;
    setResize(null);
    if (!r) return;
    const dx = clientX - r.startX;
    if (Math.abs(dx) < 6) return;
    const newDurH = Math.max(0.25, (r.baseW + dx) / px);
    if (r.esReal) {
      // Barra cargada: la duración real → seg/pieza real = horas × 3600 / unidades producidas.
      const seg = Math.max(1, Math.round((newDurH * 3600) / r.buenas));
      setConfirmTiempo({ id: r.id, buenas: r.buenas, durH: newDurH, seg, porHora: Math.max(1, Math.round(r.buenas / newDurH)), nombre: r.nombre, segAntes: r.tiempo });
      return;
    }
    const newCant = cantDeDur(newDurH, r.tiempo);
    if (newCant === r.cant) return;
    setConfirmCant({ id: r.id, cant: r.cant, newCant, durH: newDurH, nombre: r.nombre });
  };

  useEffect(() => {
    if (!resize) return undefined;
    const mover = (e) => setResize((r) => (r ? { ...r, dx: e.clientX - r.startX } : r));
    const soltar = (e) => finalizarResize(e.clientX);
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resize]);

  const empezarResize = (e, b) => {
    const tiempo = Number(b.a.tiempo_pieza_seg) || 0;
    const buenas = b.a.real?.buenas || 0;
    if (!b.movible || guardando) return;
    // Planificada: necesita tiempo por pieza. Cargada: necesita unidades producidas.
    if (b.esReal ? !(buenas > 0) : !(tiempo > 0)) return;
    e.preventDefault();
    e.stopPropagation();
    setResize({ id: b.a.id, startX: e.clientX, dx: 0, baseW: b.width, tiempo, buenas, esReal: b.esReal, cant: b.a.cantidad, nombre: sinSemi(b.a.semielaborado_nombre) });
  };

  const aplicarCant = async () => {
    const c = confirmCant;
    setConfirmCant(null);
    if (!c) return;
    setGuardando(true);
    try {
      await api(`/api/prod/asignaciones/${c.id}`, { method: "PUT", body: { cantidad: c.newCant } });
      if (toast) toast(`Cantidad actualizada a ${num(c.newCant)} u`);
      if (onCambio) onCambio();
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  const aplicarTiempo = async () => {
    const c = confirmTiempo;
    setConfirmTiempo(null);
    if (!c) return;
    setGuardando(true);
    try {
      await api(`/api/prod/asignaciones/${c.id}/tiempo-real`, { method: "PUT", body: { tiempo_pieza_seg: c.seg } });
      if (toast) toast(`Tiempo por pieza actualizado a ${c.seg} s/u`);
      if (onCambio) onCambio();
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  // Marcas del eje (según el zoom) y líneas divisorias por día.
  const marcas = [];
  for (let h = 0; h <= totalHoras; h += zoom.paso) {
    const d = Math.floor(h / 24);
    const horaDia = h % 24;
    marcas.push({ left: h * px, dia: dias[d], horaDia, finDia: horaDia === 0 });
  }

  // Línea de "ahora" si la semana incluye hoy.
  const idxHoy = dias.indexOf(hoy);
  const ahora = new Date();
  const nowLeft = idxHoy >= 0 ? (idxHoy * 24 + ahora.getHours() + ahora.getMinutes() / 60) * px : -1;

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}
      className="rounded-2xl border border-white/[0.07] bg-[#0f0f12] overflow-hidden select-none">
      {/* Controles de zoom */}
      <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b border-white/[0.06]">
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Gantt de producción <span className="text-zinc-600 normal-case font-medium">· arrastrá lo planificado para moverlo</span></span>
        <div className="flex items-center gap-1 rounded-xl bg-white/[0.05] border border-white/[0.07] p-0.5">
          {ZOOMS.map((z) => (
            <button key={z.id} onClick={() => setZoomId(z.id)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer ${zoom.id === z.id ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>
              {z.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex">
        {/* Columna fija de máquinas */}
        <div className="shrink-0 w-[150px] sm:w-[170px] border-r border-white/[0.07] bg-[#0f0f12] z-10">
          <div style={{ height: RULER_H }} className="border-b border-white/[0.07] flex items-end px-3 pb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Máquina</span>
          </div>
          {porFila.map(({ m, alto }, i) => (
            <div key={m.id ?? "sin"} style={{ height: alto }} className={`flex items-center px-3 border-b border-white/[0.04] ${i % 2 ? "bg-white/[0.012]" : ""}`}>
              <span className="text-[13px] font-semibold text-zinc-200 leading-tight truncate">{m.nombre}</span>
            </div>
          ))}
        </div>

        {/* Eje de tiempo + barras (scroll horizontal) */}
        <div className="overflow-x-auto custom-scrollbar flex-1">
          <div style={{ width: ancho, minWidth: "100%" }} className="relative">
            {/* Regla: día arriba, hora abajo */}
            <div style={{ height: RULER_H }} className="relative border-b border-white/[0.07]">
              {dias.map((d, i) => (
                <div key={d} style={{ left: i * 24 * px, width: 24 * px }}
                  className={`absolute top-0 h-[26px] flex items-center justify-center text-[12px] font-extrabold capitalize border-l border-white/[0.06] ${d === hoy ? "text-[#ff8a4d] bg-[#FF5A00]/[0.06]" : "text-zinc-200"}`}>
                  <span className="truncate px-1">{nombreDia(d)} {diaMes(d)}</span>
                </div>
              ))}
              {marcas.map((mk, i) => (
                !mk.finDia && mk.dia && (
                  <div key={i} style={{ left: mk.left }} className="absolute bottom-1 text-[10px] text-zinc-500 tabular-nums -translate-x-1/2">
                    {dos(mk.horaDia)}
                  </div>
                )
              ))}
            </div>

            {/* Filas con barras */}
            {porFila.map(({ m, barras, alto }, i) => (
              <div key={m.id ?? "sin"} style={{ height: alto }} className={`relative border-b border-white/[0.04] ${i % 2 ? "bg-white/[0.012]" : ""}`}>
                {/* líneas verticales de la grilla */}
                {marcas.map((mk, j) => (
                  <div key={j} style={{ left: mk.left }} className={`absolute top-0 bottom-0 border-l ${mk.finDia ? "border-white/[0.07]" : "border-white/[0.03]"}`} />
                ))}
                {barras.map((b, k) => {
                  const color = COLOR[b.estado];
                  const cant = b.a.real ? b.a.real.buenas : b.a.cantidad;
                  const activo = drag?.id === b.a.id;
                  const activoR = resize?.id === b.a.id;
                  const extra = activo ? drag.dx : 0;
                  const resizable = b.movible && (b.esReal ? b.a.real?.buenas > 0 : Number(b.a.tiempo_pieza_seg) > 0);
                  const ancho = activoR ? Math.max(px * 0.25, b.width - 4 + resize.dx) : b.width - 4;
                  const liveDurH = ancho / px;
                  let barCount = cant;
                  let topResize = null;
                  if (activoR) {
                    if (resize.esReal) topResize = `≈ ${Math.max(1, Math.round((liveDurH * 3600) / resize.buenas))} s/u`;
                    else { barCount = cantDeDur(liveDurH, resize.tiempo); topResize = `≈ ${num(barCount)} u`; }
                  }
                  const activoAny = activo || activoR;
                  return (
                    <div
                      key={k}
                      onPointerDown={(e) => empezarDrag(e, b)}
                      onClick={() => { if (!b.movible) onAbrirTurno(b.fecha, b.turno); }}
                      style={{
                        left: b.left + 2 + extra, width: ancho, top: 5 + b.lane * LANE_H + (activo ? drag.dy : 0), height: LANE_H - 10,
                        background: `${color}22`, borderColor: `${color}99`, borderLeft: `3px solid ${color}`,
                        touchAction: "none", zIndex: activoAny ? 40 : 1,
                        transform: activo ? "scale(1.05)" : "none",
                        boxShadow: activoAny ? `0 14px 30px -8px ${color}cc` : "none",
                        transition: activoAny ? "none" : "left 0.32s cubic-bezier(0.22,1,0.36,1), width 0.25s, transform 0.2s, box-shadow 0.2s",
                        cursor: b.movible ? (activo ? "grabbing" : "grab") : "pointer",
                      }}
                      className="group/barra absolute rounded-md border pl-1.5 pr-1 text-left hover:brightness-125 flex flex-col justify-center">
                      <span className="block text-[11px] font-semibold text-white leading-[1.15] truncate pointer-events-none">{sinSemi(b.a.semielaborado_nombre)}</span>
                      {ancho > 64 && <span className="block text-[10px] text-zinc-300/80 tabular-nums leading-none truncate mt-0.5 pointer-events-none">{num(barCount)} u</span>}
                      {activo && (
                        <span className="absolute -top-6 left-0 whitespace-nowrap rounded-md bg-black/90 border border-white/15 px-2 py-0.5 text-[10.5px] font-bold text-white tabular-nums pointer-events-none z-10">
                          {fmtHora(drag.baseH + drag.dx / px)}
                        </span>
                      )}
                      {activoR && topResize && (
                        <span className="absolute -top-6 right-0 whitespace-nowrap rounded-md bg-black/90 border border-emerald-400/40 px-2 py-0.5 text-[10.5px] font-extrabold text-emerald-300 tabular-nums pointer-events-none z-10">
                          {topResize}
                        </span>
                      )}
                      {resizable && (
                        <span onPointerDown={(e) => empezarResize(e, b)} style={{ touchAction: "none" }}
                          title={b.esReal ? "Estirar a la duración real para recalcular el tiempo por pieza" : "Estirar para cambiar la cantidad"}
                          className="absolute right-0 inset-y-0 w-3 flex items-center justify-center cursor-ew-resize opacity-30 hover:opacity-100 group-hover/barra:opacity-80 transition-opacity">
                          <span className="w-[3px] h-4 rounded-full bg-white/80" />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {/* Línea de ahora */}
            {nowLeft >= 0 && (
              <div style={{ left: nowLeft, top: RULER_H }} className="absolute bottom-0 w-px bg-[#FF5A00] z-20 pointer-events-none">
                <span className="absolute -top-1 -left-1 w-2 h-2 rounded-full bg-[#FF5A00]" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5 border-t border-white/[0.06] text-[11px] text-zinc-400">
        {LEYENDA.map(([k, t]) => (
          <span key={k} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: COLOR[k] }} />{t}</span>
        ))}
        <span className="inline-flex items-center gap-1.5 ml-auto text-zinc-500"><span className="w-2.5 h-2.5 rounded-full bg-[#FF5A00]" /> Ahora</span>
      </div>

      {/* Confirmación de cambio de cantidad al estirar/achicar una barra */}
      <AnimatePresence>
        {confirmCant && (
          <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setConfirmCant(null)} />
            <motion.div initial={{ scale: 0.92, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} transition={{ type: "spring", stiffness: 440, damping: 34 }}
              className="relative w-full max-w-sm rounded-3xl border border-white/[0.1] bg-[#141418] p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
              <div className="flex items-center gap-3 mb-4">
                <span className="w-11 h-11 rounded-2xl grid place-items-center bg-[#FF5A00]/15 text-[#FF5A00]"><MoveHorizontal size={20} /></span>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-extrabold text-white leading-tight">{confirmCant.newCant > confirmCant.cant ? "Estirar la producción" : "Achicar la producción"}</h3>
                  <p className="text-[12px] text-zinc-500">Cantidad según el tiempo por pieza de la receta.</p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3.5 mb-4">
                <p className="text-[14px] font-bold text-white truncate">{confirmCant.nombre}</p>
                <div className="mt-2 flex items-center gap-2.5 tabular-nums">
                  <span className="text-[14px] text-zinc-500 line-through">{num(confirmCant.cant)} u</span>
                  <span className="text-zinc-500">→</span>
                  <span className="text-[20px] font-extrabold text-emerald-300">{num(confirmCant.newCant)} u</span>
                </div>
                <p className="text-[11.5px] text-zinc-500 mt-1.5">≈ {confirmCant.durH.toFixed(1)} h de producción en esta máquina</p>
              </div>
              <div className="flex gap-2">
                <Boton variante="suave" onClick={() => setConfirmCant(null)} className="flex-1">No</Boton>
                <Boton variante="naranja" onClick={aplicarCant} disabled={guardando} className="flex-1">Actualizar cantidad</Boton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirmación de recalibrar el tiempo por pieza según lo realmente producido */}
      <AnimatePresence>
        {confirmTiempo && (
          <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setConfirmTiempo(null)} />
            <motion.div initial={{ scale: 0.92, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} transition={{ type: "spring", stiffness: 440, damping: 34 }}
              className="relative w-full max-w-sm rounded-3xl border border-white/[0.1] bg-[#141418] p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
              <div className="flex items-center gap-3 mb-4">
                <span className="w-11 h-11 rounded-2xl grid place-items-center bg-emerald-500/15 text-emerald-300"><Timer size={20} /></span>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-extrabold text-white leading-tight">Actualizar tiempo por pieza</h3>
                  <p className="text-[12px] text-zinc-500">Según lo que se produjo en la receta.</p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3.5 mb-4">
                <p className="text-[14px] font-bold text-white truncate">{confirmTiempo.nombre}</p>
                <p className="text-[13px] text-zinc-300 mt-1.5 tabular-nums">Se produjeron <b className="text-white">{num(confirmTiempo.buenas)} u</b> en <b className="text-white">{confirmTiempo.durH.toFixed(1)} h</b> → <b className="text-emerald-300">{num(confirmTiempo.porHora)} u/h</b></p>
                <div className="mt-2.5 flex items-center gap-2.5 tabular-nums">
                  {confirmTiempo.segAntes > 0 && <span className="text-[14px] text-zinc-500 line-through">{confirmTiempo.segAntes} s/u</span>}
                  {confirmTiempo.segAntes > 0 && <span className="text-zinc-500">→</span>}
                  <span className="text-[20px] font-extrabold text-emerald-300">{confirmTiempo.seg} s/u</span>
                </div>
                <p className="text-[11px] text-zinc-500 mt-1.5">Es el nuevo tiempo por pieza de la ingeniería activa.</p>
              </div>
              <div className="flex gap-2">
                <Boton variante="suave" onClick={() => setConfirmTiempo(null)} className="flex-1">No</Boton>
                <Boton variante="naranja" onClick={aplicarTiempo} disabled={guardando} className="flex-1">Actualizar receta</Boton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
