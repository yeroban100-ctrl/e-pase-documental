const DEFAULT_CASE_TITLE = 'Nuevo expediente';
const AUTOMATIC_TITLE_PREFIX = 'Exp. N.º ';

function valueOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return String(value.value ?? '').trim();
  return String(value).trim();
}

function normalizeName(value) {
  return valueOf(value)
    .replace(/\s+/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .toLocaleUpperCase('es-PE')
    .slice(0, 120);
}

function normalizePapeleta(value) {
  const raw = valueOf(value).replace(/\s+/g, ' ');
  if (!raw) return '00000';
  // Conserva el número de la papeleta incluso si el OCR devolvió el prefijo
  // PIT/N.º junto con el valor. Las papeletas estándar se muestran con cinco
  // posiciones, sin truncar valores que ya tengan más dígitos.
  const numeric = raw.match(/\d{4,}/)?.[0] || raw.replace(/[^0-9]/g, '');
  if (!numeric) return '00000';
  return numeric.padStart(5, '0').slice(0, 24);
}

export function buildAutomaticCaseTitle(fields = {}, year = new Date().getFullYear()) {
  const byKey = Array.isArray(fields)
    ? Object.fromEntries(fields.map((field) => [field.fieldKey, field.value]))
    : fields;
  const papeleta = normalizePapeleta(byKey.papeleta);
  const nombre = normalizeName(byKey.nombre) || 'NOMBRE';
  const titleYear = String(year || new Date().getFullYear()).replace(/[^0-9]/g, '').slice(-4) || String(new Date().getFullYear());
  return `${AUTOMATIC_TITLE_PREFIX}${papeleta}-${titleYear}-MPCH-SGTSV-PIT-${nombre}`;
}

export function isAutomaticCaseTitle(title) {
  const normalized = valueOf(title);
  return !normalized
    || normalized === DEFAULT_CASE_TITLE
    || normalized.startsWith(AUTOMATIC_TITLE_PREFIX);
}
