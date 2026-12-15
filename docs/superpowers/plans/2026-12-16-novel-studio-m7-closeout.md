# Novel Studio M7 收尾记录（2026-12-16）

> 范围：Task 10 — M7 故事医生与版本回滚的端到端集成测试、文档与收尾。
> 基线 `92c8de1`（`feat/m7-doctor-rollback`，Tasks 1–9 已完成；计划基线 `0395937`）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 76 个测试文件、1354 个测试全部通过（core 5 files / 139 tests；server 55 / 888；ui 16 / 327；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 Task 10 之前（75 files / 1333 tests：core 139 / server 867 / ui 327）多 1 个文件、
21 个测试：新增的 `packages/server/src/integration/m7Flow.test.ts`（1 file / 2 tests），以及后续
两轮修复波次在现有 Story Doctor / fact override 测试文件内新增的 19 个回归测试。相比计划基线
（70 files / 1191 tests），M7 全里程碑共新增 6 个测试文件 / 163 个测试（core 139、server 888 含
M7 仓储/上下文/服务/任务/IPC 与 m7Flow，UI 327 含 StoryDoctorPage 18、ChapterPage 54、
StudioPage 31、App 11）。Task 10 本身未修改生产代码；后续修复波次见 `final-fix-report.md`。

## 集成测试

新增 `packages/server/src/integration/m7Flow.test.ts`。夹具沿用 `m5Flow`/`m6Flow` 模式：临时
工作区、真实 `library.db`（v3 迁移）与 `project.db`（v8 迁移）、`ProjectRegistry`、
`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、`ImpactRepository`、
`FactOverrideRepository`、`StoryDoctorRepository`、`ChapterContextService`、`ChapterService`、
`ChapterAnalysisService`、`ChapterJobService`、`ChapterAnalysisJobService`、`ImpactService`、
`StoryDoctorService`、`StoryDoctorJobService`、`JobRunner` 与 `UsageRepository`；唯一替身是注入
`resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接通过 `BlueprintRepository.saveDraft` +
`must` 锚点审批 + `approve()` 构建（1 卷 2 章、5 个实体含独立能力实体「灵视」、1 条 must 锚点、
1 条 Bible 设定），不经过 AI。任务等待使用 5s 上限、5ms 间隔的有界轮询；`finally` 中关闭
registry/数据库并删除临时目录。两个场景均断言两库 schema 版本为 v3 / v8。

覆盖场景：

1. **故事医生（无 canon 前置校验 + 提案任务 + 只读预览 + 应用/撤销 + 拒绝 + 无效输出）**：
   - 无 canon 章节时：`StoryDoctorJobService.startProposal` 与 `StoryDoctorService.assertProposable`
     均以 `INVALID_INPUT('尚无已定稿章节，无法使用故事医生')` 拒绝，且不产生 `jobs`/`story_doctor_runs`
     行、不调用 provider。
   - 真实生成/分析/定稿第 1 章（active `has_ability` 灵视：主体 hero、对象 ability 实体、引文非
     FILLER）与第 2 章（active `uses_ability` 灵视：同主体/同对象/有效期 12–14 与 10–16 重叠）；
     `ledger_version=2`、2 条 active 事实、1 条 `uses_ability → has_ability` 规则依赖边；捕获 canon
     基线（章节 status/canonRevisionId/summaryId、`chapter_revisions`、`summaries`）。
   - 启动提案任务：`startProposal({ message: '林昼在第 1 章还没有学会灵视，请把这条能力设定从账本里移除。' })`
     创建 `jobs.type='story_doctor'`、target `project/<projectId>`、input `{message}` 任务；Fake
     返回 `{ interpretation, corrections: [{ action:'suppress', chapterId:ch1, factId, reason, explanation, confidence:0.95 }] }`
     与 usage `{ inputTokens:120, outputTokens:30, cachedTokens:5 }`。轮询 `done`、输出 `{ runId }`；
     `library.db.usage_ledger` 新增归属项目的 `story_doctor` 行（provider/model、120/30、缓存 5）；
     原始 `story_doctor_runs` 行 `input_tokens=120`、`output_tokens=30`、`model='fake-model'`、
     `prompt_version_id='story.doctor.v1'`、`status='proposed'`；原始 `fact_corrections` 行
     `payload_json='{}'`、`status='proposed'`、override/changeSet 为空。provider 请求
     `system=STORY_DOCTOR_SYSTEM`、`maxTokens=3000`、schema 接受该输出；提示词含作者消息、
     `## 作者的话`/`## 实体列表`、实体行 `- <heroId>｜林昼（character；别名：影子少年）` 与
     `- <abilityId>｜灵视（ability）`、两章 `（id：…）`、`[<factId>] 林昼 拥有能力：灵视`，
     且不含正文 `FILLER` 与两段正文引文。
   - `listRuns()` 返回 1 条 `proposed` 摘要（proposalCount 1、token/model/promptVersionId 正确）；
     `getRun(runId)` 映射提案的 `chapterTitle='第一章 雨夜'`、`chapterOrder=1`、
     `targetFactLabel='林昼 拥有能力：灵视'`、status/model/tokens；`impacts` 预览含 2 项：本章
     `high`（`正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。`）与
     下游第 2 章 `blocker`（`第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）。`），证据/建议修复与 apply 一致。
     对 `facts`/`fact_overrides`/`change_sets`/`impact_items`/`impact_evidence`/`audit_log`/
     `chapter_revisions`/`summaries`/`fact_dependencies` 与 `project.ledger_version` 全量快照比对，
     `getRun` 前后完全一致（只读预览）。
   - `applyRun(runId)`：返回 `status='applied'`、`resolvedAt` 非空、`impacts=[]`；提案带
     `overrideId`/`changeSetId`/`resolvedAt`；第 1 章能力事实 `retconned`、第 2 章使用事实仍 active；
     override 为 chapter 作用域、`created_by='user'`、`action='suppress'`、`targetFactId`/`matchKey`
     正确；change set 为 `scope='fact'`、target=旧事实 id、`status='ready'`、summary
     `事实修正：抑制事实「林昼 拥有能力：灵视」`；生成 2 条 pending 影响项（本章 high + 下游 blocker）
     与 5 条证据；`project.ledger_version=3`；规则依赖暂时清空；`getRun` 再次返回 `impacts=[]`；
     `audit_log` 写入 `fact/update`（理由为作者修正理由、afterJson 含 overrideId/action/matchKey）；
     `ImpactService.getOverview()` 显示 change set `total=2, pending=2`；章节正文/摘要/版本/
     status/canonRevisionId 与 canon 基线完全一致（无正文修改）。
   - `undoRun(runId)`：run/提案 `undone` 且有 `resolvedAt`；第 1 章事实恢复 `active`，override
     `revoked`，change set `dismissed`，2 条影响项 `dismissed` 且
     `resolution_reason='故事医生修正已撤销'`、`resolved_at` 非空；证据保留（5 条）；规则依赖边恢复；
     `ledger_version=4`；`audit_log` 新增 `fact/rollback`（actor user、理由 `故事医生修正已撤销`、
     afterJson `{overrideId, changeSetId, action:'suppress'}`）；canon 基线仍不变。再次 `undoRun`
     以 `INVALID_INPUT('只能撤销已应用的提案')` 拒绝且账本版本不变。
   - 第二次提案（同 suppress 输出、不同 reason）经任务完成后 `listRuns` 显示 `proposed`；
     `rejectRun(secondRunId)` 把 run/提案置 `rejected` + `resolvedAt`、override/changeSet 为 null，
     `facts`/overrides/change sets/影响项/审计/canon/`ledger_version` 全量比对不变，`listRuns` 反映
     `rejected`/`undone` 状态。
   - 无效 AI 输出（两种均验证）：空 `corrections` 任务以 `error` 结束，`error` 精确为
     `未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试`；引用不存在事实（
     `factId='missing-fact-id'`）的任务以 `error` 结束，`error` 精确为
     `故事医生返回的修正提案无效，请重试`；两者均无 `outputJson`，`story_doctor_runs`/`fact_corrections`
     行数保持 2/2，账本/事实/change sets/审计/canon 不变；`usage_ledger` 继续记账（`story_doctor` 行
     共 4 条，含 30/10 与 25/8），`jobs` 保留两条 `story_doctor`/`error` 行及对应错误文案。
2. **版本历史与回滚（列表 + 校验 + 回滚草稿 + 分析后重新定稿）**：
   - 第 1 章 v1（正文含 `V1_MARKER`、引文支撑 active `has_ability` 灵视 + `status` 警觉、v1 摘要）
     真实生成/定稿（`ledger_version=1`）；第 2 章真实生成/定稿（active `uses_ability` 灵视、
     `ledger_version=2`、1 条规则依赖边）。
   - 用 `ChapterRepository.beginRevision` 将第 1 章修订为 v2（正文含 `V2_MARKER`、仅 `status` 坚定、
     独立 v2 摘要），通过真实 `startAnalyze` 抽取任务分析（Fake 抽取，`extraction` 任务完成、
     `analysisStatus=ready`、无问题）后 `ChapterService.commit`：第 1 章旧事实（has_ability 与
     警觉）`superseded`、v2 坚定事实 active、v1 摘要被 v2 摘要替代、canon 升到 v2、`ledger_version=3`；
     生成 1 条 `scope='chapter'` change set（base v1、new v2、`status='ready'`、summary
     `第1章修订：移除 2 条、变更 0 条、新增 1 条事实，影响 1 个下游章节`）与第 2 章 pending blocker
     影响项，第 2 章 stale。
   - `chapterService.listRevisions(ch1)` 返回 `[v2 canon（rev 2，正文 v2）, v1 superseded（rev 1，正文 v1）]`，
     含父/根版本、source/model/promptVersion、analysisStatus、approvedAt。
   - 回滚错误校验：目标为当前 canon（v2）→ `INVALID_INPUT('目标版本已是当前定稿')`；目标不存在 →
     `NOT_FOUND('版本不存在')`。
   - `chapterService.rollbackToRevision(ch1, v1)`（此前快照 canon v2 row、active v2 摘要、历史 v1 摘要、
     事实/change sets/依赖/ledger）创建新草稿 rev 3：`parentRevisionId=v2`、`rootRevisionId=v1`，
     原始 `chapter_revisions.content_text` 与 v1 正文逐字节相等、format markdown、wordCount=v1、
     `source='human'`、model/promptVersionId/contextJson 为 null、`diffSummary='回滚自第 1 版'`、
     `analysisStatus='none'`、`approvedAt=null`；章节 `status='drafting'`、`canonRevisionId` 仍为 v2、
     `summaryId` 切到新摘要；暂存摘要 `status='draft'`、内容为引用 v1 的历史摘要（非 v2 active 摘要）、
     `source_revision_ids=[新草稿]`、`version=3`、model null；canon v2 版本行、active v2 摘要、历史
     v1 摘要、事实/change sets/依赖/`ledger_version` 均保持不变；`audit_log` 写入 `chapter/rollback`
     （before `{canonRevisionId:v2, canonRevisionNo:2}`、after `{revisionId:新草稿, fromRevisionId:v1,
     fromRevisionNo:1}`、reason `回滚到第 1 版`、actor user）；`listRevisions` 现有 3 条（draft/canon/
     superseded），旧版本正文保留。
   - 草稿期间再次调用 `rollbackToRevision` 以 `INVALID_INPUT('只有已定稿章节可以回滚')` 拒绝（章节
     已非 canon，先于草稿守卫），不新增版本或审计。
   - 对回滚草稿执行真实 `startAnalyze`（Fake 返回 v1 事实抽取）：任务 done、分析 ready（2 候选待定、
     无问题）；`chapterService.commit` 后新 canon rev 3 正文与 v1 逐字节一致、摘要为 v1 摘要、
     `verifiedLedgerVersion=4`、`ledger_version=4`；v2 专属事实与旧 v1 事实均 `superseded`，第 1 章
     active 事实恢复为 `has_ability`（对象能力实体、有效期 10–16、引文 v1、sourceRevisionId=rev 3）与
     `status` 警觉（sourceRevisionId=rev 3），全项目 active 事实为 `has_ability`/`status`/`uses_ability`；
     规则依赖边从第 2 章 uses 指向新 has_ability；change sets 共 2 条（v2 change set 不变；回滚 change
     set `scope='chapter'`、base v2、new rev 3、`status='applied'`、summary
     `第1章修订：移除 1 条、变更 0 条、新增 2 条事实，未影响下游章节`）；active 摘要=新草稿摘要
     （内容 v1、source_revision_ids `[rev 3]`、version 3、model null），v2/v1 摘要均 superseded；
     `listRevisions` 为 `[rev3 canon, v2 superseded, v1 superseded]`，旧 v1 版本行与正文保持原样；
     `audit_log` 共 4 条 approve（v1、第 2 章、v2、回滚定稿）与 1 条 rollback。

**TDD 记录**：先写占位集成测试运行，RED（1 file / 1 test failed，占位断言 3 vs 8）；随后实现完整
夹具与 2 个场景，首次运行仅暴露收尾断言 approve 审计数量应为 4（含第 2 章首次定稿，已修）而非 3，
GREEN（1 file / 2 tests passed，约 0.3–0.5s）；集成未暴露生产缺陷，本任务未修改任何生产代码。

## M7 范围与限制

- **已实现（M7）**：故事医生自然语言事实账本修正提案（10k tokens / 160 事实预算的确定性只读
  上下文、严格 AI 输出校验与 1–8 条提案、只读影响预览、原子 apply/reject/undo、任务类型与用量
  feature `story_doctor`，绝不修改正文/摘要/版本），以及章节版本历史与回滚草稿（回滚自历史
  superseded 版本，逐字节复制正文、历史摘要优先、audit `rollback`、需正常分析+定稿）。
- **Schema**：`project.db` v8（`story_doctor_runs`、`fact_corrections`，重建 `jobs` CHECK 加入
  `story_doctor`）；`library.db` v3（重建 `usage_ledger` CHECK 加入 `story_doctor`）；forward-only，
  旧行保留，更高版本仍 `SCHEMA_TOO_NEW`。
- **限制**：故事医生只改事实账本（suppress/replace 的本章正文不一致与下游影响、assert 的引擎
  影响项以待处理 change set/影响项呈现）；撤销仅在所有影响项仍 `pending` 且账本未漂移时可用；
  回滚仅 canon → superseded、一次一个未定稿
  草稿、无自动分析/定稿与 diff 查看器；上下文 10k/160、提案最多 8 条；成本只记 token 无货币预算；
  任务经 JobRunner FIFO 并发 1、无服务层单故事医生任务限流与取消按钮。
- **M8+ 推迟**：手稿/文件夹导入；DOCX/ePub/PDF 导出；Bible/规划/锚点影响；LLM 语义影响与递归
  依赖传递闭包；货币成本估算/预算；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体合并
  与实体进展线；评测 harness；规划/锚点编辑；多服务商管理；userData 路径迁移/清理；故事医生
  批量/取消 UI；回滚 diff 查看器/自动定稿。
- 详见 `README.md` 的“M7 范围与限制”与 `docs/02-data-model.md` §4.14。

## 裁定要点（R1–R4）

- **R1**：故事医生是持久化 AI 任务（`jobs.type='story_doctor'`、用量 feature
  `story_doctor`），返回持久化提案；apply/reject/undo 与错误文案位于仓储/服务层并以事务保证
  原子性；绝不编辑章节正文、摘要、计划、实体或伏笔。
- **R2**：故事医生上下文确定性且受预算约束（10k tokens、上限 160 条事实、从不读取正文），
  仅使用当前账本/实体/已定稿章节摘要；空提案或引用不存在/非 canon 的章节/事实/实体的输出以
  `AI_INVALID_OUTPUT` 失败且不持久化 run/proposal（仅返回用量的 provider 调用记账，含修复重试；
  未报告用量的传输/鉴权/取消失败不记用量）。
- **R3**：撤销仅在修正 change set 的所有影响项仍为 `pending` 且账本事实与已应用状态一致时允许；
  否则以 `修正后的影响已处理，无法撤销` / `修正后的账本已发生变化，无法撤销` 拒绝。
- **R4**：回滚创建从当前 canon 分叉的新草稿版本，复制目标 superseded 版本的正文与历史摘要
  （无历史摘要回退 active 摘要），写入 `chapter/rollback` 审计，canon/账本在正常分析+定稿前保持
  不变；当前 canon、草稿/非历史版本与已有更新草稿的目标均被拒绝。
- **执行顺序裁定（progress ledger）**：Task 4（共享事务辅助 `applyCorrectionInTx`/
  `undoCorrectionInTx`）先于 Task 2 执行以满足导入依赖；其余任务按计划顺序执行；无其它新增
  控制器裁定。

## 推迟到 M8+

- 手稿/文件夹导入；DOCX/ePub/PDF 导出。
- Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包。
- 货币成本估算、预算与强制限额；批量收件箱动作/批量审阅、导出取消；自动 L2 触发。
- 新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商管理。
- 故事医生批量操作/取消按钮；回滚 diff 查看器与自动分析/定稿；userData 路径迁移/清理。
- M1–M6 既有约束（R17/R18 存活任务门禁、草稿/Canon 分离、L0 门禁、L2/L3 建议性、导出快照
  门禁与账本语义、孤儿任务清理）继续生效。

## 手动冒烟说明

Task 10 未执行 Electron 手动冒烟：当前环境没有真实 provider/key，无法完成真实的生成、抽取、
故事医生提案与回滚按钮点击链路，且按计划不启动 Electron。M7 行为由自动化测试与构建覆盖：
`npm test` 共 76 files / 1354 tests（core 5/139；server 55/888，含新增 `m7Flow.test.ts` 2 个端到端
场景、`storyDoctorRepository` 28、`storyDoctorService` 16、`storyDoctorJobService` 8、
`storyDoctorContext` 19、`factOverrideRepository` 28、`chapterRepository` 84、`handlers` 70；
ui 16/327，含 `StoryDoctorPage.test.tsx` 18、`ChapterPage.test.tsx` 54、`StudioPage.test.tsx` 31、
`App.test.tsx` 11），`npm run typecheck`、`npm run lint` 与 `npm run build`（main / preload /
renderer）均通过。

需要真实 provider 时可按 README“手动冒烟（Electron）”步骤 20–21 执行：在工作室侧栏进入
“故事医生”，提交自然语言修正并确认待处理提案的“理解”“影响预览”；点“应用修正”后确认 run
变为“已应用”、页面不再展示“影响预览”区域（仅待处理 run 显示；无影响时显示 `未影响下游章节`），在章节“事实”页查看目标事实与 override、在
“一致性”页查看本章正文不一致（仅抑制/替换）与下游影响项，且正文/摘要不变；点“撤销修正”后
确认事实恢复、override 撤销、一致性页待处理影响项关闭（`故事医生修正已撤销`），以及拒绝提案
与无效 AI 输出的 typed 错误。在已定稿章节先“修订本章”并修改正文、重新分析后就绪再定稿形成
第 2 版，再在“版本历史”对历史版本回滚，确认 `已创建回滚草稿：使用历史版本正文，请分析后定稿。`、
canon 暂不变，重新分析并定稿后旧版本保留且账本恢复为历史版本内容。无 canon、当前定稿、已有
草稿、缺失版本等 typed 错误（`尚无已定稿章节，无法使用故事医生`、`目标版本已是当前定稿`、
`章节已有未定稿的草稿`、`版本不存在` 等）与提示词安全/预览只读/原子回滚由服务、IPC 与集成测试
覆盖。
