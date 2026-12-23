import { z } from 'zod';

import { isPlausiblePlate, isValidInfringementCode, isValidPaseField, normalizeDateValue, normalizeInfringementCode } from './pase.js';

function boundedEnvironmentNumber(name, fallback, minimum, maximum) {
  const configured = Number(process.env[name]);
  if (!Number.isFinite(configured)) return fallback;
  return Math.max(minimum, Math.min(maximum, configured));
}

export const OCR_PIPELINE_VERSION = process.env.OCR_PIPELINE_VERSION || 'adaptive-v2';
export const OCR_MAX_VISION_CALLS = boundedEnvironmentNumber('OCR_MAX_VISION_CALLS_PER_DOCUMENT', 4, 1, 6);
export const OCR_VISION_TIMEOUT_MS = boundedEnvironmentNumber('OCR_VISION_TIMEOUT_MS', 25_000, 5_000, 90_000);
export const CRITICAL_OCR_FIELDS = ['nombre', 'dni', 'papeleta', 'placa', 'fecha_infr', 'infraccion'];
export const OPTIONAL_REASONING_FIELDS = ['nombre', 'distrito', 'provincia', 'departamento', 'domicilio'];

const text = z.union([z.string(), z.number()]).nullish().transform((value) => String(value ?? ''));
const confidence = z.union([z.number(), z.string().regex(/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/).transform(Number)]).pipe(z.number().min(0).max(1));

export const paseVisionSchema = z.object({
  resol: text,
  ifi: text,
  nombre: text,
  dni: text,
  fecha_infr: text,
  papeleta: text,
  placa: text,
  distrito: text,
  provincia: text,
  departamento: text,
  domicilio: text,
  infraccion: text,
  confidence: z.record(z.string(), confidence).optional().default({}),
}).passthrough();

function jsonCandidate(value) {
  const source = String(value || '').trim();
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1];
  return (fenced || source).match(/\{[\s\S]*\}/)?.[0] || '';
}

export function parsePaseVisionResponse(value) {
  const candidate = jsonCandidate(value);
  if (!candidate) return { data: null, error: 'missing_json' };
  try {
    const parsed = paseVisionSchema.safeParse(JSON.parse(candidate));
    return parsed.success ? { data: parsed.data, error: null } : { data: null, error: 'invalid_schema' };
  } catch {
    return { data: null, error: 'invalid_json' };
  }
}

export function normalizeVisionPaseData(data = {}) {
  return {
    resol: String(data.resol || '').trim(),
    ifi: String(data.ifi || '').trim(),
    nombre: String(data.nombre || '').replace(/\s+/g, ' ').trim(),
    dni: String(data.dni || '').replace(/\D/g, ''),
    fecha_infr: normalizeDateValue(data.fecha_infr || ''),
    papeleta: String(data.papeleta || '').replace(/\D/g, ''),
    placa: String(data.placa || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
    distrito: String(data.distrito || '').replace(/\s+/g, ' ').trim(),
    provincia: String(data.provincia || '').replace(/\s+/g, ' ').trim(),
    departamento: String(data.departamento || '').replace(/\s+/g, ' ').trim(),
    domicilio: String(data.domicilio || '').replace(/\s+/g, ' ').trim(),
    infraccion: normalizeInfringementCode(data.infraccion || ''),
    confidence: data.confidence && typeof data.confidence === 'object' ? data.confidence : {},
  };
}

export function criticalValueIsValid(fieldKey, value) {
  if (fieldKey === 'nombre') return /^[\p{L}\p{M} .'-]{4,}$/u.test(String(value || '').trim()) && /\p{L}/u.test(String(value || ''));
  if (fieldKey === 'dni') return /^\d{8}$/.test(String(value || '').replace(/\s/g, ''));
  if (fieldKey === 'papeleta') return /^\d{4,}$/.test(String(value || '').replace(/\s/g, ''));
  if (fieldKey === 'placa') return isPlausiblePlate(value);
  if (fieldKey === 'infraccion') return isValidInfringementCode(value);
  return isValidPaseField(fieldKey, value);
}

export function hasReliableCriticalFields(fields = [], minimumConfidence = 0.9) {
  const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
  return CRITICAL_OCR_FIELDS.every((fieldKey) => {
    const field = byKey.get(fieldKey);
    return field && criticalValueIsValid(fieldKey, field.value) && Number(field.confidence || 0) >= minimumConfidence;
  });
}

export function focusedVisionNeeds(data, minimumConfidence = 0.9) {
  return {
    date: !criticalValueIsValid('fecha_infr', data.fecha_infr) || Number(data.confidence?.fecha_infr || 0) < minimumConfidence,
    infraction: !criticalValueIsValid('infraccion', data.infraccion) || Number(data.confidence?.infraccion || 0) < minimumConfidence,
    identity: ['nombre', 'dni', 'papeleta', 'placa'].some((fieldKey) => !criticalValueIsValid(fieldKey, data[fieldKey]) || Number(data.confidence?.[fieldKey] || 0) < minimumConfidence),
  };
}

function comparableValue(fieldKey, value) {
  if (fieldKey === 'fecha_infr') return normalizeDateValue(value);
  if (fieldKey === 'infraccion') return normalizeInfringementCode(value);
  if (fieldKey === 'nombre') return String(value || '').normalize('NFC').toLocaleUpperCase('es-PE').replace(/[^\p{L}\p{M}]/gu, '');
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function assessCriticalOcrField(fieldKey, candidates = []) {
  const available = candidates.filter((candidate) => String(candidate?.value || '').trim());
  if (!available.length) return null;
  const priority = { texto_nativo: 0, vision_focalizada: 1, vision_general: 2, reasoning_document: 3 };
  const ranked = [...available].sort((left, right) => {
    const validity = Number(criticalValueIsValid(fieldKey, right.value)) - Number(criticalValueIsValid(fieldKey, left.value));
    return validity || (priority[left.sourceType] ?? 4) - (priority[right.sourceType] ?? 4);
  });
  const chosen = ranked[0];
  const different = available.some((candidate) => comparableValue(fieldKey, candidate.value) !== comparableValue(fieldKey, chosen.value));
  const native = available.find((candidate) => candidate.sourceType === 'texto_nativo' && criticalValueIsValid(fieldKey, candidate.value));
  const visual = available.find((candidate) => candidate.sourceType?.startsWith('vision_') && criticalValueIsValid(fieldKey, candidate.value));
  const independentAgreement = Boolean(native && visual && comparableValue(fieldKey, native.value) === comparableValue(fieldKey, visual.value));
  const valid = criticalValueIsValid(fieldKey, chosen.value);
  const visualOnlySensitive = ['nombre', 'placa', 'infraccion'].includes(fieldKey) && !native;
  const reasoningOnly = chosen.sourceType === 'reasoning_document' && !native && !visual;
  const lowConfidence = Number(chosen.confidence || 0) < .88;
  const verificationRequired = different || !valid || visualOnlySensitive || reasoningOnly || lowConfidence;
  const verificationReason = different ? 'lecturas_ocr_contradictorias'
    : !valid ? 'formato_incompleto_o_invalido'
      : visualOnlySensitive ? 'lectura_visual_sin_confirmacion_independiente'
        : reasoningOnly ? 'inferencia_sin_lectura_ocr_independiente'
          : lowConfidence ? 'confianza_no_verificada' : null;
  const confidence = verificationRequired
    ? Math.min(Number(chosen.confidence || 0), different ? .68 : !valid ? .5 : .78)
    : independentAgreement ? Math.min(Number(chosen.confidence || 0), Number(native.confidence || 0), Number(visual.confidence || 0))
      : Number(chosen.confidence || 0);
  const alternatives = [...new Map(available.map((candidate) => [comparableValue(fieldKey, candidate.value), {
    value: candidate.value,
    sourceType: candidate.sourceType || null,
  }])).values()].filter((candidate) => comparableValue(fieldKey, candidate.value) !== comparableValue(fieldKey, chosen.value));
  return { chosen, confidence, verificationRequired, verificationReason, alternatives };
}

export function classifyOcrPage({ textContent = '', quality = {}, pageNumber = 1, hasReliableNativeCriticalFields = false }) {
  const normalizedText = String(textContent || '').replace(/\s+/g, ' ').trim();
  const hasPaseSignal = /papeleta|documento\s+de\s+identidad|\bdni\b|placa|fecha\s+de\s+la\s+infracci[oó]n|infracci[oó]n/i.test(normalizedText);
  const nativeText = normalizedText.length >= 80;
  const lowQuality = Number(quality.score ?? 1) < 0.55;
  const needsVisual = pageNumber === 1 && (!nativeText || !hasReliableNativeCriticalFields || lowQuality);
  return {
    strategy: needsVisual ? (nativeText ? 'native_text_with_visual_check' : 'visual_primary') : (nativeText ? 'native_text' : 'no_relevant_content'),
    hasPaseSignal,
    nativeText,
    lowQuality,
    needsVisual,
  };
}

export function shouldRunReasoningExtraction(fields = []) {
  const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
  return OPTIONAL_REASONING_FIELDS.some((fieldKey) => !String(byKey.get(fieldKey)?.value || '').trim());
}

export function isRetriableVisionError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return /abort|timeout|fetch failed|network|temporar|429|5\d\d/.test(message);
}
