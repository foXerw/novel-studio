# Novel Studio M9 — Backup, Restore, and Project Archive Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors protect, restore, and share whole projects: list/create/restore/delete project database backups with configurable retention and automatic snapshots (daily/open/close/pre-migration), and export/import the entire project as a safe `.zip` archive that restores on another machine without touching the source.

**Architecture:** M9 adds no schema migrations (project v8 / library v3 stay unchanged) and no dependencies. A dependency-free ZIP reader (Node `node:zlib` `inflateRawSync`) parses central-directory entries with strict safety/size limits; project archive export builds a deterministic ZIP from a WAL-consistent `VACUUM INTO` snapshot of `project.db` plus `project.json` and project files (excluding `project.lock`, `backups/`, `exports/`); import extracts to a hidden workspace staging directory, reuses the M8 folder-clone pipeline (new project id, manifest + DB id rewrite, validation, cleanup), and removes staging in `finally`. Backup lifecycle builds on the existing `backups` table, `backupProjectDatabase`, and `app_settings.backup_retention`: registry gains list/restore/delete/prune/retention methods plus automatic `daily`/`auto_open`/`auto_close`/`pre_migration` snapshots and backup-scoped IPC channels. Seven new IPC channels (63→70) expose archive export/import and backup management; the import page gains a project-archive tab; a new backup page (reachable from the studio rail) lists backups and offers create/restore/delete/retention/export controls.

**Tech Stack:** Existing M1–M8 stack. No new dependencies. Node `node:fs`/`node:os`/`node:zlib`/`node:crypto`; SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §6.9, §11.5, §15.6; `docs/02-data-model.md` §1.2, §2.3, §2.5, §4.15, §6.3, §9.2; `docs/03-ui-design.md` §5.12, §5.13; `docs/04-user-guide.md` §13.2.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations (project v8, library v3 stay unchanged; the existing `backups` table and `app_settings` are used as-is).
- Project archive export is read-only for the source project: it never modifies or locks the source folder, snapshots `project.db` with `VACUUM INTO` (WAL-consistent, includes committed writes still in `-wal`), writes `project.json` + snapshot `project.db` + project files under `assets/` and other non-excluded root files; excluded at the root: `project.lock`, `backups/`, `exports/`, `project.db`, `project.db-wal`, `project.db-shm`, `project.db-journal`, `.project.json.*.tmp`, `.restore-*`. Archive write is atomic (temp file + rename) and collisions get a `-1`, `-2`… suffix; archive failures leave no partial archive.
- Project archive import is safe and cloning: only `.zip`; strict path validation (no absolute paths, `\`, drive letters, `.`/`..`, empty segments, control/illegal characters, trailing dot/space, Windows reserved names; duplicate paths rejected); encrypted entries, unsupported compression methods, Zip64/multi-disk markers, CRC/size mismatches, truncation, and configured entry/total-size limits are rejected with `INVALID_INPUT('项目压缩包无效')`; extraction stages under a hidden workspace directory and is always cleaned up; root `project.lock` entries are skipped; the source archive is never modified; existing projects are never overwritten; failures remove the staging directory, destination folder, and library row.
- Backup lifecycle: every backup is a `VACUUM INTO` snapshot of `project.db` under `<project>/backups/` with a `library.db.backups` row (existing naming `<reason>-<stamp>.db`, collision suffixes). Retention is stored in `app_settings` key `backup_retention` (integer 1–50, default 5, invalid stored values fall back to 5); every successful backup (`backup()` and automatic) prunes the project to the newest N backups (rows + files); setting retention validates `INVALID_INPUT('备份保留数量必须是 1 到 50 之间的整数')` and does not prune immediately. Automatic snapshots run from `ProjectRegistry.open/close`: `pre_migration` is created before migrating an older-schema project DB and its failure aborts open (original DB untouched, lock released, `last_error` set); on current-schema open, a `daily` backup is created once per UTC date (first open of the day) and otherwise an `auto_open` backup; `close()` creates `auto_close`; `daily`/`auto_open`/`auto_close` failures are best-effort and never block open/close. Internal close paths for delete/discard/restore skip `auto_close`, and restore's reopen skips automatic backups.
- Backup restore replaces only `project.db` with the backup's DB (validated and migrated to the current schema on a temp copy first, `SCHEMA_TOO_NEW`/corrupt/mismatched-project backups rejected with the project untouched, stale `-wal`/`-shm`/`-journal` removed before the swap), keeps `project.json`/library identity, syncs library counts + `schema_version`, keeps the project active if it was active, and does not create an extra backup. Backup delete removes the recorded file only when it is inside that project's `backups/` directory, then deletes the row; missing files still delete the row.
- Backup IPC operations are scoped to the active project: restore/delete require the backup to belong to the active project (`NOT_FOUND('备份不存在')` otherwise); list/create/set-retention require an active project (`NO_ACTIVE_PROJECT('请先打开一个项目')`); restore discards the cached per-project IPC runtime so every later call rebuilds repositories on the restored DB.
- Path picking extends the injected `pickPath` kind with `'archive'` (Electron main adds a `.zip` filter; renderer never accesses the filesystem directly).
- All M1–M8 behavior (facts/overrides/Story Doctor/rollback/reviews/style/exports/import/publishing/IPC 63 channels) remains binding; IPC grows 63→70.

## Review Focus

1. **ZIP safety:** reader rejects traversal/absolute/backslash/reserved paths, duplicates, encrypted entries, unsupported methods, Zip64/multi-disk, bad CRC/size, truncation, and limit violations; round-trips every entry type produced by `buildZip` (stored/deflated/empty/UTF-8/nested).
2. **Archive fidelity and isolation:** exported archive snapshot includes committed WAL writes and excludes lock/backups/exports; source folder bytes are unchanged; imported copy gets a new id in workspace with manifest + DB id rewritten, content/assets preserved, lock not copied, and repeated import yields distinct projects; failures leave no staging/destination/library residue.
3. **Backup correctness:** automatic reasons/dedupe/retention are deterministic with the injected clock; `pre_migration` backup happens before migration and blocks open on failure; restore verifies backup identity/schema on a temp copy before swapping, drops stale WAL, works for active and inactive projects, and never leaves a half-restored DB; retention prunes oldest rows + files across all projects independently.
4. **Restore safety via IPC:** restore/delete only touch backups of the active project; restore refreshes the runtime so subsequent chapter/blueprint reads see restored content; errors map to typed Chinese envelopes without leaking paths.
5. **UI flows:** BackupPage create/restore/delete/retention/export with inline confirmations and error/busy states; ImportPage archive tab validation/picker/import/error; Studio rail entry and App routing; mock/API parity for all 70 channels.

---

### Task 1: Dependency-free ZIP reader

**Files:**
- Create: `packages/server/src/services/zipReader.ts`
- Modify: `packages/server/src/services/zipWriter.ts` (export `crc32` for reuse)
- Test: `packages/server/src/services/zipReader.test.ts`

**Interfaces:**
- `export interface ZipReadEntry { path: string; content: Buffer }`
- `export interface ZipReadLimits { maxEntries?: number; maxEntryUncompressedBytes?: number; maxTotalUncompressedBytes?: number }`
- `export const DEFAULT_ZIP_READ_LIMITS = { maxEntries: 10_000, maxEntryUncompressedBytes: 256 * 1024 * 1024, maxTotalUncompressedBytes: 512 * 1024 * 1024 }`
- `export function readZip(buffer: Buffer, limits?: ZipReadLimits): ZipReadEntry[]` — parses the end-of-central-directory record (scan backwards, respect comment length, reject multi-disk/Zip64 markers), iterates central-directory file headers in order, validates entry paths with strict archive rules (POSIX relative only: reject empty, leading `/`, `\`, drive/colon, NUL/control chars, `<>"|?*`, `.`/`..`/empty segments, trailing dot/space segments, Windows reserved device names `CON`/`PRN`/`AUX`/`NUL`/`COM1-9`/`LPT1-9` case-insensitively including before a dot), skips directory entries (trailing `/`, validated without the slash), rejects duplicate paths, encrypted entries (flag bit 0 or 6), methods other than 0 (stored) and 8 (deflate), Zip64 sizes/offsets, CRC or uncompressed-size mismatches, out-of-bounds local headers/data, and limit breaches; decompresses with `inflateRawSync` (catching zlib errors as invalid archive); UTF-8 filenames decoded strictly (reject invalid UTF-8). Every failure throws `AppError('INVALID_INPUT', copy)` using these exact copies: `'压缩包无效'` (structure/CRC/size/truncation/multi-disk/zip64/encoding), `'压缩包已加密，暂不支持'`, `'不支持的压缩方式'`, `'压缩包路径无效'`, `'压缩包条目重复'`, `'压缩包条目过多'`, `'压缩包内容过大'`.
- Tests: round-trip built archives via `buildZip` (nested paths, UTF-8 Chinese names, stored + deflated, empty file, binary content, multiple entries preserve order); directory entries ignored; data-descriptor flag (bit 3) accepted using central-directory sizes; each rejection copy/condition above with hand-built buffers (encrypted flag, method 12, zip64 0xFFFFFFFF, multi-disk, truncated EOCD/central/data, CRC mismatch, inflated size mismatch, bad local signature, unsafe paths incl. `../evil`, `/abs`, `a\\b`, `C:/x`, `a//b`, `a/./b`, `a/..`, `foo./bar`, `CON`, `aux.txt`, `a\x00b`, duplicate names, invalid UTF-8 name, invalid deflate bytes); limit options (maxEntries, maxEntryUncompressedBytes, maxTotalUncompressedBytes); empty archive returns `[]`; EOCD comment accepted; invalid input buffer types/size rejected `'压缩包无效'`.

---

### Task 2: Core M9 backup/archive contracts and picker kind

**Files:**
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/ipc.ts`
- Modify: `packages/server/src/db/librarySchema.ts` (use `BACKUP_REASONS`/`BackupReason` from core and re-export for compatibility)
- Modify: `packages/core/src/ipc.test.ts`, `packages/core/src/schemas.test.ts`

**Interfaces:**
- Core enums: `export const BACKUP_REASONS = ['auto_open', 'auto_close', 'daily', 'manual', 'pre_migration'] as const`; `export type BackupReason = (typeof BACKUP_REASONS)[number]`.
- Core types (exported, end of `types.ts`):
  - `BackupView { id: string; projectId: string; path: string; fileName: string; reason: BackupReason; schemaVersion: number; sizeBytes: number; createdAt: string; exists: boolean }`
  - `BackupListView { backups: BackupView[]; retention: number }`
  - `ExportArchiveInput { destinationDir: string }`; `ImportArchiveInput { path: string }`
  - `ProjectArchiveView { path: string; sizeBytes: number }`
  - `SetBackupRetentionInput { retention: number }`
  - `PickPathKind = 'folder' | 'file' | 'archive'`
- Strict Zod schemas (exported): `BackupViewSchema` (`reason` enum `BACKUP_REASONS`, `schemaVersion`/`sizeBytes` nonnegative ints, `exists` boolean, paths/ids min1, `createdAt` string), `BackupListViewSchema` (`backups` array, `retention` int min1 max50), `ExportArchiveInputSchema` (`destinationDir` trimmed min1 max4096 strict), `ImportArchiveInputSchema` (`path` trimmed min1 max4096 strict), `ProjectArchiveViewSchema` (`path` min1, `sizeBytes` int nonneg strict), `SetBackupRetentionInputSchema` (`retention` int min1 max50 strict); `PickPathInputSchema` kind enum adds `'archive'`.
- IPC channels (63→70):
  - `projectsExportArchive: 'projects:exportArchive'` → `IpcMethod<ExportArchiveInput, ProjectArchiveView>`
  - `projectsImportArchive: 'projects:importArchive'` → `IpcMethod<ImportArchiveInput, ProjectSummary>`
  - `backupsList: 'backups:list'` → `IpcMethod<void, BackupListView>`
  - `backupsCreate: 'backups:create'` → `IpcMethod<void, BackupListView>`
  - `backupsRestore: 'backups:restore'` → `IpcMethod<{ backupId: string }, ProjectSummary>`
  - `backupsDelete: 'backups:delete'` → `IpcMethod<{ backupId: string }, BackupListView>`
  - `backupsSetRetention: 'backups:setRetention'` → `IpcMethod<SetBackupRetentionInput, BackupListView>`
- Tests: `ipc.test.ts` EXPECTED_CHANNELS length 70 + new channels + `backups` namespace added to CHANNEL_PREFIX; `schemas.test.ts` accept/reject for all new schemas (strict extra keys, bounds, nullable/negative, enum values, retention 0/51/non-int, blank/long paths, trimmed inputs), `PickPathKind` includes `'archive'` and schema accepts it.

---

### Task 3: Project archive export and import on ProjectRegistry

**Files:**
- Create: `packages/server/src/projects/projectArchive.ts`
- Modify: `packages/server/src/projects/registry.ts`, `packages/server/src/index.ts` (export archive helpers if useful)
- Test: `packages/server/src/projects/registry.test.ts` (archive describe blocks; reuse existing fixture helpers) + `packages/server/src/projects/projectArchive.test.ts` (pure helpers if split)

**Interfaces:**
- `projectArchive.ts`:
  - `export interface ProjectArchiveFile { path: string; content: Buffer }`
  - `export function collectProjectArchiveFiles(projectDir: string, snapshotDb: Buffer): ProjectArchiveFile[]` — returns `project.json` (exact bytes, must exist and parse/validate via `readProjectManifest`; missing manifest `NOT_FOUND('项目文件夹缺少 project.json')`, invalid `INVALID_INPUT('项目清单无效')`), `project.db` (snapshot buffer), then every non-excluded file recursively under the project root (POSIX relative paths using `/`), sorted by code-unit order; excludes at root `project.lock`, `backups/`, `exports/`, `project.db`, `project.db-wal`, `project.db-shm`, `project.db-journal`, names starting `.project.json.` or `.restore-`; skips symlinks; deterministic.
  - `export function extractProjectArchive(entries: readonly ZipReadEntry[], destinationDir: string): void` — creates directories, skips root `project.lock`, writes each entry file (`writeFileSync`), wrapping filesystem failures in `AppError('INVALID_INPUT', '项目压缩包无效')`.
  - Constants for archive limits (file size cap 512 MiB, staging prefix `.archive-import-`).
- `ProjectRegistry.exportArchive(projectId: string, destinationDir: string): ProjectArchiveView`:
  - require non-trash project (`NOT_FOUND('项目不存在')`); `destinationDir.trim()` empty → `INVALID_INPUT('请选择导出目录')`; stat destination missing → `NOT_FOUND('导出目录不存在')`, not a directory → `INVALID_INPUT('导出目录无效')`.
  - snapshot `project.db` via `VACUUM INTO` into a temp dir under `os.tmpdir()`: use active DB handle when this project is active, otherwise open `project.db` temporarily; missing project folder/DB → `NOT_FOUND('项目文件已丢失')`; snapshot/collect/zip/write failures → cleanup temp files and `INTERNAL('导出项目压缩包失败，请稍后重试')` (typed preconditions preserved).
  - archive file name `<makeProjectFolderName(row.name, projectId)>.zip` in `destinationDir`; if exists append `-1`, `-2`…; build with `buildZip(entries, { modifiedAt: new Date(exportedAt) })`; write to hidden temp file in destination and rename; return `{ path, sizeBytes }`.
- `ProjectRegistry.importArchive(archivePath: string): ProjectSummary`:
  - trim path; empty → `INVALID_INPUT('请选择项目压缩包')`; stat missing/not file → `NOT_FOUND('项目压缩包不存在')`; lowercase extension not `.zip` → `INVALID_INPUT('只支持导入 .zip 项目压缩包')`; file larger than 512 MiB or `readZip` failure → `INVALID_INPUT('项目压缩包无效')`.
  - extract into `<workspace>/.archive-import-<newId>` (create workspace as needed); missing extracted `project.json` → `NOT_FOUND('项目压缩包缺少 project.json')`; missing `project.db` → `NOT_FOUND('项目压缩包缺少 project.db')`; validate manifest via `readProjectManifest` → invalid/title blank → `INVALID_INPUT('项目清单无效')`.
  - clone the staged directory with the same pipeline as `importFolder` (shared private helper): new id/folder under workspace, exclude root `project.lock`, SQLite header check (`INVALID_INPUT('项目数据库无效')`), apply migrations (`SCHEMA_TOO_NEW` propagates), require `project` row, rewrite `project.id`/title, compute counts, close, rewrite manifest with new id/title + hash, insert library row. Any failure removes destination folder, staging dir, and leaves no library row; staging always removed in `finally` (retry-safe rmSync).
- Tests: export from active project with committed WAL write includes the write in archive's `project.db`; exports exclude lock/backups/exports/temp files, include assets and arbitrary root files; source folder bytes unchanged (hash before/after); deterministic entry order & name collision suffix; errors (missing project, blank/missing/file destination, missing manifest, invalid manifest, missing db, VACUUM failure simulated e.g. corrupt db); import round-trip into another workspace/library yields new id, folder under workspace, manifest + DB id rewritten, title/genre/chapters/counts/assets preserved, no lock, source archive unchanged, repeated import yields distinct projects; staging cleaned; all typed errors above (blank, missing, wrong extension, invalid/truncated zip, encrypted, unsafe path, missing manifest/db, invalid manifest JSON/schema, corrupt DB, newer schema 999 `SCHEMA_TOO_NEW`) leave library rows and workspace directory listing unchanged; a `.zip` with root `project.lock` entry imports without copying the lock.

---

### Task 4: Backup lifecycle — listing, restore, delete, retention, automatic snapshots

**Files:**
- Modify: `packages/server/src/projects/registry.ts`
- Modify: `packages/server/src/projects/backup.ts` (only if shared helpers are useful)
- Test: `packages/server/src/projects/registry.test.ts`

**Interfaces (new on `ProjectRegistry`):**
- Constants: `DEFAULT_BACKUP_RETENTION = 5`, `MIN_BACKUP_RETENTION = 1`, `MAX_BACKUP_RETENTION = 50`, `BACKUP_RETENTION_SETTING_KEY = 'backup_retention'`, `BACKUP_RETENTION_INVALID_MESSAGE = '备份保留数量必须是 1 到 50 之间的整数'`.
- `listBackups(projectId: string): BackupView[]` — require non-trash (`NOT_FOUND('项目不存在')`); rows for project ordered `created_at DESC, rowid DESC`; `fileName = basename(path)`, `exists = file exists`.
- `getBackupListView(projectId: string): BackupListView` — `{ backups: listBackups(projectId), retention: getBackupRetention() }`.
- `getBackupRetention(): number` / `setBackupRetention(retention: number): number` — read/upsert `app_settings` key `backup_retention` JSON number; invalid stored value falls back to default 5; setter validates integer 1–50 else `INVALID_INPUT('备份保留数量必须是 1 到 50 之间的整数')`, stores UTC `updated_at = this.now()`, returns retention.
- `pruneBackups(projectId: string): number` — if more rows than retention, delete oldest rows and their files; only removes a file when it is inside that project's `backups/` directory; returns deleted count.
- `backup(projectId, reason): string` — unchanged return; passes `now: this.now` to `backupProjectDatabase` (deterministic stamps/rows) and prunes after success. `backupProjectDatabase` failure behavior unchanged.
- `restoreBackup(backupId: string): ProjectSummary`:
  - backup row missing → `NOT_FOUND('备份不存在')`; file missing → `NOT_FOUND('备份文件不存在')`; project row missing/trash → `NOT_FOUND('项目不存在')`.
  - copy backup to temp `.restore-<newId>.db` inside the project folder; validate SQLite header (`INVALID_INPUT('备份数据库无效')`), open temp, `applyProjectMigrations` (propagate `SCHEMA_TOO_NEW` with project copy; migrate older backups), require `project` row (`INVALID_INPUT('备份数据库无效')`) with `id === projectId` (`INVALID_INPUT('备份与项目不匹配')`); close and delete temp on any failure leaving project untouched.
  - if restored project is active: internal close without `auto_close`; remove `project.db`, `project.db-wal`, `project.db-shm`, `project.db-journal`; rename temp to `project.db`; update library `schema_version` to latest project schema; `syncProjectSummary(projectId)`; reopen active project without automatic backups and return the reopened summary. If restored project is not active: acquire project lock, swap, sync, update schema_version, release lock, return summary. Project remains open/usable afterwards when it was active.
- `deleteBackup(backupId: string): void` — missing row → `NOT_FOUND('备份不存在')`; remove recorded file only if inside the owning project's `backups/` directory (missing file okay); delete row.
- Automatic snapshots in `open()`/`close()` (via internal `closeActive(backup: boolean)`):
  - `open()` after acquiring the lock probes `schema_migrations` MAX(version): if `0 < applied < supported` → strict `pre_migration` backup before applying migrations (failure propagates, DB untouched, lock released, `last_error` set), then migrate and skip other auto backups; if `applied === supported` → best-effort automatic backup before opening: create `daily` when no `daily` backup exists with `created_at` on the current UTC date (`this.now().slice(0, 10)`), otherwise `auto_open`; if `applied > supported` or `0` → no backups, normal open/migrate path (newer schema still throws `SCHEMA_TOO_NEW`).
  - `close()` runs best-effort `auto_close` backup after closing the DB and before releasing the lock; errors swallowed. `delete()`, `discardNewProject()`, and restore's internal close use the no-backup internal close; restore's reopen skips automatic backups.
- Tests: listing fields/order/existence after manual file removal; retention default/fallback/invalid stored value/persistence across registry instances/validation errors; prune removes oldest rows + files, keeps newest N, per-project isolation, leaves files outside backups dir; backup() passes injected clock and prunes; auto reasons sequence with injected clock (first open `daily`, close `auto_close`, reopen `auto_open`, next UTC day `daily`, retention pruning applies to auto backups), best-effort behavior when `backups` path is a file (open/close still succeed); `pre_migration` flow using a folder handcrafted with migrations ≤ 6 and a library row: open creates `pre_migration` backup with `schema_version = 6`, migrates to v8, creates no `auto_open`/`daily`; failing `backups` path on pre-migration open throws, leaves DB at v6, releases lock, sets `last_error`; restore active/inactive flows including WAL discard (write committed entity after backup, restore removes it even with old `-wal`), stale `-wal`/`-shm` removed, counts/schema_version synced, no extra backup rows created, old-schema backup migrated, project stays active; restore error cases (missing row/file/project, corrupt backup `备份数据库无效`, newer schema `SCHEMA_TOO_NEW` leaving project untouched, mismatched project id `备份与项目不匹配`); deleteBackup cases incl. outside-backups path not removed.

---

### Task 5: M9 IPC handlers, Electron picker, UI API client, and mocks

**Files:**
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `apps/desktop/src/main/index.ts`
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`
- Modify: `packages/ui/src/test/mockApi.ts`

**Interfaces:**
- `ProjectRegistryLike` additions (and `FakeProjectRegistry` in handlers.test): `exportArchive(projectId, destinationDir): ProjectArchiveView`, `importArchive(path): ProjectSummary`, `getBackupListView(projectId): BackupListView`, `backup(projectId, reason): string`, `restoreBackup(backupId): ProjectSummary`, `deleteBackup(backupId): void`, `setBackupRetention(retention): number`.
- Handler inputs/outputs:
  - `projects:exportArchive`: input `ExportArchiveInputSchema`; requires active project (`NO_ACTIVE_PROJECT('请先打开一个项目')` if none via `getActive()`), calls `registry.exportArchive(active.summary.id, input.destinationDir)`, output `ProjectArchiveViewSchema`.
  - `projects:importArchive`: input `ImportArchiveInputSchema`, calls `registry.importArchive(input.path)`, output `ProjectSummarySchema` (no active project required).
  - `backups:list`: void input; requires active; returns `registry.getBackupListView(active.summary.id)`.
  - `backups:create`: void input; requires active; calls `registry.backup(active.summary.id, 'manual')` then returns refreshed `getBackupListView(active.summary.id)`.
  - `backups:restore`: input `{ backupId: z.string().min(1) }.strict()`; requires active; verifies the backup id is in `getBackupListView(active.summary.id).backups` else `NOT_FOUND('备份不存在')`; calls `registry.restoreBackup(input.backupId)`; calls `discardRuntime()`; returns `ProjectSummarySchema`.
  - `backups:delete`: input same backupId; requires active; verifies backup belongs to active (`NOT_FOUND('备份不存在')`); calls `registry.deleteBackup(input.backupId)`; returns refreshed `getBackupListView(active.summary.id)`.
  - `backups:setRetention`: input `SetBackupRetentionInputSchema`; requires active; calls `registry.setBackupRetention(input.retention)`; returns refreshed `getBackupListView(active.summary.id)`.
  - Output schemas: `BackupListViewSchema`, `ProjectArchiveViewSchema`.
- Electron main `pickPath`: `folder` → openDirectory; `archive` → openFile with filter `{ name: '项目压缩包', extensions: ['zip'] }`; `file` → existing manuscript filter; result null on cancel.
- `UiApi`: `projects.exportArchive(input)`, `projects.importArchive(input)`; new `backups` namespace `{ list(), create(), restore(input), delete(input), setRetention(input) }` mapped to the 5 `backups:*` channels.
- `mockApi`: factories `makeBackupView(overrides?)` (default id `backup-1`, projectId `p1`, path `C:/workspace/p1/backups/manual-2026-01-02.db`, fileName `manual-2026-01-02.db`, reason `manual`, schemaVersion 8, sizeBytes 4096, createdAt `2026-01-02T12:00:00.000Z`, exists true), `makeBackupListView(overrides?)` (backups `[makeBackupView()]`, retention 5), `makeProjectArchiveView(overrides?)` (path `C:/workspace/星海.zip`, sizeBytes 8192); `MockProjectsOverrides` + `MockApiOverrides` add `exportArchive`/`importArchive`; new `MockBackupsOverrides`/`MockApiOverrides.backups` with defaults (`list`/`create`/`delete` return factory/list, `restore` returns `makeProject()`, `setRetention` returns list view with requested retention); type-complete `UiApi` implementation.
- Tests: handlers tests for all 7 channels: valid payload/trimming, strict input rejection (extra keys/blank/too-long/invalid retention/empty backupId), no-active errors for exportArchive and all backups channels, importArchive works without active, wiring/argument assertions, restore/delete unknown/foreign backup returns `NOT_FOUND('备份不存在')` without calling registry, restore refreshes runtime (e.g. after restore reading blueprint/chapters uses restored DB — can test via fake or real fixture), error mapping (AppError propagates; raw Error → INTERNAL without leaking), pickPath returns archive paths; `api.test.ts` INVOCATIONS adds 7 entries with exact channels/payloads; mockApi defaults type-check and behave.
- Update core `ipc.test.ts` channel count already in Task 2.

---

### Task 6: Backup page, studio rail entry, import archive mode

**Files:**
- Create: `packages/ui/src/pages/BackupPage.tsx`
- Modify: `packages/ui/src/pages/ImportPage.tsx`, `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/lib/format.ts`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/BackupPage.test.tsx`, `packages/ui/src/pages/ImportPage.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`, `packages/ui/src/App.test.tsx`, `packages/ui/src/lib/format.test.ts`

**Interfaces / behavior:**
- `format.ts`: add `formatDateTime(iso: string): string` (`YYYY-MM-DD HH:mm` local time, fallback `未知时间` for invalid/empty) and `formatFileSize(bytes: number): string` (`B`/`KB`/`MB` with one decimal for KB/MB, non-negative safe fallback `0 B`). Tests for formatting edge cases.
- `AppView` adds `'backup'`; `StudioPageProps` adds optional `onBackups?: () => void`; rail items add `{ id: 'backup', label: '备份', onSelect: onBackups }` when provided (after 故事医生); App passes `onBackups={() => navigate('backup')}` and renders `<BackupPage api={api} onBack={() => navigate('studio')} />` for `'backup'`; existing flows unchanged.
- `BackupPage` props `{ api: UiApi; onBack: () => void }`:
  - AppShell topbar subtitle `备份与分享`, `返回工作室` button calling onBack; header eyebrow `备份`, h1 `备份与分享`, subtitle describing backups/restore/zip sharing.
  - Loads `api.backups.list()` on mount; loading skeleton/status; error alert `备份载入失败` + message + `重试`; ready state `{ backups, retention }`.
  - Retention form: label `保留备份数量`, input id/label, numeric value initialized from loaded retention (string state; refresh when load succeeds without clobbering user edits? On initial load set; after save use returned value), hint text about keeping newest N and pruning on next backup; button `保存保留策略`: client validation integer 1–50 else inline error `请输入 1 到 50 之间的整数` (no API call); busy disables button; calls `api.backups.setRetention({ retention })`, updates list/retention from returned view, success status `保留策略已保存`; error alert/message `保存失败：…`.
  - `立即备份` primary button: busy `backingUp`; calls `api.backups.create()`, adopts returned list view, success `已创建备份`; error `备份失败：…`; disabled while busy.
  - Backup list section `备份记录`: empty text `还没有备份。`; each item shows reason label (`manual`: `手动备份`, `auto_open`: `打开前自动备份`, `auto_close`: `关闭时自动备份`, `daily`: `每日备份`, `pre_migration`: `迁移前备份`), `formatDateTime(createdAt)`, `formatFileSize(sizeBytes)`, and `文件缺失` badge when `!exists`; actions `恢复` (disabled if `!exists` or busy) and `删除`.
  - Inline confirmation: clicking `恢复` shows `确认恢复到此备份？当前项目数据会被覆盖。` with `确认恢复`/`取消`; clicking `删除` shows `确认删除这份备份？` with `确认删除`/`取消`; cancelling resets; confirming calls `api.backups.restore({ backupId })` (then reloads list via `api.backups.list()` and shows `已从备份恢复项目`) or `api.backups.delete({ backupId })` (adopts returned list view and shows `已删除备份`); errors `恢复失败：…` / `删除失败：…`; confirm buttons disabled while busy; state resets after completion.
  - Archive section `项目压缩包`: description noting `.zip` contains `project.json`, `project.db`, assets; excludes lock/backup/export snapshots; button `导出项目压缩包` (disabled while exporting): calls `api.app.pickPath({ kind: 'folder' })`; `null` → no call/no error; else calls `api.projects.exportArchive({ destinationDir })`; success status `已导出项目压缩包：${path}`; picker error alert `无法选择导出目录` + message; export error alert `导出失败` + message; busy status `正在导出…`.
  - Uses existing design tokens/classes (reuse `import-card`/`import-field`/`import-label`/`import-input`/`import-actions` plus new `backup-*` classes in app.css); no new dependencies.
- `ImportPage`: `ImportMode` adds `'archive'`; third tab `导入项目压缩包`; state for archive path/hint/pickerError/importing/error; input label `项目压缩包路径` (maxLength 4096, placeholder e.g. `D:/分享/星海.zip`), button `选择文件` calling `api.app.pickPath({ kind: 'archive' })` fills path and clears prior hint/error; hint text `支持 Novel Studio 导出的 .zip 项目压缩包（包含 project.json 与 project.db）。`; button `导入项目压缩包`: blank → hint `请选择项目压缩包` no API; calls `api.projects.importArchive({ path: trimmed })`; success calls `onImported(summary.id)`; error alerts `无法选择路径` / `导入失败` + typed message; busy status `正在导入项目压缩包…`; editing path clears errors; mode switches preserve each mode's input; update header subtitle to mention project archives.
- Tests: BackupPage ~15 cases (initial load/render, loading/error/retry, back, create success/list update/error/busy, restore confirmation/no-call-before-confirm/cancel/call+reload/success/error/missing-file disabled, delete confirm/cancel/call/returned list/success/error, retention validation no-call/save payload/update/error, export picker cancel/export call+path/error/picker error/busy); ImportPage archive tests (tab default switch/preserved input, blank validation, picker kind archive + fill + cancel + error, import success payload trimmed + onImported, error alert keeps form usable, busy); StudioPage rail 备份 shown/clicked when prop present; App navigation studio→backup→studio; format tests.

---

### Task 7: End-to-end M9 flow, documentation, and closeout

**Files:**
- Create: `packages/server/src/integration/m9Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-17-novel-studio-m9-backup-share-closeout.md`
- Test: full gates

**Interfaces:**
- Integration fixture follows `m8Flow.test.ts`: temp workspace/library, real v8 project DB + v3 library DB, `ProjectRegistry` with injectable `now`, `ManuscriptImportService`, `ChapterRepository`, `StyleProfileRepository` (or raw SQL) and `readZip`/`buildZip`; cleanup with retries in `finally`; assert library v3 / project v8.
- Scenarios:
  1. **Backup lifecycle:** import manuscript project `星海` (2 canon chapters, total words), registry with controllable clock: open creates `daily` backup; manual `backup()` row/file (`schema_version=8`, size matches, file opens and contains canon chapters); mutate state (e.g. save project style profile `mutated`); close creates `auto_close`; reopen same UTC date creates `auto_open`; next date open creates `daily`; `setBackupRetention(2)` persists in `app_settings` and subsequent `backup()` prunes oldest rows + files leaving 2 newest; `listBackups`/`getBackupListView` order/fields/existence; restore the post-import manual backup while active → restored DB has 2 canon chapters, mutated style profile absent, project id same, counts/schema synced, active stays usable, no extra backup rows; restore a tampered/corrupt backup rejected with project contents intact; delete a backup removes file + row; missing file row still deleted; state all along has no leftover temp files.
  2. **Archive export → import roundtrip:** project with lock file, assets file, custom root file, backups, exports content; `exportArchive` to destination dir returns path `<sanitized>-<id8>.zip` and size; archive entries via `readZip`: `project.json` exact, `project.db` snapshot containing canon chapters and committed WAL-only write (e.g. style profile saved while active), `assets/...`, custom file; excludes lock/backups/exports; source folder file list + hashes unchanged; importing into a second workspace/library yields new project id, folder in new workspace, manifest/DB id rewritten, title/genre/counts preserved, canon chapters byte-equal, assets + custom file preserved, no lock, no backups/exports; opening imported project works; importing the same archive again creates a second distinct project; invalid cases leave second library/workspace unchanged: missing path, wrong extension, corrupt zip bytes, archive missing `project.json`, missing `project.db` (built with `buildZip`), corrupt manifest, corrupt DB, schema 999 (`SCHEMA_TOO_NEW`), unsafe path archive (built manually or via tampered zip) → `项目压缩包无效`; no `.archive-import-*` staging directories remain.
  3. **IPC end-to-end:** build handlers with the real registry/library/usage/exportRecords and stubbed AI/pickPath; open the imported project via `projects:open`; call `backups:list` (initial auto snapshot), `backups:create` (manual row appears first), `projects:exportArchive`, `projects:importArchive` (new project), `backups:restore`/`backups:delete`/`backups:setRetention` through the handler map, asserting envelopes, active scoping (`NOT_FOUND('备份不存在')` for a foreign/unknown backup), runtime refresh after restore (subsequent `chapters:list`/`style:get` read restored data), and input rejection envelopes; `app:pickPath({ kind: 'archive' })` reaches injected picker.
- Docs: README intro updated to M9; new `## M9 范围与限制` after M8 section (archive export/import format/limits/exclusions, backup list/create/restore/delete/retention/auto reasons, UI entries, IPC 63→70, no schema changes/no deps, manual smoke steps 25–27 inserted before quit step and step renumbered, limits/deferrals, note no Electron smoke without provider/font? backup/archive need no AI and manual steps can be executed when Electron available); update `docs/02-data-model.md` with `### 4.16 M9 备份、恢复与项目压缩包实现说明` before `## 5` and adjust earlier deferred notes (`§4.15 M8 明确未实现`, `§9`导出格式 mentions) to reference M9; closeout mirrors M8 closeout with actual gate counts, TDD notes, scenarios, rulings (R1–R6), manual smoke note, deferred list (PDF/font, AI import extraction/Bible/DOCX conversion, series/multi-window, Bible/plan/anchor impact, LLM semantic impact/closure, currency budget, batch inbox/export cancel, auto L2, entity extraction/merge/progression, eval harness, plan/anchor editing, multi-provider management, userData migration/cleanup, backup locking/pinning, L3-before-export, scheduled/daily background backup independent of open).

---

## Self-Review

- **Spec coverage:** backup/restore/retention/auto backups (§11.5, §6.3, user guide §13.2), project archive sharing/import (user guide §13.2, design §6.9/§11.5, §15.6), settings data backup UI (§5.12/§5.13), path picker extension.
- **Type consistency:** Task 2 defines core types/schemas/channels consumed by Tasks 3–7; Task 1 reader consumed by Task 3 import; Task 4 registry methods consumed by Task 5 handlers; Task 5 UI API/mocks consumed by Task 6 pages; Task 7 consolidates.
- **Review Focus mapping:** ZIP safety Task 1/3/7; archive fidelity/isolation Task 3/7; backup correctness Task 4/7; restore safety via IPC Task 5/7; UI flows Task 6/7.
- **Task order:** 1→3, 2→3/4/5 (types first), 3/4→5→6→7; Task 4 independent of Task 3; Task 7 last.
