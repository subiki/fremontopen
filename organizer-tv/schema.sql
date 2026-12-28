PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS organizers (
 id TEXT PRIMARY KEY, subject TEXT NOT NULL UNIQUE, display TEXT NOT NULL UNIQUE,
 credentials TEXT, connected INTEGER NOT NULL DEFAULT 0,
 events TEXT NOT NULL DEFAULT '[]', selected TEXT, settings TEXT NOT NULL DEFAULT '{}',
 auto INTEGER NOT NULL DEFAULT 0, next_due INTEGER NOT NULL DEFAULT 0,
 lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'waiting'
);
CREATE TABLE IF NOT EXISTS oauth_states (
 state TEXT PRIMARY KEY, browser TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES organizers(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
 tenant TEXT NOT NULL REFERENCES organizers(id), event TEXT NOT NULL, payload TEXT NOT NULL,
 updated INTEGER NOT NULL, PRIMARY KEY(tenant,event)
);
CREATE TABLE IF NOT EXISTS usage (
 tenant TEXT NOT NULL, month TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(tenant,month)
);
CREATE INDEX IF NOT EXISTS due_idx ON organizers(auto,connected,next_due);
CREATE INDEX IF NOT EXISTS session_tenant_idx ON sessions(tenant);
