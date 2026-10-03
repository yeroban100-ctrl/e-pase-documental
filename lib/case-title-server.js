import { exec, json, now, query } from '@/lib/db';
import { buildAutomaticCaseTitle, isAutomaticCaseTitle } from '@/lib/case-title';

/**
 * Rebuilds a default case title after a field/proposal update. A title that a
 * user explicitly renamed is preserved, while the default/generated title is
 * kept in sync with PAPELETA and NOMBRE.
 */
export async function syncAutomaticCaseTitle(caseId) {
  const caseRow = (await query('SELECT title,title_mode AS titleMode FROM cases WHERE id=?', [caseId]))[0];
  // title_mode is authoritative for new records. The legacy title heuristic
  // remains as a safe fallback while older databases finish their migration.
  if (!caseRow || caseRow.titleMode === 'manual' || (caseRow.titleMode == null && !isAutomaticCaseTitle(caseRow.title))) return caseRow?.title || null;

  const fieldRows = await query('SELECT field_key AS fieldKey,value_json AS value FROM canvas_fields WHERE case_id=?', [caseId]);
  const fields = Object.fromEntries(fieldRows.map((field) => [field.fieldKey, json(field.value, '')]));
  const title = buildAutomaticCaseTitle(fields);
  if (title !== caseRow.title) {
    await exec('UPDATE cases SET title=?,title_mode=\'automatic\',updated_at=? WHERE id=?', [title, now(), caseId]);
  }
  return title;
}
