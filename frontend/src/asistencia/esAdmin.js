/** Solo administración corrige fichadas (el servidor lo vuelve a verificar). */
export function esAdminLocal() {
  try {
    const u = JSON.parse(localStorage.getItem("usuario_conoflex") || "null");
    return String(u?.rol || "").toUpperCase() === "ADMIN";
  } catch {
    return false;
  }
}

function rolActual() {
  try {
    const u = JSON.parse(localStorage.getItem("usuario_conoflex") || "null");
    return String(u?.rol || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  } catch {
    return "";
  }
}

/** El legajo lo ven ADMIN, PRODUCCION y RRHH (el servidor lo vuelve a verificar). */
export function puedeVerLegajo() {
  const rol = rolActual();
  return rol === "ADMIN" || rol === "PRODUCCION" || rol === "RRHH";
}

/** RRHH ve el legajo pero no puede cargar ni modificar nada: modo solo lectura. */
export function legajoSoloLectura() {
  return rolActual() === "RRHH";
}
