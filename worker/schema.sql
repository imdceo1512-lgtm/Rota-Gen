-- Multi-Team Shift Rota Generator — Cloudflare D1 Schema

CREATE TABLE IF NOT EXISTS rota_app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rota_teams (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  locations TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rota_roster (
  team_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  role TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (team_id, id)
);

CREATE TABLE IF NOT EXISTS rota_months (
  team_id TEXT NOT NULL,
  month_key TEXT NOT NULL,
  year INTEGER NOT NULL,
  month_index INTEGER NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 0,
  first_published_at TEXT,
  first_published_by TEXT,
  published_at TEXT,
  published_by TEXT,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (team_id, month_key)
);

CREATE TABLE IF NOT EXISTS rota_users (
  id TEXT PRIMARY KEY,
  team_id TEXT,
  name TEXT NOT NULL COLLATE NOCASE,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'editor')),
  member_id TEXT,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (team_id, name)
);

CREATE TABLE IF NOT EXISTS rota_access_requests (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  member_id TEXT,
  name TEXT NOT NULL,
  desired_pin_hash TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_at TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS rota_audit_log (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_role TEXT,
  month_key TEXT NOT NULL,
  action TEXT NOT NULL,
  category TEXT,
  is_post_publish INTEGER NOT NULL DEFAULT 0,
  details TEXT
);

CREATE INDEX IF NOT EXISTS idx_rota_months_pub ON rota_months (team_id, is_published, month_key);
CREATE INDEX IF NOT EXISTS idx_rota_requests_status ON rota_access_requests (team_id, status, requested_at);
CREATE INDEX IF NOT EXISTS idx_rota_audit_ts ON rota_audit_log (team_id, timestamp DESC);

-- Version snapshots are pruned independently of the authoritative rota and audit log.
CREATE TABLE IF NOT EXISTS rota_month_versions (
  team_id TEXT NOT NULL,
  month_key TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  saved_by TEXT,
  payload TEXT NOT NULL,
  PRIMARY KEY (team_id, month_key, updated_at)
);
