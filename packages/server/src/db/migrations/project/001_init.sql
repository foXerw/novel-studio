-- M1 project.db schema (docs/02-data-model.md §3.2, §4.2, §4.3, §4.8).
-- `schema_migrations` is created by migrate.ts before this file runs.
-- Deferred to M2+: arcs, volumes, chapters, facts, summaries, reviews, change_sets,
-- style_profiles, foreshadows, job_events, and other tables not listed in Task 4.

CREATE TABLE project (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  genre TEXT,
  seed_text TEXT,
  premise TEXT,
  target_length INTEGER,
  language TEXT NOT NULL DEFAULT 'zh-CN',
  permission_mode TEXT NOT NULL DEFAULT 'director' CHECK (
    permission_mode IN ('director', 'auto', 'chapter')
  ),
  review_preset TEXT NOT NULL DEFAULT 'standard' CHECK (
    review_preset IN ('fast', 'standard', 'deep')
  ),
  default_provider_id TEXT,
  ai_settings_json TEXT,
  story_contract_json TEXT,
  planning_horizon_json TEXT,
  style_profile_id TEXT,
  ledger_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE entities (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN (
      'character', 'location', 'faction', 'item', 'ability', 'concept',
      'organization', 'event', 'creature', 'deity', 'other'
    )
  ),
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'deleted')),
  merged_into_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_entities_type ON entities (type);
CREATE INDEX idx_entities_name ON entities (name);
CREATE INDEX idx_entities_status ON entities (status);

CREATE TABLE entity_aliases (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'name' CHECK (
    kind IN ('name', 'nickname', 'title', 'pronoun', 'other')
  ),
  created_at TEXT NOT NULL,
  UNIQUE (entity_id, alias)
);

CREATE INDEX idx_entity_aliases_alias ON entity_aliases (alias);

CREATE TABLE bible_entries (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('trait', 'rule', 'axiom', 'constraint', 'background', 'voice', 'other')
  ),
  title TEXT,
  content TEXT NOT NULL,
  constraint_json TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  supersedes_id TEXT,
  source TEXT NOT NULL DEFAULT 'human' CHECK (source IN ('human', 'ai')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_bible_entries_entity_id ON bible_entries (entity_id);
CREATE INDEX idx_bible_entries_kind ON bible_entries (kind);
CREATE INDEX idx_bible_entries_status ON bible_entries (status);

CREATE TABLE anchors (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  type TEXT NOT NULL CHECK (type IN ('event', 'relationship', 'ending', 'state', 'scene')),
  hardness TEXT NOT NULL CHECK (hardness IN ('must', 'should')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (
    status IN ('planned', 'achieved', 'changed', 'abandoned')
  ),
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'ai')),
  approved_at TEXT,
  target_chapter_start INTEGER,
  target_chapter_end INTEGER,
  target_tick_start INTEGER,
  target_tick_end INTEGER,
  depends_on_json TEXT,
  completion_evidence_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_anchors_status ON anchors (status);
CREATE INDEX idx_anchors_hardness ON anchors (hardness);
CREATE INDEX idx_anchors_approved_at ON anchors (approved_at);

CREATE TABLE plan_items (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES plan_items (id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('volume', 'arc', 'chapter')),
  -- Kept as plain TEXT for forward compatibility; arcs/volumes/chapters are M2+.
  arc_id TEXT,
  volume_id TEXT,
  chapter_id TEXT,
  "order" INTEGER NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  beats_json TEXT,
  constraints_json TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (
    status IN ('proposed', 'approved', 'superseded')
  ),
  version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'ai')),
  approved_at TEXT,
  target_chapter_start INTEGER,
  target_chapter_end INTEGER,
  target_tick_start INTEGER,
  target_tick_end INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_plan_items_parent_id ON plan_items (parent_id);
CREATE INDEX idx_plan_items_level ON plan_items (level);
CREATE INDEX idx_plan_items_status ON plan_items (status);
CREATE INDEX idx_plan_items_chapter_id ON plan_items (chapter_id);
CREATE INDEX idx_plan_items_arc_id ON plan_items (arc_id);
CREATE INDEX idx_plan_items_volume_id ON plan_items (volume_id);

CREATE TABLE plan_revisions (
  id TEXT PRIMARY KEY,
  plan_item_id TEXT NOT NULL REFERENCES plan_items (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (
    status IN ('proposed', 'approved', 'superseded')
  ),
  created_by TEXT NOT NULL DEFAULT 'user' CHECK (created_by IN ('user', 'ai')),
  created_at TEXT NOT NULL,
  UNIQUE (plan_item_id, version)
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (
    type IN (
      'blueprint', 'plan', 'generation', 'extraction', 'review',
      'impact', 'summary', 'import', 'export'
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

CREATE INDEX idx_jobs_status ON jobs (status);
CREATE INDEX idx_jobs_type ON jobs (type);
CREATE INDEX idx_jobs_created_at ON jobs (created_at);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (
    entity_type IN ('chapter', 'bible', 'plan', 'anchor', 'fact', 'entity', 'project')
  ),
  entity_id TEXT,
  action TEXT NOT NULL CHECK (
    action IN ('create', 'update', 'supersede', 'delete', 'approve', 'rollback')
  ),
  before_json TEXT,
  after_json TEXT,
  actor TEXT NOT NULL CHECK (actor IN ('user', 'ai', 'system')),
  model TEXT,
  prompt_version_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
