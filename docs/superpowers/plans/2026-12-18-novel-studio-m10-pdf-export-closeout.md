# Novel Studio M10 收尾记录（2026-12-18）

> 范围：M10 PDF 导出与 TrueType 字体嵌入（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m10-pdf-export.md`）。
> 基线 `bd536cc`（master）；分支 `feat/m10-pdf-export`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 90 个测试文件、1643 个测试全部通过（core 5 files / 163 tests；server 66 / 1084；ui 19 / 396；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M9 基线（86 files / 1610 tests：core 163 / server 1054 / ui 393）多 4 个文件、
33 个测试：core 不变（`ExportFormat` 本已含 `pdf`，无新契约）；server +4 files / +30
（新增 `services/truetypeFont.test.ts` 10、`services/pdfFont.test.ts` 8、`services/pdfExport.test.ts`
7、`integration/m10Flow.test.ts` 2；`services/exportService.test.ts` 19→21（+2：PDF 成功、
字体失败，原格式校验测试改为未知格式前置拒绝）；`services/publishingExport.test.ts` 18→19
（+1 PDF 文件名规则）；`ipc/handlers.test.ts` 87 项数量不变（PDF 拒绝测试改为 PDF 成功与门禁
测试）；`integration/m6Flow.test.ts` 与 `integration/m8Flow.test.ts` 更新 PDF 相关断言），1084；
ui +0 files / +3（`pages/ConsistencyPage.test.tsx` 28→31：PDF 导出用例 + 阻止/进行中/失败表
各增加 PDF 情形，396）。

## 提交要点（基线 `bd536cc` → M10 文档提交前）

- `docs: add M10 PDF export plan`：计划文档（7 个任务、Global Constraints、Review Focus、
  Self-Review）。
- `feat: add TrueType font parser and TTC extraction for PDF embedding`：`truetypeFont.ts`
  （sfnt/TTC 解析、`cmap` format 4/12、度量/宽度/名称、CFF/OTTO 拒绝、TTC face 重打包与校验和
  重算）；测试辅助 `pdfTestUtils.ts`（合成 TrueType 字体/TTC 构造器、测试专用 PDF 对象/xref/
  文本提取器，不被生产入口导出或引用）；10 个解析器测试。
- `feat: add system CJK TrueType font discovery for PDF export`：`pdfFont.ts`
  （`NOVEL_STUDIO_PDF_FONT` + 平台候选列表去重保序、注入式读取、解析与 CJK 探针过滤、typed
  未找到文案），8 个测试。
- `feat: add pure PDF generator with embedded TrueType font and layout`：`pdfExport.ts`
  （A4 固定版式、CJK/ASCII 换行、分页、逐码点 CID、CIDToGIDMap、W、ToUnicode 分块/代理对、
  FontFile2 完整字体 Flate 嵌入、Info 日期/标题、xref/trailer/startxref、确定性），7 个测试。
- `feat: add PDF export format to ExportService`：`publishingExport.ts` 的 `safeBookFileName`
  支持 `'pdf'`；`exportService.ts` 增加可选 `loadPdfFont`、支持格式集合、未知格式账本启动前
  拒绝（新文案）、`buildPdfFiles` 与 manifest；测试夹具注入合成字体；2 个新导出测试与文件名
  测试。
- `feat: wire PDF export through IPC and add consistency page control`：`handlers.ts`
  `IpcHandlerDeps.loadPdfFont` 可选透传至 `ExportService`；`handlers.test.ts` 默认注入合成字体
  并更新 PDF 相关 IPC 测试（PDF 成功/manifest/解码文本、阻断门禁、无章节时唯一错误）；
  `ConsistencyPage.tsx` 新增“导出 PDF”按钮与 `ExportableFormat: 'pdf'`；UI 测试更新 31 项。
- `test: add M10 PDF export flow and update export assertions`：新增
  `packages/server/src/integration/m10Flow.test.ts`；更新 `m6Flow`/`m8Flow` 的 ExportService
  字体注入与 PDF 断言（原 PDF 拒绝改为 PDF 成功/草稿排除/账本计数）。
- 文档收尾：更新 `README.md`（阶段说明、手动冒烟步骤 28 PDF、历史 M6–M9 节中 PDF 推迟/拒绝
  说明与新增“M10 范围与限制”、“设计与技术栈”阶段）、`docs/02-data-model.md`（§1.2/§4.13–4.16/
  §9.2 交叉引用与新增 §4.17）、本收尾记录。未修改生产代码。

## 集成测试

新增 `packages/server/src/integration/m10Flow.test.ts`，两个场景，均为临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 手稿导入项目 + 注入合成 TrueType 字体
（`parseTrueTypeFont(buildTestTrueTypeFont())`），在 `finally` 关闭 registry/数据库并带重试
删除临时根目录；无网络、无 AI provider。
**TDD 记录**：Task 1–4 均先写测试并确认 RED（新模块缺失、PDF 仍按旧逻辑抛 `INVALID_INPUT`
等）再实现至 GREEN；期间修正测试夹具细节（`prepare` 泛型元数、fixture 选项）；Task 5 的
handlers/UI 测试与生产改动同批落地后验证 GREEN；Task 6 的 `m10Flow.test.ts` 首次运行暴露 1 处
测试顺序问题（无字体 IPC 场景前未先驳回首场景遗留的 pending blocker），修正测试后 GREEN，未
改动生产代码。

覆盖场景：

1. **PDF 出版导出核心流程**：导入 2 章手稿 `星海`（章节标题 `雨夜`/`归途`，第 1 章含中文段落
   与长英文句）→ 打开 → 第 2 章 `startRevision` + 草稿改为 `DRAFT_MARKER`（canon 仍保留）→
   注入 pending blocker 后导出 PDF 以 `INVALID_INPUT('存在未解决的高严重度一致性影响项，暂不能
   导出')` 拒绝并写 `error` 行、无导出目录 → `ImpactService.resolveImpact(blockerId,'dismiss',
   '测试驳回')` 后导出 PDF 成功：目录恰为 `manifest.json` 与 `星海.pdf`，manifest 精确
   `{schemaVersion:1, projectId, title:'星海', format:'pdf', exportedAt, files:['manifest.json',
   '星海.pdf']}` 且为 2 空格缩进带尾换行；`%PDF-1.4` 头；`readPdfStreamForTest(pdf,6)` 解压后
   逐字节等于合成字体 `data`；`decodePdfTextForTest` 解码文本含 `星海`、`第1章雨夜` 与第 1 章
   全部段落（含长英文句），不含 `归途`/`第2章`/第 2 章 canon 正文/`DRAFT_MARKER`；随后
   Markdown/JSON/DOCX/ePub 仍成功，账本共 6 行（5 done：docx/epub/json/markdown/pdf + 1 error
   门禁行），`exports/` 恰有 5 个快照目录；未知格式 `'txt' as ExportFormat` 在写入账本前以
   `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照')` 拒绝且账本仍 6 行；
   另建 `loadPdfFont` 抛 `INVALID_INPUT('未找到可嵌入的中文字体…')` 的服务 → 导出抛
   `INTERNAL('导出失败，请稍后重试')`、账本新增 1 条 `error` 行（`error` 为字体未找到文案、
   `path` 不存在）、`exports/` 目录数保持 5。
2. **IPC 端到端**：真实 `createIpcHandlers`（真实 registry、`AiSettingsService` +
   `MemorySecretStore`、`UsageRepository`、`ExportRecordRepository`、stub `pickPath`、注入
   合成字体）→ `projects:open` → `exports:snapshot({format:'pdf'})` 成功（manifest 与
   `星海.pdf` 存在；解码文本含两章 canon 正文与 `第2章归途`）→ 种子 pending blocker 后 PDF 与
   Markdown 导出均返回门禁错误信封，非法格式 `txt` 返回通用 `INVALID_INPUT('输入参数无效')`，
   账本 3 行（1 done pdf + 2 error markdown/pdf）→ 驳回 blocker 后用注入抛字体错误的第二套
   handlers 导出 PDF 返回 `INTERNAL('导出失败，请稍后重试')` 信封，账本新增第 4 条字体错误行。
3. **既有流程迁移**：`m6Flow.test.ts` 注入合成字体后 PDF 导出成功（manifest/PDF 头/解码文本
   含 3 章 canon 摘录、排除草稿章与 `DRAFT_CHAPTER_CONTENT`），账本 4 行（3 done + 1 既有
   markdown 门禁 error），`exports/` 3 个目录；`m8Flow.test.ts` 注入合成字体后 PDF 成功
   （解码文本含 `第1章雨夜` 与第 1 章两段正文，排除 `归途`/第 2 章 canon 正文/`DRAFT_MARKER`），
   账本 7 行（5 done + 2 原有 DOCX/ePub 门禁 error），`exports/` 5 个目录。

## M10 范围与限制

- **已实现（M10）**：`format: 'pdf'` 出版导出；纯 TrueType 字体解析与 TTC face 提取/重打包；
  系统中文 TrueType 字体发现（`NOVEL_STUDIO_PDF_FONT` 覆盖 + 平台候选 + CJK 探针）；A4 排版
  （书名/章节标题/正文段落、CJK 与 ASCII 换行、自动分页）；最小有效 PDF 1.4（Type0/Identity-H
  CID 字体、逐码点 CID 的 CIDToGIDMap、W 宽度、ToUnicode CMap 分块与代理对、完整字体程序
  Flate FontFile2、Info 元数据、字节准确 xref/trailer/startxref、确定性）；`ExportService`
  支持五种格式（未知格式账本启动前拒绝）、可注入 `loadPdfFont`、PDF 沿用 canon-only/门禁/账本/
  失败清理；handlers 可选 `loadPdfFont`；一致性页“导出 PDF”按钮（五按钮统一样式/禁用/错误态）。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  IPC 保持 70 个通道；`ExportFormat` 枚举不变。
- **限制**：仅支持 TrueType `glyf` 轮廓（CFF/OTTO 拒绝；TTC 仅第一张 face）；嵌入完整字体而非
  子集（真实中文字体 PDF 约 5–12 MB/册）；无内置字体，依赖系统装有受支持的中文字体或设置
  `NOVEL_STUDIO_PDF_FONT`，不提供 UI 字体选择/设置；固定 A4 版式与内置字号/边距/行距，无封面、
  插图、目录页、书签、页眉页脚/页码绘制、分节、竖排、PDF/A 或加密；布局同步在内存中完成；
  未知格式不写导出账本行；导出前 L3 审计仍未实现。
- **M11+ 推迟**：字体子集化与字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、
  封面/插图/目录页/书签/页眉页脚、PDF 加密；导入 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/
  置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/
  分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；货币成本
  估算/预算/强制限额；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；
  评测 harness；规划/锚点编辑；多服务商管理；故事医生批量/取消 UI 与回滚 diff 查看器；userData
  路径迁移/清理。
- 详见 `README.md` 的“M10 范围与限制”与 `docs/02-data-model.md` §4.17。

## 裁定要点（R1–R6）

- **R1**：无 schema 迁移与依赖；`ExportFormat` 已含 `pdf`，不新增 IPC 通道（保持 70）；
  `ExportServiceDeps`/`IpcHandlerDeps` 新增可选 `loadPdfFont`，生产默认系统字体发现、测试注入
  合成字体。
- **R2**：字体仅支持 TrueType 轮廓（`glyf`/`loca`），CFF/OTTO 以
  `PDF 字体格式不受支持（仅支持 TrueType 轮廓字体）` 拒绝、损坏字体以 `PDF 字体无效` 拒绝；
  TTC 取第一张 face 并重打包为独立 sfnt（重算表校验和与 `head.checkSumAdjustment`）。
- **R3**：嵌入完整字体程序（不做子集化）；PDF 字体使用 Type0/Identity-H + 按 Unicode 码点
  分配的 CID + `CIDToGIDMap`（缺失字形映射 glyph 0）+ `W` + `ToUnicode`（缺失字形文本仍可
  还原、补充平面输出代理对、`beginbfchar` ≤100 条/块）；代价是 PDF 体积较大且单册最多 65535
  种不同字符。
- **R4**：固定 A4 版式（595×842，边距 64/72，书名 20pt 居中、标题 16pt、正文 12pt/19pt、
  段后 6pt），CJK 任意断行、ASCII 单词尽量整体换行，自动分页；输出对输入与 `modifiedAt`
  确定；无封面/目录/书签/页码/字体/纸张设置。
- **R5**：字体发现顺序为 `NOVEL_STUDIO_PDF_FONT` → 平台候选（Windows SimHei/Deng/Dengb/
  msyh/simsun 等），候选必须解析成功且覆盖探针 `第`/`章`/`的`/`一`；全部失败抛带环境变量提示
  的 `INVALID_INPUT`，导出管线按既有 `failInternal` 记 `error` 账本行并抛
  `INTERNAL('导出失败，请稍后重试')`。
- **R6**：五种格式均受支持；未知格式在账本启动前以
  `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照` 拒绝且不写账本行（因
  `library.db.exports.format` CHECK 仅允许五种枚举值）；更新历史 M6/M8 中 PDF 拒绝断言与文档；
  UI 新增“导出 PDF”按钮并加入统一门禁/忙碌/错误状态。代价：未知格式不再产生可审计的错误行。

## 手动冒烟说明

Task 7 未执行 Electron 手动冒烟：按计划不启动 Electron 且当前环境没有真实 provider/key；
M10 PDF 导出不依赖 AI。补充验证：本地用 `vite-node` 临时脚本（未提交、已删除）对真实 Windows
字体 `C:/Windows/Fonts/simhei.ttf`（SimHei，5.0 MB PDF）、`msyh.ttc`（Microsoft YaHei TTC，
12.4 MB PDF）与 `simsun.ttc`（SimSun TTC，9.6 MB PDF）执行 `discoverPdfFont` →
`buildPdfBuffer`，并用测试提取器核对 xref/对象结构与解码文本（均通过）；尝试用 headless
Edge 打开 PDF 截图得到空白页（无头模式不加载 PDF 插件），因此未完成人工 PDF 阅读器视觉验收，
版面外观需按 README 步骤 28 在桌面 PDF 阅读器中确认。

自动化验证：`npm test` 共 90 files / 1643 tests（core 5/163；server 66/1084，含
`truetypeFont` 10、`pdfFont` 8、`pdfExport` 7、`exportService` 21、`publishingExport` 19、
`handlers` 87、`integration/m10Flow.test.ts` 2、`m6Flow` 3、`m8Flow` 3；ui 19/396，含
`ConsistencyPage.test.tsx` 31），`npm run typecheck`、`npm run lint` 与 `npm run build`
（main / preload / renderer）均通过。
