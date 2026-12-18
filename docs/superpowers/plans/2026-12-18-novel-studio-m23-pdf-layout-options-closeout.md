# Novel Studio M23 收尾记录（2026-12-18）

> 范围：M23 PDF 导出版式选项（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m23-pdf-layout-options.md`）。
> 基线 `3b13349`（master，M22 收尾，本地领先 origin 7 个提交）；分支 `feat/m23-pdf-layout-options`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1938 个测试全部通过（core 5 files / 199 tests；server 77 / 1237；ui 21 / 502；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M22 基线（103 files / 1929 tests：core 196 / server 1232 / ui 501）增加 9 个测试：
core +3；server +5（`pdfExport.test.ts` 8→9、`exportService.test.ts` +2、`handlers.test.ts`
103→104）；ui +1（`ConsistencyPage.test.tsx` 31→32）。无新增测试文件；`project.db` 保持 v8、
`library.db` 保持 v5；IPC 保持 91；无新依赖。

## 提交要点（基线 `3b13349` → 本收尾记录提交前）

- `docs: add M23 PDF layout options plan`：计划文档（6 个任务、Global Constraints）。
- `feat(core): add PDF layout options to export snapshot contract`：`PdfLayoutOptions`、
  `ExportSnapshotInput`、`PdfLayoutOptionsSchema`、`ExportSnapshotInputSchema`（`pdfLayout` 仅限
  PDF）、`exports:snapshot` 输入类型更新；`schemas.test.ts` +3。
- `feat(server): apply PDF body font size and margin layout options`：`pdfExport.ts` 引入
  `DEFAULT_PDF_LAYOUT`、`resolveLayout`（按正文字号等比缩放标题/章标题/行距/间距，按页边距换行
  与分页），`buildLogicalLines`/`paginate` 改为接收布局；默认输出逐字节不变；`pdfExport.test.ts`
  8→9。
- `feat(server): validate PDF layout in export snapshots and record it in manifests`：
  `exportService.ts` 新增 `validatePdfLayout`（账本/目录创建前拒绝非 PDF 携带版式与越界字段）、
  `buildPdfFiles` 透传版式并在 manifest 写入 `pdfLayout`；`exportService.test.ts` +2；
  `m10Flow.test.ts` manifest 断言更新。
- `feat(server): accept PDF layout options through the export IPC schema`：`handlers.ts` 改用
  core `ExportSnapshotInputSchema` 并移除本地输入 schema；`handlers.test.ts` 103→104（自定义版式
  导出与畸形载荷拒绝）。
- `feat(ui): configure PDF layout options on the consistency page`：`ConsistencyPage.tsx` 新增三个
  版式输入与本地校验、PDF 导出发送 `pdfLayout`、其它格式不变；`app.css` 新增
  `.consistency-pdf-layout*` 样式；`ConsistencyPage.test.tsx` +1 并更新既有 PDF 载荷断言。
- `chore(core): drop unused export type imports`：移除 `ipc.ts` 中不再使用的 `ExportFormat` 与
  `PdfLayoutOptions` 导入（lint 发现）。
- `test: include pdfLayout in PDF manifest expectations`：更新 `m6Flow`/`m8Flow` 的 PDF manifest
  断言（全量测试发现）。
- `test: align M23 PDF layout docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤
  50 与退出步骤顺延为 51、新增“M23 范围与限制”、M22 推迟列表标注、设计与技术栈 M1–M23）、
  `docs/02-data-model.md`（新增 §4.30 并标注 §4.29 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：core 契约与测试同步补齐（未单独记录 RED 步骤），core 199 项 GREEN，typecheck 通过。
- Task 2：先加 `pdfExport.test.ts` 2 个用例（RED：自定义版式输出与默认相同），实现布局解析后
  9 项 GREEN，既有 PDF 测试证明默认输出逐字节未变。
- Task 3：先加 `exportService.test.ts` 2 个用例并更新默认 manifest 断言（RED：manifest 无
  `pdfLayout`、非法版式未抛错；期间修正新测试误用不存在的 `dispose`/`normalize` 辅助函数），
  实现校验与 manifest 后 23 项 GREEN；同步更新 `m10Flow` manifest 断言。
- Task 4：先加 `handlers.test.ts` 自定义版式与畸形载荷用例（RED：schema 拒绝 `pdfLayout`），
  改用 core schema 后 104 项 GREEN。
- Task 5：先加 `ConsistencyPage.test.tsx` 自定义/非法版式用例并更新默认 PDF 载荷断言（RED 2 项），
  实现输入、校验与请求后 32 项 GREEN；参数化导出用例的 PDF 期望同步更新。
- 门禁阶段发现并修复：`ipc.ts` 两个未使用类型导入（lint）、`m6Flow`/`m8Flow` PDF manifest
  期望缺少 `pdfLayout`（测试）。最终 typecheck 0 错误、测试 103 files / 1938 tests 全通过、
  lint 0 错误、build 成功。

## 验证范围

M23 行为由 `pdfExport.test.ts`（字号缩放 16/21/27、自定义页边距坐标约束、文本不变、确定性与
默认字节一致）、`exportService.test.ts`（版式写入 manifest、自定义 PDF 与默认不同、非法/错配
版式在账本前拒绝）、`handlers.test.ts`（IPC schema 与透传）、`ConsistencyPage.test.tsx`（本地
校验与请求载荷）、`m6Flow`/`m8Flow`/`m10Flow`（真实流程 manifest 断言）与完整套件、typecheck/
lint/build 覆盖。手动冒烟见 `README.md` 步骤 50；本环境未执行 Electron 人工冒烟（不启动
Electron、无真实 provider/key）。

## M23 范围与限制

- **已实现（M23）**：PDF 版式选项（正文字号 10–18 默认 12、左右页边距 40–100 默认 64、上下
  页边距 40–120 默认 72）；PDF 生成按比例缩放并按页边距布局；服务端与 IPC 校验、manifest 记录
  生效 `pdfLayout`；一致性页三个输入与本地校验；默认输出与旧版本逐字节一致。
- **限制**：无字体选择/子集化、纸张尺寸、竖排、PDF/A、独立行距、封面/目录/页码；版式不持久化；
  标题/章标题字号仅按正文字号推导；非法版式经 IPC 返回通用 `输入参数无效`。
- **M24+ 推迟**：PDF 字体选择/子集化、纸张/竖排/PDF-A、行距、封面/插图/目录页/书签/页眉页脚/
  加密、版式偏好持久化；恢复失败尝试/操作者/迁移版本审计、分页/清理/导出、恢复后撤销；独立
  后台定时备份、按项目覆盖自动备份开关、每 K 天保留策略；L1 裁剪明细持久化与展示（`droppedFor`）、
  预算配置项、精确 tokenizer；跨服务商故障切换/降级、按功能重试策略、`Retry-After`/抖动、重试
  指标与告警；故事医生批量动作、评测 harness、规划结构编辑（新增/删除节点、排序/重排、beats 与
  状态）、规划/锚点/Bible 变更影响与提案、分块重新生成、实体类型/别名编辑与合并；自动模型路由、
  按功能/按项目选择不同服务商、调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、
  成本告警/报表；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；
  ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/
  转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData 路径
  迁移/清理。
- 详见 `README.md` 的“M23 范围与限制”与 `docs/02-data-model.md` §4.30。
