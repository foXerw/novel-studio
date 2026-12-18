# Novel Studio M27 收尾记录（2026-12-18）

> 范围：M27 PDF 默认版式偏好持久化（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m27-pdf-layout-preferences.md`）。
> 基线 `a4451a7`（master，M26 收尾，与 origin 同步）；分支 `feat/m27-pdf-layout-preferences`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 104 个测试文件、1963 个测试全部通过（core 5 files / 201 tests；server 78 / 1251；ui 21 / 511；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M26 基线（104 files / 1955 tests：core 201 / server 1247 / ui 507）增加 8 个测试：
server +4（`exportRecordRepository.test.ts` 3→6、`handlers.test.ts` 105→106）；ui +4
（`ConsistencyPage.test.tsx` 32→34、`api.test.ts` +2）。无新增测试文件；`project.db` 保持 v8、
`library.db` 保持 v5；IPC 93 → 95；无新依赖。

## 提交要点（基线 `a4451a7` → 本收尾记录提交前）

- `docs: add M27 PDF layout preferences plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add persisted PDF layout preference channels`：`exports:getPdfLayout` /
  `exports:setPdfLayout` 通道与类型（复用 `PdfLayoutOptions`，IPC 93 → 95）；`ipc.test.ts` 计数更新。
- `feat(server): persist the PDF layout preference and expose it over IPC`：`ExportRecordRepository`
  新增 `export.pdfLayout` 常量、默认值、校验与 `getPdfLayout`/`savePdfLayout`；`handlers.ts` 两处理
  器（core schema 校验）；`handlers.test.ts` +1 与假注册表无关。
- `feat(ui): load and save default PDF layout preferences on the consistency page`：`api.ts` 两方法；
  `mockApi.ts` 默认/覆盖；`ConsistencyPage.tsx` 挂载回填 + `保存默认版式` 按钮与成功/失败/忙碌状态；
  `api.test.ts` +2、`ConsistencyPage.test.tsx` +2。
- `test: restore export record repository tests and add PDF layout coverage`：修正上一条提交中误覆盖
  既有 `exportRecordRepository.test.ts` 的问题——恢复原 3 个账本测试并追加 3 个版式偏好测试
  （默认/保存/跨实例读取、非法值不改写已存值、损坏值回退默认）。
- `test: align M27 PDF layout preferences docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动
  冒烟步骤 53 与退出步骤顺延为 54、新增“M27 范围与限制”、M26 推迟列表标注、设计与技术栈 M1–M27）、
  `docs/02-data-model.md`（新增 §4.34 并标注 §4.33 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：core 通道与测试同步补齐，core 201 项 GREEN。
- Task 2：先写版式偏好测试（RED：`getPdfLayout` 不存在），实现仓储方法后 3 项 GREEN；再写
  `handlers.test.ts` 用例（RED：处理器不存在、通道数 93），实现后 106 项 GREEN。期间发现此前
  `exportRecordRepository.test.ts` 已存在且被新建文件覆盖，随后从 master 恢复原测试并追加新用例
  （6 项 GREEN），全量 server 测试恢复为 78 files / 1251 tests。
- Task 3：先加 `ConsistencyPage.test.tsx` 2 个用例与 `api.test.ts` 2 项（RED 4 项：api 方法不存在、
  输入未回填、找不到 `保存默认版式`），实现后 132 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 104 files / 1963 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M27 行为由 `exportRecordRepository.test.ts`（默认值、保存/跨实例读取、非法值不改写、损坏值回退）、
`handlers.test.ts`（IPC 读写、畸形载荷、无活动项目可用）、`ConsistencyPage.test.tsx`（载入回填、
本地校验、保存忙碌/成功/错误）、`api.test.ts` 与完整套件、typecheck/lint/build 覆盖。手动冒烟见
`README.md` 步骤 53；本环境未执行 Electron 人工冒烟（不启动 Electron、无真实 provider/key）。

## M27 范围与限制

- **已实现（M27）**：`export.pdfLayout` 库级偏好（默认 12/64/72，损坏/越界回退）、
  `exports:getPdfLayout`/`exports:setPdfLayout`（IPC 95）、一致性页载入回填与 `保存默认版式`
  （本地校验/忙碌/成功/失败状态）。
- **限制**：库级全局不按项目；仅字号与页边距三项；保存偏好不自动重新导出；加载失败静默使用默认；
  无恢复默认按钮。
- **M28+ 推迟**：按项目版式偏好、恢复默认按钮、纸张尺寸/竖排/PDF-A、字体选择/子集化、独立行距、
  封面/插图/目录页/书签/页眉页脚/PDF 加密；按功能选择不同服务商、自动模型路由、跨服务商故障切换/
  降级、按功能重试策略、`Retry-After`/抖动、重试指标与告警；L1/LLM 评测与评测报告持久化/导出/
  历史对比；独立后台定时备份、按项目覆盖自动备份设置、按 K 天保留旧备份、恢复失败尝试审计、恢复后
  撤销；L1 裁剪明细持久化与展示（`droppedFor`）、预算配置项、精确 tokenizer；故事医生批量动作、
  规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、分块
  重新生成、实体类型/别名编辑与合并；调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动
  拉取、成本告警/报表；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf`
  转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/
  转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData 路径迁移/
  清理。
- 详见 `README.md` 的“M27 范围与限制”与 `docs/02-data-model.md` §4.34。
