import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'test-session-secret';

const session = await import('../lib/session.js');

test('las sesiones firmadas rechazan manipulación y aceptan un valor válido', () => {
  const value = session.createSessionValue();
  const parsed = session.parseSessionValue(value);
  assert.ok(parsed);
  assert.equal(session.verifySessionValue(value), true);
  assert.equal(session.verifySessionValue(`${value}x`), false);
  assert.equal(session.verifySessionValue(value.replace(/\d+\./, '1.')), false);
});

test('el token persistido se representa por un hash no reversible', () => {
  const value = session.createSessionValue();
  const digest = session.hashSessionToken(value);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, value);
});

test('las APIs de escritura exigen permisos explícitos', () => {
  const routes = [
    ['app/api/cases/route.js', 'PERMISSIONS.CASES_WRITE'],
    ['app/api/cases/bulk/route.js', 'PERMISSIONS.CASES_WRITE'],
    ['app/api/documents/route.js', 'PERMISSIONS.DOCUMENTS_WRITE'],
    ['app/api/documents/[id]/analyze/route.js', 'PERMISSIONS.DOCUMENTS_ANALYZE'],
    ['app/api/cases/[id]/proposals/route.js', 'PERMISSIONS.PROPOSALS_RESOLVE'],
    ['app/api/cases/[id]/legal-documents/route.js', 'PERMISSIONS.DOCUMENTS_GENERATE'],
  ];
  for (const [file, permission] of routes) assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`requireAuth\\(${permission.replace('.', '\\.')}`));
});
