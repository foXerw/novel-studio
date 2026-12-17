# Novel Studio M20 — Automatic Backup Switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors turn automatic open/close/daily backups on or off (default on), persisted in `library.db` and surfaced on the Backup page, without affecting manual backups, pre-migration backups, or pre-restore snapshots.

**Architecture:** Core adds `BackupAutoBackupView { autoBackup: boolean }`, `SetBackupAutoBackupInput { autoBackup: boolean }`, strict schemas, and channels `backups:getAutoBackup` / `backups:setAutoBackup` (IPC 88 → 90). `ProjectRegistry` stores the flag in `library.db.app_settings` key `backup.autoEnabled` (missing/corrupt defaults to `true`; `setBackupAutoBackup(enabled)` validates boolean and upserts). `openProject` skips `daily`/`auto_open` automatic backups when disabled while still taking strict `pre_migration` backups; `closeActive(true)` skips `auto_close` when disabled. Manual `backup()` and `restoreBackup`'s `pre_restore` snapshot are unaffected. IPC handlers require the active project and scope `BackupAutoBackupView`; `BackupPage` adds a checkbox `启用自动备份` with a save button (`保存自动备份设置`), busy/success/error states. Existing behavior and tests stay green because the default remains enabled.

**Spec:** README M9/M18 deferred “自动备份开关”; `docs/01-design.md` §11.5 自动备份.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; no schema migration (`library.db` v4 / `project.db` v8 unchanged); IPC 88 → 90.
- Core: `BackupAutoBackupView { autoBackup: boolean }`, `SetBackupAutoBackupInput { autoBackup: boolean }`, `BackupAutoBackupViewSchema`, `SetBackupAutoBackupInputSchema` (strict boolean), channels `backupsGetAutoBackup: 'backups:getAutoBackup'`, `backupsSetAutoBackup: 'backups:setAutoBackup'`.
- Server: `BACKUP_AUTO_SETTING_KEY = 'backup.autoEnabled'`; `getBackupAutoBackup(): boolean` default true (stored JSON must be `true`/`false`; anything else falls back true); `setBackupAutoBackup(enabled: boolean): boolean` throws `INVALID_INPUT('自动备份设置无效')` for non-boolean, upserts JSON boolean with `updated_at`; open/close gating as above.
- Handlers: both channels require active project (`NO_ACTIVE_PROJECT`); `backups:setAutoBackup` invalid payload → `INVALID_INPUT('输入参数无效')`; returns `{ autoBackup }`.
- UI: `api.backups.getAutoBackup/setAutoBackup`; `mockApi` defaults `{ autoBackup: true }`; `BackupPage` loads it with `backups.list` (Promise.all), shows checkbox label `启用自动备份` (hint text mentions 打开/关闭/每日首次打开; 手动备份、迁移前备份与恢复前备份不受影响), button `保存自动备份设置`（保存中…）, success `自动备份设置已保存`, error alert `保存失败` + message; local state resets on load.
- Docs: README stage M20, intro, smoke steps 47–48 (quit renumbered 49), `## M20 范围与限制`, M19 deferrals annotation, 设计与技术栈 M1–M20; data-model §4.27; closeout.

## Tasks
1. Core contracts + tests; commit.
2. Registry settings + open/close gating + registry tests; commit.
3. Handlers + handler tests; commit.
4. UI api/mockApi/BackupPage + tests; commit.
5. Docs/closeout, full gates, merge (do not push unless asked).
