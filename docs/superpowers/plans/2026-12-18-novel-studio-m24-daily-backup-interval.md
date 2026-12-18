# Novel Studio M24 — Daily Backup Interval (Every K Days) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors choose how often the automatic `daily` backup is taken (every K UTC days, K = 1–30, default 1) alongside the existing automatic-backup switch, so long-running projects can keep daily snapshots less frequently without disabling automatic backups.

**Architecture:** `library.db.app_settings` gains key `backup.dailyIntervalDays` (integer 1–30, default 1; missing/invalid falls back to 1); no schema migration (`library.db` stays v5, `project.db` v8), IPC stays 91. Core extends `BackupAutoBackupView { autoBackup, dailyIntervalDays }` and `SetBackupAutoBackupInput { autoBackup, dailyIntervalDays }` (strict schemas; `dailyIntervalDays` integer 1–30) on the existing `backups:getAutoBackup` / `backups:setAutoBackup` channels (no new channels). `ProjectRegistry` adds `getBackupDailyIntervalDays()` / `setBackupDailyIntervalDays(days)` (non-integer/out-of-range → `INVALID_INPUT('每日备份间隔必须是 1 到 30 之间的整数')`). On open with automatic backups enabled, a `daily` backup is taken only when no `daily` backup exists within the last K UTC calendar days (today and the previous K−1 days, i.e. `created_at >= UTC midnight of today − (K−1)`), otherwise `auto_open` is created. K = 1 reproduces the M9–M23 same-UTC-day behavior exactly. The IPC handlers read/write both settings and return the combined view. `BackupPage` adds a `每日备份间隔（天）` input to the automatic-backup field, validates it locally (integer 1–30; failure shows the shared `保存失败` alert with `请输入 1 到 30 之间的整数` and does not call the API), saves both values together, and resets the input from the server response. Default behavior and existing tests stay green apart from fixture/expectation updates that add `dailyIntervalDays: 1`.

**Spec:** README M20/M23 deferral “每 K 天保留策略”; `docs/01-design.md` §11.5 自动备份.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; no schema migration (`library.db` v5, `project.db` v8); IPC stays 91 (same two channels).
- Core: `BackupAutoBackupView { autoBackup: boolean; dailyIntervalDays: number }`; `SetBackupAutoBackupInput { autoBackup: boolean; dailyIntervalDays: number }`; strict schemas with `dailyIntervalDays: z.number().int().min(1).max(30)`.
- Server: `BACKUP_DAILY_INTERVAL_SETTING_KEY = 'backup.dailyIntervalDays'`; `BACKUP_DAILY_INTERVAL_INVALID_MESSAGE = '每日备份间隔必须是 1 到 30 之间的整数'`; `getBackupDailyIntervalDays()` default 1 (stored JSON must be integer 1–30 else 1); `setBackupDailyIntervalDays(days)` validates integer 1–30, upserts JSON number with `updated_at`, returns `days`. Open logic: `daily` iff no `daily` backup with `created_at >= cutoff` where cutoff = UTC date of `now` minus (K−1) days at 00:00:00.000Z; otherwise `auto_open`. Manual/close/pre_migration/pre_restore unaffected; automatic switch off still skips both.
- Handlers: `backups:getAutoBackup` → `{ autoBackup, dailyIntervalDays }`; `backups:setAutoBackup` validates schema, calls both registry setters, returns `{ autoBackup, dailyIntervalDays }`; requires active project; malformed payloads → `INVALID_INPUT('输入参数无效')`.
- UI: `api.backups.getAutoBackup/setAutoBackup` types updated; `mockApi` defaults `{ autoBackup: true, dailyIntervalDays: 1 }`; `BackupPage` adds labeled input `每日备份间隔（天）` (default value from server, disabled while any busy), local validation message `请输入 1 到 30 之间的整数` shown as `保存失败` alert without calling API, save sends both fields, success reuses `自动备份设置已保存`, error reuses `保存失败` alert; hint explains every K days (UTC) and K = 1 means daily.
- Tests: core schemas; `registry.test.ts` (default/validation/persistence/corrupt fallback; K = 3 creates daily on day 1, skips daily with auto_open on days 2–3, creates daily again on day 4; K = 1 unchanged; switch off still skips everything; manual unaffected); `handlers.test.ts` (updated fields, invalid interval payloads, no active project); UI `BackupPage.test.tsx` (updated payload/response fixtures, interval display/validation/save, corrupted interval not saved) and `api.test.ts` (payload includes `dailyIntervalDays`).
- Docs: README stage M24, intro, smoke step 51 (quit renumbered 52), `## M24 范围与限制`, M23 deferral annotation, 设计与技术栈 M1–M24; data-model §4.31; closeout.

## Tasks
1. Core contracts/tests; commit.
2. Registry setting + open-logic gating + tests; commit.
3. Handlers + tests; commit.
4. UI api/mockApi/BackupPage + tests; commit.
5. Docs/closeout, full gates, merge, push.
