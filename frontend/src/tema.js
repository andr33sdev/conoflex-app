// Tema oscuro/claro y color de acento. Lo que manda es lo guardado en el servidor para el usuario
// (vale en todos sus dispositivos); localStorage es solo una copia para que la pantalla no parpadee al abrir.
import { useSyncExternalStore } from "react";
import { getApiUrl } from "./apiConfig";

const CLAVE_ULTIMO = "tema_conoflex_ultimo";
const clavePorUsuario = (id) => `tema_conoflex_${id}`;
const valido = (t) => (t === "claro" || t === "oscuro" ? t : null);

// Acentos permitidos (clave -> color). Debe coincidir con el backend (backend/tema.js).
export const ACENTOS = {
  naranja: "#FF5A00",
  verde: "#1D9E75",
  azul: "#2F80ED",
  violeta: "#7F77DD",
  rosa: "#D4537E",
};
export const ACENTO_DEFECTO = "naranja";
const A_ULTIMO = "acento_conoflex_ultimo";
const claveAcento = (id) => `acento_conoflex_${id}`;
const validoA = (a) => (Object.prototype.hasOwnProperty.call(ACENTOS, a) ? a : null);

const leer = (k) => {
  try { return localStorage.getItem(k); } catch { return null; }
};
const escribir = (k, v) => {
  try { localStorage.setItem(k, v); } catch { /* sin almacenamiento: queda en memoria */ }
};

let actual = valido(leer(CLAVE_ULTIMO)) || "oscuro";
let actualAcento = validoA(leer(A_ULTIMO)) || ACENTO_DEFECTO;
let usuarioId = null;
const oyentes = new Set();
const oyentesA = new Set();

function aplicar(t) {
  actual = t;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.tema = t;
    document.documentElement.style.colorScheme = t === "claro" ? "light" : "dark";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "claro" ? "#f4f4f5" : "#0e0e11");
  }
  escribir(CLAVE_ULTIMO, t);
  if (usuarioId) escribir(clavePorUsuario(usuarioId), t);
  oyentes.forEach((f) => f());
}

function aplicarAcento(a) {
  actualAcento = a;
  if (typeof document !== "undefined") {
    const el = document.documentElement;
    // Desactivamos las transiciones mientras cambia el color, así no se anima un fade feo entre acentos.
    el.classList.add("cf-cambiando-acento");
    el.style.setProperty("--cono", ACENTOS[a]);
    void el.offsetWidth; // forzar reflow con las transiciones apagadas
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => el.classList.remove("cf-cambiando-acento"));
    else el.classList.remove("cf-cambiando-acento");
  }
  escribir(A_ULTIMO, a);
  if (usuarioId) escribir(claveAcento(usuarioId), a);
  oyentesA.forEach((f) => f());
}

aplicar(actual);
aplicarAcento(actualAcento);

/** Al iniciar sesión (o abrir la app con sesión): usa la copia local al instante y confirma con el servidor. */
export async function sincronizarTema(usuario) {
  if (!usuario?.id) {
    usuarioId = null;
    return;
  }
  usuarioId = usuario.id;
  aplicar(valido(usuario.tema) || valido(leer(clavePorUsuario(usuario.id))) || actual);
  aplicarAcento(validoA(usuario.acento) || validoA(leer(claveAcento(usuario.id))) || actualAcento);
  try {
    const res = await fetch(getApiUrl("/api/mi-tema"));
    if (res.ok) {
      const d = await res.json();
      if (usuarioId === usuario.id && valido(d.tema)) aplicar(d.tema);
    }
  } catch { /* sin conexión: queda la copia local */ }
  try {
    const res = await fetch(getApiUrl("/api/mi-acento"));
    if (res.ok) {
      const d = await res.json();
      if (usuarioId === usuario.id && validoA(d.acento)) aplicarAcento(d.acento);
    }
  } catch { /* sin conexión: queda la copia local */ }
}

export function olvidarUsuarioTema() {
  usuarioId = null;
  aplicar("oscuro");
  aplicarAcento(ACENTO_DEFECTO);
}

/** Cambia el tema y lo guarda en el servidor. Devuelve false si no se pudo guardar (queda aplicado en este dispositivo). */
export async function cambiarTema(t) {
  const nuevo = valido(t);
  if (!nuevo) return true;
  aplicar(nuevo);
  try {
    const res = await fetch(getApiUrl("/api/mi-tema"), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tema: nuevo }) });
    return res.ok;
  } catch { return false; }
}

/** Cambia el color de acento y lo guarda en el servidor. Devuelve false si no se pudo guardar. */
export async function cambiarAcento(a) {
  const nuevo = validoA(a);
  if (!nuevo) return true;
  aplicarAcento(nuevo);
  try {
    const res = await fetch(getApiUrl("/api/mi-acento"), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acento: nuevo }) });
    return res.ok;
  } catch { return false; }
}

export function useTema() {
  return useSyncExternalStore(
    (f) => { oyentes.add(f); return () => oyentes.delete(f); },
    () => actual,
  );
}

export function useAcento() {
  return useSyncExternalStore(
    (f) => { oyentesA.add(f); return () => oyentesA.delete(f); },
    () => actualAcento,
  );
}
