# Novel Studio M11 收尾记录（2026-12-18）

> 范围：M11 成本透明、预算控制与多服务商管理（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m11-cost-budget-providers.md`）。
> 基线 `125c5ef`（master，M10 收尾）；分支 `feat/m11-cost-budget-providers`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 95 个测试文件、1758 个测试全部通过（core 5 files / 179 tests；server 70 / 1141；ui 20 / 438；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M10 基线（90 files / 1643 tests：core 163 / server 1084 / ui 396）多 5 个测试
文件、115 个测试：core +16（`schemas.test.ts` 新增价格/预算/预算概览/用量成本 schema 与校验用例，
`ipc.test.ts` 通道数 70→80），server +57（新增 `ai/pricing.test.ts` 10、`ai/budget.test.ts` 19、
`ai/budgetGuard.test.ts` 6、`integration/m11Flow.test.ts` 3；`ai/settings.test.ts` 15→24、
`ai/usage.test.ts` 3→5、`ipc/handlers.test.ts` 87→94；既有 usage summary 期望补充
`costEstimate: 0`），ui +42（新增 `pages/BudgetPage.test.tsx` 14；`pages/SettingsPage.test.tsx`
11→24、`lib/api.test.ts` 73→83、`lib/format.test.ts` +2、`pages/StudioPage.test.tsx` +2、
`App.test.tsx` +1；`ChapterReviewPanel.test.tsx` 成本用例改为断言 CNY 显示）。

**稳定性说明**：首次运行根级 `npm test` 时，既有 `ChapterPage.test.tsx > previews impact in the
aside with summary and downstream items` 在高并发下偶发一次 `toBeDisabled()` 时序失败；单独重跑
该用例、重跑整个 ui workspace 以及再次运行根级 `npm test` 均通过（1758/1758）。该用例与 M11
改动无关，未修改其断言。

## 提交要点（基线 `125c5ef` → 本收尾记录提交前）

- `docs: add M11 cost, budget, and provider management plan`：计划文档（8 个任务、Global
  Constraints、Review Focus、Self-Review）。
- `feat(core): add M11 pricing, budget, and provider lifecycle contracts`：`BUDGET_ENFORCEMENTS`、
  `BUDGET_EXCEEDED` 错误码、`ModelPriceView`/`SaveModelPriceInput`/`DeleteModelPriceInput`/
  `AiProviderIdInput`/`AiSetProviderEnabledInput`/`GlobalBudgetView`/`GlobalBudgetInput`/
  `SaveProjectBudgetInput`/`BudgetFeatureCost`/`BudgetOverviewView` 类型与严格 Zod schema；
  `UsageSummary`/`UsageFeatureSummary` 增加 `costEstimate`；IPC 70→80 通道（`ai:deleteProvider`、
  `ai:setDefaultProvider`、`ai:setProviderEnabled`、`cost:getPricing`、`cost:savePrice`、
  `cost:deletePrice`、`budget:getGlobal`、`budget:setGlobal`、`budget:getOverview`、
  `budget:saveProject`）。
- `feat(server): add model pricing and auto cost estimates in usage ledger`：
  `packages/server/src/ai/pricing.ts`（`calculateModelCost`、`PricingService` 存
  `pricing.models`、校验文案/排序/幂等删除/损坏回退）；`UsageRepository` 可注入时钟、
  `record` 未显式提供 `costEstimate` 时按价格自动计算、显式数字/`null` 保留；`summary` 增加总计
  与每功能 `costEstimate`。
- `feat(server): add monthly budget service and provider budget guard`：
  `packages/server/src/ai/budget.ts`（`BudgetService` 全局预算 `budget.monthlyLimit`/
  `budget.enforcement`、项目覆盖 `project.ai_settings_json.budget.monthlyLimit` 合并/清除、
  UTC 月度概览 `getOverview`、`assertCanCall`/`BUDGET_EXCEEDED` 文案、`formatYuan`）与
  `guardAiProvider`（`generateObject` 前检查预算、`testConnection` 透传）。
- `feat(server): add provider delete, default switching, and enable/disable lifecycle`：
  `AiSettingsService.deleteProvider`（先删密钥再删行，密钥删除失败保持原状；删除默认顺延到最早
  剩余服务商或清除默认）、`setDefaultProvider`（停用服务商拒绝）、`setProviderEnabled`（默认
  不可停用）、`resolve` 对停用服务商抛
  `AI_NOT_CONFIGURED('AI 服务商已停用，请启用或选择其它默认服务商')`。
- `feat: expose provider lifecycle, pricing, and budget IPC channels with guarded AI calls`：
  `handlers.ts` 新增 `pricing`/`budget` 必填依赖与 10 个通道（严格 schema、输出校验、
  `NO_ACTIVE_PROJECT` 门禁、`budget:saveProject` 保存后返回刷新概览）；项目 runtime 统一
  `resolveAi` 用 `guardAiProvider` 包装并接入全部 7 个 AI 任务服务；Electron 主进程构造
  `PricingService`/`BudgetService`；`handlers.test.ts` 新增 7 个 IPC/守卫用例；`m9Flow`/`m10Flow`
  夹具传入新依赖；UI `api.ts` 新增 `ai.deleteProvider`/`setDefaultProvider`/
  `setProviderEnabled`、`cost.*`、`budget.*` 与 `api.test.ts` 10 个调用用例；`mockApi.ts` 新增
  `makeModelPriceView`/`makeGlobalBudgetView`/`makeBudgetFeatureCost`/`makeBudgetOverviewView`
  与 cost/budget/provider 覆盖。
- `feat(ui): manage providers, model prices, and global budget on SettingsPage`：
  `SettingsPage` 并行加载设置/价格/全局预算（保留加载/错误/重试与表单保存/测试连接/清除密钥
  流程），新增“服务商列表”（默认/已停用徽标、掩码 Key 行、编辑/设为默认/停用启用/内联确认
  删除/新增服务商与操作中禁用）、“价格档位”（列表/编辑/内联确认删除/表单本地校验/保存）与
  “全局预算”（月度限额/提醒或阻断/保存预算）区块与样式；`SettingsPage.test.tsx` 11→24。
- `feat(ui): add budget page, studio cost entry, and CNY cost display in review panel`：
  `formatCurrency`、`lib/usageLabels.ts`（共享功能中文标签与 token 千分位）、`BudgetPage`
  （月度概览/状态徽标/未定价提示/按功能花费/项目预算覆盖表单）、`StudioPage` 左栏“成本”入口、
  `App` 的 `budget` 视图路由、`ChapterReviewPanel` 成本页显示 `估算花费 ¥x.xx` 与每功能行
  `¥x.xx`、样式；`format.test.ts`、`BudgetPage.test.tsx`、`StudioPage.test.tsx`、
  `App.test.tsx`、`ChapterReviewPanel.test.tsx` 相应补充/更新。
- `test: add M11 cost, budget, and provider flow`：新增
  `packages/server/src/integration/m11Flow.test.ts`（3 个端到端场景）；core schema 测试 lint
  清理。
- 文档收尾：更新 `README.md`（阶段说明、AI 配置多服务商/价格/预算说明、手动冒烟步骤 29–30
  与退出步骤顺延为 31、新增“M11 范围与限制”、M10 推迟列表标注 M11 已落地、设计与技术栈
  M1–M11）、`docs/02-data-model.md`（§2.5 `app_settings` 键、§2.7 `cost_estimate` 说明、新增
  §4.18 M11 实现说明、§4.17 推迟列表标注）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先在 `schemas.test.ts`/`ipc.test.ts` 添加 M11 契约测试，运行确认 19 个失败（缺少
  schema/通道）后实现核心契约至 GREEN；期间修正测试中一处把合法 `{ providerId, enabled }`
  误列入非法清单，以及 `month` 正则收紧为合法月份 `01–12`。
- Task 2：先写 `pricing.test.ts` 与扩展 `usage.test.ts`，确认模块缺失失败后实现 `pricing.ts`
  与 `UsageRepository` 改动至 GREEN；修正预算测试中一处舍入夹具加数。
- Task 3：先写 `budget.test.ts`/`budgetGuard.test.ts`，确认模块缺失失败后实现 `budget.ts`/
  `budgetGuard.ts` 至 GREEN；修正测试夹具 `prepare` 泛型参数与 preload 重复 id，并把守卫改为
  `async` 以确保拒绝以 Promise 形式返回。
- Task 4：先在 `settings.test.ts` 追加 9 个生命周期用例并确认全部失败（方法缺失），再实现
  `deleteProvider`/`setDefaultProvider`/`setProviderEnabled`/`resolve` 停用检查至 GREEN；修正
  一处 `expect(await ...)` 笔误。
- Task 5：先扩展 `handlers.test.ts`、`api.test.ts` 与 `mockApi.ts`，`api.test.ts` 确认 10 个新
  调用失败后实现 API 客户端；handlers 测试与生产 wiring 同批落地后 GREEN（受先前 Task 1 的
  通道类型约束，未单独取得 handlers 的 RED 运行）；既有测试中的 usage summary 期望与
  `StubAiSettings` 同步更新。
- Task 6：先扩展 `SettingsPage.test.tsx` 并确认 13 个新用例全部失败（找不到“服务商列表”/
  “价格档位”/“全局预算”），再重写 `SettingsPage` 并补充 CSS 至 GREEN；将删除服务商确认文案的
  标题拆为独立 `<strong>` 以支持精确文本查询，并修正两个用例的 `cleanup()`。
- Task 7：先添加 `formatCurrency`、`BudgetPage`、Studio 左栏/App 路由与 `ChapterReviewPanel`
  成本断言测试，确认 5 个测试文件失败，再实现 `formatCurrency`、`usageLabels`、`BudgetPage`、
  左栏/路由与成本显示至 GREEN。
- Task 8：新增 `m11Flow.test.ts` 并首次运行即 GREEN（功能已在前序任务实现，属端到端验证）；
  文档与收尾后重跑全部门禁通过。

## 集成测试

新增 `packages/server/src/integration/m11Flow.test.ts`，三个场景，均为临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 真实 `ProjectRegistry`/`AiSettingsService`/
`UsageRepository`/`PricingService`/`BudgetService` + `MemorySecretStore` + 可注入时钟 +
`FakeAiProvider`（通过 `providerFactory` 注入），在 `finally` 关闭 registry/数据库并带重试删除
临时根目录；无网络、无真实 provider。

1. **定价 → 用量 → 汇总 → 概览**：IPC 保存服务商与 `deepseek-chat` 价格（2/8/1）→ 创建并打开
   项目 → 运行蓝图 intake（Fake 返回 1,000,000 输入 / 500,000 输出 / 200,000 缓存）→ 账本行
   `costEstimate = 5.8`、`providerId='p1'`、`model='deepseek-chat'`；`usage.summary` 与
   `budget:getOverview` 均显示 `costEstimate/projectSpent/globalSpent = 5.8` 与按功能行（token、
   cached、cost）；把服务商默认模型改为未定价的 `mystery-model` 再运行一次 intake（1,000/500）→
   新账本行 `costEstimate = null`，汇总 token 累加但 `costEstimate` 仍为 5.8，概览 `unpricedCalls = 1`。
2. **预算与守卫**：导入手稿并打开项目 → 价格 + 首次调用花费 5.8 → 全局 `{monthlyLimit:5,
   enforcement:'warn'}` 显示 `overBudget: true`，再次调用仍成功并累计到 7.8（provider 调用 2 次）→
   切到 `block` 后蓝图 intake 任务 `error` 且错误文案精确为
   `本月 AI 预算已用尽（已用 ¥7.80 / 预算 ¥5.00），本次调用已阻止`，provider 调用数与账本行数
   不变；另一 AI 任务服务 `chapters:runReview` 同样被阻断且不调用 provider → 项目覆盖
   `{monthlyLimit:100}` 使概览 `effectiveLimit:100/overBudget:false` 并允许调用（provider 调用
   3 次）→ 覆盖清空（`null`）恢复 `effectiveLimit:5/overBudget:true` 并再次阻断 → 时钟拨到
   2027-01 后 `month:'2027-01'`、花费归零、`overBudget:false`，允许调用（provider 调用 4 次）→
   全局 `{monthlyLimit:1, enforcement:'block'}` + 未定价模型运行 intake 成功（provider 调用 5 次），
   概览 `projectSpent:0, unpricedCalls:1, overBudget:false`。
3. **多服务商、价格与预算 IPC 校验**：无活动项目时 `budget:getOverview`/`budget:saveProject`
   返回 `NO_ACTIVE_PROJECT`；价格新增/排序/删除/非法输入（负价、空模型名）返回 `INVALID_INPUT`；
   全局预算默认值、非法金额/非法模式拒绝、合法值持久化；服务商保存两家（掩码视图不含明文
   Key）→ 设为默认 → 停用非默认 → 停用服务商不可设为默认（精确文案）→ 默认不可停用（精确
   文案）→ 重新启用 → 删除非默认（SecretStore 密钥清除、默认不变）→ 删除默认（列表/默认清空、
   密钥清除、`resolve` 抛 `AI_NOT_CONFIGURED`）→ 删除不存在返回 `NOT_FOUND('AI 服务商不存在')`。

## M11 范围与限制

- **已实现（M11）**：模型价格档位与自动 CNY 成本估算；项目/全局月度预算（UTC 自然月）、
  `warn`/`block` 模式与统一调用前守卫（`BUDGET_EXCEEDED`）；多服务商删除/设为默认/停用启用
  生命周期；设置页服务商列表 + 价格档位 + 全局预算；工作室“成本”页与项目预算覆盖；审阅成本
  页 CNY 显示；`UsageSummary` 加入 `costEstimate`。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  IPC 70→80；新增 `BUDGET_ENFORCEMENTS` 与 `BUDGET_EXCEEDED`。
- **限制**：币种固定 CNY，价格手工维护（无内置预设、不自动拉取）；按月（UTC）统计，无日/周
  预算、无 Token 上限、无调用前金额预估、无通知/图表/导出报表；预算只拦截 AI 调用；`overBudget`
  使用 `>=`（限额 0 立即超预算）；`block` 模式下已超预算项目的所有 AI 调用均被阻止直到提高
  限额、改为 `warn` 或进入下一自然月；未定价调用不增加花费也不触发阻断；显式 `cost_estimate`
  与历史行不随价格变更重算；每个 AI 服务使用服务商默认模型（无按功能模型覆盖/路由）；
  `testConnection` 不受预算限制；费用为估算，可能与服务商账单有差异；无多窗口/系列/跨项目预算。
- **M12+ 推迟**：按功能模型覆盖与自动模型路由、L1 审阅上下文 token 预算、调用前成本预估与
  Token 上限、多币种/汇率、价格预设/自动拉取、服务商级独立预算/多级预算与告警、成本报表/
  图表导出；字体子集化与字体/版式设置、封面/插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI
  抽取/Bible 生成/DOCX 手稿转换；备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留
  策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点
  影响；LLM 语义影响与递归依赖传递闭包；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、
  实体合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；
  userData 路径迁移/清理。
- **手动冒烟**：见 `README.md` 步骤 29–30；本环境未执行 Electron 手动冒烟（不启动 Electron
  且无真实 provider/key），M11 行为由 `m11Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。
- 详见 `README.md` 的“M11 范围与限制”与 `docs/02-data-model.md` §4.18。
