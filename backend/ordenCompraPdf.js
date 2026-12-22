"use strict";
// Orden de Compra en PDF con la marca de la empresa emisora (Conoplas / Serenplas), para que
// Aldana se la mande al proveedor por WhatsApp cuando se confirma la compra.
const { Pdf, logoConoflex } = require("./agentes/pdf");

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
const NARANJA = "#FF5A00";
const AMARILLO = "#FFD60A";
const GRIS = "#6b7280";
const TINTA = "#1f2430";

const fFecha = (d) => new Date(d).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaEntrega = (f) => {
  if (!f) return "A convenir";
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? "A convenir" : fFecha(d);
};
function recortar(pdf, txt, size, max) {
  // El generador no mide con precisión, así que acotamos por cantidad de caracteres aproximada.
  const t = String(txt || "");
  const maxCar = Math.max(8, Math.floor(max / (size * 0.52)));
  return t.length > maxCar ? t.slice(0, maxCar - 1) + "…" : t;
}

/**
 * Arma el PDF de una orden de compra.
 * @returns {{nombre:string, datos:Buffer}}
 */
function ordenCompraPdf({ oc, items = [] }) {
  const pdf = new Pdf();
  const empresa = oc.empresa_nombre || oc.empresa || "Conoflex";

  // Encabezado con marca de la empresa emisora
  pdf.rect(0, 0, A4.w, 86, "#14141a");
  pdf.rect(0, 86, A4.w, 4, NARANJA);
  logoConoflex(pdf, 38, 20, 46);
  pdf.texto(M + 46, 44, empresa.toUpperCase(), { size: 20, negrita: true, color: "#ffffff" });
  pdf.texto(M + 46, 60, `CUIT ${oc.empresa_cuit || ""}`, { size: 9, color: AMARILLO });
  pdf.texto(A4.w - M, 40, "ORDEN DE COMPRA", { size: 15, negrita: true, color: "#ffffff", alinear: "der" });
  pdf.texto(A4.w - M, 58, `N° ${oc.numero}`, { size: 11, negrita: true, color: "#c9ccd6", alinear: "der" });
  pdf.texto(A4.w - M, 72, `Fecha: ${fFecha(oc.creado_en || new Date())}`, { size: 8.5, color: "#c9ccd6", alinear: "der" });

  let y = 120;
  // Proveedor + entrega
  pdf.texto(M, y, "Proveedor", { size: 8.5, negrita: true, color: GRIS });
  pdf.texto(M, y + 16, recortar(pdf, oc.proveedor_nombre || "", 13, 320), { size: 13, negrita: true, color: TINTA });
  if (oc.proveedor_contacto) pdf.texto(M, y + 32, `Contacto: ${oc.proveedor_contacto}`, { size: 9, color: GRIS });
  pdf.texto(A4.w - M, y, "Entrega preferente", { size: 8.5, negrita: true, color: GRIS, alinear: "der" });
  pdf.texto(A4.w - M, y + 16, fechaEntrega(oc.fecha_preferente), { size: 12, negrita: true, color: TINTA, alinear: "der" });
  y += 54;

  // Tabla de ítems (cantidad + producto). El precio no se detalla por renglón.
  const colCant = M;
  const colProd = M + 70;
  pdf.rect(M, y, A4.w - 2 * M, 24, "#f3f4f6");
  pdf.texto(colCant, y + 16, "Cantidad", { size: 9, negrita: true, color: GRIS });
  pdf.texto(colProd, y + 16, "Material", { size: 9, negrita: true, color: GRIS });
  y += 24;
  for (const l of items) {
    if (y > 700) { pdf.nueva(); y = 60; }
    pdf.texto(colCant, y + 16, `${Number(l.cantidad)} ${l.unidad || "u"}`, { size: 10, color: TINTA });
    pdf.texto(colProd, y + 16, recortar(pdf, l.nombre, 10, A4.w - M - colProd), { size: 10, color: TINTA });
    if (l.codigo) pdf.texto(colProd, y + 28, String(l.codigo), { size: 7.5, color: GRIS });
    y += 34;
    pdf.linea(M, y, A4.w - M, y, "#e5e7eb", 0.5);
  }

  // Condiciones acordadas
  y += 18;
  pdf.rect(M, y, A4.w - 2 * M, oc.observaciones ? 92 : 74, "#f6f7f9");
  pdf.texto(M + 14, y + 20, "CONDICIONES ACORDADAS", { size: 9, negrita: true, color: NARANJA });
  pdf.texto(M + 14, y + 38, `Precio: ${oc.precio_acordado != null ? pesos(oc.precio_acordado) : "a confirmar"}`, { size: 10.5, negrita: true, color: TINTA });
  pdf.texto(M + 14, y + 54, `Disponibilidad: ${oc.disponibilidad_acordada || "a confirmar"}`, { size: 10.5, color: TINTA });
  if (oc.observaciones) pdf.texto(M + 14, y + 72, `Obs.: ${recortar(pdf, oc.observaciones, 9, A4.w - 2 * M - 40)}`, { size: 9, color: GRIS });

  // Pie
  const pieY = A4.h - 60;
  pdf.linea(M, pieY, A4.w - M, pieY, "#e5e7eb", 0.6);
  pdf.texto(M, pieY + 18, `${empresa} · CUIT ${oc.empresa_cuit || ""} · Orden de compra ${oc.numero}`, { size: 8.5, color: GRIS });
  pdf.texto(M, pieY + 32, "Documento emitido por el área de compras. Ante dudas, responder por este medio.", { size: 8.5, color: GRIS });

  return { nombre: `OC_${oc.numero}.pdf`, datos: pdf.build() };
}

module.exports = { ordenCompraPdf };
