# Novel Studio M1 Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the M1 vertical slice: a local-first desktop app that creates/switches projects, turns a story seed into an AI-generated blueprint through a swappable provider, and lets the author edit/approve that blueprint.

**Architecture:** npm-workspaces monorepo with four packages: `core` (domain types, Zod schemas, IPC contracts), `server` (SQLite library/project DBs, repositories, AI providers, blueprint services, jobs), `ui` (React screens/components), `desktop` (Electron main/preload/renderer shell). The main process owns SQLite, AI calls, and keys; the renderer talks only through typed IPC.

**Tech Stack:** Electron 33+, electron-vite, React 19, TypeScript 5.5+ (strict), SQLite via better-sqlite3 + Drizzle ORM, Zod, Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`), Vitest, Testing Library, plain CSS design tokens (Tailwind deferred), npm workspaces.

**Spec:** `docs/01-design.md`, `docs/02-data-model.md`, `docs/03-ui-design.md`, `docs/04-user-guide.md`, `prototype/`

## Milestone Roadmap

| 里程碑 | 范围 | 交付 |
|---|---|---|
| **M1 地基（本计划）** | 库/项目/创建、SQLite schema、AI 设置、种子→蓝图、蓝图审批、基础 UI | 可建项目、生成并审批蓝图 |
| M2 生成 | 规划、章节草稿、上下文装配、摘要、草稿/Canon、编辑器 | 从蓝图生成第一章并定稿 |
| M3 一致性 | 事实抽取、三重时间、认知、L0、伏笔 | 硬冲突能拦截；状态切片可用 |
| M4 审阅 | L1、问题面板、Context Inspector | 每章审阅可用；成本可见 |
| M5 修订 | 差异、依赖图、影响分析、修复流程 | 改第 3 章能列出下游影响并修复 |
| M6 长篇/质量 | L2/L3、风格/craft、导入/导出、多项目打磨 | 10–50 万字级可用；评测达标 |

M2–M6 各自在进入前单独写计划；本计划只详细拆 M1。

## M1 Scope

**In scope**
- npm-workspaces monorepo + Electron shell + typed IPC.
- Library DB and per-project DB with idempotent migrations.
- Project create/list/open/switch/close/delete/rename; folder layout; manifest; lock; backup.
- AI provider settings + encrypted key storage + fake provider + OpenAI-compatible + Anthropic adapters.
- Seed intake (premise, anchors, gaps, directions) and blueprint generation (entities, Bible entries, anchors, volume/arc/chapter plan).
- Blueprint persistence, anchor approval, simple edits, blueprint approval.
- Persistent job table + polling; usage ledger.
- UI: Library, New Project wizard (seed/understanding/directions/generate), Blueprint Review, AI Settings.
- Unit/integration tests with fake provider; manual Electron smoke.

**Out of scope (M2+)**
- Chapters, editor, facts, knowledge, L0/L1 review, impact analysis, foreshadow ledger, summaries, import/export, series, multi-window, streaming tokens, block-level regeneration, Tailwind.

## Global Constraints

- Node >= 20.19; npm >= 10; Electron >= 33; TypeScript >= 5.5 with `strict: true`; React >= 19; Vite >= 5; better-sqlite3 >= 11; Drizzle ORM >= 0.36; Zod >= 3.23; `ai` current stable (v5+).
- No `any` in exported APIs; unknown inputs enter through Zod.
- Every IPC request/response is Zod-validated at the main boundary; every AI output is Zod-validated before persistence.
- AI keys live only in the main process via `SecretStore` (Electron `safeStorage`); renderer/IPC views contain only `hasKey` + masked hint. Tests use `MemorySecretStore`; no network.
- SQLite: WAL, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`; every multi-row write in a transaction; migrations idempotent and forward-only.
- One active project per window; `project.lock` prevents a second writer; jobs are not canceled by UI navigation.
- User-facing copy is Chinese; use the design tokens in `docs/03-ui-design.md` §2. Internal identifiers are English snake_case/camelCase.
- Commit at the end of every task. Run `npm run typecheck`, `npm test`, `npm run lint` before each commit.
- Do not build M2+ features; leave TODOs only where the spec explicitly defers them.

## Review Focus

1. **better-sqlite3 ABI under Electron** — the native module must load inside Electron, not only system Node. Tested in Task 3 (load check) and Task 14 (Electron smoke).
2. **Malformed/partial AI output** — invalid JSON or schema must fail loudly with a typed error, never persist half a blueprint. Tested in Task 7 and Task 8.
3. **Windows/Chinese folder names** — titles with `?*:/\|<>"`, trailing dots/spaces, or long Chinese names must produce a safe folder without collisions. Tested in Task 5.
4. **Key leakage** — no plaintext key in any IPC response, renderer state, log, or project folder. Tested in Task 6 and Task 9.
5. **Active project switching** — opening B closes A's DB, A's jobs remain resumable, and A's blueprint does not leak into B. Tested in Task 5 and Task 14.
6. **Cancellation/partial writes** — canceling a blueprint job leaves no partial entities/anchors/plans. Tested in Task 8.
7. **Migration rerun/crash** — applying migrations twice is a no-op; a failed migration leaves `schema_migrations` unchanged. Tested in Task 3 and Task 4.

---

### Task 1: Monorepo scaffold, Electron shell, test harness

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`, `.prettierrc`, `eslint.config.js`, `README.md`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`, `packages/core/src/version.ts`, `packages/core/src/version.test.ts`
- Create: `packages/server/package.json`, `packages/server/tsconfig.json`, `packages/server/src/index.ts`
- Create: `packages/ui/package.json`, `packages/ui/tsconfig.json`, `packages/ui/src/index.ts`, `packages/ui/src/App.tsx`, `packages/ui/src/styles/tokens.css`
- Create: `apps/desktop/package.json`, `apps/desktop/tsconfig.json`, `apps/desktop/electron.vite.config.ts`
- Create: `apps/desktop/src/main/index.ts`, `apps/desktop/src/preload/index.ts`, `apps/desktop/src/renderer/index.html`, `apps/desktop/src/renderer/index.tsx`

**Interfaces:**
- Produces: workspace packages `@novel-studio/core`, `@novel-studio/server`, `@novel-studio/ui`, `@novel-studio/desktop`.
- Produces: `APP_NAME = 'Novel Studio'`, `APP_VERSION` in core; `window.novelStudio.getVersion(): Promise<string>` in preload.
- Produces root scripts: `dev`, `build`, `typecheck`, `test`, `lint`, `rebuild:native`.

- [ ] **Step 1: Initialize root workspace**

The controller has already initialized git and created the isolated worktree; do not run `git init`. Create root `package.json` with `"private": true`, workspaces `["packages/*", "apps/*"]`, and scripts:

```json
{
  "scripts": {
    "dev": "npm run dev -w @novel-studio/desktop",
    "build": "npm run build -w @novel-studio/desktop",
    "typecheck": "npm run typecheck -ws --if-present",
    "test": "npm run test -ws --if-present",
    "lint": "eslint . --ext .ts,.tsx",
    "rebuild:native": "electron-rebuild -f -w better-sqlite3"
  }
}
```

Create `tsconfig.base.json` with `strict: true`, `target: ES2022`, `moduleResolution: Bundler`, `skipLibCheck: true`. Add `.gitignore` for `node_modules`, `dist`, `out`, `.proto-shots`, `.worktrees`, `.superpowers`, `*.tsbuildinfo`, `*.log`, `*.db-wal`, `*.db-shm`.

- [ ] **Step 2: Create the four package skeletons**

Each package gets a `package.json` with `"name"`, `"version": "0.1.0"`, `"private": true`, and a `typecheck` script. `core` and `server` use `tsc --noEmit`; `ui` uses `tsc --noEmit`; `desktop` uses `tsc --noEmit` plus electron-vite build.

`packages/core/src/version.ts`:

```ts
export const APP_NAME = 'Novel Studio'
export const APP_VERSION = '0.1.0'
```

`packages/core/src/version.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { APP_NAME, APP_VERSION } from './version'

describe('app identity', () => {
  it('has the product name', () => expect(APP_NAME).toBe('Novel Studio'))
  it('has a semver version', () => expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/))
})
```

- [ ] **Step 3: Create the Electron shell**

`apps/desktop/electron.vite.config.ts` configures `main`, `preload`, `renderer`; renderer root is `apps/desktop/src/renderer`; use `externalizeDepsPlugin()` so native/Node deps stay external. `main/index.ts` creates a 1440×900 `BrowserWindow` with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, loads the renderer. `preload/index.ts` exposes `{ getVersion: () => ipcRenderer.invoke('app:getVersion') }` via `contextBridge`. Main registers `app:getVersion` returning `APP_VERSION`.

`packages/ui/src/App.tsx` renders a placeholder page with `APP_NAME` and “M1 地基”; `apps/desktop/src/renderer/index.tsx` imports `@novel-studio/ui` and the tokens CSS, renders `<App />`.

- [ ] **Step 4: Verify scaffold**

Run:
- `npm install`
- `npm run typecheck` → 0 errors
- `npm test` → version tests pass
- `npm run lint` → 0 errors
- `npm run dev` → Electron window opens showing “Novel Studio / M1 地基”

- [ ] **Step 5: Commit**

```bash
git add .
git commit -m "chore: scaffold monorepo and Electron shell"
```

---

### Task 2: Core domain model, Zod schemas, IPC contracts

**Files:**
- Create: `packages/core/src/ids.ts`, `packages/core/src/time.ts`, `packages/core/src/enums.ts`, `packages/core/src/errors.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/ipc.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/ids.test.ts`, `packages/core/src/schemas.test.ts`, `packages/core/src/ipc.test.ts`

**Interfaces:**
- Produces: `newId(): string`, `nowIso(): string`.
- Produces enums: `PermissionMode = 'director' | 'auto' | 'chapter'`; `ReviewPreset = 'fast' | 'standard' | 'deep'`; `EntityType`; `AnchorType`; `AnchorHardness`; `PlanLevel`; `JobStatus`; `AiProtocol`.
- Produces: `ProjectCreateInput`, `ProjectSummary`, `ProjectManifest`, `BlueprintIntake`, `BlueprintDirection`, `DraftEntity`, `DraftBibleEntry`, `DraftAnchor`, `DraftPlanItem`, `BlueprintDraft`, `BlueprintView`, `AiSettingsInput`, `AiSettingsView`, `JobRecord`, `IpcResult<T>`.
- Produces: `IpcChannels` constant map, `IpcContract` type map, and `IpcChannel = keyof IpcContract`.
- Produces: `AppError` with `code`, `message`, `details?`; `AppErrorCode` union.

- [ ] **Step 1: Write failing tests**

`ids.test.ts`: `newId()` matches UUID v4; 1,000 IDs are unique. `nowIso()` parses to a finite date and ends with `Z`.
`schemas.test.ts`: valid `ProjectCreateInput` passes; empty title fails; invalid `PermissionMode` fails; a valid `BlueprintDraft` fixture passes; a plan item with unknown level fails; `AiSettingsInput` rejects empty `baseUrl` and empty `apiKey`.
`ipc.test.ts`: every `IpcChannels` value is a unique string and matches `^(app|projects|ai|blueprint|jobs):`.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/core`. Expected: FAIL because modules do not exist.

- [ ] **Step 3: Implement the core modules**

Define the key types exactly:

```ts
export interface ProjectCreateInput {
  title: string
  genre?: string
  targetLength?: number
  permissionMode: PermissionMode
  reviewPreset: ReviewPreset
}

export interface ProjectSummary {
  id: string
  name: string
  genre: string | null
  status: 'active' | 'archived' | 'trash'
  folderPath: string
  wordCount: number
  chapterCount: number
  lastOpenedAt: string | null
  createdAt: string
  pinned: boolean
}

export interface BlueprintDirection {
  id: string
  title: string
  tone: string
  summary: string
}

export interface BlueprintAnchorInput {
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
}

export interface BlueprintIntake {
  premise: string
  anchors: BlueprintAnchorInput[]
  gaps: string[]
  directions: BlueprintDirection[]
}

export interface DraftEntity {
  key: string
  type: EntityType
  name: string
  aliases: string[]
  summary: string
}

export interface DraftBibleEntry {
  entityKey: string | null
  kind: 'trait' | 'rule' | 'axiom' | 'constraint' | 'background' | 'voice' | 'other'
  title: string
  content: string
}

export interface DraftAnchor {
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
  targetChapterStart?: number
  targetChapterEnd?: number
}

export interface DraftPlanItem {
  key: string
  level: 'volume' | 'arc' | 'chapter'
  title: string
  summary: string
  beats: string[]
  children: DraftPlanItem[]
}

export interface BlueprintDraft {
  premise: string
  storyContract: {
    genre: string
    tone: string
    themes: string[]
    audience: string
    endingDirection: string
  }
  entities: DraftEntity[]
  bibleEntries: DraftBibleEntry[]
  anchors: DraftAnchor[]
  plan: DraftPlanItem[]
}
```

`BlueprintView` includes persisted rows: `{ premise, storyContract, entities, bibleEntries, anchors, planItems, mustAnchorCount, approvedMustAnchorCount, approved }`.

Use Zod schemas in `schemas.ts` mirroring these types, with `.strict()` where appropriate. Use `IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } }`.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/core` and `npm run typecheck -w @novel-studio/core`. Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): add domain types, schemas, and IPC contracts"
```

---

### Task 3: SQLite foundation, library DB, migrations

**Files:**
- Create: `packages/server/src/db/sqlite.ts`, `packages/server/src/db/migrate.ts`, `packages/server/src/db/librarySchema.ts`
- Create: `packages/server/src/db/migrations/library/001_init.sql`
- Test: `packages/server/src/db/migrate.test.ts`, `packages/server/src/db/librarySchema.test.ts`
- Modify: `packages/server/package.json` (add better-sqlite3, drizzle-orm, @types/better-sqlite3)
- Modify: `apps/desktop/package.json` (add @electron/rebuild dev dependency)

**Interfaces:**
- Produces: `openSqlite(path: string): Database` applying WAL/foreign_keys/busy_timeout/synchronous.
- Produces: `applyMigrations(db: Database, dir: string, label: string): void` reading `NNN_*.sql` in lexical order and recording `schema_migrations(version, description, applied_at)`.
- Produces library Drizzle tables: `projects`, `appSettings`, `aiProviders`, `usageLedger`, `backups`, `schemaMigrations`.

- [ ] **Step 1: Write failing tests**

`migrate.test.ts`:
- Applying `001_init.sql` to a temp DB creates `projects`, `app_settings`, `ai_providers`, `usage_ledger`, `backups`, `schema_migrations`.
- Applying again adds no rows to `schema_migrations` and does not throw.
- A migration file that throws leaves `schema_migrations` unchanged (run in a transaction).
- `openSqlite` sets `journal_mode=wal`, `foreign_keys=1`.

`librarySchema.test.ts`: inserting a valid project row returns it with ISO timestamps; a duplicate `folder_path` throws.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL (modules missing).

- [ ] **Step 3: Implement SQLite + migrations**

`migrate.ts` sorts files, validates names `^\d{3}_.+\.sql$`, starts a transaction per migration, executes SQL, inserts the version, commits. On error, rollback and rethrow. `schema_migrations.version` is INTEGER PK.

`migrate.ts` creates `schema_migrations` before applying. `001_init.sql` defines the M1 library tables from `docs/02-data-model.md` §2: `projects`, `app_settings`, `ai_providers`, `usage_ledger`, `backups`. Use TEXT UUID ids, ISO timestamps, `CHECK` for status enums, and indexes on `projects.status`, `projects.last_opened_at`.

Add `@electron/rebuild` and run `npm run rebuild:native` once; record the command in README. The load check is: `node -e "const D=require('better-sqlite3'); new D(':memory:').close(); console.log('sqlite ok')"` for system Node; Electron load is verified in Task 14.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server apps/desktop/package.json package-lock.json
git commit -m "feat(server): add SQLite foundation and library migrations"
```

---

### Task 4: Project DB schema, migrations, repositories

**Files:**
- Create: `packages/server/src/db/projectSchema.ts`
- Create: `packages/server/src/db/migrations/project/001_init.sql`
- Create: `packages/server/src/repositories/entities.ts`, `bible.ts`, `anchors.ts`, `plans.ts`, `audit.ts`
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/server/src/repositories/repositories.test.ts`

**Interfaces:**
- Produces: `applyProjectMigrations(db: Database): void`.
- Produces project tables: `project`, `entities`, `entity_aliases`, `bible_entries`, `anchors`, `plan_items`, `plan_revisions`, `audit_log`, `jobs`, `schema_migrations` (M1 subset from `docs/02-data-model.md` §4).
- Produces repositories:
  - `EntityRepository.create(input: NewEntity): EntityRow`, `list(): EntityRow[]`, `findById(id)`, `update(id, patch)`.
  - `BibleRepository.create/list/update`.
  - `AnchorRepository.create/list/approve/update`.
  - `PlanRepository.replaceTree(items: FlatPlanItem[]): void`, `list(): PlanItemRow[]`.
  - `AuditRepository.append(entry: AuditEntry): void`.

- [ ] **Step 1: Write failing tests**

`projectMigrations.test.ts`: creates all M1 tables; applying twice is a no-op; `project` accepts exactly one row (enforced by app, not DB); `foreign_keys` cascade for `entity_aliases`/`bible_entries`.

`repositories.test.ts`: entity create/list/update; alias unique per entity; anchor approve sets `approved_at`; plan tree replace is atomic (a failing insert leaves the old tree intact); audit append returns rows in order.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL.

- [ ] **Step 3: Implement the M1 project schema and repositories**

`applyProjectMigrations` creates `schema_migrations` before applying. `001_init.sql` creates the M1 columns exactly as `docs/02-data-model.md` §4 defines them, except `arcs`/`volumes`/`chapters`/`facts`/`summaries`/`reviews`/`change_sets` are deferred. `plan_items` keeps nullable `arc_id`/`volume_id`/`chapter_id` TEXT columns for forward compatibility. `jobs` includes `type`, `status`, `progress`, `input_json`, `output_json`, `error`, `cancel_requested`, timestamps.

Repositories are thin functions over Drizzle; `PlanRepository.replaceTree` deletes and re-inserts inside `db.transaction`. `AuditRepository.append` writes `entity_type`, `entity_id`, `action`, `after_json`, `actor`, `reason`.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server
git commit -m "feat(server): add project schema and repositories"
```

---

### Task 5: Workspace, project registry, lifecycle, backups

**Files:**
- Create: `packages/server/src/projects/workspace.ts`, `lock.ts`, `backup.ts`, `registry.ts`
- Test: `packages/server/src/projects/workspace.test.ts`, `packages/server/src/projects/registry.test.ts`

**Interfaces:**
- Produces: `sanitizeFolderName(title: string): string`; `makeProjectFolderName(title: string, id: string): string`.
- Produces: `ProjectRegistry`:
  ```ts
  class ProjectRegistry {
    constructor(deps: { library: Database; workspaceDir: string; now?: () => string })
    list(): ProjectSummary[]
    create(input: ProjectCreateInput): ProjectSummary
    open(projectId: string): ProjectSummary
    getActive(): { summary: ProjectSummary; db: Database } | null
    close(): void
    delete(projectId: string): void
    rename(projectId: string, name: string): ProjectSummary
  }
  ```
- Produces: `acquireProjectLock(projectDir, pid, host): void`, `releaseProjectLock(projectDir): void`; stale lock takeover if PID is absent or timestamp is older than 24h.
- Produces: `backupProjectDatabase(projectDir, reason): string`.

- [ ] **Step 1: Write failing tests**

`workspace.test.ts`:
- `sanitizeFolderName('星海拾荒者')` → non-empty ASCII-safe-ish folder name or stable hash; never contains `?*:/\|<>"`, trailing dot/space, or reserved Windows names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…).
- `makeProjectFolderName` appends the short id and is unique for titles that sanitize to the same string.
- Manifest write/read round-trips `{ schemaVersion, projectId, title, genre, premise, createdAt }`.

`registry.test.ts`:
- `create` makes the folder, `project.json`, `project.db`, `assets/`, `exports/`, `backups/`, and a library row.
- `list` returns newest first.
- `open` sets `last_opened_at`, applies project migrations, and acquires the lock.
- Opening a second project closes the first DB; reopening A works.
- A second writer on the same project throws `PROJECT_LOCKED`.
- `delete` moves the folder to the app trash path (or marks status `trash`) and removes it from active list.
- `backupProjectDatabase` creates a timestamped copy and a `backups` row; a backup failure does not corrupt the project.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL.

- [ ] **Step 3: Implement workspace and registry**

Use `node:path`/`node:fs`. Default workspace is injected; desktop passes `app.getPath('documents') + '/Novel Studio'`. Project folder name = sanitized title + `-` + first 8 chars of UUID. `project.json` is written atomically (tmp + rename). `project.db` is created via `openSqlite` + `applyProjectMigrations`. Insert the library row and project row in the same logical operation; if the project row fails, delete the folder and rethrow. Open closes the previous active project and releases its lock. `delete` moves the folder under `<workspace>/.trash/<id>` and sets `projects.status='trash'`. `backupProjectDatabase` copies the SQLite file with `db.backup()` or file copy after a WAL checkpoint; record size/reason.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server
git commit -m "feat(server): add project workspace, registry, and backups"
```

---

### Task 6: Secret store, AI providers, AI settings

**Files:**
- Create: `packages/server/src/secrets/secretStore.ts`, `memorySecretStore.ts`
- Create: `packages/server/src/ai/types.ts`, `providers/fake.ts`, `providers/openaiCompatible.ts`, `providers/anthropic.ts`, `settings.ts`, `usage.ts`
- Create: `apps/desktop/src/main/secretStore.ts`
- Test: `packages/server/src/ai/settings.test.ts`, `packages/server/src/ai/providers/fake.test.ts`, `packages/server/src/ai/providers/httpProviders.test.ts`

**Interfaces:**
- Produces: `SecretStore { get(key): Promise<string|null>; set(key, value): Promise<void>; delete(key): Promise<void> }`.
- Produces: `AiProvider { generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>>; testConnection(): Promise<void> }`.
- Produces: `createAiProvider(config: AiProviderConfig, secret: string): AiProvider`.
- Produces: `AiSettingsService`:
  ```ts
  getView(): Promise<AiSettingsView>
  save(input: AiSettingsInput): Promise<AiSettingsView>
  clearKey(providerId: string): Promise<AiSettingsView>
  testConnection(providerId: string): Promise<{ ok: boolean; message: string }>
  resolve(providerId?: string): Promise<{ provider: AiProvider; model: string; providerId: string }>
  ```
- Produces: `FakeAiProvider` with `enqueue(response)` / `calls`.

- [ ] **Step 1: Write failing tests**

`settings.test.ts`:
- Saving a provider with key stores the key only in `MemorySecretStore`; `getView()` returns `hasKey: true` and a mask like `sk-…abcd`, never the plaintext.
- `clearKey` removes it and `hasKey` becomes false.
- Invalid base URL/empty key is rejected by Zod.
- `resolve()` throws `AI_NOT_CONFIGURED` when no key/provider.

`fake.test.ts`: fake returns queued objects in order and records `system`/`prompt`/`model`.

`httpProviders.test.ts`: mock global `fetch`; OpenAI-compatible sends `Authorization: Bearer`, posts to `/chat/completions`, and maps `usage`; Anthropic sends `x-api-key` + `anthropic-version` and parses `content[0].text`; both throw typed `AI_HTTP_401`/`AI_HTTP_TIMEOUT` on failures. No real network.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL.

- [ ] **Step 3: Implement providers and settings**

`AiSettingsService` uses the library DB `ai_providers` table and `app_settings` key `ai.defaultProviderId`. `key_ref = 'ai:' + providerId`. `getView` computes `keyMask` in the main process via `maskSecret()`; never returns the key. `resolve` decrypts the key, builds the provider, and selects the model (`ai_settings_json` override or `default_model`).

`OpenAiCompatibleProvider` uses Vercel AI SDK `generateObject` with `createOpenAI({ baseURL, apiKey })`; if the SDK rejects JSON schema, fall back to a prompt that demands JSON and parse with `extractJson()` + Zod. `AnthropicProvider` uses `createAnthropic` + `generateObject`. `testConnection` uses a provider-specific models endpoint (`GET /models`) with a 10s timeout.

`apps/desktop/src/main/secretStore.ts` implements `SecretStore` with `safeStorage.encryptString/decryptString`, storing base64 ciphertext in `userData/ai-secrets.json` via atomic write; if `safeStorage.isEncryptionAvailable()` is false, throw `SECURE_STORAGE_UNAVAILABLE` rather than storing plaintext.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server apps/desktop/src/main/secretStore.ts
git commit -m "feat(ai): add secret store, providers, and settings"
```

---

### Task 7: Seed intake and blueprint generation

**Files:**
- Create: `packages/server/src/ai/prompts.ts`
- Create: `packages/server/src/services/blueprintService.ts`
- Test: `packages/server/src/services/blueprintService.test.ts`

**Interfaces:**
- Produces: `PROMPT_VERSIONS = { intake: 1, blueprint: 1 }`.
- Produces: `BlueprintService.intake(input: { seed: string; provider: AiProvider; model: string; signal?: AbortSignal }): Promise<BlueprintIntake>`.
- Produces: `BlueprintService.generate(input: { intake: BlueprintIntake; direction: BlueprintDirection; provider: AiProvider; model: string; signal?: AbortSignal }): Promise<BlueprintDraft>`.

- [ ] **Step 1: Write failing tests**

`blueprintService.test.ts` with `FakeAiProvider`:
- Intake returns a valid `BlueprintIntake` from fixture; the request prompt contains the seed verbatim.
- Generate returns a valid `BlueprintDraft`; the request contains the selected direction title/summary and the intake anchors.
- Invalid intake JSON (missing `directions`, empty premise) fails with `AI_INVALID_OUTPUT`, not a thrown Zod stack.
- Invalid blueprint JSON fails with `AI_INVALID_OUTPUT`; the provider is called twice (repair retry) and then fails.
- Chinese seed/anchors round-trip without mojibake.
- `AbortSignal` aborts and throws `AI_CANCELLED`.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL.

- [ ] **Step 3: Implement prompts and service**

`prompts.ts` exports `INTAKE_SYSTEM`, `buildIntakePrompt(seed)`, `BLUEPRINT_SYSTEM`, `buildBlueprintPrompt(intake, direction)`. The system prompts are Chinese, state “只输出 JSON，不要 Markdown 围栏”, and describe the exact schema keys. The intake prompt asks for: premise, 3–8 anchors, 3–6 gaps, 2–3 directions. The blueprint prompt asks for: storyContract, 4–12 entities, 5–15 Bible entries, anchors (must/should), and a 1–3 volume plan with 3–8 chapters each; every chapter has 1–4 beats.

`BlueprintService` calls `provider.generateObject({ schema: BlueprintIntakeSchema, ... })`, maps Zod/AI errors to `AppError('AI_INVALID_OUTPUT')`, and retries once with a repair prompt that includes the validation error. It never persists; persistence is Task 8. `AbortSignal` is passed through.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server
git commit -m "feat(blueprint): add seed intake and blueprint generation"
```

---

### Task 8: Blueprint persistence, approval, job runner, usage ledger

**Files:**
- Create: `packages/server/src/repositories/blueprintRepository.ts`
- Create: `packages/server/src/jobs/jobRepository.ts`, `jobRunner.ts`
- Create: `packages/server/src/services/blueprintJobService.ts`
- Test: `packages/server/src/repositories/blueprintRepository.test.ts`, `packages/server/src/jobs/jobRunner.test.ts`, `packages/server/src/services/blueprintJobService.test.ts`

**Interfaces:**
- Produces: `BlueprintRepository`:
  ```ts
  saveDraft(draft: BlueprintDraft): BlueprintView
  get(): BlueprintView | null
  approveAnchor(anchorId: string): BlueprintView
  updateAnchor(id: string, patch: { title?: string; description?: string; hardness?: AnchorHardness }): BlueprintView
  updateEntity(id: string, patch: { name?: string; summary?: string }): BlueprintView
  updateBibleEntry(id: string, patch: { title?: string; content?: string }): BlueprintView
  updatePlanItem(id: string, patch: { title?: string; summary?: string }): BlueprintView
  approve(): BlueprintView
  ```
- Produces: `JobRunner.start<T>(type: JobType, input: unknown, handler: (ctx: JobContext) => Promise<T>): JobRecord`; `get(id)`, `cancel(id)`.
- Produces: `JobContext { signal: AbortSignal; progress(value: number): void }`.
- Produces: `BlueprintJobService` constructor deps `{ repo: BlueprintRepository; jobs: JobRunner; usage: UsageRepository; resolveAi: () => Promise<{ provider: AiProvider; model: string; providerId: string }> }`; `startIntake(...)`, `startGenerate(...)` returning `JobRecord`. Production wires `AiSettingsService.resolve`; tests wire a fake resolver.

- [ ] **Step 1: Write failing tests**

`blueprintRepository.test.ts`:
- `saveDraft` persists entities, aliases, Bible entries, anchors, plan items with parent links in one transaction.
- A draft with a duplicate entity key fails and leaves the DB empty (no partial rows).
- `approveAnchor` sets `approved_at`; `approve()` throws `BLUEPRINT_NOT_READY` until every `must` anchor is approved.
- `approve()` sets `plan_items.status='approved'`, writes an audit row, and `approved` becomes true.
- `update*` patches persist and do not change approval unexpectedly.
- `get()` returns null for an empty project.

`jobRunner.test.ts`: queued → running → done; progress updates; a throwing handler sets `error`; `cancel` aborts the signal and sets `cancelled`; a job survives a new `JobRunner` instance (persisted).

`blueprintJobService.test.ts`: with a fake provider, intake/generate jobs persist a blueprint; usage rows are recorded with feature `blueprint`; a canceled generate job leaves no blueprint.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server`. Expected: FAIL.

- [ ] **Step 3: Implement persistence, jobs, usage**

`saveDraft` maps `DraftEntity.key` → new UUID, creates aliases, resolves `BibleEntry.entityKey`, inserts anchors, and flattens the plan tree (parent_id + order). Wrap in `db.transaction`; delete existing M1 blueprint rows first. `approve()` requires `mustAnchorCount > 0` and all must anchors approved; sets plan status and audit.

`JobRunner` uses the `jobs` table; one job at a time (concurrency 1); updates progress in the DB; `cancel` sets `cancel_requested=1` and aborts the controller. `BlueprintJobService` composes `BlueprintService` + `BlueprintRepository` + `UsageRepository`; records usage after each AI call; the job output is the `BlueprintView`/`BlueprintIntake`.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server` and `npm run typecheck -w @novel-studio/server`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server
git commit -m "feat(blueprint): persist drafts, approval, jobs, and usage"
```

---

### Task 9: IPC handlers, preload bridge, typed UI client

**Files:**
- Modify: `packages/core/src/ipc.ts` (channels + `IpcContract`)
- Create: `packages/server/src/ipc/handlers.ts`
- Create: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/main/index.ts`, `apps/desktop/src/preload/index.ts`
- Create: `packages/ui/src/lib/api.ts`
- Test: `packages/server/src/ipc/handlers.test.ts`, `packages/ui/src/lib/api.test.ts`

**Interfaces:**
- Produces channels: `app:getInfo`, `projects:list`, `projects:create`, `projects:open`, `projects:close`, `projects:delete`, `projects:rename`, `ai:getSettings`, `ai:saveSettings`, `ai:clearKey`, `ai:testConnection`, `blueprint:intake`, `blueprint:generate`, `blueprint:get`, `blueprint:approveAnchor`, `blueprint:updateAnchor`, `blueprint:updateEntity`, `blueprint:updateBibleEntry`, `blueprint:updatePlanItem`, `blueprint:approve`, `jobs:get`, `jobs:cancel`.
- Produces: every handler returns `Promise<IpcResult<T>>`; input validated with Zod; errors mapped to `{ code, message }`.
- Produces: `UiApi` interface in `packages/ui/src/lib/api.ts` matching the channels, implemented by `window.novelStudio`.

- [ ] **Step 1: Write failing tests**

`handlers.test.ts` with fake services:
- `projects:list` returns `IpcResult.ok`; invalid input returns `ok:false` with `INVALID_INPUT`.
- `ai:getSettings` response JSON does not contain a known plaintext key.
- `blueprint:approve` maps `BLUEPRINT_NOT_READY` to `ok:false` with that code.
- `blueprint:get` with no active project returns `NO_ACTIVE_PROJECT`.
- `jobs:cancel` calls `runner.cancel` and returns the resulting job.
- Unknown channel is not registered.
- `jobs:get` returns a job or null.

`api.test.ts`: the UI client unwraps `ok:true` and throws `UiError` on `ok:false`; each method calls the expected channel with the expected payload.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/server` and `npm test -w @novel-studio/ui`. Expected: FAIL.

- [ ] **Step 3: Implement handlers and preload**

`createIpcHandlers(deps)` returns `Record<IpcChannel, (input: unknown) => Promise<IpcResult<unknown>>>`. Main registers them with `ipcMain.handle`; preload exposes `window.novelStudio.invoke(channel, payload)` via `contextBridge` (no Node APIs). The UI `ApiClient` wraps invoke and unwraps the result. Key responses are masked at the service layer; add a test asserting no `apiKey` string crosses.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/server`, `npm test -w @novel-studio/ui`, and `npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/server packages/ui apps/desktop
git commit -m "feat(ipc): add typed handlers, preload bridge, and UI client"
```

---

### Task 10: UI shell, design tokens, Library page

**Files:**
- Create: `packages/ui/src/styles/tokens.css` (design tokens from `docs/03-ui-design.md` §2)
- Create: `packages/ui/src/components/{AppShell,Topbar,Rail,Statusbar,Button,Badge,ProjectCard,EmptyState}.tsx`
- Create: `packages/ui/src/pages/LibraryPage.tsx`
- Modify: `packages/ui/src/App.tsx`
- Test: `packages/ui/src/pages/LibraryPage.test.tsx`, `packages/ui/src/components/ProjectCard.test.tsx`

**Interfaces:**
- Produces `App` with `api: UiApi` prop and internal view state `'library' | 'new' | 'settings' | 'blueprint'`.
- Produces `LibraryPage({ api, onNew, onOpen, onSettings })`.
- Produces `ProjectCard({ project })` with badges for status/word count/last opened.

- [ ] **Step 1: Write failing tests**

`LibraryPage.test.tsx`: empty API → “你脑子里那个故事，可以从一句话开始”; two projects render names and last-opened; clicking “新建故事” calls `onNew`; clicking a card calls `onOpen(id)`; loading shows skeleton; API error shows Chinese banner.

`ProjectCard.test.tsx`: title/name/genre/word count render; long title truncates; cover placeholder exists.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/ui`. Expected: FAIL.

- [ ] **Step 3: Implement the shell and Library**

Use CSS variables from the UI doc: paper `#F7F3EC`, ink `#1E1B17`, vermilion `#B4553C`, jade/gold/blue/danger. Use the three-column app shell when inside a project; Library is full-width. Keep M1 layout close to prototype P01. No Tailwind; plain CSS classes.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/ui` and `npm run typecheck -w @novel-studio/ui`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui
git commit -m "feat(ui): add design tokens, app shell, and library"
```

---

### Task 11: AI settings UI

**Files:**
- Create: `packages/ui/src/pages/SettingsPage.tsx`
- Create: `packages/ui/src/components/AiProviderForm.tsx`
- Test: `packages/ui/src/pages/SettingsPage.test.tsx`

**Interfaces:**
- Produces `SettingsPage({ api, onBack })`.
- Form fields: protocol (`openai_compatible`/`anthropic`), base URL, API key, default model, provider name; actions save, test connection, clear key.
- `AiSettingsView` drives masked key display (`hasKey` + `keyMask`).

- [ ] **Step 1: Write failing tests**

`SettingsPage.test.tsx`: empty state shows “先配置 AI”; saving calls `ai.saveSettings` with typed payload; a saved key shows “已保存 · sk-…abcd” and never the plaintext; test connection shows success/failure Chinese message; clear key asks for confirmation and calls `ai.clearKey`; invalid URL/empty key shows field errors.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/ui`. Expected: FAIL.

- [ ] **Step 3: Implement the settings page**

Match prototype P14’s AI section. Use `maskKey` view from the API; never request the plaintext. Test connection is disabled when no key. Add a “本地模型/Ollama” note (same OpenAI-compatible protocol).

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/ui` and `npm run typecheck -w @novel-studio/ui`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui
git commit -m "feat(ui): add AI settings"
```

---

### Task 12: New project wizard (seed → intake → direction → generate)

**Files:**
- Create: `packages/ui/src/pages/NewProjectPage.tsx`
- Create: `packages/ui/src/hooks/useJob.ts`
- Create: `packages/ui/src/components/{SeedForm,IntakeSummary,DirectionPicker,GenerationProgress}.tsx`
- Test: `packages/ui/src/pages/NewProjectPage.test.tsx`, `packages/ui/src/hooks/useJob.test.tsx`

**Interfaces:**
- Produces `NewProjectPage({ api, onCancel, onComplete })`.
- Steps: `seed` → `understanding` → `direction` → `generating`.
- `useJob(jobId, api, { intervalMs = 500 })` polls `jobs:get`; returns `{ job, error }`; stops on done/error/cancelled.

- [ ] **Step 1: Write failing tests**

`useJob.test.tsx`: polls until done, clears interval on unmount, maps error, stops on cancel.
`NewProjectPage.test.tsx`: empty seed disables continue; “让 AI 理解” creates project (if not yet) and starts intake; intake result shows premise/anchors/gaps/directions; direction selection is required; generate calls `blueprint.generate`; progress screen shows job progress; failure shows retry; success calls `onComplete`.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/ui`. Expected: FAIL.

- [ ] **Step 3: Implement the wizard**

Match prototype P02/P03. Keep the seed label “你的故事”; avoid “prompt”. Show “不需要大纲、不需要提示词技巧”. If no AI provider is configured, show a “去设置 AI” action instead of starting. Use the job output for intake; pass the selected direction and intake to generate. Cancel calls `jobs:cancel` and returns to the seed step.

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/ui` and `npm run typecheck -w @novel-studio/ui`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui
git commit -m "feat(ui): add new project wizard"
```

---

### Task 13: Blueprint review UI (edit, anchor approval, approve)

**Files:**
- Create: `packages/ui/src/pages/BlueprintPage.tsx`
- Create: `packages/ui/src/components/{BlueprintSection,AnchorRow,CharacterRow,BibleRow,PlanTree,DirectorPanel}.tsx`
- Test: `packages/ui/src/pages/BlueprintPage.test.tsx`

**Interfaces:**
- Produces `BlueprintPage({ api, onApproved, onBack })`.
- Sections: premise, story contract, entities, Bible, anchors, plan tree.
- Anchor row: must/should badge, approve button, inline edit.
- `approve` disabled until all must anchors approved; shows “还有 N 条关键剧情待批准”.

- [ ] **Step 1: Write failing tests**

`BlueprintPage.test.tsx`: renders all sections; approving an anchor calls `blueprint.approveAnchor` and updates the count; `approve` is disabled when a must anchor is unapproved; editing an anchor calls `blueprint.updateAnchor`; approving calls `blueprint.approve` and `onApproved`; error banner on failure; empty state if no blueprint.

- [ ] **Step 2: Run tests to verify they fail**

Run `npm test -w @novel-studio/ui`. Expected: FAIL.

- [ ] **Step 3: Implement the review page**

Match prototype P04. Use the Director Panel on the right: “待你拍板”, must-anchor count, approve button, note “批准后锚点锁定；再改会走规划变更”. Editing: M1 implements anchor title/description/hardness inline edit; entity/Bible/plan edit buttons are visible but disabled with “M2” (services already support them). Disable block-level “重新生成” with a note “M2” (do not implement it in M1).

- [ ] **Step 4: Run tests to verify they pass**

Run `npm test -w @novel-studio/ui` and `npm run typecheck -w @novel-studio/ui`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui
git commit -m "feat(ui): add blueprint review and approval"
```

---

### Task 14: Integration smoke, docs, closeout

**Files:**
- Create: `packages/server/src/integration/m1Flow.test.ts`
- Modify: `README.md` (dev setup, native rebuild, AI config, fake provider, smoke checklist)
- Create: `docs/superpowers/plans/2026-12-13-novel-studio-m1-closeout.md` (optional closeout record)

**Interfaces:**
- Consumes all M1 services.
- Produces a fake-provider end-to-end test and a manual Electron smoke checklist.

- [ ] **Step 1: Write the failing integration test**

`m1Flow.test.ts`: temp workspace + library DB; create project A; inject a fake `resolveAi` into `BlueprintJobService`; intake job → generate job → poll to done; `blueprint.get` has entities/anchors/plans; approve all must anchors; `approve()`; reopen project; `get()` still approved; create project B; its blueprint is empty; A's data is untouched; usage ledger has rows.

- [ ] **Step 2: Run it to verify it fails**

Run `npm test -w @novel-studio/server`. Expected: FAIL until the flow is wired.

- [ ] **Step 3: Wire the missing pieces and write the manual smoke**

Ensure the desktop main constructs `ProjectRegistry`, `AiSettingsService`, `JobRunner`, `BlueprintJobService`, and registers IPC. README includes:
- `npm install`, `npm run rebuild:native`, `npm run dev`.
- `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`.
- AI settings: protocol, base URL, key, model; fake provider is only for tests.
- Manual smoke: create A → seed → intake → direction → generate → approve → close; create B → verify empty; reopen A → blueprint still approved.

- [ ] **Step 4: Run all gates and the Electron smoke**

Run:
- `npm run typecheck` → 0 errors
- `npm test` → all pass
- `npm run lint` → 0 errors
- `npm run build` → succeeds
- `npm run dev` → manual checklist passes, including native SQLite loading and a second project switch.

- [ ] **Step 5: Commit**

```bash
git add README.md packages/server packages/ui apps/desktop
git commit -m "test: add M1 end-to-end flow and closeout docs"
```

---

## Self-Review

- **Spec coverage:** M1 covers design §6.1/6.2/§11/§12/§20 M1; data model §2/§3/§4.2/§4.3/§4.8/§6; UI doc P01–P04 + P14 AI; user guide §1–§4 and §14 AI. M2+ features (including plan review UI) are explicitly out.
- **Step scan:** each task has a failing test, run, implementation signature/prompt, pass run, commit. No “handle edge cases” placeholders.
- **Type consistency:** `ProjectSummary`, `BlueprintIntake`, `BlueprintDraft`, `BlueprintView`, `IpcResult`, `JobRecord` are defined in Task 2 and reused; `JobContext`, `AiProvider`, `SecretStore` defined in Tasks 6/8.
- **Review Focus:** native ABI (Tasks 3/14), malformed AI (7/8), Windows names (5), key leakage (6/9), project switching (5/14), cancellation/partial writes (8), migrations (3/4).
- **Proportion:** the plan pins interfaces and tests; implementation bodies are left to the engineer, except exact prompt/type contracts where the spec fixes them.

## Execution Handoff

Plan saved. Review it, then choose:
- **Subagent-driven** (recommended): fresh implementer + reviewer per task; best for the native/Electron and security-sensitive tasks.
- **Native**: implement in this session; faster, one final review.

After approval, the next skill is `superpowers:subagent-driven-development` or `superpowers:executing-plans`.
