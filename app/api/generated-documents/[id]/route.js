import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { getGeneratedArtifact } from '@/lib/generated-documents';

export const runtime = 'nodejs';

function contentDisposition(filename, disposition) {
  const asciiName = filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');
  return `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(request, { params }) {
  try {
    await requireAuth(PERMISSIONS.DOCUMENTS_READ);
    const { id } = await params;
    const artifact = await getGeneratedArtifact(id);
    if (!artifact) return Response.json({ error: 'not_found' }, { status: 404 });
    if (!artifact.buffer) return Response.json({ error: 'artifact_unavailable', message: 'Este documento pertenece a una generación anterior y no tiene un archivo persistido.' }, { status: 410 });

    const url = new URL(request.url);
    const disposition = url.searchParams.get('download') === '1' || artifact.format !== 'pdf' ? 'attachment' : 'inline';
    return new Response(artifact.buffer, {
      headers: {
        'Content-Type': artifact.mimeType,
        'Content-Length': String(artifact.buffer.length),
        'Content-Disposition': contentDisposition(artifact.filename, disposition),
        'Cache-Control': 'private, no-store',
        // El PDF solo puede incrustarse desde la propia aplicación.
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy': "frame-ancestors 'self'",
        'X-PASE-Artifact-SHA256': artifact.sha256 || '',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'generated_document_failed' }, { status: authStatus(error) });
  }
}
