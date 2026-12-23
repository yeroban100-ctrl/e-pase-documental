import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { batch, exec, id, json, now, query } from '@/lib/db';
import { isValidInfringementCode, normalizeInfringementCode } from '@/lib/pase';
import { advanceCaseFromFieldProgress } from '@/lib/case-progress';
import { syncAutomaticCaseTitle } from '@/lib/case-title-server';
import { recordAudit } from '@/lib/audit';
import { prepareOcrProposalAcceptance } from '@/lib/ocr-proposal';

export const runtime = 'nodejs';

export async function POST(request, { params }) {
  try {
    await requireAuth(PERMISSIONS.PROPOSALS_RESOLVE);
    const { id: caseId } = await params;
    const body = await request.json();
    const proposalId = body.proposalId || new URL(request.url).searchParams.get('proposalId');
    const { accept } = body;

    if (!proposalId || typeof accept !== 'boolean') {
      return Response.json(
        { error: 'invalid_request', message: 'La propuesta y la decisión son obligatorias.' },
        { status: 400 },
      );
    }

    const proposal = (await query(
      'SELECT * FROM agent_proposals WHERE id=? AND case_id=?',
      [proposalId, caseId],
    ))[0];

    if (!proposal) {
      return Response.json(
        { error: 'proposal_not_found', message: 'La propuesta ya no existe en este expediente.' },
        { status: 404 },
      );
    }
    if (proposal.status !== 'pending') {
      return Response.json(
        { error: 'already_resolved', message: 'La propuesta ya fue revisada.' },
        { status: 409 },
      );
    }
    if (proposal.kind !== 'field_patch') {
      return Response.json(
        { error: 'unsupported_proposal', message: 'Ese tipo de propuesta ya no está disponible.' },
        { status: 410 },
      );
    }

    const statements = [];
    let appliedFields = [];
    let skippedFieldKeys = [];
    if (accept) {
      const payload = json(proposal.payload_json, {});
      if (proposal.kind === 'field_patch') {
        const selection = prepareOcrProposalAcceptance(payload.fields || [], body);
        if (selection.error) return Response.json({ error: 'invalid_field_selection', message: selection.error }, { status: 422 });
        appliedFields = selection.fields;
        skippedFieldKeys = selection.skippedFieldKeys;
        for (let field of appliedFields) {
          if (field.fieldKey === 'infraccion') {
            const value = normalizeInfringementCode(field.value);
            if (!isValidInfringementCode(value)) {
              return Response.json(
                { error: 'invalid_infraccion', message: 'La infracción debe tener el formato L-00, M-00 o G-00.' },
                { status: 422 },
              );
            }
            field = { ...field, value };
          }
          statements.push({
            sql: `INSERT INTO canvas_fields(id,case_id,field_key,label,field_type,value_json,confidence,sources_json,updated_at)
              VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(case_id,field_key) DO UPDATE SET
              value_json=excluded.value_json,confidence=excluded.confidence,sources_json=excluded.sources_json,
              version=version+1,updated_at=excluded.updated_at`,
            args: [id(), caseId, field.fieldKey, field.label || field.fieldKey, field.fieldType || 'text', JSON.stringify(field.value ?? null), field.confidence ?? null, JSON.stringify(field.sources || []), now()],
          });
        }
      }
    }

    statements.push({
      sql: 'UPDATE agent_proposals SET status=?,resolved_at=? WHERE id=? AND case_id=? AND status=?',
      args: [accept ? 'accepted' : 'rejected', now(), proposalId, caseId, 'pending'],
    });
    await batch(statements);
    if (accept) await exec('UPDATE cases SET updated_at=? WHERE id=?', [now(), caseId]);
    const caseStatus = accept ? await advanceCaseFromFieldProgress(caseId) : null;
    const caseTitle = accept ? await syncAutomaticCaseTitle(caseId) : null;
    await recordAudit(caseId, accept ? 'proposal_accepted' : 'proposal_rejected', {
      entityType: 'proposal',
      entityId: proposalId,
      summary: accept ? 'Propuesta aceptada' : 'Propuesta rechazada',
      details: { proposalId, fields: accept ? appliedFields : [], skippedFieldKeys, resultingStatus: caseStatus || null },
    });

    return Response.json({ ok: true, status: accept ? 'accepted' : 'rejected', appliedFieldKeys: appliedFields.map((field) => field.fieldKey), skippedFieldKeys, caseStatus, caseTitle });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[proposals/resolve] failed', { message });
    return Response.json(
      { error: message === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : message === 'FORBIDDEN' ? 'forbidden' : 'proposal_resolution_failed', message: message === 'UNAUTHORIZED' || message === 'FORBIDDEN' ? undefined : 'No se pudo actualizar la propuesta.' },
      { status: authStatus(error) },
    );
  }
}
