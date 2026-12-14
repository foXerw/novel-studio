-- M5 project.db schema: revision change sets, deterministic impact analysis,
-- fact dependencies, scoped consistency exceptions, and persistent fact overrides
-- (docs/02-data-model.md §4.4, §4.7, with the M5 decisions below).
--
-- M5 decisions:
--   * All six tables are new and forward-only; v1-v5 rows are untouched and
--     there are no ALTERs in this migration.
--   * fact_dependencies mirrors §4.4; rebuildRuleDependencies replaces only
--     `source='rule'` edges, keeping extracted/manual edges.
--   * impact_items extends §4.7 with resolution_reason/resolved_at so applied,
--     dismissed, and exception outcomes are durable; auto_fixable is 0/1.
--   * consistency_exceptions stores scoped, revocable L0 blocker exceptions;
--     review_issues.exception_id links active exceptions to issues.
--   * fact_overrides stores chapter/project/revision-scoped extraction
--     corrections (suppress/assert/replace) with their JSON payload.
--   * Bible/plan/anchor impact tables stay deferred to M6.

CREATE TABLE fact_dependencies (
  id TEXT PRIMARY KEY,
  from_fact_id TEXT NOT NULL,
  to_fact_id TEXT NOT NULL,
  relation TEXT NOT NULL CHECK (
    relation IN ('requires', 'produces', 'contradicts', 'pays_off', 'knows', 'about', 'reveals')
  ),
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  source TEXT NOT NULL CHECK (source IN ('rule', 'extraction', 'manual')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'uncertain', 'stale')
  ),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_fact_dependencies_edge
  ON fact_dependencies (from_fact_id, to_fact_id, relation);
CREATE INDEX idx_fact_dependencies_from_fact_id ON fact_dependencies (from_fact_id);
CREATE INDEX idx_fact_dependencies_to_fact_id ON fact_dependencies (to_fact_id);

CREATE TABLE change_sets (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (
    scope IN ('chapter', 'bible', 'plan', 'anchor', 'fact')
  ),
  target_id TEXT NOT NULL,
  base_revision_id TEXT,
  new_revision_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'analyzing', 'ready', 'applying', 'applied', 'dismissed')
  ),
  summary TEXT,
  created_at TEXT NOT NULL,
  applied_at TEXT
);

CREATE TABLE impact_items (
  id TEXT PRIMARY KEY,
  change_set_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (
    target_type IN ('fact', 'chapter', 'foreshadow', 'plan', 'review_issue', 'entity')
  ),
  target_id TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (
    severity IN ('blocker', 'high', 'medium', 'low')
  ),
  reason TEXT NOT NULL,
  suggested_fix TEXT,
  auto_fixable INTEGER NOT NULL DEFAULT 0 CHECK (auto_fixable IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'applied', 'dismissed', 'exception')
  ),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolution_reason TEXT,
  resolved_at TEXT
);

CREATE INDEX idx_impact_items_change_set_id ON impact_items (change_set_id);
CREATE INDEX idx_impact_items_status ON impact_items (status);
CREATE INDEX idx_impact_items_target ON impact_items (target_type, target_id);

CREATE TABLE impact_evidence (
  id TEXT PRIMARY KEY,
  impact_item_id TEXT NOT NULL,
  evidence_type TEXT NOT NULL CHECK (
    evidence_type IN ('fact', 'chapter', 'quote')
  ),
  evidence_id TEXT,
  quote TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_impact_evidence_impact_item_id ON impact_evidence (impact_item_id);

CREATE TABLE consistency_exceptions (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (
    target_type IN ('fact', 'issue', 'chapter')
  ),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (
    scope IN ('chapter', 'volume', 'arc', 'book')
  ),
  created_by TEXT NOT NULL DEFAULT 'user' CHECK (created_by IN ('user')),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX idx_consistency_exceptions_target
  ON consistency_exceptions (target_type, target_id);
CREATE INDEX idx_consistency_exceptions_revoked_at ON consistency_exceptions (revoked_at);

CREATE TABLE fact_overrides (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL,
  revision_id TEXT,
  target_fact_id TEXT,
  match_key TEXT NOT NULL,
  action TEXT NOT NULL CHECK (
    action IN ('suppress', 'assert', 'replace')
  ),
  payload_json TEXT,
  scope TEXT NOT NULL CHECK (
    scope IN ('revision', 'chapter', 'project')
  ),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'revoked')
  ),
  created_by TEXT NOT NULL CHECK (created_by IN ('user', 'ai')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_fact_overrides_chapter_id ON fact_overrides (chapter_id);
CREATE INDEX idx_fact_overrides_status ON fact_overrides (status);
CREATE INDEX idx_fact_overrides_match_key ON fact_overrides (match_key);
