-- M6 library.db schema: export ledger (docs/02-data-model.md §2.4).
--
-- `exports` is new and forward-only; v1 rows are untouched. Every export
-- attempt writes a row (`running` -> `done`/`error`), and records are removed
-- with their project.

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK (
    format IN ('markdown', 'json', 'docx', 'epub', 'pdf')
  ),
  path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('running', 'done', 'error')
  ),
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_exports_project_id ON exports (project_id);
CREATE INDEX idx_exports_created_at ON exports (created_at);
