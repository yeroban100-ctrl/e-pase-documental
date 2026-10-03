import { put } from '@vercel/blob';

import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { exec, id, now } from '@/lib/db';
import { recordAudit } from '@/lib/audit';

export const runtime = 'nodejs';
export const maxDuration = 300;

const allowed = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

function inferMimeType(name = '') {
  const extension = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return extension === 'pdf' ? 'application/pdf'
    : extension === 'png' ? 'image/png'
      : extension === 'webp' ? 'image/webp'
        : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
          : '';
}

function resolveMimeType(file) {
  const declared = String(file?.type || file?.mime_type || '').toLowerCase();
  return allowed.has(declared) ? declared : inferMimeType(file?.name || '');
}

export async function POST(req) {
  try {
    await requireAuth(PERMISSIONS.DOCUMENTS_WRITE);
    const type = req.headers.get('content-type') || '';
    let file;
    let caseId;
    let url = null;
    let storage = 'sqlite';
    let blobData = null;
    if (type.includes('application/json')) {
      const body = await req.json();
      caseId = body.caseId;
      file = { name: body.name, mime_type: body.mimeType, size: body.size };
      url = body.url;
      storage = 'blob';
    } else {
      const form = await req.formData();
      file = form.get('file');
      caseId = form.get('caseId');
    }
    if (!file || !caseId) return Response.json({ error: 'file_and_case_required' }, { status: 400 });
    const mimeType = resolveMimeType(file);
    if (!mimeType) return Response.json({ error: 'unsupported_type' }, { status: 415 });
    if (file.size > 25 * 1024 * 1024) return Response.json({ error: 'file_too_large' }, { status: 413 });
    const documentId = id();
    const created = now();
    if (!url && process.env.BLOB_READ_WRITE_TOKEN) {
      const blob = await put(`cases/${caseId}/${documentId}-${file.name}`, file, { access: 'private' });
      url = blob.url;
      storage = 'blob';
    } else if (!url) {
      blobData = Buffer.from(await file.arrayBuffer()).toString('base64');
    }
    await exec(
      'INSERT INTO documents(id,case_id,name,mime_type,size,blob_url,storage_kind,blob_data,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [documentId, caseId, file.name, mimeType, file.size, url, storage, blobData, 'uploaded', created, created],
    );
    await recordAudit(caseId, 'document_uploaded', {
      entityType: 'document',
      entityId: documentId,
      summary: 'Documento incorporado al expediente',
      details: { name: file.name, mimeType, size: file.size },
    });
    return Response.json({ document: { id: documentId, name: file.name, mimeType, size: file.size, status: 'uploaded', createdAt: created } });
  } catch (e) {
    return Response.json({ error: e.message === 'UNAUTHORIZED' ? 'unauthorized' : e.message === 'FORBIDDEN' ? 'forbidden' : e.message }, { status: authStatus(e) });
  }
}
