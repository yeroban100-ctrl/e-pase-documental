import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { batch, id, json, now, query } from '@/lib/db';
import { ensurePaseFields } from '@/lib/pase-fields-server';
import { isAutomaticCaseTitle } from '@/lib/case-title';
import { recordAudit } from '@/lib/audit';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireAuth(PERMISSIONS.CASES_READ);
    const rows = await query(`SELECT c.id,c.title,c.title_mode AS titleMode,c.status,c.created_at AS createdAt,c.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM documents d WHERE d.case_id=c.id) AS documentCount,
      (SELECT COUNT(*) FROM agent_proposals p WHERE p.case_id=c.id AND p.status='pending' AND p.kind='field_patch') AS pendingCount
      FROM cases c ORDER BY c.updated_at DESC`);
    return Response.json({ cases: rows.map((row) => ({ ...row, documentCount: Number(row.documentCount || 0), pendingCount: Number(row.pendingCount || 0) })) });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : 'server_error' }, { status: authStatus(error) });
  }
}

export async function POST(request) {
  try {
    await requireAuth(PERMISSIONS.CASES_WRITE);
    const body = await request.json();
    const created = now();
    const caseId = id();
    const title = body.title?.trim() || 'Nuevo expediente';
    const titleMode = body.titleMode === 'manual' || (body.titleMode !== 'automatic' && !isAutomaticCaseTitle(title)) ? 'manual' : 'automatic';
    await batch([{ sql: 'INSERT INTO cases(id,title,title_mode,created_at,updated_at) VALUES(?,?,?,?,?)', args: [caseId, title, titleMode, created, created] }]);
    await ensurePaseFields(caseId);

    if (body.duplicateOf) {
      const sourceFields = await query(
        'SELECT field_key,label,field_type,value_json,confidence,sources_json,sort_order FROM canvas_fields WHERE case_id=?',
        [body.duplicateOf],
      );
      if (sourceFields.length) {
        await batch(sourceFields.map((field) => ({
          sql: `INSERT INTO canvas_fields(id,case_id,field_key,label,field_type,value_json,confidence,sources_json,sort_order,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(case_id,field_key) DO UPDATE SET value_json=excluded.value_json,
            confidence=NULL,sources_json='[]',version=version+1,updated_at=excluded.updated_at`,
          args: [id(), caseId, field.field_key, field.label, field.field_type, field.value_json, null, '[]', field.sort_order, created],
        })));
      }
    }

    await recordAudit(caseId, 'case_created', { summary: 'Expediente creado', details: { title, titleMode, duplicateOf: body.duplicateOf || null } });
    return Response.json({ case: { id: caseId, title, titleMode, status: 'active', createdAt: created, updatedAt: created, documentCount: 0, pendingCount: 0 } });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}
