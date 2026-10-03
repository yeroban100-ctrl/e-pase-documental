import { put } from '@vercel/blob';
import crypto from 'node:crypto';

import { exec, id, now, query } from './db.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_MIME = 'application/pdf';

export function artifactSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function rowToArtifact(row, buffer) {
  return {
    id: row.id,
    caseId: row.case_id,
    documentType: row.document_type,
    format: row.format,
    filename: row.filename,
    mimeType: row.mime_type,
    size: Number(row.size || buffer?.length || 0),
    sha256: row.sha256,
    sourceSha256: row.source_sha256,
    createdAt: row.created_at,
    buffer,
  };
}

async function readStoredBuffer(row) {
  if (row.storage_kind === 'sqlite') {
    if (!row.blob_data) return null;
    return Buffer.from(row.blob_data, 'base64');
  }
  if (!row.blob_url) return null;
  const response = await fetch(row.blob_url, {
    headers: process.env.BLOB_READ_WRITE_TOKEN
      ? { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }
      : undefined,
  });
  if (!response.ok) return null;
  return Buffer.from(await response.arrayBuffer());
}

export async function findGeneratedArtifact(caseId, documentType, format, sourceSha256) {
  const rows = await query(
    `SELECT * FROM generated_documents
     WHERE case_id=? AND document_type=? AND format=? AND source_sha256=?
     ORDER BY created_at DESC LIMIT 1`,
    [caseId, documentType, format, sourceSha256],
  );
  const row = rows[0];
  if (!row) return null;
  const buffer = await readStoredBuffer(row);
  return buffer ? rowToArtifact(row, buffer) : null;
}

export async function getGeneratedArtifact(idValue) {
  const row = (await query('SELECT * FROM generated_documents WHERE id=?', [idValue]))[0];
  if (!row) return null;
  const buffer = await readStoredBuffer(row);
  return buffer ? rowToArtifact(row, buffer) : { ...rowToArtifact(row, null), buffer: null };
}

export async function persistGeneratedArtifact({ caseId, documentType, format, filename, mimeType, buffer, sourceSha256, fieldSnapshot, force = false }) {
  const sha256 = artifactSha256(buffer);
  const existing = await findGeneratedArtifact(caseId, documentType, format, sourceSha256);
  if (!force && existing?.sha256 === sha256) return existing;

  const artifactId = id();
  let storageKind = 'sqlite';
  let blobUrl = null;
  let blobData = buffer.toString('base64');
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(`generated/${caseId}/${artifactId}-${filename}`, buffer, { access: 'private', contentType: mimeType });
    storageKind = 'blob';
    blobUrl = blob.url;
    blobData = null;
  }
  const createdAt = now();
  await exec(
    `INSERT INTO generated_documents
      (id,case_id,document_type,format,filename,mime_type,size,storage_kind,blob_url,blob_data,sha256,source_sha256,field_snapshot_json,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [artifactId, caseId, documentType, format, filename, mimeType, buffer.length, storageKind, blobUrl, blobData, sha256, sourceSha256, JSON.stringify(fieldSnapshot || {}), createdAt],
  );
  return { id: artifactId, caseId, documentType, format, filename, mimeType, size: buffer.length, sha256, sourceSha256, createdAt, buffer };
}
