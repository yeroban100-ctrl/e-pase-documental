import { del } from '@vercel/blob';

import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { batch, query } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(_request, { params }) {
  try {
    await requireAuth(PERMISSIONS.DOCUMENTS_READ);
    const { id } = await params;
    const document = (await query('SELECT * FROM documents WHERE id=?', [id]))[0];
    if (!document) return Response.json({ error: 'not_found' }, { status: 404 });
    const headers = {
      'Content-Type': document.mime_type,
      'Content-Disposition': `inline; filename="${document.name.replaceAll('"', '')}"`,
      'Cache-Control': 'private, no-store',
    };
    if (document.storage_kind === 'sqlite') {
      return new Response(Buffer.from(document.blob_data, 'base64'), { headers });
    }
    const response = await fetch(document.blob_url, {
      headers: process.env.BLOB_READ_WRITE_TOKEN
        ? { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }
        : undefined,
    });
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}

export async function DELETE(_request, { params }) {
  try {
    await requireAuth(PERMISSIONS.DOCUMENTS_WRITE);
    const { id } = await params;
    const document = (await query('SELECT * FROM documents WHERE id=?', [id]))[0];
    if (!document) return Response.json({ error: 'not_found' }, { status: 404 });
    if (document.blob_url && process.env.BLOB_READ_WRITE_TOKEN) await del(document.blob_url);
    await batch([
      { sql: 'DELETE FROM analysis_runs WHERE document_id=?', args: [id] },
      { sql: 'DELETE FROM document_chunks WHERE document_id=?', args: [id] },
      { sql: 'DELETE FROM document_pages WHERE document_id=?', args: [id] },
      { sql: 'DELETE FROM documents WHERE id=?', args: [id] },
    ]);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}
