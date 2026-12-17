# Novel Studio M18 — Backup Protection (Pin) and Pre-Restore Snapshot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make backups safer to rely on: let authors pin backups so automatic retention pruning never deletes them, and automatically snapshot the current project database before every restore so a mistaken restore can be undone.

**Architecture:** Core adds `pinned: boolean` on `BackupView`, a new `SetBackupPinnedInput` input type/schema, a new backup reason `'pre_restore'`, and the `backups:setPinned` IPC channel (IPC 85 → 86). `library.db` gets migration v4 (`004_backup_pin_pre_restore.sql`) rebuilding `backups` with `pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))` and the extended reason CHECK list. `ProjectRegistry.pruneBackups` only counts/prunes unpinned rows; `setBackupPinned` toggles the flag; `restoreBackup` creates a `pre_restore` snapshot (and prunes) after validating the target backup but before swapping `project.db`, aborting the restore with `INTERNAL('恢复前自动备份失败，已取消恢复')` when the snapshot cannot be written. IPC handler `backups:setPinned` scopes to the active project. `BackupPage` shows a `已锁定` badge, a `锁定`/`解锁` toggle button, the `恢复前备份` reason label, updated retention hints, and updated restore confirmation copy. Existing behaviors/tests stay green except additive expectations (restore now adds one backup row; `BackupView` fixtures gain `pinned`).

**Spec:** README M9 deferred "备份锁定/置顶、预恢复自动快照与恢复审计"; `docs/01-design.md` §11.5 备份/导出/导入 / §16.2 可靠性.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; forward-only migrations.
- Core: `BACKUP_REASONS` appends `'pre_restore'` (after `'pre_migration'`); `BackupView.pinned: boolean`; `SetBackupPinnedInput { backupId: string; pinned: boolean }`; `SetBackupPinnedInputSchema` strict (`backupId: z.string().min(1)`, `pinned: z.boolean()`); channel `backupsSetPinned: 'backups:setPinned'` → `IpcMethod<SetBackupPinnedInput, BackupListView>`; IPC count 86.
- Server: migration v4 rebuilds `backups` preserving all rows with `pinned = 0`; `librarySchema.ts` `pinned` column; `toBackupView` maps `pinned`; `pruneBackups` skips pinned rows and applies retention only to unpinned rows (pinned never auto-deleted, not counted toward retention); `setBackupPinned(backupId, pinned)` with `NOT_FOUND('备份不存在')` for unknown id; `restoreBackup` creates `pre_restore` snapshot after target validation (temp copy validated/migrated + project id matched, after closing temp db) and before closing/swapping active DB, calls `pruneBackups`, wraps snapshot failure as `AppError('INTERNAL', '恢复前自动备份失败，已取消恢复', error)`. Manual `deleteBackup` still works on pinned rows.
- Handler `backups:setPinned`: requires active project (`NO_ACTIVE_PROJECT`), checks backup belongs to active project (`NOT_FOUND('备份不存在')`), calls registry, returns refreshed `BackupListView`; invalid payload → `INVALID_INPUT('输入参数无效')`.
- UI: `api.backups.setPinned`; `mockApi` overrides/default; `BackupPage`: `REASON_LABELS.pre_restore = '恢复前备份'`; pinned row shows `已锁定` Badge; toggle button text `锁定`/`解锁` (`aria-pressed`), disabled while any row action is busy or (missing file and not pinned); toggling calls `api.backups.setPinned({ backupId, pinned: !backup.pinned })`, adopts returned view, success `已锁定备份` / `已取消锁定备份`, error alert `操作失败` + message; restore confirm copy `确认恢复到此备份？当前项目数据会被覆盖，恢复前会自动创建一份备份。`; retention hints mention 未锁定/锁定; pinned backup can still be restored/deleted manually.
- Tests updated for additive behavior: `BackupView` fixtures add `pinned: false`; m9Flow/registry restore tests expect one extra `pre_restore` backup after restore and updated retention outcomes.
- Docs: README stage M18, intro, smoke steps 43–44 (quit renumbered 45), `## M18 范围与限制`, M17 deferrals annotated, 设计与技术栈 M1–M18; data-model §4.25 (library v4); closeout.

## Tasks
1. Core contracts: enums/types/schemas/ipc + ipc.test & schemas.test RED → implement GREEN; commit.
2. Library migration v4 + schema + `librarySchema.test` updates + new migration assertion (pinned default 0, pre_restore allowed, old rows preserved); commit.
3. Registry: `setBackupPinned`, prune skip, restore pre_restore snapshot; registry.test + m9Flow updates/new tests; handlers + handlers.test; commit.
4. UI: api/mockApi/BackupPage + tests; commit.
5. Docs/closeout, full gates, merge (do not push unless asked).

## Self-Review
- Spec coverage: 备份锁定 + 预恢复自动快照 landed; 恢复审计/独立后台定时备份/自动备份开关 K 天保留仍推迟.
- Risk: existing restore tests expect exact backup list lengths; update those explicitly. Snapshot failure test uses a temporary `backups` file blocking directory creation after relocating the source backup file outside the dir.
