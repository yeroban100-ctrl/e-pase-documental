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

export function isValidPaseField(fieldKey, value) {
  const normalized = value === null || value === undefined
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const text = normalized.trim();
  if (!text) return false;
  if (fieldKey === 'dni') return /^\d{8}$/.test(text.replace(/\s/g, ''));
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
    .trim();
}

function withLocationHierarchy(normalized, catalog = []) {
  if (!Array.isArray(catalog) || !catalog.length) return normalized;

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
      confidence: Math.min(0.99, Number(source?.confidence) || 0.9),
      sources: source?.sources || [],
      derivedFrom,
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

    return [{
      ...definition,
      value,
      confidence: matches.length
        ? Math.min(...matches.map((field) => Number(field.confidence) || 0))
        : 0,
      sources: uniqueSources(matches),
    }];
  });

  return withLocationHierarchy(normalized, catalog);
}
