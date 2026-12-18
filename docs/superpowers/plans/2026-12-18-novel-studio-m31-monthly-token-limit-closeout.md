# Novel Studio M31 收尾记录（2026-12-18）

> 范围：M31 月度 Token 上限
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m31-monthly-token-limit.md`）。
> 基线 `65e0ab3`（master，M30 收尾，与 origin 同步）；分支 `feat/m31-monthly-token-limit`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2019 个测试全部通过（core 5 files / 203 tests；server 79 / 1284；ui 21 / 532；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M30 基线（105 files / 2011 tests：core 203 / server 1277 / ui 531）增加 8 个测试：
core 不变（`schemas.test.ts` 更新夹具并加入 token 字段合法/非法断言）；server +7（`budget.test.ts`
新增/改写全局与项目 token 上限、overview token 聚合、assertCanCall token 阻断/优先/未定价用例与消息
helper；`budgetGuard.test.ts` +1；`handlers.test.ts` +1）；ui +1（`BudgetPage.test.tsx` 新增 token
超限与双超限状态用例，`SettingsPage.test.tsx` 改写全局预算用例并新增加载回填断言）。无新增测试文件；
`project.db` 保持 v8、`library.db` 保持 v5；IPC 保持 99；无新依赖。

## 提交要点（基线 `65e0ab3` → 本收尾记录提交前）

- `docs: add M31 monthly token limit plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add monthly token limit fields to budget contracts`：`GlobalBudgetView` / `GlobalBudgetInput` /
  `SaveProjectBudgetInput` 新增 `monthlyTokenLimit`；`BudgetOverviewView` 新增 `tokensUsed`、
  `projectTokenLimitOverride`、`globalMonthlyTokenLimit`、`effectiveTokenLimit`、`overTokenLimit`；
  `BudgetTokenLimitSchema` 接入四处严格 schema；`schemas.test.ts` 更新夹具与合法/非法用例。
- `feat(server): add monthly token limit to budget service and guard`：`budget.ts` 新增
  `BUDGET_MONTHLY_TOKEN_LIMIT_KEY` / `TOKEN_LIMIT_INVALID_MESSAGE` / `buildTokenLimitExceededMessage` /
  `isValidTokenLimit`；`getGlobal`/`setGlobal`、`getProjectTokenOverride`/`setProjectOverride`（三参）、
  `getOverview` token 字段与 `assertCanCall` token 阻断（金额优先）；`handlers.ts` `budget:saveProject`
  传入两项上限；`budget.test.ts` 重写相关断言并新增用例，`budgetGuard.test.ts`、`handlers.test.ts`、
  `m11Flow.test.ts`、`m15Flow.test.ts` 同步载荷与期望。
- `feat(ui): edit and display monthly token limits in budget views`：`SettingsPage.tsx` 新增全局 Token
  上限输入/校验/保存/回填；`BudgetPage.tsx` 新增 token 统计、合并状态文案、项目 Token 上限输入与提示、
  保存时同时提交并在本地按字段校验；`mockApi.ts` 工厂与 `budget` 默认实现补齐 token 字段；
  `SettingsPage.test.tsx`、`BudgetPage.test.tsx`、`api.test.ts` 更新与新增用例。
- `test: align M31 monthly token limit docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤 57
  与退出步骤顺延为 58、新增“M31 范围与限制”、M30 推迟列表标注、设计与技术栈 M1–M31）、
  `docs/02-data-model.md`（新增 §4.38 并标注 §4.37 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core `schemas.test.ts` 4 个用例因缺字段/未知字段失败后实现转
  GREEN；server `budget.test.ts` 14 个用例因缺少字段/方法/消息失败后实现转 GREEN；UI 8 个用例因缺少
  输入/统计/状态文案失败后实现转 GREEN。
- 过程中修正：一处 python 批次脚本因 `monthlyLimit: 0, enforcement: 'block'` 在 handlers 测试中出现 4 次
  导致断言中止（未写入任何文件），改为按实际次数替换后重新执行；`SettingsPage.test.tsx` 新增断言中一处
  误写的条件表达式立即更正为固定期望文案。

## 范围之外 / 推迟

- Token 上限按月（UTC）统计项目 `input + output` tokens（缓存不重复计入），与金额预算共用 `warn`/`block`；
  不支持按功能/按服务商上限、调用前成本预估、多币种、告警或报表；不中断进行中的调用。
- 其余推迟项同 README “M31 范围与限制 / M32+ 推迟”与 `docs/02-data-model.md` §4.38。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M31 行为由预算服务/守卫/处理器/界面测试与
  完整套件、构建覆盖。手动冒烟步骤见 `README.md` 步骤 57。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
