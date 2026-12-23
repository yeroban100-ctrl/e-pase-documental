import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'assets', 'geography');
const departments = JSON.parse(await readFile(path.join(sourceDir, 'departamento_simplificado.geojson'), 'utf8'));
const provinces = JSON.parse(await readFile(path.join(sourceDir, 'provincia_simplificado.geojson'), 'utf8'));
const width = 542.76703;
const height = 792;
const padding = 18;
const rad = Math.PI / 180;
const mercatorY = (latitude) => Math.log(Math.tan(Math.PI / 4 + latitude * rad / 2));

function ringsOf(geometry) {
  if (geometry.type === 'Polygon') return geometry.coordinates;
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.flat();
  throw new Error('Geometría no compatible: ' + geometry.type);
}

const extent = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
for (const feature of departments.features) {
  for (const ring of ringsOf(feature.geometry)) {
    for (const [longitude, latitude] of ring) {
      const x = longitude * rad;
      const y = -mercatorY(latitude);
      extent.minX = Math.min(extent.minX, x);
      extent.maxX = Math.max(extent.maxX, x);
      extent.minY = Math.min(extent.minY, y);
      extent.maxY = Math.max(extent.maxY, y);
    }
  }
}
const scale = Math.min(
  (width - 2 * padding) / (extent.maxX - extent.minX),
  (height - 2 * padding) / (extent.maxY - extent.minY),
);
const offsetX = (width - (extent.maxX - extent.minX) * scale) / 2;
const offsetY = (height - (extent.maxY - extent.minY) * scale) / 2;
const round = (value) => Number(value.toFixed(3));
const project = ([longitude, latitude]) => [
  offsetX + (longitude * rad - extent.minX) * scale,
  offsetY + (-mercatorY(latitude) - extent.minY) * scale,
];

function toSvgFeature(feature) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const d = ringsOf(feature.geometry).map((ring) => {
    const points = ring.map((point) => {
      const [x, y] = project(point);
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
      return round(x) + ' ' + round(y);
    });
    return 'M' + points.join('L') + 'Z';
  }).join('');
  return { d, bounds: bounds.map(round) };
}

if (departments.features.length !== 25 || provinces.features.length !== 196) {
  throw new Error('Se esperaban 25 departamentos y 196 provincias.');
}

const provincesByDepartment = new Map();
for (const feature of provinces.features) {
  const departmentId = feature.properties.ubigeo_departamento;
  if (!provincesByDepartment.has(departmentId)) provincesByDepartment.set(departmentId, []);
  provincesByDepartment.get(departmentId).push({
    id: feature.properties.ubigeo,
    name: feature.properties.nombre,
    ...toSvgFeature(feature),
  });
}

const regions = departments.features.map((feature) => {
  const id = feature.properties.ubigeo;
  const childProvinces = provincesByDepartment.get(id) || [];
  if (!childProvinces.length || childProvinces.some((province) => !province.id.startsWith(id))) {
    throw new Error('Provincias incompatibles con el departamento ' + id);
  }
  return { id, name: feature.properties.nombre, ...toSvgFeature(feature), provinces: childProvinces };
});

const mapSvg = JSON.parse(await readFile(path.join(root, 'lib', 'peru-departments.json'), 'utf8'));
const normalize = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const departmentIdsByName = new Map(regions.map((region) => [normalize(region.name), region.id]));
const nameAliases = { 'EL CALLAO': 'CALLAO', 'MUNICIPALIDAD METROPOLITANA DE LIMA': 'LIMA' };
const index = {};
for (const region of mapSvg.regions) {
  const name = normalize(region.name);
  const id = departmentIdsByName.get(nameAliases[name] || name);
  if (!id) throw new Error('No se identificó el departamento de ' + region.name);
  index[region.id] = id;
}

const outputDir = path.join(root, 'public', 'geography', 'provinces');
await mkdir(outputDir, { recursive: true });
for (const region of regions) {
  await writeFile(path.join(outputDir, region.id + '.json'), JSON.stringify({
    source: 'INEI, WFS Interoperabilidad; https://github.com/Rodasluis/Peru-maps',
    precision: 'Límites cartográficos referenciales simplificados topológicamente a 100 m.',
    region,
  }));
}
await writeFile(path.join(root, 'lib', 'peru-province-index.json'), JSON.stringify(index));
console.log('Mapa SVG: ' + regions.length + ' departamentos y ' + provinces.features.length + ' provincias.');
