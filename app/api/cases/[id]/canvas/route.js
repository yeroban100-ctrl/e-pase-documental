import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { query, exec, now } from '@/lib/db';
import { isValidInfringementCode, normalizeInfringementCode } from '@/lib/pase';
import { advanceCaseFromFieldProgress } from '@/lib/case-progress';
import { syncAutomaticCaseTitle } from '@/lib/case-title-server';
import { recordAudit } from '@/lib/audit';

export const runtime = 'nodejs';

export async function PATCH(req, { params }) {
  try {
    await requireAuth(PERMISSIONS.CASES_WRITE);
    const { id: caseId } = await params;
    const body = await req.json().catch(() => ({}));
    const { fieldId, version } = body;
    let { value } = body;
    const field = (await query(
      'SELECT field_key AS fieldKey,label,value_json AS previousValue FROM canvas_fields WHERE id=? AND case_id=?',
      [fieldId, caseId],
    ))[0];
    if (!field) return Response.json({ error: 'version_conflict' }, { status: 409 });
    if (field.fieldKey === 'infraccion') {
      value = normalizeInfringementCode(value);
      if (!isValidInfringementCode(value)) return Response.json({ error: 'invalid_infraccion' }, { status: 422 });
    }
    const timestamp = now();
    const result = await exec(
      'UPDATE canvas_fields SET value_json=?,version=version+1,confidence=NULL,sources_json=?,updated_at=? WHERE id=? AND case_id=? AND version=?',
      [JSON.stringify(value), JSON.stringify([]), timestamp, fieldId, caseId, version],
    );
    if (!result.rowsAffected) return Response.json({ error: 'version_conflict' }, { status: 409 });
    const caseBefore = (await query('SELECT status FROM cases WHERE id=?', [caseId]))[0]?.status;
    const caseStatus = await advanceCaseFromFieldProgress(caseId);
    const caseTitle = await syncAutomaticCaseTitle(caseId);
    // Invalidar la generación de documentos al cambiar cualquier campo.
    // legal-documents usa updated_at para no reutilizar trabajos/artifactos
    // creados con una versión anterior de la ficha.
    await exec('UPDATE cases SET updated_at=? WHERE id=?', [timestamp, caseId]);
    let previousValue = field.previousValue;
    try { previousValue = previousValue ? JSON.parse(previousValue) : ''; } catch { /* keep raw value */ }
    await recordAudit(caseId, 'field_edited', {
      entityType: 'canvas_field',
      entityId: fieldId,
      summary: `${field.label || field.fieldKey} editado manualmente`,
      details: { fieldKey: field.fieldKey, label: field.label, from: previousValue, to: value, source: 'manual' },
    });
    if (caseStatus && caseStatus !== caseBefore) await recordAudit(caseId, 'case_status_changed', { summary: `Expediente marcado como ${caseStatus}`, details: { from: caseBefore, to: caseStatus, reason: 'progreso de campos' } });
    return Response.json({ ok: true, version: version + 1, value, caseStatus, caseTitle });
  } catch (e) {
    return Response.json({ error: e.message === 'UNAUTHORIZED' ? 'unauthorized' : e.message === 'FORBIDDEN' ? 'forbidden' : e.message }, { status: authStatus(e) });
  }
}
