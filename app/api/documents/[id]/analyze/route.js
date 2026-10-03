import { PERMISSIONS, requireAuth } from '@/lib/auth';
import { chat, describeOllamaFailure, reasoningModel, visionText } from '@/lib/ollama';
import { recordAudit } from '@/lib/audit';
import { exec, id, now, query } from '@/lib/db';
import { isValidInfringementCode, isValidPaseField, normalizeDateValue, normalizeExtractedPaseFields, normalizeInfringementCode } from '@/lib/pase';
import { getSatInfraction } from '@/lib/sat-infracciones';
import { getPeruUbigeoCatalog } from '@/lib/ubigeo-server';
import { enqueueJob, registerJobRunner } from '@/lib/job-queue';

export const runtime = 'nodejs';
export const maxDuration = 300;

const BATCH_SIZE = 4;
const MAX_PAGES = 50;

async function bytesFor(document) {
  if (document.storage_kind === 'sqlite') return Buffer.from(document.blob_data, 'base64');
  const response = await fetch(document.blob_url, {
    headers: process.env.BLOB_READ_WRITE_TOKEN
      ? { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }
      : undefined,
  });
  if (!response.ok) throw new Error('blob_fetch_failed');
  return Buffer.from(await response.arrayBuffer());
}

async function openPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({
    data: buffer,
    disableFontFace: true,
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
}

async function pdfPage(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const text = content.items.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim();
  // Render every page even when the PDF has a text layer. Native text can be
  // stale or misaligned with handwritten marks, so the critical fields are
  // always compared against the visual reading below.
  const { createCanvas } = await import('@napi-rs/canvas');
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  const imageBase64 = canvas.toBuffer('image/png').toString('base64');
  return { pageNumber, text, imageBase64 };
}

async function analyzePage(document, page) {
  let text = page.text;
  let visualUsed = 0;
  if (page.text.length < 80) {
    text = await visionText(
      page.imageBase64,
      `Transcribe y describe esta página de ${document.name}. Devuelve texto fiel en español con nombres, fechas y números; no inventes.
Esta es una papeleta con casillas y escritura manuscrita. Para la FECHA DE LA INFRACCIÓN, lee visualmente el círculo relleno de DÍA, MES y AÑO; no copies un número de una fila que no esté marcado. Para INFRACCIÓN, lee las casillas manuscritas Tipo y Código de la sección inferior izquierda: el tipo solo puede ser L, M o G y el código tiene exactamente dos dígitos.
Transcribe también literalmente el N° Documento de Identidad (DNI de exactamente 8 dígitos) y el N° de Placa de Rodaje (conserva letras y números aunque estén separados por espacios).
Al final incluye estas dos líneas, verificadas directamente contra la imagen (si no son legibles usa NO_LEGIBLE):
FECHA_INFR_VISUAL: DD/MM/YYYY
INFRACCION_VISUAL: G-28`,
    );
    visualUsed = 1;
  }
  let verification = '';
  let dateVerification = '';
  if (page.imageBase64 && /fecha|infracci[oó]n|c[oó]digo/i.test(text)) {
    try {
      verification = await visionText(
        page.imageBase64,
        `Verificación visual independiente de una papeleta peruana. No uses una transcripción previa ni infieras por la descripción. Observa únicamente: (1) los círculos rellenos de las casillas DÍA, MES y AÑO de FECHA DE LA INFRACCIÓN; (2) las casillas manuscritas Tipo y Código de INFRACCIÓN en la parte inferior izquierda. Devuelve exactamente JSON válido, sin markdown: {"fecha_infr":"DD/MM/YYYY","infraccion":"G-28"}. La infracción debe ser únicamente L-00, M-00 o G-00. Si un dato no se distingue, usa cadena vacía.`,
      );
    } catch {
      // La transcripción principal sigue siendo utilizable si la verificación
      // visual independiente no está disponible.
    }
    if (/fecha/i.test(text)) {
      try {
        const focusedDateImage = await focusDateImage(page.imageBase64);
        dateVerification = await visionText(
          focusedDateImage,
          'Este es un recorte ampliado de la cuadrícula FECHA DE LA INFRACCIÓN de una papeleta peruana. Lee únicamente los círculos completamente rellenos (puntos negros) de las columnas DÍA, MES y AÑO; los números impresos junto a cada fila son opciones, no la selección. No uses una transcripción previa ni infieras la fecha. Devuelve exactamente JSON válido, sin markdown, con esta forma: {"fecha_infr":"DD/MM/YYYY"}. Si algún dígito no se distingue usa cadena vacía.',
        );
      } catch {
        // Si no se puede recortar la imagen, se conserva la verificación general.
      }
    }
  }
  let sensitiveMarkers = [];
  // Los campos PASE están en la primera página de la papeleta; limitar la
  // lectura enfocada evita multiplicar llamadas en anexos de varias páginas.
  if (page.imageBase64 && page.pageNumber === 1) {
    try {
      sensitiveMarkers = await readSensitiveVisualFields(page.imageBase64);
      visualUsed = 1;
    } catch {
      // La lectura textual queda disponible y el campo se marcará para
      // verificación cuando no exista evidencia visual suficiente.
    }
  }
  const markers = [
    ...sensitiveMarkers,
    verification ? `\n\n[PASE_VISUAL_VERIFICATION]\n${verification}` : '',
    dateVerification ? `\n\n[PASE_DATE_VERIFICATION]\n${dateVerification}` : '',
  ].filter(Boolean).join('\n\n');
  return { text: `${text || 'Sin texto legible.'}${markers}`, visualUsed };
}

async function focusDateImage(imageBase64) {
  return focusRegionImage(imageBase64, { x: 0.46, y: 0.20, width: 0.53, height: 0.35 }, 2);
}

async function focusRegionImage(imageBase64, region, scale = 2) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const image = await loadImage(Buffer.from(imageBase64, 'base64'));
  const width = image.width || 1;
  const height = image.height || 1;
  const sourceX = Math.max(0, Math.round(width * region.x));
  const sourceY = Math.max(0, Math.round(height * region.y));
  const sourceWidth = Math.min(width - sourceX, Math.round(width * region.width));
  const sourceHeight = Math.min(height - sourceY, Math.round(height * region.height));
  const canvas = createCanvas(Math.max(1, sourceWidth * scale), Math.max(1, sourceHeight * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = false;
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth * scale, sourceHeight * scale);
  return canvas.toBuffer('image/png').toString('base64');
}

async function readSensitiveVisualFields(imageBase64) {
  if (!imageBase64) return [];
  const primary = await visionText(
    imageBase64,
    'Analiza visualmente esta papeleta peruana. Devuelve únicamente JSON válido, sin markdown, con esta forma: {"dni":"","papeleta":"","placa":"","fecha_infr":"DD/MM/YYYY","infraccion":"G-28","confidence":{"dni":0.0,"papeleta":0.0,"placa":0.0,"fecha_infr":0.0,"infraccion":0.0}}. Lee solo lo que esté visible. DNI: exactamente 8 dígitos. Papeleta: solo dígitos. Placa: letras y números, sin espacios. Fecha: los círculos rellenos de día, mes y año de la cuadrícula FECHA DE LA INFRACCIÓN, no un número impreso cercano. Infracción: únicamente L-00, M-00 o G-00. Si un campo no se distingue, usa cadena vacía y confianza 0. No completes ni infieras datos.',
  );
  const parseJson = (value) => {
    const candidate = String(value || '').match(/\{[\s\S]*\}/)?.[0];
    if (!candidate) return {};
    try { return JSON.parse(candidate); } catch { return {}; }
  };
  const primaryData = parseJson(primary);
  const normalizedPrimary = {
    dni: String(primaryData.dni || '').replace(/\D/g, ''),
    papeleta: String(primaryData.papeleta || '').replace(/\D/g, ''),
    placa: String(primaryData.placa || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
    fecha_infr: normalizeDateValue(primaryData.fecha_infr || ''),
    infraccion: normalizeInfringementCode(primaryData.infraccion || ''),
  };
  const primaryConfidence = primaryData.confidence && typeof primaryData.confidence === 'object' ? primaryData.confidence : {};
  const lowPrimaryConfidence = Object.keys(normalizedPrimary).some((key) => {
    const score = Number(primaryConfidence[key]);
    return !Number.isFinite(score) || score < .85;
  });
  const criticalOk = !lowPrimaryConfidence
    && isValidPaseField('dni', normalizedPrimary.dni)
    && /^\d{4,}$/.test(normalizedPrimary.papeleta)
    && /^[A-Z0-9]{5,8}$/.test(normalizedPrimary.placa)
    && isValidPaseField('fecha_infr', normalizedPrimary.fecha_infr)
    && isValidInfringementCode(normalizedPrimary.infraccion);
  const markers = [`[PASE_SENSITIVE_VISUAL]\n${JSON.stringify(normalizedPrimary)}`];
  // A second, targeted reading is required when any critical value is absent
  // or structurally invalid. The crop prompts prevent the model from copying
  // a nearby printed number (the recurring source of date/code errors).
  if (!criticalOk || !normalizedPrimary.fecha_infr || !normalizedPrimary.infraccion) {
    const dateImage = await focusDateImage(imageBase64);
    const dateRead = await visionText(dateImage, 'Lee únicamente los círculos rellenos de la cuadrícula FECHA DE LA INFRACCIÓN. Devuelve JSON válido y nada más: {"fecha_infr":"DD/MM/YYYY"}. Los números impresos son opciones, no la selección; si no se distingue, usa cadena vacía.');
    markers.push(`[PASE_FOCUSED_DATE]\n${dateRead}`);
  }
  if (!criticalOk || !normalizedPrimary.infraccion) {
    const infractionImage = await focusRegionImage(imageBase64, { x: 0.03, y: 0.50, width: 0.55, height: 0.46 }, 2.5);
    const infractionRead = await visionText(infractionImage, 'Lee únicamente el tipo y código manuscrito de INFRACCIÓN. Devuelve JSON válido y nada más: {"infraccion":"G-28"}. Solo L-00, M-00 o G-00; si no se distingue, usa cadena vacía.');
    markers.push(`[PASE_FOCUSED_INFRACTION]\n${infractionRead}`);
  }
  if (!criticalOk || !normalizedPrimary.dni || !normalizedPrimary.papeleta || !normalizedPrimary.placa) {
    const identityImage = await focusRegionImage(imageBase64, { x: 0.03, y: 0.25, width: 0.94, height: 0.53 }, 2);
    const identityRead = await visionText(identityImage, 'Lee solo los datos impresos de identificación de esta papeleta. Devuelve JSON válido y nada más: {"dni":"","papeleta":"","placa":""}. DNI exactamente 8 dígitos, papeleta solo dígitos, placa solo letras y números. Si no se distingue un campo, usa cadena vacía.');
    markers.push(`[PASE_FOCUSED_IDENTITY]\n${identityRead}`);
  }
  return markers;
}

function parseStructuredFields(content) {
  if (!content) return [];
  let parsed = content;
  if (typeof content === 'string') {
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    const candidate = fenced ? fenced[1] : content;
    try { parsed = JSON.parse(candidate); } catch { return []; }
  }
  if (Array.isArray(parsed)) return parsed;
  const fields = parsed?.fields ?? parsed?.data?.fields ?? parsed?.result?.fields;
  if (Array.isArray(fields)) return fields;
  if (fields && typeof fields === 'object') {
    return Object.entries(fields).map(([fieldKey, value]) => (
      value && typeof value === 'object' ? { fieldKey, ...value } : { fieldKey, value }
    ));
  }
  return [];
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].replace(/[\*_]/g, '').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function normalizeOcrMarkup(text) {
  return String(text || '')
    .replace(/\*+/g, '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\r/g, '');
}

function visualVerificationPaseFields(document, excerpts) {
  const fields = [];
  for (const excerpt of excerpts) {
    const content = String(excerpt.content || '');
    const marker = content.match(/\[PASE_VISUAL_VERIFICATION\]([\s\S]*?)(?=\n\[PASE_DATE_VERIFICATION\]|$)/i)?.[1] || '';
    const dateMarker = content.match(/\[PASE_DATE_VERIFICATION\]([\s\S]*)$/i)?.[1] || '';
    if (!marker && !dateMarker) continue;
    const parseJson = (value) => {
      const jsonCandidate = value.match(/\{[\s\S]*\}/)?.[0];
      if (!jsonCandidate) return {};
      try { return JSON.parse(jsonCandidate); } catch { return {}; }
    };
    const parsed = parseJson(marker);
    const parsedDate = parseJson(dateMarker);
    const date = parsedDate.fecha_infr || firstMatch(dateMarker, [/FECHA_INFR_VISUAL\s*:\s*([0-9]{1,2}[\/-][0-9]{1,2}[\/-][0-9]{4})/i]) || parsed.fecha_infr || firstMatch(marker, [/FECHA_INFR_VISUAL\s*:\s*([0-9]{1,2}[\/-][0-9]{1,2}[\/-][0-9]{4})/i]);
    const code = parsed.infraccion || firstMatch(marker, [/INFRACCION_VISUAL\s*:\s*([LMG]\s*[- ]?\s*[0-9]{1,2})(?![A-Za-z0-9])/i]);
    const source = [{ documentId: document.id, page: Number(excerpt.page_number) }];
    if (date && date !== 'NO_LEGIBLE') fields.push({ fieldKey: 'fecha_infr', fieldType: 'date', value: normalizeDateValue(date), confidence: .98, sources: source });
    const normalizedCode = normalizeInfringementCode(code);
    if (isValidInfringementCode(normalizedCode)) fields.push({ fieldKey: 'infraccion', fieldType: 'text', value: normalizedCode, confidence: .98, sources: source });
  }
  return fields;
}

function sensitiveVisualPaseFields(document, excerpts) {
  const fields = [];
  const definitions = [
    ['dni', 'text'], ['papeleta', 'text'], ['placa', 'text'], ['fecha_infr', 'date'], ['infraccion', 'text'],
  ];
  for (const excerpt of excerpts) {
    const content = String(excerpt.content || '');
    const source = [{ documentId: document.id, page: Number(excerpt.page_number) }];
    const marker = content.match(/\[PASE_SENSITIVE_VISUAL\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedDate = content.match(/\[PASE_FOCUSED_DATE\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedInfraction = content.match(/\[PASE_FOCUSED_INFRACTION\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedIdentity = content.match(/\[PASE_FOCUSED_IDENTITY\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const parseJson = (value) => {
      const candidate = String(value || '').match(/\{[\s\S]*\}/)?.[0];
      if (!candidate) return {};
      try { return JSON.parse(candidate); } catch { return {}; }
    };
    const add = (data, confidence) => {
      for (const [fieldKey, fieldType] of definitions) {
        let value = data?.[fieldKey];
        if (value === null || value === undefined) continue;
        if (fieldKey === 'dni' || fieldKey === 'papeleta') value = String(value).replace(/\D/g, '');
        if (fieldKey === 'placa') value = String(value).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if (fieldKey === 'fecha_infr') value = normalizeDateValue(value);
        if (fieldKey === 'infraccion') value = normalizeInfringementCode(value);
        if (!value || value === 'NO_LEGIBLE') continue;
        fields.push({ fieldKey, fieldType, value, confidence, sourceType: confidence >= .95 ? 'visual-focused' : 'visual', sources: source });
      }
    };
    add(parseJson(marker), .86);
    add(parseJson(focusedDate), .97);
    add(parseJson(focusedInfraction), .97);
    add(parseJson(focusedIdentity), .97);
  }
  return fields;
}

const CRITICAL_OCR_FIELDS = new Set(['fecha_infr', 'infraccion', 'dni', 'placa', 'papeleta']);

function sameOcrValue(fieldKey, left, right) {
  if (!left || !right) return false;
  if (fieldKey === 'fecha_infr') return normalizeDateValue(left) === normalizeDateValue(right);
  if (fieldKey === 'infraccion') return normalizeInfringementCode(left) === normalizeInfringementCode(right);
  return String(left).replace(/[^A-Za-z0-9]/g, '').toUpperCase() === String(right).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function criticalValueIsValid(fieldKey, value) {
  if (fieldKey === 'dni') return /^\d{8}$/.test(String(value || '').replace(/\s/g, ''));
  if (fieldKey === 'papeleta') return /^\d{4,}$/.test(String(value || '').replace(/\s/g, ''));
  if (fieldKey === 'placa') return /^[A-Z0-9]{5,8}$/.test(String(value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase());
  return isValidPaseField(fieldKey, value);
}

async function reconcileOcrEvidence(document, excerpts, modelFields, catalog) {
  const textualRaw = [...heuristicPaseFields(document, excerpts), ...modelFields];
  const visualRaw = sensitiveVisualPaseFields(document, excerpts);
  const textual = normalizeExtractedPaseFields(textualRaw, catalog);
  const visual = normalizeExtractedPaseFields(visualRaw, catalog);
  const merged = normalizeExtractedPaseFields([...textualRaw, ...visualRaw], catalog);
  const byText = Object.fromEntries(textual.map((field) => [field.fieldKey, field]));
  const byVisual = Object.fromEntries(visual.map((field) => [field.fieldKey, field]));
  const byMerged = Object.fromEntries(merged.map((field) => [field.fieldKey, field]));

  for (const fieldKey of CRITICAL_OCR_FIELDS) {
    const textField = byText[fieldKey];
    const visualField = byVisual[fieldKey];
    const field = byMerged[fieldKey];
    if (!field) continue;
    const textValue = textField?.value;
    const visualValue = visualField?.value;
    const conflict = textValue && visualValue && !sameOcrValue(fieldKey, textValue, visualValue);
    const textValid = Boolean(textField && criticalValueIsValid(fieldKey, textField.value));
    const visualValid = Boolean(visualField && criticalValueIsValid(fieldKey, visualField.value));
    // A malformed focused crop must not overwrite a structurally valid text
    // reading. A valid disagreement is retained but downgraded for review.
    if (!criticalValueIsValid(fieldKey, field.value) && textValid) Object.assign(field, textField);
    else if (conflict && visualValid) Object.assign(field, visualField);
    const valid = criticalValueIsValid(fieldKey, field.value);
    const lowConfidence = Number(field.confidence || 0) < .88;
    if (conflict || !valid || lowConfidence) {
      field.verificationRequired = true;
      field.verificationReason = conflict ? 'conflicto_ocr_visual_textual' : !valid ? 'formato_no_verificado' : 'confianza_baja';
      // A conflicting value must never appear as a high-confidence automatic
      // proposal, even when one of the readers returned a plausible value.
      field.confidence = Math.min(Number(field.confidence || 0), conflict ? .68 : .78);
    } else if (textField && visualField) {
      // Agreement between independent readers increases confidence.
      field.confidence = Math.min(.99, Math.max(Number(textField.confidence || 0), Number(visualField.confidence || 0)) + .08);
      field.verificationRequired = false;
    }
  }

  const infraction = byMerged.infraccion;
  if (infraction && isValidInfringementCode(infraction.value)) {
    try {
      const satEntry = await getSatInfraction(infraction.value);
      if (!satEntry || satEntry.sourceType === 'local-fallback') {
        infraction.verificationRequired = true;
        infraction.verificationReason = satEntry ? 'catalogo_sat_local_no_confirmado' : 'codigo_no_en_catalogo_sat';
        infraction.confidence = Math.min(Number(infraction.confidence || 0), .68);
      } else {
        infraction.satVerified = true;
        infraction.satSource = satEntry.source;
      }
    } catch {
      infraction.verificationRequired = true;
      infraction.verificationReason = 'catalogo_sat_no_disponible';
      infraction.confidence = Math.min(Number(infraction.confidence || 0), .78);
    }
  }
  return merged;
}

function heuristicPaseFields(document, excerpts) {
  const fields = [];
  for (const excerpt of excerpts) {
    // Las transcripciones del agente suelen conservar negritas Markdown
    // (`**N° Documento...:**`). Se eliminan antes de aplicar las etiquetas
    // para que el formato visual no impida encontrar el valor.
    const text = normalizeOcrMarkup(excerpt.content);
    const source = [{ documentId: document.id, page: Number(excerpt.page_number) }];
    const add = (fieldKey, value, fieldType = 'text') => {
      if (value) fields.push({ fieldKey, fieldType, value, confidence: 0.82, sources: source });
    };

    const papeleta = firstMatch(text, [
      /PAPELETA[\s\S]{0,220}?N[°ºo]\s*([0-9]{4,})/i,
      /N[°ºo]\s*DE\s*PAPELETA\s*[:\-]?\s*([0-9]{4,})/i,
    ]);
    add('papeleta', papeleta);
    const apellidos = firstMatch(text, [/Apellidos\s*:\s*([^\n]+)/i]);
    const nombres = firstMatch(text, [/Nombres\s*:\s*([^\n]+)/i]);
    add('nombre', [apellidos, nombres].filter(Boolean).join(' '));
    add('dni', firstMatch(text, [/(?:N\s*(?:[°ºo]|\.º)\s*)?(?:Documento\s+de\s+Identidad|DNI)\s*[:\-]?\s*([0-9]{8})/i]));
    add('domicilio', firstMatch(text, [/Domicilio\s*:\s*([^\n]+)/i, /Direcci[oó]n\s*:\s*([^\n]+)/i]));
    add('distrito', firstMatch(text, [/Distrito\s*:\s*([^\n]+)/i]));
    add('provincia', firstMatch(text, [/Provincia\s*:\s*([^\n]+)/i]));
    add('departamento', firstMatch(text, [/Departamento\s*:\s*([^\n]+)/i, /Regi[oó]n\s*:\s*([^\n]+)/i]));
    const day = firstMatch(text, [/D[ií]a\s*:\s*([0-9]{1,2})/i]);
    const month = firstMatch(text, [/Mes\s*:\s*([0-9]{1,2})/i]);
    const year = firstMatch(text, [/A[ñn]o\s*:\s*([0-9]{4})/i]);
    if (day && month && year) add('fecha_infr', `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, 'date');
    const placa = firstMatch(text, [
      /N\s*(?:[°ºo]|\.º)\s*DE\s*PLACA(?:\s+DE\s+RODAJE)?\s*[:\-]?\s*([^\n]+)/i,
      /PLACA(?:\s+DE\s+RODAJE)?\s*[:\-]?\s*([^\n]+)/i,
    ]).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    add('placa', placa);
    const infraccion = firstMatch(text, [/C[oó]digo\s*:\s*([LMG]\s*[- ]?\s*[0-9]{1,2})(?![A-Za-z0-9])/i]);
    add('infraccion', infraccion);
  }
  return fields;
}

function firstMissingPage(existingPages, pageCount) {
  const completed = new Set(existingPages.map((row) => Number(row.page_number)));
  for (let page = 1; page <= pageCount; page += 1) {
    if (!completed.has(page)) return page;
  }
  return pageCount + 1;
}

async function createOrResumeRun(documentId) {
  const previous = (await query(
    `SELECT * FROM analysis_runs WHERE document_id=? AND status IN ('processing','failed')
      ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  ))[0];
  if (previous) {
    await exec('UPDATE analysis_runs SET status=?,error=NULL,updated_at=? WHERE id=?', ['processing', now(), previous.id]);
    return previous.id;
  }
  const runId = id();
  await exec(
    'INSERT INTO analysis_runs(id,document_id,status,next_page,processed_pages,model,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    [runId, documentId, 'processing', 1, 0, reasoningModel, now(), now()],
  );
  return runId;
}

async function proposePaseFields(document) {
  const excerpts = await query(
    'SELECT page_number,text AS content FROM document_pages WHERE document_id=? ORDER BY page_number',
    [document.id],
  );
  const prompt = `Extrae exclusivamente los campos PASE presentes en el documento.
Devuelve JSON con fields: [{fieldKey,label,fieldType,value,confidence,sources:[{documentId,page}]}].
Usa exactamente estas claves: resol, ifi, nombre, dni, fecha_infr, papeleta, placa, distrito, provincia, departamento, domicilio, infraccion.
Reglas:
- nombre es el nombre completo del administrado o conductor.
- DNI es el número de Documento de Identidad y debe conservar exactamente 8 dígitos.
- placa es la placa de rodaje; conserva letras y números aunque estén separados por espacios (por ejemplo, AUM 728 → AUM728).
- fecha_infr usa YYYY-MM-DD cuando sea posible.
- papeleta es únicamente el número de la papeleta de infracción.
- infraccion solo puede tener el formato L-00, M-00 o G-00 (dos dígitos). Si tipo y número aparecen separados, combínalos.
- No inventes RESOL ni IFI si no figuran en el documento.
- Cada valor debe citar el documentId ${document.id} y la página correspondiente.

${excerpts.map((row) => `[p.${row.page_number}] ${row.content}`).join('\n')}`;
  const response = await chat({
    model: reasoningModel,
    stream: false,
    format: 'json',
    messages: [
      { role: 'system', content: 'Responde únicamente JSON válido.' },
      { role: 'user', content: prompt },
    ],
  });
  // Ollama puede devolver el objeto de campos directamente, anidado en
  // `fields` o envuelto en un bloque Markdown. Aceptamos las tres formas.
  const modelFields = parseStructuredFields(response.message?.content ?? response);
  // La transcripción de Gemma es una primera lectura. Después se compara con
  // la lectura visual y con recortes enfocados; los conflictos quedan
  // explícitamente marcados para revisión humana.
  const fields = await reconcileOcrEvidence(
    document,
    excerpts,
    modelFields,
    getPeruUbigeoCatalog(),
  );
  // Conserva la verificación histórica de fecha/código cuando un modelo
  // antiguo haya dejado estos marcadores sin la lectura sensible nueva.
  const legacyVisual = visualVerificationPaseFields(document, excerpts);
  for (const legacyField of legacyVisual) {
    const current = fields.find((field) => field.fieldKey === legacyField.fieldKey);
    if (!current) fields.push(legacyField);
  }
  if (!fields.length) return false;
  await exec(
    'INSERT INTO agent_proposals(id,case_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)',
    [id(), document.case_id, 'field_patch', JSON.stringify({ fields }), now()],
  );
  return true;
}

async function runDocumentAnalysis(job, { updateProgress, isCanceled }) {
  const { documentId, reprocess = false } = job.payload;
  let runId;
  try {
    const document = (await query('SELECT * FROM documents WHERE id=?', [documentId]))[0];
    if (!document) throw Object.assign(new Error('Documento no encontrado.'), { code: 'not_found', retryable: false });
    if (reprocess) {
      await exec('DELETE FROM document_pages WHERE document_id=?', [documentId]);
      await exec('DELETE FROM document_chunks WHERE document_id=?', [documentId]);
      await exec("DELETE FROM agent_proposals WHERE case_id=? AND status='pending' AND payload_json LIKE ?", [document.case_id, `%${documentId}%`]);
    }

    runId = await createOrResumeRun(documentId);
    await exec('UPDATE documents SET status=?,updated_at=? WHERE id=?', ['processing', now(), documentId]);
    const bytes = await bytesFor(document);
    let pageCount = 1;
    let pdf = null;
    if (document.mime_type === 'application/pdf') {
      pdf = await openPdf(bytes);
      pageCount = pdf.numPages;
    }
    if (pageCount > MAX_PAGES) {
      const error = `El PDF contiene ${pageCount} páginas; el máximo es ${MAX_PAGES}.`;
      await exec('UPDATE documents SET status=?,page_count=?,updated_at=? WHERE id=?', ['failed', pageCount, now(), documentId]);
      await exec('UPDATE analysis_runs SET status=?,error=?,updated_at=? WHERE id=?', ['failed', error, now(), runId]);
      throw Object.assign(new Error(error), { code: 'too_many_pages', retryable: false });
    }

    await updateProgress({ current: 0, total: pageCount, stage: 'preparing' });
    let done = false;
    let proposalCreated = false;
    let warning = null;
    while (!done) {
      if (await isCanceled()) return { canceled: true };
      const existing = await query('SELECT page_number FROM document_pages WHERE document_id=? ORDER BY page_number', [documentId]);
      const startPage = firstMissingPage(existing, pageCount);
      if (startPage > pageCount) { done = true; break; }
      const endPage = Math.min(startPage + BATCH_SIZE - 1, pageCount);
      const pages = [];
      for (let pageNumber = startPage; pageNumber <= endPage; pageNumber += 1) {
        if (pdf) pages.push(await pdfPage(pdf, pageNumber));
        else pages.push({ pageNumber: 1, text: '', imageBase64: bytes.toString('base64') });
      }
      for (const page of pages) {
        if (await isCanceled()) return { canceled: true };
        await updateProgress({ current: page.pageNumber - 1, total: pageCount, stage: `analyzing_page_${page.pageNumber}` });
        const result = await analyzePage(document, page);
        const created = now();
        await exec(`INSERT INTO document_pages(id,document_id,page_number,text,visual_used,created_at)
          VALUES(?,?,?,?,?,?) ON CONFLICT(document_id,page_number) DO UPDATE SET
          text=excluded.text,visual_used=excluded.visual_used,created_at=excluded.created_at`,
        [id(), documentId, page.pageNumber, result.text, result.visualUsed, created]);
        await exec(`INSERT INTO document_chunks(id,document_id,page_number,content,created_at)
          VALUES(?,?,?,?,?) ON CONFLICT(document_id,page_number) DO UPDATE SET
          content=excluded.content,created_at=excluded.created_at`,
        [id(), documentId, page.pageNumber, result.text, created]);
        await updateProgress({ current: page.pageNumber, total: pageCount, stage: `page_${page.pageNumber}_saved` });
      }
      const processedRows = await query('SELECT page_number FROM document_pages WHERE document_id=? ORDER BY page_number', [documentId]);
      const processedPages = processedRows.length;
      const nextPage = firstMissingPage(processedRows, pageCount);
      done = processedPages >= pageCount;
      await exec('UPDATE documents SET status=?,page_count=?,updated_at=? WHERE id=?', [done ? 'analyzed' : 'processing', pageCount, now(), documentId]);
      await exec('UPDATE analysis_runs SET status=?,next_page=?,processed_pages=?,error=NULL,updated_at=? WHERE id=?', [done ? 'completed' : 'processing', nextPage, processedPages, now(), runId]);
    }

    if (done) {
      await updateProgress({ current: pageCount, total: pageCount, stage: 'creating_proposal' });
      try { proposalCreated = await proposePaseFields(document); }
      catch (error) {
        warning = 'El documento fue analizado, pero no se pudo crear la propuesta de campos.';
        await exec('UPDATE analysis_runs SET error=?,updated_at=? WHERE id=?', [error.message, now(), runId]);
      }
      await recordAudit(document.case_id, 'document_analyzed', {
        entityType: 'document', entityId: documentId,
        summary: proposalCreated ? 'Análisis completado y propuesta creada' : 'Análisis documental completado',
        details: { documentName: document.name, pages: pageCount, proposalCreated },
      });
    }
    return { processedPages: pageCount, pageCount, done, proposalCreated, warning };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failure = describeOllamaFailure(error);
    console.error('[documents/analyze] failed', { documentId, message, causeCode: failure.causeCode, statusCode: failure.statusCode, host: process.env.OLLAMA_HOST || 'https://ollama.com' });
    if (documentId && message !== 'UNAUTHORIZED') {
      try {
        await exec('UPDATE documents SET status=?,updated_at=? WHERE id=?', ['failed', now(), documentId]);
        if (runId) await exec('UPDATE analysis_runs SET status=?,error=?,updated_at=? WHERE id=?', ['failed', message, now(), runId]);
      } catch (statusError) { console.error('[documents/analyze] could not persist failed status', { documentId, message: statusError.message }); }
    }
    error.code = failure.code === 'ollama_service_unavailable' ? 'analysis_failed' : failure.code || error.code;
    error.userMessage = failure.code.startsWith('ollama_') ? `La imagen se guardó, pero ${failure.message.charAt(0).toLowerCase()}${failure.message.slice(1)}` : `La imagen se guardó, pero el análisis falló: ${message}`;
    error.retryable = failure.retryable;
    throw error;
  }
}

registerJobRunner('document_analysis', runDocumentAnalysis);

export async function POST(request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.DOCUMENTS_ANALYZE);
    const { id: documentId } = await params;
    const document = (await query('SELECT id,case_id,status,updated_at FROM documents WHERE id=?', [documentId]))[0];
    if (!document) return Response.json({ error: 'not_found' }, { status: 404 });
    const reprocess = new URL(request.url).searchParams.get('reprocess') === '1';
    const job = await enqueueJob({
      type: 'document_analysis',
      payload: { documentId, reprocess },
      caseId: document.case_id,
      documentId,
      createdBy: session.user.id,
      idempotencyKey: `document_analysis:${documentId}:${reprocess ? `retry:${document.updated_at}` : 'initial'}`,
      priority: reprocess ? 80 : 100,
    });
    return Response.json({ queued: true, job }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'UNAUTHORIZED') return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    if (message === 'FORBIDDEN') return Response.json({ error: 'forbidden' }, { status: 403 });
    return Response.json({ error: 'analysis_enqueue_failed', message }, { status: 500 });
  }
}
