import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const routePath = 'app/api/cases/[id]/legal-documents/route.js';

test('la vista previa exige conversión real del DOCX oficial', () => {
  const route = fs.readFileSync(routePath, 'utf8');
  assert.match(route, /convertDocxToPdf\(document\)/);
  assert.match(route, /pdf_converter_unavailable/);
  assert.match(route, /X-PASE-Artifact-ID/);
  assert.match(route, /findGeneratedArtifact\(caseId, documentType, 'pdf', sourceSha256\)/);
  assert.match(route, /persistGeneratedArtifact\(/);
  assert.doesNotMatch(route, /buildPdfPreview/);
});
