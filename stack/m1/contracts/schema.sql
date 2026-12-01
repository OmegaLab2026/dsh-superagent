-- M1 schema（SQLite, schema 1）
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trigger (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS disposition (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS thread (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ticket (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  open INTEGER GENERATED ALWAYS AS (json_extract(value, '$.ended') IS NULL) VIRTUAL
);
CREATE TABLE IF NOT EXISTS decision (
  id TEXT PRIMARY KEY,
  thread TEXT NOT NULL,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assignment (
  id TEXT PRIMARY KEY,
  ticket TEXT NOT NULL,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS effect (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  seq INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  due INTEGER NOT NULL,
  PRIMARY KEY (kind, key)
);
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ticket_open ON ticket(open);
CREATE INDEX IF NOT EXISTS decision_thread ON decision(thread);
CREATE INDEX IF NOT EXISTS assignment_ticket ON assignment(ticket);
CREATE INDEX IF NOT EXISTS effect_due ON effect(due, seq);
CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status);
