# Novel Studio M15 收尾记录（2026-12-18）

> 范围：M15 项目级按功能模型覆盖（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m15-project-model-overrides.md`）。
> 基线 `1f9e251`（master，M14 收尾，已推送至 origin）；分支 `feat/m15-project-model-overrides`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 100 个测试文件、1850 个测试全部通过（core 5 files / 188 tests；server 75 / 1199；ui 20 / 463；desktop 无测试）     |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M14 基线（99 files / 1828 tests：core 186 / server 1188 / ui 454）多 1 个测试文件、
22 个测试：core +2（`schemas.test.ts` 新增 `ProjectFeatureModelViewSchema` 接受/拒绝用例，
`ipc.test.ts` 通道数 83→85）；server +1 file / +11（新增 `integration/m15Flow.test.ts` 1；
`ai/settings.test.ts` 31→39（+8：项目覆盖存储/校验/损坏回退/三级优先级/缺失项目行/错误保持）；
`ipc/handlers.test.ts` 97→99（+2：项目覆盖 IPC 列表/设置/清除/严格校验/无活动项目门禁与运行时
优先级/预算阻断））；ui +9（`pages/BudgetPage.test.tsx` 14→21（+7）；`lib/api.test.ts` 86→88（+2））。

## 提交要点（基线 `1f9e251` → 本收尾记录提交前）

- `docs: add M15 project model overrides plan`：计划文档（5 个任务、Global Constraints、Review
  Focus、Self-Review）。
- `feat(core): add M15 project feature model routing contracts and channels`：
  `ProjectFeatureModelView` 类型、严格 `ProjectFeatureModelViewSchema`（feature 枚举、
  `globalModel`/`projectModel` trim 1–100 或 null）、IPC 通道 `ai:getProjectFeatureModels`、
  `ai:setProjectFeatureModel`（复用 `SetAiFeatureModelInput`，83 → 85）。
- `feat(server): store and resolve project-level model overrides`：`AiSettingsService` 新增
  `getProjectFeatureModels(projectDb)`（全局+项目覆盖 8 行）、`setProjectFeatureModel(projectDb,
  input)`（校验/合并 `project.ai_settings_json.modelOverrides`/保留 `budget` 等键/清除空
  `modelOverrides`/更新 `updated_at`）；`resolveForFeature(feature, projectDb?)` 实现项目覆盖 →
  全局覆盖 → provider `defaultModel` 优先级；抽取共享校验 `normalizeFeatureModelInput`；8 个测试。
- `feat: expose project feature model overrides through IPC, API, and mocks`：`handlers.ts`
  `AiSettingsLike` 新增项目感知方法，runtime `resolveAi(feature)` 调用
  `resolveForFeature(feature, activeDb)` 后继续经 `guardAiProvider`；注册 2 个通道（`requireActiveProject`
  门禁）；`handlers.test.ts` 通道数 85 + 2 个 M15 用例（真实 `providerFactory` 下项目/全局/默认
  模型往返与预算阻断）；UI `api.ts` 新增 `ai.getProjectFeatureModels`/`setProjectFeatureModel`、
  `api.test.ts` +2、`mockApi.ts` 新增 `makeProjectFeatureModelView`/`makeProjectFeatureModelList`
  工厂与默认/覆盖实现；修正 `schemas.test.ts` 类型导入。
- `feat(ui): edit project-level model overrides on the budget page`：`BudgetPage` 并行加载
  `ai.getProjectFeatureModels`/`ai.getSettings`/`cost.getPricing`，新增“项目模型覆盖”卡片（8 行：
  全局模型、项目输入、生效模型、价格档位提示、保存/清除、本地校验、成功/失败/进行中状态），
  保存项目预算时保留新增的 ready 状态字段；`BudgetPage.test.tsx` 14→21。
- `test: add M15 project model overrides flow and align M15 docs`（本批提交）：新增
  `packages/server/src/integration/m15Flow.test.ts`；更新 `README.md`（阶段说明、手动冒烟步骤
  37–38 与退出步骤顺延为 39、新增“M15 范围与限制”、M14 推迟说明标注、设计与技术栈 M1–M15）、
  `docs/02-data-model.md`（§4.19 推迟标注、新增 §4.22）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 M15 契约测试并确认 3 项失败（通道数 83 仍为 83、schema 未定义），实现类型/schema/
  通道至 GREEN（core 188）。
- Task 2：先在 `settings.test.ts` 追加 8 个项目覆盖用例并确认 8 项失败（方法缺失），实现
  `getProjectFeatureModels`/`setProjectFeatureModel`/`resolveForFeature(projectDb)` 至 GREEN
  （39 项）。
- Task 3：先扩展 `api.test.ts`（2 项失败）与 `handlers.test.ts`（通道数 83 + 2 个新用例失败），
  再实现 handler/runtime/API/mock 至 GREEN；期间发现 `schemas.test.ts` 新增类型导入缺失并修正。
- Task 4：先追加 7 个 `BudgetPage.test.tsx` 项目模型用例并确认全部失败（找不到“项目模型覆盖”），
  再实现卡片与状态管理至 GREEN（21 项）；从 `packages/ui` 运行 App/Studio/Budget 相关页面测试
  全部通过（根目录下直接指定单文件 UI 测试因缺少 jsdom 环境会失败，需按 workspace 运行）。
- Task 5：新增 `m15Flow.test.ts` 首次运行暴露两处测试问题（`toMatchObject` 数组长度断言不匹配、
  阻断断言前项目预算覆盖 100 仍生效导致未阻断），修正测试断言并清除项目预算覆盖后 GREEN（1 项）；
  根级门禁全部通过。

## 集成测试

新增 `packages/server/src/integration/m15Flow.test.ts`，单场景：临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 真实 `ProjectRegistry`/`ManuscriptImportService`/
`AiSettingsService`（`MemorySecretStore` + `providerFactory` 注入 `FakeAiProvider`）/
`UsageRepository`/`PricingService`/`BudgetService`/`ExportRecordRepository` + 固定时钟与
`createIpcHandlers`。保存服务商 `p1`（默认模型 `default-model`）与三个价格档位（`default-model`
1/2/0.5、`global-model` 2/4/1、`project-model` 3/6）；导入并打开 2 章手稿项目；`budget:saveProject`
设置项目预算 100；设置全局 `blueprint → global-model`，`ai:getProjectFeatureModels` 返回 8 行且
仅 `blueprint` 有 `globalModel`；`ai:setProjectFeatureModel` 设置 `blueprint → '  project-model  '`
（trim），返回 `{ globalModel:'global-model', projectModel:'project-model' }`，项目库
`ai_settings_json` 同时包含 `budget:{monthlyLimit:100}` 与 `modelOverrides:{blueprint:'project-model'}`。
运行蓝图 intake（1,000,000 输入 / 0 输出）→ provider 调用模型 `project-model`，账本行
`feature:'blueprint'`、`model:'project-model'`、`costEstimate:3`。关闭项目后两个项目模型接口均返回
`NO_ACTIVE_PROJECT`；重新打开项目后项目覆盖仍在（runtime 重建持久化）。清除项目覆盖
（`model: null`）→ 行 `{globalModel:'global-model', projectModel:null}`，项目设置 JSON 仅余
`budget:{monthlyLimit:100}`；再次 intake 使用 `global-model`，账本 `costEstimate:2`。清除全局覆盖后
再次 intake 使用 `default-model`，账本 `costEstimate:1`；概览 `projectSpent=globalSpent=6`、
`projectLimitOverride=100`、`unpricedCalls=0`、`blueprint` 行 3,000,000 输入 / `costEstimate=6`；
全局 `ai:getFeatureModels` 第一行 `{feature:'blueprint', model:null}`。非法项目覆盖载荷（未知功能、
空白模型、101 字模型、缺字段、多余字段）与 `ai:getProjectFeatureModels({extra:true})` 均返回
`INVALID_INPUT('输入参数无效')`。重新设置项目覆盖 `blueprint → project-model`、清除项目预算覆盖
并设置全局预算 `{monthlyLimit:0, enforcement:'block'}` 后启动 intake → 任务 `error` 文案
`本月 AI 预算已用尽（已用 ¥6.00 / 预算 ¥0.00），本次调用已阻止`，provider 调用次数保持 3。
全程无网络、无真实 provider。

## M15 范围与限制

- **已实现（M15）**：项目级按功能模型覆盖——`project.ai_settings_json.modelOverrides` 稀疏存储
  与预算共存、`getProjectFeatureModels`/`setProjectFeatureModel`/`resolveForFeature(feature,
  projectDb?)`、解析优先级“项目覆盖 → 全局覆盖 → 服务商默认模型”、项目 runtime 按活动项目解析
  并继续经预算守卫、2 个新 IPC 通道（83→85，需要活动项目）、`BudgetPage`“项目模型覆盖”卡片
  （全局模型/生效模型/价格档位提示/保存/清除/本地校验/错误与进行中状态）。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  核心新增类型/schema/通道契约（错误码/枚举不变）。
- **限制**：项目覆盖只替换模型名，服务商/Base URL/Key 仍使用默认服务商（无按项目/按功能选择
  不同服务商）；模型名为不透明字符串，不校验服务商模型列表；无自动模型路由或故障切换；覆盖只
  影响之后的调用，不追溯修改历史运行/用量/草稿元数据；`plan`/`summary`/`import`/`other` 不在可
  路由列表；`testConnection` 不受路由/预算影响；项目预算与项目模型共享 `ai_settings_json`，
  所有写入均按当前 JSON 合并并更新 `updated_at`（单进程约束下后写覆盖）；关闭项目后项目模型
  接口返回 `NO_ACTIVE_PROJECT`；全局设置页仅管理全局层，项目覆盖仅在已打开项目的“成本与预算”页
  编辑。
- **M16+ 推迟**：自动模型路由（启发式/按复杂度）、服务商级故障切换/重试/降级、按功能/按项目选择
  不同服务商、L1 审阅上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/
  自动拉取、服务商级独立预算/多级预算与告警、成本报表/图表导出；字体子集化与字体/版式设置
  （UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/页眉页脚、PDF 加密；
  导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；备份锁定/置顶、
  独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/
  其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱例外/
  修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；
  规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟**：见 `README.md` 步骤 37–38；本环境未执行 Electron 手动冒烟（不启动 Electron
  且无真实 provider/key），M15 项目模型覆盖不依赖真实网络，行为由 `m15Flow.test.ts`、服务/IPC/
  UI 自动化测试与构建覆盖。
- 详见 `README.md` 的“M15 范围与限制”与 `docs/02-data-model.md` §4.22。
