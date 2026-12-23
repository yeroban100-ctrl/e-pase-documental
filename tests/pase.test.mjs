import assert from 'node:assert/strict';
import test from 'node:test';

import { isValidInfringementCode, normalizeDateValue, normalizeExtractedPaseFields, normalizeInfringementCode } from '../lib/pase.js';
import { buildAutomaticCaseTitle, isAutomaticCaseTitle } from '../lib/case-title.js';
import { extractSatCode, parseSatInfractionHtml } from '../lib/sat-infracciones.js';
import { getOfficialDocumentFilenames } from '../lib/word-template.js';

const chincherosCatalog = [
  { department: 'APURIMAC', province: 'CHINCHEROS', district: 'ANCO-HUALLO', ubigeo: '030602' },
  { department: 'APURIMAC', province: 'CHINCHEROS', district: 'CHINCHEROS', ubigeo: '030601' },
];

test('normaliza fechas peruanas al formato ISO', () => {
  assert.equal(normalizeDateValue('15/09/2026'), '2026-09-15');
  assert.equal(normalizeDateValue('2026-09-15'), '2026-09-15');
});

test('normaliza códigos de infracción', () => {
  assert.equal(normalizeInfringementCode('m27'), 'M-27');
  assert.equal(normalizeInfringementCode('G 4'), 'G-04');
  assert.equal(isValidInfringementCode('L-09'), true);
  assert.equal(isValidInfringementCode('M-01'), true);
  assert.equal(isValidInfringementCode('G-12'), true);
  assert.equal(isValidInfringementCode('M-123'), false);
  assert.equal(isValidInfringementCode('X-12'), false);
  assert.equal(isValidInfringementCode('G-18A'), false);
});

test('normaliza placas transcritas con espacios', () => {
  const fields = normalizeExtractedPaseFields([
    { fieldKey: 'placa', value: 'A U M 7 2 8', confidence: .9, sources: [{ documentId: 'doc-1', page: 1 }] },
  ]);
  assert.equal(fields.find((field) => field.fieldKey === 'placa').value, 'AUM728');
});

test('corrige variantes OCR de distrito contra UBIGEO y conserva la evidencia', () => {
  const [field] = normalizeExtractedPaseFields([
    { fieldKey: 'distrito', value: 'ANCO - HULLO', confidence: .9 },
    { fieldKey: 'provincia', value: 'CHINCHEROS', confidence: .95 },
    { fieldKey: 'departamento', value: 'APURIMAC', confidence: .95 },
  ], chincherosCatalog);
  assert.equal(field.value, 'ANCO-HUALLO');
  assert.equal(field.sourceType, 'catalog_normalized');
  assert.equal(field.verificationRequired, false);
});

test('no confirma una ubicación que no existe en el catálogo', () => {
  const [field] = normalizeExtractedPaseFields([
    { fieldKey: 'distrito', value: 'ANCO - HULLOX', confidence: .95 },
    { fieldKey: 'provincia', value: 'CHINCHEROS', confidence: .95 },
    { fieldKey: 'departamento', value: 'APURIMAC', confidence: .95 },
  ], chincherosCatalog);
  assert.equal(field.value, 'ANCO - HULLOX');
  assert.equal(field.verificationRequired, true);
  assert.equal(field.verificationReason, 'ubicacion_no_en_catalogo');
});

test('combina nombre e infracción separados y conserva fuentes', () => {
  const fields = normalizeExtractedPaseFields([
    { fieldKey: 'conductor_apellidos', value: 'Pérez Soto', confidence: .94, sources: [{ documentId: 'doc-1', page: 1 }] },
    { fieldKey: 'conductor_nombres', value: 'Ana', confidence: .91, sources: [{ documentId: 'doc-1', page: 1 }] },
    { fieldKey: 'infraccion_tipo', value: 'M', confidence: .9, sources: [{ documentId: 'doc-1', page: 1 }] },
    { fieldKey: 'infraccion_codigo', value: '2', confidence: .89, sources: [{ documentId: 'doc-1', page: 1 }] },
  ]);
  assert.equal(fields.find((field) => field.fieldKey === 'nombre').value, 'Pérez Soto Ana');
  assert.equal(fields.find((field) => field.fieldKey === 'infraccion').value, 'M-02');
  assert.deepEqual(fields.find((field) => field.fieldKey === 'nombre').sources, [{ documentId: 'doc-1', page: 1 }]);
});

test('deriva provincia y departamento al reconocer un distrito', () => {
  const fields = normalizeExtractedPaseFields([
    { fieldKey: 'distrito', value: 'Chincheros', confidence: .88, sources: [{ documentId: 'doc-2', page: 1 }] },
  ], [{ department: 'APURIMAC', province: 'CHINCHEROS', district: 'CHINCHEROS', ubigeo: '030601' }]);
  assert.equal(fields.find((field) => field.fieldKey === 'provincia').value, 'CHINCHEROS');
  assert.equal(fields.find((field) => field.fieldKey === 'departamento').value, 'APURIMAC');
  assert.equal(fields.find((field) => field.fieldKey === 'departamento').derivedFrom, 'distrito');
});

test('deriva departamento al reconocer una provincia', () => {
  const fields = normalizeExtractedPaseFields([
    { fieldKey: 'provincia', value: 'CHINCHEROS', confidence: .91, sources: [{ documentId: 'doc-3', page: 2 }] },
  ], [{ department: 'APURIMAC', province: 'CHINCHEROS', district: 'CHINCHEROS', ubigeo: '030601' }]);
  assert.equal(fields.find((field) => field.fieldKey === 'departamento').value, 'APURIMAC');
  assert.equal(fields.find((field) => field.fieldKey === 'departamento').derivedFrom, 'provincia');
});

test('genera el nombre administrativo desde papeleta y nombre', () => {
  assert.equal(
    buildAutomaticCaseTitle({ papeleta: 'PIT 87', nombre: 'Ana Pérez Soto' }, 2026),
    'Exp. N.º 00087-2026-MPCH-SGTSV-PIT-ANA PÉREZ SOTO',
  );
  assert.equal(
    buildAutomaticCaseTitle({ papeleta: '', nombre: '' }, 2026),
    'Exp. N.º 00000-2026-MPCH-SGTSV-PIT-NOMBRE',
  );
  assert.equal(isAutomaticCaseTitle('Nuevo expediente'), true);
  assert.equal(isAutomaticCaseTitle('Exp. N.º 00087-2026-MPCH-SGTSV-PIT-ANA'), true);
  assert.equal(isAutomaticCaseTitle('Expediente priorizado por mesa de partes'), false);
});

test('extrae el código SAT y sus datos oficiales de una fila HTML', () => {
  assert.equal(extractSatCode('¿Qué significa la infracción M03?'), 'M-03');
  const catalog = parseSatInfractionHtml('<table><tr><td>M03</td><td>Conducir sin licencia</td><td>Muy Grave</td><td>2750.00</td><td>2750.00</td><td>Inhabilitación</td><td>0</td><td>Internamiento</td><td>Propietario</td></tr></table>');
  assert.deepEqual(catalog.get('M-03'), {
    code: 'M-03',
    description: 'Conducir sin licencia',
    classification: 'Muy Grave',
    fineAmount: '2750.00',
    discountAmount: '2750.00',
    sanction: 'Inhabilitación',
    points: '0',
    preventiveMeasure: 'Internamiento',
    jointLiability: 'Propietario',
    source: 'https://www.sat.gob.pe/websitev8/modulos/contenidos/mult_papeletas_ti_rntv2.aspx',
  });
});

test('DOCX y PDF oficiales comparten exactamente el mismo nombre base', () => {
  const values = {
    IFI: '001',
    RESOL: '400',
    YEAR: '2022',
    NOMBRE: 'Paz Chipano Claudio',
  };
  for (const type of ['ifi', 'resolucion', 'cedula']) {
    const names = getOfficialDocumentFilenames(type, values);
    assert.equal(names.docx.replace(/\.docx$/i, ''), names.pdf.replace(/\.pdf$/i, ''));
    assert.match(names.docx, /-2026-/);
    assert.match(names.docx, /\.docx$/i);
    assert.match(names.pdf, /\.pdf$/i);
  }
});
