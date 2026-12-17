# Novel Studio M14 收尾记录（2026-12-18）

> 范围：M14 审阅收件箱批量驳回（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m14-bulk-inbox-dismiss.md`）。
> 基线 `6ca4858`（master，M13 收尾）；分支 `feat/m14-bulk-inbox-dismiss`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 99 个测试文件、1828 个测试全部通过（core 5 files / 186 tests；server 74 / 1188；ui 20 / 454；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M13 基线（98 files / 1812 tests：core 184 / server 1182 / ui 446）多 1 个测试文件、
16 个测试：core +2（`schemas.test.ts` 新增 `DismissInboxManyInputSchema` 接受/拒绝用例，
`ipc.test.ts` 通道数 82→83）；server +1 file / +6（新增 `integration/m14Flow.test.ts` 1；
`services/longReviewService.test.ts` +4；`ipc/handlers.test.ts` 96→97）；ui +8
（`pages/ReviewInboxPage.test.tsx` 20→27；`lib/api.test.ts` 85→86）。

## 提交要点（基线 `6ca4858` → 本收尾记录提交前）

- `docs: add M14 bulk inbox dismissal plan`：计划文档（5 个任务、Global Constraints、Review
  Focus、Self-Review）。
- `feat(core): add M14 bulk inbox dismissal contract and channel`：`DismissInboxManyInput` 类型、
  严格 `DismissInboxManyInputSchema`（1–500 个非空 ID、理由 ≤1000 不 trim）、IPC 通道
  `reviews:inboxDismissMany`（82 → 83）与契约条目。
- `feat(server): add atomic bulk dismissal for review inbox issues`：
  `ReviewInboxRepository.dismissIssues`（`db.transaction` 内批量更新 status/resolution_reason/
  updated_at）；`LongReviewService.dismissIssues`（空理由、空选择、去重、全量预校验 missing/
  non-open/L0 blocker 整批拒绝、事务写入并返回刷新收件箱）；4 个服务测试（含 L2 批量驳回与单条
  兼容）。
- `feat: expose bulk inbox dismissal through IPC, API client, and mocks`：`handlers.ts` 新增
  `reviews:inboxDismissMany`（`DismissInboxManyInputSchema` → `ReviewInboxViewSchema`，调用
  runtime `longReviews.dismissIssues`）；`handlers.test.ts` 通道数 83 与 1 个综合用例（严格校验、
  服务错误文案、原子拒绝无部分更新、成功后状态与重复驳回）；UI `api.ts` 新增
  `reviews.inboxDismissMany`、`api.test.ts` 调用表新增 1 项、`mockApi.ts` 新增 override 与默认
  实现。
- `feat(ui): add bulk selection and dismissal to the review inbox`：`ReviewInboxPage` 增加
  可驳回问题复选框、批量操作条（当前筛选全选、已选计数、共享理由、批量驳回按钮）、本地空理由
  提示、成功/错误/进行中状态、筛选切换清空选择、采纳新收件箱时裁剪选择与单条/批量互斥禁用；
  新增 `.reviews-bulk*`/`.reviews-issue-select` 样式；`ReviewInboxPage.test.tsx` 新增 7 项。
- `test: add M14 bulk inbox dismissal flow and align M14 docs`（本批提交）：新增
  `packages/server/src/integration/m14Flow.test.ts`；更新 `README.md`（阶段说明、手动冒烟步骤
  35–36 与退出步骤顺延为 37、新增“M14 范围与限制”、M13 推迟说明标注、设计与技术栈 M1–M14）、
  `docs/02-data-model.md`（新增 §4.21）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 M14 契约测试并确认 3 项失败（通道数 82 仍为 82、schema 未定义），实现
  `DismissInboxManyInput`/schema/IPC 至 GREEN；一次补丁脚本因错误的无操作断言中止导致仅提交了
  `types.ts`，补齐 `schemas.ts`/`ipc.ts` 后以 amend 合并进同一提交，core 186 项通过。
- Task 2：先在 `longReviewService.test.ts` 追加 4 个批量驳回用例并确认 4 项失败（方法缺失），
  实现仓库/服务方法至 GREEN（22 项）。
- Task 3：先扩展 `handlers.test.ts`（通道数 83 + 综合批量 IPC 用例）与 `api.test.ts`（新调用项），
  确认 `api.test.ts` 1 项失败、`handlers.test.ts` 2 项失败，再实现 handler、API 客户端与 mock 至
  GREEN（183 项）。
- Task 4：先追加 7 个 `ReviewInboxPage.test.tsx` 批量驳回用例并确认全部失败（找不到批量操作条/
  复选框），再实现界面与样式至 GREEN（27 项）。
- Task 5：新增 `m14Flow.test.ts` 首次运行 GREEN（1 项）；随后全部根级门禁通过（typecheck/lint/
  build 0 错误，测试 99 files / 1828 tests）。

## 集成测试

新增 `packages/server/src/integration/m14Flow.test.ts`，单场景：临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 真实 `ProjectRegistry`/`ManuscriptImportService`/
`createIpcHandlers`（真实 `AiSettingsService`/`UsageRepository`/`PricingService`/`BudgetService`/
`ExportRecordRepository`）+ 手稿导入项目（1 章 1 卷）并打开；向项目库直接写入 5 条问题
（L1 high `批量一`、L1 medium `批量二`、L1 low `单条驳回用`、L0 blocker `硬冲突`、绑定真实卷的
L2 medium `卷级批量`，各带 done `review_runs` 行，初态全部 open）。
`reviews:inbox` 确认 5 条待处理；批量接口非法载荷（空 ID 列表、多余字段、空 ID、501 个 ID、
1001 字理由、缺 `issueIds`、`null`）均返回 `INVALID_INPUT('输入参数无效')`；空白理由返回
`INVALID_INPUT('驳回理由不能为空')`；`[批量一, missing-issue]` 返回 `NOT_FOUND('问题不存在')`；
`[批量一, 硬冲突]` 返回 `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为例外')`；上述拒绝后
`批量一` 仍为 open/无理由（无部分更新）。提交 `[批量一, 批量二, 卷级批量, 批量一]` + `'  批量误报  '`
返回 `ok`：三条目标均为 `dismissed` + `resolutionReason='批量误报'`，`单条驳回用` 与 `硬冲突`
仍 open；直接查询 `review_issues` 表确认三行 `status='dismissed'`、`resolution_reason='批量误报'`，
其余两行 `open`。重复提交 `[批量一]` 返回 `INVALID_INPUT('只能驳回未处理的问题')`；既有
`reviews:inboxDismiss` 单条驳回 `单条驳回用`（`'  单条误报  '`）仍成功并记录 trim 后理由。全程
无网络、无 AI provider。

## M14 范围与限制

- **已实现（M14）**：审阅收件箱批量驳回——`DismissInboxManyInput` 严格 schema、IPC
  `reviews:inboxDismissMany`（82→83）、`ReviewInboxRepository.dismissIssues` 事务批量更新、
  `LongReviewService.dismissIssues` 去重与全量预校验原子提交、审阅收件箱页复选框/批量操作条/
  当前筛选全选/共享理由/本地校验/成功失败与进行中状态/筛选清空选择/选择裁剪；既有单条驳回与
  其它收件箱功能不变。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  核心仅新增类型/schema/通道契约（`APP_ERROR_CODES`/枚举不变）。
- **限制**：批量仅支持“驳回”单一动作（批量例外/修复/转候选/撤销未实现）；共享同一驳回理由；
  单次最多 500 项；选择仅保存在页面状态（刷新/重进清空）；无跨窗口乐观锁（单进程单写约束）；
  L0 blocker 仍不可驳回（需例外或修复）；仅更新 `status`/`resolution_reason`/`updated_at`，无额外
  审计行；不改变分类/严重度/去重键/统计。
- **M15+ 推迟**：批量收件箱例外/修复/转候选与批量撤销、导出取消；导入时 AI 抽取/Bible 生成、
  DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；自动模型路由（启发式/按复杂度）、服务商级
  故障切换/重试/降级、按功能选择不同服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前
  成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、
  成本报表/图表导出；字体子集化与字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/
  PDF/A）、封面/插图/目录页/书签/页眉页脚、PDF 加密；备份锁定/置顶、独立后台定时备份、自动
  备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；系列/
  多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；自动 L2 触发；新实体抽取、实体合并
  与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；userData
  路径迁移/清理。
- **手动冒烟**：见 `README.md` 步骤 35–36；本环境未执行 Electron 手动冒烟（不启动 Electron
  且无真实 provider/key），M14 批量驳回不依赖 AI，行为由 `m14Flow.test.ts`、服务/IPC/UI 自动化
  测试与构建覆盖。
- 详见 `README.md` 的“M14 范围与限制”与 `docs/02-data-model.md` §4.21。
