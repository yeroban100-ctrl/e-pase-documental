import { CRITICAL_OCR_FIELDS, criticalValueIsValid } from './ocr-adaptive.js';
import { isValidPaseField, normalizeDateValue, normalizeInfringementCode } from './pase.js';

export function prepareOcrProposalAcceptance(fields = [], decision = {}) {
  const available = new Map(fields.map((field) => [field.fieldKey, field]));
  const hasReview = fields.some((field) => field.verificationRequired);
  if (hasReview && !Array.isArray(decision.selectedFieldKeys)) {
    return { error: 'Selecciona explícitamente los campos que deseas aplicar.' };
  }
  const selected = decision.selectedFieldKeys ?? fields.map((field) => field.fieldKey);
  if (!Array.isArray(selected) || !selected.length || selected.some((key) => !available.has(key)) || new Set(selected).size !== selected.length) {
    return { error: 'La selección de campos no es válida.' };
  }
  const confirmed = new Set(Array.isArray(decision.confirmedFieldKeys) ? decision.confirmedFieldKeys : []);
  const overrides = decision.fieldOverrides && typeof decision.fieldOverrides === 'object' && !Array.isArray(decision.fieldOverrides)
    ? decision.fieldOverrides : {};
  const accepted = [];
  for (const key of selected) {
    const original = available.get(key);
    const manuallyReviewed = Boolean(original.verificationRequired || Object.hasOwn(overrides, key));
    if (manuallyReviewed && !confirmed.has(key)) {
      return { error: `Confirma ${original.label || key} tras cotejarlo con la papeleta.` };
    }
    const supplied = Object.hasOwn(overrides, key) ? overrides[key] : original.value;
    if (typeof supplied !== 'string' && typeof supplied !== 'number') return { error: `El valor de ${key} no es válido.` };
    let value = String(supplied).trim();
    if (!value || value.length > 240) return { error: `El valor de ${key} debe estar completo.` };
    if (key === 'infraccion') value = normalizeInfringementCode(value);
    if (key === 'fecha_infr') value = normalizeDateValue(value);
    if (key === 'placa') value = value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const valid = CRITICAL_OCR_FIELDS.includes(key) ? criticalValueIsValid(key, value) : isValidPaseField(key, value);
    if (!valid) return { error: `${original.label || key} tiene un formato incompleto o inválido.` };
    accepted.push({ ...original, value, confidence: manuallyReviewed ? null : original.confidence, manuallyReviewed });
  }
  return { fields: accepted, skippedFieldKeys: fields.filter((field) => !selected.includes(field.fieldKey)).map((field) => field.fieldKey) };
}
