import { exec, json, now, query } from '@/lib/db';
import { isValidPaseField, PASE_FIELDS } from '@/lib/pase';

/**
 * Advances an active case as soon as the first PASE field has a valid value.
 * The completed state remains an explicit finalization action; this helper
 * only handles the active -> in_progress transition requested by the workflow.
 */
export async function advanceCaseFromFieldProgress(caseId) {
  const [caseRow] = await query('SELECT status FROM cases WHERE id=?', [caseId]);
  if (!caseRow) return null;

  const hasValidField = (await getMissingPaseFields(caseId)).length < PASE_FIELDS.length;
  if (!hasValidField || caseRow.status !== 'active') return caseRow.status;

  await exec('UPDATE cases SET status=?,updated_at=? WHERE id=? AND status=?', ['in_progress', now(), caseId, 'active']);
  return 'in_progress';
}

export async function getMissingPaseFields(caseId) {
  const fields = await query('SELECT field_key AS fieldKey,value_json AS value FROM canvas_fields WHERE case_id=?', [caseId]);
  const allowedKeys = new Set(PASE_FIELDS.map((field) => field.fieldKey));
  const values = new Map(fields.filter((field) => allowedKeys.has(field.fieldKey)).map((field) => [field.fieldKey, json(field.value, null)]));
  return PASE_FIELDS.filter((field) => !isValidPaseField(field.fieldKey, values.get(field.fieldKey))).map((field) => field.label);
}
