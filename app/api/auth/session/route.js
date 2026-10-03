import { requireAuth } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const session = await requireAuth();
    return Response.json({ user: session.user, expiresAt: session.expiresAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : 'session_failed' }, { status: message === 'UNAUTHORIZED' ? 401 : 500 });
  }
}
