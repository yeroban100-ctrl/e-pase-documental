import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { query } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(request) {
  try {
    await requireAuth(PERMISSIONS.CASES_READ);
    const term = request.nextUrl.searchParams.get('q')?.trim().slice(0, 100) || '';
    const scopeParam = request.nextUrl.searchParams.get('scope');
    const scope = ['all', 'cases', 'documents'].includes(scopeParam) ? scopeParam : 'all';
    const statusParam = request.nextUrl.searchParams.get('status');
    const status = ['all', 'active', 'in_progress', 'completed'].includes(statusParam) ? statusParam : 'all';
    if (!term && status === 'all' && scope === 'all') return Response.json({ results: [] });

    const like = `%${term}%`;
    const where = [];
    const whereParams = [];
    if (status !== 'all') {
      where.push('c.status = ?');
      whereParams.push(status);
    }

    if (term) {
      if (scope === 'cases') {
        where.push('c.title LIKE ?');
        whereParams.push(like);
      } else if (scope === 'documents') {
        where.push('EXISTS (SELECT 1 FROM documents sd WHERE sd.case_id = c.id AND sd.name LIKE ?)');
        whereParams.push(like);
      } else {
        where.push(`(
          c.title LIKE ?
          OR EXISTS (SELECT 1 FROM canvas_fields sf WHERE sf.case_id = c.id AND CAST(sf.value_json AS TEXT) LIKE ?)
          OR EXISTS (SELECT 1 FROM documents sd WHERE sd.case_id = c.id AND sd.name LIKE ?)
        )`);
        whereParams.push(like, like, like);
      }
    } else if (scope === 'documents') {
      where.push('EXISTS (SELECT 1 FROM documents sd WHERE sd.case_id = c.id)');
    }

    const selectParams = [];
    const documentNameSelect = scope === 'documents'
      ? `(SELECT sd.name FROM documents sd WHERE sd.case_id = c.id${term ? ' AND sd.name LIKE ?' : ''} ORDER BY sd.created_at DESC LIMIT 1) AS documentName`
      : term
        ? '(SELECT sd.name FROM documents sd WHERE sd.case_id = c.id AND sd.name LIKE ? ORDER BY sd.created_at DESC LIMIT 1) AS documentName'
      : 'NULL AS documentName';
    if (term && (scope === 'all' || scope === 'documents')) selectParams.push(like);

    const caseMatch = term && scope !== 'documents' ? 'c.title LIKE ?' : '0';
    const documentMatch = term && (scope === 'all' || scope === 'documents')
      ? 'EXISTS (SELECT 1 FROM documents md WHERE md.case_id = c.id AND md.name LIKE ?)'
      : scope === 'documents' ? '1' : '0';
    const matchType = term
      ? `CASE WHEN ${caseMatch} THEN 'case' WHEN ${documentMatch} THEN 'document' ELSE 'field' END AS matchType`
      : `CASE WHEN ${scope === 'documents' ? '1' : '0'} THEN 'document' WHEN ${scope === 'cases' ? '1' : '0'} THEN 'case' ELSE NULL END AS matchType`;

    const results = await query(`SELECT c.id,c.title,c.status,c.updated_at AS updatedAt,
      ${documentNameSelect},
      ${matchType}
      FROM cases c
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY c.updated_at DESC LIMIT 20`, [
      ...selectParams,
      ...(term && scope !== 'documents' ? [like] : []),
      ...(term && (scope === 'all' || scope === 'documents') ? [like] : []),
      ...whereParams,
    ]);
    return Response.json({ results });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}
