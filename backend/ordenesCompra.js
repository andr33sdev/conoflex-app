// Órdenes de Compra (OC)
// -----------------------------------------------------------------------------
// Una OC es para UN solo proveedor (no se mezclan proveedores) y se emite desde una de las dos
// empresas del grupo (Conoplas / Serenplas), con numeración correlativa por empresa.
// El precio de cada renglón se levanta del costo interno de la materia prima (mp_costos): es un
// precio de REFERENCIA interno, nunca se le muestra al proveedor. Aldana lo usa de parámetro.
//
// Flujo de estados:
//   BORRADOR    recién creada por compras, todavía no intervino Aldana
//   NEGOCIANDO  se apretó "Aldana entra en acción": está pidiendo precio y disponibilidad
//   ACORDADO    Aldana cerró con el proveedor; espera el visto bueno de compras (Laura)
//   APROBADA    compras aprobó precio y disponibilidad
//   FACTURA     se le pidió la factura al proveedor
//   ENVIADA     se le envió la OC al proveedor
//   CANCELADA
// (En este primer entregable se manejan BORRADOR → NEGOCIANDO y la aprobación; la conversación
//  real de Aldana con el proveedor se conecta en el paso siguiente.)

const aldanaOC = require("./ordenesCompraAldana");

// Últimos 10 dígitos del teléfono: así se matchea una OC con su conversación de WhatsApp sin
// depender del formato (con/sin +54, 9, guiones), igual que el ruteo de Francisco con el proveedor.
const ult10 = (tel) => String(tel || "").replace(/\D/g, "").slice(-10);

const EMPRESAS = {
  CONOPLAS: { nombre: "Conoplas", cuit: "30-71497140-5", prefijo: "CONO" },
  SERENPLAS: { nombre: "Serenplas", cuit: "30-71059949-8", prefijo: "SEREN" },
};

const ESTADOS = ["BORRADOR", "NEGOCIANDO", "ACORDADO", "APROBADA", "FACTURA", "ENVIADA", "CANCELADA"];

async function asegurarTablasOC(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ordenes_compra (
      id INT AUTO_INCREMENT PRIMARY KEY,
      numero VARCHAR(30) NOT NULL,
      empresa VARCHAR(20) NOT NULL,
      empresa_cuit VARCHAR(20) NULL,
      proveedor_id INT NULL,
      proveedor_nombre VARCHAR(255) NULL,
      proveedor_telefono VARCHAR(60) NULL,
      proveedor_contacto VARCHAR(120) NULL,
      direccion_entrega VARCHAR(300) NULL,
      fecha_preferente DATE NULL,
      estado VARCHAR(20) NOT NULL DEFAULT 'BORRADOR',
      total_referencia DECIMAL(14,2) NULL,
      precio_acordado DECIMAL(14,2) NULL,
      disponibilidad_acordada VARCHAR(255) NULL,
      observaciones TEXT NULL,
      aldana_en DATETIME NULL,
      aprobada_por VARCHAR(120) NULL,
      aprobada_en DATETIME NULL,
      creado_por_id INT NULL,
      creado_por VARCHAR(120) NULL,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_numero (numero),
      INDEX idx_fecha (creado_en),
      INDEX idx_prov (proveedor_id),
      INDEX idx_estado (estado)
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS orden_compra_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      oc_id INT NOT NULL,
      materia_prima_id INT NULL,
      codigo VARCHAR(60) NULL,
      nombre VARCHAR(255) NULL,
      unidad VARCHAR(20) NULL,
      cantidad DECIMAL(14,3) NOT NULL DEFAULT 1,
      precio_unitario DECIMAL(14,2) NULL,
      subtotal DECIMAL(14,2) NULL,
      INDEX idx_oc (oc_id),
      INDEX idx_mp (materia_prima_id)
    )`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS oc_contadores (
      empresa VARCHAR(20) PRIMARY KEY,
      ultimo INT NOT NULL DEFAULT 0
    )`);
  // El permiso del módulo arranca para los roles que ya pueden con solicitudes de compra
  // (una sola vez, mientras ningún rol tenga 'ordenes-compra').
  try {
    const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM permisos_roles WHERE modulo_id = 'ordenes-compra'");
    if (!n) {
      await db.query("INSERT INTO permisos_roles (rol_nombre, modulo_id) SELECT DISTINCT rol_nombre, 'ordenes-compra' FROM permisos_roles WHERE modulo_id = 'solicitudes-compra'");
    }
  } catch { /* si la tabla de permisos no está, no es crítico */ }
}

// Próximo número correlativo para la empresa (atómico por conexión con LAST_INSERT_ID).
async function proximoNumero(conn, empresa) {
  await conn.query(
    "INSERT INTO oc_contadores (empresa, ultimo) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE ultimo = LAST_INSERT_ID(ultimo + 1)",
    [empresa],
  );
  const [[{ n }]] = await conn.query("SELECT LAST_INSERT_ID() AS n");
  const pref = EMPRESAS[empresa]?.prefijo || "OC";
  return `${pref}-${String(n).padStart(5, "0")}`;
}

// Devuelve la fecha como "YYYY-MM-DD" sea string o Date (mysql2 trae DATE como Date local),
// así el front nunca recibe un datetime ISO que termine en "Invalid Date".
function fechaYMD(v) {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Crea una OC (empresa + proveedor + materias primas con cantidades). Reutilizable: la usan el
// endpoint POST y las acciones de Francisco por WhatsApp. Devuelve datos para confirmar lo creado.
async function crearOC(db, { empresa, proveedor_id, items, fecha_preferente, observaciones, direccion_entrega, creado_por_id = null, creado_por = null }) {
  const emp = String(empresa || "").toUpperCase();
  if (!EMPRESAS[emp]) throw new Error("Elegí desde qué empresa se emite (Conoplas o Serenplas).");
  if (!proveedor_id) throw new Error("Falta el proveedor.");
  const its = Array.isArray(items) ? items.filter((i) => i && i.materia_prima_id && Number(i.cantidad) > 0) : [];
  if (!its.length) throw new Error("Agregá al menos una materia prima con su cantidad.");
  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [[prov]] = await conn.query("SELECT id, nombre, telefono, contacto, direccion FROM proveedores WHERE id = ?", [Number(proveedor_id)]);
    if (!prov) { await conn.rollback(); throw new Error("El proveedor no existe."); }
    let total = 0;
    const filas = [];
    for (const it of its) {
      const [[mp]] = await conn.query("SELECT id, codigo, nombre, unidad_medida FROM materias_primas WHERE id = ?", [Number(it.materia_prima_id)]);
      if (!mp) continue;
      const [[c]] = await conn.query("SELECT costo FROM mp_costos WHERE materia_prima_id = ?", [mp.id]);
      const cantidad = Number(it.cantidad);
      const precio = c && c.costo != null ? Number(c.costo) : null;
      const subtotal = precio != null ? Math.round(precio * cantidad * 100) / 100 : null;
      if (subtotal != null) total += subtotal;
      filas.push({ materia_prima_id: mp.id, codigo: mp.codigo, nombre: mp.nombre, unidad: mp.unidad_medida || null, cantidad, precio_unitario: precio, subtotal });
    }
    if (!filas.length) { await conn.rollback(); throw new Error("No se encontraron las materias primas elegidas."); }
    const numero = await proximoNumero(conn, emp);
    const fechaPref = fecha_preferente ? String(fecha_preferente).slice(0, 10) : null;
    const direccion = direccion_entrega ? String(direccion_entrega).slice(0, 300) : (prov.direccion || null);
    const [r] = await conn.query(
      `INSERT INTO ordenes_compra (numero, empresa, empresa_cuit, proveedor_id, proveedor_nombre, proveedor_telefono, proveedor_contacto, direccion_entrega, fecha_preferente, estado, total_referencia, observaciones, creado_por_id, creado_por)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [numero, emp, EMPRESAS[emp].cuit, prov.id, prov.nombre, prov.telefono || null, prov.contacto || null, direccion, fechaPref, "BORRADOR", Math.round(total * 100) / 100, observaciones ? String(observaciones).slice(0, 2000) : null, creado_por_id, creado_por],
    );
    for (const f of filas) {
      await conn.query(
        "INSERT INTO orden_compra_items (oc_id, materia_prima_id, codigo, nombre, unidad, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?,?,?,?)",
        [r.insertId, f.materia_prima_id, f.codigo, f.nombre, f.unidad, f.cantidad, f.precio_unitario, f.subtotal],
      );
    }
    await conn.commit();
    return { id: r.insertId, numero, proveedor_nombre: prov.nombre, empresa: emp, items: filas, total: Math.round(total * 100) / 100 };
  } catch (e) {
    if (conn) { try { await conn.rollback(); } catch { /* */ } }
    throw e;
  } finally { if (conn) conn.release(); }
}

// Buscadores tolerantes (por nombre/código) para que Francisco resuelva proveedor y materias al crear una OC.
async function buscarProveedores(db, q) {
  const t = String(q || "").trim();
  if (!t) return [];
  const [rows] = await db.query("SELECT id, nombre, telefono FROM proveedores WHERE nombre LIKE ? ORDER BY nombre ASC LIMIT 8", [`%${t}%`]);
  return rows;
}
async function buscarMaterias(db, q) {
  const t = String(q || "").trim();
  if (!t) return [];
  const norm = (s) => String(s || "").toLowerCase();
  // 1) Match exacto por código: no hay dudas.
  const [exacto] = await db.query("SELECT id, codigo, nombre, unidad_medida AS unidad FROM materias_primas WHERE codigo = ? LIMIT 1", [t]);
  if (exacto.length) return exacto.map((m) => ({ ...m, exacto: true }));
  // 2) Fuzzy por palabras: trae lo que contenga alguna palabra del pedido y rankea por cuántas coinciden.
  const tokens = t.split(/[\s\-/,.]+/).map((w) => w.trim()).filter((w) => w.length >= 2);
  if (!tokens.length) return [];
  const cond = tokens.map(() => "(nombre LIKE ? OR codigo LIKE ?)").join(" OR ");
  const params = tokens.flatMap((w) => [`%${w}%`, `%${w}%`]);
  const [rows] = await db.query(`SELECT id, codigo, nombre, unidad_medida AS unidad FROM materias_primas WHERE ${cond} LIMIT 40`, params);
  const puntuar = (m) => {
    const hay = `${norm(m.nombre)} ${norm(m.codigo)}`;
    const aciertos = tokens.reduce((acc, w) => acc + (hay.includes(norm(w)) ? 1 : 0), 0);
    const exactoNombre = norm(m.nombre) === norm(t) ? 100 : 0;
    return aciertos + exactoNombre;
  };
  return rows
    .map((m) => ({ ...m, score: puntuar(m), exacto: norm(m.nombre) === norm(t) }))
    .sort((a, b) => b.score - a.score || a.nombre.length - b.nombre.length)
    .slice(0, 5);
}

function registrarRutasOrdenesCompra(app, db, requirePermiso, requireAdmin) {
  const PERM = requirePermiso("ordenes-compra");
  const quien = (req) => req.user?.nombre || req.user?.email || null;

  // Le damos a Francisco (chat con el equipo) las acciones de OC: crear, y buscar proveedor/materia.
  // arrancar gestión e instruir ya viven en el propio módulo de Francisco.
  aldanaOC.configurarAcciones({ db, crearOC, buscarProveedores, buscarMaterias });

  const filaOC = (r, items) => ({
    id: r.id, numero: r.numero,
    empresa: r.empresa, empresa_nombre: EMPRESAS[r.empresa]?.nombre || r.empresa, empresa_cuit: r.empresa_cuit,
    proveedor_id: r.proveedor_id, proveedor_nombre: r.proveedor_nombre,
    proveedor_telefono: r.proveedor_telefono, proveedor_contacto: r.proveedor_contacto,
    direccion_entrega: r.direccion_entrega,
    fecha_preferente: fechaYMD(r.fecha_preferente), estado: r.estado,
    total_referencia: r.total_referencia != null ? Number(r.total_referencia) : null,
    precio_acordado: r.precio_acordado != null ? Number(r.precio_acordado) : null,
    disponibilidad_acordada: r.disponibilidad_acordada,
    precio_variacion: r.precio_variacion || null,
    observaciones: r.observaciones,
    aldana_en: r.aldana_en, aprobada_por: r.aprobada_por, aprobada_en: r.aprobada_en,
    creado_por: r.creado_por, creado_en: r.creado_en,
    items: items || undefined,
    cantidad_items: r.cantidad_items != null ? Number(r.cantidad_items) : undefined,
  });

  // Empresas emisoras (para el selector)
  app.get("/api/ordenes-compra/empresas", PERM, (req, res) => {
    res.json(Object.entries(EMPRESAS).map(([id, e]) => ({ id, ...e })));
  });

  // Solo un admin puede gestionar el equipo de compras (el rol se consulta en la base, no en el token).
  const soloAdmin = async (req, res) => {
    const [[u]] = await db.query("SELECT rol FROM usuarios WHERE id = ?", [req.user?.id]);
    if (String(u?.rol || "").toUpperCase() !== "ADMIN") { res.status(403).json({ error: "Solo un administrador puede gestionar el equipo de compras." }); return false; }
    return true;
  };

  // Equipo de compras: jefes/colegas a los que Francisco atiende como parte del equipo (no como proveedores).
  // IMPORTANTE: estas rutas van antes de "/:id" para que "equipo" no se interprete como un id.
  app.get("/api/ordenes-compra/equipo", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      const [rows] = await db.query("SELECT id, nombre, telefono, created_at FROM oc_equipo ORDER BY nombre ASC");
      res.json(rows);
    } catch (e) { console.error("OC equipo listar", e); res.status(500).json({ error: "No se pudo traer el equipo." }); }
  });

  app.post("/api/ordenes-compra/equipo", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      const nombre = String(req.body?.nombre || "").trim().slice(0, 160);
      const telefono = String(req.body?.telefono || "").trim().slice(0, 32);
      if (!nombre || !telefono) return res.status(400).json({ error: "Poné nombre y teléfono." });
      if (String(telefono).replace(/\D/g, "").length < 8) return res.status(400).json({ error: "El teléfono no parece válido." });
      const [r] = await db.query("INSERT INTO oc_equipo (nombre, telefono, creado_por) VALUES (?, ?, ?)", [nombre, telefono, req.user?.id || null]);
      res.json({ id: r.insertId, nombre, telefono });
    } catch (e) { console.error("OC equipo agregar", e); res.status(500).json({ error: "No se pudo agregar." }); }
  });

  app.delete("/api/ordenes-compra/equipo/:id", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      await db.query("DELETE FROM oc_equipo WHERE id = ?", [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (e) { console.error("OC equipo borrar", e); res.status(500).json({ error: "No se pudo eliminar." }); }
  });

  // Todas las conversaciones de Francisco (línea de compras) en un solo lugar, sin entrar OC por OC.
  // Solo admin. También va antes de "/:id". Clasifica cada chat: equipo, proveedor u otro.
  app.get("/api/ordenes-compra/conversaciones", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      const [convs] = await db.query("SELECT id, telefono, nombre, ultimo_texto, ultimo_mensaje_en, no_leidos, linea_desde FROM wa_conversaciones WHERE linea = 'COMPRAS' ORDER BY ultimo_mensaje_en DESC LIMIT 200");
      const [equipo] = await db.query("SELECT telefono FROM oc_equipo");
      const [provs] = await db.query("SELECT DISTINCT proveedor_telefono AS t, proveedor_nombre AS n FROM ordenes_compra WHERE proveedor_telefono IS NOT NULL");
      const setEquipo = new Set(equipo.map((e) => ult10(e.telefono)));
      const mapProv = new Map(provs.map((p) => [ult10(p.t), p.n]));
      res.json(convs.map((c) => {
        const t = ult10(c.telefono);
        const tipo = setEquipo.has(t) ? "EQUIPO" : mapProv.has(t) ? "PROVEEDOR" : "OTRO";
        return { id: c.id, telefono: c.telefono, nombre: c.nombre || mapProv.get(t) || null, tipo, ultimo_texto: c.ultimo_texto, ultimo_mensaje_en: c.ultimo_mensaje_en, no_leidos: Number(c.no_leidos) || 0 };
      }));
    } catch (e) { console.error("OC conversaciones", e); res.status(500).json({ error: "No se pudieron traer las conversaciones." }); }
  });

  app.get("/api/ordenes-compra/conversaciones/:id/mensajes", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      const [mensajes] = await db.query("SELECT id, direccion, autor, tipo, texto, created_at FROM wa_mensajes WHERE conversacion_id = ? AND error IS NULL ORDER BY id ASC", [Number(req.params.id)]);
      res.json({ mensajes });
    } catch (e) { console.error("OC conv mensajes", e); res.status(500).json({ error: "No se pudieron traer los mensajes." }); }
  });

  // Limpiar el pasado: Francisco deja de mirar lo anterior (p. ej. cuando el número habló con Aldana como cliente).
  app.post("/api/ordenes-compra/conversaciones/:id/limpiar", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      await db.query("UPDATE wa_conversaciones SET linea_desde = NOW() WHERE id = ?", [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (e) { console.error("OC conv limpiar", e); res.status(500).json({ error: "No se pudo limpiar." }); }
  });

  // Que Francisco responda YA a esta conversación, sin esperar a que la persona escriba de nuevo.
  // Se limpia cualquier pausa/derivación heredada y se dispara la misma respuesta que ante un mensaje real.
  app.post("/api/ordenes-compra/conversaciones/:id/responder-ahora", PERM, async (req, res) => {
    try {
      if (!(await soloAdmin(req, res))) return;
      const id = Number(req.params.id);
      await db.query("UPDATE wa_conversaciones SET pausado_hasta = NULL, derivada = 0, motivo_derivacion = NULL WHERE id = ?", [id]);
      await aldanaOC.forzarRespuesta(id);
      res.json({ ok: true });
    } catch (e) { console.error("OC conv responder-ahora", e); res.status(500).json({ error: "No se pudo disparar la respuesta." }); }
  });

  // Listado: NUNCA devuelve nada sin un rango de fechas. Filtros opcionales por proveedor y producto.
  app.get("/api/ordenes-compra", PERM, async (req, res) => {
    try {
      const { desde, hasta, proveedor, producto } = req.query;
      if (!desde || !hasta) return res.json({ sinRango: true, ordenes: [] });
      const cond = ["DATE(o.creado_en) BETWEEN ? AND ?"];
      const params = [desde, hasta];
      if (proveedor && String(proveedor).trim()) { cond.push("o.proveedor_nombre LIKE ?"); params.push(`%${String(proveedor).trim()}%`); }
      if (producto && String(producto).trim()) {
        cond.push("EXISTS (SELECT 1 FROM orden_compra_items i WHERE i.oc_id = o.id AND (i.nombre LIKE ? OR i.codigo LIKE ?))");
        params.push(`%${String(producto).trim()}%`, `%${String(producto).trim()}%`);
      }
      const [rows] = await db.query(
        `SELECT o.*, (SELECT COUNT(*) FROM orden_compra_items i WHERE i.oc_id = o.id) AS cantidad_items
           FROM ordenes_compra o
          WHERE ${cond.join(" AND ")}
          ORDER BY o.creado_en DESC, o.id DESC`,
        params,
      );
      res.json({ ordenes: rows.map((r) => filaOC(r)) });
    } catch (e) { console.error("OC listar", e); res.status(500).json({ error: "No se pudieron listar las órdenes de compra." }); }
  });

  // Detalle con renglones
  app.get("/api/ordenes-compra/:id", PERM, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT * FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      const [items] = await db.query("SELECT id, materia_prima_id, codigo, nombre, unidad, cantidad, precio_unitario, subtotal FROM orden_compra_items WHERE oc_id = ? ORDER BY id ASC", [o.id]);
      res.json(filaOC(o, items.map((i) => ({ ...i, cantidad: Number(i.cantidad), precio_unitario: i.precio_unitario != null ? Number(i.precio_unitario) : null, subtotal: i.subtotal != null ? Number(i.subtotal) : null }))));
    } catch (e) { console.error("OC detalle", e); res.status(500).json({ error: "No se pudo abrir la orden de compra." }); }
  });

  // Conversación de Francisco con el proveedor de esta OC (para verla dentro del panel de OC,
  // nunca en /whatsapp). Se matchea la conversación por los últimos 10 dígitos del teléfono.
  app.get("/api/ordenes-compra/:id/conversacion", PERM, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT id, proveedor_telefono, proveedor_nombre FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      if (!o.proveedor_telefono) return res.json({ telefono: null, nombre: o.proveedor_nombre || null, mensajes: [] });
      const d10 = ult10(o.proveedor_telefono);
      const [cand] = await db.query("SELECT id, telefono FROM wa_conversaciones WHERE telefono LIKE ?", ["%" + d10.slice(-8) + "%"]);
      const conv = cand.find((c) => ult10(c.telefono) === d10);
      if (!conv) return res.json({ telefono: o.proveedor_telefono, nombre: o.proveedor_nombre || null, mensajes: [] });
      const [mensajes] = await db.query(
        "SELECT id, direccion, autor, tipo, texto, created_at FROM wa_mensajes WHERE conversacion_id = ? AND error IS NULL ORDER BY id ASC",
        [conv.id],
      );
      res.json({ telefono: o.proveedor_telefono, nombre: o.proveedor_nombre || null, mensajes });
    } catch (e) { console.error("OC conversacion", e); res.status(500).json({ error: "No se pudo abrir la conversación." }); }
  });

  // Crear una OC desde cero: empresa + proveedor + materias primas con cantidades + fecha preferente.
  app.post("/api/ordenes-compra", PERM, async (req, res) => {
    const b = req.body || {};
    try {
      const r = await crearOC(db, { empresa: b.empresa, proveedor_id: b.proveedor_id, items: b.items, fecha_preferente: b.fecha_preferente, observaciones: b.observaciones, direccion_entrega: b.direccion_entrega, creado_por_id: req.user?.id ?? null, creado_por: quien(req) });
      res.json({ id: r.id, numero: r.numero });
    } catch (e) {
      console.error("OC crear", e);
      // Los errores de validación de crearOC son mensajes cortos para el usuario.
      res.status(/no se pudo|error/i.test(e.message) ? 500 : 400).json({ error: e.message || "No se pudo crear la orden de compra." });
    }
  });

  // "Aldana entra en acción": dispara la gestión con el proveedor (por ahora marca el estado;
  // la conversación real de WhatsApp se conecta en el próximo paso).
  app.post("/api/ordenes-compra/:id/aldana", PERM, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT id, estado, proveedor_telefono FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      if (!["BORRADOR", "NEGOCIANDO"].includes(o.estado)) return res.status(409).json({ error: `La OC ya está en estado ${o.estado}.` });
      if (!o.proveedor_telefono) return res.status(400).json({ error: "El proveedor no tiene WhatsApp cargado en el módulo Proveedores." });
      const r = await aldanaOC.iniciarGestion(o.id);
      res.json({ ok: true, estado: "NEGOCIANDO", via: r.via });
    } catch (e) { console.error("OC aldana", e); res.status(500).json({ error: "No se pudo iniciar la gestión." }); }
  });

  // Pedirle algo puntual a Aldana para que se lo transmita al proveedor (p. ej. un día exacto de
  // entrega, o rechazar cordialmente por precio/disponibilidad). No avanza el estado por sí solo.
  app.post("/api/ordenes-compra/:id/instruir", PERM, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT id, estado FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      if (!["NEGOCIANDO", "ACORDADO"].includes(o.estado)) return res.status(409).json({ error: "Francisco puede recibir indicaciones mientras está gestionando la OC." });
      const r = await aldanaOC.instruir(o.id, req.body?.instruccion);
      res.json({ ok: true, enviado: r.enviado });
    } catch (e) { console.error("OC instruir", e); res.status(e.message && e.message.length < 120 ? 400 : 500).json({ error: e.message || "No se pudo enviar la indicación." }); }
  });

  // Visto bueno de compras (Laura): aprueba precio y disponibilidad acordados.
  app.post("/api/ordenes-compra/:id/aprobar", PERM, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT id, estado FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      if (o.estado !== "ACORDADO") return res.status(409).json({ error: "Solo se puede aprobar una OC con precio y disponibilidad ya acordados." });
      await db.query("UPDATE ordenes_compra SET estado = 'APROBADA', aprobada_por = ?, aprobada_en = NOW() WHERE id = ?", [quien(req), o.id]);
      // Con el visto bueno, Aldana le manda la OC al proveedor y le pide la factura.
      try { await aldanaOC.pedirFactura(o.id); } catch (e) { console.error("OC pedirFactura", e.message); }
      res.json({ ok: true, estado: "FACTURA" });
    } catch (e) { console.error("OC aprobar", e); res.status(500).json({ error: "No se pudo aprobar." }); }
  });

  // Editar una OC en borrador (datos y renglones)
  app.put("/api/ordenes-compra/:id", PERM, async (req, res) => {
    const b = req.body || {};
    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      const [[o]] = await conn.query("SELECT * FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) { await conn.rollback(); return res.status(404).json({ error: "No existe esa orden de compra." }); }
      if (o.estado !== "BORRADOR") { await conn.rollback(); return res.status(409).json({ error: "Solo se puede editar una OC en borrador." }); }

      const fechaPref = b.fecha_preferente !== undefined ? (b.fecha_preferente ? String(b.fecha_preferente).slice(0, 10) : null) : o.fecha_preferente;
      const obs = b.observaciones !== undefined ? (b.observaciones ? String(b.observaciones).slice(0, 2000) : null) : o.observaciones;
      const direccion = b.direccion_entrega !== undefined ? (b.direccion_entrega ? String(b.direccion_entrega).slice(0, 300) : null) : o.direccion_entrega;

      let total = o.total_referencia;
      if (Array.isArray(b.items)) {
        const items = b.items.filter((i) => i && i.materia_prima_id && Number(i.cantidad) > 0);
        if (!items.length) { await conn.rollback(); return res.status(400).json({ error: "La OC necesita al menos una materia prima." }); }
        await conn.query("DELETE FROM orden_compra_items WHERE oc_id = ?", [o.id]);
        total = 0;
        for (const it of items) {
          const [[mp]] = await conn.query("SELECT id, codigo, nombre, unidad_medida FROM materias_primas WHERE id = ?", [Number(it.materia_prima_id)]);
          if (!mp) continue;
          const [[c]] = await conn.query("SELECT costo FROM mp_costos WHERE materia_prima_id = ?", [mp.id]);
          const cantidad = Number(it.cantidad);
          const precio = c && c.costo != null ? Number(c.costo) : null;
          const subtotal = precio != null ? Math.round(precio * cantidad * 100) / 100 : null;
          if (subtotal != null) total += subtotal;
          await conn.query("INSERT INTO orden_compra_items (oc_id, materia_prima_id, codigo, nombre, unidad, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?,?,?,?)", [o.id, mp.id, mp.codigo, mp.nombre, mp.unidad_medida || null, cantidad, precio, subtotal]);
        }
        total = Math.round(total * 100) / 100;
      }
      await conn.query("UPDATE ordenes_compra SET fecha_preferente = ?, observaciones = ?, direccion_entrega = ?, total_referencia = ? WHERE id = ?", [fechaPref, obs, direccion, total, o.id]);
      await conn.commit();
      res.json({ ok: true });
    } catch (e) {
      if (conn) { try { await conn.rollback(); } catch { /* */ } }
      console.error("OC editar", e);
      res.status(500).json({ error: "No se pudo editar la orden de compra." });
    } finally { if (conn) conn.release(); }
  });

  // [Solo ADMIN · herramienta de prueba] Reinicia la gestión: borra la conversación de WhatsApp
  // con el proveedor y deja la OC en borrador, para volver a probar el circuito desde cero.
  app.post("/api/ordenes-compra/:id/reiniciar-chat", requireAdmin, async (req, res) => {
    try {
      const [[o]] = await db.query("SELECT id, proveedor_telefono FROM ordenes_compra WHERE id = ?", [Number(req.params.id)]);
      if (!o) return res.status(404).json({ error: "No existe esa orden de compra." });
      let borrados = 0;
      const tel = String(o.proveedor_telefono || "").replace(/\D/g, "").slice(-10);
      if (tel.length >= 8) {
        const like = `%${tel}`;
        try { await db.query("DELETE f FROM wa_fotos_referencia f JOIN wa_mensajes m ON f.mensaje_id = m.id JOIN wa_conversaciones c ON m.conversacion_id = c.id WHERE c.telefono LIKE ?", [like]); } catch { /* tabla opcional */ }
        try { await db.query("DELETE e FROM wa_eventos e JOIN wa_conversaciones c ON e.conversacion_id = c.id WHERE c.telefono LIKE ?", [like]); } catch { /* */ }
        try { await db.query("DELETE m FROM wa_mensajes m JOIN wa_conversaciones c ON m.conversacion_id = c.id WHERE c.telefono LIKE ?", [like]); } catch { /* */ }
        const [r] = await db.query("DELETE FROM wa_conversaciones WHERE telefono LIKE ?", [like]);
        borrados = r.affectedRows || 0;
      }
      await db.query(
        "UPDATE ordenes_compra SET estado = 'BORRADOR', aldana_en = NULL, precio_acordado = NULL, disponibilidad_acordada = NULL, precio_variacion = NULL, aldana_resumen = NULL, factura_pedida_en = NULL, aprobada_por = NULL, aprobada_en = NULL WHERE id = ?",
        [o.id],
      );
      res.json({ ok: true, conversaciones_borradas: borrados });
    } catch (e) { console.error("OC reiniciar-chat", e); res.status(500).json({ error: "No se pudo reiniciar." }); }
  });

  // Anular una OC
  app.post("/api/ordenes-compra/:id/anular", PERM, async (req, res) => {
    try {
      await db.query("UPDATE ordenes_compra SET estado = 'CANCELADA' WHERE id = ?", [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (e) { console.error("OC anular", e); res.status(500).json({ error: "No se pudo anular." }); }
  });
}

module.exports = { asegurarTablasOC, registrarRutasOrdenesCompra, EMPRESAS, ESTADOS };
