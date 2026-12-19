# Novel Studio M35 收尾记录（2026-12-18）

> 范围：M35 L1 审阅上下文预算设置项
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m35-l1-context-budget-setting.md`）。
> 基线 `7b8be6f`（master，M34 收尾，与 origin 同步）；分支 `feat/m35-l1-context-budget-setting`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2048 个测试全部通过（core 5 files / 206 tests；server 79 / 1299；ui 21 / 543；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M34 基线（105 files / 2036 tests：core 204 / server 1293 / ui 539）增加 12 个测试：
core +2（`schemas.test.ts` 新增预算设置合法/非法用例，`ipc.test.ts` 通道计数更新）；server +6（`settings.test.ts`
+3、`chapterReviewService.test.ts` +1、`handlers.test.ts` 通道计数更新并 +2）；ui +4（`api.test.ts` +2、
`SettingsPage.test.tsx` +2）。无新增测试文件；`project.db` 保持 v9、`library.db` 保持 v5；IPC 100 → 102；无新依赖。

## 提交要点（基线 `7b8be6f` → 本收尾记录提交前）

- `docs: add M35 L1 context budget setting plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add L1 context budget setting contract and channels`：`L1ContextBudgetView` /
  `SetL1ContextBudgetInput`；严格 schema（整数 1000–100000）；通道 `ai:getL1ContextBudget` /
  `ai:setL1ContextBudget` 与契约；`ipc.test.ts` 通道计数 100 → 102、`schemas.test.ts` 新增用例。
- `feat(server): make the L1 review context budget configurable via settings`：`settings.ts` 常量
  （`L1_CONTEXT_BUDGET_SETTING_KEY` / MIN / MAX / 消息）与 `getL1ContextBudget` / `getL1ContextBudgetTokens` /
  `setL1ContextBudget`；`ChapterReviewService` 新增 `getL1ContextBudgetTokens` 动态 getter 支持并在 `run` 中解析；
  `handlers.ts` 扩展 `AiSettingsLike`、运行时接入 getter、注册两通道；`settings.test.ts`、`chapterReviewService.test.ts`、
  `handlers.test.ts`（含 `StubAiSettings` 新方法与运行时动态预算测试）更新。
- `feat(ui): configure the L1 review context budget in settings`：`api.ts` 两方法与接口；`mockApi.ts` 默认实现与覆盖类型；
  `SettingsPage.tsx` 新增“L1 审阅上下文预算”卡片（载入回填、本地校验、保存/忙碌/成功/失败与回填）；`api.test.ts`、
  `SettingsPage.test.tsx` 新增用例。
- `test: align M35 L1 context budget setting docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤 61 与退出
  步骤顺延为 62、新增“M35 范围与限制”、M34 推迟列表标注、设计与技术栈 M1–M35）、`docs/02-data-model.md`
  （新增 §4.42 并标注 §4.41 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core 报通道数 100≠102 与 schema 未定义后实现转 GREEN；server 7 个用例因缺少
  方法/动态预算/通道处理器失败后实现转 GREEN（其中 `handlers.ts` 首次脚本因 `SetAiRetryPolicyInputSchema,` 在 import 与
  使用处重复匹配而中断，未写入该文件，改用唯一上下文锚点后应用成功）；UI 4 个用例因缺少 API 方法与设置卡片失败后实现转
  GREEN。
- 全部既有测试（含 102 通道契约计数、L1 裁剪摘要展示与预算化提示词测试）保持通过。
- 首次根级 `npm test` 出现既有 `ChapterPage` 影响预览用例一次高并发时序失败（`previews impact in the aside with
  summary and downstream items`，`toBeDisabled` 时序）；单独重跑该用例、完整 ui workspace 以及根级 `npm test`
  重跑均通过，与 M11 收尾记录的同类偶发时序现象一致，与 M35 改动无关。

## 范围之外 / 推迟

- 预算为库级全局设置，不按项目保存；范围固定 1000–100000，不能关闭裁剪；`estimatedTokens` 仍为粗略字符估算；已启动的
  L1 任务不中断；不展示被丢弃条目明细。
- 其余推迟项同 README “M35 范围与限制 / M36+ 推迟”与 `docs/02-data-model.md` §4.42。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M35 行为由设置服务、审阅服务、处理器/运行时、界面测试与
  完整套件覆盖。手动冒烟步骤见 `README.md` 步骤 61。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
