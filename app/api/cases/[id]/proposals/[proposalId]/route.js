import { POST as resolveProposal } from '../route.js';

export const runtime = 'nodejs';

/**
 * Compatibilidad con clientes que todavía llaman a la ruta anidada.
 * El cliente actual usa /proposals y envía proposalId en el cuerpo, pero
 * algunas pestañas pueden conservar el bundle anterior durante HMR.
 */
export async function POST(request, { params }) {
  const { id: caseId, proposalId } = await params;
  let body = {};
  try {
    body = await request.json();
  } catch {
    // La ruta padre devolverá el error estructurado si falta la decisión.
  }

  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/json');
  const forwardedRequest = new Request(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, proposalId: body.proposalId || proposalId }),
  });

  return resolveProposal(forwardedRequest, { params: Promise.resolve({ id: caseId }) });
}
