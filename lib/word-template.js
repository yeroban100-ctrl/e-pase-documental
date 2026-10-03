import fs from 'node:fs/promises';
import path from 'node:path';
import PizZip from 'pizzip';

import infractions from './infracciones.json' with { type: 'json' };
import { isValidInfringementCode, normalizeInfringementCode } from './pase.js';

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const TEMPLATE_DIRECTORY = path.join(process.cwd(), 'assets', 'templates');
// El año institucional forma parte del nombre oficial del archivo. No debe
// depender del año de la fecha de infracción que aparece dentro del documento.
const DOCUMENT_FILENAME_YEAR = '2026';

export const LEGAL_DOCUMENTS = {
  resolucion: {
    template: 'PLANTILLA RESOLUCIÓN DE PRESCRIPCIÓN.docx',
    required: ['resol', 'ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
    filename(values) {
      return `RESOLUCIÓN GERENCIAL Nº ${values.RESOL}-${DOCUMENT_FILENAME_YEAR}-GSPGA.MPCH_${values.NOMBRE}.docx`;
    },
  },
  ifi: {
    template: 'PLANTILLA INFORME FINAL DE INSTRUCCIÓN.docx',
    required: ['ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
    filename(values) {
      return `INFORME FINAL DE INSTRUCCIÓN Nº ${values.IFI}-${DOCUMENT_FILENAME_YEAR}-MPCH-SGTSV_${values.NOMBRE}.docx`;
    },
  },
  cedula: {
    template: 'PLANTILLA CÉDULA DE NOTIFICACIÓN.docx',
    required: ['resol', 'ifi', 'nombre', 'dni', 'distrito', 'provincia', 'departamento', 'domicilio'],
    filename(values) {
      return `CÉDULA DE NOTIF RESOL GERENCIAL Nº ${values.RESOL}-${DOCUMENT_FILENAME_YEAR}-GSPGA.MPCH_${values.NOMBRE}.docx`;
    },
  },
};

function clean(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value.trim() : String(value);
}

function safeFilename(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
}

/**
 * Returns the official filenames from one canonical base name. The PDF is
 * always the same generated document name with only its extension changed.
 */
export function getOfficialDocumentFilenames(type, values) {
  const definition = LEGAL_DOCUMENTS[type];
  if (!definition) throw new Error('document_type_invalid');
  const docx = safeFilename(definition.filename(values));
  const base = docx.replace(/\.docx$/i, '');
  return { docx, pdf: `${base}.pdf` };
}

function parseDate(value) {
  const raw = clean(value);
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const local = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})$/);
  if (!local) return null;
  return {
    year: Number(local[3].length === 2 ? `20${local[3]}` : local[3]),
    month: Number(local[2]),
    day: Number(local[1]),
  };
}

export function longSpanishDate(value) {
  const parsed = parseDate(value);
  if (!parsed || !MONTHS[parsed.month - 1]) return clean(value);
  return `${parsed.day} de ${MONTHS[parsed.month - 1]} del ${parsed.year}`;
}

function todayInLima() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function findInfraction(code) {
  const wanted = normalizeInfringementCode(code);
  if (!isValidInfringementCode(wanted)) return null;
  return infractions.find((item) => normalizeInfringementCode(item.code) === wanted) || null;
}

export function buildBookmarkValues(fields) {
  const infraction = findInfraction(fields.infraccion);
  const details = infraction || {
    code: normalizeInfringementCode(fields.infraccion),
    description: '', sanction: '', fineText: '', pointsClause: '', points: '',
    classification: '', preventiveMeasure: '', measureClause: '',
  };

  const infractionDate = parseDate(fields.fecha_infr);
  const currentDate = parseDate(todayInLima());
  return {
    infraction,
    values: {
      RESOL: clean(fields.resol),
      IFI: clean(fields.ifi),
      YEAR: String(infractionDate?.year || currentDate?.year || new Date().getFullYear()),
      NOMBRE: clean(fields.nombre),
      DNI: clean(fields.dni),
      FECHA: longSpanishDate(fields.fecha_infr),
      PIT: clean(fields.papeleta),
      PLACA: clean(fields.placa).toUpperCase(),
      DISTRITO: clean(fields.distrito).toUpperCase(),
      PROVINCIA: clean(fields.provincia).toUpperCase(),
      REGION: clean(fields.departamento).toUpperCase(),
      DOMICILIO: clean(fields.domicilio).toUpperCase(),
      CODI: details.code,
      DESCRIP: details.description,
      SANCION: details.sanction,
      MULTA: details.fineText,
      PTS: details.pointsClause,
      PUNTOS: details.points,
      CALIFICA: details.classification,
      // La plantilla actualizada de Resolución incorpora este marcador
      // adicional como texto plano además del bookmark numerado.
      CALIFICA3: details.classification,
      MEDIPRE: details.preventiveMeasure,
      MEDIDAS: details.measureClause,
      HOY: longSpanishDate(todayInLima()),
    },
  };
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function replaceRangeText(range, value) {
  const escaped = escapeXml(value);
  let inserted = false;
  const updated = range.replace(/<w:t\b([^>]*)>[\s\S]*?<\/w:t>/g, (_match, attributes) => {
    if (inserted) return `<w:t${attributes}></w:t>`;
    inserted = true;
    const spacing = /\bxml:space=/.test(attributes) ? attributes : `${attributes} xml:space="preserve"`;
    return `<w:t${spacing}>${escaped}</w:t>`;
  });
  return inserted ? updated : `${range}<w:r><w:t xml:space="preserve">${escaped}</w:t></w:r>`;
}

export function fillBookmarksInXml(xml, values) {
  const starts = [...xml.matchAll(/<w:bookmarkStart\b[^>]*\/>/g)];
  const replacements = [];

  for (const match of starts) {
    const tag = match[0];
    const name = tag.match(/\bw:name="([^"]+)"/)?.[1];
    const bookmarkId = tag.match(/\bw:id="([^"]+)"/)?.[1];
    if (!name || !bookmarkId || name.startsWith('_')) continue;
    const baseName = name.replace(/\d+$/, '');
    if (!(baseName in values)) continue;
    const endExpression = new RegExp(`<w:bookmarkEnd\\b[^>]*w:id="${bookmarkId}"[^>]*\\/>`, 'g');
    endExpression.lastIndex = match.index + tag.length;
    const end = endExpression.exec(xml);
    if (!end) continue;
    const contentStart = match.index + tag.length;
    replacements.push({
      start: contentStart,
      end: end.index,
      value: values[baseName],
    });
  }

  let output = xml;
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    const current = output.slice(replacement.start, replacement.end);
    output = `${output.slice(0, replacement.start)}${replaceRangeText(current, replacement.value)}${output.slice(replacement.end)}`;
  }
  return output;
}

function replacePlainTemplateTokens(xml, values) {
  let output = xml;
  for (const [name, value] of Object.entries(values)) {
    // Some legacy cells in the supplied resolution template use a visible
    // token instead of a Word bookmark (notably [CALIFICA]).  Retain the
    // template's run formatting and only replace exact, known tokens.
    output = output.replaceAll(`[${name}]`, escapeXml(value));
  }
  return output;
}

export async function generateLegalDocument(type, values) {
  const definition = LEGAL_DOCUMENTS[type];
  if (!definition) throw new Error('document_type_invalid');
  const templatePath = path.join(TEMPLATE_DIRECTORY, definition.template);
  const template = await fs.readFile(templatePath);
  const zip = new PizZip(template);

  for (const name of Object.keys(zip.files)) {
    if (!/^word\/(document|header\d+|footer\d+)\.xml$/.test(name)) continue;
    const xml = zip.file(name).asText();
    zip.file(name, replacePlainTemplateTokens(fillBookmarksInXml(xml, values), values));
  }

  return {
    filename: getOfficialDocumentFilenames(type, values).docx,
    buffer: zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }),
  };
}
