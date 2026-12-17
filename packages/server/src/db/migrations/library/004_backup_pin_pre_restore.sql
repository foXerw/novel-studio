-- M18 library.db schema: add `pinned` protection and the `pre_restore`
-- backup reason (docs/02-data-model.md §4.25).
--
-- SQLite cannot alter a CHECK constraint in place, so `backups` is rebuilt
-- preserving every column, default, constraint, and existing row. Existing
-- rows default to `pinned = 0`; `backups` has no indexes.

CREATE TABLE backups_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN ('auto_open', 'auto_close', 'daily', 'manual', 'pre_migration', 'pre_restore')
  ),
  schema_version INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))
);

INSERT INTO backups_new (
  id, project_id, path, reason, schema_version, size_bytes, created_at, pinned
)
SELECT
  id, project_id, path, reason, schema_version, size_bytes, created_at, 0
FROM backups;

DROP TABLE backups;
ALTER TABLE backups_new RENAME TO backups;
