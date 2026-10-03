import { PASE_FIELDS } from '@/lib/pase';
import { exec, id, now } from '@/lib/db';

export async function ensurePaseFields(caseId) {
  const updatedAt = now();
  for (const [sortOrder, field] of PASE_FIELDS.entries()) {
    await exec(
      `INSERT INTO canvas_fields(
        id,case_id,field_key,label,field_type,value_json,confidence,sources_json,sort_order,version,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(case_id,field_key) DO UPDATE SET
        label=excluded.label,
        field_type=excluded.field_type,
        sort_order=excluded.sort_order`,
      [
        id(), caseId, field.fieldKey, field.label, field.fieldType,
        JSON.stringify(''), null, JSON.stringify([]), sortOrder + 1, 1, updatedAt,
      ],
    );
  }
}
