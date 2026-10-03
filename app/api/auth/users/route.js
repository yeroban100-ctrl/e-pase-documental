import { authStatus, hashPassword, isValidRole, normalizeRole, PERMISSIONS, requireAuth } from '@/lib/auth';
import { exec, id, now, query } from '@/lib/db';

export const runtime = 'nodejs';

function serialize(user) {
  return { id: user.id, username: user.username, displayName: user.display_name, role: normalizeRole(user.role), active: Boolean(user.active), lastLoginAt: user.last_login_at, createdAt: user.created_at };
}

export async function GET() {
  try {
    await requireAuth(PERMISSIONS.USERS_MANAGE);
    const users = await query('SELECT id,username,display_name,role,active,last_login_at,created_at FROM app_users ORDER BY username');
    return Response.json({ users: users.map(serialize) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'users_read_failed' }, { status: authStatus(error) });
  }
}

export async function POST(request) {
  try {
    await requireAuth(PERMISSIONS.USERS_MANAGE);
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    const displayName = String(body.displayName || '').trim();
    const password = String(body.password || '');
    const role = normalizeRole(body.role);
    if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username)) return Response.json({ error: 'invalid_username', message: 'El usuario debe tener entre 3 y 64 caracteres alfanuméricos.' }, { status: 400 });
    if (!displayName || displayName.length > 120) return Response.json({ error: 'invalid_display_name' }, { status: 400 });
    if (!isValidRole(body.role)) return Response.json({ error: 'invalid_role' }, { status: 400 });
    if (password.length < 8 || password.length > 128) return Response.json({ error: 'invalid_password', message: 'La contraseña debe tener entre 8 y 128 caracteres.' }, { status: 400 });
    const timestamp = now();
    const user = { id: id(), username, displayName, role };
    await exec(
      'INSERT INTO app_users(id,username,display_name,role,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
      [user.id, user.username, user.displayName, user.role, hashPassword(password), 1, timestamp, timestamp],
    );
    return Response.json({ user: { ...user, active: true, lastLoginAt: null, createdAt: timestamp } }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const duplicate = /unique|constraint/i.test(message);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : duplicate ? 'username_exists' : 'user_create_failed' }, { status: authStatus(error) === 500 && duplicate ? 409 : authStatus(error) });
  }
}
