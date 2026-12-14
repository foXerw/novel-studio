# Novel Studio M5 收尾记录（2026-12-14）

> 范围：Task 12 — M5 修订、影响分析、事实纠正与例外的端到端集成测试、文档与收尾。
> 基线 `1d30434`（`m5-revision`，Tasks 1–11 已完成）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                    |
| `npm test`          | 58 个测试文件、968 个测试全部通过（core 5 files / 102 tests；server 40 / 624；ui 13 / 242；desktop 无测试） |
| `npm run lint`      | 0 错误（退出码 0）                                                                                        |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                            |

最终测试文件数比 M4 收尾（49 files / 699 tests）多 9 个文件、269 个测试；其中本任务新增
`packages/server/src/integration/m5Flow.test.ts`（1 file / 4 tests），其余增量来自 M5
Tasks 1–11。Task 12 之前为 57 files / 964 tests。

## 集成测试

新增 `packages/server/src/integration/m5Flow.test.ts`。夹具沿用 `m4Flow.test.ts` 模式：
临时工作区、真实的 `library.db`（v1 迁移）与 `project.db`（v6 迁移）、`ProjectRegistry`、
`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、`ImpactRepository`、
`FactOverrideRepository`、`ChapterFactsService`、`ChapterService`、`ChapterAnalysisService`、
`ChapterContextService`、`ImpactService`、`ImpactRepairJobService`、`ChapterJobService`、
`ChapterAnalysisJobService`、`ChapterReviewService`、`JobRunner` 与 `UsageRepository`；唯一
替身是注入 `resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接通过
`BlueprintRepository.saveDraft` + `must` 锚点审批 + `approve()` 构建（1 卷 3 章、4 个实体、
1 条 must 锚点、1 条 Bible 设定），不经过 AI。测试断言两库 schema 版本为 v1 / v6；任务等待
使用 5s 上限、5ms 间隔的有界轮询；`finally` 中关闭 registry/数据库并删除临时目录。

覆盖链路（修订 → 预览 → 定稿 → 修复 → 重新定稿）：

1. **铺垫依赖**：第 1 章经真实生成/分析/定稿写入高置信度 `has_ability 灵视`（精确 tick
   10–16），第 2 章写入 `uses_ability 灵视`（精确 tick 12–14）；两次定稿后 ledger version=2，
   规则依赖边 `from=第2章 uses → to=第1章 has`、`relation='requires'`、`confidence=1`、
   `source='rule'`、`status='active'` 恰好 1 条。
2. **修订分支**：`startRevision(1)` 创建 `revision_no=2` 草稿，`parent/root` 指向旧 canon，
   复制 canon 正文与暂存摘要，章节转 `drafting` 但 `canon_revision_id`、旧 canon 版本与 active
   摘要不变，ledger 仍为 2。`updateDraft` 后分析状态 `stale`；重新分析（fake 抽取只含新
   `status 警觉`，不再含 `has_ability`）后 `ready`、无 L0 问题、候选 1 条 pending。
3. **预览只读**：`previewImpact(1, rev2)` 返回
   `第1章修订：移除 1 条、变更 0 条、新增 1 条事实，影响 1 个下游章节` 与 1 条指向第 2 章的
   `blocker` 项（含原因、建议与 3 条证据）；预览前后整个 project DB 所有表快照深度相等，
   `change_sets`=0、`impact_items`=0、`impact_evidence`=0、`fact_dependencies`=1 保持不变，
   第 2 章仍 `ok`/无 `stale_since`。
4. **修订定稿**：`commit` 后 ledger=3；旧 `has_ability` 事实 `superseded`、新 `status` 事实
   active；change set `scope='chapter'`、`base_revision_id=旧 canon`、
   `new_revision_id=rev2`、`status='ready'`；第 2 章产生 pending `blocker` 影响项与 3 条证据，
   章节 `consistency_status='stale'`、`stale_since` 非空、`verified_ledger_version` 保持 2；
   第 1 章 `ok`、`stale_since=NULL`、`verified_ledger_version=3`；旧 canon revision/active 摘要
   `superseded`，新 revision/摘要提升为 `canon`/`active`（摘要 version=2）；依赖重建后规则边
   清空；overview 的 stale 章节、change set 计数与影响项视图与库行一致。
5. **修复草稿任务**：`startRepair(impactItemId)` 创建 `impact` 任务（target 章 2）；
   Fake 依次返回修复草稿与抽取。任务 `done`，输出 `{chapterId, revisionId, impactItemId}`；
   第 2 章转 `drafting`，新 draft revision 父级为旧 canon、`revisionNo=2`、
   `promptVersionId='chapter.repair.v1'`、`source='ai'`、`analysisStatus='ready'`；存储上下文
   含 `current-body`（`本章现有正文`，内容为旧第 2 章 canon 正文）与 `instruction`（含修复目标
   与证据引文）；分析候选 1 条 pending、无问题；影响项仍 `pending`；`usage_ledger` 新增
   `impact`（120/60，缓存 10）与 `extraction`（80/30）两行且归属当前项目。
6. **重新定稿下游**：提交修复草稿后 ledger=4；影响项变为 `applied`、`resolution_reason='章节已重新定稿'`、
   `resolved_at` 非空；第 1 章 change set 与第 2 章修订 change set 均 `applied`（第 2 章摘要
   `第2章修订：移除 1 条、变更 0 条、新增 1 条事实，未影响下游章节`）；第 2 章旧 `uses_ability`
   `superseded`、新 `status 坚定` active，第 2 章 `ok`、`stale_since=NULL`、
   `verified_ledger_version=4`；依赖重建为空；overview 无 stale 章节、影响项已应用。

覆盖链路（事实纠正与持久 override）：

1. **事实面板**：第 1 章 canon 含 `has_ability 灵视` 与 `status 警觉`、第 2 章含
   `uses_ability 灵视`。`getFacts` 返回 `editable=true`、两条 active 事实（主体/实体名/
   引文）与 4 个可选实体。
2. **抑制**：`correct(action='suppress')` 后旧事实 `retconned`，写入 active `fact_overrides`
   （`scope='chapter'`、`target_fact_id`、语义 `match_key`、理由 trim），change set
   `scope='fact'`、`status='ready'`，产生 2 条影响项——第 1 章高严重度“正文与作者修正不一致”
   （证据旧事实 + 章节）与第 2 章 `blocker` 下游项（3 条证据）；第 1、2 章均 `stale`，
   规则依赖清空，ledger=3；`audit_log` 写 `fact`/`update`（含 overrideId/action/matchKey）；
   overview 的 stale 章节与影响项排序/计数正确。
3. **补充**：`correct(action='assert', assertion={hero, owns, key})` 写入 active 事实
   （`confidence=1`、`source_quote='作者修正：…'`）与 `作者修正` reveal，override 行 active、
   payload 规范化；change set `scope='fact'`、`target_id=新事实 id`、`status='applied'`、
   无影响项，ledger=4；第 1 章不因补充变 stale。
4. **替换**：`correct(action='replace', patch={value:'平静'})` 使旧 `status` 事实
   `superseded` 且 `superseded_by_id` 指向新 active 事实（新值、沿用引文与置信度），写
   `作者修正` reveal、active replace override 与 `scope='fact'` change set（`ready`，1 条
   本章高严重度不一致项），ledger=5；审计累计 3 条 `fact`/`update`。
5. **重分析应用 override**：`startRevision(1)` + `updateDraft` + 分析，fake 抽取重新发出被抑制
   的 `has_ability 灵视`；分析后 `issues=[]`、候选总数 1——被抑制事实完全不在 working set，
   补充 override 即使抽取未包含也追加一条 `owns` 合成候选（置信度 1、
   `quote='作者修正：…'`、status `pending`），库中 `fact_candidates` 不含 `has_ability`，
   ledger 保持 5。

覆盖链路（L0 例外）：

1. 生成/分析出含高置信度 `uses_ability 灵火`（精确 tick 10–12）的草稿，自动 L0 产生 1 条
   `blocker`（`使用了未掌握的能力`）；`commit` 抛 `INVALID_INPUT('本章存在未解决的硬冲突')`，
   ledger=0、facts 0 行、章节保持 `drafting`。
2. `addException(blockerIssueId, '梦境设定', 'chapter')` 后问题变 `exception`、记录
   `exception_id`/`exception_scope`/`resolution_reason`，`consistency_exceptions` 行
   `target_type='issue'`、`created_by='user'`、`revoked_at=NULL`；分析视图 issues 为空；
   第 1 章上下文出现 `exceptions` 段（`作者声明例外`，`- 梦境设定（范围：本章）`），第 2 章
   无该段。
3. 例外激活时 `commit` 成功：章节 canon、ledger=1，`facts` 入账 `uses_ability 灵火`。
   `revokeException` 后问题恢复 `open`、清空 `exceptionId/scope/reason`，例外行写
   `revoked_at`，激活例外列表为空，章节上下文不再含 `exceptions` 段。
4. 对已定稿章节再 `startRevision` 并重新分析出同一 blocker：新 revision 问题 `open`、无例外；
   `commit` 再次以 `本章存在未解决的硬冲突` 被拒，ledger 仍 1、facts 仍 1 行、章节保持
   `drafting`（canon revision 不变）。

覆盖链路（预览只读与首次定稿）：

1. 直接创建未分析草稿（`canon_revision_id=NULL`、`analysisStatus='none'`），
   `previewImpact` 返回 `首次定稿不会影响下游章节` 与空 items；预览前后 project DB 快照深度
   相等，change_sets/impact_items/impact_evidence/fact_dependencies 均为 0。
2. 分析（fake 抽取同一批中同时含 `has_ability 灵视` 与 `uses_ability 灵视`）为 `ready` 后
   首次 `commit`：ledger=1、章节 `ok`、`stale_since=NULL`、`verified_ledger_version=1`；
   不创建任何 change set/影响项/证据；两条事实均 active 且同属第 1 章；重建出 1 条规则依赖边
   （第 1 章 uses → has）；第 2、3 章保持 `ok`/verified=0。
3. `impactRepository.rebuildRuleDependencies()` 连续调用两次各返回 1，依赖表仍只有同一条
   边（无重复、幂等），overview 无 stale/change set/影响项。

**TDD 记录**：先写测试并以显式错误占位夹具，首次运行为 RED（1 file / 4 tests failed，
`M5 集成测试夹具尚未实现`）；实现夹具后 GREEN（1 file / 4 tests passed）。集成未暴露生产
缺陷，本任务未修改任何生产代码。

## M5 范围与限制

- **已实现（M5）**：已定稿章节分支修订（`修订本章` → 草稿 revision → 重新分析 → 预览影响 →
  定稿）；修订定稿在一个事务内替换本章账本贡献（旧事实 `superseded`/`retconned`、事件/认知/
  伏笔链接替换、伏笔回退/复用/放弃），记录 change set/影响项/证据，标记下游 `stale`，应用
  针对本章的待处理影响项，重建规则依赖并递增 ledger version；`change_sets`/`impact_items`/
  `impact_evidence`/`fact_dependencies`/`consistency_exceptions`/`fact_overrides` 六张 v6 表。
- **确定性影响**：仅世界事实规则边 `uses_ability → has_ability`、`uses_item → owns`（同主体、
  同非空对象/值键、有效期重叠）；不确定边降级 `medium`，能力/物品依赖 `blocker`，移除埋设
  且有下游回收 `high`；按目标章分组并附证据。影响引擎按直接依赖边一跳计算，不做递归传递
  闭包；Bible/规划/锚点与 LLM 语义影响未实现。
- **一致性债与修复**：下游 `stale` 保留旧 `verified_ledger_version`；一致性页展示 ledger
  version、stale 章节、影响项与 change set，支持带理由驳回/例外/生成修复草稿；修复任务
  （`impact` 任务、`chapter.repair.v1`、上下文含 `current-body`）自动分析但不自动定稿，
  用量记录为 `impact` + `extraction`；影响项处理/重新定稿后的 change set 状态与 overview
  计数一致。
- **事实纠正与 override**：已定稿章节“事实”页支持抑制/替换/补充（必填理由）；立即修正
  单事务写 override、账本、reveal（`作者修正`）、change set/影响项、依赖、ledger version 与
  审计；后续分析按创建顺序应用 suppress/replace/assert（assert 合成候选置信度 1）；仅
  `chapter` 与 `project` 作用域生效，`revision` 作用域忽略；本章正文不一致产生高严重度
  影响项并使章节 stale。
- **L0 例外**：仅 open L0 blocker 可标为例外（必填理由 + `chapter`/`book` 范围）；激活时
  解除定稿门禁并注入上下文 `exceptions` 段（不可裁剪），撤销后重开问题并重新阻断新草稿；
  生成/修复上下文均会注入激活的例外；L0 blocker 仍不可驳回。
- **Schema v6**：forward-only，v1–v5 数据保留；较高版本仍以 `SCHEMA_TOO_NEW` 拒绝。
- **边界与已知小项**：只支持单章修订与事实纠正；只提供确定性事实依赖影响；无回滚 UI、
  导出阻断、L2/L3、语义影响、批量操作、货币/预算；修订草稿与修复草稿均需作者手动定稿。
  已定稿章节的候选页仍保留 M4 文案“已定稿章节的候选修正将在 M5 提供”（现有 UI 测试锁定）；
  实际修正入口为“事实”页，文案清理留待后续。
- 详见 `README.md` 的“M5 范围与限制”、`docs/02-data-model.md` §4.12。

## 推迟到 M6+

- L2/L3 审阅、故事医生自然语言修正提案（`fact_corrections`）、审阅收件箱、批量审阅/批量操作。
- Bible/规划/锚点粗粒度影响入口（`bible_dependencies`/`plan_links`/`anchor_links` 未创建）、
  LLM 语义影响、递归依赖传递闭包、回滚 UI。
- 导出/发布阻断、货币成本估算/预算与强制限额、审阅上下文 token 预算、批量生成/跨章并行。
- 新实体抽取、实体合并、实体进展线、导入/导出、多服务商管理、规划/锚点编辑、孤儿任务
  恢复/清理。

## 手动冒烟说明

Task 12 未执行 Electron 手动冒烟：当前环境没有真实 provider/key，无法完成真实的生成、
抽取、修复草稿调用，且按计划不启动 Electron。M5 行为由自动化测试与构建覆盖：`packages/ui`
的 242 个测试（其中 `ChapterFactsPanel` 14、`ChapterPage` 46、`ConsistencyPage` 16、
`StudioPage` 25、`ChapterReviewPanel` 23），server 的 624 个测试（含上述 `m5Flow.test.ts`
4 个端到端场景），以及 `npm run build` 验证 main / preload / renderer 三进程构建。

需要真实 provider 时可按 README“手动冒烟（Electron）”执行：修订已定稿章节 → 重新分析 →
预览影响 → 定稿 → 一致性页生成并定稿修复草稿；事实页抑制/替换/补充并在修订后重新分析验证
override；对 L0 blocker 标为例外并定稿，再撤销例外验证新草稿重新阻断。
