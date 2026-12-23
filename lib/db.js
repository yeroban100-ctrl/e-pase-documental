import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const url = process.env.TURSO_DATABASE_URL || 'file:./data/dev.db';
if (url.startsWith('file:')) fs.mkdirSync('./data', { recursive: true });
export const db = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
// Drizzle is exposed for typed repository modules; low-level SQL below keeps
// migrations and FTS5 definitions portable between local SQLite and Turso.
export const orm = drizzle(db);

let ready;
export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await db.execute('PRAGMA foreign_keys = ON');
      await db.batch([
      { sql: `CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, blob_url TEXT, storage_kind TEXT NOT NULL DEFAULT 'blob', blob_data TEXT, status TEXT NOT NULL DEFAULT 'uploaded', page_count INTEGER, created_at TEXT NOT NULL, FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE CASCADE)` },
      { sql: `CREATE TABLE IF NOT EXISTS document_pages (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, page_number INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '', visual_used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(document_id, page_number), FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE)` },
      { sql: `CREATE TABLE IF NOT EXISTS document_chunks (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, page_number INTEGER NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE)` },
      { sql: `CREATE VIRTUAL TABLE IF NOT EXISTS document_chunks_fts USING fts5(content, content='document_chunks', content_rowid='rowid')` },
      { sql: `CREATE TRIGGER IF NOT EXISTS document_chunks_ai AFTER INSERT ON document_chunks BEGIN INSERT INTO document_chunks_fts(rowid,content) VALUES (new.rowid,new.content); END` },
      { sql: `CREATE TRIGGER IF NOT EXISTS document_chunks_ad AFTER DELETE ON document_chunks BEGIN INSERT INTO document_chunks_fts(document_chunks_fts,rowid,content) VALUES ('delete',old.rowid,old.content); END` },
      { sql: `CREATE TRIGGER IF NOT EXISTS document_chunks_au AFTER UPDATE ON document_chunks BEGIN INSERT INTO document_chunks_fts(document_chunks_fts,rowid,content) VALUES ('delete',old.rowid,old.content); INSERT INTO document_chunks_fts(rowid,content) VALUES (new.rowid,new.content); END` },
      { sql: `CREATE TABLE IF NOT EXISTS analysis_runs (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, status TEXT NOT NULL, next_page INTEGER NOT NULL DEFAULT 1, processed_pages INTEGER NOT NULL DEFAULT 0, error TEXT, model TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, metadata TEXT, created_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS canvas_fields (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, field_key TEXT NOT NULL, label TEXT NOT NULL, field_type TEXT NOT NULL DEFAULT 'text', value_json TEXT, confidence REAL, sources_json TEXT NOT NULL DEFAULT '[]', sort_order INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, UNIQUE(case_id, field_key))` },
      { sql: `CREATE TABLE IF NOT EXISTS agent_proposals (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, resolved_at TEXT)` },
      { sql: `CREATE TABLE IF NOT EXISTS login_attempts (id TEXT PRIMARY KEY, ip TEXT, created_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS app_users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin', password_hash TEXT, active INTEGER NOT NULL DEFAULT 1, last_login_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, revoked_at TEXT, ip TEXT, user_agent TEXT, FOREIGN KEY(user_id) REFERENCES app_users(id) ON DELETE CASCADE)` },
      { sql: `CREATE TABLE IF NOT EXISTS generated_documents (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, document_type TEXT NOT NULL, filename TEXT NOT NULL, field_snapshot_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)` },
      { sql: `CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, actor TEXT NOT NULL DEFAULT 'Usuario autenticado', action TEXT NOT NULL, entity_type TEXT NOT NULL DEFAULT 'case', entity_id TEXT, summary TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE CASCADE)` },
      { sql: `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', priority INTEGER NOT NULL DEFAULT 100, case_id TEXT, document_id TEXT, created_by TEXT, payload_json TEXT NOT NULL DEFAULT '{}', result_json TEXT NOT NULL DEFAULT '{}', progress_current INTEGER NOT NULL DEFAULT 0, progress_total INTEGER NOT NULL DEFAULT 0, current_stage TEXT, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 3, available_at TEXT NOT NULL, locked_at TEXT, locked_by TEXT, heartbeat_at TEXT, idempotency_key TEXT, error_code TEXT, error_message TEXT, created_at TEXT NOT NULL, started_at TEXT, completed_at TEXT, canceled_at TEXT, FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE CASCADE, FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE)` },
      { sql: `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)` },
      ]);
      await runMigrations();
    })().catch((error) => { ready = undefined; throw error; });
  }
  return ready;
}

const migrations = [
  {
    version: '0001_integrity',
    statements: [
      `DELETE FROM messages WHERE case_id NOT IN (SELECT id FROM cases)`,
      `DELETE FROM canvas_fields WHERE case_id NOT IN (SELECT id FROM cases)`,
      `DELETE FROM agent_proposals WHERE case_id NOT IN (SELECT id FROM cases)`,
      `DELETE FROM analysis_runs WHERE document_id NOT IN (SELECT id FROM documents)`,
      `DELETE FROM document_pages WHERE document_id NOT IN (SELECT id FROM documents)`,
      `DELETE FROM document_chunks WHERE document_id NOT IN (SELECT id FROM documents)`,
      `DELETE FROM document_chunks WHERE rowid NOT IN (SELECT MIN(rowid) FROM document_chunks GROUP BY document_id, page_number)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS document_chunks_document_page_uq ON document_chunks(document_id, page_number)`,
      `CREATE INDEX IF NOT EXISTS documents_case_idx ON documents(case_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS messages_case_idx ON messages(case_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS fields_case_idx ON canvas_fields(case_id, sort_order)`,
      `CREATE INDEX IF NOT EXISTS proposals_case_idx ON agent_proposals(case_id, status, created_at)`,
      `CREATE INDEX IF NOT EXISTS runs_document_idx ON analysis_runs(document_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS audit_events_case_idx ON audit_events(case_id, created_at DESC)`,
    ],
  },
  {
    version: '0002_completed_case_status',
    statements: [
      `UPDATE cases SET status='completed' WHERE status='archived'`,
    ],
  },
  {
    version: '0003_case_title_mode',
    statements: [
      `ALTER TABLE cases ADD COLUMN title_mode TEXT NOT NULL DEFAULT 'automatic'`,
      `UPDATE cases SET title_mode='manual' WHERE title NOT LIKE 'Nuevo expediente' AND title NOT LIKE 'Exp. N.º %' AND title NOT LIKE 'WhatsApp Image %' AND title NOT LIKE 'IMG-%' AND title NOT LIKE 'image %' AND title NOT LIKE 'Papeleta %'`,
    ],
  },
  {
    version: '0004_audit_events',
    statements: [
      `CREATE INDEX IF NOT EXISTS audit_events_action_idx ON audit_events(case_id, action, created_at DESC)`,
    ],
  },
  {
    version: '0005_generated_document_artifacts',
    statements: [
      `ALTER TABLE generated_documents ADD COLUMN format TEXT NOT NULL DEFAULT 'docx'`,
      `ALTER TABLE generated_documents ADD COLUMN mime_type TEXT NOT NULL DEFAULT 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'`,
      `ALTER TABLE generated_documents ADD COLUMN size INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE generated_documents ADD COLUMN storage_kind TEXT NOT NULL DEFAULT 'sqlite'`,
      `ALTER TABLE generated_documents ADD COLUMN blob_url TEXT`,
      `ALTER TABLE generated_documents ADD COLUMN blob_data TEXT`,
      `ALTER TABLE generated_documents ADD COLUMN sha256 TEXT`,
      `ALTER TABLE generated_documents ADD COLUMN source_sha256 TEXT`,
      `CREATE INDEX IF NOT EXISTS generated_documents_artifact_idx ON generated_documents(case_id, document_type, format, source_sha256, created_at DESC)`,
    ],
  },
  {
    version: '0006_auth_access_control',
    statements: [
      `CREATE UNIQUE INDEX IF NOT EXISTS auth_sessions_token_idx ON auth_sessions(token_hash)`,
      `CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id, revoked_at, expires_at)`,
      `CREATE INDEX IF NOT EXISTS app_users_role_idx ON app_users(role, active)`,
      `DELETE FROM auth_sessions WHERE expires_at < datetime('now')`,
    ],
  },
  {
    version: '0007_canonical_roles',
    statements: [
      `UPDATE app_users SET role='administrator' WHERE role='admin'`,
      `UPDATE app_users SET role='operator' WHERE role='editor'`,
      `UPDATE app_users SET role='consultation' WHERE role='viewer'`,
    ],
  },
  {
    version: '0008_async_jobs',
    statements: [
      `CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs(status, priority, available_at, created_at)`,
      `CREATE INDEX IF NOT EXISTS jobs_case_idx ON jobs(case_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS jobs_document_idx ON jobs(document_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS jobs_created_by_idx ON jobs(created_by, created_at DESC)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS jobs_idempotency_idx ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL`,
    ],
  },
  {
    version: '0009_document_updated_at',
    statements: [
      `ALTER TABLE documents ADD COLUMN updated_at TEXT`,
      `UPDATE documents SET updated_at=COALESCE(updated_at,created_at) WHERE updated_at IS NULL`,
      `CREATE INDEX IF NOT EXISTS documents_updated_idx ON documents(updated_at DESC)`,
    ],
  },
  {
    version: '0010_adaptive_ocr_observability',
    statements: [
      `ALTER TABLE analysis_runs ADD COLUMN pipeline_version TEXT`,
      `ALTER TABLE analysis_runs ADD COLUMN source_sha256 TEXT`,
      `ALTER TABLE analysis_runs ADD COLUMN strategy_json TEXT NOT NULL DEFAULT '{}'`,
      `ALTER TABLE analysis_runs ADD COLUMN metrics_json TEXT NOT NULL DEFAULT '{}'`,
      `ALTER TABLE analysis_runs ADD COLUMN warnings_json TEXT NOT NULL DEFAULT '[]'`,
      `CREATE INDEX IF NOT EXISTS runs_document_pipeline_idx ON analysis_runs(document_id, pipeline_version, created_at DESC)`,
    ],
  },
];

export async function runMigrations() {
  for (const migration of migrations) {
    const existing = await db.execute({
      sql: 'SELECT version FROM schema_migrations WHERE version=?',
      args: [migration.version],
    });
    if (existing.rows.length) continue;
    await db.batch([
      ...migration.statements.map((sql) => ({ sql })),
      { sql: 'INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)', args: [migration.version, now()] },
    ], 'write');
  }
}

export const now = () => new Date().toISOString();
export const id = () => randomUUID();
export const json = (value, fallback) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };

export async function query(sql, args = []) {
  await ensureSchema();
  const result = await db.execute({ sql, args });
  return result.rows;
}

export async function exec(sql, args = []) {
  await ensureSchema();
  return db.execute({ sql, args });
}

export async function batch(statements) {
  await ensureSchema();
  return db.batch(statements, 'write');
}
