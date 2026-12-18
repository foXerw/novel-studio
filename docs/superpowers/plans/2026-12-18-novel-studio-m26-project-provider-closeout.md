# Novel Studio M26 收尾记录（2026-12-18）

> 范围：M26 项目级 AI 服务商选择（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m26-project-provider.md`）。
> 基线 `d6595ba`（master，M25 收尾，与 origin 同步）；分支 `feat/m26-project-provider`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 104 个测试文件、1955 个测试全部通过（core 5 files / 201 tests；server 78 / 1247；ui 21 / 507；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M25 基线（104 files / 1944 tests：core 199 / server 1242 / ui 503）增加 11 个测试：
core +2；server +5（`settings.test.ts` 42→46、`handlers.test.ts` 104→105）；ui +4
（`BudgetPage.test.tsx` 21→23、`api.test.ts` +2）。无新增测试文件；`project.db` 保持 v8、
`library.db` 保持 v5；IPC 91 → 93；无新依赖。

## 提交要点（基线 `d6595ba` → 本收尾记录提交前）

- `docs: add M26 project provider plan`：计划文档（5 个任务、Global Constraints）。
- `feat(core): add project provider selection contracts and channels`：`ProjectProviderView`、
  `SetProjectProviderInput`、严格 schema、`ai:getProjectProvider`/`ai:setProjectProvider` 通道
  （IPC 91 → 93）；`schemas.test.ts` +2、`ipc.test.ts` 计数更新。
- `feat(server): select and resolve a per-project AI provider`：`settings.ts`
  `PROJECT_PROVIDER_INVALID_MESSAGE`、`getProjectProvider`、`setProjectProvider`（校验/合并写/清除）、
  `readProjectProviderId`、`resolveForFeature` 使用项目服务商；`settings.test.ts` +4。
- `feat(server): expose project provider selection through IPC`：`AiSettingsLike` 扩展、
  `handlers.ts` 两处理器（活动项目门禁）；`handlers.test.ts` 104→105（含 93 通道计数与
  StubAiSettings 方法）。
- `feat(ui): choose the project AI provider on the budget page`：`api.ts` 两方法；`mockApi.ts` 默认
  与覆盖；`BudgetPage.tsx` 并行载入并按需新增“项目服务商”卡片（下拉、生效提示、保存/忙碌/成功/
  失败状态）；`api.test.ts` +2、`BudgetPage.test.tsx` 21→23。
- `test: align M26 project provider docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟
  步骤 52 与退出步骤顺延为 53、新增“M26 范围与限制”、M25 推迟列表标注、设计与技术栈 M1–M26）、
  `docs/02-data-model.md`（新增 §4.33 并标注 §4.32 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：core 契约与测试同步补齐（新增 schema 测试与通道计数），core 201 项 GREEN。
- Task 2：先追加 `settings.test.ts` 4 个用例（RED：`getProjectProvider`/`setProjectProvider` 不存在），
  实现后 46 项 GREEN。
- Task 3：先加 `handlers.test.ts` 用例与 Stub 方法（RED：处理器不存在、通道数 91），实现后 105 项
  GREEN。
- Task 4：先加 `BudgetPage.test.tsx` 2 个用例与选项透传（RED 2 项：找不到“项目服务商”标题），实现
  `api`/`mockApi`/`BudgetPage` 后 119 项 GREEN（新增 api 调用断言）。
- 运行根级全部门禁：typecheck 0 错误、测试 104 files / 1955 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M26 行为由 `settings.test.ts`（项目服务商持久化/清除/保留其它键/校验/解析优先级与停用/删除错误）、
`handlers.test.ts`（IPC 读写、非法载荷、未知服务商、无活动项目）、`BudgetPage.test.tsx`（载入、
切换保存、清除回填、忙碌与错误状态）、`api.test.ts` 与完整套件、typecheck/lint/build 覆盖。手动
冒烟见 `README.md` 步骤 52；本环境未执行 Electron 人工冒烟（不启动 Electron、无真实 provider/key）。

## M26 范围与限制

- **已实现（M26）**：项目级 AI 服务商选择：`project.ai_settings_json.providerId` 存储/清除（保留
  其它键）、`ai:getProjectProvider`/`ai:setProjectProvider`（IPC 93）、`resolveForFeature` 优先
  项目服务商（模型覆盖优先级不变）、成本与预算页“项目服务商”卡片。
- **限制**：仅项目级，无按功能选择/自动路由/故障切换；不校验模型在所选服务商存在；服务商删除后
  残留 id 在解析时报错；不校验所选服务商可用性/连通性。
- **M27+ 推迟**：按功能选择不同服务商、自动模型路由、跨服务商故障切换/降级、按功能重试策略、
  `Retry-After`/抖动、重试指标与告警；L1/LLM 评测与评测报告持久化/导出/历史对比；独立后台定时
  备份、按项目覆盖自动备份设置、按 K 天保留旧备份、恢复失败尝试审计、恢复后撤销；PDF 字体选择/
  子集化、纸张尺寸/竖排/PDF-A、独立行距、封面/插图/目录页/书签/页眉页脚/PDF 加密、版式偏好持久化；
  L1 裁剪明细持久化与展示（`droppedFor`）、预算配置项、精确 tokenizer；故事医生批量动作、规划
  结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、分块重新
  生成、实体类型/别名编辑与合并；调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动
  拉取、成本告警/报表；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf`
  转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/
  修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData 路径
  迁移/清理。
- 详见 `README.md` 的“M26 范围与限制”与 `docs/02-data-model.md` §4.33。
