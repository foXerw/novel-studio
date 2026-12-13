-- M1 library.db schema (docs/02-data-model.md §2).
-- `schema_migrations` is created by migrate.ts before this file runs.
-- `series`, `editor_sessions`, `templates`, and `exports` are deferred to M2.

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  folder_path TEXT NOT NULL UNIQUE,
  manifest_hash TEXT,
  genre TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'trash')),
  series_id TEXT,
  cover_path TEXT,
  word_count INTEGER NOT NULL DEFAULT 0,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX idx_projects_status ON projects (status);
CREATE INDEX idx_projects_last_opened_at ON projects (last_opened_at);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE ai_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai_compatible', 'anthropic', 'google', 'ollama')),
  base_url TEXT NOT NULL,
  default_model TEXT NOT NULL,
  key_ref TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE usage_ledger (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects (id) ON DELETE SET NULL,
  feature TEXT NOT NULL CHECK (
    feature IN (
      'blueprint',
      'plan',
      'generation',
      'extraction',
      'review_l1',
      'review_l2',
      'review_l3',
      'summary',
      'impact',
      'import',
      'other'
    )
  ),
  provider_id TEXT,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_estimate REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE backups (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN ('auto_open', 'auto_close', 'daily', 'manual', 'pre_migration')
  ),
  schema_version INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
