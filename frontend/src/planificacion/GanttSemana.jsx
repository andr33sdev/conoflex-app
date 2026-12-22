// Gantt de producción con eje de tiempo y zoom (de 1 hora a 1 día).
// Cada máquina es una fila; dentro de la fila, cada producción arranca a su hora (si se la movió) o al
// inicio de su turno (Día 06–18, Noche 18–06). El ancho de la barra es la duración real = cantidad ×
// tiempo por pieza; si no hay tiempo, se reparte la ventana del turno. Lo que se pisa se apila en carriles.
// Las producciones PLANIFICADAS se pueden arrastrar entre horas (drag & drop) y se reprograman solas.
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronUp, Clock, Minus, MoveHorizontal, Plus, Timer, Trash2, Wrench, X } from "lucide-react";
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

const COLOR = { planificado: "#FF5A00", tablet: "#38bdf8", cargado: "#FFD60A", aprobado: "#34d399", evento: "#94a3b8" };
// Tipos de evento de máquina, cada uno con su color.
const TIPOS = [
  { id: "parada", label: "Parada de máquina", c: "#94a3b8" },
  { id: "matriz", label: "Cambio de matriz", c: "#a78bfa" },
  { id: "reparacion", label: "Reparación", c: "#fb7185" },
];
const tipoDe = (id) => TIPOS.find((t) => t.id === id) || TIPOS[0];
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

export default function GanttSemana({ plan, maquinas, onCambio, toast }) {
  const [zoomId, setZoomId] = useState("3h");
  const [drag, setDrag] = useState(null); // { id, startX, dx, baseH, fecha, turno }
  const [resize, setResize] = useState(null); // { id, startX, dx, baseW, tiempo, cant, nombre }
  const [confirmCant, setConfirmCant] = useState(null); // { id, cant, newCant, durH, nombre }
  const [confirmTiempo, setConfirmTiempo] = useState(null); // { id, buenas, durH, seg, porHora, nombre, segAntes }
  const [detalle, setDetalle] = useState(null); // { bar, inicioMin, durH, titulo, confirmarBorrar }
  const [nuevoEvento, setNuevoEvento] = useState(null); // { titulo, maquina_id, fecha, turno, inicio_min, dur_min }
  const [crear, setCrear] = useState(null); // arrastre sobre espacio vacío { maquinaId, startH, curH }
  const [popup, setPopup] = useState(null); // formulario flotante { maquina_id, fecha, turno, inicio_min, dur_min, titulo, tipo, x, y }
  const contenidoRef = useRef(null);
  const [guardando, setGuardando] = useState(false);
  const zoom = ZOOMS.find((z) => z.id === zoomId) || ZOOMS[1];
  const px = zoom.px;

  const dias = useMemo(() => plan?.dias || [], [plan]);
  const asigs = useMemo(() => plan?.asignaciones || [], [plan]);
  const turnos = useMemo(() => plan?.turnos || [], [plan]);
  const eventos = useMemo(() => plan?.eventos || [], [plan]);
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
            // Si la producción tiene tiempo real cargado (operario más lento/rápido), la barra ocupa ese tiempo.
            const durH = (a.real && a.dur_real_min != null)
              ? Math.max(0.25, a.dur_real_min / 60)
              : t > 0 ? Math.max((cant * t) / 3600, 0.25) : (totCant ? (cant || 1) / totCant : 1 / grupo.length) * dur;
            const startH = d * 24 + ini + (a.inicio_min != null ? a.inicio_min / 60 : 0);
            const estado = estadoDe(a, lanzado);
            // Movibles: planificadas y las que ya tienen producción cargada/aprobada (no las que están en tablet).
            raw.push({ a, startH, endH: startH + durH, estado, fecha: dias[d], turno, movible: estado !== "tablet", esReal: !!a.real });
          }
        }
      }
      // Eventos de la máquina (paradas, reparaciones): ocupan tiempo pero no son producción.
      for (const ev of eventos.filter((e) => (e.maquina_id || null) === maquinaId)) {
        const d = dias.indexOf(ev.fecha);
        if (d < 0) continue;
        const startH = d * 24 + TURNO[ev.turno][0] + (ev.inicio_min || 0) / 60;
        const durH = Math.max(0.25, (ev.dur_min || 120) / 60);
        const a = { id: ev.id, maquina_id: ev.maquina_id, inicio_min: ev.inicio_min, carril: ev.carril, titulo: ev.titulo, tipo: ev.tipo || "parada", dur_min: ev.dur_min, semielaborado_nombre: ev.titulo, cantidad: 0 };
        raw.push({ a, startH, endH: startH + durH, estado: "evento", fecha: ev.fecha, turno: ev.turno, movible: true, esReal: false, esEvento: true });
      }
      // Reparto en carriles: respeta el carril que el usuario fijó; el resto va al primer carril libre.
      raw.sort((x, y) => x.startH - y.startH || y.endH - x.endH);
      const laneInts = [];
      const seOcupa = (lane, b) => (laneInts[lane] || []).some(([s, e]) => b.startH < e - 1e-6 && b.endH > s + 1e-6);
      const poner = (lane, b) => { (laneInts[lane] ||= []).push([b.startH, b.endH]); b.lane = lane; };
      for (const b of raw.filter((x) => x.a.carril != null)) poner(Math.min(20, Math.max(0, b.a.carril)), b);
      for (const b of raw.filter((x) => x.a.carril == null)) { let lane = 0; while (seOcupa(lane, b)) lane++; poner(lane, b); }
      const lanes = Math.max(1, laneInts.length);
      const barras = raw.map((b) => ({ a: b.a, estado: b.estado, fecha: b.fecha, turno: b.turno, lane: b.lane, movible: b.movible, esReal: b.esReal, esEvento: !!b.esEvento, startH: b.startH, durH: b.endH - b.startH, left: b.startH * px, width: Math.max((b.endH - b.startH) * px, 6) }));
      return { barras, lanes };
    };
    return filas.map((m) => {
      const { barras, lanes } = calc(m.id ?? null);
      return { m, barras, lanes, alto: altoFila(lanes) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filas, asigs, eventos, dias, turnos, px]);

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

  // Duración en horas de una producción (para el imán a los bordes de otras barras).
  const durDe = (a) => {
    const cant = a.real ? a.real.buenas : a.cantidad || 0;
    const t = Number(a.tiempo_pieza_seg) || 0;
    return t > 0 ? Math.max((cant * t) / 3600, 0.25) : 2;
  };

  const abrirDetalle = (b) => setDetalle({ bar: b, inicioMin: b.a.inicio_min != null ? b.a.inicio_min : 0, durH: b.durH, titulo: b.a.titulo || "", tipo: b.a.tipo || "parada", confirmarBorrar: false });

  const finalizar = async (clientX, clientY) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    const dx = clientX - d.startX;
    const dy = (clientY ?? d.startY) - d.startY;
    // Movimiento chico = fue un toque: abre el panel de detalle del Gantt.
    if (Math.abs(dx) < 5 && Math.abs(dy) < 5) { abrirDetalle(d.bar); return; }
    // El Gantt NO cambia el día ni el turno (eso lo decide la planificación): solo movemos la HORA dentro
    // del turno y el carril. Así, mover una producción no la pasa a otro día/turno.
    const dayIdx = dias.indexOf(d.fecha);
    const ini = TURNO[d.turno][0];
    const winMin = (TURNO[d.turno][1] - ini) * 60;
    const hod = (d.baseH + dx / px) - dayIdx * 24; // horas dentro del día
    let nuevoInicio = Math.round(((hod - ini) * 60) / 15) * 15; // snap 15 min
    // Imán ±15 min a los INICIOS y FINES de otras producciones del MISMO turno y máquina ("apenas termina X").
    let pegado = false;
    const hermanas = asigs.filter((x) => x.id !== d.id && (x.maquina_id || null) === d.maquinaId && x.fecha === d.fecha && x.turno === d.turno);
    let best = null, bestDist = SNAP * 60 + 1e-6;
    for (const x of hermanas) {
      const xIni = x.inicio_min != null ? x.inicio_min : 0;
      for (const edge of [xIni, xIni + Math.round(durDe(x) * 60)]) {
        const dist = Math.abs(nuevoInicio - edge);
        if (dist < bestDist) { bestDist = dist; best = edge; }
      }
    }
    if (best != null) { nuevoInicio = best; pegado = true; }
    nuevoInicio = Math.max(0, Math.min(winMin, nuevoInicio));
    // Carril (fila vertical) según cuánto se arrastró para arriba/abajo.
    const nuevoCarril = Math.max(0, Math.min(20, d.baseLane + Math.round(dy / LANE_H)));
    const carrilActual = d.a.carril != null ? d.a.carril : d.baseLane;
    if (nuevoInicio === d.inicio_min && nuevoCarril === carrilActual) return;
    setGuardando(true);
    try {
      await api(`/api/prod/${d.esEvento ? "eventos" : "asignaciones"}/${d.id}`, { method: "PUT", body: { inicio_min: nuevoInicio, carril: nuevoCarril } });
      if (toast) toast(pegado ? "Alineado ⇥" : "Movido");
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
    const soltar = (e) => finalizar(e.clientX, e.clientY);
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  const empezarDrag = (e, b) => {
    if (!b.movible || guardando) return;
    e.preventDefault();
    const inicio_min = b.a.inicio_min != null ? b.a.inicio_min : 0;
    setDrag({ id: b.a.id, a: b.a, bar: b, baseLane: b.lane, esEvento: b.esEvento, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, baseH: b.startH, maquinaId: b.a.maquina_id || null, fecha: b.fecha, turno: b.turno, inicio_min });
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
    if (r.esEvento) {
      // Evento: estirar cambia su duración directamente (sin cartel).
      setGuardando(true);
      api(`/api/prod/eventos/${r.id}`, { method: "PUT", body: { dur_min: Math.round(newDurH * 60) } })
        .then(() => { if (toast) toast("Duración actualizada"); if (onCambio) onCambio(); })
        .catch((e) => toast && toast(e.message, "error"))
        .finally(() => setGuardando(false));
      return;
    }
    if (r.esReal) {
      // Barra cargada: el ancho = el tiempo real que ocupó la máquina. De ahí el ritmo real (u/h) y, si se
      // quiere, el seg/pieza real (para actualizar la receta aparte).
      const seg = Math.max(1, Math.round((newDurH * 3600) / r.buenas));
      setConfirmTiempo({ id: r.id, buenas: r.buenas, durH: newDurH, durMin: Math.round(newDurH * 60), seg, porHora: Math.max(1, Math.round(r.buenas / newDurH)), nombre: r.nombre, segAntes: r.tiempo });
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
    // Evento: siempre. Planificada: necesita tiempo por pieza. Cargada: necesita unidades producidas.
    if (!b.esEvento && (b.esReal ? !(buenas > 0) : !(tiempo > 0))) return;
    e.preventDefault();
    e.stopPropagation();
    setResize({ id: b.a.id, startX: e.clientX, dx: 0, baseW: b.width, tiempo, buenas, esReal: b.esReal, esEvento: b.esEvento, cant: b.a.cantidad, nombre: sinSemi(b.a.semielaborado_nombre) });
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

  // Guarda el tiempo real que ocupó ESTA producción (no toca la receta).
  const aplicarTiempoReal = async () => {
    const c = confirmTiempo;
    setConfirmTiempo(null);
    if (!c) return;
    setGuardando(true);
    try {
      await api(`/api/prod/asignaciones/${c.id}`, { method: "PUT", body: { dur_real_min: c.durMin } });
      if (toast) toast(`Tiempo real guardado · ${num(c.porHora)} u/h`);
      if (onCambio) onCambio();
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };
  // Opcional: usar el ritmo real como estándar de la receta (sí cambia la ingeniería).
  const aplicarTiempo = async () => {
    const c = confirmTiempo;
    setConfirmTiempo(null);
    if (!c) return;
    setGuardando(true);
    try {
      await api(`/api/prod/asignaciones/${c.id}/tiempo-real`, { method: "PUT", body: { tiempo_pieza_seg: c.seg } });
      if (toast) toast(`Tiempo por pieza de la receta: ${c.seg} s/u`);
      if (onCambio) onCambio();
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  // Reloj (HH:MM) de un minuto-dentro-del-turno.
  const relojDe = (turno, min) => {
    const h = ((TURNO[turno][0] + min / 60) % 24 + 24) % 24;
    return `${dos(Math.floor(h))}:${dos(Math.round((h - Math.floor(h)) * 60))}`;
  };

  // Panel de detalle: guardar inicio + (si cambió) duración → cantidad (planificada) o tiempo (cargada).
  const guardarDetalle = async () => {
    const dd = detalle;
    if (!dd) return;
    const bar = dd.bar;
    const tiempo = Number(bar.a.tiempo_pieza_seg) || 0;
    setGuardando(true);
    try {
      if (bar.esEvento) {
        await api(`/api/prod/eventos/${bar.a.id}`, { method: "PUT", body: { inicio_min: Math.round(dd.inicioMin), dur_min: Math.max(15, Math.round(dd.durH * 60)), titulo: dd.titulo?.trim() || tipoDe(dd.tipo).label, tipo: dd.tipo, carril: bar.a.carril != null ? bar.a.carril : bar.lane } });
      } else {
        await api(`/api/prod/asignaciones/${bar.a.id}`, { method: "PUT", body: { inicio_min: Math.round(dd.inicioMin), carril: bar.a.carril != null ? bar.a.carril : bar.lane } });
        if (Math.abs(dd.durH - bar.durH) > 0.01) {
          if (bar.esReal) await api(`/api/prod/asignaciones/${bar.a.id}`, { method: "PUT", body: { dur_real_min: Math.max(1, Math.round(dd.durH * 60)) } });
          else if (tiempo > 0) await api(`/api/prod/asignaciones/${bar.a.id}`, { method: "PUT", body: { cantidad: Math.max(1, Math.round((dd.durH * 3600) / tiempo)) } });
        }
      }
      if (toast) toast("Guardado");
      if (onCambio) onCambio();
      setDetalle(null);
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };
  const quitarDetalle = async (forzar) => {
    const bar = detalle?.bar;
    if (!bar) return;
    setGuardando(true);
    try {
      if (bar.esEvento) await api(`/api/prod/eventos/${bar.a.id}`, { method: "DELETE" });
      else await api(`/api/prod/asignaciones/${bar.a.id}${forzar ? "?con_cargas=1" : ""}`, { method: "DELETE" });
      if (toast) toast(bar.esEvento ? "Evento borrado" : "Quitado del turno");
      if (onCambio) onCambio();
      setDetalle(null);
    } catch (e) {
      if (e.status === 409) setDetalle((d) => (d ? { ...d, confirmarBorrar: true } : d));
      else if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };
  const moverCarril = async (delta) => {
    const bar = detalle?.bar;
    if (!bar) return;
    const nuevo = Math.max(0, (bar.a.carril != null ? bar.a.carril : bar.lane) + delta);
    setGuardando(true);
    try {
      await api(`/api/prod/${bar.esEvento ? "eventos" : "asignaciones"}/${bar.a.id}`, { method: "PUT", body: { carril: nuevo } });
      if (onCambio) onCambio();
      setDetalle(null);
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  // Nuevo evento de máquina (parada/reparación).
  const abrirNuevoEvento = () => {
    const maq = filas.find((m) => m.id != null) || maquinas[0];
    setNuevoEvento({ titulo: "", tipo: "parada", maquina_id: maq ? maq.id : null, fecha: dias.includes(hoy) ? hoy : dias[0], turno: "DIA", inicio_min: 0, dur_min: 120 });
  };
  const crearEvento = async () => {
    const ev = nuevoEvento;
    if (!ev) return;
    setGuardando(true);
    try {
      await api("/api/prod/eventos", { method: "POST", body: { ...ev, titulo: ev.titulo?.trim() || tipoDe(ev.tipo).label } });
      if (toast) toast("Evento agregado");
      if (onCambio) onCambio();
      setNuevoEvento(null);
    } catch (e) {
      if (toast) toast(e.message, "error");
    } finally {
      setGuardando(false);
    }
  };

  // Crear evento arrastrando sobre un espacio vacío de una máquina.
  const horaDeX = (clientX) => {
    const r = contenidoRef.current?.getBoundingClientRect();
    if (!r) return 0;
    return Math.max(0, Math.min(totalHoras, (clientX - r.left) / px));
  };
  const finalizarCrear = (clientX, clientY) => {
    const c = crear;
    setCrear(null);
    if (!c) return;
    const a = Math.min(c.startH, c.curH), b = Math.max(c.startH, c.curH);
    const loc = ubicar(a);
    const durH = Math.max(0.25, b - a < 0.25 ? 1 : b - a); // arrastre muy chico → 1 h por defecto
    const x = Math.max(8, Math.min(clientX, window.innerWidth - 300));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - 360));
    setPopup({ maquina_id: c.maquinaId, fecha: loc.fecha, turno: loc.turno, inicio_min: loc.inicio_min, dur_min: Math.round(durH * 60), titulo: "", tipo: "parada", x, y });
  };
  useEffect(() => {
    if (!crear) return undefined;
    const mover = (e) => setCrear((c) => (c ? { ...c, curH: horaDeX(e.clientX) } : c));
    const soltar = (e) => finalizarCrear(e.clientX, e.clientY);
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    return () => { window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltar); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crear]);
  const empezarCrear = (e, maquinaId) => {
    if (guardando || e.button === 2 || e.target.closest("[data-barra]")) return;
    const h = horaDeX(e.clientX);
    setCrear({ maquinaId, startH: h, curH: h });
  };
  const crearDesdePopup = async () => {
    const p = popup;
    if (!p) return;
    setGuardando(true);
    try {
      await api("/api/prod/eventos", { method: "POST", body: { maquina_id: p.maquina_id, fecha: p.fecha, turno: p.turno, inicio_min: p.inicio_min, dur_min: p.dur_min, tipo: p.tipo, titulo: p.titulo?.trim() || tipoDe(p.tipo).label } });
      if (toast) toast("Evento agregado");
      if (onCambio) onCambio();
      setPopup(null);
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
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 hidden sm:inline">Gantt de producción <span className="text-zinc-600 normal-case font-medium">· arrastrá para mover</span></span>
        <div className="flex items-center gap-2">
          <button onClick={abrirNuevoEvento} className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl text-[12px] font-bold text-zinc-200 bg-white/[0.05] border border-white/[0.1] hover:bg-white/[0.1] cursor-pointer transition-colors">
            <Wrench size={13} /> Evento
          </button>
          <div className="flex items-center gap-1 rounded-xl bg-white/[0.05] border border-white/[0.07] p-0.5">
            {ZOOMS.map((z) => (
              <button key={z.id} onClick={() => setZoomId(z.id)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer ${zoom.id === z.id ? "bg-[#FF5A00] text-black" : "text-zinc-400 hover:text-white"}`}>
                {z.label}
              </button>
            ))}
          </div>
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
          <div ref={contenidoRef} style={{ width: ancho, minWidth: "100%" }} className="relative">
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
              <div key={m.id ?? "sin"} onPointerDown={(e) => empezarCrear(e, m.id ?? null)} style={{ height: alto, touchAction: "pan-x" }} className={`relative border-b border-white/[0.04] cursor-crosshair ${i % 2 ? "bg-white/[0.012]" : ""}`}>
                {/* líneas verticales de la grilla */}
                {marcas.map((mk, j) => (
                  <div key={j} style={{ left: mk.left }} className={`absolute top-0 bottom-0 border-l ${mk.finDia ? "border-white/[0.07]" : "border-white/[0.03]"}`} />
                ))}
                {crear && crear.maquinaId === (m.id ?? null) && (
                  <div className="absolute top-1.5 bottom-1.5 rounded-md border-2 border-dashed border-slate-400 bg-slate-400/15 pointer-events-none z-30 flex items-center justify-center" style={{ left: Math.min(crear.startH, crear.curH) * px, width: Math.max(Math.abs(crear.curH - crear.startH) * px, 2) }}>
                    {Math.abs(crear.curH - crear.startH) * px > 60 && <span className="text-[10px] font-bold text-slate-200 tabular-nums">{(Math.abs(crear.curH - crear.startH)).toFixed(1)} h</span>}
                  </div>
                )}
                {barras.map((b, k) => {
                  const esEvento = b.esEvento;
                  const color = esEvento ? tipoDe(b.a.tipo).c : COLOR[b.estado];
                  const cant = b.a.real ? b.a.real.buenas : b.a.cantidad;
                  const activo = drag?.id === b.a.id;
                  const activoR = resize?.id === b.a.id;
                  const extra = activo ? drag.dx : 0;
                  const resizable = b.movible && (esEvento || (b.esReal ? b.a.real?.buenas > 0 : Number(b.a.tiempo_pieza_seg) > 0));
                  const ancho = activoR ? Math.max(px * 0.25, b.width - 4 + resize.dx) : b.width - 4;
                  const liveDurH = ancho / px;
                  let barCount = cant;
                  let topResize = null;
                  if (activoR) {
                    if (resize.esReal) topResize = `${liveDurH.toFixed(1)} h · ${num(Math.max(1, Math.round(resize.buenas / liveDurH)))} u/h`;
                    else { barCount = cantDeDur(liveDurH, resize.tiempo); topResize = `≈ ${num(barCount)} u`; }
                  }
                  // Ritmo real (u/h) de una producción cargada con tiempo real guardado.
                  const uPorHora = b.esReal && b.a.dur_real_min ? Math.max(1, Math.round((b.a.real?.buenas || 0) / (b.a.dur_real_min / 60))) : null;
                  const activoAny = activo || activoR;
                  return (
                    <div
                      key={k}
                      data-barra="1"
                      onPointerDown={(e) => empezarDrag(e, b)}
                      onClick={() => { if (!b.movible) abrirDetalle(b); }}
                      style={{
                        left: b.left + 2 + extra, width: ancho, top: 5 + b.lane * LANE_H + (activo ? drag.dy : 0), height: LANE_H - 10,
                        background: esEvento ? `repeating-linear-gradient(45deg, ${color}2e 0 7px, ${color}12 7px 14px)` : `${color}22`,
                        borderColor: `${color}99`, borderLeft: `3px solid ${color}`, borderStyle: esEvento ? "dashed" : "solid",
                        touchAction: "none", zIndex: activoAny ? 40 : 1,
                        transform: activo ? "scale(1.05)" : "none",
                        boxShadow: activoAny ? `0 14px 30px -8px ${color}cc` : "none",
                        transition: activoAny ? "none" : "left 0.32s cubic-bezier(0.22,1,0.36,1), width 0.25s, transform 0.2s, box-shadow 0.2s",
                        cursor: b.movible ? (activo ? "grabbing" : "grab") : "pointer",
                      }}
                      className="group/barra absolute rounded-md border pl-1.5 pr-1 text-left hover:brightness-125 flex flex-col justify-center">
                      {esEvento ? (
                        <span className="flex items-center gap-1 text-[11px] font-bold text-zinc-200 leading-[1.15] truncate pointer-events-none"><Wrench size={11} className="shrink-0" /> {b.a.titulo}</span>
                      ) : (
                        <>
                          <span className="block text-[11px] font-semibold text-white leading-[1.15] truncate pointer-events-none">{sinSemi(b.a.semielaborado_nombre)}</span>
                          {ancho > 64 && <span className="block text-[10px] text-zinc-300/80 tabular-nums leading-none truncate mt-0.5 pointer-events-none">{num(barCount)} u{uPorHora ? ` · ${num(uPorHora)} u/h` : ""}</span>}
                        </>
                      )}
                      {activo && (
                        <span className="absolute -top-6 left-0 whitespace-nowrap rounded-md bg-black/90 border border-white/15 px-2 py-0.5 text-[10.5px] font-bold text-white tabular-nums pointer-events-none z-10">
                          {relojDe(drag.turno, Math.max(0, Math.min((TURNO[drag.turno][1] - TURNO[drag.turno][0]) * 60, Math.round((((drag.baseH + drag.dx / px) - dias.indexOf(drag.fecha) * 24 - TURNO[drag.turno][0]) * 60) / 15) * 15)))}
                        </span>
                      )}
                      {activoR && topResize && (
                        <span className="absolute -top-6 right-0 whitespace-nowrap rounded-md bg-black/90 border border-emerald-400/40 px-2 py-0.5 text-[10.5px] font-extrabold text-emerald-300 tabular-nums pointer-events-none z-10">
                          {topResize}
                        </span>
                      )}
                      {resizable && (
                        <span onPointerDown={(e) => empezarResize(e, b)} style={{ touchAction: "none" }}
                          title={b.esReal ? "Estirar hasta la hora real que terminó" : "Estirar para cambiar la cantidad"}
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
                  <h3 className="text-[16px] font-extrabold text-white leading-tight">Tiempo real de esta producción</h3>
                  <p className="text-[12px] text-zinc-500">La barra ocupa lo que tardó de verdad. No cambia la receta.</p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3.5 mb-4">
                <p className="text-[14px] font-bold text-white truncate">{confirmTiempo.nombre}</p>
                <p className="text-[13px] text-zinc-300 mt-1.5 tabular-nums">Se produjeron <b className="text-white">{num(confirmTiempo.buenas)} u</b> en <b className="text-white">{confirmTiempo.durH.toFixed(1)} h</b></p>
                <p className="mt-2 text-[22px] font-extrabold text-emerald-300 tabular-nums leading-none">{num(confirmTiempo.porHora)} <span className="text-[14px] font-bold text-emerald-300/80">u/h</span></p>
                <p className="text-[11px] text-zinc-500 mt-1.5">Ritmo real de esta producción (p. ej. operario nuevo).</p>
              </div>
              <div className="flex gap-2">
                <Boton variante="suave" onClick={() => setConfirmTiempo(null)} className="flex-1">No</Boton>
                <Boton variante="naranja" onClick={aplicarTiempoReal} disabled={guardando} className="flex-1">Guardar tiempo real</Boton>
              </div>
              <button onClick={aplicarTiempo} disabled={guardando} className="w-full mt-2 text-[12px] font-semibold text-zinc-500 hover:text-zinc-300 cursor-pointer transition-colors">
                o usar este ritmo como estándar de la receta ({confirmTiempo.seg} s/u)
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Panel de detalle del Gantt: ajustar inicio, duración, posición y quitar. */}
      <AnimatePresence>
        {detalle && (() => {
          const bar = detalle.bar;
          const tiempo = Number(bar.a.tiempo_pieza_seg) || 0;
          const buenas = bar.a.real?.buenas || 0;
          const col = COLOR[bar.estado];
          const puedeDur = bar.esEvento || (bar.esReal ? buenas > 0 : tiempo > 0);
          const derivado = bar.esEvento ? null : bar.esReal
            ? (buenas > 0 ? `${num(Math.max(1, Math.round(buenas / detalle.durH)))} u/h` : null)
            : (tiempo > 0 ? `${num(Math.max(1, Math.round((detalle.durH * 3600) / tiempo)))} u` : null);
          const btnStep = "w-9 h-9 grid place-items-center rounded-xl bg-white/[0.06] border border-white/[0.08] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-40 cursor-pointer transition-colors";
          return (
            <motion.div className="fixed inset-0 z-[60] flex justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <motion.div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setDetalle(null)} />
              <motion.div initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 36 }}
                className="relative h-full w-full max-w-[380px] bg-[#111114] border-l border-white/[0.08] shadow-[0_0_80px_rgba(0,0,0,0.6)] flex flex-col">
                <div className="flex items-start gap-3 p-5 border-b border-white/[0.07]">
                  <span className="mt-1 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: col, boxShadow: `0 0 10px ${col}` }} />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[16px] font-extrabold text-white leading-tight">{bar.esEvento ? (detalle.titulo || "Evento") : sinSemi(bar.a.semielaborado_nombre)}</h3>
                    <p className="text-[12px] text-zinc-500 mt-0.5 truncate">{bar.esEvento ? "Evento de máquina" : ""}{bar.esEvento && (bar.a.maquina || "") ? " · " : ""}{bar.a.maquina || (bar.esEvento ? "" : "Sin máquina")}{!bar.esEvento && bar.a.operario ? ` · ${bar.a.operario}` : ""}</p>
                  </div>
                  <button onClick={() => setDetalle(null)} className="w-8 h-8 grid place-items-center rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.06] cursor-pointer"><X size={18} /></button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-3">
                  {bar.esEvento && (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-3 space-y-2.5">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-500 mb-1.5">Motivo</p>
                        <input value={detalle.titulo} onChange={(e) => setDetalle((d) => ({ ...d, titulo: e.target.value }))} placeholder="Reparación, parada…" className="w-full bg-transparent text-[15px] font-bold text-white placeholder:text-zinc-600 focus:outline-none" />
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {TIPOS.map((t) => (
                          <button key={t.id} onClick={() => setDetalle((d) => ({ ...d, tipo: t.id }))}
                            className={`rounded-lg px-1 py-1.5 text-[10.5px] font-bold leading-tight cursor-pointer transition-colors border ${detalle.tipo === t.id ? "text-black border-transparent" : "text-zinc-300 border-white/[0.08] bg-white/[0.03]"}`}
                            style={detalle.tipo === t.id ? { background: t.c } : undefined}>{t.label.replace(" de máquina", "").replace("Cambio de ", "Cambio ")}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-500 flex items-center gap-1.5"><Clock size={12} /> Inicio</p>
                      <p className="text-[19px] font-extrabold text-white tabular-nums mt-0.5">{relojDe(bar.turno, detalle.inicioMin)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button className={btnStep} onClick={() => setDetalle((d) => ({ ...d, inicioMin: Math.max(0, d.inicioMin - 15) }))}><Minus size={16} /></button>
                      <button className={btnStep} onClick={() => setDetalle((d) => ({ ...d, inicioMin: Math.min(720, d.inicioMin + 15) }))}><Plus size={16} /></button>
                    </div>
                  </div>

                  {puedeDur && (
                    <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">Duración</p>
                        <p className="text-[15px] font-extrabold text-white tabular-nums mt-0.5">{detalle.durH.toFixed(2)} h <span className="text-[12px] font-medium text-zinc-500">· termina {relojDe(bar.turno, detalle.inicioMin + detalle.durH * 60)}</span></p>
                        {derivado && <p className="text-[12px] font-bold text-emerald-300 mt-0.5">→ {bar.esReal ? `ritmo ${derivado}` : `${derivado} a producir`}</p>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button className={btnStep} onClick={() => setDetalle((d) => ({ ...d, durH: Math.max(0.25, +(d.durH - 0.25).toFixed(2)) }))}><Minus size={16} /></button>
                        <button className={btnStep} onClick={() => setDetalle((d) => ({ ...d, durH: +(d.durH + 0.25).toFixed(2) }))}><Plus size={16} /></button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-3">
                    <div><p className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">Posición</p><p className="text-[12px] text-zinc-500 mt-0.5">Subí o bajá la barra</p></div>
                    <div className="flex items-center gap-1.5">
                      <button className={btnStep} onClick={() => moverCarril(-1)} disabled={guardando}><ChevronUp size={16} /></button>
                      <button className={btnStep} onClick={() => moverCarril(1)} disabled={guardando}><ChevronDown size={16} /></button>
                    </div>
                  </div>

                  {detalle.confirmarBorrar && (
                    <p className="text-[12.5px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">Esta producción ya tiene carga: al quitarla se borra también lo cargado (stock y métricas). Tocá “Borrar igual” para confirmar.</p>
                  )}
                </div>

                <div className="flex items-center gap-2 p-4 border-t border-white/[0.07]">
                  <button onClick={() => quitarDetalle(!!detalle.confirmarBorrar)} disabled={guardando}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-[13px] font-bold text-rose-300 bg-rose-500/10 border border-rose-500/25 hover:bg-rose-500/20 cursor-pointer transition-colors">
                    <Trash2 size={15} /> {detalle.confirmarBorrar ? "Borrar igual" : "Quitar"}
                  </button>
                  <div className="flex-1" />
                  <Boton variante="suave" onClick={() => setDetalle(null)}>Cerrar</Boton>
                  <Boton variante="naranja" onClick={guardarDetalle} disabled={guardando}>Guardar</Boton>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Formulario de nuevo evento de máquina */}
      <AnimatePresence>
        {nuevoEvento && (
          <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setNuevoEvento(null)} />
            <motion.div initial={{ scale: 0.92, y: 12, opacity: 0 }} animate={{ scale: 1, y: 0, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} transition={{ type: "spring", stiffness: 440, damping: 34 }}
              className="relative w-full max-w-sm rounded-3xl border border-white/[0.1] bg-[#141418] p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
              <div className="flex items-center gap-3 mb-4">
                <span className="w-11 h-11 rounded-2xl grid place-items-center bg-slate-400/15 text-slate-300"><Wrench size={20} /></span>
                <div><h3 className="text-[16px] font-extrabold text-white leading-tight">Nuevo evento</h3><p className="text-[12px] text-zinc-500">Parada, reparación o mantenimiento.</p></div>
              </div>
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {TIPOS.map((t) => (
                    <button key={t.id} onClick={() => setNuevoEvento((v) => ({ ...v, tipo: t.id }))}
                      className={`rounded-xl px-1 py-2 text-[11px] font-bold leading-tight cursor-pointer transition-colors border ${nuevoEvento.tipo === t.id ? "text-black border-transparent" : "text-zinc-300 border-white/[0.08] bg-white/[0.04]"}`}
                      style={nuevoEvento.tipo === t.id ? { background: t.c } : undefined}>{t.label.replace(" de máquina", "").replace("Cambio de ", "Cambio ")}</button>
                  ))}
                </div>
                <input autoFocus value={nuevoEvento.titulo} onChange={(e) => setNuevoEvento((v) => ({ ...v, titulo: e.target.value }))} placeholder={tipoDe(nuevoEvento.tipo).label} className="w-full min-h-[46px] rounded-2xl bg-[#17171c] border border-white/[0.1] px-3.5 text-[15px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#FF5A00]/60" />
                <div className="grid grid-cols-2 gap-2.5">
                  <select value={nuevoEvento.maquina_id ?? ""} onChange={(e) => setNuevoEvento((v) => ({ ...v, maquina_id: e.target.value ? Number(e.target.value) : null }))} className="min-h-[46px] rounded-2xl bg-[#17171c] border border-white/[0.1] px-3 text-[14px] font-semibold text-white focus:outline-none cursor-pointer">
                    {maquinas.filter((m) => m.activa).map((m) => <option key={m.id} value={m.id} className="bg-[#141418]">{m.nombre}</option>)}
                  </select>
                  <select value={nuevoEvento.fecha} onChange={(e) => setNuevoEvento((v) => ({ ...v, fecha: e.target.value }))} className="min-h-[46px] rounded-2xl bg-[#17171c] border border-white/[0.1] px-3 text-[14px] font-semibold text-white focus:outline-none cursor-pointer capitalize">
                    {dias.map((d) => <option key={d} value={d} className="bg-[#141418]">{nombreDia(d)} {diaMes(d)}</option>)}
                  </select>
                </div>
                <div className="flex rounded-2xl border border-white/[0.1] bg-white/[0.04] p-1">
                  {["DIA", "NOCHE"].map((t) => (
                    <button key={t} onClick={() => setNuevoEvento((v) => ({ ...v, turno: t }))} className={`flex-1 min-h-[38px] rounded-xl text-[13px] font-bold cursor-pointer transition-colors ${nuevoEvento.turno === t ? "bg-[#FF5A00] text-black" : "text-zinc-400"}`}>{t === "DIA" ? "Día" : "Noche"}</button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3 py-2">
                    <div><p className="text-[10px] font-bold uppercase text-zinc-500">Inicio</p><p className="text-[16px] font-extrabold text-white tabular-nums">{relojDe(nuevoEvento.turno, nuevoEvento.inicio_min)}</p></div>
                    <div className="flex gap-1">
                      <button onClick={() => setNuevoEvento((v) => ({ ...v, inicio_min: Math.max(0, v.inicio_min - 15) }))} className="w-8 h-8 grid place-items-center rounded-lg bg-white/[0.06] border border-white/[0.08] text-zinc-200 cursor-pointer"><Minus size={14} /></button>
                      <button onClick={() => setNuevoEvento((v) => ({ ...v, inicio_min: Math.min(720, v.inicio_min + 15) }))} className="w-8 h-8 grid place-items-center rounded-lg bg-white/[0.06] border border-white/[0.08] text-zinc-200 cursor-pointer"><Plus size={14} /></button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3 py-2">
                    <div><p className="text-[10px] font-bold uppercase text-zinc-500">Dura</p><p className="text-[16px] font-extrabold text-white tabular-nums">{(nuevoEvento.dur_min / 60).toFixed(2)} h</p></div>
                    <div className="flex gap-1">
                      <button onClick={() => setNuevoEvento((v) => ({ ...v, dur_min: Math.max(15, v.dur_min - 15) }))} className="w-8 h-8 grid place-items-center rounded-lg bg-white/[0.06] border border-white/[0.08] text-zinc-200 cursor-pointer"><Minus size={14} /></button>
                      <button onClick={() => setNuevoEvento((v) => ({ ...v, dur_min: v.dur_min + 15 }))} className="w-8 h-8 grid place-items-center rounded-lg bg-white/[0.06] border border-white/[0.08] text-zinc-200 cursor-pointer"><Plus size={14} /></button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex gap-2 mt-4">
                <Boton variante="suave" onClick={() => setNuevoEvento(null)} className="flex-1">Cancelar</Boton>
                <Boton variante="naranja" icono={Wrench} onClick={crearEvento} disabled={guardando} className="flex-1">Agregar</Boton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Popup flotante al arrastrar sobre un espacio vacío (estilo menú contextual) */}
      <AnimatePresence>
        {popup && (
          <>
            <div className="fixed inset-0 z-[55]" onPointerDown={() => setPopup(null)} />
            <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              style={{ left: popup.x, top: popup.y }} className="fixed z-[56] w-[288px] rounded-2xl border border-white/[0.12] bg-[#17171c] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 px-1 mb-2 flex items-center gap-1.5"><Wrench size={12} /> Generar evento</p>
              <div className="grid grid-cols-3 gap-1.5 mb-2">
                {TIPOS.map((t) => (
                  <button key={t.id} onClick={() => setPopup((p) => ({ ...p, tipo: t.id }))}
                    className={`rounded-lg px-1 py-2 text-[11px] font-bold leading-tight cursor-pointer transition-colors border ${popup.tipo === t.id ? "text-black border-transparent" : "text-zinc-300 border-white/[0.08] bg-white/[0.04]"}`}
                    style={popup.tipo === t.id ? { background: t.c } : undefined}>{t.label.replace(" de máquina", "").replace("Cambio de ", "Cambio ")}</button>
                ))}
              </div>
              <input autoFocus value={popup.titulo} onChange={(e) => setPopup((p) => ({ ...p, titulo: e.target.value }))} placeholder={tipoDe(popup.tipo).label} className="w-full min-h-[40px] rounded-xl bg-[#111114] border border-white/[0.1] px-3 text-[14px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#FF5A00]/60 mb-2" />
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div className="flex items-center justify-between rounded-xl bg-white/[0.04] border border-white/[0.07] pl-2.5 pr-1 py-1.5">
                  <div><p className="text-[9px] font-bold uppercase text-zinc-500">Inicio</p><p className="text-[14px] font-extrabold text-white tabular-nums">{relojDe(popup.turno, popup.inicio_min)}</p></div>
                  <div className="flex flex-col gap-0.5">
                    <button onClick={() => setPopup((p) => ({ ...p, inicio_min: Math.min(720, p.inicio_min + 15), dur_min: Math.max(15, p.dur_min - 15) }))} className="w-6 h-5 grid place-items-center rounded bg-white/[0.06] text-zinc-300 cursor-pointer"><Plus size={11} /></button>
                    <button onClick={() => setPopup((p) => ({ ...p, inicio_min: Math.max(0, p.inicio_min - 15), dur_min: p.dur_min + 15 }))} className="w-6 h-5 grid place-items-center rounded bg-white/[0.06] text-zinc-300 cursor-pointer"><Minus size={11} /></button>
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-white/[0.04] border border-white/[0.07] pl-2.5 pr-1 py-1.5">
                  <div><p className="text-[9px] font-bold uppercase text-zinc-500">Fin</p><p className="text-[14px] font-extrabold text-white tabular-nums">{relojDe(popup.turno, popup.inicio_min + popup.dur_min)}</p></div>
                  <div className="flex flex-col gap-0.5">
                    <button onClick={() => setPopup((p) => ({ ...p, dur_min: p.dur_min + 15 }))} className="w-6 h-5 grid place-items-center rounded bg-white/[0.06] text-zinc-300 cursor-pointer"><Plus size={11} /></button>
                    <button onClick={() => setPopup((p) => ({ ...p, dur_min: Math.max(15, p.dur_min - 15) }))} className="w-6 h-5 grid place-items-center rounded bg-white/[0.06] text-zinc-300 cursor-pointer"><Minus size={11} /></button>
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setPopup(null)} className="flex-1 min-h-[38px] rounded-xl text-[13px] font-bold text-zinc-300 bg-white/[0.05] border border-white/[0.08] hover:bg-white/[0.1] cursor-pointer transition-colors">Cancelar</button>
                <button onClick={crearDesdePopup} disabled={guardando} className="flex-1 min-h-[38px] rounded-xl text-[13px] font-extrabold text-black bg-[#FF5A00] hover:brightness-110 disabled:opacity-60 cursor-pointer transition-all">Generar</button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
