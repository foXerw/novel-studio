-- M2 project.db schema: volumes, chapters, chapter revisions, summaries
-- (docs/02-data-model.md §4.1 and §4.5, with the M2 decisions below).
--
-- M2 decisions:
--   * volumes.id / chapters.id mirror approved plan_items.id; the FK uses
--     ON DELETE RESTRICT so an authored chapter can never lose its plan.
--   * chapters."order" is globally dense and UNIQUE.
--   * summaries.status adds 'draft' as a staging state; the partial unique
--     index still covers only status='active'.
--   * arcs, scenes, facts, knowledge, reviews, and other M2+ tables are out.
--     volumes.arc_id / chapters.arc_id stay nullable TEXT without an FK until
--     arcs ships.

CREATE TABLE volumes (
  id TEXT PRIMARY KEY REFERENCES plan_items (id) ON DELETE RESTRICT,
  arc_id TEXT,
  title TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'drafting', 'done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE ("order")
);

CREATE TABLE summaries (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('chapter', 'volume', 'arc', 'book')),
  target_id TEXT NOT NULL,
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 4),
  content TEXT NOT NULL,
  source_revision_ids_json TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  -- 'draft' stages a generated summary until the chapter's canon commit.
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'superseded')),
  model TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_summaries_active
  ON summaries (scope, target_id, level)
  WHERE status = 'active';
CREATE INDEX idx_summaries_scope_target ON summaries (scope, target_id);
CREATE INDEX idx_summaries_status ON summaries (status);

CREATE TABLE chapters (
  id TEXT PRIMARY KEY REFERENCES plan_items (id) ON DELETE RESTRICT,
  volume_id TEXT REFERENCES volumes (id) ON DELETE RESTRICT,
  arc_id TEXT,
  "order" INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (
    status IN ('planned', 'drafting', 'reviewing', 'canon')
  ),
  -- Circular with chapter_revisions; the application keeps the pointer valid.
  canon_revision_id TEXT,
  consistency_status TEXT NOT NULL DEFAULT 'ok' CHECK (
    consistency_status IN ('ok', 'stale', 'repairing')
  ),
  stale_since TEXT,
  verified_ledger_version INTEGER,
  pov_entity_id TEXT REFERENCES entities (id),
  narrator_type TEXT NOT NULL DEFAULT 'limited' CHECK (
    narrator_type IN ('limited', 'omniscient', 'unreliable')
  ),
  story_time_start_tick INTEGER,
  story_time_end_tick INTEGER,
  story_time_label TEXT,
  target_word_count INTEGER,
  word_count INTEGER NOT NULL DEFAULT 0,
  summary_id TEXT REFERENCES summaries (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE ("order")
);

CREATE INDEX idx_chapters_volume_id ON chapters (volume_id);
CREATE INDEX idx_chapters_arc_id ON chapters (arc_id);
CREATE INDEX idx_chapters_status ON chapters (status);
CREATE INDEX idx_chapters_consistency_status ON chapters (consistency_status);
CREATE INDEX idx_chapters_pov_entity_id ON chapters (pov_entity_id);

CREATE TABLE chapter_revisions (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  revision_no INTEGER NOT NULL,
  parent_revision_id TEXT REFERENCES chapter_revisions (id),
  root_revision_id TEXT,
  -- Markdown is the single source of truth; content_json caches editor state.
  content_text TEXT NOT NULL,
  content_json TEXT,
  format TEXT NOT NULL DEFAULT 'markdown',
  source TEXT NOT NULL CHECK (source IN ('ai', 'human', 'hybrid')),
  model TEXT,
  prompt_version_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'canon', 'superseded')),
  word_count INTEGER NOT NULL,
  diff_summary TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  UNIQUE (chapter_id, revision_no)
);

CREATE UNIQUE INDEX uq_chapter_revisions_canon
  ON chapter_revisions (chapter_id)
  WHERE status = 'canon';
CREATE INDEX idx_chapter_revisions_chapter_id ON chapter_revisions (chapter_id);
CREATE INDEX idx_chapter_revisions_status ON chapter_revisions (status);
CREATE INDEX idx_chapter_revisions_parent_revision_id ON chapter_revisions (parent_revision_id);
CREATE INDEX idx_chapter_revisions_root_revision_id ON chapter_revisions (root_revision_id);
