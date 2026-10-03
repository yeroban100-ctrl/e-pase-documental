import crypto from 'node:crypto';
import { cookies } from 'next/headers';

import { exec, query, id, now } from './db';
import { createSessionValue, CSRF_COOKIE, hashSessionToken, parseSessionValue, REMEMBERED_SESSION_TTL_MS, SESSION_COOKIE, SESSION_TTL_MS } from './session';

export const ROLES = Object.freeze({
  ADMIN: 'administrator',
  REVIEWER: 'reviewer',
  OPERATOR: 'operator',
  CONSULTATION: 'consultation',
});

export const PERMISSIONS = Object.freeze({
  CASES_READ: 'cases:read', CASES_WRITE: 'cases:write',
  DOCUMENTS_READ: 'documents:read', DOCUMENTS_WRITE: 'documents:write', DOCUMENTS_ANALYZE: 'documents:analyze',
  DOCUMENTS_GENERATE: 'documents:generate', CHAT_USE: 'chat:use', PROPOSALS_RESOLVE: 'proposals:resolve',
  ACCOUNT_MANAGE: 'account:manage', SYSTEM_READ: 'system:read',
  USERS_MANAGE: 'users:manage',
});

const ROLE_PERMISSIONS = Object.freeze({
  [ROLES.ADMIN]: new Set(Object.values(PERMISSIONS)),
  [ROLES.REVIEWER]: new Set([
    PERMISSIONS.CASES_READ, PERMISSIONS.DOCUMENTS_READ, PERMISSIONS.DOCUMENTS_ANALYZE,
    PERMISSIONS.DOCUMENTS_GENERATE, PERMISSIONS.CHAT_USE, PERMISSIONS.PROPOSALS_RESOLVE,
    PERMISSIONS.ACCOUNT_MANAGE, PERMISSIONS.SYSTEM_READ,
  ]),
  [ROLES.OPERATOR]: new Set([
    PERMISSIONS.CASES_READ, PERMISSIONS.CASES_WRITE, PERMISSIONS.DOCUMENTS_READ, PERMISSIONS.DOCUMENTS_WRITE,
    PERMISSIONS.DOCUMENTS_ANALYZE, PERMISSIONS.DOCUMENTS_GENERATE, PERMISSIONS.CHAT_USE,
    PERMISSIONS.PROPOSALS_RESOLVE, PERMISSIONS.ACCOUNT_MANAGE, PERMISSIONS.SYSTEM_READ,
  ]),
  [ROLES.CONSULTATION]: new Set([PERMISSIONS.CASES_READ, PERMISSIONS.DOCUMENTS_READ, PERMISSIONS.CHAT_USE, PERMISSIONS.SYSTEM_READ]),
});

const ROLE_ALIASES = Object.freeze({ admin: ROLES.ADMIN, editor: ROLES.OPERATOR, viewer: ROLES.CONSULTATION });

const DEFAULT_USERNAME = 'admin';

function legacyHash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

/** Hashes new passwords with a per-password salt. Legacy SHA-256 hashes remain verifiable for migration. */
export function hashPassword(value) {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.scryptSync(String(value), salt, 64, { N: 16_384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${digest}`;
}

function timingSafeEqualText(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function matchesHash(password, stored) {
  if (!stored) return false;
  const value = String(stored);
  if (value.startsWith('scrypt$')) {
    const [, salt, expected] = value.split('$');
    if (!salt || !expected) return false;
    const actual = crypto.scryptSync(String(password), salt, 64, { N: 16_384, r: 8, p: 1 }).toString('hex');
    return timingSafeEqualText(actual, expected);
  }
  const expected = value.startsWith('legacy$') ? value.slice('legacy$'.length) : value;
  return timingSafeEqualText(legacyHash(password), expected);
}

async function configuredPasswordHash() {
  const settingRows = await query("SELECT value FROM app_settings WHERE key='password_hash'");
  return settingRows[0]?.value || process.env.APP_PASSWORD_HASH || '';
}

async function ensureDefaultUser() {
  const existing = (await query('SELECT * FROM app_users WHERE username=?', [DEFAULT_USERNAME]))[0];
  if (existing) return existing;
  const configured = await configuredPasswordHash();
  const passwordHash = configured || (process.env.NODE_ENV !== 'production' ? hashPassword('demo') : null);
  if (!passwordHash) throw new Error('APP_PASSWORD_HASH_NOT_CONFIGURED');
  const timestamp = now();
  const user = { id: id(), username: DEFAULT_USERNAME, display_name: 'Administrador PASE', role: ROLES.ADMIN, password_hash: passwordHash, active: 1 };
  await exec(
    'INSERT INTO app_users(id,username,display_name,role,password_hash,active,last_login_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
    [user.id, user.username, user.display_name, user.role, user.password_hash, user.active, null, timestamp, timestamp],
  );
  return { ...user, last_login_at: null, created_at: timestamp, updated_at: timestamp };
}

function publicUser(user) {
  if (!user) return null;
  const role = ROLE_ALIASES[user.role] || user.role;
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name || user.displayName,
    role,
    permissions: [...(ROLE_PERMISSIONS[role] || [])],
    active: Boolean(user.active),
  };
}

export function hasPermission(user, permission) {
  if (!permission) return true;
  const role = ROLE_ALIASES[user?.role] || user?.role;
  return Boolean(ROLE_PERMISSIONS[role]?.has(permission));
}

export function isValidRole(role) {
  return Boolean(ROLE_PERMISSIONS[ROLE_ALIASES[role] || role]);
}

export function normalizeRole(role) {
  return ROLE_ALIASES[role] || (isValidRole(role) ? role : ROLES.CONSULTATION);
}

export async function passwordMatches(password, user) {
  // Each account is verified against its own stored hash. The initial admin
  // account may have been bootstrapped from APP_PASSWORD_HASH, but that hash
  // is copied into the user record and must not become a global password for
  // subsequently created accounts.
  if (user?.password_hash) return matchesHash(password, user.password_hash);
  return process.env.NODE_ENV !== 'production' && password === 'demo';
}

export async function authenticateUser(username = DEFAULT_USERNAME, password = '') {
  const normalizedUsername = String(username || DEFAULT_USERNAME).trim().toLowerCase() || DEFAULT_USERNAME;
  const user = normalizedUsername === DEFAULT_USERNAME
    ? await ensureDefaultUser()
    : (await query('SELECT * FROM app_users WHERE username=?', [normalizedUsername]))[0];
  if (!user || !user.active || !(await passwordMatches(password, user))) return null;
  await exec('UPDATE app_users SET last_login_at=?,updated_at=? WHERE id=?', [now(), now(), user.id]);
  return publicUser(user);
}

export async function createSession(user = null, { ip = null, userAgent = null, rememberMe = false } = {}) {
  const resolvedUser = user?.id ? user : publicUser(await ensureDefaultUser());
  const ttl = rememberMe ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
  const value = createSessionValue(ttl);
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const timestamp = now();
  await exec(
    'INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,last_seen_at,revoked_at,ip,user_agent) VALUES(?,?,?,?,?,?,?,?,?)',
    [id(), resolvedUser.id, hashSessionToken(value), new Date(Date.now() + ttl).toISOString(), timestamp, timestamp, null, ip, userAgent],
  );
  (await cookies()).set(SESSION_COOKIE, value, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: ttl / 1000, priority: 'high', path: '/' });
  (await cookies()).set(CSRF_COOKIE, csrfToken, { httpOnly: false, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: ttl / 1000, priority: 'high', path: '/' });
  return resolvedUser;
}

export async function getSession() {
  const raw = (await cookies()).get(SESSION_COOKIE)?.value;
  const parsed = parseSessionValue(raw);
  if (!parsed) return null;
  const row = (await query(
    `SELECT s.*,u.username,u.display_name,u.role,u.active FROM auth_sessions s
     JOIN app_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL LIMIT 1`,
    [hashSessionToken(raw)],
  ))[0];
  if (!row || !row.active || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row?.id) await exec('UPDATE auth_sessions SET revoked_at=? WHERE id=?', [now(), row.id]);
    return null;
  }
  if (!row.last_seen_at || Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
    await exec('UPDATE auth_sessions SET last_seen_at=? WHERE id=?', [now(), row.id]);
  }
  return { id: row.id, user: publicUser(row), expiresAt: row.expires_at };
}

export async function clearSession() {
  const raw = (await cookies()).get(SESSION_COOKIE)?.value;
  if (raw) await exec('UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL', [now(), hashSessionToken(raw)]);
  (await cookies()).delete(SESSION_COOKIE);
  (await cookies()).delete(CSRF_COOKIE);
}

export async function isAuthenticated() { return Boolean(await getSession()); }

export async function requireAuth(permission = null) {
  const session = await getSession();
  if (!session) throw new Error('UNAUTHORIZED');
  if (permission && !hasPermission(session.user, permission)) throw new Error('FORBIDDEN');
  return session;
}

export function authStatus(error) {
  const code = error?.message || error?.code;
  return code === 'UNAUTHORIZED' ? 401 : code === 'FORBIDDEN' ? 403 : 500;
}

export async function canLogin(ip = 'unknown') {
  const since = new Date(Date.now() - 60_000).toISOString();
  await exec('DELETE FROM login_attempts WHERE created_at < ?', [new Date(Date.now() - 86_400_000).toISOString()]);
  const rows = await query('SELECT COUNT(*) AS count FROM login_attempts WHERE ip = ? AND created_at > ?', [ip, since]);
  return Number(rows[0]?.count || 0) < 10;
}

export async function recordLoginAttempt(ip) {
  await exec('INSERT INTO login_attempts (id, ip, created_at) VALUES (?, ?, ?)', [id(), ip, now()]);
}
