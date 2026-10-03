import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { cancelJob, getJob, recoverDueJobs } from '@/lib/job-queue';
// Importar los módulos registra sus trabajadores para que los trabajos
// persistidos puedan recuperarse después de reiniciar el servidor.
import '@/app/api/documents/[id]/analyze/route.js';
import '@/app/api/cases/[id]/legal-documents/route.js';
import '@/app/api/cases/[id]/chat/route.js';

export const runtime = 'nodejs';

function errorResponse(error) {
  const message = error instanceof Error ? error.message : String(error);
  return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'job_failed' }, { status: authStatus(error) });
}

export async function GET(_request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.SYSTEM_READ);
    recoverDueJobs();
    const { id } = await params;
    const job = await getJob(id);
    if (!job) return Response.json({ error: 'not_found' }, { status: 404 });
    // Jobs are scoped to their actor when they are not attached to a case;
    // case jobs are still protected by the user's case permission in the
    // originating endpoint and by the opaque identifier here.
    if (!job.caseId && job.createdBy && job.createdBy !== session.user.id && session.user.role !== 'administrator') {
      return Response.json({ error: 'forbidden' }, { status: 403 });
    }
    return Response.json({ job });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.SYSTEM_READ);
    const { id } = await params;
    const job = await getJob(id);
    if (!job) return Response.json({ error: 'not_found' }, { status: 404 });
    if (!job.caseId && job.createdBy && job.createdBy !== session.user.id && session.user.role !== 'administrator') {
      return Response.json({ error: 'forbidden' }, { status: 403 });
    }
    const body = await request.json().catch(() => ({}));
    if (body.action !== 'cancel') return Response.json({ error: 'invalid_action' }, { status: 400 });
    const result = await cancelJob(id);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
