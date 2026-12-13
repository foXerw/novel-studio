-- M3 project.db schema: consistency ledger, extraction candidates, review runs
-- (docs/02-data-model.md §4.3, §4.4, §4.6, §4.7, with the M3 decisions below).
--
-- M3 decisions:
--   * chapter_revisions gains analysis_status/analysis_error via forward-only
--     ALTER TABLE so existing revisions keep their rows (`none` default).
--   * facts are append-only; fact_dependencies, fact_corrections, and
--     fact_overrides are M4+ and intentionally absent.
--   * fact_candidates carries a `kind` discriminator plus a generic payload;
--     facts/events/knowledge/foreshadows materialize only at Canon commit.
--   * review_runs.layer covers L0-L3, but M3 only writes L0 runs.
--   * scenes/arcs do not exist yet, so scene_id columns stay plain TEXT.

ALTER TABLE chapter_revisions ADD COLUMN analysis_status TEXT NOT NULL DEFAULT 'none'
  CHECK (analysis_status IN ('none', 'running', 'ready', 'stale', 'error'));
ALTER TABLE chapter_revisions ADD COLUMN analysis_error TEXT;

CREATE TABLE facts (
  id TEXT PRIMARY KEY,
  subject_id TEXT REFERENCES entities (id),
  predicate TEXT NOT NULL CHECK (
    predicate IN (
      'has_ability', 'owns', 'located_at', 'alive', 'status', 'relation',
      'knows', 'member_of', 'goal', 'condition', 'uses_ability', 'uses_item'
    )
  ),
  object_id TEXT REFERENCES entities (id),
  value_json TEXT,
  valid_from_tick INTEGER,
  valid_to_tick INTEGER,
  time_precision TEXT NOT NULL DEFAULT 'unknown' CHECK (
    time_precision IN ('exact', 'approx', 'unknown')
  ),
  revealed_in_chapter_id TEXT,
  revealed_in_order INTEGER,
  asserted_in_chapter_id TEXT,
  source_revision_id TEXT REFERENCES chapter_revisions (id),
  source_quote TEXT,
  narrative_mode TEXT NOT NULL DEFAULT 'reality' CHECK (
    narrative_mode IN (
      'reality', 'flashback', 'dream', 'vision', 'hypothetical',
      'in_world_fiction', 'unreliable'
    )
  ),
  truth_status TEXT NOT NULL DEFAULT 'true' CHECK (
    truth_status IN ('true', 'claim', 'belief', 'unknown', 'contradicted')
  ),
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'superseded', 'retconned')
  ),
  superseded_by_id TEXT REFERENCES facts (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_facts_subject_predicate_status
  ON facts (subject_id, predicate, status);
CREATE INDEX idx_facts_object_predicate_status
  ON facts (object_id, predicate, status);
CREATE INDEX idx_facts_validity ON facts (valid_from_tick, valid_to_tick);
CREATE INDEX idx_facts_revealed_in_order ON facts (revealed_in_order);
CREATE INDEX idx_facts_asserted_in_chapter_id ON facts (asserted_in_chapter_id);
CREATE INDEX idx_facts_status_truth_status ON facts (status, truth_status);

CREATE TABLE fact_reveals (
  id TEXT PRIMARY KEY,
  fact_id TEXT NOT NULL REFERENCES facts (id),
  chapter_id TEXT NOT NULL REFERENCES chapters (id),
  "order" INTEGER NOT NULL,
  truth_status TEXT NOT NULL CHECK (
    truth_status IN ('true', 'claim', 'belief', 'unknown', 'contradicted')
  ),
  narrative_mode TEXT NOT NULL CHECK (
    narrative_mode IN (
      'reality', 'flashback', 'dream', 'vision', 'hypothetical',
      'in_world_fiction', 'unreliable'
    )
  ),
  note TEXT,
  source_revision_id TEXT REFERENCES chapter_revisions (id),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_fact_reveals_fact_order ON fact_reveals (fact_id, "order");
CREATE INDEX idx_fact_reveals_fact_id ON fact_reveals (fact_id);
CREATE INDEX idx_fact_reveals_order ON fact_reveals ("order");

CREATE TABLE knowledge (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES entities (id),
  target_type TEXT NOT NULL CHECK (
    target_type IN ('fact', 'event', 'entity', 'secret', 'plan', 'other')
  ),
  target_id TEXT,
  proposition_text TEXT,
  learned_at_tick INTEGER,
  learned_in_chapter_id TEXT,
  learned_in_order INTEGER,
  status TEXT NOT NULL CHECK (
    status IN ('knows', 'forgets', 'false_belief', 'suspects')
  ),
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  source_revision_id TEXT,
  source_quote TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_knowledge_character_id ON knowledge (character_id);
CREATE INDEX idx_knowledge_target ON knowledge (target_type, target_id);
CREATE INDEX idx_knowledge_learned_in_order ON knowledge (learned_in_order);
CREATE INDEX idx_knowledge_status ON knowledge (status);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL,
  revision_id TEXT,
  scene_id TEXT,
  order_in_chapter INTEGER,
  story_tick INTEGER,
  story_time_label TEXT,
  title TEXT NOT NULL,
  description TEXT,
  participant_ids_json TEXT,
  location_id TEXT,
  pov_entity_id TEXT,
  narrative_mode TEXT NOT NULL DEFAULT 'reality' CHECK (
    narrative_mode IN (
      'reality', 'flashback', 'dream', 'vision', 'hypothetical',
      'in_world_fiction', 'unreliable'
    )
  ),
  truth_status TEXT NOT NULL DEFAULT 'true' CHECK (
    truth_status IN ('true', 'claim', 'belief', 'unknown', 'contradicted')
  ),
  consequences_fact_ids_json TEXT,
  source_quote TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_events_chapter_id ON events (chapter_id);
CREATE INDEX idx_events_story_tick ON events (story_tick);
CREATE INDEX idx_events_scene_id ON events (scene_id);

CREATE TABLE foreshadows (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  planted_chapter_id TEXT REFERENCES chapters (id),
  planted_scene_id TEXT,
  planned_payoff_chapter_id TEXT,
  due_by_chapter_id TEXT,
  resolved_chapter_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'resolved', 'abandoned')
  ),
  importance TEXT NOT NULL DEFAULT 'medium' CHECK (
    importance IN ('low', 'medium', 'high')
  ),
  related_entity_ids_json TEXT,
  setup_quote TEXT,
  payoff_quote TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_foreshadows_status ON foreshadows (status);
CREATE INDEX idx_foreshadows_planted_chapter_id ON foreshadows (planted_chapter_id);
CREATE INDEX idx_foreshadows_planned_payoff_chapter_id
  ON foreshadows (planned_payoff_chapter_id);
CREATE INDEX idx_foreshadows_due_by_chapter_id ON foreshadows (due_by_chapter_id);

CREATE TABLE foreshadow_links (
  id TEXT PRIMARY KEY,
  foreshadow_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  scene_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('plant', 'mention', 'payoff')),
  quote TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE extraction_runs (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  model TEXT,
  prompt_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (
    status IN ('running', 'done', 'error', 'cancelled')
  ),
  stats_json TEXT,
  started_at TEXT,
  finished_at TEXT,
  error TEXT
);

CREATE INDEX idx_extraction_runs_chapter_revision
  ON extraction_runs (chapter_id, revision_id);

CREATE TABLE fact_candidates (
  id TEXT PRIMARY KEY,
  extraction_run_id TEXT NOT NULL REFERENCES extraction_runs (id),
  chapter_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fact', 'event', 'knowledge', 'foreshadow')),
  payload_json TEXT NOT NULL,
  confidence REAL CHECK (confidence >= 0 AND confidence <= 1),
  source_quote TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'accepted', 'rejected', 'merged')
  ),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE review_runs (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('chapter', 'volume', 'arc', 'book')),
  target_id TEXT NOT NULL,
  revision_id TEXT,
  layer TEXT NOT NULL CHECK (layer IN ('L0', 'L1', 'L2', 'L3')),
  preset TEXT CHECK (preset IS NULL OR preset IN ('fast', 'standard', 'deep')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'running', 'done', 'error', 'cancelled')
  ),
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_estimate REAL,
  started_at TEXT,
  finished_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_review_runs_target_id ON review_runs (target_id);
CREATE INDEX idx_review_runs_layer ON review_runs (layer);
CREATE INDEX idx_review_runs_status ON review_runs (status);

CREATE TABLE review_issues (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES review_runs (id),
  severity TEXT NOT NULL CHECK (
    severity IN ('blocker', 'high', 'medium', 'low', 'info')
  ),
  category TEXT NOT NULL CHECK (
    category IN (
      'consistency', 'knowledge', 'timeline', 'foreshadow', 'plan',
      'pacing', 'character', 'prose', 'continuity', 'style', 'safety'
    )
  ),
  title TEXT NOT NULL,
  description TEXT,
  suggestion TEXT,
  anchor_quote TEXT,
  anchor_para_index INTEGER,
  anchor_start INTEGER,
  anchor_end INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'dismissed', 'fixed', 'converted', 'exception')
  ),
  dedup_key TEXT,
  exception_id TEXT,
  target_type TEXT,
  target_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_review_issues_run_id ON review_issues (run_id);
CREATE INDEX idx_review_issues_status ON review_issues (status);
CREATE INDEX idx_review_issues_severity ON review_issues (severity);
CREATE INDEX idx_review_issues_dedup_key ON review_issues (dedup_key);
