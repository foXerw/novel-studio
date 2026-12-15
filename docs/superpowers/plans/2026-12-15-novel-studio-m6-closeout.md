# Novel Studio M6 收尾记录（2026-12-15）

> 范围：Task 11 — M6 长线审阅、文风档案与导出的端到端集成测试、文档与收尾。
> 基线 `0b10f10`（`feat/m6-longform`，Tasks 1–10 已完成）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 70 个测试文件、1191 个测试全部通过（core 5 files / 127 tests；server 50 / 774；ui 15 / 290；desktop 无测试）     |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 Task 11 之前（69 files / 1181 tests：core 127 / server 764 / ui 290）多 1 个
文件、10 个测试：新增的 `packages/server/src/integration/m6Flow.test.ts`（1 file / 3 tests）
与最终修复轮补充的 7 个 server 测试（`reviewInboxRepository` 2、`exportRecordRepository` 1、
`exportService` 4）。最终修复轮修正了 L3 全书伏笔范围、导出账本 `running`→`done`/`error`
语义与 L0 blocker 引导文案。

## 集成测试

新增 `packages/server/src/integration/m6Flow.test.ts`。夹具沿用 `m5Flow.test.ts` 模式：
临时工作区、真实的 `library.db`（v2 迁移）与 `project.db`（v7 迁移）、`ProjectRegistry`、
`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、`ImpactRepository`、
`FactOverrideRepository`、`StyleProfileRepository`、`ReviewInboxRepository`、
`ExportRecordRepository`、`ExportRepository`、`ChapterContextService`、`ChapterService`、
`ChapterAnalysisService`、`ChapterJobService`、`ChapterAnalysisJobService`、
`ChapterReviewService`、`ChapterReviewJobService`、`LongReviewService`、`LongReviewJobService`、
`ImpactService`、`ExportService`、`JobRunner` 与 `UsageRepository`；唯一替身是注入
`resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接通过 `BlueprintRepository.saveDraft` +
`must` 锚点审批 + `approve()` 构建（2 卷 4 章、4 个实体、1 条 must 锚点、1 条 Bible 设定），
不经过 AI；3 个场景各自创建独立夹具。任务等待使用 5s 上限、5ms 间隔的有界轮询；`finally`
中关闭 registry/数据库并删除临时目录。断言两库 schema 版本为 v2 / v7。

覆盖场景：

1. **文风档案（预览 + L1 提示词 + 缺席对照 + 不阻断）**：
   - 未保存档案时 `context.preview(ch1)` 无 `style` 段，L1 审阅任务（`review` 任务经真实
     `ChapterReviewJobService` 与 `ChapterReviewService`）提示词不含
     `## 文风档案与禁用表达`/禁用表达/样例，任务完成且无 L1 问题。
   - `StyleProfileRepository.save` 保存项目档案（名称 trim、禁用表达 trim/去空后为
     `['仿佛','不禁']`），`get()` 返回同一视图。
   - 保存后预览出现 `{id:'style', label:'文风档案', included:true}` 段，内容含视角/时态/
     语气/句长节奏/禁用表达/风格样章，位于 `anchors` 之后；L1 提示词在 `## 审阅标准` 之前
     出现 `## 文风档案与禁用表达` 及全部字段与样章；Fake 返回一条 L1 `style`/`high` 问题
     并正常落库。
   - 档案与 L1 建议不阻断任何流程：草稿定稿成功（章节 `canon`、`ledger_version=1`）；
     `usage_ledger` 有 2 条归属项目的 `review_l1` 行（30/5 与 90/30）。
2. **L2/L3 建议性审阅与收件箱去重**：
   - 真实生成/分析/定稿 3 章跨 2 卷（第 1 卷 2 章、第 2 卷 1 章；第 4 章保持未定稿）：
     第 1 章写入 `has_ability 灵视`、open 伏笔「青铜钥匙的秘密」与 open 伏笔「影子的真名」
     及 active 摘要；第 2 章写入 `uses_ability 灵视` 与 `located_at 无光之城`（实体 id 解析用），
     并回收伏笔「影子的真名」（`resolved`）；第 3 章写入 `status 警觉`。3 次首次定稿后
     `ledger_version=3`、4 条 active 事实、1 条 open + 1 条 resolved 伏笔、0 change set、
     0 影响项。
   - `LongReviewJobService.startVolumeReview({volumeId:v1})` 创建 `review` 任务（输入
     `{volumeId}`、target `volume/v1`）；轮询 `done`、输出 `{volumeId, runId}`；原始
     `review_runs` 行 `layer='L2'`、`scope='volume'`、`target_id=v1`、
     `prompt_version_id='volume.reviewL2.v1'`、输入/输出 token 120/40、`error=NULL`。Fake 请求
     提示词含本卷规划/卷摘要/计划摘要/节拍、两章 active 摘要、主要角色卡、未回收伏笔
     （仅 open「青铜钥匙的秘密」，不含已回收「影子的真名」）、卷末状态切片
     （`林昼 拥有能力：灵视`、`林昼 位于：无光之城`），不含正文 `FILLER`、
     不含第 2 卷章节/摘要、不含原始实体 id。收件箱 L2 问题按 `chapterOrder` 映射到正确章节
     （2→第 2 章、1→第 1 章）与卷标题，去重键
     `l2:<volume1Id>:pacing:第一卷中段节奏偏慢` / `l2:<volume1Id>:consistency:卷末能力状态矛盾`；
     `usage_ledger` 写入一条归属项目的 `review_l2`（120/40、缓存 8）。
   - 驳回问题 A（理由 `测试驳回`）后用同一多问题 Fake 输出重跑：新 run 行（token 110/35）
     完成；作者驳回键 A 未重建（原问题保持 `dismissed`/`测试驳回`，L2 问题总数为 3）；问题 B
     的旧问题关闭并写 `L2_REPLACED_RESOLUTION_REASON`，同一去重键在新 run 下有新的 `open`
     问题；收件箱显示 2 条 L2 run、2 条 `review_l2` 用量行。
   - `startBookReview()` 创建 `review` 任务（输入 `{}`、target `project/<projectId>`），
     输出仅 `{runId}`；`review_runs` 行 `layer='L3'`、`scope='book'`、`target_id=projectId`、
     `prompt_version_id='book.reviewL3.v1'`、token 150/50。L3 提示词含全书概要/故事契约/
     分卷规划/3 章摘要/伏笔总览（含 open「青铜钥匙的秘密」与 resolved「影子的真名」及
     `状态：未回收`/`状态：已回收`）/事实账本概览，不含未定稿第 4 章摘要、不含正文；R11：
     事实行为 `林昼 拥有能力：灵视`、`林昼 位于：无光之城`、`林昼 身份/状态：警觉`，提示词不含
     原始实体 id。收件箱 L3 问题映射到第 3 章/第 2 卷，全局问题无章节/卷；`usage_ledger`
     写入一条归属项目的 `review_l3`（150/50、缓存 5）。
   - 顾问性断言：所有 L2/L3 问题 severity 均非 `blocker`；L2/L3 前后对全部项目表
     （`facts`/`fact_reveals`/`knowledge`/`events`/`fact_dependencies`/`foreshadows`/
     `foreshadow_links`/`summaries`/`chapters`/`chapter_revisions`/`change_sets`/
     `impact_items`/`entities`/`bible_entries`/`anchors`/`style_profiles`/`project` 等，
     仅排除 `review_runs`/`review_issues`/`jobs`）做全量快照比对，canon/账本/项目字段完全
     不变；并在存在 open L2/L3 问题时直接调用 `ExportService.exportSnapshot({format:'markdown'})`
     成功，证明建议性问题不阻断导出。
3. **导出门禁、快照与导出账本**：
   - 真实生成/定稿 3 章并创建第 4 章草稿（带草稿正文/摘要）；夹具以直插 SQL 确定性构造一条
     `change_set` 与 `pending`/`blocker` 影响项（种子注释说明仅用于确定性夹具，断言仍经
     真实 `ImpactService`/`ExportService`）；`exportSnapshot({format:'markdown'})` 以
     `INVALID_INPUT('存在未解决的高严重度一致性影响项，暂不能导出')` 拒绝，写入 1 条 `error`
     导出账本行（含精确门禁消息）、不产生快照目录。
   - 通过 `ImpactService.resolveImpact(id,'dismiss','测试驳回')` 解除后，Markdown 导出成功：
     `exports/<id>/` 含 `manifest.json` 与 `manuscript/001-第一章 雨夜.md`、
     `002-第二章 无光之城.md`、`003-第三章 守光会.md`；3 个正文文件与 canon revision 正文
     逐字节一致；无第 4 章文件；manifest `schemaVersion=1`/projectId/title/format/exportedAt/
     chapters（order/title/file/wordCount）/排序后的 files，且不含草稿正文/摘要。
   - JSON 导出成功：`bible.json`、`plan.json`、`facts.jsonl`（4 条 active 事实）、
     `foreshadows.json`、`summaries.json`（仅第 1–3 章 active 摘要）与 `manifest.json`；
     所有文件不包含草稿正文/摘要；`plan.json` 含两卷标题；`summaries.json` 不含第 4 章。
   - `ExportRecordRepository.list(projectId)` 最终共 4 行：格式 markdown/json 的 2 条 `done`
     行（路径存在、id 与返回结果一致、error 为 null），以及 1 条 markdown `error`（pending
     blocker 门禁消息）与 1 条 `docx` `error`（`INVALID_INPUT('只支持导出 Markdown 或 JSON
     快照')`，由单次文档格式尝试产生）；无 `running` 残留、失败行路径均不存在，`exports/` 目录
     仍只有两个成功快照目录。
   - 孤儿任务清理（queued/running/paused → `error` + `应用重启，任务已中断`、不阻断项目
     操作）由既有 `handlers.test.ts`/`jobRepository.test.ts`/`jobRunner.test.ts` 覆盖，本集成
     测试不重复断言。

**TDD 记录**：先写占位集成测试并运行，RED（1 file / 1 test failed，
`M6 集成测试夹具尚未实现`）；随后实现完整夹具与 3 个场景，GREEN（1 file / 3 tests passed）。
首次运行暴露的仅是测试夹具的 SQL 占位符计数错误（已修），集成未暴露生产缺陷，本任务未修改
任何生产代码。

## M6 范围与限制

- **已实现（M6）**：项目级文风档案（`style_profiles`，进入生成上下文 `style` 段与 L1 提示词
  `## 文风档案与禁用表达` 节）；预算化的卷级（L2）与全书（L3）建议性审阅（12k / 16k
  token，只用规划/摘要/状态切片/伏笔/角色卡，不读正文；L2 仅未回收伏笔，L3 全部伏笔）；
  L2/L3 运行与问题复用
  `review_runs`/`review_issues`，去重键与作者驳回抑制、同层同范围替换原因；项目级审阅收件箱
  （L0–L3 映射、运行、卷 canon 计数、stale 计数、非阻断问题驳回）；Canon 导出快照（仅
  Markdown/JSON，canon 章节正文/active 摘要/账本，草稿排除）与 `pending blocker` 影响项门禁、
  `library.db.exports` 账本及失败清理；运行时构建时孤儿任务清理（`应用重启，任务已中断`）。
- **Schema**：`project.db` v7（`style_profiles` 及项目唯一部分索引）、`library.db` v2
  （`exports`）；forward-only，旧数据保留，更高版本仍以 `SCHEMA_TOO_NEW` 拒绝。
- **文风档案限制**：仅项目作用域有写入与 UI；人物级 `character` 作用域仅保留 schema。
  字段全空时上下文不出现 `style` 段；L1 在档案存在时输出节标题（无字段行）。不提供质量评分，
  不阻断定稿。
- **审阅限制**：L2/L3 仅手动触发，无自动卷/全书审阅、无批量审阅/取消；L2 审阅卷内已定稿
  章节且只带 `open` 未回收伏笔，L3 审阅全书已定稿章节且带全部伏笔（`open`/`resolved`/
  `abandoned`，按 `created_at`/`rowid` 排序，显示未回收/已回收/已放弃状态）；问题仅建议
  （不含 `blocker`），不写事实/change set/影响项，不阻断定稿或导出。`chapterOrder` 只映射
  范围内已定稿章节，其余归入卷/全书范围。
- **导出限制**：仅 `markdown` 与 `json`；不包含 DOCX/ePub/PDF、封面/插图/排版/打包或导出
  取消；导出快照只含 canon 数据（计划项包含已规划但未定稿章节的计划元数据，草稿正文/摘要
  永不进入）；每次 `exportSnapshot` 调用先写 `running` 账本行再转为 `done`/`error`。格式/
  门禁/无 canon 等前置拒绝写 `error` 行并保留原 typed `INVALID_INPUT` 消息、不建目录；
  收集快照/写出/账本 `done` 更新失败时删除导出目录、尽力写 `error` 行（原始错误文本或
  `导出失败` 回退）并抛出 `INTERNAL('导出失败，请稍后重试')`；`start` 插入失败时不建目录并
  抛同一 `INTERNAL`。导出记录外键级联仅适用于物理删除项目行；当前应用删除项目为软删除，
  library 项目行与导出记录保留。
- **孤儿任务**：仅运行时构建时一次性把上一进程遗留的 queued/running/paused 任务标记 `error`，
  不恢复、不重试；存活任务门禁仍仅针对本进程任务（R17/R18）。
- 详见 `README.md` 的“M6 范围与限制”与 `docs/02-data-model.md` §4.13。

## 裁定要点（R1–R21 highlights）

- **R1**：L2/L3 仅手动触发、仅建议性（永不 `blocker`），不阻断定稿或导出；只有 `pending`
  的 `blocker` 影响项阻断导出。
- **R2**：L2/L3 上下文预算 12k/16k tokens，仅由规划/摘要/状态切片/伏笔/角色卡装配、不读
  正文；stale 提示不可裁剪，裁剪顺序固定并记录 `droppedFor`。
- **R3**：L2/L3 问题无 anchorQuote，`chapterOrder` 可选映射章节；去重键
  `l2:<volumeId>:<category>:<标题>` / `l3:<projectId>:<category>:<标题>`（标题归一化），
  每层替换原因固定，作者驳回仅抑制同键重报。
- **R4**：单一项目级文风档案；禁用表达与样章进入生成上下文（`style` 段，位于 entities 之后
  可裁剪）与 L1 提示词；人物作用域保留不开放。
- **R5**：导出仅 Markdown（manuscript + manifest）与 JSON（bible/plan/facts/foreshadows/
  summaries + manifest）；canon-only；pending blocker 门禁；每次 `exportSnapshot` 调用先写
  `running` 账本行再转为 `done`/`error`，格式/门禁/无 canon 等前置拒绝写 `error` 行（保留
  原 `INVALID_INPUT` 消息）且不建目录；收集/写出/账本终态更新失败时清理导出目录、尽力写
  `error` 行并抛 typed `INTERNAL('导出失败，请稍后重试')`。
- **R6**：运行时构建把上一进程遗留的 queued/running/paused 任务标为 `error` +
  `应用重启，任务已中断`；不阻塞项目打开/关闭/删除，不恢复。
- **R7**：新增 7 个 IPC 通道（44→51）；`exports:snapshot` 接受完整 `ExportFormat` 枚举并由
  服务拒绝未支持格式；`reviews:inboxDismiss` 理由 schema 上限 1000、不 trim/min，让服务层
  `驳回理由不能为空` 透出。
- **R8**：明确推迟到 M7+：手稿/文件夹导入、DOCX/ePub/PDF、故事医生/`fact_corrections`、
  Bible/规划/锚点影响、回滚 UI、评测 harness、批量收件箱动作与导出取消、货币预算、L1 审阅
  上下文预算、自动 L2 触发（详见下方“推迟到 M7+”）。
- **R9**：L1 文风档案注入保持可选依赖（`styleProfiles?`），既有 M4 测试/构造点不变，IPC
  runtime 注入真实仓储。
- **R10**：项目收件箱覆盖 L0–L3；驳回 open L0 blocker 被拒并提示
  `L0 硬冲突不能驳回，请修复或标为例外`；L0 blockers 在章级审阅面板标为例外处理
  （收件箱提示 `L0 硬冲突请在章级审阅面板标为例外处理。`，不可驳回）；作者驳回只抑制匹配去重键。
- **R11**：`BookReviewContextInput` 增加必填 `entities`，L3 事实行与 L2 一样把实体 id 解析
  为名称（`世界`/回退原 id），`runBook` 传入已批准蓝图实体；本任务集成测试已在 L3 提示词中
  断言名称出现且原始 id 不出现。
- **R12–R18（沿用既有约束）**：状态切片严格早于目标章、当前版本/逐字引文/时间规则、候选与
  最新抽取 run 一致性、IPC 原因校验边界、仅本进程存活任务阻断项目切换/关闭/删除等既定
  规则保持生效；本任务未改动其行为。
- **R19**：收件箱位置标签并行读取 `chapters.list()` 解析章序（缺失回退 `章节 · title`），
  卷序来自 `inbox.volumes`（缺失回退 `卷 · title`）；有 `chapterId` 显示章节标签，否则显示
  卷标签；有 `chapterId` 时提供“打开章节”。
- **R20**：收件箱默认筛选 layer=全部、status=待处理、severity=全部。
- **R21**：文风档案页标题“文风档案” + “返回工作室”、保存按钮“保存”，name trim 后提交、
  其余字段按输入提交，禁用表达按换行拆分/trim/去空；导出成功显示 `已导出：${path}` 与
  `Markdown`/`JSON` 格式标签，失败提示“导出失败”及服务端 typed message。

## 推迟到 M7+

- 手稿/文件夹导入；DOCX/ePub/PDF 导出。
- 故事医生自然语言修正提案（`fact_corrections`）；Bible/规划/锚点影响；LLM 语义影响、
  递归依赖传递闭包；回滚 UI。
- 评测 harness；批量收件箱动作、批量审阅/批量操作、导出取消；自动 L2 触发；跨章并行/
  批量生成。
- 货币成本估算、预算与强制限额；L1 审阅上下文 token 预算；人物级文风档案 UI；多服务商
  管理；规划/锚点编辑；新实体抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 孤儿任务不做恢复/续跑；仅清理为 `error`。

## 手动冒烟说明

Task 11 未执行 Electron 手动冒烟：当前环境没有真实 provider/key，无法完成真实的生成、抽取、
L1/L2/L3 审阅与导出按钮点击链路，且按计划不启动 Electron。M6 行为由自动化测试与构建覆盖：
`npm test` 共 70 files / 1191 tests（core 127；server 774，含新增 `m6Flow.test.ts` 3 个端到端
场景；ui 290，其中 `StyleProfilePage.test.tsx` 9、`ReviewInboxPage.test.tsx` 20、
`StudioPage.test.tsx` 29、`ConsistencyPage.test.tsx` 22、`ChapterPage.test.tsx` 46），
`npm run typecheck`、`npm run lint` 与 `npm run build`（main / preload / renderer）均通过。

需要真实 provider 时可按 README“手动冒烟（Electron）”步骤 15–19 执行：保存文风档案并确认
上下文预览 `文风档案` 段（以及 L1 审阅正常且不阻断）；运行 L2 卷级/L3 全书审阅、在收件箱
驳回并重跑验证去重与替换；在一致性页制造 pending blocker 影响项后，确认页面“导出”区的
Markdown/JSON 按钮禁用并显示 `存在未处理的高严重度影响项，暂不能导出。`，解决后点击
“导出 Markdown”/“导出 JSON”并核对 canon 章节/摘要/账本不含草稿（`plan.json` 仍包含全部
已批准计划项）、导出账本 `done` 行与快照文件（每次调用先写 `running` 再转 `done`/`error`；
前置拒绝写 `error` 行且不建目录）；`exports:snapshot` 的 typed 错误
`存在未解决的高严重度一致性影响项，暂不能导出` 及 DOCX/ePub/PDF 的
`只支持导出 Markdown 或 JSON 快照` 拒绝（均写 `error` 行且不建目录）由服务/IPC 自动化测试
覆盖（UI 仅渲染 Markdown/JSON 两个导出按钮，无法从 Electron 触发未支持格式）；可选地验证
重启后遗留任务标记为 `error` 且不阻塞导航。
