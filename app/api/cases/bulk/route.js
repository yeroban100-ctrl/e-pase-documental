import { del } from '@vercel/blob';

import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { batch, exec, now, query } from '@/lib/db';
import { getMissingPaseFields } from '@/lib/case-progress';

export const runtime = 'nodejs';

export async function POST(request) {
  try {
    await requireAuth(PERMISSIONS.CASES_WRITE);
    const body = await request.json().catch(() => ({}));
    const ids = [...new Set(Array.isArray(body.ids) ? body.ids.filter((value) => typeof value === 'string' && value.trim()) : [])];
    const action = body.action;
    if (!ids.length || ids.length > 100) return Response.json({ error: 'invalid_ids' }, { status: 400 });
    if (!['complete', 'restore', 'delete'].includes(action)) return Response.json({ error: 'invalid_action' }, { status: 400 });

    const placeholders = ids.map(() => '?').join(',');
    const cases = await query(`SELECT id FROM cases WHERE id IN (${placeholders})`, ids);
    const foundIds = cases.map((item) => item.id);
    if (!foundIds.length) return Response.json({ error: 'not_found' }, { status: 404 });
    const foundPlaceholders = foundIds.map(() => '?').join(',');

    if (action === 'complete') {
      const incomplete = (await Promise.all(foundIds.map(async (id) => ({ id, missing: await getMissingPaseFields(id) })))).filter((item) => item.missing.length);
      if (incomplete.length) return Response.json({ error: 'incomplete_fields', cases: incomplete }, { status: 422 });
    }

    if (action === 'delete') {
      const documents = await query(`SELECT id,blob_url AS blobUrl FROM documents WHERE case_id IN (${foundPlaceholders})`, foundIds);
      const generatedDocuments = await query(`SELECT blob_url AS blobUrl FROM generated_documents WHERE case_id IN (${foundPlaceholders})`, foundIds);
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        const urls = [...documents, ...generatedDocuments].map((document) => document.blobUrl).filter(Boolean);
        if (urls.length) await del(urls);
      }
      const statements = [];
      for (const document of documents) {
        statements.push(
          { sql: 'DELETE FROM analysis_runs WHERE document_id=?', args: [document.id] },
          { sql: 'DELETE FROM document_chunks WHERE document_id=?', args: [document.id] },
          { sql: 'DELETE FROM document_pages WHERE document_id=?', args: [document.id] },
        );
      }
      statements.push(
        { sql: `DELETE FROM documents WHERE case_id IN (${foundPlaceholders})`, args: foundIds },
        { sql: `DELETE FROM messages WHERE case_id IN (${foundPlaceholders})`, args: foundIds },
        { sql: `DELETE FROM canvas_fields WHERE case_id IN (${foundPlaceholders})`, args: foundIds },
        { sql: `DELETE FROM agent_proposals WHERE case_id IN (${foundPlaceholders})`, args: foundIds },
        { sql: `DELETE FROM generated_documents WHERE case_id IN (${foundPlaceholders})`, args: foundIds },
        { sql: `DELETE FROM cases WHERE id IN (${foundPlaceholders})`, args: foundIds },
      );
      await batch(statements);
      return Response.json({ ok: true, action, affected: foundIds.length });
    }

    const status = action === 'complete' ? 'completed' : 'active';
    await exec(`UPDATE cases SET status=?,updated_at=? WHERE id IN (${foundPlaceholders})`, [status, now(), ...foundIds]);
    return Response.json({ ok: true, action, status, affected: foundIds.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'bulk_action_failed' }, { status: authStatus(error) });
  }
}
