export const PASE_FIELDS = [
  { fieldKey: 'resol', label: 'RESOL', fieldType: 'text' },
  { fieldKey: 'ifi', label: 'IFI', fieldType: 'text' },
  { fieldKey: 'nombre', label: 'NOMBRE', fieldType: 'text' },
  { fieldKey: 'dni', label: 'DNI', fieldType: 'text' },
  { fieldKey: 'fecha_infr', label: 'FECHA.INFR', fieldType: 'date' },
  { fieldKey: 'papeleta', label: 'PAPELETA', fieldType: 'text' },
  { fieldKey: 'placa', label: 'PLACA', fieldType: 'text' },
  { fieldKey: 'distrito', label: 'DISTRITO', fieldType: 'text' },
  { fieldKey: 'provincia', label: 'PROVINCIA', fieldType: 'text' },
  { fieldKey: 'departamento', label: 'DEPARTAMENTO', fieldType: 'text' },
  { fieldKey: 'domicilio', label: 'DOMICILIO', fieldType: 'text' },
  { fieldKey: 'infraccion', label: 'INFRACCIÓN', fieldType: 'text' },
];

const FIELD_ALIASES = {
  resol: ['resol', 'resolucion', 'numero_resolucion', 'resolucion_numero'],
  ifi: ['ifi', 'informe_final_instruccion', 'numero_ifi'],
  nombre: ['nombre', 'administrado', 'nombre_completo', 'conductor_nombre_completo', 'apellidos_nombres'],
  dni: ['dni', 'numero_dni', 'conductor_num_documento', 'documento_identidad'],
  fecha_infr: ['fecha_infr', 'fecha_infraccion', 'fecha_de_infraccion'],
  papeleta: ['papeleta', 'pit', 'numero_papeleta', 'papeleta_numero'],
  placa: ['placa', 'vehiculo_placa', 'placa_rodaje'],
  distrito: ['distrito', 'conductor_distrito'],
  provincia: ['provincia', 'conductor_provincia'],
  departamento: ['departamento', 'region', 'conductor_departamento', 'conductor_region'],
  domicilio: ['domicilio', 'direccion', 'conductor_domicilio'],
  infraccion: ['infraccion', 'codigo_infraccion', 'falta', 'infraccion_codigo_completo'],
};

export function normalizeKey(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function normalizeDateValue(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const local = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})$/);
  if (!local) return raw;
  const year = local[3].length === 2 ? `20${local[3]}` : local[3];
  return `${year}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}`;
}

export const INFRINGEMENT_CODE_PATTERN = /^[LMG]-\d{2}$/;

export function normalizeInfringementCode(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[–—−]/g, '-');
  // Las papeletas PASE usan únicamente códigos L, M o G y dos dígitos.
  // Aceptamos separadores/ceros omitidos durante la transcripción para
  // devolver siempre el formato canónico (por ejemplo, `g 4` → `G-04`).
  const match = normalized.match(/^([LMG])\s*[- ]?\s*(\d{1,2})$/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}` : normalized;
}

export function isValidInfringementCode(value) {
  return INFRINGEMENT_CODE_PATTERN.test(normalizeInfringementCode(value));
}

export function isPlausiblePlate(value) {
  const plate = String(value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  // Los formatos pueden variar por categoría y antigüedad; esta comprobación
  // solo descarta lecturas manifiestamente incompletas, no identifica la clase.
  return /^[A-Z0-9]{6,8}$/.test(plate) && /[A-Z]/.test(plate) && /\d/.test(plate);
}

export function isValidPaseField(fieldKey, value) {
  const normalized = value === null || value === undefined
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const text = normalized.trim();
  if (!text) return false;
  if (fieldKey === 'dni') return /^\d{8}$/.test(text.replace(/\s/g, ''));
  if (fieldKey === 'placa') return isPlausiblePlate(text);
  if (fieldKey === 'infraccion') return isValidInfringementCode(text);
  if (fieldKey === 'fecha_infr') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const date = new Date(`${text}T00:00:00`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
  }
  return true;
}

function valueOf(field) {
  if (field?.value === null || field?.value === undefined) return '';
  return typeof field.value === 'string' ? field.value.trim() : String(field.value);
}

function uniqueSources(fields) {
  const seen = new Set();
  return fields.flatMap((field) => field?.sources || []).filter((source) => {
    const key = `${source.documentId}:${source.page}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeLocation(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-PE')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function locationDistance(left, right) {
  const a = normalizeLocation(left).replace(/\s/g, '');
  const b = normalizeLocation(right).replace(/\s/g, '');
  if (a === b) return 0;
  if (!a || !b) return Math.max(a.length, b.length);
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= b.length; column += 1) {
      const above = previous[column];
      const cost = a[row - 1] === b[column - 1] ? 0 : 1;
      previous[column] = Math.min(previous[column] + 1, previous[column - 1] + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return previous[b.length];
}

function locationSimilarity(left, right) {
  const source = normalizeLocation(left).replace(/\s/g, '');
  const target = normalizeLocation(right).replace(/\s/g, '');
  return source && target ? 1 - (locationDistance(source, target) / Math.max(source.length, target.length)) : 0;
}

function resolveCatalogLocation(value, fieldKey, catalog, context = {}) {
  const normalizedValue = normalizeLocation(value);
  if (!normalizedValue) return { value, matched: false, reason: 'ubicacion_vacia' };
  const fieldName = fieldKey === 'distrito' ? 'district' : fieldKey === 'provincia' ? 'province' : 'department';
  const contextProvince = normalizeLocation(context.province);
  const contextDepartment = normalizeLocation(context.department);
  const scoped = catalog.filter((row) => {
    if (fieldKey === 'distrito' && contextProvince && normalizeLocation(row.province) !== contextProvince) return false;
    if (fieldKey !== 'departamento' && contextDepartment && normalizeLocation(row.department) !== contextDepartment) return false;
    return true;
  });
  const exact = scoped.filter((row) => normalizeLocation(row[fieldName]) === normalizedValue);
  const exactValues = [...new Map(exact.map((row) => [normalizeLocation(row[fieldName]), row[fieldName]])).values()];
  if (exactValues.length === 1) return { value: exactValues[0], matched: true, exact: true };

  const candidates = [...new Map(scoped.map((row) => [normalizeLocation(row[fieldName]), row[fieldName]])).entries()]
    .map(([normalized, label]) => ({ normalized, label, similarity: locationSimilarity(normalizedValue, normalized) }))
    .filter((candidate) => candidate.similarity >= (normalizedValue.replace(/\s/g, '').length >= 8 ? .88 : .92))
    .sort((left, right) => right.similarity - left.similarity);
  const best = candidates[0];
  const second = candidates[1];
  if (best && (!second || best.similarity - second.similarity >= .04)) {
    return { value: best.label, matched: true, exact: false, similarity: best.similarity };
  }
  return { value, matched: false, reason: 'ubicacion_no_en_catalogo' };
}

function validateCatalogLocations(normalized, catalog) {
  if (!Array.isArray(catalog) || !catalog.length) return normalized;
  const byKey = new Map(normalized.map((field) => [field.fieldKey, field]));
  const context = {
    province: byKey.get('provincia')?.value,
    department: byKey.get('departamento')?.value,
  };
  for (const fieldKey of ['distrito', 'provincia', 'departamento']) {
    const field = byKey.get(fieldKey);
    if (!field?.value) continue;
    const result = resolveCatalogLocation(field.value, fieldKey, catalog, context);
    if (result.matched) {
      if (normalizeLocation(result.value) !== normalizeLocation(field.value)) {
        field.value = result.value;
        field.sourceType = 'catalog_normalized';
        field.normalizationReason = 'correccion_ortografica_ubigeo';
        field.confidence = Math.min(Number(field.confidence || 0), result.similarity || .96);
      }
    } else {
      field.verificationRequired = true;
      field.verificationReason = result.reason;
      field.confidence = Math.min(Number(field.confidence || 0), .55);
    }
  }
  return normalized;
}

function withLocationHierarchy(normalized, catalog = []) {
  if (!Array.isArray(catalog) || !catalog.length) return normalized;

  validateCatalogLocations(normalized, catalog);

  const byKey = new Map(normalized.map((field) => [field.fieldKey, field]));
  const district = byKey.get('distrito');
  const province = byKey.get('provincia');
  const department = byKey.get('departamento');
  const districtName = normalizeLocation(district?.value);
  const provinceName = normalizeLocation(province?.value);
  const departmentName = normalizeLocation(department?.value);
  const addDerived = (definition, value, source, derivedFrom) => {
    if (!value || byKey.has(definition.fieldKey)) return;
    const field = {
      ...definition,
      value,
      confidence: Number.isFinite(Number(source?.confidence)) ? Math.min(0.99, Number(source.confidence)) : 0,
      sources: source?.sources || [],
      derivedFrom,
      verificationRequired: Boolean(source?.verificationRequired),
      verificationReason: source?.verificationRequired ? 'derivado_de_lectura_no_confirmada' : null,
    };
    normalized.push(field);
    byKey.set(definition.fieldKey, field);
  };

  if (districtName) {
    let candidates = catalog.filter((row) => normalizeLocation(row.district) === districtName);
    if (provinceName) candidates = candidates.filter((row) => normalizeLocation(row.province) === provinceName);
    if (departmentName) candidates = candidates.filter((row) => normalizeLocation(row.department) === departmentName);

    // A district name can repeat in different provinces. Only infer when the
    // remaining hierarchy identifies one unambiguous geographic record.
    const uniqueCandidates = [...new Map(candidates.map((row) => [row.ubigeo, row])).values()];
    if (uniqueCandidates.length === 1) {
      const row = uniqueCandidates[0];
      addDerived(PASE_FIELDS.find((field) => field.fieldKey === 'provincia'), row.province, district, 'distrito');
      addDerived(PASE_FIELDS.find((field) => field.fieldKey === 'departamento'), row.department, district, 'distrito');
    }
  }

  // Re-read the province after district enrichment so a recognized district
  // can also supply the department in the same proposal.
  const resolvedProvince = byKey.get('provincia');
  if (resolvedProvince && !byKey.has('departamento')) {
    const provinceRows = catalog.filter((row) => normalizeLocation(row.province) === normalizeLocation(resolvedProvince.value));
    const departments = [...new Set(provinceRows.map((row) => row.department).filter(Boolean))];
    if (departments.length === 1) {
      addDerived(PASE_FIELDS.find((field) => field.fieldKey === 'departamento'), departments[0], resolvedProvince, 'provincia');
    }
  }

  return normalized;
}

export function normalizeExtractedPaseFields(fields = [], catalog = []) {
  const byKey = new Map();
  for (const field of fields) {
    byKey.set(normalizeKey(field.fieldKey || field.label), field);
  }

  const normalized = PASE_FIELDS.flatMap((definition) => {
    const aliases = FIELD_ALIASES[definition.fieldKey] || [definition.fieldKey];
    let matches = aliases.map((alias) => byKey.get(alias)).filter(Boolean);
    let value = valueOf(matches[0]);

    if (definition.fieldKey === 'nombre' && !value) {
      matches = ['conductor_apellidos', 'apellidos', 'conductor_nombres', 'nombres']
        .map((alias) => byKey.get(alias))
        .filter(Boolean);
      value = matches.map(valueOf).filter(Boolean).join(' ');
    }

    if (definition.fieldKey === 'infraccion' && !value) {
      matches = ['infraccion_tipo', 'infraccion_codigo']
        .map((alias) => byKey.get(alias))
        .filter(Boolean);
      value = matches.map(valueOf).filter(Boolean).join('-');
    }

    if (!value) return [];
    if (definition.fieldKey === 'fecha_infr') value = normalizeDateValue(value);
    if (definition.fieldKey === 'infraccion') value = normalizeInfringementCode(value);
    if (definition.fieldKey === 'placa') value = value.replace(/\s+/g, '').toUpperCase();

    const preferred = matches[0] || {};
    return [{
      ...definition,
      value,
      confidence: matches.length
        ? Math.min(...matches.map((field) => Number(field.confidence) || 0))
        : 0,
      sources: uniqueSources(matches),
      sourceType: preferred.sourceType || null,
      verificationRequired: Boolean(preferred.verificationRequired),
      verificationReason: preferred.verificationReason || null,
    }];
  });

  return withLocationHierarchy(normalized, catalog);
}
