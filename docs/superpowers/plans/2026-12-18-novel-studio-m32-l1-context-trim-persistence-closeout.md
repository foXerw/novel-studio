# Novel Studio M32 收尾记录（2026-12-18）

> 范围：M32 L1 裁剪明细持久化与展示（`droppedFor`）
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m32-l1-context-trim-persistence.md`）。
> 基线 `d0599f7`（master，M31 收尾，与 origin 同步）；分支 `feat/m32-l1-context-trim-persistence`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2022 个测试全部通过（core 5 files / 204 tests；server 79 / 1285；ui 21 / 533；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M31 基线（105 files / 2019 tests：core 203 / server 1284 / ui 532）增加 3 个测试：
core +1（`schemas.test.ts` 新增裁剪视图合法/非法用例）；server +1（`chapterReviewService.test.ts` 新增
默认预算未裁剪持久化与损坏值回退用例，并扩展现有小预算用例断言裁剪摘要；`projectMigrations.test.ts`、
`m4Flow`–`m9Flow`、`registry.test.ts` 同步 project.db 版本 8 → 9）；ui +1（`ChapterReviewPanel.test.tsx`
新增裁剪摘要渲染用例）。无新增测试文件；`project.db` v8 → v9、`library.db` 保持 v5；IPC 保持 99；无新依赖。

## 提交要点（基线 `d0599f7` → 本收尾记录提交前）

- `docs: add M32 L1 context trim persistence plan`：计划文档（5 个任务、Global Constraints）。
- `feat(core): add L1 context trim view to review run contract`：`L1ContextTrimDropped` / `L1ContextTrimView` 类型；
  `ReviewRunView.contextTrim`；`L1ContextTrimDroppedSchema` / `L1ContextTrimViewSchema` 与 `ReviewRunViewSchema` 更新；
  `schemas.test.ts` 夹具与用例。
- `feat(server): persist L1 context trim summary on review runs (project schema v9)`：新增
  `migrations/project/009_review_context_trim.sql`（仅 `ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT`）、
  `PROJECT_MIGRATIONS` 第 9 项、`projectSchema.reviewRuns.contextTrimJson`；`ConsistencyRepository` 的
  `StartL1ReviewRunInput.contextTrim`、`startL1Run` 持久化与 `listReviewRuns` 防御性解析；`ChapterReviewService`
  记录 `{ budgetTokens, estimatedTokens, trimmed, dropped }`（`trimmed` 判定 helper）；同步更新
  `projectMigrations.test.ts`、`m4Flow`–`m9Flow`、`registry.test.ts` 中的项目 schema 版本 / 备份 `schema_version`
  期望（8 → 9；未来版本用例改为 10；`applyMigrationList` 内联迁移用例改为 10/11）及 `chapterReviewService.test.ts`。
- `feat(ui): show L1 context trim summary in review run history`：`ChapterReviewPanel.tsx` 新增 `contextTrimSummary`
  与 `.review-run-trim` 摘要行；`app.css` 新增样式；`mockApi.ts` `makeReviewRunView` 默认 `contextTrim: null`；
  `ChapterReviewPanel.test.tsx` 新增用例。
- `test: align M32 L1 context trim docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤 58 与退出
  步骤顺延为 59、新增“M32 范围与限制”、M31 推迟列表标注、设计与技术栈 M1–M32）、
  `docs/02-data-model.md`（新增 §4.39 并标注 §4.38 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core `schemas.test.ts` 因缺 `contextTrim`/schema 未定义失败后实现
  转 GREEN；server 迁移与版本断言先失败后逐项更新（另有一个 `contextTrim: null` 在 nullable 字段上的测试笔误
  已修正）；`chapterReviewService.test.ts` 新增用例先因未持久化/未返回裁剪字段失败后实现转 GREEN；UI
  `ChapterReviewPanel.test.tsx` 因缺少裁剪摘要失败后实现转 GREEN。
- 过程中修正：新增服务测试中 `fixture.sqlite` 字段名应为 `fixture.projectSqlite`、`NULL` 更新语句多余参数
  （`.run(null)` → `.run()`）以及作用域查询匹配到“上下文快照”标签页按钮，均已修正后通过。
- 原有 35 个依赖 project.db v8 断言的测试（迁移、备份、恢复、导入、集成流）已按最新 v9 逐一更新并通过。

## 范围之外 / 推迟

- 仅持久化并展示 L1 裁剪计数，不保存被丢弃条目，也不在“上下文快照”检查器展示 L1 完整提示词或 `droppedFor` 列表；
  `estimatedTokens` 为粗略字符估算；预算仍只能通过构造注入配置；L0/L2/L3 与旧运行无裁剪摘要。
- 其余推迟项同 README “M32 范围与限制 / M33+ 推迟”与 `docs/02-data-model.md` §4.39。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M32 行为由迁移/服务/面板/契约测试与完整套件、
  构建覆盖。手动冒烟步骤见 `README.md` 步骤 58。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
