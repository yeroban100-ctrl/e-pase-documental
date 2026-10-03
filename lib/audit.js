import { exec, id, now } from './db.js';
import { getSession } from './auth.js';

/**
 * Persists a lightweight, non-blocking audit event for a case.
 * The actor is resolved from the authenticated session so each event is
 * attributable to an individual account.
 */
export async function recordAudit(caseId, action, {
  entityType = 'case',
  entityId = caseId,
  summary = action,
  details = {},
} = {}) {
  try {
    const session = await getSession();
    const actor = session?.user?.displayName
      ? `${session.user.displayName} (${session.user.username})`
      : session?.user?.username || 'Usuario autenticado';
    await exec(
      `INSERT INTO audit_events(id,case_id,actor,action,entity_type,entity_id,summary,details_json,created_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      [id(), caseId, actor, action, entityType, entityId, summary, JSON.stringify(details), now()],
    );
  } catch (error) {
    // Auditing must not break the document workflow if a secondary write fails.
    console.error('[audit] failed', { caseId, action, message: error.message });
  }
}
