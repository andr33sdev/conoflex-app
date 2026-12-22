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
function lineasColumna(items, xMax) {
  const its = items.filter((i) => i.str && i.str.length && i.transform[4] < xMax);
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

async function parsearPdfML(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { getDocument, OPS } = pdfjs;
  const doc = await getDocument({ data: new Uint8Array(buffer), disableWorker: true }).promise;

  // 1) Texto por líneas (todas las páginas)
  let L = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    L = L.concat(lineasColumna((await page.getTextContent()).items, 400));
  }
  const T = L.join("\n");
  const m = (re) => { const x = T.match(re); return x ? x[1].trim() : null; };
  const idx = (re) => L.findIndex((l) => re.test(l));

  const iDet = idx(/Detalle de la venta/i);
  let producto = (iDet >= 0 ? L.slice(iDet + 1) : L).find(
    (l) => l.length > 14 && /[A-Za-zÁÉÍÓÚ]{4}/.test(l) && !/^#|Imprimir|Cobro|Resumir|Monitor|Ventas$/i.test(l)
  );
  if (producto) producto = producto.split(/\s+#\d/)[0].replace(/\s*\|.*$/, "").trim();

  let envio = null, recibe = null;
  const iEnv = idx(/^Datos del env[íi]o/i);
  if (iEnv >= 0) {
    const iEnd = L.findIndex((l, i) => i > iEnv && /^Datos (para su factura|del comprador|de su factura)/i.test(l));
    const blk = L.slice(iEnv + 1, iEnd > iEnv ? iEnd : iEnv + 6).filter(Boolean);
    recibe = (blk.find((l) => /^Recibe:/i.test(l)) || "").replace(/^Recibe:\s*/i, "") || null;
    envio = blk
      .filter((l) => !/^Recibe:/i.test(l) && !/Impuesto|Retenci|Débito|Crédito|Bonificaci|Cargo|IIBB|\$/i.test(l))
      .join(" ").replace(/Referencia:/, "Ref:").trim() || null;
  }
  const neg = L.find((l) => /\|\s*Negocio\s*$/.test(l));
  const comprador = neg ? neg.replace(/\s*\|\s*CUIT.*$/, "").trim() : (recibe || null);

  // Destino = pueblo y provincia, desde la línea "CP 5109 - Unquillo, Colón, Córdoba"
  let destino = null;
  const cp = T.match(/CP\s*\d+\s*-\s*([^\n]+)/i);
  if (cp) {
    const partes = cp[1].split(",").map((s) => s.trim()).filter(Boolean);
    if (partes.length >= 2) destino = `${partes[0]}, ${partes[partes.length - 1]}`;
    else if (partes.length === 1) destino = partes[0];
  }

  const campos = {
    producto: producto || null,
    color: m(/Color:\s*([^\n|]+)/),
    // Hay dos "SKU" en la hoja: el del buscador del nav ("...por título, SKU o #") y el real
    // del producto ("Color: ... | SKU 2071LE-2R NA"). Tomamos el primero que parezca un código
    // real (tiene al menos un dígito), así ignoramos el "o #" del buscador.
    sku: (() => {
      const re = /SKU\s+([^\n|]+?)(?:\s*(?:Bonificaci|Venta por|Cobro|\$)|\n|$)/gi;
      let x;
      while ((x = re.exec(T))) {
        const v = x[1].trim().replace(/\s{2,}/g, " ");
        if (/\d/.test(v) && /[A-Za-z0-9]{3,}/.test(v) && !/^o\b/i.test(v)) return v.slice(0, 118);
      }
      return null;
    })(),
    cantidad: Number(m(/(\d+)\s+unidad(?:es)?/)) || 1,
    comprador,
    recibe,
    envio,
    razon_social: m(/Razón social\s+([A-ZÁÉÍÓÚÑ0-9][^\n]+)/),
    cuit: m(/CUIT[:\s]+(\d{11})/),
    condicion: m(/\b(0[0-9]\s*-\s*[^\n]+?Inscripto|Consumidor Final|Responsable Monotributo|Monotributo|Exento)/i),
    venta: m(/#(\d{12,})/) || m(/#(\d{9,})\s*\|/),
    envio_id: m(/#\d{12,}\s*\|\s*#(\d{6,})/) || m(/#(\d{9,13})\s*\|\s*\d+ \w+ \d{1,2}:\d{2}/),
    destino,
    fecha_venta: m(/(\d+ \w+ \d{1,2}:\d{2})\s*hs/),
  };

  // 2) Foto del producto: la imagen chica dibujada en la columna del producto (x≈59).
  let fotoBuffer = null;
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
    // La foto del producto es una imagen chica y casi cuadrada en la columna de contenido
    // (izquierda). En los PDF de escritorio cae en x≈59; en los de la tablet (iOS "Guardar
    // como PDF") la página se rasteriza distinto y la foto queda en x≈119. Por eso no fijamos
    // un x exacto: buscamos la imagen chica más cuadrada del área de contenido y, si hay
    // varias, la de mayor tamaño (los iconos de la interfaz son más chicos que la foto).
    const cand = imgs
      .filter((f) => {
        const ar = f.w > 0 ? f.h / f.w : 0;
        return f.w >= 12 && f.w <= 44 && ar >= 0.6 && ar <= 1.7 && f.x >= 40 && f.x <= 320;
      })
      .sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (cand && sharp) {
      const raw = await new Promise((res) => {
        const t = setTimeout(() => res(null), 8000);
        try { page.objs.get(cand.name, (o) => { clearTimeout(t); res(o); }); } catch { res(null); }
      });
      if (raw && raw.data && raw.width >= 40 && raw.height >= 40) {
        const ch = raw.kind === 3 ? 4 : raw.kind === 2 ? 3 : 1;
        fotoBuffer = await sharp(Buffer.from(raw.data), { raw: { width: raw.width, height: raw.height, channels: ch } })
          .resize(300, 300, { fit: "contain", background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer();
      }
    }
  } catch { /* si falla la foto, seguimos sin ella */ }

  return { campos, fotoBuffer };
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
  for (const col of ["ADD COLUMN envio_id VARCHAR(40)", "ADD COLUMN destino VARCHAR(160)", "ADD COLUMN etiqueta VARCHAR(10)"]) {
    try { await db.query(`ALTER TABLE despacho_ml ${col}`); } catch { /* ya existe */ }
  }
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

      if (c.venta) {
        const [[dup]] = await db.query("SELECT id FROM despacho_ml WHERE venta = ? LIMIT 1", [c.venta]);
        if (dup) return res.json({ duplicado: true, id: dup.id, producto: c.producto });
      }

      const base = `ml_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const pdfNombre = `${base}.pdf`;
      fs.writeFileSync(path.join(PDF_DIR, pdfNombre), req.file.buffer);
      let fotoNombre = null;
      if (parsed.fotoBuffer) { fotoNombre = `${base}.jpg`; fs.writeFileSync(path.join(IMAGENES_DIR, fotoNombre), parsed.fotoBuffer); }

      const [r] = await db.query(
        `INSERT INTO despacho_ml (producto,color,sku,cantidad,comprador,recibe,envio,razon_social,cuit,condicion,venta,envio_id,destino,fecha_venta,pdf_archivo,foto_archivo,autor)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [c.producto, c.color, c.sku, c.cantidad, c.comprador, c.recibe, c.envio, c.razon_social, c.cuit, c.condicion, c.venta, c.envio_id, c.destino, c.fecha_venta, pdfNombre, fotoNombre, quien(req)]
      );
      res.json({ id: r.insertId, producto: c.producto, sku: c.sku, foto: fotoNombre ? `/imagenes/${fotoNombre}` : null });
    } catch (e) { console.error("despacho-ml POST", e); res.status(500).json({ error: "No se pudo cargar el PDF." }); }
  });

  // Reprocesar PDFs ya cargados: regenera la foto que faltaba y corrige el SKU que había
  // quedado mal, sin volver a subir nada. Por defecto toca solo los que lo necesitan.
  app.post("/api/despacho-ml/reprocesar", PERM_CARGA, async (req, res) => {
    try {
      const todos = req.body?.todos === true;
      const [rows] = await db.query(
        `SELECT id, pdf_archivo, foto_archivo, sku FROM despacho_ml
         WHERE pdf_archivo IS NOT NULL${todos ? "" : " AND (foto_archivo IS NULL OR sku IS NULL OR sku = '' OR sku = 'o #')"}
         ORDER BY id DESC`
      );
      let fotos = 0, skus = 0, fallidos = 0;
      for (const row of rows) {
        const p = path.join(PDF_DIR, row.pdf_archivo);
        if (!fs.existsSync(p)) { fallidos++; continue; }
        let parsed;
        try { parsed = await parsearPdfML(fs.readFileSync(p)); }
        catch { fallidos++; continue; }
        const sets = [], vals = [];
        if (parsed.fotoBuffer && !row.foto_archivo) {
          const nombre = `ml_${row.id}_${Date.now()}.jpg`;
          fs.writeFileSync(path.join(IMAGENES_DIR, nombre), parsed.fotoBuffer);
          sets.push("foto_archivo = ?"); vals.push(nombre); fotos++;
        }
        const skuNuevo = parsed.campos.sku;
        if (skuNuevo && skuNuevo !== row.sku && (!row.sku || row.sku === "o #")) {
          sets.push("sku = ?"); vals.push(skuNuevo); skus++;
        }
        if (sets.length) { vals.push(row.id); await db.query(`UPDATE despacho_ml SET ${sets.join(", ")} WHERE id = ?`, vals); }
      }
      res.json({ ok: true, revisados: rows.length, fotos, skus, fallidos });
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
      const raw = String(req.body?.etiqueta || "").toUpperCase().trim();
      const et = ETIQUETAS.includes(raw) ? raw : null; // vacío u otro valor = quitar la etiqueta
      await db.query("UPDATE despacho_ml SET etiqueta = ? WHERE id = ?", [et, Number(req.params.id)]);
      res.json({ ok: true, etiqueta: et });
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
