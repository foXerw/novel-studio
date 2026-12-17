# Novel Studio M19 收尾记录（2026-12-18）

> 范围：M19 AI 调用自动重试（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m19-ai-retry.md`）。
> 基线 `3650abe`（master，M18 收尾，本地领先 origin 20 个提交）；分支 `feat/m19-ai-retry`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1905 个测试全部通过（core 5 files / 192 tests；server 77 / 1220；ui 21 / 493；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M18 基线（101 files / 1883 tests：core 190 / server 1204 / ui 489）增加 2 个测试文件、
22 个测试：core +2；server +16（新增 `retry.test.ts` 11、`settings.test.ts` +3、`handlers.test.ts`
100→101、新增 `integration/m19Flow.test.ts` 1）；ui +4（`api.test.ts` +2、`SettingsPage.test.tsx`
+2）。`project.db` 保持 v8、`library.db` 保持 v4；IPC 86 → 88；无新依赖。

## 提交要点（基线 `3650abe` → 本收尾记录提交前）

- `docs: add M19 AI retry plan`：计划文档（5 个任务、Global Constraints、Self-Review）。
- `feat(core): add AI retry policy contracts and channels`：`AiRetryPolicyView`、
  `SetAiRetryPolicyInput`、`AiRetryPolicyViewSchema` / `SetAiRetryPolicyInputSchema`（整数 0–5，
  strict）、`ai:getRetryPolicy` / `ai:setRetryPolicy` 通道（IPC 86 → 88）；`schemas.test.ts`、
  `ipc.test.ts` 更新。
- `feat(server): add transient AI retry wrapper and retry policy persistence`：新增
  `packages/server/src/ai/retry.ts`（`isRetryableAiError`、`retryAiProvider`、可中止退避等待、
  指数退避 500ms 起、夹取 0–5、逐次读取策略）；`AiSettingsService.getRetryPolicy` /
  `setRetryPolicy` / `getMaxRetries`；新增 `retry.test.ts`（11 个）与 `settings.test.ts` +3。
- `feat(server): expose retry policy IPC and retry transient AI failures at runtime`：
  `handlers.ts` `AiSettingsLike` 扩展、`ai:getRetryPolicy`/`ai:setRetryPolicy` 处理器、runtime
  `resolveAi` 在预算守卫外包一层重试；`handlers.test.ts` 100→101（含 88 通道计数）与
  `integration/m19Flow.test.ts`（默认不重试、策略 2 时超时 + HTTP 503 重试后成功且用量只记一次、
  策略持久化、策略 5 时 401 不重试）；修正 `settings.test.ts` 一处 `prepare` 泛型元组。
- `feat(ui): configure the AI retry policy from settings`：`api.ts` 新增 `ai.getRetryPolicy` /
  `setRetryPolicy`；`mockApi.ts` 默认与覆盖；`SettingsPage.tsx` 并行载入策略并新增“AI 调用重试”
  卡片（`失败重试次数`、`保存重试策略`/`保存中…`、本地校验 `请输入 0 到 5 之间的整数`、成功
  `重试策略已保存`、共享 `保存失败` 告警）；`api.test.ts` +2、`SettingsPage.test.tsx` +2。
- `test: align M19 AI retry docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤
  45–46 与退出步骤顺延为 47、新增“M19 范围与限制”、M18 推迟列表标注、设计与技术栈 M1–M19）、
  `docs/02-data-model.md`（新增 §4.26 并标注 §4.25 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先加 core 契约测试（RED：通道数 86、schema 未导出），实现后 core 192 项 GREEN。
- Task 2：先写 `retry.test.ts` 与 `settings.test.ts` 新增用例（RED：模块不存在、方法缺失且测试
  辅助函数名笔误），实现 `retry.ts` 与 `AiSettingsService` 方法后 53 项 GREEN。
- Task 3：先加 `handlers.test.ts` 重试策略用例与 Stub 方法（RED：处理器不存在、通道数不匹配），
  实现处理器与 runtime 重试包装后 101 项 GREEN；新增 `m19Flow.test.ts`，首次失败为测试少算了
  前一任务的调用次数（累计 4 而非 3），修正期望后通过；server typecheck 发现测试 `prepare`
  参数元组误写为 2 个，修正为 1 个后 typecheck 0 错误。
- Task 4：先加 `SettingsPage.test.tsx` 2 个用例与 `api.test.ts` 2 个调用断言（RED 4 项），实现
  `api`/`mockApi`/`SettingsPage` 后 122 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 103 files / 1905 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M19 行为由 `retry.test.ts`（分类与退避/取消/夹取，注入 sleep）、`settings.test.ts`（持久化与损坏
回退）、`handlers.test.ts`（IPC 门禁与 schema）、`m19Flow.test.ts`（真实 runtime + FakeProvider
包装的瞬态失败重试、用量只记一次、401 不重试、跨实例持久化）、`SettingsPage.test.tsx` 与完整
套件、typecheck/lint/build 覆盖。手动冒烟见 `README.md` 步骤 45–46；本环境未执行 Electron 人工
冒烟（不启动 Electron、无真实 provider/key）。

## M19 范围与限制

- **已实现（M19）**：可配置的 AI 调用自动重试：`ai.retryPolicy` 存储（0–5，默认 0）、
  `retryAiProvider`（超时/HTTP 429/HTTP 5xx、指数退避 500ms 起、可中止等待、逐次读取并夹取次数、
  同服务商同模型重试）、每次尝试前重新经过预算守卫、IPC `ai:getRetryPolicy`/`ai:setRetryPolicy`
  （IPC 86 → 88）、设置页“AI 调用重试”卡片。
- **限制**：不解析 `Retry-After`、无抖动；不跨服务商切换/降级；无按功能/按任务策略；无重试指标/
  审计；测试连接与无效输出修复不经过该包装器；取消不中断进行中的 HTTP 请求；首请求已被服务端
  计费后超时重试可能重复计费。
- **M20+ 推迟**：跨服务商故障切换/降级、按功能重试策略、`Retry-After`/抖动、重试指标与告警；
  独立后台定时备份、自动备份开关与 K 天保留策略、恢复审计；故事医生批量动作、评测 harness、
  规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、
  分块重新生成、实体类型/别名编辑与合并；自动模型路由、按功能/按项目选择不同服务商、L1 上下文
  token 预算、调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；
  字体子集化与字体/版式设置、封面/插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI 抽取/Bible
  生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩算法；系列/
  多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/转候选与批量撤销、导出取消；自动 L2
  触发；新实体抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M19 范围与限制”与 `docs/02-data-model.md` §4.26。
