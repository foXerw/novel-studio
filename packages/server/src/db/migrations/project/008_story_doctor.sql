-- M7 project.db schema: Story Doctor runs/proposals and a rebuilt jobs type
-- CHECK admitting `story_doctor` (docs/02-data-model.md §4.6, §4.12).
--
-- M7 decisions:
--   * `story_doctor_runs` and `fact_corrections` are new and forward-only.
--   * `fact_corrections.payload_json` stores `{}` for suppress,
--     `{"patch":{...}}` for replace, and `{"assertion":{...}}` for assert as raw
--     JSON text (repository contract).
--   * `jobs` is rebuilt in place to add `'story_doctor'` to its `type` CHECK,
--     preserving every column, default, constraint, row, and index.

CREATE TABLE story_doctor_runs (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  interpretation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('proposed', 'applied', 'rejected', 'undone')
  ),
  model TEXT,
  prompt_version_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX idx_story_doctor_runs_created_at ON story_doctor_runs (created_at);

CREATE TABLE fact_corrections (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES story_doctor_runs (id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (
    action IN ('suppress', 'replace', 'assert')
  ),
  fact_id TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL,
  explanation TEXT NOT NULL,
  confidence REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (
    status IN ('proposed', 'applied', 'rejected', 'undone')
  ),
  override_id TEXT,
  change_set_id TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX idx_fact_corrections_run_id ON fact_corrections (run_id);
CREATE INDEX idx_fact_corrections_status ON fact_corrections (status);

CREATE TABLE jobs_new (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN (
      'blueprint', 'plan', 'generation', 'extraction', 'review',
      'impact', 'summary', 'import', 'export', 'story_doctor'
    )
  ),
  target_type TEXT,
  target_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'running', 'paused', 'done', 'error', 'cancelled')
  ),
  priority INTEGER NOT NULL DEFAULT 0,
  progress REAL NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
  input_json TEXT,
  output_json TEXT,
  model TEXT,
  prompt_version_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_estimate REAL,
  error TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

INSERT INTO jobs_new (
  id, type, target_type, target_id, status, priority, progress, input_json,
  output_json, model, prompt_version_id, input_tokens, output_tokens,
  cost_estimate, error, cancel_requested, created_at, started_at, finished_at
)
SELECT
  id, type, target_type, target_id, status, priority, progress, input_json,
  output_json, model, prompt_version_id, input_tokens, output_tokens,
  cost_estimate, error, cancel_requested, created_at, started_at, finished_at
FROM jobs;

DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;

CREATE INDEX idx_jobs_status ON jobs (status);
CREATE INDEX idx_jobs_type ON jobs (type);
CREATE INDEX idx_jobs_created_at ON jobs (created_at);
