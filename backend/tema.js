"use strict";
// Tema visual (oscuro/claro) y color de acento, guardados POR USUARIO en el servidor:
// valen igual en el celular y en la computadora.
const TEMAS = ["oscuro", "claro"];
const normalizarTema = (t) => (TEMAS.includes(String(t || "").toLowerCase()) ? String(t).toLowerCase() : null);

// Acentos permitidos (clave -> color). Se guarda la clave, nunca un color libre del cliente.
const ACENTOS = {
  naranja: "#FF5A00",
  verde: "#1D9E75",
  azul: "#2F80ED",
  violeta: "#7F77DD",
  rosa: "#D4537E",
};
const ACENTO_DEFECTO = "naranja";
const normalizarAcento = (a) => (Object.prototype.hasOwnProperty.call(ACENTOS, String(a || "").toLowerCase()) ? String(a).toLowerCase() : null);

async function asegurarColumnaTema(db) {
  const [cols] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME IN ('tema','acento')");
  const tiene = new Set(cols.map((c) => c.COLUMN_NAME));
  if (!tiene.has("tema")) await db.query("ALTER TABLE usuarios ADD COLUMN tema VARCHAR(8) NULL");
  if (!tiene.has("acento")) await db.query("ALTER TABLE usuarios ADD COLUMN acento VARCHAR(16) NULL");
}

function registrarRutasTema(app, { db, autenticarToken }) {
  app.get("/api/mi-tema", autenticarToken, async (req, res) => {
    try {
      const [[u]] = await db.query("SELECT tema FROM usuarios WHERE id = ?", [req.user?.id]);
      res.json({ tema: normalizarTema(u?.tema) || "oscuro" });
    } catch (e) {
      console.error("[tema] leer:", e.message);
      res.status(500).json({ error: "No pude leer tu tema." });
    }
  });
  app.put("/api/mi-tema", autenticarToken, async (req, res) => {
    const tema = normalizarTema(req.body?.tema);
    if (!tema) return res.status(400).json({ error: "El tema tiene que ser “oscuro” o “claro”." });
    try {
      const [r] = await db.query("UPDATE usuarios SET tema = ? WHERE id = ?", [tema, req.user?.id]);
      if (!r.affectedRows) return res.status(404).json({ error: "No encontré tu usuario." });
      res.json({ success: true, tema });
    } catch (e) {
      console.error("[tema] guardar:", e.message);
      res.status(500).json({ error: "No pude guardar tu tema." });
    }
  });

  // Color de acento del usuario.
  app.get("/api/mi-acento", autenticarToken, async (req, res) => {
    try {
      const [[u]] = await db.query("SELECT acento FROM usuarios WHERE id = ?", [req.user?.id]);
      const clave = normalizarAcento(u?.acento) || ACENTO_DEFECTO;
      res.json({ acento: clave, color: ACENTOS[clave], acentos: ACENTOS });
    } catch (e) {
      console.error("[tema] leer acento:", e.message);
      res.status(500).json({ error: "No pude leer tu color." });
    }
  });
  app.put("/api/mi-acento", autenticarToken, async (req, res) => {
    const acento = normalizarAcento(req.body?.acento);
    if (!acento) return res.status(400).json({ error: "Ese color no está disponible." });
    try {
      const [r] = await db.query("UPDATE usuarios SET acento = ? WHERE id = ?", [acento, req.user?.id]);
      if (!r.affectedRows) return res.status(404).json({ error: "No encontré tu usuario." });
      res.json({ success: true, acento, color: ACENTOS[acento] });
    } catch (e) {
      console.error("[tema] guardar acento:", e.message);
      res.status(500).json({ error: "No pude guardar tu color." });
    }
  });
}

module.exports = { TEMAS, normalizarTema, asegurarColumnaTema, registrarRutasTema, ACENTOS, ACENTO_DEFECTO, normalizarAcento };
