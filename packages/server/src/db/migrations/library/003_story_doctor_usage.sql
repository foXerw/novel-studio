-- M7 library.db schema: rebuild `usage_ledger` to admit the `story_doctor`
-- feature (docs/02-data-model.md §2, §10.5).
--
-- The rebuild preserves every column, default, constraint, and existing row;
-- `usage_ledger` has no indexes in v1-v3.

CREATE TABLE usage_ledger_new (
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
      'story_doctor',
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

INSERT INTO usage_ledger_new (
  id, project_id, feature, provider_id, model, input_tokens, output_tokens,
  cached_tokens, cost_estimate, created_at
)
SELECT
  id, project_id, feature, provider_id, model, input_tokens, output_tokens,
  cached_tokens, cost_estimate, created_at
FROM usage_ledger;

DROP TABLE usage_ledger;
ALTER TABLE usage_ledger_new RENAME TO usage_ledger;
