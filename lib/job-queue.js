import { randomUUID } from 'node:crypto';

import { exec, id, json, now, query } from './db.js';

// The queue is persisted in the database so a page refresh does not lose the
// operation. The in-process runner is intentionally small and local-friendly;
// a dedicated worker can use the same claim/update functions in production.
const workerId = `${process.pid || 'process'}-${randomUUID()}`;
const runners = new Map();
const running = new Set();
const runningByType = new Map();
const configuredDocumentAnalysisJobs = Number(process.env.OCR_MAX_CONCURRENT_JOBS);
const maxDocumentAnalysisJobs = Number.isFinite(configuredDocumentAnalysisJobs)
  ? Math.max(1, Math.floor(configuredDocumentAnalysisJobs))
  : 1;
const retryableCodes = new Set([
  'ollama_unreachable', 'ollama_service_unavailable', 'timeout',
  'pdf_converter_busy', 'storage_unavailable', 'network_error',
]);

function mapJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    priority: Number(row.priority || 100),
    caseId: row.case_id || null,
    documentId: row.document_id || null,
    createdBy: row.created_by || null,
    payload: json(row.payload_json, {}),
    result: json(row.result_json, {}),
    progressCurrent: Number(row.progress_current || 0),
    progressTotal: Number(row.progress_total || 0),
    currentStage: row.current_stage || null,
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.max_attempts || 3),
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    createdAt: row.created_at,
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    canceledAt: row.canceled_at || null,
  };
}

export function registerJobRunner(type, runner) {
  if (!type || typeof runner !== 'function') throw new TypeError('job_runner_invalid');
  runners.set(type, runner);
}

export async function getJob(jobId) {
  return mapJob((await query('SELECT * FROM jobs WHERE id=?', [jobId]))[0]);
}

export async function enqueueJob({ type, payload = {}, caseId = null, documentId = null, createdBy = null, priority = 100, maxAttempts = 3, idempotencyKey = null }) {
  if (!runners.has(type)) throw new Error(`job_runner_not_registered:${type}`);
  if (idempotencyKey) {
    const existing = (await query('SELECT * FROM jobs WHERE idempotency_key=? LIMIT 1', [idempotencyKey]))[0];
    if (existing) {
      if (existing.status === 'failed' || existing.status === 'canceled') {
        await exec(
          `UPDATE jobs SET status='pending',available_at=?,current_stage='queued',attempts=0,error_code=NULL,error_message=NULL,locked_at=NULL,locked_by=NULL,heartbeat_at=NULL,canceled_at=NULL,completed_at=NULL WHERE id=?`,
          [now(), existing.id],
        );
      }
      scheduleJob(existing.id);
      return getJob(existing.id);
    }
  }
  const timestamp = now();
  const jobId = id();
  try {
    await exec(
      `INSERT INTO jobs(id,type,status,priority,case_id,document_id,created_by,payload_json,result_json,progress_current,progress_total,current_stage,attempts,max_attempts,available_at,idempotency_key,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [jobId, type, 'pending', priority, caseId, documentId, createdBy, JSON.stringify(payload), '{}', 0, 0, 'queued', 0, maxAttempts, timestamp, idempotencyKey, timestamp],
    );
  } catch (error) {
    if (!idempotencyKey || !/unique|constraint/i.test(String(error?.message || error))) throw error;
    const existing = (await query('SELECT * FROM jobs WHERE idempotency_key=? LIMIT 1', [idempotencyKey]))[0];
    if (!existing) throw error;
    scheduleJob(existing.id);
    return getJob(existing.id);
  }
  scheduleJob(jobId);
  return getJob(jobId);
}

export async function updateJobProgress(jobId, { current, total, stage } = {}) {
  await exec(
    `UPDATE jobs SET progress_current=COALESCE(?,progress_current),progress_total=COALESCE(?,progress_total),current_stage=COALESCE(?,current_stage),heartbeat_at=? WHERE id=? AND status='processing'`,
    [current === undefined ? null : current, total === undefined ? null : total, stage || null, now(), jobId],
  );
}

export async function isJobCanceled(jobId) {
  const row = (await query('SELECT status FROM jobs WHERE id=?', [jobId]))[0];
  return row?.status === 'canceled';
}

export async function cancelJob(jobId) {
  const timestamp = now();
  const result = await exec(
    `UPDATE jobs SET status='canceled',canceled_at=?,completed_at=?,current_stage='canceled',error_code=NULL,error_message=NULL
     WHERE id=? AND status IN ('pending','processing')`,
    [timestamp, timestamp, jobId],
  );
  return { canceled: Number(result.rowsAffected || 0) > 0, job: await getJob(jobId) };
}

async function claimJob(jobId) {
  const timestamp = now();
  const result = await exec(
    `UPDATE jobs SET status='processing',attempts=attempts+1,locked_at=?,locked_by=?,heartbeat_at=?,started_at=COALESCE(started_at,?),current_stage='starting'
     WHERE id=? AND status='pending' AND available_at<=?`,
    [timestamp, workerId, timestamp, timestamp, jobId, timestamp],
  );
  if (!Number(result.rowsAffected || 0)) return null;
  return getJob(jobId);
}

async function completeJob(jobId, result = {}) {
  const timestamp = now();
  await exec(
    `UPDATE jobs SET status='completed',result_json=?,progress_current=CASE WHEN progress_total>0 THEN progress_total ELSE progress_current END,current_stage='completed',completed_at=?,heartbeat_at=?,locked_at=NULL,locked_by=NULL,error_code=NULL,error_message=NULL WHERE id=? AND status='processing'`,
    [JSON.stringify(result || {}), timestamp, timestamp, jobId],
  );
}

async function failJob(job, error) {
  const code = error?.code || error?.jobCode || error?.message || 'job_failed';
  const message = error?.userMessage || error?.message || 'El trabajo no pudo completarse.';
  const retryable = error?.retryable === true || retryableCodes.has(code) || /timeout|temporar|network|fetch failed|busy/i.test(String(message));
  if (retryable && job.attempts < job.maxAttempts) {
    const delay = Math.min(120_000, 5_000 * (2 ** Math.max(0, job.attempts - 1)));
    const availableAt = new Date(Date.now() + delay).toISOString();
    await exec(
      `UPDATE jobs SET status='pending',available_at=?,current_stage='retrying',locked_at=NULL,locked_by=NULL,heartbeat_at=NULL,error_code=?,error_message=? WHERE id=? AND status='processing'`,
      [availableAt, code, message, job.id],
    );
    setTimeout(() => scheduleJob(job.id), delay);
    return;
  }
  await exec(
    `UPDATE jobs SET status='failed',current_stage='failed',locked_at=NULL,locked_by=NULL,heartbeat_at=?,completed_at=?,error_code=?,error_message=? WHERE id=? AND status='processing'`,
    [now(), now(), code, message, job.id],
  );
}

async function executeJob(jobId) {
  if (running.has(jobId)) return;
  running.add(jobId);
  let jobType = null;
  let counted = false;
  try {
    const queued = await getJob(jobId);
    jobType = queued?.type || null;
    if (jobType === 'document_analysis' && (runningByType.get(jobType) || 0) >= maxDocumentAnalysisJobs) {
      // El procesamiento masivo se mantiene estrictamente uno a uno por
      // defecto. El siguiente expediente queda pendiente, no se descarta.
      setTimeout(() => scheduleJob(jobId), 250);
      return;
    }
    const job = await claimJob(jobId);
    if (!job) return;
    jobType = job.type;
    if (jobType === 'document_analysis') {
      runningByType.set(jobType, (runningByType.get(jobType) || 0) + 1);
      counted = true;
    }
    const runner = runners.get(job.type);
    if (!runner) throw Object.assign(new Error(`No hay un trabajador para ${job.type}.`), { code: 'job_runner_not_registered' });
    const result = await runner(job, {
      updateProgress: (progress) => updateJobProgress(job.id, progress),
      isCanceled: () => isJobCanceled(job.id),
    });
    if (!(await isJobCanceled(job.id))) await completeJob(job.id, result);
  } catch (error) {
    const latest = await getJob(jobId).catch(() => null);
    if (latest && latest.status === 'processing') await failJob(latest, error);
    console.error('[jobs] failed', { jobId, type: latest?.type, code: error?.code, message: error?.message });
  } finally {
    if (counted && jobType) {
      const remaining = Math.max(0, (runningByType.get(jobType) || 1) - 1);
      if (remaining) runningByType.set(jobType, remaining);
      else runningByType.delete(jobType);
    }
    running.delete(jobId);
  }
}

function scheduleJob(jobId) {
  setTimeout(() => { void executeJob(jobId); }, 0);
}

export function recoverDueJobs() {
  void query(
    `SELECT id FROM jobs WHERE status='pending' AND available_at<=? ORDER BY priority ASC,created_at ASC LIMIT 20`,
    [now()],
  ).then((rows) => rows.forEach((row) => scheduleJob(row.id))).catch((error) => console.error('[jobs] recovery failed', error.message));
}

export function jobPayload(job) {
  return mapJob(job);
}
