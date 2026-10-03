import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const catalog = JSON.parse(fs.readFileSync(new URL('../public/data/peru-ubigeo.json', import.meta.url), 'utf8'));

test('incluye el catálogo nacional completo de UBIGEO', () => {
  assert.equal(catalog.length, 1892);
  assert.equal(new Set(catalog.map((row) => row.department)).size, 25);
  assert.equal(new Set(catalog.map((row) => `${row.department}|${row.province}`)).size, 196);
  assert.ok(catalog.every((row) => row.department && row.province && row.district && /^\d{6}$/.test(row.ubigeo)));
});

test('conserva la relación jerárquica para Chincheros', () => {
  const chincheros = catalog.find((row) => row.district === 'CHINCHEROS' && row.province === 'CHINCHEROS');
  assert.deepEqual(chincheros, {
    department: 'APURIMAC',
    province: 'CHINCHEROS',
    district: 'CHINCHEROS',
    ubigeo: '030601',
  });
});
