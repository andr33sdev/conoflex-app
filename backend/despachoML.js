// Módulo "Despacho MercadoLibre": los de ML arrastran la hoja de venta (PDF) y se genera un ítem
// con producto, SKU, foto, cantidad, envío, cliente, razón social y fecha. Expedición lo lee,
// abre el PDF si quiere, y lo marca Preparado / Despachado. Objetivo: eliminar papel.
const fs = require("fs");
const path = require("path");
const multer = require("multer");
let sharp;
try { sharp = require("sharp"); } catch { sharp = null; }

const PDF_DIR = path.join(__dirname, "public/despacho-ml");
if (!fs.existsSync(PDF_DIR)) fs.mkdirSync(PDF_DIR, { recursive: true });
const uploadPdf = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

function quien(req) {
  return String(req.body?.autor || req.query?.autor || req.user?.nombre || "—").slice(0, 120);
}

// ---------- Parser del PDF de MercadoLibre ----------
// Reconstruye las líneas visuales de la COLUMNA IZQUIERDA (la de contenido; la derecha es costos),
// uniendo los fragmentos por su posición real para resolver ligaturas (fl/fi) y columnas.
function lineasColumna(items, xMin, xMax) {
  const its = items.filter((i) => i.str && i.str.length && i.transform[4] >= xMin && i.transform[4] < xMax);
  const byY = {};
  for (const it of its) {
    const y = Math.round(it.transform[5]);
    let k = Object.keys(byY).map(Number).find((yy) => Math.abs(yy - y) <= 2);
    if (k === undefined) k = y;
    (byY[k] = byY[k] || []).push({ x: it.transform[4], w: it.width, s: it.str });
  }
  return Object.keys(byY).map(Number).sort((a, b) => b - a).map((y) => {
    const row = byY[y].sort((a, b) => a.x - b.x);
    let s = "";
    for (let i = 0; i < row.length; i++) {
      if (i > 0) { const gap = row[i].x - (row[i - 1].x + row[i - 1].w); s += gap > 1.2 ? " " : ""; }
      s += row[i].s;
    }
    return s.replace(/\s+/g, " ").trim();
  }).filter(Boolean);
}

// Toma el primer "SKU <código>" que parece real (tiene un dígito), ignorando el "SKU o #"
// del buscador del nav.
function skuDeTexto(txt) {
  const re = /SKU\s+([^\n|]+?)(?:\s*(?:Bonificaci|Venta por|Cobro|\$)|\n|$)/gi;
  let x;
  while ((x = re.exec(txt))) {
    const v = x[1].trim().replace(/\s{2,}/g, " ");
    if (/\d/.test(v) && /[A-Za-z0-9]{3,}/.test(v) && !/^o\b/i.test(v)) return v.slice(0, 118);
  }
  return null;
}

// Destino "pueblo, provincia" desde la línea "... CP 5186 - Alta Gracia, Alta Gracia, Córdoba"
function destinoDeTexto(txt) {
  const cp = txt.match(/CP\s*\d+\s*-\s*([^\n]+)/i);
  if (!cp) return null;
  const partes = cp[1].split(",").map((s) => s.trim()).filter(Boolean);
  if (partes.length >= 2) return `${partes[0]}, ${partes[partes.length - 1]}`;
  if (partes.length === 1) return partes[0];
  return null;
}

// Extrae los campos de UN bloque de paquete (líneas desde "Etiqueta impresa" hasta el próximo
// bloque o "Datos para su factura").
function camposDeBloque(blk) {
  const txt = blk.join("\n");
  const esRuido = (l) => /antes de las|punto de despacho|demorarte|comprador debe recibir|Env[íi]o a tiempo|reputaci/i.test(l);
  const iColor = blk.findIndex((l) => /^Color:/i.test(l));
  const iUnidad = blk.findIndex((l) => /\d+\s+unidad/i.test(l) || /^\$/.test(l));
  const iStop = iColor >= 0 ? iColor : iUnidad >= 0 ? iUnidad : Math.min(blk.length, 4);
  let producto = blk.slice(1, iStop)
    .filter((l) => !/^Etiqueta impresa/i.test(l) && !esRuido(l))
    .join(" ")
    .replace(/\s*\$[\s\d.,]*\d.*$/, "")        // saca "$ 17.800 2 unidades" al final
    .replace(/\s*\d+\s+unidad(?:es)?\s*$/i, "") // o un "2 unidades" suelto
    .replace(/\s*\|.*$/, "").split(/\s+#\d/)[0].trim() || null;
  let recibe = null, envio = null;
  const iEnv = blk.findIndex((l) => /^Datos del env[íi]o/i.test(l));
  if (iEnv >= 0) {
    const be = blk.slice(iEnv + 1).filter(Boolean);
    recibe = (be.find((l) => /^Recibe:/i.test(l)) || "").replace(/^Recibe:\s*/i, "") || null;
    envio = be
      .filter((l) => !/^Recibe:/i.test(l) && !esRuido(l) && !/Impuesto|Retenci|Débito|Crédito|Bonificaci|Cargo|IIBB|\$|^Etiqueta impresa/i.test(l))
      .join(" ").replace(/Referencia:/, "Ref:").trim() || null;
  }
  return {
    producto,
    color: (txt.match(/Color:\s*([^\n|]+)/) || [])[1]?.trim() || null,
    sku: skuDeTexto(txt),
    cantidad: Number((txt.match(/(\d+)\s+unidad(?:es)?/) || [])[1]) || 1,
    recibe, envio,
    destino: destinoDeTexto(txt),
  };
}

// Convierte una imagen del PDF (metadata ya ubicada) en un JPEG 300x300 sobre blanco.
async function extraerFotoImagen(page, meta) {
  if (!meta || !sharp) return null;
  const raw = await new Promise((res) => {
    const t = setTimeout(() => res(null), 8000);
    try { page.objs.get(meta.name, (o) => { clearTimeout(t); res(o); }); } catch { res(null); }
  });
  if (!raw || !raw.data || raw.width < 40 || raw.height < 40) return null;
  const ch = raw.kind === 3 ? 4 : raw.kind === 2 ? 3 : 1;
  try {
    return await sharp(Buffer.from(raw.data), { raw: { width: raw.width, height: raw.height, channels: ch } })
      .resize(300, 300, { fit: "contain", background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer();
  } catch { return null; }
}

async function parsearPdfML(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { getDocument, OPS } = pdfjs;
  const doc = await getDocument({ data: new Uint8Array(buffer), disableWorker: true }).promise;

  // 1) Texto por líneas de la COLUMNA DE CONTENIDO. Esa columna cambia de posición según el
  //    PDF (en los de la tablet arranca más a la derecha) y a los costados tiene el menú lateral
  //    y el panel de costos, que si se mezclan ensucian el nombre del producto. Por eso ubicamos
  //    la columna con los anclajes "Etiqueta impresa" / "Datos del envío" y nos quedamos con esa
  //    banda (desde un poco antes del anclaje hasta el ancho de la tarjeta).
  let L = [], win = { min: -Infinity, max: 400 };
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const items = (await page.getTextContent()).items;
    if (p === 1) {
      const ax = items
        .filter((it) => /^(Etiqueta impresa|Datos del env[íi]o|Datos para su factura|Datos del comprador)/i.test((it.str || "").trim()))
        .map((it) => it.transform[4]);
      if (ax.length) { const le = Math.min(...ax); win = { min: le - 30, max: le + 345 }; }
    }
    L = L.concat(lineasColumna(items, win.min, win.max));
  }
  const T = L.join("\n");
  const m = (re) => { const x = T.match(re); return x ? x[1].trim() : null; };

  // Campos compartidos por toda la venta (iguales para todos los paquetes)
  const neg = L.find((l) => /\|\s*Negocio\s*$/.test(l));
  const recibeGlobal = (L.find((l) => /^Recibe:/i.test(l)) || "").replace(/^Recibe:\s*/i, "") || null;
  let compradorNom = null;
  const iDni = L.findIndex((l) => /\|\s*DNI\s*\d/i.test(l));
  if (iDni > 0) {
    // Arriba del "| DNI" está el nombre del comprador, pero puede haber líneas de UI en el medio
    // (iniciales del avatar "KJ", "Ver mensajes", etc.). Subimos hasta la primera que parezca nombre.
    const esNombre = (s) => /^[A-Za-zÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑ.\s]{2,58}$/.test(s) && !/Ver mensaje|mensaje|Iniciar|Etiqueta|Datos |Recibe|Paquete|Env[íi]o|paquete/i.test(s);
    for (let j = iDni - 1; j >= 0 && iDni - j <= 6; j--) {
      const cand = (L[j] || "").replace(/\s*\|.*$/, "").trim();
      if (esNombre(cand)) { compradorNom = cand; break; }
    }
  }
  const compartido = {
    comprador: (neg ? neg.replace(/\s*\|\s*CUIT.*$/, "").trim() : null) || compradorNom || recibeGlobal || null,
    razon_social: m(/Razón social\s+([A-ZÁÉÍÓÚÑ0-9][^\n]+)/),
    cuit: m(/CUIT[:\s]+(\d{11})/),
    condicion: m(/\b(0[0-9]\s*-\s*[^\n]+?Inscripto|Consumidor Final|Responsable Monotributo|Monotributo|Exento)/i),
    venta: m(/#(\d{12,})/) || m(/#(\d{9,})\s*\|/),
    fecha_venta: m(/(\d+ \w+ \d{1,2}:\d{2})\s*hs/),
  };

  // 2) Detectar paquetes. En una venta multi-paquete el encabezado lista "Paquete N | Envío #..."
  //    (uno por paquete) y abajo vienen los bloques de producto en el mismo orden, cada uno
  //    arrancando en "Etiqueta impresa".
  const enviosPaq = [];
  for (const l of L) {
    const mm = l.match(/Paquete\s*\d+\s*\|\s*Env[íi]o\s*#?\s*(\d{6,})/i);
    if (mm) enviosPaq.push(mm[1]);
  }
  const iEtiq = L.map((l, i) => (/^Etiqueta impresa/i.test(l) ? i : -1)).filter((i) => i >= 0);
  const iFactura = L.findIndex((l) => /^Datos (para su factura|del comprador|de su factura)/i.test(l));

  let paquetes;
  if (enviosPaq.length >= 2 && iEtiq.length >= 2) {
    // Multi-paquete: un ítem por bloque, emparejando el envío i-ésimo con el bloque i-ésimo.
    const n = Math.min(enviosPaq.length, iEtiq.length);
    paquetes = [];
    for (let bi = 0; bi < n; bi++) {
      const start = iEtiq[bi];
      const end = bi + 1 < iEtiq.length ? iEtiq[bi + 1] : (iFactura > start ? iFactura : L.length);
      paquetes.push({ campos: { ...compartido, ...camposDeBloque(L.slice(start, end)), envio_id: enviosPaq[bi] || null, envio_id_izq: enviosPaq[bi] || null, envio_id_medio: enviosPaq[bi] || null } });
    }
  } else {
    // Un solo paquete (formato habitual): el bloque de producto es todo el contenido.
    const iDet = L.findIndex((l) => /Detalle de la venta/i.test(l));
    const start = iEtiq[0] >= 0 ? iEtiq[0] : iDet >= 0 ? iDet : 0;
    const end = iFactura > start ? iFactura : L.length;
    const b = camposDeBloque(L.slice(start, end));
    // En el formato de 1 paquete el producto suele estar antes de "Etiqueta impresa": si el
    // bloque no lo tomó, lo buscamos como la primera línea "de título" de la hoja.
    if (!b.producto) {
      let prod = L.slice(iDet >= 0 ? iDet + 1 : 0).find(
        (l) => l.length > 14 && /[A-Za-zÁÉÍÓÚ]{4}/.test(l) && !/^#|Imprimir|Cobro|Resumir|Monitor|Ventas$|Etiqueta impresa/i.test(l)
      );
      if (prod) b.producto = prod.split(/\s+#\d/)[0].replace(/\s*\|.*$/, "").trim();
    }
    // Número identificador de envío. Del encabezado "#IZQ | #MEDIO | fecha" guardamos los dos:
    // por defecto se usa el de la IZQUIERDA; en los envíos FLEX se usa el del MEDIO (como era antes).
    const envioIzq = m(/#(\d{12,})\s*\|\s*#\d{6,}/) || m(/Env[íi]o\s*#?\s*(\d{6,})/) || m(/#(\d{9,13})\s*\|\s*\d+ \w+ \d{1,2}:\d{2}/);
    const envioMedio = m(/#\d{12,}\s*\|\s*#(\d{6,})/) || envioIzq; // el del medio; si no hay, el mismo
    paquetes = [{ campos: { ...compartido, ...b, envio_id: envioIzq, envio_id_izq: envioIzq, envio_id_medio: envioMedio } }];
  }

  // 3) Fotos: una por paquete. Se ubican por posición: la foto del producto es una imagen
  //    chica y casi cuadrada de la columna de contenido, DEBAJO de su "Etiqueta impresa".
  //    El avatar del comprador también es una imagen chica, pero queda ARRIBA de la primera
  //    "Etiqueta impresa", así que lo excluimos y nunca lo tomamos como foto del producto.
  try {
    const page = await doc.getPage(1);
    const ol = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
    const mul = (a, b) => [
      a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
      a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
    ];
    const imgs = [];
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], a = ol.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = mul(ctm, a);
      else if (fn === OPS.paintImageXObject) imgs.push({ name: a[0], x: ctm[4], y: ctm[5], w: Math.abs(ctm[0]) || Math.abs(ctm[2]), h: Math.abs(ctm[3]) || Math.abs(ctm[1]) });
    }
    const smalls = imgs.filter((f) => {
      const ar = f.w > 0 ? f.h / f.w : 0;
      return f.w >= 12 && f.w <= 44 && ar >= 0.6 && ar <= 1.7 && f.x >= 40 && f.x <= 320;
    });
    // Y (coordenada vertical, origen abajo) de cada "Etiqueta impresa", de arriba hacia abajo
    const etiqYs = (await page.getTextContent()).items
      .filter((it) => /^Etiqueta impresa/i.test((it.str || "").trim()))
      .map((it) => it.transform[5]).sort((a, b) => b - a);
    const topEtiq = etiqYs.length ? etiqYs[0] : Infinity;
    // Solo imágenes al nivel o debajo de la primera etiqueta (excluye el avatar del comprador)
    const prodImgs = smalls.filter((f) => f.y < topEtiq + 12).sort((a, b) => b.y - a.y);

    for (let bi = 0; bi < paquetes.length; bi++) {
      let meta;
      if (etiqYs.length >= paquetes.length && etiqYs.length > 1) {
        // Multi: la foto del bloque bi es la imagen cuyo Y cae en la franja de ese bloque
        const yTop = etiqYs[bi] + 12;
        const yBot = bi + 1 < etiqYs.length ? etiqYs[bi + 1] : -Infinity;
        meta = prodImgs.filter((f) => f.y <= yTop && f.y > yBot).sort((a, b) => b.w * b.h - a.w * a.h)[0];
      } else {
        // Un solo paquete: la imagen de producto más grande por debajo de la etiqueta
        meta = [...prodImgs].sort((a, b) => b.w * b.h - a.w * a.h)[bi];
      }
      paquetes[bi].fotoBuffer = await extraerFotoImagen(page, meta);
    }
  } catch { /* si falla la foto, seguimos sin ella */ }

  return { campos: paquetes[0].campos, fotoBuffer: paquetes[0].fotoBuffer || null, paquetes };
}

// ---------- Tabla ----------
async function asegurarTablaDespachoML(db) {
  await db.query(`
  CREATE TABLE IF NOT EXISTS despacho_ml (
    id INT AUTO_INCREMENT PRIMARY KEY,
    producto VARCHAR(300),
    color VARCHAR(80),
    sku VARCHAR(120),
    cantidad INT DEFAULT 1,
    comprador VARCHAR(200),
    recibe VARCHAR(200),
    envio VARCHAR(600),
    razon_social VARCHAR(200),
    cuit VARCHAR(20),
    condicion VARCHAR(120),
    venta VARCHAR(40),
    envio_id VARCHAR(40),
    destino VARCHAR(160),
    fecha_venta VARCHAR(60),
    pdf_archivo VARCHAR(200),
    foto_archivo VARCHAR(200),
    preparado TINYINT(1) NOT NULL DEFAULT 0,
    preparado_en DATETIME NULL,
    preparado_por VARCHAR(120),
    despachado TINYINT(1) NOT NULL DEFAULT 0,
    despachado_en DATETIME NULL,
    despachado_por VARCHAR(120),
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    autor VARCHAR(120),
    UNIQUE KEY uniq_venta (venta)
  )`);
  // Columnas nuevas para instalaciones existentes (idempotente)
  for (const col of ["ADD COLUMN envio_id VARCHAR(40)", "ADD COLUMN destino VARCHAR(160)", "ADD COLUMN etiqueta VARCHAR(10)", "ADD COLUMN envio_id_izq VARCHAR(40)", "ADD COLUMN envio_id_medio VARCHAR(40)"]) {
    try { await db.query(`ALTER TABLE despacho_ml ${col}`); } catch { /* ya existe */ }
  }
  // Una venta con varios paquetes comparte el mismo número de venta pero cada paquete tiene su
  // envío. Por eso deduplicamos por envío, no por venta: quitamos el índice único de venta y
  // ponemos uno por envío (si hay datos viejos que lo impiden, seguimos con el dedupe por código).
  try { await db.query("ALTER TABLE despacho_ml DROP INDEX uniq_venta"); } catch { /* ya no está */ }
  try { await db.query("ALTER TABLE despacho_ml ADD UNIQUE KEY uniq_envio (envio_id)"); } catch { /* ya existe o hay duplicados viejos */ }
}

// ---------- Rutas ----------
function registrarRutasDespachoML(app, db, requirePermiso, opts = {}) {
  const PERM_CARGA = requirePermiso("despacho-ml-carga");
  const PERM_EXP = requirePermiso("despacho-ml-expedicion");
  const IMAGENES_DIR = opts.imagenesDir || path.join(__dirname, "public/imagenes");

  const fila = (r) => ({
    id: r.id, producto: r.producto, color: r.color, sku: r.sku, cantidad: r.cantidad,
    comprador: r.comprador, recibe: r.recibe, envio: r.envio, razon_social: r.razon_social,
    cuit: r.cuit, condicion: r.condicion, venta: r.venta,
    envio_id: r.envio_id, destino: r.destino, etiqueta: r.etiqueta || null, fecha_venta: r.fecha_venta,
    foto: r.foto_archivo ? `/imagenes/${r.foto_archivo}` : null,
    tienePdf: !!r.pdf_archivo,
    preparado: !!r.preparado, preparado_en: r.preparado_en, preparado_por: r.preparado_por,
    despachado: !!r.despachado, despachado_en: r.despachado_en, despachado_por: r.despachado_por,
    creado_en: r.creado_en, autor: r.autor,
  });

  // Listar (expedición)
  app.get("/api/despacho-ml", PERM_EXP, async (req, res) => {
    try {
      const [rows] = await db.query("SELECT * FROM despacho_ml ORDER BY despachado ASC, preparado ASC, id DESC");
      res.json(rows.map(fila));
    } catch (e) { console.error("despacho-ml GET", e); res.status(500).json({ error: "No se pudo listar." }); }
  });

  // Cargar un PDF de MercadoLibre (gente de ML)
  app.post("/api/despacho-ml", PERM_CARGA, uploadPdf.single("pdf"), async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) return res.status(400).json({ error: "Arrastrá un PDF." });
      let parsed;
      try { parsed = await parsearPdfML(req.file.buffer); }
      catch (e) { console.error("parse ML", e); return res.status(422).json({ error: "No pude leer este PDF." }); }
      const c = parsed.campos;
      if (!c.sku && !c.venta) return res.status(422).json({ error: "No parece una hoja de venta de MercadoLibre." });

      // Una venta puede traer varios paquetes (cada uno con su envío). Insertamos una fila por
      // paquete y deduplicamos por envío: si ya están todos, es duplicado.
      const paqs = parsed.paquetes && parsed.paquetes.length ? parsed.paquetes : [{ campos: c, fotoBuffer: parsed.fotoBuffer }];

      const base = `ml_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const pdfNombre = `${base}.pdf`;
      let pdfGuardado = false;

      const creados = []; let duplicados = 0;
      for (const pk of paqs) {
        const pc = pk.campos;
        if (pc.envio_id) {
          const [[dup]] = await db.query("SELECT id FROM despacho_ml WHERE envio_id = ? LIMIT 1", [pc.envio_id]);
          if (dup) { duplicados++; continue; }
        }
        if (!pdfGuardado) { fs.writeFileSync(path.join(PDF_DIR, pdfNombre), req.file.buffer); pdfGuardado = true; }
        let fotoNombre = null;
        if (pk.fotoBuffer) { fotoNombre = `${base}_${creados.length}.jpg`; fs.writeFileSync(path.join(IMAGENES_DIR, fotoNombre), pk.fotoBuffer); }
        const [r] = await db.query(
          `INSERT INTO despacho_ml (producto,color,sku,cantidad,comprador,recibe,envio,razon_social,cuit,condicion,venta,envio_id,envio_id_izq,envio_id_medio,destino,fecha_venta,pdf_archivo,foto_archivo,autor)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [pc.producto, pc.color, pc.sku, pc.cantidad, pc.comprador, pc.recibe, pc.envio, pc.razon_social, pc.cuit, pc.condicion, pc.venta, pc.envio_id, pc.envio_id_izq ?? pc.envio_id, pc.envio_id_medio ?? pc.envio_id, pc.destino, pc.fecha_venta, pdfNombre, fotoNombre, quien(req)]
        );
        creados.push({ id: r.insertId, producto: pc.producto, sku: pc.sku, foto: fotoNombre ? `/imagenes/${fotoNombre}` : null });
      }

      if (!creados.length) return res.json({ duplicado: true, producto: c.producto, paquetes: paqs.length });
      res.json({ id: creados[0].id, producto: creados[0].producto, sku: creados[0].sku, foto: creados[0].foto, paquetes: paqs.length, creados: creados.length, duplicados });
    } catch (e) { console.error("despacho-ml POST", e); res.status(500).json({ error: "No se pudo cargar el PDF." }); }
  });

  // Reprocesar PDFs ya cargados: regenera la foto que faltaba y corrige el SKU que había
  // quedado mal, sin volver a subir nada. Por defecto toca solo los que lo necesitan.
  app.post("/api/despacho-ml/reprocesar", PERM_CARGA, async (req, res) => {
    try {
      const todos = req.body?.todos === true;
      // rehacerFotos: rehace la foto de TODOS (sobreescribe la que haya), para corregir las que
      // habían tomado la cara del comprador. Sin esto, solo se completan las que faltan.
      const rehacer = req.body?.rehacerFotos === true;
      const [rows] = await db.query(
        `SELECT id, pdf_archivo, foto_archivo, sku, envio_id, envio_id_izq, envio_id_medio, etiqueta FROM despacho_ml
         WHERE pdf_archivo IS NOT NULL${todos || rehacer ? "" : " AND (foto_archivo IS NULL OR sku IS NULL OR sku = '' OR sku = 'o #')"}
         ORDER BY id DESC`
      );
      let fotos = 0, skus = 0, nuevos = 0, fallidos = 0;
      for (const row of rows) {
        const p = path.join(PDF_DIR, row.pdf_archivo);
        if (!fs.existsSync(p)) { fallidos++; continue; }
        let parsed;
        try { parsed = await parsearPdfML(fs.readFileSync(p)); }
        catch { fallidos++; continue; }
        const paqs = parsed.paquetes && parsed.paquetes.length ? parsed.paquetes : [{ campos: parsed.campos, fotoBuffer: parsed.fotoBuffer }];
        // ¿Qué paquete es esta fila? El del mismo envío; si no, el primero.
        let idx = paqs.findIndex((pk) => pk.campos.envio_id && [row.envio_id, row.envio_id_izq, row.envio_id_medio].includes(pk.campos.envio_id));
        if (idx < 0) idx = 0;
        const mine = paqs[idx];

        const sets = [], vals = [];
        if (mine.fotoBuffer && (!row.foto_archivo || rehacer)) {
          // Al rehacer, borramos la foto anterior (p. ej. la cara del comprador) y escribimos la nueva.
          if (row.foto_archivo && rehacer) { try { fs.unlinkSync(path.join(IMAGENES_DIR, row.foto_archivo)); } catch { /* ya no está */ } }
          const nombre = `ml_${row.id}_${Date.now()}.jpg`;
          fs.writeFileSync(path.join(IMAGENES_DIR, nombre), mine.fotoBuffer);
          sets.push("foto_archivo = ?"); vals.push(nombre); fotos++;
        }
        // Backfill de los dos números de envío (para los despachos ya cargados sin ellos) y ajuste del
        // número efectivo según la etiqueta actual: FLEX usa el del medio; el resto, el de la izquierda.
        {
          const pc = mine.campos;
          const izq = pc.envio_id_izq ?? pc.envio_id;
          const medio = pc.envio_id_medio ?? pc.envio_id;
          if (izq || medio) {
            sets.push("envio_id_izq = ?", "envio_id_medio = ?"); vals.push(izq ?? null, medio ?? null);
            const efectivo = row.etiqueta === "FLEX" ? medio : izq;
            if (efectivo && efectivo !== row.envio_id) { sets.push("envio_id = ?"); vals.push(efectivo); }
          }
        }
        if (paqs.length > 1) {
          // Multi-paquete que se había cargado mal: corregimos esta fila al paquete que le toca.
          const pc = mine.campos;
          sets.push("producto = ?", "color = ?", "sku = ?", "cantidad = ?", "envio = ?", "destino = ?");
          vals.push(pc.producto, pc.color, pc.sku, pc.cantidad, pc.envio, pc.destino);
          if (pc.sku && pc.sku !== row.sku) skus++;
        } else {
          const skuNuevo = mine.campos.sku;
          if (skuNuevo && skuNuevo !== row.sku && (!row.sku || row.sku === "o #")) { sets.push("sku = ?"); vals.push(skuNuevo); skus++; }
        }
        if (sets.length) { vals.push(row.id); try { await db.query(`UPDATE despacho_ml SET ${sets.join(", ")} WHERE id = ?`, vals); } catch { /* choque de índice: dejamos la fila como está */ } }

        // Insertar los otros paquetes que todavía no tienen fila
        if (paqs.length > 1) {
          for (let j = 0; j < paqs.length; j++) {
            if (j === idx) continue;
            const pc = paqs[j].campos;
            if (pc.envio_id) {
              const [[ex]] = await db.query("SELECT id FROM despacho_ml WHERE envio_id = ? LIMIT 1", [pc.envio_id]);
              if (ex) continue;
            }
            let fotoNombre = null;
            if (paqs[j].fotoBuffer) { fotoNombre = `ml_${row.id}_s${j}_${Date.now()}.jpg`; fs.writeFileSync(path.join(IMAGENES_DIR, fotoNombre), paqs[j].fotoBuffer); }
            try {
              await db.query(
                `INSERT INTO despacho_ml (producto,color,sku,cantidad,comprador,recibe,envio,razon_social,cuit,condicion,venta,envio_id,destino,fecha_venta,pdf_archivo,foto_archivo,autor)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [pc.producto, pc.color, pc.sku, pc.cantidad, pc.comprador, pc.recibe, pc.envio, pc.razon_social, pc.cuit, pc.condicion, pc.venta, pc.envio_id, pc.destino, pc.fecha_venta, row.pdf_archivo, fotoNombre, "reproceso"]
              );
              nuevos++;
            } catch { /* ya existe o choque: seguimos */ }
          }
        }
      }
      res.json({ ok: true, revisados: rows.length, fotos, skus, nuevos, fallidos });
    } catch (e) { console.error("despacho-ml reprocesar", e); res.status(500).json({ error: "No se pudo reprocesar." }); }
  });

  // Abrir el PDF original
  app.get("/api/despacho-ml/:id/pdf", PERM_EXP, async (req, res) => {
    try {
      const [[row]] = await db.query("SELECT pdf_archivo FROM despacho_ml WHERE id = ?", [Number(req.params.id)]);
      if (!row || !row.pdf_archivo) return res.status(404).json({ error: "No hay PDF." });
      const p = path.join(PDF_DIR, row.pdf_archivo);
      if (!fs.existsSync(p)) return res.status(404).json({ error: "Archivo no encontrado." });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="despacho-${req.params.id}.pdf"`);
      fs.createReadStream(p).pipe(res);
    } catch (e) { console.error("despacho-ml pdf", e); res.status(500).json({ error: e.message }); }
  });

  // Marcar / desmarcar preparado y despachado (expedición)
  const toggle = (campo, porCol, enCol) => async (req, res) => {
    try {
      const on = req.body?.valor !== false && req.body?.valor !== 0;
      await db.query(
        `UPDATE despacho_ml SET ${campo} = ?, ${enCol} = ${on ? "NOW()" : "NULL"}, ${porCol} = ? WHERE id = ?`,
        [on ? 1 : 0, on ? quien(req) : null, Number(req.params.id)]
      );
      res.json({ ok: true });
    } catch (e) { console.error("despacho-ml toggle", e); res.status(500).json({ error: "No se pudo actualizar." }); }
  };
  app.patch("/api/despacho-ml/:id/preparado", PERM_EXP, toggle("preparado", "preparado_por", "preparado_en"));
  app.patch("/api/despacho-ml/:id/despachado", PERM_EXP, toggle("despachado", "despachado_por", "despachado_en"));

  // Etiqueta FLEX / RETIRO del pedido. Solo el rol MERCADOLIBRE OFICINA puede aplicarla.
  const ETIQUETAS = ["FLEX", "RETIRO"];
  const soloMlOficina = async (req, res, next) => {
    try {
      const [u] = await db.query("SELECT rol FROM usuarios WHERE id = ?", [req.user?.id]);
      if (String(u[0]?.rol || "").toUpperCase().trim() === "MERCADOLIBRE OFICINA") return next();
      return res.status(403).json({ error: "Solo el rol MERCADOLIBRE OFICINA puede aplicar etiquetas." });
    } catch (e) { console.error("despacho-ml rol", e); return res.status(500).json({ error: "No se pudo verificar el rol." }); }
  };
  app.patch("/api/despacho-ml/:id/etiqueta", PERM_EXP, soloMlOficina, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const raw = String(req.body?.etiqueta || "").toUpperCase().trim();
      const et = ETIQUETAS.includes(raw) ? raw : null; // vacío u otro valor = quitar la etiqueta
      // En FLEX el número de envío vuelve a ser el del MEDIO (como era antes); sin FLEX, el de la IZQUIERDA.
      const [[row]] = await db.query("SELECT envio_id_izq, envio_id_medio FROM despacho_ml WHERE id = ?", [id]);
      const nuevoEnvio = et === "FLEX" ? (row?.envio_id_medio || null) : (row?.envio_id_izq || null);
      if (nuevoEnvio) {
        try { await db.query("UPDATE despacho_ml SET etiqueta = ?, envio_id = ? WHERE id = ?", [et, nuevoEnvio, id]); }
        catch { await db.query("UPDATE despacho_ml SET etiqueta = ? WHERE id = ?", [et, id]); } // choque de índice: al menos la etiqueta
      } else {
        await db.query("UPDATE despacho_ml SET etiqueta = ? WHERE id = ?", [et, id]);
      }
      res.json({ ok: true, etiqueta: et, envio_id: nuevoEnvio || undefined });
    } catch (e) { console.error("despacho-ml etiqueta", e); res.status(500).json({ error: "No se pudo aplicar la etiqueta." }); }
  });

  app.delete("/api/despacho-ml/:id", PERM_EXP, async (req, res) => {
    try {
      const [[row]] = await db.query("SELECT pdf_archivo, foto_archivo FROM despacho_ml WHERE id = ?", [Number(req.params.id)]);
      await db.query("DELETE FROM despacho_ml WHERE id = ?", [Number(req.params.id)]);
      if (row?.pdf_archivo) try { fs.unlinkSync(path.join(PDF_DIR, row.pdf_archivo)); } catch { /* ya no está */ }
      if (row?.foto_archivo) try { fs.unlinkSync(path.join(IMAGENES_DIR, row.foto_archivo)); } catch { /* ya no está */ }
      res.json({ ok: true });
    } catch (e) { console.error("despacho-ml DELETE", e); res.status(500).json({ error: "No se pudo borrar." }); }
  });
}

module.exports = { asegurarTablaDespachoML, registrarRutasDespachoML, parsearPdfML, lineasColumna };
