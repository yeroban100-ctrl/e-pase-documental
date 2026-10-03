import { del } from '@vercel/blob';

import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { batch, exec, json, now, query } from '@/lib/db';
import { ensurePaseFields } from '@/lib/pase-fields-server';
import { CASE_STATUSES } from '@/lib/case-status';
import { advanceCaseFromFieldProgress, getMissingPaseFields } from '@/lib/case-progress';
import { syncAutomaticCaseTitle } from '@/lib/case-title-server';
import { recordAudit } from '@/lib/audit';

export const runtime = 'nodejs';

export async function GET(_request, { params }) {
  try {
    await requireAuth(PERMISSIONS.CASES_READ);
    const { id: caseId } = await params;
    const caseItem = (await query(
      'SELECT id,title,title_mode AS titleMode,status,created_at AS createdAt,updated_at AS updatedAt FROM cases WHERE id=?',
      [caseId],
    ))[0];
    if (!caseItem) return Response.json({ error: 'not_found' }, { status: 404 });

    await ensurePaseFields(caseId);
    caseItem.title = await syncAutomaticCaseTitle(caseId) || caseItem.title;
    const progressStatus = await advanceCaseFromFieldProgress(caseId);
    if (progressStatus) caseItem.status = progressStatus;
    const [documents, messages, fields, proposals, generatedDocuments, auditEvents, jobs] = await Promise.all([
      query(`SELECT d.id,d.name,d.mime_type AS mimeType,d.size,d.status,d.page_count AS pageCount,d.created_at AS createdAt,
        (SELECT COUNT(*) FROM document_pages p WHERE p.document_id=d.id) AS processedPages,
        (SELECT error FROM analysis_runs r WHERE r.document_id=d.id ORDER BY r.created_at DESC LIMIT 1) AS analysisError
        FROM documents d WHERE d.case_id=? ORDER BY d.created_at DESC`, [caseId]),
      query('SELECT id,role,content,metadata,created_at AS createdAt FROM messages WHERE case_id=? ORDER BY created_at ASC', [caseId]),
      query('SELECT id,field_key AS fieldKey,label,field_type AS fieldType,value_json AS value,confidence,sources_json AS sources,sort_order AS sortOrder,version FROM canvas_fields WHERE case_id=? ORDER BY sort_order,id', [caseId]),
      query("SELECT id,kind,payload_json AS payload,status,created_at AS createdAt FROM agent_proposals WHERE case_id=? AND kind='field_patch' ORDER BY created_at DESC", [caseId]),
      query(`SELECT id,document_type AS documentType,format,filename,mime_type AS mimeType,size,sha256,source_sha256 AS sourceSha256,
        CASE WHEN blob_data IS NOT NULL OR blob_url IS NOT NULL THEN 1 ELSE 0 END AS hasBinary,
        created_at AS createdAt FROM generated_documents WHERE case_id=? ORDER BY created_at DESC LIMIT 40`, [caseId]),
      query('SELECT id,actor,action,entity_type AS entityType,entity_id AS entityId,summary,details_json AS details,created_at AS createdAt FROM audit_events WHERE case_id=? ORDER BY created_at DESC LIMIT 100', [caseId]),
      query(`SELECT id,type,status,document_id AS documentId,progress_current AS progressCurrent,progress_total AS progressTotal,current_stage AS currentStage,attempts,max_attempts AS maxAttempts,error_code AS errorCode,error_message AS errorMessage,created_at AS createdAt,completed_at AS completedAt
        FROM jobs WHERE case_id=? ORDER BY created_at DESC LIMIT 30`, [caseId]),
    ]);

    // Un artefact deja de ser vigente cuando se editan los campos después de
    // su generación. Se calcula por documento y formato para que el DOCX y el
    // PDF de una misma versión puedan permanecer disponibles juntos.
    const latestByArtifactKey = new Map();
    for (const document of generatedDocuments) {
      const key = `${document.documentType}:${document.format || 'docx'}`;
      const current = latestByArtifactKey.get(key);
      if (!current || String(document.createdAt) > String(current.createdAt)) latestByArtifactKey.set(key, document);
    }
    const generatedDocumentsWithStatus = generatedDocuments.map((document) => {
      const key = `${document.documentType}:${document.format || 'docx'}`;
      const latest = latestByArtifactKey.get(key);
      const isCurrent = latest?.id === document.id && String(document.createdAt) >= String(caseItem.updatedAt);
      return { ...document, isCurrent };
    });
    const documentsStale = generatedDocuments.length > 0
      && [...latestByArtifactKey.values()].some((document) => String(document.createdAt) < String(caseItem.updatedAt));

    return Response.json({
      case: caseItem,
      documents: documents.map((document) => ({
        ...document,
        pageCount: document.pageCount ? Number(document.pageCount) : null,
        processedPages: Number(document.processedPages || 0),
      })),
      messages: messages.map((message) => ({ ...message, metadata: json(message.metadata, {}) })),
      fields: fields.map((field) => ({ ...field, value: json(field.value, null), sources: json(field.sources, []) })),
      proposals: proposals.map((proposal) => ({ ...proposal, payload: json(proposal.payload, {}) })),
      generatedDocuments: generatedDocumentsWithStatus.map((document) => ({ ...document, size: Number(document.size || 0), hasBinary: Boolean(document.hasBinary) })),
      documentsStale,
      auditEvents: auditEvents.map((event) => ({ ...event, details: json(event.details, {}) })),
      jobs: jobs.map((job) => ({ ...job, progressCurrent: Number(job.progressCurrent || 0), progressTotal: Number(job.progressTotal || 0), attempts: Number(job.attempts || 0), maxAttempts: Number(job.maxAttempts || 0) })),
    });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}

export async function PATCH(request, { params }) {
  try {
    await requireAuth(PERMISSIONS.CASES_WRITE);
    const { id } = await params;
    const { title, status, titleMode } = await request.json();
    if (status && !CASE_STATUSES.includes(status)) {
      return Response.json({ error: 'invalid_status' }, { status: 400 });
    }
    if (status === 'completed') {
      const missing = await getMissingPaseFields(id);
      if (missing.length) return Response.json({ error: 'incomplete_fields', missing }, { status: 422 });
    }
    const nextTitle = typeof title === 'string' ? title.trim() : '';
    const nextTitleMode = titleMode === 'automatic' || titleMode === 'manual'
      ? titleMode
      : nextTitle ? 'manual' : null;
    const previous = (await query('SELECT title,status FROM cases WHERE id=?', [id]))[0];
    await exec(
      'UPDATE cases SET title=COALESCE(?,title),title_mode=COALESCE(?,title_mode),status=COALESCE(?,status),updated_at=? WHERE id=?',
      [nextTitle || null, nextTitleMode, status || null, now(), id],
    );
    const changes = {};
    if (nextTitle && nextTitle !== previous?.title) changes.title = { from: previous?.title || '', to: nextTitle };
    if (status && status !== previous?.status) changes.status = { from: previous?.status || '', to: status };
    if (Object.keys(changes).length) {
      await recordAudit(id, 'case_updated', { summary: 'Expediente actualizado', details: changes });
    }
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}

export async function DELETE(_request, { params }) {
  try {
    await requireAuth(PERMISSIONS.CASES_WRITE);
    const { id: caseId } = await params;
    const existingCase = (await query('SELECT title FROM cases WHERE id=?', [caseId]))[0];
    if (existingCase) await recordAudit(caseId, 'case_deleted', { summary: 'Expediente eliminado', details: { title: existingCase.title } });
    const documents = await query('SELECT id,blob_url AS blobUrl FROM documents WHERE case_id=?', [caseId]);
    const generatedDocuments = await query('SELECT blob_url AS blobUrl FROM generated_documents WHERE case_id=?', [caseId]);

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
      { sql: 'DELETE FROM documents WHERE case_id=?', args: [caseId] },
      { sql: 'DELETE FROM messages WHERE case_id=?', args: [caseId] },
      { sql: 'DELETE FROM canvas_fields WHERE case_id=?', args: [caseId] },
      { sql: 'DELETE FROM agent_proposals WHERE case_id=?', args: [caseId] },
      { sql: 'DELETE FROM generated_documents WHERE case_id=?', args: [caseId] },
      { sql: 'DELETE FROM cases WHERE id=?', args: [caseId] },
    );
    await batch(statements);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}
