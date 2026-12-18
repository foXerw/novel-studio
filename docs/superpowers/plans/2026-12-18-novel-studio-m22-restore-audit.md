# Novel Studio M22 — Restore Audit Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep a library-level audit trail of every successful backup restore so authors can see which backup was restored, when, and which pre-restore safety snapshot was created — surviving later backup deletion and project trash/delete.

**Architecture:** `library.db` gains migration v5 (`005_restore_audit.sql`) creating `restore_audit (id, project_id FK projects ON DELETE CASCADE, backup_id, backup_reason CHECK in BACKUP_REASONS, backup_file_name, backup_created_at, pre_restore_backup_id nullable, restored_at)` plus index `(project_id, restored_at)` and Drizzle table `restoreAudit`. Core adds `RestoreAuditView`, strict schema, and channel `backups:listRestoreAudit` (void → `RestoreAuditView[]`, newest first, max 20) — IPC 90 → 91. `ProjectRegistry.restoreBackup` records a row only after a successful swap/migration/summary sync, capturing the target backup's id/reason/file name/created time and the id of the `pre_restore` snapshot it just created; `listRestoreAudit(projectId)` requires an existing project (`NOT_FOUND('项目不存在')`) and returns newest-first. Handler requires an active project. `BackupPage` loads the audit with the backup list and auto-backup switch, renders a “恢复记录” card (`手动备份`/etc. reason label, restored time, backup file name, and whether a pre-restore snapshot was created), and refreshes the audit after a restore. Existing behaviors/tests stay green except version-count/row assertions moving from library v4 to v5.

**Spec:** README M18 deferral “恢复审计”; `docs/01-design.md` §11.5/§16.2 可靠性.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` stays v8; `library.db` v4 → v5; IPC 90 → 91.
- Core: `RestoreAuditView { id, projectId, backupId, backupReason: BackupReason, backupFileName, backupCreatedAt, preRestoreBackupId: string | null, restoredAt }`; `RestoreAuditViewSchema` strict; channel `backupsListRestoreAudit: 'backups:listRestoreAudit'`.
- Server: migration v5 + `librarySchema.restoreAudit`; registry records audit only after a successful restore (never for invalid/corrupt/newer/mismatched/missing targets or failed pre-restore snapshots); backup and pre-restore backups may later be deleted without affecting audit rows; audit cascades when the project row is deleted. `listRestoreAudit(projectId)` → up to 20 rows ordered `restored_at DESC, rowid DESC`.
- Handler `backups:listRestoreAudit`: active project required (`NO_ACTIVE_PROJECT`), void input (`INVALID_INPUT` on payload), returns `RestoreAuditView[]`.
- UI: `api.backups.listRestoreAudit()`; `mockApi` default `[]` + override; `BackupPage` loads audit alongside list/auto-backup; new section `aria-label="恢复记录"` with heading `恢复记录`, hint, empty `还没有恢复记录。`, list `aria-label="恢复记录列表"`; each row shows reason label (`从 <label> 恢复`? keep simple: reason label strong + `恢复于 <formatDateTime(restoredAt)>` + file name + `恢复前快照：已创建` when preRestoreBackupId non-null else `恢复前快照：未记录`); after a successful restore re-fetch list + audit.
- Version-count updates: `librarySchema.test.ts` (migration list 5, schema_migrations rows, future version 6, v3 upgrade versions include 5), integration flow tests `librarySchemaVersion`/`schemaVersion(library)` 4 → 5.
- Docs: README stage M22, intro, smoke step 49 (restore audit; quit renumbered 50), `## M22 范围与限制`, M21 deferrals annotation, 设计与技术栈 M1–M22; data-model §4.29; closeout.

## Tasks
1. Core contracts + tests; commit.
2. Library migration v5 + schema + schema tests/version updates; commit.
3. Registry audit recording/listing + registry tests; commit.
4. Handlers + handler tests; commit.
5. UI api/mockApi/BackupPage + tests; commit.
6. Docs/closeout, full gates, merge.
