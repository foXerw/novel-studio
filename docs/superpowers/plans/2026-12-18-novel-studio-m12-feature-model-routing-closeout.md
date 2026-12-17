# Novel Studio M12 收尾记录（2026-12-18）

> 范围：M12 按功能模型路由（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m12-feature-model-routing.md`）。
> 基线 `675166e`（master，M11 收尾）；分支 `feat/m12-feature-model-routing`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 96 个测试文件、1788 个测试全部通过（core 5 files / 184 tests；server 71 / 1159；ui 20 / 445；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M11 基线（95 files / 1758 tests：core 179 / server 1141 / ui 438）多 1 个测试文件、
30 个测试：core +5（`schemas.test.ts` 新增路由枚举顺序、`AiFeatureModelViewSchema` 与
`SetAiFeatureModelInputSchema` 接受/拒绝用例；`ipc.test.ts` 通道数 80→82）；server +18（新增
`integration/m12Flow.test.ts` 2；`ai/settings.test.ts` 24→31（+7）；7 个任务服务测试各 +1
（共 +7：蓝图 intake/generate、章节独立分析、章级 L1 审阅、L2/L3 长卷审阅、故事医生、章节生成
双调用、影响修复双调用）；`ipc/handlers.test.ts` 94→96（+2））；ui +7（`lib/api.test.ts`
83→85；`pages/SettingsPage.test.tsx` 24→29）。

## 提交要点（基线 `675166e` → 本收尾记录提交前）

- `docs: add M12 feature model routing plan`：计划文档（6 个任务、Global Constraints、Review
  Focus、Self-Review）。
- `feat(core): add M12 feature model routing contracts and channels`：`AI_ROUTING_FEATURES`
  （`blueprint`/`generation`/`extraction`/`review_l1`/`review_l2`/`review_l3`/`impact`/
  `story_doctor`）与 `AiRoutingFeature` 类型；`AiFeatureModelView`/`SetAiFeatureModelInput`；
  `AiRoutingFeatureSchema`/`AiFeatureModelViewSchema`/`SetAiFeatureModelInputSchema`；IPC
  80→82（`ai:getFeatureModels`、`ai:setFeatureModel`）。
- `feat(server): store per-feature model overrides in AiSettingsService`：`app_settings` 键
  `ai.featureModels` 稀疏 JSON 对象；`FEATURE_MODELS_SETTING_KEY`/
  `FEATURE_MODEL_INVALID_MESSAGE`/`FEATURE_INVALID_MESSAGE` 常量；`getFeatureModels`（8 行
  枚举顺序、损坏与非法条目忽略）、`setFeatureModel`（trim/校验/幂等清除/`updated_at`）、
  `resolveForFeature`（覆盖模型优先，否则服务商默认模型，复用既有 provider 错误路径）。
- `feat(server): route each AI job call to its feature-specific model`：7 个任务服务的
  `resolveAi` 依赖签名改为 `(feature: AiRoutingFeature) => Promise<Resolved>`；各调用按功能
  映射；`ChapterJobService` 与 `ImpactRepairJobService` 对生成/影响修复与抽取分析分别解析并
  分别记录用量/模型（草稿 revision `model` 为生成/修复模型）；对应 7 个测试文件补充功能参数与
  模型/用量断言。
- `feat: wire per-feature model routing through IPC, API client, and mocks`：`handlers.ts`
  的 `AiSettingsLike` 新增 3 个方法，runtime `resolveAi(feature)` 改为
  `resolveForFeature(feature)` 后继续经 `guardAiProvider` 包装；注册 2 个新通道与严格 schema；
  `handlers.test.ts` 新增 2 个用例（IPC 列表/设置/清除/非法输入；覆盖模型实际路由到 provider
  与账本、清除回退默认模型、与预算阻断组合）并新增 `providerFactory` 夹具选项；UI `api.ts`
  新增 `ai.getFeatureModels`/`ai.setFeatureModel` 与 2 个 `api.test.ts` 用例；`mockApi.ts` 新增
  `makeFeatureModelView`/`makeFeatureModelList` 工厂与默认/覆盖实现。
- `feat(ui): add per-feature model override section to SettingsPage`：`SettingsPage` 并行加载
  功能模型；新增“按功能模型覆盖”卡片（8 行、输入框 `<功能>模型`、`生效模型：…`、价格档位提示/
  `未配置价格档位`、保存/清除、本地校验、成功/错误/进行中状态与样式）；`SettingsPage.test.tsx`
  24→29。
- `test: add M12 feature model routing flow and align M12 docs`（本批提交）：新增
  `packages/server/src/integration/m12Flow.test.ts`（2 个端到端场景）；更新 `README.md`
  （阶段说明、AI 配置路由说明、手动冒烟步骤 31–32 与退出步骤顺延为 33、新增“M12 范围与限制”、
  M11 推迟列表标注路由已落地、设计与技术栈 M1–M12）、`docs/02-data-model.md`（§2.5
  `ai.featureModels`、§4.18 推迟说明更新、新增 §4.19）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 `schemas.test.ts`/`ipc.test.ts` M12 契约测试并确认 6 个失败（schema 未定义、80→82
  通道数），实现后修正重复的 `SetAiFeatureModelInputSchema` 定义与测试导入笔误（已 amend 进同一
  提交），core 184 项 GREEN。
- Task 2：先追加 7 个 `settings.test.ts` 用例并确认全部失败（方法缺失），实现 `readFeatureModels`/
  `getFeatureModels`/`setFeatureModel`/`resolveForFeature` 至 GREEN（31 项）。
- Task 3：先在 7 个任务服务测试文件中加入功能参数捕获/双模型断言，确认 7 个新用例失败
  （`resolveAi` 收到 `undefined`），再修改全部 7 个服务的依赖签名与调用点至 GREEN（55 项）；期间
  一次长审阅夹具返回对象补丁因精确匹配失败中断，读取夹具后补齐其余文件。
- Task 4：先扩展 `api.test.ts`（2 个新调用失败）与 `handlers.test.ts`（通道数 + 2 个 M12 用例
  失败：`SetAiFeatureModelInputSchema` 未定义/处理器缺失），实现 handlers 通道、runtime 解析、
  UI API 与 mock 至 GREEN；期间修正 schema 名称导入与测试内 `toMatchObject` 数组长度断言。
- Task 5：先追加 5 个 `SettingsPage.test.tsx` 用例并确认全部失败（找不到“按功能模型覆盖”），
  再实现区块与样式至 GREEN（29 项）。
- Task 6：新增 `m12Flow.test.ts` 首次运行即 GREEN（2 项，功能已由前序任务实现，属端到端验证）；
  文档收尾后重跑全部门禁通过。首次运行根级门禁无偶发失败。

## 集成测试

新增 `packages/server/src/integration/m12Flow.test.ts`，两个场景，均为临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 真实 `ProjectRegistry`/`AiSettingsService`/
`UsageRepository`/`PricingService`/`BudgetService` + `MemorySecretStore` + 固定注入时钟 +
`FakeAiProvider`（通过 `providerFactory` 注入），在 `finally` 关闭 registry/数据库并带重试删除
临时根目录；无网络、无真实 provider。

1. **IPC 路由、定价与清除回退**：保存服务商 `p1`（默认模型 `default-model`）与 `default-model`
   （1/2/0.5）、`blueprint-model`（2/4/1）、`review-model`（3/6）价格档位 → `ai:getFeatureModels`
   返回 8 行全 `null` → `ai:setFeatureModel` 设置 `blueprint`（带空格 `'  blueprint-model  '`）
   与 `review_l1` 覆盖，列表只返回这两项非空且按枚举顺序 → 导入手稿项目并打开 → 运行蓝图
   intake（用量 1,000,000 输入 / 500,000 输出 / 200,000 缓存）：provider 调用模型
   `blueprint-model`，账本 `feature='blueprint'`、`model='blueprint-model'`、`providerId='p1'`、
   `costEstimate=3.8`（0.8M×2 + 0.2M×1 + 0.5M×4）→ 运行 `chapters:runReview`（用量 1000/500）：
   provider 调用模型 `review-model`，账本 `feature='review_l1'`、`model='review-model'`、
   `costEstimate=0.006` → `budget:getOverview` 显示 `projectSpent=globalSpent=3.806`、`unpricedCalls=0`、
   按功能行 `blueprint`（3.8）与 `review_l1`（0.006）→ 清除 `blueprint` 覆盖后再次 intake
   （1,000,000 输入 / 0 输出）使用 `default-model`，新账本行 `model='default-model'`、
   `costEstimate=1`，概览累计 `4.806` → 非法 `ai:setFeatureModel` 载荷（未知功能 `plan`、空白模型、
   101 字模型、缺 `model`、多余字段）与 `ai:getFeatureModels` 多余字段均返回
   `INVALID_INPUT('输入参数无效')` → 新建 `AiSettingsService` 实例读取仍保留 `review_l1 →
   review-model` 覆盖（持久化）。
2. **同一任务内双模型**：保存服务商与 `generation-model`（4/8/1）、`extraction-model`（0.5/1）
   价格档位，设置 `generation`/`extraction` 覆盖 → 导入手稿项目，对第 1 章执行
   `chapters:startRevision` 后 `chapters:generate`（Fake 依次返回 80 次重复的合法草稿与空抽取
   结果）：provider 两次调用模型依次为 `generation-model`、`extraction-model`；`chapters:get`
   返回的新草稿 revision `model='generation-model'`；账本 `generation` 行
   `inputTokens=1000/outputTokens=2000/cachedTokens=100/model='generation-model'`、
   `costEstimate=0.0197`（900×4 + 100×1 + 2000×8），`extraction` 行 `inputTokens=500/outputTokens=1000/
   model='extraction-model'`、`costEstimate=0.00125`（500×0.5 + 1000×1）；`budget:getOverview`
   `projectSpent=0.02095`、`unpricedCalls=0`，按功能行含 `generation`（0.0197）与 `extraction`
   （0.00125）。

## M12 范围与限制

- **已实现（M12）**：8 个可路由 AI 功能的全局模型覆盖（`app_settings.ai.featureModels`）、
  `resolveForFeature` 覆盖/回退解析、7 个 AI 任务服务按每次调用功能解析模型（双用途任务分别
  解析生成/影响修复与抽取分析）、M11 预算守卫对每个功能调用继续生效、成本按实际模型价格档位
  自动估算、IPC 80→82（`ai:getFeatureModels`/`ai:setFeatureModel`）、设置页“按功能模型覆盖”
  区块（生效模型与价格档位提示、保存/清除、本地校验、错误/进行中状态）。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  Electron 主进程无需构造改动（同一 `AiSettingsService` 实例）；新依赖 `AI_ROUTING_FEATURES`、
  `AiFeatureModelView`/`SetAiFeatureModelInput` 契约。
- **限制**：覆盖为全局设置（无按项目覆盖）；只替换模型名称，服务商/Base URL/Key 仍用默认服务商
  （无按功能选择不同服务商）；模型名为不透明字符串，不校验服务商模型列表，无效模型在调用时由
  provider 报错；无自动模型路由（按复杂度/成本启发式）与服务商故障切换/重试/降级；覆盖只影响
  之后的调用，不追溯修改已产生的运行/用量/草稿元数据；`plan`/`summary`/`import`/`other` 不在
  可路由列表；预算守卫按活动项目逐次检查，`testConnection` 不受预算/路由影响。
- **M13+ 推迟**：自动模型路由（启发式/按复杂度）、服务商故障切换/重试/降级、按功能选择不同
  服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、
  价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、成本报表/图表导出；字体子集化与
  字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/
  页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/置顶、独立后台定时
  备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；
  系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱动作与导出取消；
  自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/
  取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟**：见 `README.md` 步骤 31–32；本环境未执行 Electron 手动冒烟（不启动 Electron
  且无真实 provider/key），M12 行为由 `m12Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。
- 详见 `README.md` 的“M12 范围与限制”与 `docs/02-data-model.md` §4.19。
