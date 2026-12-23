import PizZip from 'pizzip';

import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { json, query } from '@/lib/db';
import { isValidInfringementCode, PASE_FIELDS } from '@/lib/pase';
import { ensurePaseFields } from '@/lib/pase-fields-server';
import {
  buildBookmarkValues,
  generateLegalDocument,
  getOfficialDocumentFilenames,
  LEGAL_DOCUMENTS,
} from '@/lib/word-template';
import { convertDocxToPdf } from '@/lib/docx-pdf';
import { recordAudit } from '@/lib/audit';
import {
  DOCX_MIME,
  PDF_MIME,
  artifactSha256,
  findGeneratedArtifact,
  persistGeneratedArtifact,
} from '@/lib/generated-documents';
import { enqueueJob, registerJobRunner } from '@/lib/job-queue';

export const runtime = 'nodejs';
// La conversión DOCX → PDF conserva el diseño de las plantillas oficiales y
// puede tardar más en entornos locales que arrancan Word por primera vez.
export const maxDuration = 300;

const FIELD_LABELS = Object.fromEntries(PASE_FIELDS.map((field) => [field.fieldKey, field.label]));
// Evita conversiones duplicadas cuando el usuario abre la vista previa y
// pulsa descargar (o abre dos pestañas) antes de que termine la primera.
// La persistencia en generated_documents cubre las solicitudes posteriores;
// este candado cubre únicamente la ventana concurrente del mismo proceso.
const pdfConversionLocks = new Map();

function requiredFieldKeys(type) {
  const selectedTypes = type === 'all' ? Object.keys(LEGAL_DOCUMENTS) : [type];
  return [...new Set(selectedTypes.flatMap((item) => LEGAL_DOCUMENTS[item]?.required || []))];
}

async function persistedFieldCheck(caseId, type) {
  const selectedTypes = type === 'all' ? Object.keys(LEGAL_DOCUMENTS) : [type];
  if (selectedTypes.some((item) => !LEGAL_DOCUMENTS[item])) return { error: 'document_type_invalid' };
  await ensurePaseFields(caseId);
  const rows = await query('SELECT field_key AS fieldKey,value_json AS value FROM canvas_fields WHERE case_id=?', [caseId]);
  const fields = Object.fromEntries(rows.map((row) => [row.fieldKey, json(row.value, '')]));
  const missing = requiredFieldKeys(type).filter((fieldKey) => !String(fields[fieldKey] ?? '').trim());
  return { fields, missing };
}

function downloadHeaders(filename, contentType, disposition = 'attachment', extra = {}) {
  const asciiName = filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');
  return {
    'Content-Type': contentType,
    'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'private, no-store',
    ...extra,
  };
}

async function prepareDocuments(caseId, type) {
  const selectedTypes = type === 'all' ? Object.keys(LEGAL_DOCUMENTS) : [type];
  if (selectedTypes.some((item) => !LEGAL_DOCUMENTS[item])) {
    return { response: Response.json({ error: 'document_type_invalid' }, { status: 400 }) };
  }
  const caseExists = (await query('SELECT id FROM cases WHERE id=?', [caseId]))[0];
  if (!caseExists) return { response: Response.json({ error: 'not_found' }, { status: 404 }) };

  const persisted = await persistedFieldCheck(caseId, type);
  const { fields, missing } = persisted;
  if (missing.length) {
    return { response: Response.json({ error: 'missing_fields', fields: missing.map((fieldKey) => FIELD_LABELS[fieldKey] || fieldKey) }, { status: 422 }) };
  }

  const { values, infraction } = buildBookmarkValues(fields);
  const needsInfraction = selectedTypes.some((item) => item !== 'cedula');
  if (needsInfraction && !isValidInfringementCode(fields.infraccion)) {
    return { response: Response.json({ error: 'invalid_infraccion', value: fields.infraccion }, { status: 422 }) };
  }
  if (needsInfraction && !infraction) {
    return { response: Response.json({ error: 'unknown_infraccion', value: fields.infraccion }, { status: 422 }) };
  }

  const documents = await Promise.all(selectedTypes.map((documentType) => generateLegalDocument(documentType, values)));
  return { selectedTypes, fields, values, documents };
}

async function getPdfArtifact(caseId, documentType, sourceSha256, document, filename, fields, force = false) {
  const existing = force ? null : await findGeneratedArtifact(caseId, documentType, 'pdf', sourceSha256);
  if (existing) return { artifact: existing, converter: 'persisted' };

  const lockKey = `${caseId}:${documentType}:${sourceSha256}:${force ? 'force' : 'cached'}`;
  let pending = pdfConversionLocks.get(lockKey);
  if (!pending) {
    pending = (async () => {
      // Otra solicitud pudo persistirlo mientras esperábamos la consulta
      // inicial; comprobar de nuevo antes de invocar Office.
      const latest = force ? null : await findGeneratedArtifact(caseId, documentType, 'pdf', sourceSha256);
      if (latest) return { artifact: latest, converter: 'persisted' };
      const converted = await convertDocxToPdf(document);
      if (!converted?.buffer) return { artifact: null, converter: converted?.converter || 'unavailable' };
      const artifact = await persistGeneratedArtifact({
        caseId,
        documentType,
        format: 'pdf',
        filename,
        mimeType: PDF_MIME,
        buffer: converted.buffer,
        sourceSha256,
        fieldSnapshot: fields,
        force,
      });
      return { artifact, converter: converted.converter };
    })().finally(() => pdfConversionLocks.delete(lockKey));
    pdfConversionLocks.set(lockKey, pending);
  }
  return pending;
}

async function renderPreview(caseId, prepared, type, downloadPdf) {
  const { selectedTypes, values, documents } = prepared;
  if (documents.length !== 1) {
    return Response.json({ error: 'preview_requires_single_document', message: 'Selecciona un documento para generar su vista previa.' }, { status: 400 });
  }
  const sourceSha256 = artifactSha256(documents[0].buffer);
  const officialFilenames = getOfficialDocumentFilenames(selectedTypes[0], values);
  const filename = officialFilenames.pdf;
  const sourceFilename = officialFilenames.docx;
  const result = await getPdfArtifact(caseId, selectedTypes[0], sourceSha256, documents[0], filename, prepared.fields);
  if (!result.artifact?.buffer) {
    return Response.json({
      error: 'pdf_converter_unavailable',
      message: 'No hay un conversor Office disponible para generar la vista previa PDF oficial. Instala LibreOffice o ejecuta Word en una sesión de usuario válida.',
    }, { status: 503 });
  }
  await recordAudit(caseId, 'document_previewed', {
    entityType: 'generated_document',
    summary: 'Vista previa PDF generada',
    details: { type, filename, converter: result.converter },
  });
  return new Response(result.artifact.buffer, {
    headers: downloadHeaders(filename, 'application/pdf', downloadPdf ? 'attachment' : 'inline', {
      'X-PASE-Source-Filename': encodeURIComponent(sourceFilename),
      'X-PASE-PDF-Filename': encodeURIComponent(filename),
      'X-PASE-PDF-Converter': result.converter,
      'X-PASE-Artifact-ID': result.artifact.id,
    }),
  });
}

async function responseError(response) {
  const data = await response.json().catch(() => ({}));
  const error = new Error(data.message || data.error || 'No se pudo preparar el documento.');
  error.code = data.error || 'document_generation_failed';
  error.details = data;
  error.retryable = false;
  return error;
}

async function runLegalDocumentJob(job, { updateProgress, isCanceled }) {
  const { caseId, type, preview = false, refresh = false } = job.payload;
  const prepared = await prepareDocuments(caseId, type);
  if (prepared.response) throw await responseError(prepared.response);
  const { selectedTypes, values, fields, documents } = prepared;
  if (preview) {
    if (documents.length !== 1) throw Object.assign(new Error('Selecciona un documento para generar su vista previa.'), { code: 'preview_requires_single_document', retryable: false });
    await updateProgress({ current: 0, total: 1, stage: 'converting_pdf' });
    const sourceSha256 = artifactSha256(documents[0].buffer);
    const officialFilenames = getOfficialDocumentFilenames(selectedTypes[0], values);
    const result = await getPdfArtifact(caseId, selectedTypes[0], sourceSha256, documents[0], officialFilenames.pdf, fields, refresh);
    if (!result.artifact?.buffer) throw Object.assign(new Error('No hay un conversor Office disponible para generar la vista previa PDF oficial. Instala LibreOffice o ejecuta Word en una sesión de usuario válida.'), { code: 'pdf_converter_unavailable', retryable: false });
    if (await isCanceled()) return { canceled: true };
    await recordAudit(caseId, 'document_previewed', { entityType: 'generated_document', entityId: result.artifact.id, summary: 'Vista previa PDF generada', details: { type, filename: officialFilenames.pdf, converter: result.converter } });
    await updateProgress({ current: 1, total: 1, stage: 'pdf_ready' });
    return { artifactId: result.artifact.id, filename: officialFilenames.pdf, sourceFilename: officialFilenames.docx, converter: result.converter };
  }

  const totalSteps = documents.length * (refresh ? 2 : 1);
  await updateProgress({ current: 0, total: totalSteps, stage: 'persisting_docx' });
  const artifacts = [];
  for (let index = 0; index < documents.length; index += 1) {
    if (await isCanceled()) return { canceled: true };
    const document = documents[index];
    const artifact = await persistGeneratedArtifact({ caseId, documentType: selectedTypes[index], format: 'docx', filename: document.filename, mimeType: DOCX_MIME, buffer: document.buffer, sourceSha256: artifactSha256(document.buffer), fieldSnapshot: fields, force: refresh });
    artifacts.push({ id: artifact.id, filename: artifact.filename, format: artifact.format });
    await updateProgress({ current: index + 1, total: totalSteps, stage: `docx_${index + 1}_ready` });
  }
  const pdfArtifacts = [];
  if (refresh) {
    for (let index = 0; index < documents.length; index += 1) {
      if (await isCanceled()) return { canceled: true };
      const document = documents[index];
      const officialFilenames = getOfficialDocumentFilenames(selectedTypes[index], values);
      const sourceSha256 = artifactSha256(document.buffer);
      const result = await getPdfArtifact(caseId, selectedTypes[index], sourceSha256, document, officialFilenames.pdf, fields, true);
      if (!result.artifact?.buffer) throw Object.assign(new Error('No hay un conversor Office disponible para generar las vistas previas PDF oficiales.'), { code: 'pdf_converter_unavailable', retryable: false });
      pdfArtifacts.push({ id: result.artifact.id, filename: result.artifact.filename, format: result.artifact.format });
      await updateProgress({ current: documents.length + index + 1, total: totalSteps, stage: `pdf_${index + 1}_ready` });
    }
  }
  let bundle = null;
  if (documents.length > 1) {
    const packageZip = new PizZip();
    for (const document of documents) packageZip.file(document.filename, document.buffer);
    const buffer = packageZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
    const artifact = await persistGeneratedArtifact({ caseId, documentType: 'bundle', format: 'zip', filename: 'DOCUMENTOS PASE.zip', mimeType: 'application/zip', buffer, sourceSha256: artifactSha256(Buffer.concat(documents.map((document) => document.buffer))), fieldSnapshot: fields, force: refresh });
    bundle = { id: artifact.id, filename: artifact.filename, format: artifact.format };
  }
  await recordAudit(caseId, 'documents_generated', { entityType: 'generated_document', summary: 'Documento(s) generado(s)', details: { type, documents: documents.map((document) => document.filename) } });
  return { artifacts, pdfArtifacts, bundle, refreshed: refresh, artifactId: documents.length === 1 ? artifacts[0]?.id : bundle?.id, filename: documents.length === 1 ? artifacts[0]?.filename : bundle?.filename };
}

registerJobRunner('legal_document_generation', runLegalDocumentJob);

async function enqueueLegalJob(request, { caseId, type, preview, refresh = false }) {
  const session = await requireAuth(PERMISSIONS.DOCUMENTS_GENERATE);
  const allowedType = type === 'all' || Boolean(LEGAL_DOCUMENTS[type]);
  if (!allowedType) return Response.json({ error: 'document_type_invalid' }, { status: 400 });
  const caseRow = (await query('SELECT id,updated_at AS updatedAt FROM cases WHERE id=?', [caseId]))[0];
  if (!caseRow) return Response.json({ error: 'not_found' }, { status: 404 });
  const persisted = await persistedFieldCheck(caseId, type);
  if (persisted.error === 'document_type_invalid') return Response.json({ error: persisted.error }, { status: 400 });
  if (persisted.missing.length) {
    const fields = persisted.missing.map((fieldKey) => FIELD_LABELS[fieldKey] || fieldKey);
    return Response.json({ error: 'missing_fields', fields, message: 'Completa: ' + fields.join(', ') + '.' }, { status: 422 });
  }
  const job = await enqueueJob({
    type: 'legal_document_generation',
    payload: { caseId, type, preview, refresh },
    caseId,
    createdBy: session.user.id,
    priority: preview ? 60 : 70,
    idempotencyKey: refresh ? null : `legal_document:${caseId}:${type}:${preview ? 'preview' : 'download'}:${caseRow.updatedAt}`,
  });
  return Response.json({ queued: true, job }, { status: 202 });
}

export async function GET(request, { params }) {
  try {
    const { id: caseId } = await params;
    const searchParams = new URL(request.url).searchParams;
    const type = searchParams.get('type') || '';
    if (searchParams.get('preview') !== 'pdf') return Response.json({ error: 'preview_required' }, { status: 400 });
    return await enqueueLegalJob(request, { caseId, type, preview: true, refresh: searchParams.get('refresh') === '1' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'document_generation_failed', message }, { status: authStatus(error) });
  }
}

export async function POST(request, { params }) {
  try {
    const { id: caseId } = await params;
    const { type = 'all', refresh = false } = await request.json().catch(() => ({}));
    const searchParams = new URL(request.url).searchParams;
    return await enqueueLegalJob(request, { caseId, type, preview: searchParams.get('preview') === 'pdf', refresh: Boolean(refresh) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'document_generation_failed', message }, { status: authStatus(error) });
  }
}
