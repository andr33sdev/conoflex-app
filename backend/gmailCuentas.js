"use strict";
// Cuentas de Gmail por usuario: cada usuario vincula SU cuenta y sus borradores quedan en ella.
// Guarda el refresh_token por usuario y arma un cliente OAuth autenticado con refresco automático.
const { google } = require("googleapis");

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.modify",
];

function redirectUri(isLocal) {
  if (process.env.GOOGLE_REDIRECT_URI && !isLocal) return process.env.GOOGLE_REDIRECT_URI;
  return isLocal
    ? "http://localhost:5173/auth/google/callback"
    : "https://conoflex-app.vercel.app/auth/google/callback";
}

function nuevoClienteOAuth(isLocal) {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri(isLocal),
  );
}

async function asegurarTablaGmailCuentas(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS gmail_cuentas (
      usuario_id INT PRIMARY KEY,
      email VARCHAR(255) NULL,
      refresh_token TEXT NULL,
      access_token TEXT NULL,
      expiry BIGINT NULL,
      scope TEXT NULL,
      conectado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      actualizado_en DATETIME NULL
    )`);
}

// Guarda/actualiza los tokens de un usuario tras el consentimiento de Google.
async function guardarTokens(db, usuarioId, email, tokens) {
  await db.query(
    `INSERT INTO gmail_cuentas (usuario_id, email, refresh_token, access_token, expiry, scope, conectado_en)
     VALUES (?,?,?,?,?,?,NOW())
     ON DUPLICATE KEY UPDATE
       email = VALUES(email),
       refresh_token = COALESCE(VALUES(refresh_token), refresh_token),
       access_token = VALUES(access_token),
       expiry = VALUES(expiry),
       scope = VALUES(scope),
       conectado_en = NOW()`,
    [usuarioId, email || null, tokens.refresh_token || null, tokens.access_token || null, tokens.expiry_date || null, tokens.scope || null],
  );
}

// Cliente Gmail autenticado para un usuario (lanza 401 si no conectó su cuenta).
async function gmailDeUsuario(db, usuarioId) {
  const [[c]] = await db.query("SELECT * FROM gmail_cuentas WHERE usuario_id = ?", [usuarioId]);
  if (!c || !c.refresh_token) {
    const e = new Error("Este usuario todavía no vinculó su cuenta de Gmail.");
    e.status = 401; e.codigo = "GMAIL_NO_CONECTADO";
    throw e;
  }
  const client = nuevoClienteOAuth(false);
  client.setCredentials({
    refresh_token: c.refresh_token,
    access_token: c.access_token || undefined,
    expiry_date: c.expiry ? Number(c.expiry) : undefined,
    scope: c.scope || undefined,
  });
  // Persistimos los tokens que Google va refrescando, para no perder el acceso.
  client.on("tokens", (t) => {
    db.query(
      "UPDATE gmail_cuentas SET access_token = COALESCE(?, access_token), expiry = COALESCE(?, expiry), refresh_token = COALESCE(?, refresh_token), actualizado_en = NOW() WHERE usuario_id = ?",
      [t.access_token || null, t.expiry_date || null, t.refresh_token || null, usuarioId],
    ).catch(() => {});
  });
  return google.gmail({ version: "v1", auth: client });
}

// Estado de conexión de un usuario (para la UI).
async function estadoDeUsuario(db, usuarioId) {
  const [[c]] = await db.query(
    "SELECT email, conectado_en, (refresh_token IS NOT NULL) AS tiene FROM gmail_cuentas WHERE usuario_id = ?",
    [usuarioId],
  );
  if (!c || !c.tiene) return { conectado: false };
  return { conectado: true, email: c.email, desde: c.conectado_en };
}

async function desconectarUsuario(db, usuarioId) {
  await db.query("DELETE FROM gmail_cuentas WHERE usuario_id = ?", [usuarioId]);
}

// Lista para el admin: todos los usuarios con el estado de su vínculo de Gmail.
async function listarCuentas(db) {
  const [rows] = await db.query(
    `SELECT u.id AS usuario_id, u.nombre, u.email AS email_usuario, u.rol,
            g.email AS gmail, g.conectado_en
       FROM usuarios u
       LEFT JOIN gmail_cuentas g ON g.usuario_id = u.id AND g.refresh_token IS NOT NULL
      ORDER BY (g.email IS NOT NULL) DESC, u.nombre ASC`,
  );
  return rows.map((r) => ({
    usuario_id: r.usuario_id, nombre: r.nombre, email_usuario: r.email_usuario, rol: r.rol,
    conectado: !!r.gmail, gmail: r.gmail || null, desde: r.conectado_en || null,
  }));
}

module.exports = {
  SCOPES, redirectUri, nuevoClienteOAuth,
  asegurarTablaGmailCuentas, guardarTokens, gmailDeUsuario, estadoDeUsuario, desconectarUsuario, listarCuentas,
};
