import assert from 'node:assert/strict';
import test from 'node:test';

import { assessCriticalOcrField, classifyOcrPage, criticalValueIsValid, focusedVisionNeeds, normalizeVisionPaseData, parsePaseVisionResponse, shouldRunReasoningExtraction } from '../lib/ocr-adaptive.js';
import { prepareOcrProposalAcceptance } from '../lib/ocr-proposal.js';

test('clasifica una papeleta escaneada como lectura visual primaria', () => {
  const result = classifyOcrPage({ textContent: '', quality: { score: .82 }, pageNumber: 1 });
  assert.equal(result.strategy, 'visual_primary');
  assert.equal(result.needsVisual, true);
});

test('evita visión cuando el texto nativo y los críticos son confiables', () => {
  const result = classifyOcrPage({ textContent: 'Papeleta DNI placa fecha de la infracción '.repeat(8), quality: { score: .9 }, pageNumber: 1, hasReliableNativeCriticalFields: true });
  assert.equal(result.strategy, 'native_text');
  assert.equal(result.needsVisual, false);
});

test('valida y normaliza la respuesta estructurada de visión', () => {
  const parsed = parsePaseVisionResponse('{"dni":"75180408","papeleta":"915700","placa":"A U M 728","fecha_infr":"08/04/2023","infraccion":"g 4","confidence":{"dni":0.97}}');
  assert.equal(parsed.error, null);
  const normalized = normalizeVisionPaseData(parsed.data);
  assert.equal(normalized.placa, 'AUM728');
  assert.equal(normalized.fecha_infr, '2023-04-08');
  assert.equal(normalized.infraccion, 'G-04');
});

test('recupera números y confianza numérica expresada como texto por el modelo', () => {
  const parsed = parsePaseVisionResponse('{"dni":75180408,"placa":"AUM728","confidence":{"placa":"0.93"}}');
  assert.equal(parsed.error, null);
  assert.equal(normalizeVisionPaseData(parsed.data).dni, '75180408');
  assert.equal(parsed.data.confidence.placa, .93);
});

test('solicita recortes cuando nombre o fecha son dudosos', () => {
  const needs = focusedVisionNeeds({ nombre: '', dni: '75180408', papeleta: '915700', placa: 'AUM728', fecha_infr: '', infraccion: 'G-04', confidence: { dni: .98, papeleta: .98, placa: .98, fecha_infr: 0, infraccion: .98 } });
  assert.equal(needs.date, true);
  assert.equal(needs.identity, true);
});

test('una placa que perdió el primer carácter no es estructuralmente válida', () => {
  assert.equal(criticalValueIsValid('placa', 'AUM 728'), true);
  assert.equal(criticalValueIsValid('placa', 'UM 728'), false);
});

test('la relectura recupera AUM728, pero conserva el conflicto para revisión', () => {
  const result = assessCriticalOcrField('placa', [
    { value: 'UM728', confidence: .98, sourceType: 'vision_general' },
    { value: 'AUM728', confidence: .96, sourceType: 'vision_focalizada' },
  ]);
  assert.equal(result.chosen.value, 'AUM728');
  assert.equal(result.verificationRequired, true);
  assert.deepEqual(result.alternatives.map((item) => item.value), ['UM728']);
});

test('G28 y M29 se consideran contradictorios aunque ambos códigos sean válidos', () => {
  const result = assessCriticalOcrField('infraccion', [
    { value: 'M-29', confidence: .99, sourceType: 'vision_general' },
    { value: 'G-28', confidence: .92, sourceType: 'vision_focalizada' },
  ]);
  assert.equal(result.chosen.value, 'G-28');
  assert.equal(result.verificationReason, 'lecturas_ocr_contradictorias');
  assert.ok(result.confidence <= .68);
});

test('la segunda lectura de Yerobán no confirma por sí sola una identidad', () => {
  const result = assessCriticalOcrField('nombre', [
    { value: 'Yo Rban', confidence: .98, sourceType: 'vision_general' },
    { value: 'Yerobán', confidence: .98, sourceType: 'vision_focalizada' },
  ]);
  assert.equal(result.chosen.value, 'Yerobán');
  assert.equal(result.verificationRequired, true);
});

test('una tilde distinta en el nombre conserva el conflicto para cotejo', () => {
  const result = assessCriticalOcrField('nombre', [
    { value: 'Yeroban', confidence: .96, sourceType: 'vision_general' },
    { value: 'Yerobán', confidence: .92, sourceType: 'vision_focalizada' },
  ]);
  assert.equal(result.verificationReason, 'lecturas_ocr_contradictorias');
});

test('dos lecturas del mismo modelo no cuentan como confirmación independiente', () => {
  const result = assessCriticalOcrField('placa', [
    { value: 'AUM728', confidence: .99, sourceType: 'vision_general' },
    { value: 'AUM728', confidence: .99, sourceType: 'vision_focalizada' },
  ]);
  assert.equal(result.verificationRequired, true);
  assert.equal(result.verificationReason, 'lectura_visual_sin_confirmacion_independiente');
});

test('una propuesta con campos dudosos exige selección y cotejo explícitos', () => {
  const fields = [
    { fieldKey: 'nombre', label: 'NOMBRE', value: 'Yo Rban', verificationRequired: true },
    { fieldKey: 'dni', label: 'DNI', value: '75180408', verificationRequired: false },
  ];
  assert.ok(prepareOcrProposalAcceptance(fields, {}).error);
  assert.deepEqual(prepareOcrProposalAcceptance(fields, { selectedFieldKeys: ['dni'] }).fields.map((field) => field.fieldKey), ['dni']);
  assert.ok(prepareOcrProposalAcceptance(fields, { selectedFieldKeys: ['nombre'] }).error);
  const accepted = prepareOcrProposalAcceptance(fields, {
    selectedFieldKeys: ['nombre'], confirmedFieldKeys: ['nombre'], fieldOverrides: { nombre: 'Yerobán' },
  });
  assert.equal(accepted.fields[0].value, 'Yerobán');
  assert.equal(accepted.fields[0].confidence, null);
});

test('solo llama al razonamiento si faltan campos no críticos', () => {
  assert.equal(shouldRunReasoningExtraction([{ fieldKey: 'nombre', value: 'Ana Pérez' }]), true);
  assert.equal(shouldRunReasoningExtraction([{ fieldKey: 'nombre', value: 'Ana Pérez' }, { fieldKey: 'distrito', value: 'Chincheros' }, { fieldKey: 'provincia', value: 'Chincheros' }, { fieldKey: 'departamento', value: 'Apurímac' }, { fieldKey: 'domicilio', value: 'Av. Principal 123' }]), false);
});
