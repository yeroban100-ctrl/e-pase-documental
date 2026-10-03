import { NextResponse } from 'next/server';
import { authenticateUser, canLogin, createSession, recordLoginAttempt } from '@/lib/auth';
export const runtime = 'nodejs';
export async function POST(req) {
  try {
    const ip = req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (!(await canLogin(ip))) return NextResponse.json({ error: 'rate_limited', message: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.' }, { status: 429, headers: { 'Retry-After': '60' } });
    const body = await req.json().catch(() => ({}));
    const user = await authenticateUser(body.username || 'admin', body.password || '');
    await recordLoginAttempt(ip);
    if (!user) return NextResponse.json({ error: 'invalid_credentials' }, { status: 401 });
    await createSession(user, { ip, userAgent: req.headers.get('user-agent') || null, rememberMe: body.rememberMe === true });
    return NextResponse.json({ ok: true, user });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message === 'APP_PASSWORD_HASH_NOT_CONFIGURED' ? 'auth_not_configured' : 'login_failed' }, { status: 503 });
  }
}
