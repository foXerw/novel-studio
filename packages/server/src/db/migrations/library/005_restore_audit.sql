-- M22 library.db schema: append-only audit trail of successful backup
-- restores (docs/02-data-model.md §4.29).
--
-- Rows are library-level because restoring replaces `project.db`; they
-- snapshot the restored backup's metadata so deleting the backup row later
-- keeps the history readable, and cascade when the project row is deleted.

CREATE TABLE restore_audit (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  backup_id TEXT NOT NULL,
  backup_reason TEXT NOT NULL CHECK (
    backup_reason IN ('auto_open', 'auto_close', 'daily', 'manual', 'pre_migration', 'pre_restore')
  ),
  backup_file_name TEXT NOT NULL,
  backup_created_at TEXT NOT NULL,
  pre_restore_backup_id TEXT,
  restored_at TEXT NOT NULL
);

CREATE INDEX idx_restore_audit_project_id ON restore_audit (project_id, restored_at);
