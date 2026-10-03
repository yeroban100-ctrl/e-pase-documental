import crypto from 'node:crypto';

export const SESSION_COOKIE = 'pase_session';
export const CSRF_COOKIE = 'pase_csrf';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;
export const REMEMBERED_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

function sessionSecret() {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && !(process.env.NODE_ENV === 'production' && configured === 'change-me')) return configured;
  return process.env.NODE_ENV === 'production' ? '' : 'local-development-secret';
}

function signature(value) {
  return crypto
    .createHmac('sha256', sessionSecret() || 'invalid-production-secret')
    .update(value)
    .digest('hex');
}

export function createSessionValue(ttl = SESSION_TTL_MS) {
  if (!sessionSecret()) throw new Error('SESSION_SECRET_NOT_CONFIGURED');
  const value = `${crypto.randomBytes(24).toString('hex')}.${Date.now() + ttl}`;
  return `${value}.${signature(value)}`;
}

export function parseSessionValue(raw) {
  if (!raw || !sessionSecret()) return null;
  const parts = raw.split('.');
  if (parts.length !== 3 || !/^\d+$/.test(parts[1]) || Number(parts[1]) < Date.now()) return null;
  const expected = Buffer.from(signature(`${parts[0]}.${parts[1]}`));
  const actual = Buffer.from(parts[2]);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  return { token: raw, expiresAt: Number(parts[1]) };
}

export function verifySessionValue(raw) {
  return Boolean(parseSessionValue(raw));
}

export function hashSessionToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}
