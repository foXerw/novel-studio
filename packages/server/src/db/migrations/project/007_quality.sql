-- M6 project.db schema: persistent style profiles
-- (docs/02-data-model.md §4.2, with the M6 decisions below).
--
-- M6 decisions:
--   * `style_profiles` is new and forward-only; v1-v6 rows are untouched and
--     there are no ALTERs in this migration.
--   * One project-scoped profile is enforced by a partial unique index on
--     `scope = 'project'`; `character` scope is reserved for later releases and
--     may store one row per entity_id.
--   * Text fields stay nullable in storage; the repository maps absent values to
--     empty strings for the view contract.
--   * `banned_phrases_json` defaults to `[]` so older rows always parse.

CREATE TABLE style_profiles (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'project' CHECK (
    scope IN ('project', 'character')
  ),
  entity_id TEXT,
  name TEXT NOT NULL,
  pov TEXT,
  tense TEXT,
  narrative_distance TEXT,
  tone TEXT,
  sentence_rhythm TEXT,
  vocabulary TEXT,
  dialogue_style TEXT,
  banned_phrases_json TEXT NOT NULL DEFAULT '[]',
  sample_text TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_style_profiles_project
  ON style_profiles (scope) WHERE scope = 'project';
CREATE INDEX idx_style_profiles_entity ON style_profiles (entity_id);
