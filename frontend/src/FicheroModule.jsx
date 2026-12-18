import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import {
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  FileText,
  ArrowUp,
  ArrowDown,
  Calendar as CalendarIcon,
  Table as TableIcon,
  Sun,
  Moon,
  Users,
  Download,
  X,
  Tag,
  Globe,
  CheckSquare,
  Square,
  Sliders,
  Clock,
  StickyNote,
} from "lucide-react";

import FichadasDelDia from "./asistencia/FichadasDelDia";
import { esAdminLocal, puedeVerLegajo } from "./asistencia/esAdmin";
import CierreQuincena from "./asistencia/CierreQuincena";
import HistorialCambios from "./asistencia/HistorialCambios";
import { leerIrAsistencia, consumirIrAlDia } from "./asistencia/irAlDia";
import {
  FACTORES,
  HORAS_MENSUALES,
  esMensual,
  evaluarIngreso,
  jornadaNormalDe,
  liquidarTurnoMinutos,
  PRESENTISMO,
  valorHoraOrdinaria,
} from "./liquidacionTurno";
import Legajo from "./legajo/Legajo";
import LiquidacionChat from "./asistencia/LiquidacionChat";
const API_BASE_URL = import.meta.env?.VITE_API_URL || "";
const getApiUrl = (path) =>
  `${API_BASE_URL}${path.startsWith("/") ? path : "/" + path}`;

// Elige automáticamente la escala del mes actual. Si no hay escala de este mes,
// toma la más reciente anterior; si todas son futuras, la más próxima.
function elegirPeriodoActual(periodos) {
  const cods = (periodos || []).map((p) => p.periodo).filter(Boolean);
  if (!cods.length) return "";
  const hoy = new Date();
  const actual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
  if (cods.includes(actual)) return actual;
  const previos = cods.filter((c) => c <= actual).sort();
  if (previos.length) return previos[previos.length - 1];
  return [...cods].sort()[0];
}

export default function FicheroModule() {
  const [fichadas, setFichadas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [sincronizandoWeb, setSincronizandoWeb] = useState(false);

  // Vistas: 'tabla' | 'calendario'
  const [vista, setVista] = useState("calendario");

  // Filtros de tabla
  const [busqueda, setBusqueda] = useState("");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");
  const [filtroTipo, setFiltroTipo] = useState("TODOS");

  // Ordenamiento de tabla
  const [columnaOrden, setColumnaOrden] = useState("fecha_hora");
  const [direccionOrden, setDireccionOrden] = useState("desc");

  // Paginación dinámica
  const [paginaActual, setPaginaActual] = useState(1);
  const [itemsPorPagina, setItemsPorPagina] = useState(10);
  const tableContainerRef = useRef(null);

  // Escala UOYEP dinámica
  const [periodosUOYEP, setPeriodosUOYEP] = useState([]);
  const [categoriasUOYEP, setCategoriasUOYEP] = useState([]);
  const [valoresUOYEP, setValoresUOYEP] = useState([]);
  const [asignaciones, setAsignaciones] = useState({});
  const [periodoEscalaActivo, setPeriodoEscalaActivo] = useState("");
  const [modalCategoriasAbierto, setModalCategoriasAbierto] = useState(false);
  const [legajoAbierto, setLegajoAbierto] = useState(false);

  // Feriados globales { [fechaISO]: boolean }
  const [feriadosGlobales, setFeriadosGlobales] = useState({});
  // Ajustes particulares { [nombre_fechaISO]: { horaInicio, horasNormales, todasExtra } }
  const [ajustesDias, setAjustesDias] = useState({});
  // Justificaciones del operario del mes: { [fechaISO]: { texto, autor_nombre, creado_en } }
  const [justificaciones, setJustificaciones] = useState({});
  const [justifVersion, setJustifVersion] = useState(0);

  // Modal de configuración de día
  const [diaConfigurando, setDiaConfigurando] = useState(null);
  const [formFeriado, setFormFeriado] = useState(false);
  const [formHoraInicio, setFormHoraInicio] = useState("");
  const [formTipoHoras, setFormTipoHoras] = useState("ESTANDAR");
  const [formHsNormalesPersonalizadas, setFormHsNormalesPersonalizadas] =
    useState(9);

  // Calendario y Días Tildados para Extras
  // Si se llegó desde un aviso (Lía) o desde el cierre de quincena, arranca en ese operario y mes y abre el día.
  const [irAlDia, setIrAlDia] = useState(leerIrAsistencia);
  const [configCargada, setConfigCargada] = useState(false);
  const [modalCierre, setModalCierre] = useState(false);
  const [modalHistorial, setModalHistorial] = useState(false);
  const [operarioSeleccionado, setOperarioSeleccionado] = useState(() => irAlDia?.operario || null);
  const [mesCalendario, setMesCalendario] = useState(() => {
    const hoy = irAlDia ? new Date(`${irAlDia.fecha}T12:00:00`) : new Date();
    return { anio: hoy.getFullYear(), mes: hoy.getMonth() };
  });
  const [diasTildadosExtras, setDiasTildadosExtras] = useState({});

  // Exportación
  const [menuExportarAbierto, setMenuExportarAbierto] = useState(false);
  const [modalVariosAbierto, setModalVariosAbierto] = useState(false);
  const [operariosSeleccionadosModal, setOperariosSeleccionadosModal] =
    useState([]);
  const [mesExportMulti, setMesExportMulti] = useState(() => {
    const hoy = new Date();
    return { anio: hoy.getFullYear(), mes: hoy.getMonth() };
  });
  const [imprimiendoLote, setImprimiendoLote] = useState(false);
  const [mostrarOperariosMobile, setMostrarOperariosMobile] = useState(false);

  // Fecha actual de referencia en formato ISO (YYYY-MM-DD)
  const hoyISO = useMemo(() => {
    const d = new Date();
    const anio = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, "0");
    const dia = String(d.getDate()).padStart(2, "0");
    return `${anio}-${mes}-${dia}`;
  }, []);

  const NOMBRES_MESES = useMemo(
    () => [
      "ENERO",
      "FEBRERO",
      "MARZO",
      "ABRIL",
      "MAYO",
      "JUNIO",
      "JULIO",
      "AGOSTO",
      "SEPTIEMBRE",
      "OCTUBRE",
      "NOVIEMBRE",
      "DICIEMBRE",
    ],
    [],
  );

  const cambiarMes = (incremento) => {
    setMesCalendario((prev) => {
      let nuevoMes = prev.mes + incremento;
      let nuevoAnio = prev.anio;
      if (nuevoMes > 11) {
        nuevoMes = 0;
        nuevoAnio += 1;
      } else if (nuevoMes < 0) {
        nuevoMes = 11;
        nuevoAnio -= 1;
      }
      return { anio: nuevoAnio, mes: nuevoMes };
    });
  };

  const cargarConfiguracionDias = useCallback(async () => {
    try {
      const res = await fetch(getApiUrl("/api/fichero/configuracion-dias"));
      if (res.ok) {
        const data = await res.json();
        const mapFeriados = {};
        (data.feriados || []).forEach((f) => {
          mapFeriados[f.fecha] = true;
        });
        setFeriadosGlobales(mapFeriados);

        const mapAjustes = {};
        (data.ajustes || []).forEach((a) => {
          mapAjustes[`${a.nombre_operario}_${a.fecha}`] = {
            horaInicio: a.hora_inicio_pactada || "",
            horasNormales: parseFloat(a.horas_normales) || 9,
            todasExtra: !!a.todas_extra,
          };
        });
        setAjustesDias(mapAjustes);
      }
    } catch (err) {
      console.error("Error cargando configuración de días:", err);
    } finally {
      setConfigCargada(true);
    }
  }, []);

  const cargarEscalaUOYEP = useCallback(async () => {
    try {
      const res = await fetch(getApiUrl("/api/fichero/escala-uoyep"));
      if (res.ok) {
        const data = await res.json();
        setPeriodosUOYEP(data.periodos || []);
        setCategoriasUOYEP(data.categorias || []);
        setValoresUOYEP(data.valores || []);

        const mapaAsig = {};
        (data.asignaciones || []).forEach((a) => {
          mapaAsig[a.nombre_operario] = a.categoria_codigo;
        });
        setAsignaciones(mapaAsig);

        if (data.periodos && data.periodos.length > 0) {
          // Default automático: el mes actual (se puede cambiar a mano después).
          setPeriodoEscalaActivo((prev) => prev || elegirPeriodoActual(data.periodos));
        }
      }
    } catch (err) {
      console.error("Error cargando escala UOYEP:", err);
    }
  }, []);

  const sincronizarConWebUOYEP = async () => {
    setSincronizandoWeb(true);
    try {
      const res = await fetch(getApiUrl("/api/fichero/sincronizar-uoyep"), {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok) {
        await cargarEscalaUOYEP();
      } else {
        alert(data.error || "No se pudo sincronizar con la web de UOYEP");
      }
    } catch (err) {
      alert("Error de conexión al sincronizar con UOYEP");
    } finally {
      setSincronizandoWeb(false);
    }
  };

  const cargarFichadas = useCallback(async (silencioso = false) => {
    if (!silencioso) setLoading(true);
    setIsSyncing(true);

    try {
      const res = await fetch(getApiUrl("/api/fichero/historial"));
      if (res.ok) {
        const registros = await res.json();
        setFichadas(registros);
      }
    } catch (err) {
      console.error("Error obteniendo fichadas:", err);
    } finally {
      setLoading(false);
      setTimeout(() => setIsSyncing(false), 400);
    }
  }, []);

  useEffect(() => {
    cargarFichadas(false);
    cargarEscalaUOYEP();
    cargarConfiguracionDias();
  }, [cargarFichadas, cargarEscalaUOYEP, cargarConfiguracionDias]);

  // Justificaciones del operario del mes visible (de todos los autores), para marcarlas en el calendario.
  useEffect(() => {
    if (!operarioSeleccionado) return undefined;
    let vivo = true;
    const { anio, mes } = mesCalendario;
    const mm = String(mes + 1).padStart(2, "0");
    const finMes = new Date(anio, mes + 1, 0).getDate();
    const desde = `${anio}-${mm}-01`;
    const hasta = `${anio}-${mm}-${String(finMes).padStart(2, "0")}`;
    fetch(getApiUrl(`/api/fichero/justificaciones?operario=${encodeURIComponent(operarioSeleccionado)}&desde=${desde}&hasta=${hasta}`))
      .then((r) => (r.ok ? r.json() : []))
      .then((lista) => {
        if (!vivo) return;
        const mapa = {};
        for (const j of lista || []) if (!mapa[j.fecha]) mapa[j.fecha] = j;
        setJustificaciones(mapa);
      })
      .catch(() => {});
    return () => { vivo = false; };
  }, [operarioSeleccionado, mesCalendario, justifVersion]);

  const formatearFechaHora = (fechaString) => {
    const d = new Date(fechaString);
    const anio = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, "0");
    const dia = String(d.getDate()).padStart(2, "0");
    const fechaISO = `${anio}-${mes}-${dia}`;
    const fechaVisual = `${dia}/${mes}/${anio}`;

    const horaNum = d.getHours();
    const hora = String(horaNum).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    const seg = String(d.getSeconds()).padStart(2, "0");
    const horaVisual = `${hora}:${min}:${seg}`;

    return {
      fechaISO,
      fechaVisual,
      horaVisual,
      horaNum,
      minNum: d.getMinutes(),
      timestamp: d.getTime(),
    };
  };

  useEffect(() => {
    if (vista !== "tabla" || !tableContainerRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        const alturaDisponible = entry.contentRect.height;
        const alturaCabecera = 40;
        const alturaFila = 49;
        const espacioParaFilas = alturaDisponible - alturaCabecera;
        const filasCalculadas = Math.max(
          1,
          Math.floor(espacioParaFilas / alturaFila),
        );
        setItemsPorPagina(filasCalculadas);
      }
    });

    observer.observe(tableContainerRef.current);
    return () => observer.disconnect();
  }, [vista]);

  useEffect(() => {
    setPaginaActual(1);
  }, [busqueda, filtroTipo, fechaDesde, fechaHasta, itemsPorPagina]);

  const fichadasSinRebotes = useMemo(() => {
    const ordenadas = [...fichadas].sort(
      (a, b) =>
        new Date(a.fecha_hora).getTime() - new Date(b.fecha_hora).getTime(),
    );

    const filtradas = [];
    const ultimaMarca = new Map();

    for (const f of ordenadas) {
      const tActual = new Date(f.fecha_hora).getTime();
      const clave = `${f.empleado_id || f.nombre}`;
      const tPrevio = ultimaMarca.get(clave);

      if (tPrevio && tActual - tPrevio < 180000) continue; // mismo toque (3 min), cualquier tipo

      ultimaMarca.set(clave, tActual);
      filtradas.push(f);
    }
    return filtradas;
  }, [fichadas]);

  const mesesDisponibles = useMemo(() => {
    const mapa = new Map();
    fichadasSinRebotes.forEach((f) => {
      if (!f.fecha_hora) return;
      const d = new Date(f.fecha_hora);
      if (!isNaN(d.getTime())) {
        const anio = d.getFullYear();
        const mes = d.getMonth();
        const clave = `${anio}-${mes}`;
        if (!mapa.has(clave)) {
          mapa.set(clave, {
            anio,
            mes,
            label: `${NOMBRES_MESES[mes]} ${anio}`,
          });
        }
      }
    });

    if (mapa.size === 0) {
      const hoy = new Date();
      return [
        {
          anio: hoy.getFullYear(),
          mes: hoy.getMonth(),
          label: `${NOMBRES_MESES[hoy.getMonth()]} ${hoy.getFullYear()}`,
        },
      ];
    }

    return Array.from(mapa.values()).sort((a, b) => {
      if (a.anio !== b.anio) return b.anio - a.anio;
      return b.mes - a.mes;
    });
  }, [fichadasSinRebotes, NOMBRES_MESES]);

  const listaOperarios = useMemo(() => {
    const mapa = new Map();
    fichadasSinRebotes.forEach((f) => {
      if (f.nombre && !mapa.has(f.nombre)) {
        mapa.set(f.nombre, { nombre: f.nombre });
      }
    });
    return Array.from(mapa.values());
  }, [fichadasSinRebotes]);

  useEffect(() => {
    if (listaOperarios.length > 0 && !operarioSeleccionado) {
      setOperarioSeleccionado(listaOperarios[0].nombre);
    }
  }, [listaOperarios, operarioSeleccionado]);

  const mapaValoresPeriodoActivo = useMemo(() => {
    const mapa = {};
    valoresUOYEP
      .filter((v) => v.periodo === periodoEscalaActivo)
      .forEach((v) => {
        mapa[v.categoria_codigo] = parseFloat(v.valor_hora) || 0;
      });
    return mapa;
  }, [valoresUOYEP, periodoEscalaActivo]);

  const calcularHorasDelTurno = useCallback(
    (dEnt, dSal, _esNoche, _esSiguienteDia, fechaISO, nombreOp) => {
      const esFeriado = !!feriadosGlobales[fechaISO];
      const claveAjuste = `${nombreOp}_${fechaISO}`;
      const ajuste = ajustesDias[claveAjuste] || null;

      // Mismo motor que usa Connie (ver liquidacionTurno.js).
      const liq = liquidarTurnoMinutos({
        entradaTs: dEnt.getTime(),
        salidaTs: dSal.getTime(),
        esFeriado: (f) => !!feriadosGlobales[f],
        // Un ajuste guardado como "estándar" (9) no pisa la jornada de la categoría.
        ajuste: ajuste && ajuste.horasNormales === 9 && !ajuste.todasExtra ? { ...ajuste, horasNormales: null } : ajuste,
        jornadaHoras: jornadaNormalDe(asignaciones[nombreOp]), // Nivel_1 a Nivel_5: 8 hs
      });
      const hs = (cat) => (liq.min[cat] || 0) / 60;

      const horasNormales = hs("normal_diurna") + hs("normal_nocturna");
      const horasExtras50Diurnas = hs("extra50_diurna");
      const horasExtras50Nocturnas = hs("extra50_nocturna");
      const horasExtras100Diurnas = hs("extra100_diurna");
      const horasExtras100Nocturnas = hs("extra100_nocturna");
      const horasExtrasDiurnas = horasExtras50Diurnas + horasExtras100Diurnas;
      const horasExtrasNocturnas =
        horasExtras50Nocturnas + horasExtras100Nocturnas;

      return {
        horasNormales,
        horasNormalesNocturnas: hs("normal_nocturna"),
        horasExtras50Diurnas,
        horasExtras50Nocturnas,
        horasExtras100Diurnas,
        horasExtras100Nocturnas,
        horasExtrasDiurnas,
        horasExtrasNocturnas,
        horasTotalesTurno: liq.totalMin / 60,
        ingresoComputado: new Date(liq.inicioTs).toTimeString().slice(0, 5),
        egresoComputado: new Date(liq.finTs).toTimeString().slice(0, 5),
        esFeriado,
        tieneAjuste: !!ajuste,
      };
    },
    [feriadosGlobales, ajustesDias, asignaciones],
  );

  const calcularDatosCalendario = useCallback(
    (nombreOp, fichadasList) => {
      if (!nombreOp) return {};

      const fichadasDelOperario = fichadasList
        .filter((f) => f.nombre === nombreOp)
        .sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));

      const mapaDias = {};
      let entradaPendiente = null;

      fichadasDelOperario.forEach((f) => {
        const { fechaISO, horaVisual, horaNum, timestamp } = formatearFechaHora(
          f.fecha_hora,
        );
        const horaCorta = horaVisual.slice(0, 5);

        if (!mapaDias[fechaISO]) {
          mapaDias[fechaISO] = {
            ingreso: null,
            egreso: null,
            esNoche: false,
            esSiguienteDia: false,
            horasNormales: 0,
            horasExtrasDiurnas: 0,
            horasExtrasNocturnas: 0,
            horasTotalesTurno: 0,
            esFeriado: !!feriadosGlobales[fechaISO],
            tieneAjuste: !!ajustesDias[`${nombreOp}_${fechaISO}`],
          };
        }

        if (f.tipo === "ENTRADA") {
          if (
            entradaPendiente &&
            timestamp - entradaPendiente.timestamp > 1 * 60 * 60 * 1000 &&
            timestamp - entradaPendiente.timestamp <= 18 * 60 * 60 * 1000
          ) {
            const fechaEntrada = entradaPendiente.fechaISO;
            mapaDias[fechaEntrada].egreso = horaCorta;
            if (fechaEntrada !== fechaISO) {
              mapaDias[fechaEntrada].esSiguienteDia = true;
            }

            const resultadoHoras = calcularHorasDelTurno(
              new Date(entradaPendiente.timestamp),
              new Date(timestamp),
              mapaDias[fechaEntrada].esNoche,
              mapaDias[fechaEntrada].esSiguienteDia,
              fechaEntrada,
              nombreOp,
            );

            Object.assign(mapaDias[fechaEntrada], resultadoHoras);
            entradaPendiente = null;
          } else {
            if (!mapaDias[fechaISO].ingreso) {
              mapaDias[fechaISO].ingreso = horaCorta;
              if (horaNum >= 18 || horaNum < 6)
                mapaDias[fechaISO].esNoche = true;
              entradaPendiente = { fechaISO, timestamp };
            }
          }
        } else if (f.tipo === "SALIDA") {
          if (
            entradaPendiente &&
            timestamp - entradaPendiente.timestamp <= 30 * 60 * 60 * 1000
          ) {
            const fechaEntrada = entradaPendiente.fechaISO;
            mapaDias[fechaEntrada].egreso = horaCorta;
            if (fechaEntrada !== fechaISO) {
              mapaDias[fechaEntrada].esSiguienteDia = true;
            }

            const resultadoHoras = calcularHorasDelTurno(
              new Date(entradaPendiente.timestamp),
              new Date(timestamp),
              mapaDias[fechaEntrada].esNoche,
              mapaDias[fechaEntrada].esSiguienteDia,
              fechaEntrada,
              nombreOp,
            );

            Object.assign(mapaDias[fechaEntrada], resultadoHoras);
            entradaPendiente = null;
          } else {
            if (!mapaDias[fechaISO].egreso) {
              mapaDias[fechaISO].egreso = horaCorta;
            }
          }
        }
      });

      return mapaDias;
    },
    [calcularHorasDelTurno, feriadosGlobales, ajustesDias],
  );

  const datosCalendarioOperario = useMemo(() => {
    return calcularDatosCalendario(operarioSeleccionado, fichadasSinRebotes);
  }, [operarioSeleccionado, fichadasSinRebotes, calcularDatosCalendario]);

  const generarCeldasMes = useCallback(
    (anio, mes, mapaDatos) => {
      const primerDiaMes = new Date(anio, mes, 1);
      const totalDias = new Date(anio, mes + 1, 0).getDate();

      let diaSemanaInicio = primerDiaMes.getDay() - 1;
      if (diaSemanaInicio === -1) diaSemanaInicio = 6;

      const celdas = [];
      for (let i = 0; i < diaSemanaInicio; i++) celdas.push(null);

      for (let d = 1; d <= totalDias; d++) {
        const diaNum = String(d).padStart(2, "0");
        const mesNum = String(mes + 1).padStart(2, "0");
        const fechaISO = `${anio}-${mesNum}-${diaNum}`;

        celdas.push({
          numero: d,
          fechaISO,
          data:
            (mapaDatos && mapaDatos[fechaISO]) ||
            (feriadosGlobales[fechaISO] ? { esFeriado: true } : null),
        });
      }

      while (celdas.length % 7 !== 0) celdas.push(null);

      return { celdasMes: celdas, cantidadFilas: celdas.length / 7 };
    },
    [feriadosGlobales],
  );

  const { celdasMes, cantidadFilas } = useMemo(() => {
    return generarCeldasMes(
      mesCalendario.anio,
      mesCalendario.mes,
      datosCalendarioOperario,
    );
  }, [mesCalendario, datosCalendarioOperario, generarCeldasMes]);

  const alternarTildeDia = (fechaISO) => {
    const clave = `${operarioSeleccionado}_${fechaISO}`;
    setDiasTildadosExtras((prev) => ({
      ...prev,
      [clave]: !prev[clave],
    }));
  };

  // Un día cuenta como trabajado si tiene horas (normales o extra). El desglose suma las normales
  // de los días tildados, así que hay que tildar también los días sin extras (si no, sus normales
  // no entran: ej. un día de 9 hs justas quedaría afuera).
  const tieneHoras = (d) => ((d?.horasNormales || 0) + (d?.horasExtrasDiurnas || 0) + (d?.horasExtrasNocturnas || 0)) > 0;

  const tildarTodasExtras = (tildar = true) => {
    setDiasTildadosExtras((prev) => {
      const nuevo = { ...prev };
      celdasMes.forEach((celda) => {
        if (celda?.data && tieneHoras(celda.data)) nuevo[`${operarioSeleccionado}_${celda.fechaISO}`] = tildar;
      });
      return nuevo;
    });
  };

  // Tilda una quincena entera: parte 1 = días 1 al 15, parte 2 = del 16 al último del mes.
  // Toma todos los días trabajados del rango (con o sin extras). Deja la otra quincena como está,
  // para poder liquidar una quincena sin pisar la otra.
  const tildarQuincena = (parte) => {
    setDiasTildadosExtras((prev) => {
      const nuevo = { ...prev };
      celdasMes.forEach((celda) => {
        if (!celda?.data || !tieneHoras(celda.data)) return;
        const dia = Number(celda.fechaISO.slice(8, 10));
        const enRango = parte === 1 ? dia <= 15 : dia >= 16;
        if (enRango) nuevo[`${operarioSeleccionado}_${celda.fechaISO}`] = true;
      });
      return nuevo;
    });
  };

  // Fichadas del día abierto en el modal (más la madrugada siguiente, que es la salida del turno noche).
  const esAdminAsistencia = useMemo(() => esAdminLocal(), []);
  const puedeLegajo = useMemo(() => puedeVerLegajo(), []);
  const fichadasDelDiaConfig = useMemo(() => {
    if (!diaConfigurando || !operarioSeleccionado) return [];
    const dia = diaConfigurando.fechaISO;
    return fichadas
      .filter((f) => f.nombre === operarioSeleccionado)
      .map((f) => ({ f, t: formatearFechaHora(f.fecha_hora) }))
      .filter(({ t }) => t.fechaISO === dia || (t.fechaISO > dia && t.fechaISO <= new Date(new Date(`${dia}T12:00:00`).getTime() + 86400000).toISOString().slice(0, 10) && t.horaNum < 12))
      .sort((a, b) => a.t.timestamp - b.t.timestamp)
      .map(({ f, t }) => ({ id: f.id, tipo: f.tipo, hora: t.horaVisual.slice(0, 5), fechaISO: t.fechaISO, manual: f.metodo === "Manual", otroDia: t.fechaISO !== dia }));
  }, [diaConfigurando, operarioSeleccionado, fichadas]);

  // Abre el PDF con el detalle de horas extra (día por día, hora por hora) del operario seleccionado.
  // parte: undefined = mes completo, 1 = primera quincena, 2 = segunda quincena.
  const descargarDetalleExtras = async (parte) => {
    if (!operarioSeleccionado) return;
    const mes = `${mesCalendario.anio}-${String(mesCalendario.mes + 1).padStart(2, "0")}`;
    const q = parte ? `&quincena=${parte}` : "";
    try {
      const res = await fetch(getApiUrl(`/api/fichero/detalle-extras-pdf?operario=${encodeURIComponent(operarioSeleccionado)}&mes=${mes}${q}`));
      if (!res.ok) {
        let msg = "No se pudo generar el detalle de horas extra.";
        try { const j = await res.json(); if (j?.error) msg = j.error; } catch (_) { /* no era JSON */ }
        alert(msg);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (_) {
      alert("No se pudo generar el detalle de horas extra.");
    }
  };

  // Resumen de cómo se liquida el día abierto: desglose de horas y por qué hay horas al 100%.
  const resumenDiaConfig = useMemo(() => {
    if (!diaConfigurando) return null;
    const d = datosCalendarioOperario[diaConfigurando.fechaISO];
    if (!d || !(d.ingreso || d.egreso)) return null;
    const e50 = (d.horasExtras50Diurnas || 0) + (d.horasExtras50Nocturnas || 0);
    const e100 = (d.horasExtras100Diurnas || 0) + (d.horasExtras100Nocturnas || 0);
    const normales = d.horasNormales || 0;
    const total = d.horasTotalesTurno || normales + e50 + e100;
    // Motivos del 100%: feriado de hoy, feriado del día siguiente (turno que cruza), domingo, sábado desde 13:00.
    const motivos = [];
    if (e100 > 0) {
      const [a, m, dd] = diaConfigurando.fechaISO.split("-").map(Number);
      const hoy = new Date(a, m - 1, dd);
      const sig = new Date(a, m - 1, dd + 1);
      const isoSig = `${sig.getFullYear()}-${String(sig.getMonth() + 1).padStart(2, "0")}-${String(sig.getDate()).padStart(2, "0")}`;
      if (feriadosGlobales[diaConfigurando.fechaISO]) motivos.push("feriado de hoy");
      if (d.esSiguienteDia && feriadosGlobales[isoSig]) motivos.push(`feriado del ${sig.getDate()}`);
      if (hoy.getDay() === 0) motivos.push("domingo");
      if (hoy.getDay() === 6) motivos.push("sábado desde las 13:00");
      if (d.esSiguienteDia && sig.getDay() === 0) motivos.push("domingo (madrugada)");
    }
    return { normales, e50, e100, total, motivos };
  }, [diaConfigurando, datosCalendarioOperario, feriadosGlobales]);

  const abrirConfiguracionDia = (celda) => {
    if (!celda) return;
    const fechaISO = celda.fechaISO;
    const esFeriado = !!feriadosGlobales[fechaISO];
    const claveAjuste = `${operarioSeleccionado}_${fechaISO}`;
    const ajuste = ajustesDias[claveAjuste];

    setDiaConfigurando(celda);
    setFormFeriado(esFeriado);
    setFormHoraInicio(ajuste ? ajuste.horaInicio : "");

    if (ajuste && ajuste.todasExtra) {
      setFormTipoHoras("TODAS_EXTRA");
      setFormHsNormalesPersonalizadas(0);
    } else if (ajuste && ajuste.horasNormales !== 9) {
      setFormTipoHoras("PERSONALIZADO");
      setFormHsNormalesPersonalizadas(ajuste.horasNormales);
    } else {
      setFormTipoHoras("ESTANDAR");
      setFormHsNormalesPersonalizadas(9);
    }
  };

  // Abre el día pedido apenas están cargadas las fichadas y la configuración.
  useEffect(() => {
    if (!irAlDia || loading || !configCargada) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    abrirConfiguracionDia({ fechaISO: irAlDia.fecha });
    consumirIrAlDia();
    setIrAlDia(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [irAlDia, loading, configCargada]);

  // Desde el cierre de quincena: ir a ese operario, mes y día.
  const abrirDiaDe = (nombre, fechaISO) => {
    const f = new Date(`${fechaISO}T12:00:00`);
    setModalCierre(false);
    setOperarioSeleccionado(nombre);
    setMesCalendario({ anio: f.getFullYear(), mes: f.getMonth() });
    setVista("calendario");
    setIrAlDia({ operario: nombre, fecha: fechaISO });
  };

  const guardarConfiguracionDia = async () => {
    if (!diaConfigurando) return;
    const fechaISO = diaConfigurando.fechaISO;

    try {
      const esFeriadoPrevio = !!feriadosGlobales[fechaISO];
      if (esFeriadoPrevio !== formFeriado) {
        await fetch(getApiUrl("/api/fichero/feriado"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fecha: fechaISO, es_feriado: formFeriado }),
        });
        setFeriadosGlobales((prev) => ({ ...prev, [fechaISO]: formFeriado }));
      }

      const tieneHoraPactada = !!formHoraInicio.trim();
      const todasExtra = formTipoHoras === "TODAS_EXTRA";
      const horasNormales =
        formTipoHoras === "PERSONALIZADO"
          ? parseFloat(formHsNormalesPersonalizadas)
          : todasExtra
            ? 0
            : 9;
      const esEstandar = !tieneHoraPactada && formTipoHoras === "ESTANDAR";

      await fetch(getApiUrl("/api/fichero/ajuste-dia"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre_operario: operarioSeleccionado,
          fecha: fechaISO,
          hora_inicio_pactada: tieneHoraPactada ? formHoraInicio : null,
          horas_normales: horasNormales,
          todas_extra: todasExtra,
          eliminar: esEstandar,
        }),
      });

      const claveAjuste = `${operarioSeleccionado}_${fechaISO}`;
      setAjustesDias((prev) => {
        const nuevo = { ...prev };
        if (esEstandar) {
          delete nuevo[claveAjuste];
        } else {
          nuevo[claveAjuste] = {
            horaInicio: formHoraInicio,
            horasNormales,
            todasExtra,
          };
        }
        return nuevo;
      });

      setDiaConfigurando(null);
    } catch (err) {
      console.error("Error guardando ajustes del día:", err);
      alert("Error al guardar la configuración del día");
    }
  };

  const totalesMesOperario = useMemo(() => {
    let normales = 0;
    let normalesNocturnas = 0;
    let extras50 = 0; // diurnas + nocturnas, horas
    let extras100 = 0;
    let pesosExtras50 = 0;
    let pesosExtras100 = 0;
    let cantidadDiasTildados = 0;
    // Horas por categoría SOLO de los días seleccionados (tildados), para el desglose de arriba.
    let hNormDia = 0, hNormNoc = 0, hE50Dia = 0, hE50Noc = 0, hE100Dia = 0, hE100Noc = 0;
    let diasSeleccionados = 0;

    const codigoCat = asignaciones[operarioSeleccionado];
    const catObj = categoriasUOYEP.find((c) => c.codigo === codigoCat);
    const valorEscala = mapaValoresPeriodoActivo[codigoCat] || 0;
    const mensual = esMensual(catObj?.pago_mensual, valorEscala);
    // Categoría mensual: la hora ordinaria es el sueldo del mes / 180.
    const vNormal = valorHoraOrdinaria(valorEscala, mensual);

    celdasMes.forEach((celda) => {
      if (celda?.data) {
        normales += celda.data.horasNormales || 0;
        normalesNocturnas += celda.data.horasNormalesNocturnas || 0;
        const clave = `${operarioSeleccionado}_${celda.fechaISO}`;
        if (diasTildadosExtras[clave]) {
          const d = celda.data;
          const e50d = d.horasExtras50Diurnas || 0;
          const e50n = d.horasExtras50Nocturnas || 0;
          const e100d = d.horasExtras100Diurnas || 0;
          const e100n = d.horasExtras100Nocturnas || 0;
          if (e50d + e50n + e100d + e100n > 0) cantidadDiasTildados += 1;
          extras50 += e50d + e50n;
          extras100 += e100d + e100n;
          pesosExtras50 +=
            vNormal * (e50d * FACTORES.extra50_diurna + e50n * FACTORES.extra50_nocturna);
          pesosExtras100 +=
            vNormal * (e100d * FACTORES.extra100_diurna + e100n * FACTORES.extra100_nocturna);
          // Desglose completo del día seleccionado (normales + extras).
          diasSeleccionados += 1;
          hNormNoc += d.horasNormalesNocturnas || 0;
          hNormDia += (d.horasNormales || 0) - (d.horasNormalesNocturnas || 0);
          hE50Dia += e50d; hE50Noc += e50n;
          hE100Dia += e100d; hE100Noc += e100n;
        }
      }
    });

    // Feriado pago: cada feriado suma la jornada como normal diurna (solo por hora; los mensuales ya
    // lo tienen en el sueldo). Pero suma SOLO en la quincena donde cae el feriado, según qué quincena
    // esté tildada (primera = días 1-15, segunda = 16 en adelante), no en todo el mes. Coincide con el PDF.
    let feriadoPagoHoras = 0;
    if (!mensual) {
      const jornada = jornadaNormalDe(codigoCat);
      const prefMes = `${mesCalendario.anio}-${String(mesCalendario.mes + 1).padStart(2, "0")}-`;
      let q1Sel = false, q2Sel = false; // qué quincenas están seleccionadas (hay días tildados)
      celdasMes.forEach((celda) => {
        if (celda?.data && diasTildadosExtras[`${operarioSeleccionado}_${celda.fechaISO}`]) {
          if (Number(celda.fechaISO.slice(8, 10)) <= 15) q1Sel = true; else q2Sel = true;
        }
      });
      for (const fISO of Object.keys(feriadosGlobales)) {
        if (!fISO.startsWith(prefMes)) continue;
        const dia = Number(fISO.slice(8, 10));
        if ((dia <= 15 && q1Sel) || (dia >= 16 && q2Sel)) feriadoPagoHoras += jornada;
      }
      hNormDia += feriadoPagoHoras;
    }

    // Seis renglones: cantidad, valor unitario (hora ordinaria × factor) y total.
    const vu = (f) => vNormal * f;
    const fila = (label, turno, hs, factor) => ({ label, turno, hs, vu: vu(factor), total: vu(factor) * hs });
    const desglose = [
      fila("Normales diurnas", "dia", hNormDia, FACTORES.normal_diurna),
      fila("Normales nocturnas", "noche", hNormNoc, FACTORES.normal_nocturna),
      fila("Diurnas al 50%", "dia", hE50Dia, FACTORES.extra50_diurna),
      fila("Nocturnas al 50%", "noche", hE50Noc, FACTORES.extra50_nocturna),
      fila("Diurnas al 100%", "dia", hE100Dia, FACTORES.extra100_diurna),
      fila("Nocturnas al 100%", "noche", hE100Noc, FACTORES.extra100_nocturna),
    ];
    const totalHsSeleccion = hNormDia + hNormNoc + hE50Dia + hE50Noc + hE100Dia + hE100Noc;
    const totalPesosSeleccion = desglose.reduce((a, r) => a + r.total, 0);

    return {
      normales,
      normalesNocturnas,
      extras50,
      extras100,
      pesosExtras50,
      pesosExtras100,
      totalExtras: extras50 + extras100,
      cantidadDiasTildados,
      categoriaNombre: catObj ? catObj.nombre : "SIN CATEGORÍA",
      vNormal,
      mensual,
      valorEscala,
      totalPesosMes: pesosExtras50 + pesosExtras100,
      desglose,
      diasSeleccionados,
      totalHsSeleccion,
      totalPesosSeleccion,
      feriadoPagoHoras,
    };
  }, [
    celdasMes,
    operarioSeleccionado,
    asignaciones,
    categoriasUOYEP,
    mapaValoresPeriodoActivo,
    diasTildadosExtras,
    feriadosGlobales,
    mesCalendario,
  ]);

  // Presentismo del mes que se está viendo: llegadas tarde (más de 5 min) del operario seleccionado.
  const presentismoMes = useMemo(() => {
    const tardes = [];
    celdasMes.forEach((celda) => {
      const ing = celda?.data?.ingreso;
      if (!ing) return;
      const aj = ajustesDias[`${operarioSeleccionado}_${celda.fechaISO}`];
      const ev = evaluarIngreso({
        fecha: celda.fechaISO,
        ingreso: ing,
        horaPactada: aj?.horaInicio || null,
        esFeriado: !!celda.data.esFeriado,
      });
      if (ev?.tarde) {
        tardes.push({ dia: celda.numero, ingreso: ing, fuera: ev.fueraDeTolerancia });
      }
    });
    return { tardes, pierde: tardes.length > PRESENTISMO.permitidas };
  }, [celdasMes, ajustesDias, operarioSeleccionado]);

  const cambiarPagoCategoria = async (codigo, pago) => {
    try {
      const res = await fetch(getApiUrl("/api/fichero/categoria-pago"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo, pago }),
      });
      if (res.ok) {
        const marca = pago === "MENSUAL" ? 1 : pago === "HORA" ? 0 : null;
        setCategoriasUOYEP((prev) =>
          prev.map((c) => (c.codigo === codigo ? { ...c, pago_mensual: marca } : c)),
        );
      }
    } catch (err) {
      console.error("Error actualizando el tipo de pago de la categoría:", err);
    }
  };

  const cambiarAsignacion = async (nombreOperario, categoriaCodigo) => {
    try {
      const res = await fetch(getApiUrl("/api/fichero/asignar-categoria"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre_operario: nombreOperario,
          categoria_codigo: categoriaCodigo || null,
        }),
      });
      if (res.ok) {
        setAsignaciones((prev) => ({
          ...prev,
          [nombreOperario]: categoriaCodigo || null,
        }));
      }
    } catch (err) {
      console.error("Error asignando operario:", err);
    }
  };

  const ejecutarExportacionLote = () => {
    if (operariosSeleccionadosModal.length === 0) return;
    setModalVariosAbierto(false);
    setImprimiendoLote(true);

    setTimeout(() => {
      window.print();
      setImprimiendoLote(false);
    }, 400);
  };

  const fichadasFiltradas = useMemo(() => {
    return fichadasSinRebotes.filter((f) => {
      const { fechaISO } = formatearFechaHora(f.fecha_hora);
      const matchBusqueda =
        f.nombre.toLowerCase().includes(busqueda.toLowerCase()) ||
        String(f.rec_no).includes(busqueda);
      const matchTipo = filtroTipo === "TODOS" || f.tipo === filtroTipo;
      const matchDesde = fechaDesde ? fechaISO >= fechaDesde : true;
      const matchHasta = fechaHasta ? fechaISO <= fechaHasta : true;

      return matchBusqueda && matchTipo && matchDesde && matchHasta;
    });
  }, [fichadasSinRebotes, busqueda, filtroTipo, fechaDesde, fechaHasta]);

  const fichadasOrdenadas = useMemo(() => {
    return [...fichadasFiltradas].sort((a, b) => {
      let valA, valB;
      if (columnaOrden === "fecha_hora" || columnaOrden === "hora") {
        valA = new Date(a.fecha_hora).getTime();
        valB = new Date(b.fecha_hora).getTime();
      } else if (columnaOrden === "nombre" || columnaOrden === "tipo") {
        valA = a[columnaOrden].toLowerCase();
        valB = b[columnaOrden].toLowerCase();
      } else {
        valA = a.rec_no;
        valB = b.rec_no;
      }
      if (valA < valB) return direccionOrden === "asc" ? -1 : 1;
      if (valA > valB) return direccionOrden === "asc" ? 1 : -1;
      return 0;
    });
  }, [fichadasFiltradas, columnaOrden, direccionOrden]);

  const alternarOrden = (campo) => {
    if (columnaOrden === campo) {
      setDireccionOrden((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setColumnaOrden(campo);
      setDireccionOrden("asc");
    }
  };

  const renderIconoOrden = (campo) => {
    if (columnaOrden !== campo) return null;
    return direccionOrden === "asc" ? (
      <ArrowUp size={12} className="text-[#FF5A00]" />
    ) : (
      <ArrowDown size={12} className="text-[#FF5A00]" />
    );
  };

  const totalPaginas =
    Math.ceil(fichadasOrdenadas.length / itemsPorPagina) || 1;
  const fichadasPaginadas = fichadasOrdenadas.slice(
    (paginaActual - 1) * itemsPorPagina,
    paginaActual * itemsPorPagina,
  );

  return (
    <div className="flex flex-col h-full bg-[#050505] text-zinc-100 p-3 sm:p-4 md:p-6 select-none font-sans overflow-hidden print:block print:h-auto print:overflow-visible print:p-0 print:bg-white">
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 7mm; }
          *, *::before, *::after { overflow: visible !important; }
          html, body, #root, #root > div, #root > div > div, main, main > div {
            display: block !important; height: auto !important; min-height: 0 !important; max-height: none !important;
            position: static !important; transform: none !important; margin: 0 !important; padding: 0 !important;
            border: none !important; box-shadow: none !important; background: white !important;
          }
          .bg-dots-orange, .animate-dots-drift { display: none !important; }
          html body #root .print\\:hidden { display: none !important; }
          .cf-print-grid { grid-template-rows: none !important; grid-auto-rows: min(30mm, calc(126mm / var(--cf-filas, 6))) !important; }
          .cf-print-grid > * { height: min(30mm, calc(126mm / var(--cf-filas, 6))) !important; min-height: 0 !important; }
          .hoja-operario-impresion {
            display: block !important; page-break-after: always !important; break-after: page !important;
            page-break-inside: avoid !important; break-inside: avoid !important; clear: both !important;
            width: 100% !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important;
          }
          .hoja-operario-impresion:last-child { page-break-after: auto !important; break-after: auto !important; }
        }
      `}</style>

      {/* HEADER SUPERIOR */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-3 md:mb-4 shrink-0 print:hidden">
        <div>
          <h1 className="cf-h1-largo text-lg md:text-2xl font-black italic tracking-tighter uppercase text-white leading-none">
            CONTROL DE ASISTENCIA Y TARIFAS
          </h1>
          <p className="text-[#FF5A00] font-bold text-[10px] md:text-[11px] tracking-widest uppercase mt-1">
            CONVENIO UOYEP - INDUSTRIA DEL PLÁSTICO
          </p>
        </div>

        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
          <div className="col-span-3 flex items-center gap-2 bg-[#121212] border border-zinc-800 px-3 py-1.5 rounded">
            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest hidden sm:inline">
              Escala Salarial:
            </span>
            <select
              value={periodoEscalaActivo}
              onChange={(e) => setPeriodoEscalaActivo(e.target.value)}
              className="bg-transparent text-white text-xs font-bold uppercase tracking-wider outline-none cursor-pointer [color-scheme:dark]"
            >
              {periodosUOYEP.map((p) => (
                <option
                  key={p.periodo}
                  value={p.periodo}
                  className="bg-[#18181b]"
                >
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={sincronizarConWebUOYEP}
            disabled={sincronizandoWeb}
            title="Extrae la tabla actualizada desde uoyepweb.org.ar"
            className="bg-[#18181b] hover:bg-[#27272a] border border-zinc-700 text-white font-bold uppercase tracking-widest text-[10px] px-2 sm:px-3.5 py-2.5 rounded flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer shadow-sm disabled:opacity-50"
          >
            <Globe
              size={14}
              className={
                sincronizandoWeb
                  ? "animate-spin text-[#FF5A00] shrink-0"
                  : "text-[#FF5A00] shrink-0"
              }
            />
            <span>
              {sincronizandoWeb ? "SINCRONIZANDO..." : "SINCRONIZAR"}
              <span className="hidden 2xl:inline"> CON WEB</span>
            </span>
          </button>

          <button
            onClick={() => setModalCategoriasAbierto(true)}
            className="bg-[#18181b] hover:bg-[#27272a] border border-zinc-700 text-white font-bold uppercase tracking-widest text-[10px] px-2 sm:px-3.5 py-2.5 rounded flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer shadow-sm"
          >
            <Tag size={14} className="text-[#FF5A00] shrink-0" />
            <span>
              <span className="hidden 2xl:inline">ASIGNAR </span>CATEGORÍAS
            </span>
          </button>

          <button
            onClick={() => setModalCierre(true)}
            title="Cierre de quincena: qué falta resolver antes de liquidar"
            aria-label="Cierre de quincena"
            className="bg-[#18181b] hover:bg-[#27272a] border border-zinc-700 text-white font-bold uppercase tracking-widest text-[10px] px-2 sm:px-3.5 py-2.5 rounded flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer shadow-sm"
          >
            <CheckSquare size={14} className="text-[#FF5A00] shrink-0" />
            <span className="hidden 2xl:inline">CIERRE</span>
          </button>

          {esAdminAsistencia && (
            <button
              onClick={() => setModalHistorial(true)}
              title="Quién cambió qué en las fichadas"
              aria-label="Cambios en las fichadas"
              className="bg-[#18181b] hover:bg-[#27272a] border border-zinc-700 text-white font-bold uppercase tracking-widest text-[10px] px-2 sm:px-3.5 py-2.5 rounded flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer shadow-sm"
            >
              <Clock size={14} className="text-[#FF5A00] shrink-0" />
              <span className="hidden 2xl:inline">CAMBIOS</span>
            </button>
          )}

          <button
            onClick={() => {
              cargarFichadas(false);
              cargarEscalaUOYEP();
              cargarConfiguracionDias();
            }}
            disabled={isSyncing}
            className="bg-[#FFD700] hover:bg-white text-black font-bold uppercase tracking-widest text-[10px] px-2 sm:px-4 py-2.5 rounded flex items-center justify-center gap-1.5 sm:gap-2 transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
          >
            <RefreshCw
              size={14}
              className={`shrink-0 ${isSyncing ? "animate-spin" : ""}`}
            />
            {isSyncing ? "ACTUALIZANDO..." : "ACTUALIZAR"}
          </button>
        </div>
      </div>

      {vista === "calendario" ? (
        <div
          className={`flex-1 flex flex-col xl:flex-row gap-4 min-h-0 ${
            imprimiendoLote
              ? "print:hidden"
              : "print:block print:overflow-visible print:h-auto"
          }`}
        >
          <div className="print:hidden flex xl:hidden gap-2 shrink-0">
            <button
              onClick={() => setVista("tabla")}
              className="flex-1 bg-[#121212] border border-zinc-800 text-zinc-300 py-2.5 rounded text-[10px] font-bold tracking-widest flex items-center justify-center gap-2 cursor-pointer uppercase"
            >
              <TableIcon size={14} /> TABLA
            </button>
            <button
              onClick={() => setMostrarOperariosMobile(!mostrarOperariosMobile)}
              className="flex-1 bg-[#FF5A00]/10 border border-[#FF5A00] text-[#FF5A00] py-2.5 rounded text-[10px] font-bold tracking-widest flex items-center justify-center gap-2 cursor-pointer uppercase"
            >
              <Users size={14} />
              {mostrarOperariosMobile ? "OCULTAR OP." : "VER OP."}
            </button>
          </div>

          <div
            className={`print:hidden ${mostrarOperariosMobile ? "flex" : "hidden"} xl:flex w-full xl:w-64 flex-col gap-3 min-h-0 shrink-0`}
          >
            <button
              onClick={() => setVista("tabla")}
              className="hidden xl:flex w-full bg-[#121212] hover:bg-[#1a1a1a] border border-zinc-800 text-zinc-300 py-2.5 rounded text-[10px] font-bold tracking-widest items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 uppercase"
            >
              <TableIcon size={14} /> VOLVER A TABLA
            </button>

            <div className="flex-1 bg-[#0A0A0A] rounded-lg p-3 flex flex-col min-h-[150px] xl:min-h-0 overflow-hidden border border-zinc-850">
              <span className="text-zinc-500 font-bold text-[10px] tracking-wider uppercase mb-2 block shrink-0">
                Operarios
              </span>
              <div className="flex-1 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                {listaOperarios.map((op) => {
                  const activo = operarioSeleccionado === op.nombre;
                  const codigoCat = asignaciones[op.nombre];
                  const catObj = categoriasUOYEP.find(
                    (c) => c.codigo === codigoCat,
                  );

                  return (
                    <button
                      key={op.nombre}
                      onClick={() => {
                        setOperarioSeleccionado(op.nombre);
                        if (window.innerWidth < 1280)
                          setMostrarOperariosMobile(false);
                      }}
                      className={`w-full text-left py-2 px-2.5 rounded flex items-center justify-between transition-colors cursor-pointer ${
                        activo
                          ? "text-white bg-[#161616] border-l-2 border-[#FF5A00]"
                          : "text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      <div className="truncate pr-2">
                        <span className="text-[11px] font-bold tracking-wider uppercase truncate block">
                          {op.nombre}
                        </span>
                        <span className="text-[9px] text-[#FF5A00] font-mono tracking-tight block">
                          {catObj ? catObj.nombre : "Sin categoría"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex-1 bg-[#0A0A0A] print:bg-white print:border-none rounded-lg border border-zinc-850 p-3 md:p-4 print:p-0 print:pt-4 flex flex-col print:block min-h-0 overflow-hidden print:overflow-visible print:break-inside-avoid">
            <div className="flex flex-col gap-3 pb-3 mb-2 border-b border-zinc-900 print:border-gray-300 shrink-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xs md:text-sm font-black tracking-widest text-white print:text-black uppercase flex items-center gap-1.5">
                    <span>
                      {NOMBRES_MESES[mesCalendario.mes]} {mesCalendario.anio}
                    </span>
                    <span className="text-[#FF5A00]">
                      ({operarioSeleccionado})
                    </span>
                    <span className="text-[10px] bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded font-mono">
                      {totalesMesOperario.categoriaNombre}
                    </span>
                  </h2>

                  <div className="flex items-center gap-1 ml-1 print:hidden">
                    <button
                      onClick={() => tildarTodasExtras(true)}
                      className="text-[9px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1"
                      title="Tildar todas las horas extra del mes"
                    >
                      <CheckSquare size={11} />
                      <span>Tildar todas</span>
                    </button>
                    <button
                      onClick={() => tildarTodasExtras(false)}
                      className="text-[9px] font-bold uppercase tracking-wider text-zinc-400 bg-zinc-800/60 border border-zinc-700 hover:bg-zinc-800 px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1"
                      title="Destildar todas las horas extra"
                    >
                      <Square size={11} />
                      <span>Destildar</span>
                    </button>
                    <button
                      onClick={() => tildarQuincena(1)}
                      className="text-[9px] font-bold uppercase tracking-wider text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1"
                      title="Tildar las horas extra del 1 al 15"
                    >
                      <CalendarIcon size={11} />
                      <span>1.ª quincena</span>
                    </button>
                    <button
                      onClick={() => tildarQuincena(2)}
                      className="text-[9px] font-bold uppercase tracking-wider text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1"
                      title="Tildar las horas extra del 16 al último día del mes"
                    >
                      <CalendarIcon size={11} />
                      <span>2.ª quincena</span>
                    </button>
                    {puedeLegajo && (
                      <button
                        onClick={() => setLegajoAbierto(true)}
                        className="text-[9px] font-bold uppercase tracking-wider text-[#FF5A00] bg-[#FF5A00]/10 border border-[#FF5A00]/30 hover:bg-[#FF5A00]/20 px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1"
                        title="Legajo: resumen por fechas, producción y amonestaciones"
                      >
                        <Users size={11} />
                        <span>Legajo</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 print:hidden">
                  <div className="relative">
                    <button
                      onClick={() =>
                        setMenuExportarAbierto(!menuExportarAbierto)
                      }
                      className="bg-zinc-200 hover:bg-white text-black font-bold uppercase tracking-widest text-[9px] md:text-[10px] px-3 py-1.5 md:py-2 rounded flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
                    >
                      <Download size={13} />
                      <span>EXPORTAR PDF</span>
                      <ChevronDown
                        size={13}
                        className={`transition-transform duration-200 ${
                          menuExportarAbierto ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {menuExportarAbierto && (
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setMenuExportarAbierto(false)}
                      />
                    )}

                    <div
                      className={`absolute right-0 mt-2 w-56 bg-[#0E0E0E] border border-zinc-800 rounded-lg shadow-2xl py-1.5 z-30 transition-all duration-200 transform origin-top-right ${
                        menuExportarAbierto
                          ? "opacity-100 scale-100 pointer-events-auto"
                          : "opacity-0 scale-95 pointer-events-none"
                      }`}
                    >
                      <button
                        onClick={() => {
                          setMenuExportarAbierto(false);
                          setImprimiendoLote(false);
                          window.print();
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-2.5 transition-colors cursor-pointer uppercase tracking-wider"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#FF5A00]" />
                        Exportar este operario
                      </button>
                      <button
                        onClick={() => {
                          setMenuExportarAbierto(false);
                          descargarDetalleExtras();
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-2.5 transition-colors cursor-pointer uppercase tracking-wider border-t border-zinc-900"
                      >
                        <FileText size={14} className="text-cyan-400" />
                        Detalle de horas extra
                      </button>
                      <div className="flex gap-1 px-3.5 pb-2 pt-0.5">
                        <button
                          onClick={() => { setMenuExportarAbierto(false); descargarDetalleExtras(1); }}
                          className="flex-1 text-[10px] font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 py-1 rounded cursor-pointer uppercase tracking-wider"
                        >
                          1.ª quinc.
                        </button>
                        <button
                          onClick={() => { setMenuExportarAbierto(false); descargarDetalleExtras(2); }}
                          className="flex-1 text-[10px] font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 py-1 rounded cursor-pointer uppercase tracking-wider"
                        >
                          2.ª quinc.
                        </button>
                      </div>
                      <button
                        onClick={() => {
                          setMenuExportarAbierto(false);
                          setOperariosSeleccionadosModal(
                            listaOperarios.map((o) => o.nombre),
                          );
                          const mesActualExiste = mesesDisponibles.some(
                            (m) =>
                              m.anio === mesCalendario.anio &&
                              m.mes === mesCalendario.mes,
                          );
                          if (mesActualExiste) {
                            setMesExportMulti(mesCalendario);
                          } else if (mesesDisponibles.length > 0) {
                            setMesExportMulti({
                              anio: mesesDisponibles[0].anio,
                              mes: mesesDisponibles[0].mes,
                            });
                          }
                          setModalVariosAbierto(true);
                        }}
                        className="w-full text-left px-3.5 py-2.5 text-xs font-bold text-zinc-300 hover:text-white hover:bg-zinc-800/80 flex items-center gap-2.5 transition-colors cursor-pointer uppercase tracking-wider border-t border-zinc-900"
                      >
                        <Users size={14} className="text-[#FFD700]" />
                        Exportar varios operarios
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => cambiarMes(-1)}
                      className="w-6 h-6 md:w-7 md:h-7 flex items-center justify-center rounded border border-zinc-800 bg-[#121212] hover:bg-zinc-800 text-zinc-400 transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      onClick={() => cambiarMes(1)}
                      className="w-6 h-6 md:w-7 md:h-7 flex items-center justify-center rounded border border-zinc-800 bg-[#121212] hover:bg-zinc-800 text-zinc-400 transition-colors cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </div>

              {/* DESGLOSE DEL PERÍODO SELECCIONADO (días tildados) */}
              <div className="bg-[#121212] print:bg-gray-100 p-2.5 rounded-lg border border-zinc-800 print:border-gray-300">
                {(() => {
                  const ARS = (n) => "$" + Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const HS = (n) => (Number(n || 0) % 1 === 0 ? String(Number(n || 0)) : Number(n || 0).toFixed(2)) + " hs";
                  const tono = (label) => label.includes("100%") ? "text-purple-300 print:text-purple-700"
                    : label.includes("50%") ? "text-amber-300 print:text-amber-700"
                    : "text-zinc-200 print:text-black";
                  return (
                    <div>
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <span className="text-zinc-400 print:text-black uppercase tracking-widest font-bold text-[10px]">Desglose del período seleccionado</span>
                        <span className="text-zinc-500 text-[9px] text-right truncate">
                          {totalesMesOperario.diasSeleccionados} día{totalesMesOperario.diasSeleccionados === 1 ? "" : "s"} · hora ord. {ARS(totalesMesOperario.vNormal)}
                          {totalesMesOperario.feriadoPagoHoras > 0 && ` · incluye ${HS(totalesMesOperario.feriadoPagoHoras)} de feriado pago`}
                          {totalesMesOperario.mensual && " (mensual; normales en el sueldo)"}
                        </span>
                      </div>
                      {/* Tira horizontal compacta: 6 categorías (no empuja el calendario) */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-x-4 gap-y-2.5">
                        {totalesMesOperario.desglose.map((r) => (
                          <div key={r.label} className="flex flex-col min-w-0">
                            <span className={`text-[9px] uppercase tracking-wider font-bold flex items-center gap-1 ${tono(r.label)}`}>
                              {r.turno === "noche" ? <Moon size={10} className="opacity-70 shrink-0" /> : <Sun size={10} className="opacity-70 shrink-0" />}
                              <span className="truncate">{r.label}</span>
                            </span>
                            <span className="font-mono font-black text-[13px] text-white print:text-black leading-tight">{HS(r.hs)}</span>
                            <span className="font-mono text-[10px] text-zinc-300 print:text-gray-700 leading-tight">{ARS(r.total)}</span>
                            <span className="font-mono text-[8.5px] text-zinc-500 leading-tight">{ARS(r.vu)} ×h</span>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between mt-2.5 pt-1.5 border-t border-zinc-800 print:border-gray-300">
                        <span className="text-[#FF5A00] font-black uppercase tracking-wider text-[10px]">Total del período</span>
                        <span className="font-mono text-zinc-400 text-[10px]">
                          {HS(totalesMesOperario.totalHsSeleccion)} · <span className="text-emerald-400 print:text-emerald-700 font-black text-[12px]">{ARS(totalesMesOperario.totalPesosSeleccion)}</span>
                        </span>
                      </div>
                      {totalesMesOperario.totalHsSeleccion === 0 && (
                        <div className="text-zinc-600 text-[8.5px] mt-1.5">Tildá días (o usá 1.ª / 2.ª quincena) para ver el desglose.</div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {presentismoMes.tardes.length > 0 && (
                <div
                  className={`text-[10px] px-2.5 py-1.5 print:px-1.5 print:py-0.5 rounded border print:border-gray-300 ${
                    presentismoMes.pierde
                      ? "bg-rose-500/10 border-rose-500/40 text-rose-300 print:text-rose-700"
                      : "bg-amber-500/10 border-amber-500/30 text-amber-300 print:text-amber-700"
                  }`}
                >
                  <span className="print:hidden">
                    <span className="font-bold uppercase tracking-wider">
                      Llegadas tarde (más de 5 min): {presentismoMes.tardes.length}
                    </span>{" "}
                    —{" "}
                    {presentismoMes.tardes
                      .map(
                        (t) =>
                          `${t.dia} (${t.ingreso}${t.fuera ? ", fuera de tolerancia" : ""})`,
                      )
                      .join(" · ")}
                    {presentismoMes.pierde
                      ? ". PIERDE EL PRESENTISMO del mes (3.ª llegada tarde)."
                      : `. Hasta ${PRESENTISMO.permitidas} por mes; la tercera hace perder el presentismo.`}
                  </span>
                  {/* Al imprimir va en una sola línea corta para que el operario entre en una hoja */}
                  <span className="hidden print:block whitespace-nowrap overflow-hidden text-ellipsis">
                    <span className="font-bold uppercase">Llegadas tarde: {presentismoMes.tardes.length}</span>
                    {" — "}
                    {presentismoMes.tardes.map((t) => t.dia).join(", ")}
                    {presentismoMes.pierde ? ". Pierde el presentismo." : ""}
                  </span>
                </div>
              )}
            </div>

            {/* VISTA CELULAR: una fila por día (el calendario de 7 columnas no entra) */}
            <div className="xl:hidden print:hidden flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-1.5 pb-2">
              {celdasMes
                .filter((c) => c && (c.data?.ingreso || c.data?.egreso || c.data?.esFeriado || c.fechaISO < hoyISO))
                .filter((c) => {
                  const [a, m, d] = c.fechaISO.split("-").map(Number);
                  const dow = new Date(a, m - 1, d).getDay();
                  return c.data?.ingreso || c.data?.egreso || c.data?.esFeriado || (dow >= 1 && dow <= 5);
                })
                .map((c) => {
                  const [a, m, d] = c.fechaISO.split("-").map(Number);
                  const fecha = new Date(a, m - 1, d);
                  const diaTxt = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"][fecha.getDay()];
                  const dd = c.data || {};
                  const tiene = !!(dd.ingreso || dd.egreso);
                  const hsExt = (dd.horasExtrasDiurnas || 0) + (dd.horasExtrasNocturnas || 0);
                  const tildado = !!diasTildadosExtras[`${operarioSeleccionado}_${c.fechaISO}`];
                  const fmt = (n) => (n % 1 === 0 ? n : n.toFixed(1));
                  return (
                    <div
                      key={c.fechaISO}
                      onClick={() => abrirConfiguracionDia(c)}
                      className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 cursor-pointer active:scale-[0.99] transition ${
                        dd.esFeriado
                          ? "bg-purple-950/30 border-purple-800/50"
                          : tiene
                            ? "bg-[#0A0A0A] border-zinc-800"
                            : "bg-rose-950/20 border-rose-900/40"
                      }`}
                    >
                      <div className="w-11 shrink-0 text-center">
                        <div className="text-lg font-black text-white leading-none">{c.numero}</div>
                        <div className="text-[10px] font-bold text-zinc-500 tracking-wider mt-0.5">{diaTxt}</div>
                      </div>
                      <div className="flex-1 min-w-0">
                        {tiene ? (
                          <div className="flex items-center gap-2 font-mono text-sm">
                            <span className="text-emerald-400">{dd.ingreso || "--:--"}</span>
                            <span className="text-zinc-600">→</span>
                            <span className="text-rose-400">{dd.egreso || "--:--"}</span>
                            {dd.esSiguienteDia && (
                              <span className="text-[10px] bg-cyan-600 text-white px-1.5 py-0.5 rounded font-sans font-bold">+1 D</span>
                            )}
                            {dd.esNoche ? <Moon size={13} className="text-cyan-400 shrink-0" /> : <Sun size={13} className="text-amber-400 shrink-0" />}
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-rose-400">
                            {dd.esFeriado ? "Feriado" : "Sin fichada"}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          {dd.esFeriado && <span className="text-[10px] bg-purple-900/70 text-purple-300 border border-purple-700/60 px-1.5 py-0.5 rounded font-black uppercase">Feriado</span>}
                          {dd.tieneAjuste && !dd.esFeriado && <span className="text-[10px] bg-blue-900/50 text-blue-300 border border-blue-700/40 px-1.5 py-0.5 rounded font-bold">AJUSTE</span>}
                          {tiene && <span className="text-[11px] text-zinc-400">{fmt(dd.horasNormales || 0)} hs normales</span>}
                        </div>
                      </div>
                      {hsExt > 0 && (
                        <button
                          onClick={(e) => { e.stopPropagation(); alternarTildeDia(c.fechaISO); }}
                          aria-pressed={tildado}
                          className={`shrink-0 min-h-[40px] px-3 rounded-lg text-xs font-black font-mono border transition ${
                            tildado
                              ? dd.esNoche
                                ? "bg-cyan-500/25 text-cyan-300 border-cyan-500/40"
                                : "bg-amber-500/25 text-amber-300 border-amber-500/40"
                              : "bg-zinc-900 text-zinc-500 border-zinc-700 line-through"
                          }`}
                        >
                          +{fmt(hsExt)}h ext
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="hidden xl:contents print:contents">
            <div className="grid grid-cols-7 gap-1 md:gap-2 pb-2 shrink-0">
              {["LU", "MA", "MI", "JU", "VI", "SÁ", "DO"].map((dia) => (
                <div
                  key={dia}
                  className="text-center text-[9px] md:text-[10px] font-bold text-zinc-500 print:text-zinc-800 uppercase tracking-widest"
                >
                  {dia}
                </div>
              ))}
            </div>

            <div
              className="flex-1 min-h-0 grid grid-cols-7 gap-1 md:gap-2 print:gap-2 overflow-y-auto custom-scrollbar print:overflow-visible print:h-auto print:gap-1.5 cf-print-grid"
              style={{
                "--cf-filas": cantidadFilas,
                gridTemplateRows:
                  window.innerWidth < 1280
                    ? "auto"
                    : `repeat(${cantidadFilas}, minmax(92px, 1fr))`,
              }}
            >
              {celdasMes.map((celda, idx) => {
                if (!celda) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="rounded border border-transparent min-h-[60px] md:min-h-[84px] print:min-h-0 print:h-[21mm]"
                    />
                  );
                }

                const hayIngreso = !!celda.data?.ingreso;
                const hayEgreso = !!celda.data?.egreso;
                const tieneDatos = hayIngreso || hayEgreso;
                const esNoche = celda.data?.esNoche;
                const esFeriado = !!celda.data?.esFeriado;
                const tieneAjuste = !!celda.data?.tieneAjuste;
                const hsExtras =
                  (celda.data?.horasExtrasDiurnas || 0) +
                  (celda.data?.horasExtrasNocturnas || 0);

                const claveTilde = `${operarioSeleccionado}_${celda.fechaISO}`;
                const estaTildado = !!diasTildadosExtras[claveTilde];
                const justif = justificaciones[celda.fechaISO];
                const tituloJustif = justif
                  ? `Justificación de este día:\n"${justif.texto}"\n— por ${justif.autor_nombre || "—"}${justif.creado_en ? `, ${justif.creado_en}` : ""}`
                  : "";

                // CÁLCULO DE DÍA DE LA SEMANA (1 = Lunes ... 5 = Viernes)
                const [anioC, mesC, diaC] = celda.fechaISO
                  .split("-")
                  .map(Number);
                const diaSemanaNum = new Date(anioC, mesC - 1, diaC).getDay();
                const esLunesAViernes = diaSemanaNum >= 1 && diaSemanaNum <= 5;

                // CONDICIÓN: Sólo se marca ausente si es día de semana, no tiene datos, no es feriado Y EL DÍA YA PASÓ
                const yaPaso = celda.fechaISO < hoyISO;
                const esAusenteSemana =
                  esLunesAViernes && !tieneDatos && !esFeriado && yaPaso;

                // CASO SIN DATOS (DÍA VACÍO)
                if (!tieneDatos) {
                  return (
                    <div
                      key={celda.fechaISO}
                      onClick={() => abrirConfiguracionDia(celda)}
                      title={
                        esFeriado
                          ? "Día Feriado"
                          : esAusenteSemana
                            ? "Sin fichada registrada (Día laboral pasado)"
                            : "Clic para configurar este día"
                      }
                      className={`rounded border transition-colors flex flex-col justify-between p-1.5 md:p-2 cursor-pointer min-h-[60px] md:min-h-[84px] print:min-h-[88px] ${
                        esFeriado
                          ? "border-purple-600/60 bg-purple-950/20 hover:border-purple-500"
                          : esAusenteSemana
                            ? "border-rose-900/40 bg-rose-950/20 hover:border-rose-700/60 print:bg-rose-50/60 print:border-rose-200"
                            : "border-zinc-900/40 print:border-gray-200 bg-[#070707] print:bg-gray-50/60 hover:border-zinc-700"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-[10px] md:text-xs font-bold ${
                            esFeriado
                              ? "text-purple-400 font-black"
                              : esAusenteSemana
                                ? "text-rose-400/80 font-bold print:text-rose-700"
                                : "text-zinc-700 print:text-gray-400"
                          }`}
                        >
                          {celda.numero}
                        </span>
                        <div className="flex items-center gap-1">
                          {justif && (
                            <span onClick={(e) => e.stopPropagation()} title={tituloJustif} className="inline-flex items-center justify-center w-4 h-4 rounded bg-amber-500/20 text-amber-300 border border-amber-600/40 cursor-help print:hidden">
                              <StickyNote size={10} />
                            </span>
                          )}
                          {esFeriado && (
                            <span className="text-[7px] bg-purple-900/60 text-purple-300 border border-purple-700/50 px-1 py-0.2 rounded font-black uppercase">
                              FERIADO
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                // CASO CON DATOS (FICHADA REGISTRADA)
                return (
                  <div
                    key={celda.fechaISO}
                    onClick={() => abrirConfiguracionDia(celda)}
                    title="Clic para configurar día (hora pactada, feriado, normales)"
                    className={`rounded border transition-colors p-1 md:p-2 print:p-1.5 flex flex-col justify-between min-h-[60px] md:min-h-[84px] print:min-h-0 print:h-[21mm] overflow-hidden shadow-sm cursor-pointer ${
                      esFeriado
                        ? "border-purple-500 bg-purple-950/25"
                        : estaTildado
                          ? "border-[#FF5A00] bg-[#141414]"
                          : "border-zinc-750 print:border-gray-300 bg-[#111111] print:bg-white hover:border-zinc-500"
                    }`}
                  >
                    <div className="flex items-center justify-between shrink-0 mb-1 md:mb-0 print:mb-0.5">
                      <div className="flex items-center gap-1.5">
                        {hsExtras > 0 && (
                          <input
                            type="checkbox"
                            checked={estaTildado}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => alternarTildeDia(celda.fechaISO)}
                            title="Tildar para liquidar horas extras de este día"
                            className="w-3.5 h-3.5 accent-[#FF5A00] rounded cursor-pointer print:hidden"
                          />
                        )}
                        <span className="text-[10px] md:text-xs font-black text-white print:text-black">
                          {celda.numero}
                        </span>
                        {esFeriado && (
                          <span className="text-[7px] bg-purple-900/70 text-purple-300 border border-purple-700/60 px-1 py-0.2 rounded font-black uppercase">
                            FERIADO
                          </span>
                        )}
                        {tieneAjuste && !esFeriado && (
                          <span
                            className="text-[7px] bg-blue-900/50 text-blue-300 border border-blue-700/40 px-1 py-0.2 rounded font-mono font-bold"
                            title="Día con ajuste particular de horario pactado"
                          >
                            AJUSTE
                          </span>
                        )}
                        {justif && (
                          <span onClick={(e) => e.stopPropagation()} title={tituloJustif} className="inline-flex items-center justify-center w-4 h-4 rounded bg-amber-500/20 text-amber-300 border border-amber-600/40 cursor-help print:hidden">
                            <StickyNote size={10} />
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {hsExtras > 0 && (
                          <span
                            onClick={(e) => {
                              e.stopPropagation();
                              alternarTildeDia(celda.fechaISO);
                            }}
                            title="Clic para tildar o destildar"
                            className={`text-[7px] md:text-[8px] font-mono px-1 py-0.2 rounded font-black cursor-pointer transition-all ${
                              estaTildado
                                ? esNoche
                                  ? "bg-cyan-500/25 text-cyan-300 border border-cyan-500/40"
                                  : "bg-amber-500/25 text-amber-300 border border-amber-500/40"
                                : "opacity-35 line-through bg-zinc-800 text-zinc-400 border border-zinc-700"
                            }`}
                          >
                            +
                            {hsExtras % 1 === 0
                              ? hsExtras
                              : hsExtras.toFixed(1)}
                            h ext
                          </span>
                        )}
                        {esNoche ? (
                          <Moon
                            size={10}
                            className="text-cyan-400 print:text-cyan-600 print:w-3.5 print:h-3.5"
                          />
                        ) : (
                          <Sun
                            size={10}
                            className="text-amber-400 print:text-amber-500 print:w-3.5 print:h-3.5"
                          />
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-0.5 md:gap-1 print:gap-0.5 min-h-0 justify-center">
                      <div className="flex items-center justify-between bg-emerald-500/10 print:bg-emerald-50 border border-emerald-500/20 print:border-emerald-300 px-1 py-0.5 print:px-1.5 print:py-0.5 rounded text-[8px] md:text-[10px]">
                        <span className="font-bold text-emerald-400 print:text-emerald-700 tracking-wider">
                          ENT
                        </span>
                        <span className="text-white print:text-black font-semibold font-mono">
                          {hayIngreso ? celda.data.ingreso : "-:-"}
                        </span>
                      </div>

                      <div className="flex items-center justify-between bg-rose-500/10 print:bg-rose-50 border border-rose-500/20 print:border-rose-300 px-1 py-0.5 print:px-1.5 print:py-0.5 rounded text-[8px] md:text-[10px]">
                        <span className="font-bold text-rose-400 print:text-rose-700 tracking-wider">
                          SAL
                        </span>
                        <div className="flex items-center gap-1 font-mono">
                          <span className="text-white print:text-black font-semibold">
                            {hayEgreso ? celda.data.egreso : "-:-"}
                          </span>
                          {hayEgreso && celda.data?.esSiguienteDia && (
                            <span className="text-[7px] md:text-[8px] bg-cyan-600 print:bg-cyan-100 text-white print:text-cyan-800 px-1 py-0.5 rounded font-sans font-bold leading-none">
                              +1 D
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex flex-col lg:flex-row items-center justify-between gap-3 mb-4 shrink-0">
            <div className="flex flex-col sm:flex-row flex-wrap items-center gap-2 w-full lg:w-auto">
              <div className="relative w-full sm:w-64 shrink-0">
                <Search
                  size={16}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                />
                <input
                  type="text"
                  placeholder="Buscar por operario..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  className="w-full bg-[#0A0A0A] border border-zinc-800 text-zinc-200 text-xs pl-9 pr-3 py-2.5 rounded focus:outline-none focus:border-zinc-600"
                />
              </div>

              <div className="flex items-center justify-between w-full sm:w-auto gap-2 bg-[#0A0A0A] border border-zinc-800 rounded px-3 py-2 shrink-0">
                <span className="text-[9px] md:text-[10px] text-zinc-500 font-bold uppercase tracking-widest hidden sm:block">
                  Desde:
                </span>
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  className="bg-transparent border-none text-zinc-200 text-xs focus:outline-none [color-scheme:dark] w-full sm:w-auto"
                />
                <span className="text-[9px] md:text-[10px] text-zinc-500 font-bold uppercase tracking-widest border-l border-zinc-800 pl-2 ml-1 hidden sm:block">
                  Hasta:
                </span>
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  className="bg-transparent border-none text-zinc-200 text-xs focus:outline-none [color-scheme:dark] w-full sm:w-auto"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 w-full lg:w-auto justify-between lg:justify-end shrink-0">
              <div className="flex flex-1 sm:flex-none bg-[#0A0A0A] border border-zinc-800 rounded p-1">
                {["TODOS", "ENTRADA", "SALIDA"].map((tipo) => (
                  <button
                    key={tipo}
                    onClick={() => setFiltroTipo(tipo)}
                    className={`flex-1 sm:flex-none px-2 sm:px-4 py-1.5 text-[9px] md:text-[10px] font-bold uppercase tracking-widest rounded transition-colors cursor-pointer ${
                      filtroTipo === tipo
                        ? "bg-[#FF5A00] text-white"
                        : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    {tipo}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setVista("calendario")}
                className="flex items-center justify-center gap-2 px-3 sm:px-4 py-2 bg-[#FF5A00]/10 border border-[#FF5A00] hover:bg-[#FF5A00] text-white text-[9px] md:text-[10px] font-bold uppercase tracking-widest rounded transition-all cursor-pointer shadow-md shadow-[#FF5A00]/20 shrink-0"
              >
                <CalendarIcon size={14} />
                <span className="hidden sm:inline">CALENDARIO</span>
                <span className="sm:hidden">CALEND.</span>
              </button>
            </div>
          </div>

          <div
            ref={tableContainerRef}
            className="flex-1 min-h-0 border border-zinc-800/80 rounded bg-[#0A0A0A] flex flex-col overflow-hidden relative"
          >
            <div className="w-full h-full overflow-auto">
              <table className="w-full min-w-[720px] text-left border-collapse">
                <thead className="bg-[#050505] border-b border-zinc-800 sticky top-0 z-10 select-none">
                  <tr>
                    <th
                      onClick={() => alternarOrden("fecha_hora")}
                      className="py-3 px-3 sm:px-5 text-[9px] sm:text-[10px] font-bold text-zinc-400 uppercase tracking-widest cursor-pointer hover:text-white transition-colors h-[40px]"
                    >
                      <div className="flex items-center gap-2">
                        <span>Fecha</span>
                        {renderIconoOrden("fecha_hora")}
                      </div>
                    </th>
                    <th
                      onClick={() => alternarOrden("hora")}
                      className="py-3 px-3 sm:px-5 text-[9px] sm:text-[10px] font-bold text-zinc-400 uppercase tracking-widest cursor-pointer hover:text-white transition-colors h-[40px]"
                    >
                      <div className="flex items-center gap-2">
                        <span>Hora</span>
                        {renderIconoOrden("hora")}
                      </div>
                    </th>
                    <th
                      onClick={() => alternarOrden("nombre")}
                      className="py-3 px-3 sm:px-5 text-[9px] sm:text-[10px] font-bold text-zinc-400 uppercase tracking-widest cursor-pointer hover:text-white transition-colors h-[40px]"
                    >
                      <div className="flex items-center gap-2">
                        <span>Operario</span>
                        {renderIconoOrden("nombre")}
                      </div>
                    </th>
                    <th className="py-3 px-3 sm:px-5 text-[9px] sm:text-[10px] font-bold text-zinc-400 uppercase tracking-widest h-[40px]">
                      Categoría Asignada
                    </th>
                    <th
                      onClick={() => alternarOrden("tipo")}
                      className="py-3 px-3 sm:px-5 text-[9px] sm:text-[10px] font-bold text-zinc-400 uppercase tracking-widest cursor-pointer hover:text-white transition-colors text-center h-[40px]"
                    >
                      <div className="flex items-center justify-center gap-2">
                        <span>Evento</span>
                        {renderIconoOrden("tipo")}
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {loading && fichadas.length === 0 ? (
                    <tr>
                      <td
                        colSpan="5"
                        className="py-12 text-center text-xs font-bold text-zinc-500 tracking-wider"
                      >
                        CARGANDO...
                      </td>
                    </tr>
                  ) : fichadasPaginadas.length === 0 ? (
                    <tr>
                      <td
                        colSpan="5"
                        className="py-12 text-center text-xs font-bold text-zinc-500 tracking-wider uppercase"
                      >
                        No se encontraron fichadas
                      </td>
                    </tr>
                  ) : (
                    fichadasPaginadas.map((f) => {
                      const { fechaVisual, horaVisual } = formatearFechaHora(
                        f.fecha_hora,
                      );
                      const esEntrada = f.tipo === "ENTRADA";
                      const codigoCat = asignaciones[f.nombre];
                      const catObj = categoriasUOYEP.find(
                        (c) => c.codigo === codigoCat,
                      );

                      return (
                        <tr
                          key={f.rec_no}
                          className="hover:bg-zinc-900/50 transition-colors h-[49px]"
                        >
                          <td className="py-0 px-3 sm:px-5 text-[11px] sm:text-xs text-zinc-400 tracking-wide">
                            {fechaVisual}
                          </td>
                          <td className="py-0 px-3 sm:px-5 text-[11px] sm:text-xs text-white font-bold tracking-wider font-mono">
                            {horaVisual}
                          </td>
                          <td className="py-0 px-3 sm:px-5 text-[11px] sm:text-xs text-zinc-200 font-bold uppercase tracking-tight truncate max-w-[100px] sm:max-w-none">
                            {f.nombre}
                          </td>
                          <td className="py-0 px-3 sm:px-5 text-[10px] text-[#FF5A00] font-mono uppercase font-bold">
                            {catObj ? catObj.nombre : "-"}
                          </td>
                          <td className="py-0 px-3 sm:px-5 text-center">
                            <span
                              className={`inline-block px-2 sm:px-3 py-1 rounded text-[8px] sm:text-[9px] font-black uppercase tracking-widest border ${
                                esEntrada
                                  ? "border-emerald-500/50 text-emerald-400 bg-emerald-500/10"
                                  : "border-rose-500/50 text-rose-400 bg-rose-500/10"
                              }`}
                            >
                              {f.tipo}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-between mt-3 shrink-0">
            <span className="text-[9px] sm:text-[10px] text-zinc-500 font-bold uppercase tracking-widest">
              PÁGINA {paginaActual} DE {totalPaginas}{" "}
              <span className="lowercase hidden sm:inline">
                ({fichadasOrdenadas.length} registros)
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPaginaActual((p) => Math.max(1, p - 1))}
                disabled={paginaActual === 1}
                className="p-1 sm:p-1.5 border border-zinc-800 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-30 transition-colors cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={() =>
                  setPaginaActual((p) => Math.min(totalPaginas, p + 1))
                }
                disabled={paginaActual === totalPaginas}
                className="p-1 sm:p-1.5 border border-zinc-800 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-30 transition-colors cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {modalCierre && (
        <CierreQuincena
          onCerrar={() => setModalCierre(false)}
          onAbrirDia={abrirDiaDe}
          onAbrirCategorias={() => {
            setModalCierre(false);
            setModalCategoriasAbierto(true);
          }}
        />
      )}
      {modalHistorial && <HistorialCambios operario={operarioSeleccionado} onCerrar={() => setModalHistorial(false)} />}

      {/* MODAL: CONFIGURAR DÍA */}
      {diaConfigurando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#0D0D0D] border border-zinc-800 rounded-xl w-full max-w-md shadow-2xl flex flex-col overflow-hidden text-zinc-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#121212]">
              <div className="flex items-center gap-2.5">
                <Sliders size={18} className="text-[#FF5A00]" />
                <h3 className="text-xs font-black tracking-widest uppercase text-white">
                  Configurar Día: {diaConfigurando.fechaISO}
                </h3>
              </div>
              <button
                onClick={() => setDiaConfigurando(null)}
                className="text-zinc-500 hover:text-white transition-colors p-1 rounded hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-5 text-xs overflow-y-auto max-h-[70vh]">
              {esAdminAsistencia && (
                <FichadasDelDia
                  key={`${operarioSeleccionado}_${diaConfigurando.fechaISO}`}
                  operario={operarioSeleccionado}
                  fechaISO={diaConfigurando.fechaISO}
                  fichadas={fichadasDelDiaConfig}
                  alCambiar={() => cargarFichadas(true)}
                />
              )}
              {resumenDiaConfig && (
                <div className="border border-zinc-800 p-3.5 rounded-lg bg-[#121212]">
                  <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-2">
                    Cómo se liquida este día ({(resumenDiaConfig.total % 1 === 0 ? resumenDiaConfig.total : resumenDiaConfig.total.toFixed(1))} hs en total)
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded bg-zinc-900/70 border border-zinc-800 py-1.5">
                      <div className="text-sm font-black text-zinc-200">{resumenDiaConfig.normales % 1 === 0 ? resumenDiaConfig.normales : resumenDiaConfig.normales.toFixed(1)}</div>
                      <div className="text-[9px] text-zinc-500 uppercase tracking-wider">Normales</div>
                    </div>
                    <div className="rounded bg-amber-500/10 border border-amber-500/30 py-1.5">
                      <div className="text-sm font-black text-amber-300">{resumenDiaConfig.e50 % 1 === 0 ? resumenDiaConfig.e50 : resumenDiaConfig.e50.toFixed(1)}</div>
                      <div className="text-[9px] text-amber-400/80 uppercase tracking-wider">Extra 50%</div>
                    </div>
                    <div className="rounded bg-purple-500/10 border border-purple-500/30 py-1.5">
                      <div className="text-sm font-black text-purple-300">{resumenDiaConfig.e100 % 1 === 0 ? resumenDiaConfig.e100 : resumenDiaConfig.e100.toFixed(1)}</div>
                      <div className="text-[9px] text-purple-400/80 uppercase tracking-wider">Extra 100%</div>
                    </div>
                  </div>
                  {resumenDiaConfig.e100 > 0 && resumenDiaConfig.motivos.length > 0 && (
                    <p className="text-[10px] text-zinc-400 mt-2 leading-snug">
                      Las horas al 100% son por: <span className="text-purple-300 font-semibold">{resumenDiaConfig.motivos.join(", ")}</span>. Las horas que caen dentro de un feriado se pagan dobles aunque el turno haya entrado otro día.
                    </p>
                  )}
                </div>
              )}
              <div className="bg-purple-950/20 border border-purple-800/40 p-3.5 rounded-lg">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formFeriado}
                    onChange={(e) => setFormFeriado(e.target.checked)}
                    className="w-4 h-4 accent-purple-500 mt-0.5 rounded cursor-pointer"
                  />
                  <div>
                    <span className="font-black text-purple-300 uppercase tracking-wider block">
                      Marcar como Día Feriado
                    </span>
                    <p className="text-[10px] text-zinc-400 mt-0.5">
                      Aplica a{" "}
                      <strong className="text-white">toda la empresa</strong>.
                      Todo el tiempo trabajado en este día se liquidará como
                      horas extras dobles (0 hs normales).
                    </p>
                  </div>
                </label>
              </div>

              <div className="border border-zinc-800 p-3.5 rounded-lg bg-[#121212] flex flex-col gap-4">
                <div className="flex items-center gap-1.5 pb-2 border-b border-zinc-800">
                  <span className="font-bold text-[#FF5A00] uppercase tracking-wider text-[11px]">
                    Ajuste Individual: {operarioSeleccionado}
                  </span>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1.5 flex items-center gap-1.5">
                    <Clock size={12} className="text-[#FF5A00]" />
                    Hora de inicio pactada (Opcional):
                  </label>
                  <input
                    type="time"
                    value={formHoraInicio}
                    onChange={(e) => setFormHoraInicio(e.target.value)}
                    placeholder="Ej: 15:00"
                    className="w-full bg-[#18181b] border border-zinc-700 text-white font-mono font-bold text-xs p-2 rounded focus:border-[#FF5A00] outline-none"
                  />
                  <p className="text-[9px] text-zinc-500 mt-1">
                    Dejá vacío si querés usar la fichada real con tolerancia
                    automática.
                  </p>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-2">
                    Régimen de Horas Normales:
                  </label>

                  <div className="space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="tipoHoras"
                        value="ESTANDAR"
                        checked={formTipoHoras === "ESTANDAR"}
                        onChange={() => setFormTipoHoras("ESTANDAR")}
                        className="accent-[#FF5A00]"
                      />
                      <span>Estándar (según la categoría)</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="tipoHoras"
                        value="TODAS_EXTRA"
                        checked={formTipoHoras === "TODAS_EXTRA"}
                        onChange={() => setFormTipoHoras("TODAS_EXTRA")}
                        className="accent-[#FF5A00]"
                      />
                      <span className="text-[#FF5A00] font-bold">
                        Todas las horas son extras (0 hs normales)
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="tipoHoras"
                        value="PERSONALIZADO"
                        checked={formTipoHoras === "PERSONALIZADO"}
                        onChange={() => setFormTipoHoras("PERSONALIZADO")}
                        className="accent-[#FF5A00]"
                      />
                      <span>Personalizado</span>
                    </label>

                    {formTipoHoras === "PERSONALIZADO" && (
                      <div className="pl-6 pt-1 flex items-center gap-2">
                        <span className="text-[10px] text-zinc-400">
                          Cantidad de hs normales:
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="12"
                          value={formHsNormalesPersonalizadas}
                          onChange={(e) =>
                            setFormHsNormalesPersonalizadas(e.target.value)
                          }
                          className="w-20 bg-[#18181b] border border-zinc-700 text-white font-mono font-bold text-xs p-1.5 rounded focus:border-[#FF5A00] outline-none"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-zinc-800 bg-[#121212] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiaConfigurando(null)}
                className="px-4 py-2 text-[10px] font-bold text-zinc-400 hover:text-white uppercase tracking-wider transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardarConfiguracionDia}
                className="bg-[#FF5A00] hover:bg-[#ff6e1f] text-white font-bold uppercase tracking-widest text-[10px] px-5 py-2 rounded transition cursor-pointer shadow-md"
              >
                Guardar Ajuste
              </button>
            </div>
          </div>
        </div>
      )}

      {legajoAbierto && <Legajo operarioInicial={operarioSeleccionado} onCerrar={() => { setLegajoAbierto(false); setJustifVersion((v) => v + 1); }} />}

      {/* Chat flotante: dudas sobre la liquidación del operario seleccionado (misma IA y reglas que el PDF). */}
      <LiquidacionChat operario={operarioSeleccionado} mes={`${mesCalendario.anio}-${String(mesCalendario.mes + 1).padStart(2, "0")}`} />

      {/* MODAL: ASIGNACIÓN DE CATEGORÍAS */}
      {modalCategoriasAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#0D0D0D] border border-zinc-800 rounded-xl w-full max-w-2xl shadow-2xl flex flex-col overflow-hidden text-zinc-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#121212]">
              <div className="flex items-center gap-2.5">
                <Tag size={18} className="text-[#FF5A00]" />
                <h3 className="text-xs font-black tracking-widest uppercase text-white">
                  Asignar Categorías a Operarios (UOYEP)
                </h3>
              </div>
              <button
                onClick={() => setModalCategoriasAbierto(false)}
                className="text-zinc-500 hover:text-white transition-colors p-1 rounded hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto custom-scrollbar max-h-[60vh] space-y-4">
              <div className="bg-[#121212] p-3 rounded-lg border border-zinc-800 text-[11px] text-zinc-400">
                Asigná a cada operario su categoría según el CCT UOYEP. Los
                valores por hora se actualizan de forma automática según el
                período seleccionado en la cabecera.
              </div>

              <details className="bg-[#121212] rounded-lg border border-zinc-800 text-[11px] text-zinc-400">
                <summary className="p-3 cursor-pointer font-bold uppercase tracking-wider text-zinc-300">
                  Categorías de sueldo mensual
                </summary>
                <div className="p-3 pt-0 space-y-2">
                  <p>
                    En una categoría mensual el valor de la escala es el sueldo
                    del mes: la hora normal se calcula dividiéndolo por{" "}
                    {HORAS_MENSUALES} y sobre esa hora se aplican los recargos.
                    En “Automático” se considera mensual un valor de $100.000 o
                    más.
                  </p>
                  {categoriasUOYEP.map((c) => {
                    const val = mapaValoresPeriodoActivo[c.codigo] || 0;
                    const marca =
                      c.pago_mensual === 1 || c.pago_mensual === true
                        ? "MENSUAL"
                        : c.pago_mensual === 0 || c.pago_mensual === false
                          ? "HORA"
                          : "";
                    return (
                      <div
                        key={c.codigo}
                        className="flex items-center justify-between gap-3"
                      >
                        <span className="truncate flex-1 text-zinc-300 uppercase">
                          {c.nombre} (${val.toLocaleString("es-AR")})
                        </span>
                        <select
                          value={marca}
                          onChange={(e) =>
                            cambiarPagoCategoria(c.codigo, e.target.value)
                          }
                          className="bg-[#18181b] border border-zinc-700 text-xs font-bold text-white rounded p-1.5 outline-none cursor-pointer"
                        >
                          <option value="">
                            Automático (
                            {esMensual(null, val) ? "mensual" : "por hora"})
                          </option>
                          <option value="HORA">Por hora</option>
                          <option value="MENSUAL">Mensual</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              </details>

              <div className="divide-y divide-zinc-800/80 border border-zinc-800 rounded-lg overflow-hidden bg-[#101010]">
                {listaOperarios.map((op) => {
                  const categoriaAsignada = asignaciones[op.nombre] || "";

                  return (
                    <div
                      key={op.nombre}
                      className="p-3 flex items-center justify-between gap-4 hover:bg-zinc-800/30 transition-colors"
                    >
                      <span className="text-xs font-bold text-white uppercase tracking-wider truncate flex-1">
                        {op.nombre}
                      </span>

                      <div className="w-72 shrink-0">
                        <select
                          value={categoriaAsignada}
                          onChange={(e) =>
                            cambiarAsignacion(op.nombre, e.target.value)
                          }
                          className="w-full bg-[#18181b] border border-zinc-700 text-xs font-bold text-white rounded p-2 focus:border-[#FF5A00] outline-none cursor-pointer uppercase"
                        >
                          <option value="">-- Sin categoría --</option>
                          {categoriasUOYEP.map((c) => {
                            const val = mapaValoresPeriodoActivo[c.codigo] || 0;
                            const mens = esMensual(c.pago_mensual, val);
                            return (
                              <option key={c.codigo} value={c.codigo}>
                                {c.nombre} (${val.toLocaleString("es-AR")}
                                {mens ? "/mes" : ""})
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-zinc-800 bg-[#121212] flex justify-end">
              <button
                onClick={() => setModalCategoriasAbierto(false)}
                className="bg-white hover:bg-zinc-200 text-black font-bold uppercase tracking-widest text-xs px-5 py-2.5 rounded transition cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RENDERIZADO IMPRESIÓN POR LOTE */}
      {imprimiendoLote && (
        <div className="hidden print:block w-full">
          {operariosSeleccionadosModal.map((nombreOp, idx) => {
            const mapaOp = calcularDatosCalendario(
              nombreOp,
              fichadasSinRebotes,
            );
            const { celdasMes: celdasOp } = generarCeldasMes(
              mesExportMulti.anio,
              mesExportMulti.mes,
              mapaOp,
            );

            return (
              <div
                key={nombreOp}
                className={`hoja-operario-impresion w-full bg-white print:p-2 mb-8 print:mb-0 ${
                  idx === 0 ? "print:pt-8" : "print:pt-1"
                }`}
              >
                <div className="flex items-center justify-between pb-3 mb-2 border-b border-gray-300">
                  <h2 className="text-sm font-black tracking-widest text-black uppercase flex items-center gap-2">
                    <span>
                      {NOMBRES_MESES[mesExportMulti.mes]} {mesExportMulti.anio}
                    </span>
                    <span className="text-[#FF5A00]">({nombreOp})</span>
                  </h2>
                </div>

                <div className="grid grid-cols-7 gap-2 pb-2">
                  {["LU", "MA", "MI", "JU", "VI", "SÁ", "DO"].map((dia) => (
                    <div
                      key={dia}
                      className="text-center text-[10px] font-bold text-zinc-800 uppercase tracking-widest"
                    >
                      {dia}
                    </div>
                  ))}
                </div>

                <div
                  className="grid grid-cols-7 gap-2 cf-print-grid"
                  style={{ "--cf-filas": Math.ceil(celdasOp.length / 7) }}
                >
                  {celdasOp.map((celda, cIdx) => {
                    if (!celda) {
                      return (
                        <div
                          key={`empty-lote-${nombreOp}-${cIdx}`}
                          className="rounded border border-transparent min-h-[88px]"
                        />
                      );
                    }

                    const hayIngreso = !!celda.data?.ingreso;
                    const hayEgreso = !!celda.data?.egreso;
                    const tieneDatos = hayIngreso || hayEgreso;
                    const esNoche = celda.data?.esNoche;
                    const esFeriado = !!celda.data?.esFeriado;
                    const hsExtras =
                      (celda.data?.horasExtrasDiurnas || 0) +
                      (celda.data?.horasExtrasNocturnas || 0);

                    const [anioL, mesL, diaL] = celda.fechaISO
                      .split("-")
                      .map(Number);
                    const diaSemanaL = new Date(anioL, mesL - 1, diaL).getDay();
                    const esLunesAViernesL = diaSemanaL >= 1 && diaSemanaL <= 5;
                    const yaPasoL = celda.fechaISO < hoyISO;
                    const esAusenteSemanaL =
                      esLunesAViernesL && !tieneDatos && !esFeriado && yaPasoL;

                    if (!tieneDatos) {
                      return (
                        <div
                          key={celda.fechaISO}
                          className={`rounded border flex items-center justify-center min-h-[88px] ${
                            esFeriado
                              ? "border-purple-300 bg-purple-50"
                              : esAusenteSemanaL
                                ? "border-red-200 bg-red-50/60"
                                : "border-gray-200 bg-gray-50/60"
                          }`}
                        >
                          <span
                            className={`text-sm font-bold ${
                              esFeriado
                                ? "text-purple-600"
                                : esAusenteSemanaL
                                  ? "text-red-500"
                                  : "text-gray-400"
                            }`}
                          >
                            {celda.numero}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={celda.fechaISO}
                        className="rounded border border-gray-300 bg-white p-2.5 flex flex-col justify-between min-h-[88px]"
                      >
                        <div className="flex items-center justify-between shrink-0 mb-2">
                          <span className="text-xs font-black text-black">
                            {celda.numero}
                          </span>
                          <div className="flex items-center gap-1">
                            {hsExtras > 0 && (
                              <span className="text-[8px] font-mono font-black text-zinc-800">
                                +
                                {hsExtras % 1 === 0
                                  ? hsExtras
                                  : hsExtras.toFixed(1)}
                                h ext
                              </span>
                            )}
                            {esNoche ? (
                              <Moon size={14} className="text-cyan-600" />
                            ) : (
                              <Sun size={14} className="text-amber-500" />
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5 min-h-0 justify-center font-mono">
                          <div className="flex items-center justify-between bg-emerald-50 border border-emerald-300 px-2 py-1 rounded text-[10px]">
                            <span className="font-bold text-emerald-700 tracking-wider">
                              ENT
                            </span>
                            <span className="text-black font-semibold">
                              {hayIngreso ? celda.data.ingreso : "-:-"}
                            </span>
                          </div>

                          <div className="flex items-center justify-between bg-rose-50 border border-rose-300 px-2 py-1 rounded text-[10px]">
                            <span className="font-bold text-rose-700 tracking-wider">
                              SAL
                            </span>
                            <div className="flex items-center gap-1">
                              <span className="text-black font-semibold">
                                {hayEgreso ? celda.data.egreso : "-:-"}
                              </span>
                              {hayEgreso && celda.data?.esSiguienteDia && (
                                <span className="text-[8px] bg-cyan-100 text-cyan-800 px-1 py-0.5 rounded font-sans font-bold leading-none">
                                  +1 D
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: EXPORTAR VARIOS OPERARIOS */}
      {modalVariosAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-[#0D0D0D] border border-zinc-800 rounded-xl w-full max-w-lg shadow-[0_0_50px_rgba(0,0,0,0.9)] flex flex-col overflow-hidden text-zinc-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#121212]">
              <div className="flex items-center gap-2.5">
                <Users size={18} className="text-[#FF5A00]" />
                <h3 className="text-xs font-black tracking-widest uppercase text-white">
                  Exportar Varios Operarios
                </h3>
              </div>
              <button
                onClick={() => setModalVariosAbierto(false)}
                className="text-zinc-500 hover:text-white transition-colors p-1 rounded hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4">
              <div>
                <label className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1.5">
                  Mes a Exportar
                </label>
                <select
                  value={`${mesExportMulti.anio}-${mesExportMulti.mes}`}
                  onChange={(e) => {
                    const [anio, mes] = e.target.value.split("-").map(Number);
                    setMesExportMulti({ anio, mes });
                  }}
                  className="w-full bg-[#141414] border border-zinc-800 text-xs font-bold text-white rounded px-3 py-2.5 focus:border-[#FF5A00] outline-none cursor-pointer uppercase tracking-wider"
                >
                  {mesesDisponibles.map((item) => (
                    <option
                      key={`${item.anio}-${item.mes}`}
                      value={`${item.anio}-${item.mes}`}
                    >
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                    Operarios Seleccionados (
                    {operariosSeleccionadosModal.length}/{listaOperarios.length}
                    )
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setOperariosSeleccionadosModal(
                          listaOperarios.map((o) => o.nombre),
                        )
                      }
                      className="text-[9px] font-bold text-[#FF5A00] hover:underline uppercase tracking-wider cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-zinc-700">|</span>
                    <button
                      type="button"
                      onClick={() => setOperariosSeleccionadosModal([])}
                      className="text-[9px] font-bold text-zinc-500 hover:text-zinc-300 uppercase tracking-wider cursor-pointer"
                    >
                      Ninguno
                    </button>
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto custom-scrollbar border border-zinc-800 rounded bg-[#101010] p-2 divide-y divide-zinc-900">
                  {listaOperarios.map((op) => {
                    const checked = operariosSeleccionadosModal.includes(
                      op.nombre,
                    );
                    return (
                      <label
                        key={op.nombre}
                        className="flex items-center gap-3 py-2 px-2 hover:bg-zinc-800/40 rounded cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setOperariosSeleccionadosModal((prev) => [
                                ...prev,
                                op.nombre,
                              ]);
                            } else {
                              setOperariosSeleccionadosModal((prev) =>
                                prev.filter((n) => n !== op.nombre),
                              );
                            }
                          }}
                          className="accent-[#FF5A00] w-4 h-4 rounded cursor-pointer"
                        />
                        <span className="text-xs font-bold text-zinc-300 uppercase tracking-wide">
                          {op.nombre}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-zinc-800 bg-[#121212]">
              <button
                onClick={() => setModalVariosAbierto(false)}
                className="px-4 py-2 text-[10px] font-bold text-zinc-400 hover:text-white uppercase tracking-wider transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                disabled={operariosSeleccionadosModal.length === 0}
                onClick={ejecutarExportacionLote}
                className="bg-[#FFD700] hover:bg-white text-black font-bold uppercase tracking-widest text-[10px] px-4 py-2 rounded transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-sm flex items-center gap-1.5"
              >
                <Download size={13} />
                <span>
                  Exportar ({operariosSeleccionadosModal.length}) Páginas
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
