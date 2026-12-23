import { createHash } from 'node:crypto';

import { PERMISSIONS, requireAuth } from '@/lib/auth';
import { chat, describeOllamaFailure, reasoningModel, visionText } from '@/lib/ollama';
import { recordAudit } from '@/lib/audit';
import { exec, id, now, query } from '@/lib/db';
import { isValidInfringementCode, normalizeDateValue, normalizeExtractedPaseFields, normalizeInfringementCode } from '@/lib/pase';
import {
  CRITICAL_OCR_FIELDS,
  OCR_MAX_VISION_CALLS,
  OCR_PIPELINE_VERSION,
  OCR_VISION_TIMEOUT_MS,
  assessCriticalOcrField,
  classifyOcrPage,
  focusedVisionNeeds,
  hasReliableCriticalFields,
  isRetriableVisionError,
  normalizeVisionPaseData,
  parsePaseVisionResponse,
  shouldRunReasoningExtraction,
} from '@/lib/ocr-adaptive';
import { getSatInfraction } from '@/lib/sat-infracciones';
import { fieldSchema } from '@/lib/schemas';
import { getPeruUbigeoCatalog } from '@/lib/ubigeo-server';
import { enqueueJob, registerJobRunner } from '@/lib/job-queue';

export const runtime = 'nodejs';
export const maxDuration = 300;

const BATCH_SIZE = 4;
const MAX_PAGES = 50;
const MAX_RENDER_EDGE = 2200;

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
  // Un PDF con texto nativo suficiente no necesita rasterización. Se difiere
  // hasta que la clasificación de la página realmente requiera visión.
  return { pageNumber, text, async renderImage() {
    const { createCanvas } = await import('@napi-rs/canvas');
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, MAX_RENDER_EDGE / Math.max(baseViewport.width, baseViewport.height));
    const viewport = page.getViewport({ scale: Math.max(0.9, scale) });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas.toBuffer('image/png').toString('base64');
  } };
}

async function imageQuality(imageBase64) {
  try {
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const image = await loadImage(Buffer.from(imageBase64, 'base64'));
    const canvas = createCanvas(Math.max(1, Math.min(160, image.width)), Math.max(1, Math.min(160, image.height)));
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0;
    let sumSquares = 0;
    for (let index = 0; index < pixels.length; index += 16) {
      const luminance = (pixels[index] * .2126) + (pixels[index + 1] * .7152) + (pixels[index + 2] * .0722);
      sum += luminance;
      sumSquares += luminance * luminance;
    }
    const count = Math.max(1, Math.ceil(pixels.length / 16));
    const contrast = Math.sqrt(Math.max(0, (sumSquares / count) - ((sum / count) ** 2)));
    const effectiveEdge = Math.min(image.width, image.height);
    const score = Math.min(1, (effectiveEdge >= 700 ? .45 : effectiveEdge >= 420 ? .3 : .1) + (contrast >= 18 ? .35 : contrast >= 10 ? .2 : .05) + .2);
    return { width: image.width, height: image.height, contrast: Math.round(contrast), score };
  } catch {
    return { width: 0, height: 0, contrast: 0, score: 0 };
  }
}

function createVisionBudget(meta) {
  return {
    get calls() { return meta.visionCalls; },
    maxCalls: OCR_MAX_VISION_CALLS,
    warn(message) { meta.warnings.push(message); },
    consume() { meta.visionCalls += 1; },
    recordDuration(milliseconds) { meta.stageMs.vision += milliseconds; },
  };
}

async function callVision(imageBase64, prompt, budget, label) {
  if (!imageBase64 || budget.calls >= budget.maxCalls) {
    if (imageBase64) budget.warn(`Se alcanzó el límite de lecturas visuales antes de ${label}.`);
    return '';
  }
  for (let attempt = 0; attempt < 2 && budget.calls < budget.maxCalls; attempt += 1) {
    budget.consume();
    const startedAt = Date.now();
    let timeoutId;
    try {
      // El cliente de Ollama no expone AbortSignal para respuestas no stream.
      // El límite evita bloquear la cola; cualquier respuesta tardía se ignora.
      return await Promise.race([
        visionText(imageBase64, prompt),
        new Promise((_, reject) => { timeoutId = setTimeout(() => reject(Object.assign(new Error('vision_timeout'), { code: 'timeout' })), OCR_VISION_TIMEOUT_MS); }),
      ]);
    } catch (error) {
      if (attempt === 1 || !isRetriableVisionError(error)) {
        budget.warn(`No se pudo completar ${label}; se conserva la evidencia disponible.`);
        return '';
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    } finally {
      clearTimeout(timeoutId);
      budget.recordDuration(Date.now() - startedAt);
    }
  }
  return '';
}

async function analyzePage(document, page, meta) {
  const nativeStartedAt = Date.now();
  const nativeFields = heuristicPaseFields(document, [{ content: page.text, page_number: page.pageNumber }], .92);
  const hasReliableNativeCriticalFields = hasReliableCriticalFields(nativeFields);
  let classification = classifyOcrPage({
    textContent: page.text,
    quality: { score: 1 },
    pageNumber: page.pageNumber,
    hasReliableNativeCriticalFields,
  });
  let imageBase64 = page.imageBase64 || '';
  const additionalPasePageNeedsVisual = page.pageNumber > 1 && classification.hasPaseSignal && !classification.nativeText;
  meta.stageMs.native += Date.now() - nativeStartedAt;
  if (classification.needsVisual || additionalPasePageNeedsVisual || imageBase64) {
    if (!imageBase64 && page.renderImage) {
      const renderStartedAt = Date.now();
      imageBase64 = await page.renderImage();
      meta.stageMs.render += Date.now() - renderStartedAt;
    }
    const qualityStartedAt = Date.now();
    const quality = await imageQuality(imageBase64);
    meta.stageMs.quality += Date.now() - qualityStartedAt;
    if (quality.score < .55) meta.warnings.push(`La página ${page.pageNumber} tiene resolución o contraste insuficiente; coteja los campos propuestos con el original.`);
    classification = classifyOcrPage({ textContent: page.text, quality, pageNumber: page.pageNumber, hasReliableNativeCriticalFields });
  }
  meta.strategies.add(classification.strategy);
  let text = page.text;
  let markers = [];
  const additionalVisual = page.pageNumber > 1 && classification.hasPaseSignal
    && (!classification.nativeText || classification.lowQuality);
  if ((classification.needsVisual || additionalVisual) && imageBase64) {
    const visual = await readSensitiveVisualFields(imageBase64, createVisionBudget(meta));
    markers = visual.markers;
    meta.warnings.push(...visual.warnings);
    if (!text && visual.transcription) text = visual.transcription;
  }
  return {
    text: `${text || 'Sin texto legible.'}${markers.length ? `\n\n${markers.join('\n\n')}` : ''}`,
    visualUsed: markers.length ? 1 : 0,
    classification,
  };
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
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth * scale, sourceHeight * scale);
  return canvas.toBuffer('image/png').toString('base64');
}

async function readSensitiveVisualFields(imageBase64, budget) {
  const warnings = [];
  if (!imageBase64) return { markers: [], warnings };
  const primary = await callVision(
    imageBase64,
    'Transcribe literalmente esta papeleta peruana. Devuelve solo JSON válido, sin markdown, con las 12 claves PASE: resol, ifi, nombre, dni, fecha_infr, papeleta, placa, distrito, provincia, departamento, domicilio, infraccion y confidence por clave (0 a 1). No reconstruyas letras o dígitos por contexto. RESOL e IFI deben quedar vacíos si no figuran. Conserva los espacios y tildes del nombre; DNI tiene 8 dígitos, papeleta solo dígitos, placa letras y números. Para infracción lee por separado el trazo de la letra y de los dos números, sin escoger un código porque figure en un catálogo. Si un valor no se distingue, usa cadena vacía y confianza 0.',
    budget,
    'la lectura visual general',
  );
  const parsed = parsePaseVisionResponse(primary);
  if (!parsed.data) warnings.push('La lectura visual general no devolvió datos estructurados válidos; se intenta recuperar los campos focalizados.');
  const primaryData = normalizeVisionPaseData(parsed.data || {});
  const markers = parsed.data ? [`[PASE_SENSITIVE_VISUAL]\n${JSON.stringify(primaryData)}`] : [];
  const needs = focusedVisionNeeds(primaryData);
  // Nombre, placa y código requieren una segunda mirada incluso si la lectura
  // general se declara segura: la autoconfianza del modelo no es una prueba.
  if (budget.calls < budget.maxCalls) {
    const read = await callVision(await focusRegionImage(imageBase64, { x: 0.03, y: 0.50, width: 0.55, height: 0.46 }, 2.5), 'Transcribe literalmente SOLO el código de infracción visible en este recorte. Compara el trazo inicial con L, M y G y distingue cada dígito; no elijas por plausibilidad legal. Devuelve JSON válido: {"infraccion":"","confidence":{"infraccion":0}}. Si no es legible, deja el valor vacío.', budget, 'el recorte de infracción');
    const result = parsePaseVisionResponse(read);
    if (result.data) markers.push(`[PASE_FOCUSED_INFRACTION]\n${JSON.stringify(normalizeVisionPaseData(result.data))}`);
  }
  if (budget.calls < budget.maxCalls) {
    const read = await callVision(await focusRegionImage(imageBase64, { x: 0.03, y: 0.25, width: 0.94, height: 0.53 }, 2), 'Transcribe literalmente SOLO nombre y apellidos, DNI, número de papeleta y placa de este recorte. Comprueba el primer carácter de la placa y las letras interiores del nombre. Conserva tildes y espacios del nombre. No completes caracteres por contexto. Devuelve JSON válido: {"nombre":"","dni":"","papeleta":"","placa":"","confidence":{"nombre":0,"dni":0,"papeleta":0,"placa":0}}. Si un campo no es legible, déjalo vacío.', budget, 'el recorte de identidad');
    const result = parsePaseVisionResponse(read);
    if (result.data) markers.push(`[PASE_FOCUSED_IDENTITY]\n${JSON.stringify(normalizeVisionPaseData(result.data))}`);
  }
  if (needs.date && budget.calls < budget.maxCalls) {
    const read = await callVision(await focusDateImage(imageBase64), 'Lee solo la fecha marcada en la cuadrícula FECHA DE LA INFRACCIÓN. Devuelve JSON válido: {"fecha_infr":"DD/MM/YYYY","confidence":{"fecha_infr":0}}. Si no se distingue usa cadena vacía y 0.', budget, 'el recorte de fecha');
    const result = parsePaseVisionResponse(read);
    if (result.data) markers.push(`[PASE_FOCUSED_DATE]\n${JSON.stringify(normalizeVisionPaseData(result.data))}`);
  }
  return { markers, warnings };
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
    ['resol', 'text'], ['ifi', 'text'], ['nombre', 'text'], ['dni', 'text'], ['fecha_infr', 'date'], ['papeleta', 'text'],
    ['placa', 'text'], ['distrito', 'text'], ['provincia', 'text'], ['departamento', 'text'], ['domicilio', 'text'], ['infraccion', 'text'],
  ];
  for (const excerpt of excerpts) {
    const content = String(excerpt.content || '');
    const source = [{ documentId: document.id, page: Number(excerpt.page_number) }];
    const marker = content.match(/\[PASE_SENSITIVE_VISUAL\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedDate = content.match(/\[PASE_FOCUSED_DATE\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedInfraction = content.match(/\[PASE_FOCUSED_INFRACTION\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const focusedIdentity = content.match(/\[PASE_FOCUSED_IDENTITY\]\s*([\s\S]*?)(?=\n\[PASE_|$)/i)?.[1] || '';
    const parseJson = (value) => parsePaseVisionResponse(value).data || {};
    const add = (data, sourceType) => {
      for (const [fieldKey, fieldType] of definitions) {
        let value = data?.[fieldKey];
        if (value === null || value === undefined) continue;
        if (fieldKey === 'dni' || fieldKey === 'papeleta') value = String(value).replace(/\D/g, '');
        if (fieldKey === 'placa') value = String(value).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if (fieldKey === 'fecha_infr') value = normalizeDateValue(value);
        if (fieldKey === 'infraccion') value = normalizeInfringementCode(value);
        if (!value || value === 'NO_LEGIBLE') continue;
        const confidence = data?.confidence?.[fieldKey];
        fields.push({
          fieldKey,
          fieldType,
          value,
          // Sin calibración externa, ausencia de confianza no significa certeza.
          confidence: Number.isFinite(confidence) ? confidence : 0,
          sourceType,
          sources: source,
        });
      }
    };
    add(parseJson(marker), 'vision_general');
    add(parseJson(focusedDate), 'vision_focalizada');
    add(parseJson(focusedInfraction), 'vision_focalizada');
    add(parseJson(focusedIdentity), 'vision_focalizada');
  }
  return fields;
}

async function reconcileOcrEvidence(document, excerpts, modelFields, catalog) {
  // Los marcadores visuales no son texto nativo. Extraerlos de nuevo mediante
  // reglas o razonamiento no constituye una lectura independiente.
  const nativeExcerpts = excerpts.map((excerpt) => ({
    ...excerpt,
    content: String(excerpt.content || '').split(/\n\s*\[PASE_/i)[0],
  }));
  const nativeRaw = heuristicPaseFields(document, nativeExcerpts);
  const visualRaw = sensitiveVisualPaseFields(document, excerpts);
  const merged = normalizeExtractedPaseFields([...modelFields, ...visualRaw, ...nativeRaw], catalog);
  const byMerged = Object.fromEntries(merged.map((field) => [field.fieldKey, field]));
  const candidateGroups = [nativeRaw, visualRaw.filter((field) => field.sourceType === 'vision_focalizada'),
    visualRaw.filter((field) => field.sourceType === 'vision_general'), modelFields];
  const candidates = candidateGroups.flatMap((group) => normalizeExtractedPaseFields(group, catalog));

  for (const fieldKey of CRITICAL_OCR_FIELDS) {
    const field = byMerged[fieldKey];
    if (!field) continue;
    const decision = assessCriticalOcrField(fieldKey, candidates.filter((candidate) => candidate.fieldKey === fieldKey));
    if (!decision) continue;
    Object.assign(field, decision.chosen, {
      confidence: decision.confidence,
      verificationRequired: decision.verificationRequired,
      verificationReason: decision.verificationReason,
      alternatives: decision.alternatives,
    });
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

function heuristicPaseFields(document, excerpts, confidence = .82) {
  const fields = [];
  for (const excerpt of excerpts) {
    // Las transcripciones del agente suelen conservar negritas Markdown
    // (`**N° Documento...:**`). Se eliminan antes de aplicar las etiquetas
    // para que el formato visual no impida encontrar el valor.
    const text = normalizeOcrMarkup(excerpt.content);
    const source = [{ documentId: document.id, page: Number(excerpt.page_number) }];
    const add = (fieldKey, value, fieldType = 'text') => {
      if (value) fields.push({ fieldKey, fieldType, value, confidence, sourceType: 'texto_nativo', sources: source });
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

async function createOrResumeRun(documentId, { sourceSha256 }) {
  const previous = (await query(
    `SELECT * FROM analysis_runs WHERE document_id=? AND status IN ('processing','failed')
      ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  ))[0];
  if (previous) {
    await exec(
      'UPDATE analysis_runs SET status=?,error=NULL,pipeline_version=?,source_sha256=?,strategy_json=?,metrics_json=?,warnings_json=?,updated_at=? WHERE id=?',
      ['processing', OCR_PIPELINE_VERSION, sourceSha256, '{}', '{}', '[]', now(), previous.id],
    );
    return previous.id;
  }
  const runId = id();
  await exec(
    `INSERT INTO analysis_runs(id,document_id,status,next_page,processed_pages,model,pipeline_version,source_sha256,strategy_json,metrics_json,warnings_json,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [runId, documentId, 'processing', 1, 0, reasoningModel, OCR_PIPELINE_VERSION, sourceSha256, '{}', '{}', '[]', now(), now()],
  );
  return runId;
}

async function updateAnalysisRunTelemetry(runId, meta, status = 'completed') {
  if (!runId) return;
  const metrics = {
    visionCalls: meta.visionCalls,
    durationMs: Date.now() - meta.startedAt,
    pages: meta.pages,
    stageMs: meta.stageMs,
    reviewFieldCount: meta.reviewFieldCount || 0,
  };
  await exec(
    `UPDATE analysis_runs SET status=?,pipeline_version=?,source_sha256=?,strategy_json=?,metrics_json=?,warnings_json=?,updated_at=? WHERE id=?`,
    [status, OCR_PIPELINE_VERSION, meta.sourceSha256, JSON.stringify({ strategies: [...meta.strategies] }), JSON.stringify(metrics), JSON.stringify(meta.warnings), now(), runId],
  );
}

async function proposePaseFields(document, analysisMeta) {
  const excerpts = await query(
    'SELECT page_number,text AS content FROM document_pages WHERE document_id=? ORDER BY page_number',
    [document.id],
  );
  const localFields = normalizeExtractedPaseFields([
    ...heuristicPaseFields(document, excerpts),
    ...sensitiveVisualPaseFields(document, excerpts),
  ], getPeruUbigeoCatalog());
  let modelFields = [];
  if (shouldRunReasoningExtraction(localFields)) {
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
    // RESOL e IFI no se infieren: solo pueden venir de evidencia explícita
    // local o visual del propio documento.
    const rawModelFields = parseStructuredFields(response.message?.content ?? response)
      .filter((field) => !['resol', 'ifi'].includes(String(field.fieldKey || '').toLowerCase()));
    modelFields = rawModelFields.flatMap((field) => {
      const parsedField = fieldSchema.safeParse({
        ...field,
        label: String(field.label || field.fieldKey || ''),
        sources: Array.isArray(field.sources) ? field.sources : [],
      });
      return parsedField.success ? [{ ...parsedField.data, sourceType: 'reasoning_document' }] : [];
    });
    if (modelFields.length < rawModelFields.length) analysisMeta.warnings.push('Se descartaron respuestas generales que no cumplieron el esquema de campos.');
  } else {
    analysisMeta.warnings.push('La extracción local fue suficiente; se omitió el razonamiento general.');
  }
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
  if (!fields.length) return { created: false, reviewFields: [] };
  await exec(
    'INSERT INTO agent_proposals(id,case_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)',
    [id(), document.case_id, 'field_patch', JSON.stringify({
      fields,
      analysis: {
        pipelineVersion: OCR_PIPELINE_VERSION,
        strategy: [...analysisMeta.strategies],
        visionCalls: analysisMeta.visionCalls,
        warnings: analysisMeta.warnings,
      },
    }), now()],
  );
  return {
    created: true,
    reviewFields: fields.filter((field) => field.verificationRequired).map((field) => field.fieldKey),
  };
}

async function runDocumentAnalysis(job, { updateProgress, isCanceled }) {
  const { documentId, reprocess = false } = job.payload;
  let runId;
  let analysisMeta;
  try {
    const document = (await query('SELECT * FROM documents WHERE id=?', [documentId]))[0];
    if (!document) throw Object.assign(new Error('Documento no encontrado.'), { code: 'not_found', retryable: false });
    if (reprocess) {
      await exec('DELETE FROM document_pages WHERE document_id=?', [documentId]);
      await exec('DELETE FROM document_chunks WHERE document_id=?', [documentId]);
      await exec("DELETE FROM agent_proposals WHERE case_id=? AND status='pending' AND payload_json LIKE ?", [document.case_id, `%${documentId}%`]);
    }

    const bytes = await bytesFor(document);
    analysisMeta = {
      sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      strategies: new Set(),
      visionCalls: 0,
      warnings: [],
      pages: 0,
      stageMs: { native: 0, render: 0, quality: 0, vision: 0, proposal: 0 },
      reviewFieldCount: 0,
      startedAt: Date.now(),
    };
    runId = await createOrResumeRun(documentId, { sourceSha256: analysisMeta.sourceSha256 });
    await exec('UPDATE documents SET status=?,updated_at=? WHERE id=?', ['processing', now(), documentId]);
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
    let reviewFields = [];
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
        await updateProgress({ current: page.pageNumber - 1, total: pageCount, stage: page.pageNumber === 1 ? 'validating_critical_fields' : `reading_page_${page.pageNumber}` });
        const result = await analyzePage(document, page, analysisMeta);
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
      analysisMeta.pages = processedPages;
      await exec('UPDATE analysis_runs SET status=?,next_page=?,processed_pages=?,error=NULL,updated_at=? WHERE id=?', ['processing', nextPage, processedPages, now(), runId]);
    }

    if (done) {
      await updateProgress({ current: pageCount, total: pageCount, stage: 'creating_proposal' });
      try {
        const proposalStartedAt = Date.now();
        const proposal = await proposePaseFields(document, analysisMeta);
        analysisMeta.stageMs.proposal += Date.now() - proposalStartedAt;
        proposalCreated = proposal.created;
        reviewFields = proposal.reviewFields;
        analysisMeta.reviewFieldCount = reviewFields.length;
      }
      catch (error) {
        warning = 'El documento fue analizado, pero no se pudo crear la propuesta de campos.';
        analysisMeta.warnings.push(warning);
        await exec('UPDATE analysis_runs SET error=?,updated_at=? WHERE id=?', [error.message, now(), runId]);
      }
      if (analysisMeta.warnings.length && !warning) warning = 'Análisis completado con observaciones.';
      await updateAnalysisRunTelemetry(runId, analysisMeta, analysisMeta.warnings.length ? 'completed_with_observations' : 'completed');
      await recordAudit(document.case_id, 'document_analyzed', {
        entityType: 'document', entityId: documentId,
        summary: proposalCreated ? 'Análisis completado y propuesta creada' : 'Análisis documental completado',
        details: { documentName: document.name, pages: pageCount, proposalCreated, pipelineVersion: OCR_PIPELINE_VERSION, visionCalls: analysisMeta.visionCalls, warnings: analysisMeta.warnings.length },
      });
    }
    return {
      processedPages: pageCount,
      pageCount,
      done,
      proposalCreated,
      warning,
      strategy: [...(analysisMeta?.strategies || [])],
      visionCalls: analysisMeta?.visionCalls || 0,
      warnings: analysisMeta?.warnings || [],
      reviewFields,
    };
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
