# Novel Studio M4 收尾记录（2026-12-14）

> 范围：Task 7 — M4 章级审阅、候选处理与上下文检查的端到端集成测试、文档与收尾。
> 基线 `ce7e3c5`（`feat/m4-review`，Tasks 1–6 已完成）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                    |
| `npm test`          | 49 个测试文件、699 个测试全部通过（core 5 files / 74 tests；server 33 / 444；ui 11 / 181；desktop 无测试） |
| `npm run lint`      | 0 错误（退出码 0）                                                                                        |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                            |

最终测试文件数比 M3 收尾（44 files / 576 tests）多 5 个文件、123 个测试；其中本任务新增
`packages/server/src/integration/m4Flow.test.ts`（1 file / 2 tests），其余增量来自 M4
Tasks 1–6。Task 7 之前为 48 files / 697 tests。

## 集成测试

新增 `packages/server/src/integration/m4Flow.test.ts`。夹具沿用 `m3Flow.test.ts` 模式：
临时工作区、真实的 `library.db`（v1 迁移）与 `project.db`（v5 迁移）、`ProjectRegistry`、
`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、`ChapterService`、
`ChapterAnalysisService`、`ChapterContextService`、`ChapterReviewService`、
`ChapterReviewJobService`、`ChapterJobService`、`JobRunner` 与 `UsageRepository`；唯一替身
是注入 `resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接通过
`BlueprintRepository.saveDraft` + `must` 锚点审批 + `approve()` 构建（1 卷 2 章、4 个实体、
1 条 must 锚点、1 条 Bible 设定），不经过 AI。测试先断言两库 schema 版本为 v1 / v5。

覆盖链路（成功场景）：

1. **生成 + 自动分析（真实任务路径）**：`ChapterJobService.startGenerate` 产生 `generation`
   任务；队列先返回 schema-valid 草稿，再返回含 3 条事实的抽取（高置信度 `has_ability`
   0.95、低置信度 `owns` 0.5、低置信度 `relation` 0.5）。任务 `done` 后草稿 revision 为
   `draft` / `ai` / `fake-model` / `analysisStatus='ready'`；`extraction_runs` 1 条；
   L0 运行 1 条且无问题；候选 3 条全部 `pending`。
2. **上下文快照保真**：生成前捕获 `previewContext`；生成后
   `ChapterRepository.getContext(chapterId, revisionId)` 非空且与捕获的预览深度相等。
   审阅视图 `context` 与存储快照深度相等，`sections` 顺序、`totalEstimatedTokens`、
   `budgetTokens=12000`、`droppedFor=[]` 全部一致；L0 运行 `promptVersionId=NULL`。
3. **L1 审阅任务**：`ChapterReviewJobService.startReview` 产生 `review` 任务，Fake 返回一条
   `high`/`pacing` 与一条 `medium`/`style` 问题，锚句均为正文逐字引文。任务 `done`，
   输出解析后为 `{ chapterId, revisionId, runId }`，`runId` 与审阅视图中最新 L1 运行一致；
   该运行 `status='done'`、`model='fake-model'`、`promptVersionId='chapter.reviewL1.v1'`、
   输入/输出 token 为 60/20（缓存 5 只进入账本）；两条问题在视图中为 `open`，去重键分别为
   `l1:<chapterId>:pacing:<anchorQuote>` 与 `l1:<chapterId>:style:<anchorQuote>`；L1 提示词
   包含完整正文，system 为章级审阅提示词。
4. **驳回 + 重跑去重**：以理由“接受现状”驳回 `medium` 问题；用同一模型输出重跑 L1。
   L1 运行共 2 条（第二条 40/10）。作者驳回的 `medium` 去重键只有 1 行，状态 `dismissed`、
   理由“接受现状”，没有任何新的 open 行；`high` 去重键有 2 行——上一轮被新一轮替换为
   `dismissed`（理由“已被新一轮章级审阅替换”），本轮重新创建为 `open`。视图中唯一 open
   问题为 L1 `high`/`pacing`。
5. **候选接受/拒绝**：在草稿上通过 `ChapterService.acceptCandidate` 接受低置信度 `owns`
   （0.5），通过 `rejectCandidate` 拒绝低置信度 `relation`（0.5）；接受/拒绝前账本仍为
   0 行、`ledger_version=0`。
6. **建议不阻断定稿**：在 L1 `high` 问题仍 `open` 时调用 `ChapterService.commit` 成功：
   章节 `canon`、`canonRevisionId` 指向该 revision、`ledger_version=1`、审计仅
   `chapter`/`approve` 一条。账本恰好 2 条事实（`has_ability` 0.95 自动接受 +
   `owns` 0.5 作者接受）与 2 条 `fact_reveals`（order=1）；`relation` 从未入账。
   候选状态为 `accepted` / `accepted` / `rejected`，分析计数
   `total=3 / pending=0 / accepted=2 / rejected=1`。canon 正文与生成内容一致，上下文快照
   仍可读取；L1 问题没有产生任何 `facts`/`fact_reveals` 账本行。
7. **项目用量**：`usage_ledger` 恰好 4 行且全部归属当前项目：generation（120/80）、
   extraction（70/25）、review_l1（60/20，缓存 5）、review_l1（40/10）。审阅视图 `usage`
   汇总为输入 290、输出 135、缓存 5，`byFeature` 按枚举顺序为 generation 120/80、
   extraction 70/25、review_l1 100/30；运行行本身不保存缓存 token。

覆盖链路（L0 阻断场景）：

1. 生成任务的抽取只含一条高置信度 `uses_ability`（`唤起火焰`，精确 tick 10–12），自动分析
   后 L0 产生 1 条 `blocker`（`使用了未掌握的能力`）。
2. 另运行一次 L1 任务并保持一条 `high`/`prose` 问题 `open`，确认 L1 问题存在。
3. `commit` 仍抛出 `AppError`（`INVALID_INPUT` / `本章存在未解决的硬冲突`）；章节保持
   `drafting`、`canonRevisionId=NULL`、故事时间为空；`ledger_version=0`；
   `facts`/`fact_reveals`/`events` 均 0 行；没有 `chapter` 审计。
4. 审阅问题保持 L0 blocker + L1 high 两条 `open`，证明 L1 建议不会解锁 L0 门禁，也没有
   把任何 L1 问题写入账本。用量账本 3 行（generation / extraction / review_l1）均归属项目。

`finally` 中关闭 registry/数据库并删除临时目录；任务等待使用 5s 上限、5ms 间隔的有界轮询，
不使用固定长等待。

**TDD 记录**：先写测试并以显式错误占位夹具，首次运行为 RED（1 file / 2 tests failed，
`M4 集成测试夹具尚未实现`）；实现夹具后 GREEN（1 file / 2 tests passed）。集成未暴露生产
缺陷，本任务未修改任何生产代码。

## M4 范围与限制

- **已实现**：手动触发、只提供建议的章级（L1）语义审阅（`review` 任务，提示词版本
  `chapter.reviewL1.v1`）；L1 运行生命周期 `running → done/error/cancelled`，成功运行累计
  输入/输出 token；L1 问题以 open 持久化，支持带理由驳回；作者驳回按去重键抑制重复上报，
  新一轮审阅把上一轮 open 问题以“已被新一轮章级审阅替换”关闭；草稿候选接受/拒绝，接受的
  低置信度候选在定稿事务中入账；生成上下文快照（`chapter_revisions.context_json`）与审阅
  检查器；按项目、按 feature 的 token 用量（`review_l1`）。
- **建议 vs 门禁**：L1 与 L0 非 blocker 问题永不阻止定稿，也不写账本；只有 open 的 L0
  blocker 阻断定稿，L0 blocker 在 M4 不可驳回（M5 例外流程）。
- **候选边界**：只有当前草稿 revision 的候选可接受/拒绝；canon 或旧草稿候选返回类型化错误；
  事实覆盖/纠正与定稿后的候选处理留待 M5+。
- **上下文边界**：检查器只展示生成时保存的快照；M4 之前或人写 revision 没有快照（返回
  `null`），不会用当前状态重建预览。
- **成本边界**：只展示 token（输入/输出/缓存），不估算货币、不设预算或强制限额；审阅使用
  完整状态切片，没有审阅上下文 token 预算。
- **Schema**：`project.db` 当前 v5；v4 增加 `context_json` 与 `resolution_reason`，v5 增加
  `review_runs.prompt_version_id`；forward-only，旧数据保留，更高版本仍 `SCHEMA_TOO_NEW`。
- 详见 `README.md` 的“M4 范围与限制”、`docs/02-data-model.md` §4.6 与 §4.11。

## 推迟到 M5+

- L2/L3 审阅、审阅例外与驳回 L0 blocker、批量审阅/批量操作、项目级审阅收件箱。
- 影响分析、Canon 修订/回溯、事实覆盖与纠正（`fact_overrides`/`fact_corrections`）、
  故事医生、跨章依赖图、实体进展线。
- 货币成本估算/预算与强制限额、审阅上下文 token 预算。
- 导入/导出、Canon 后的候选处理、自动/定时审阅与跨章并行。

## 手动冒烟说明

Task 7 未执行 Electron 手动冒烟：当前环境没有真实 provider/key，无法完成真实的 L1 审阅
调用。M4 UI 行为由 `packages/ui` 的 181 个测试覆盖（其中 `ChapterReviewPanel` 15 个、
`ChapterPage` 38 个、`StudioPage` 20 个），IPC/服务契约由 server 的 444 个测试覆盖，端到端
服务链路（审阅/驳回去重、候选接受/拒绝、上下文快照、项目用量、L0 阻断）由上述
`m4Flow.test.ts` 覆盖，`npm run build` 验证 main / preload / renderer 三进程构建。需要真实
provider 时可按 README“手动冒烟（Electron）”执行：先运行章级审阅、驳回并重跑，再接受/
拒绝候选并定稿，确认上下文页显示生成快照、用量区显示 review_l1 token；另用单独场景验证
L0 blocker 仍禁用定稿且界面不提供驳回操作。
