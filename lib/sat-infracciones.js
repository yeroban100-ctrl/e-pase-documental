import localInfractions from './infracciones.json' with { type: 'json' };
import { isValidInfringementCode, normalizeInfringementCode } from './pase.js';

export const SAT_INFRACTIONS_SOURCE = 'https://www.sat.gob.pe/websitev8/modulos/contenidos/mult_papeletas_ti_rntv2.aspx';

let catalogCache = { expiresAt: 0, data: null };

function decodeHtml(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => {
      const parsed = code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : ' ';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSatCode(value) {
  const compact = String(value || '').toUpperCase().replace(/[^LMG0-9]/g, '');
  if (!/^[LMG]\d{2}$/.test(compact)) return '';
  return `${compact[0]}-${compact.slice(1)}`;
}

export function extractSatCode(value) {
  const match = String(value || '').match(/\b([LMG])\s*-?\s*(\d{2})\b/i);
  return match ? normalizeSatCode(`${match[1]}${match[2]}`) : '';
}

export function parseSatInfractionHtml(html) {
  const entries = new Map();
  const rows = String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const rowMatch of rows) {
    const cells = [...rowMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => decodeHtml(match[1]));
    const code = normalizeSatCode(cells[0]);
    if (!code || cells.length < 8) continue;
    entries.set(code, {
      code,
      description: cells[1],
      classification: cells[2],
      fineAmount: cells[3],
      discountAmount: cells[4],
      sanction: cells[5],
      points: cells[6],
      preventiveMeasure: cells[7],
      jointLiability: cells[8] || '',
      source: SAT_INFRACTIONS_SOURCE,
    });
  }
  return entries;
}

function localCatalog() {
  return new Map(localInfractions.map((entry) => [normalizeInfringementCode(entry.code), {
    ...entry,
    code: normalizeInfringementCode(entry.code),
    discountAmount: '',
    source: SAT_INFRACTIONS_SOURCE,
    sourceType: 'local-fallback',
  }]));
}

async function loadSatCatalog() {
  const currentTime = Date.now();
  if (catalogCache.data && catalogCache.expiresAt > currentTime) return catalogCache.data;
  try {
    const response = await fetch(SAT_INFRACTIONS_SOURCE, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`SAT_HTTP_${response.status}`);
    const parsed = parseSatInfractionHtml(await response.text());
    if (!parsed.size) throw new Error('SAT_EMPTY_CATALOG');
    catalogCache = { data: parsed, expiresAt: currentTime + 6 * 60 * 60 * 1000 };
    return parsed;
  } catch (error) {
    console.warn('[sat-infracciones] official source unavailable, using local catalog', error.message);
    const fallback = localCatalog();
    catalogCache = { data: fallback, expiresAt: currentTime + 60 * 1000 };
    return fallback;
  }
}

export async function getSatInfraction(value) {
  const code = normalizeSatCode(value);
  if (!isValidInfringementCode(code)) return null;
  const catalog = await loadSatCatalog();
  const entry = catalog.get(code);
  return entry ? { ...entry, source: SAT_INFRACTIONS_SOURCE } : null;
}
