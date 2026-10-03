import { NextResponse } from 'next/server';

import { authStatus, clearSession, createSession, hashPassword, passwordMatches, requireAuth } from '@/lib/auth';
import { exec, now } from '@/lib/db';

export const runtime = 'nodejs';

export async function POST(request) {
  try {
    const session = await requireAuth('account:manage');
    const { currentPassword = '', newPassword = '' } = await request.json().catch(() => ({}));
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return NextResponse.json({ error: 'password_too_short', message: 'La nueva contraseña debe tener al menos 8 caracteres.' }, { status: 400 });
    }
    if (newPassword.length > 128) {
      return NextResponse.json({ error: 'password_too_long', message: 'La nueva contraseña no puede superar 128 caracteres.' }, { status: 400 });
    }
    if (!(await passwordMatches(currentPassword, session.user))) {
      return NextResponse.json({ error: 'invalid_current_password', message: 'La contraseña actual no es correcta.' }, { status: 401 });
    }
    const nextPasswordHash = hashPassword(newPassword);
    await exec(
      `INSERT INTO app_settings(key,value,updated_at) VALUES('password_hash',?,?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`,
      [nextPasswordHash, now()],
    );
    await exec('UPDATE app_users SET password_hash=?,updated_at=? WHERE id=?', [nextPasswordHash, now(), session.user.id]);
    await exec('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', [now(), session.user.id]);
    await clearSession();
    await createSession(session.user);
    return NextResponse.json({ ok: true, user: session.user });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'password_update_failed' }, { status: authStatus(error) });
  }
}
