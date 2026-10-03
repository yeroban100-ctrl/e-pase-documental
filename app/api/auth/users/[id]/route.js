import { authStatus, hashPassword, isValidRole, normalizeRole, PERMISSIONS, requireAuth } from '@/lib/auth';
import { exec, now, query } from '@/lib/db';

export const runtime = 'nodejs';

function serialize(user) {
  return { id: user.id, username: user.username, displayName: user.display_name, role: normalizeRole(user.role), active: Boolean(user.active), lastLoginAt: user.last_login_at, createdAt: user.created_at };
}

async function adminCount() {
  const rows = await query("SELECT COUNT(*) AS count FROM app_users WHERE role IN ('administrator','admin') AND active=1");
  return Number(rows[0]?.count || 0);
}

export async function PATCH(request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.USERS_MANAGE);
    const { id } = await params;
    const existing = (await query('SELECT * FROM app_users WHERE id=?', [id]))[0];
    if (!existing) return Response.json({ error: 'not_found' }, { status: 404 });
    const body = await request.json().catch(() => ({}));
    const nextRole = body.role === undefined ? normalizeRole(existing.role) : normalizeRole(body.role);
    const nextActive = body.active === undefined ? Boolean(existing.active) : Boolean(body.active);
    if (body.role !== undefined && !isValidRole(body.role)) return Response.json({ error: 'invalid_role' }, { status: 400 });
    if (existing.id === session.user.id && (!nextActive || nextRole !== 'administrator')) return Response.json({ error: 'cannot_remove_own_admin', message: 'No puedes quitarte tu propio acceso de administrador.' }, { status: 409 });
    if ((existing.role === 'administrator' || existing.role === 'admin') && (!nextActive || nextRole !== 'administrator') && await adminCount() <= 1) return Response.json({ error: 'last_admin_required' }, { status: 409 });
    const displayName = body.displayName === undefined ? existing.display_name : String(body.displayName).trim();
    const password = body.password === undefined ? null : String(body.password);
    if (!displayName || displayName.length > 120) return Response.json({ error: 'invalid_display_name' }, { status: 400 });
    if (password !== null && (password.length < 8 || password.length > 128)) return Response.json({ error: 'invalid_password' }, { status: 400 });
    const timestamp = now();
    await exec('UPDATE app_users SET display_name=?,role=?,active=?,password_hash=COALESCE(?,password_hash),updated_at=? WHERE id=?', [displayName, nextRole, nextActive ? 1 : 0, password === null ? null : hashPassword(password), timestamp, id]);
    if (!nextActive || password !== null) await exec('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', [timestamp, id]);
    const updated = (await query('SELECT id,username,display_name,role,active,last_login_at,created_at FROM app_users WHERE id=?', [id]))[0];
    return Response.json({ user: serialize(updated) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'user_update_failed' }, { status: authStatus(error) });
  }
}

export async function DELETE(_request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.USERS_MANAGE);
    const { id } = await params;
    if (id === session.user.id) return Response.json({ error: 'cannot_remove_own_admin' }, { status: 409 });
    const existing = (await query('SELECT * FROM app_users WHERE id=?', [id]))[0];
    if (!existing) return Response.json({ error: 'not_found' }, { status: 404 });
    if ((existing.role === 'administrator' || existing.role === 'admin') && await adminCount() <= 1) return Response.json({ error: 'last_admin_required' }, { status: 409 });
    const timestamp = now();
    await exec('UPDATE app_users SET active=0,updated_at=? WHERE id=?', [timestamp, id]);
    await exec('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL', [timestamp, id]);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message === 'UNAUTHORIZED' ? 'unauthorized' : message === 'FORBIDDEN' ? 'forbidden' : 'user_delete_failed' }, { status: authStatus(error) });
  }
}
