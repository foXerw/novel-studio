-- One row per attempted model request. No prompt, response body or key.
-- A nullable ledger link distinguishes unknown usage from a reported zero.
CREATE TABLE ai_attempts (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  feature TEXT NOT NULL,
  provider_id TEXT,
  model TEXT NOT NULL,
  kind TEXT NOT NULL,
  outcome TEXT NOT NULL,
  quote REAL,
  held REAL,
  usage_id TEXT REFERENCES usage_ledger(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ai_attempts_month ON ai_attempts(created_at);
