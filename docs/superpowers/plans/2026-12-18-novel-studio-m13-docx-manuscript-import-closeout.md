# Novel Studio M13 收尾记录（2026-12-18）

> 范围：M13 DOCX 手稿导入（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m13-docx-manuscript-import.md`）。
> 基线 `057a736`（master，M12 收尾）；分支 `feat/m13-docx-manuscript-import`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 98 个测试文件、1812 个测试全部通过（core 5 files / 184 tests；server 73 / 1182；ui 20 / 446；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M12 基线（96 files / 1788 tests：core 184 / server 1159 / ui 445）多 2 个测试文件、
24 个测试：core 不变；server +2 files / +23（新增 `services/docxManuscript.test.ts` 14 与
`integration/m13Flow.test.ts` 2；`services/manuscriptParser.test.ts` +3，
`services/manuscriptImportService.test.ts` +4 并更新不支持文案/夹具；`integration/m8Flow.test.ts`
不支持夹具由 `.docx` 改为 `.pdf` 并更新文案，测试数不变）；ui +1（`pages/ImportPage.test.tsx`
25→26）。

## 提交要点（基线 `057a736` → 本收尾记录提交前）

- `docs: add M13 DOCX manuscript import plan`：计划文档（4 个任务、Global Constraints、Review
  Focus、Self-Review）。
- `feat(server): add pure DOCX to manuscript text converter`：`docxManuscript.ts`
  （`DOCX_INVALID_MESSAGE`、`DOCX_ZIP_LIMITS`、`convertDocxToManuscriptText`：严格 `readZip`
  限制与错误包装、精确定位 `word/document.xml`、严格 UTF-8 去 BOM、无依赖 XML 扫描/配对校验/
  注释/处理指令/CDATA/声明/引号内 `>` 处理、实体解码含数字引用与代理对、`w:t` 文本捕获与嵌套
  段落忽略、`w:del`/`w:instrText`/`w:txbxContent`/`mc:Fallback` 跳过、`w:tab`/`w:br`/`w:cr`
  转换、标题 `outlineLvl` 0–2 优先 / `Heading`/`标题` 1–3 样式 / 纯数字样式 id、标题折叠空白、
  段落去空白与空段跳过）；14 个单元测试。
- `feat(server): support DOCX manuscripts in parser and manuscript import service`：
  `manuscriptParser.ts` 增加 `'docx'` 类型、`.docx` 扩展名剥离与 Markdown+中文标题并集匹配；
  `manuscriptImportService.ts` 支持 `.docx`（`manuscriptKindFor` 返回 `'docx'`、
  `readManuscriptContent` 调用转换器，Markdown/纯文本保持 UTF-8 解码）、单文件与混合文件夹支持、
  不支持文案更新为 `只支持 Markdown、纯文本或 DOCX 手稿`；解析器 +3 与导入服务 +4 个测试。
- `feat: accept DOCX manuscripts in picker filter and import page copy`：Electron
  `app:pickPath` 手稿过滤器 `['md','markdown','txt','docx']`；导入页提示与路径占位符加入 DOCX；
  `ImportPage.test.tsx` +1。
- `test: add M13 DOCX manuscript import flow and align M13 docs`（本批提交）：新增
  `packages/server/src/integration/m13Flow.test.ts`（2 个端到端场景）；`m8Flow.test.ts` 不支持
  夹具改为 `.pdf` 与新文案；更新 `README.md`（阶段说明、手动冒烟步骤 33–34 与退出步骤顺延为 35、
  新增“M13 范围与限制”、M8/M12 推迟说明标注、设计与技术栈 M1–M13）、`docs/02-data-model.md`
  （§4.15 M13 更新说明、§4.18 推迟标注、新增 §4.20）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 `docxManuscript.test.ts` 并确认模块缺失（RED），实现后 11/14 通过；3 个失败均为
  测试夹具问题（`Heading 1` 即 1 级标题而非 2 级；把 `<br/>` 误写进 `w:t` 内而非 `w:br` 元素；
  一处“非法”用例实为合法 XML），修正测试后 14 项 GREEN。
- Task 2：先在解析器与导入服务测试中加入 DOCX 用例并更新不支持文案期望，确认 10 项失败（RED），
  实现 `'docx'` 类型与导入服务读取至 GREEN；期间一处“空标题章节”用例改为验证空正文章节丢弃
  （与既有解析器正则语义一致）。
- Task 3：先在 `ImportPage.test.tsx` 加入 DOCX 提示/占位符断言并确认 RED，再更新 Electron 过滤器
  与导入页文案至 GREEN。
- Task 4：新增 `m13Flow.test.ts` 首次运行 2 项 GREEN；随后首次根级 `npm test` 暴露 `m8Flow.test.ts`
  仍把 `.docx` 当作不支持格式（1 项失败），已将夹具改为 `.pdf` 并更新文案，重跑全部门禁通过。

## 集成测试

新增 `packages/server/src/integration/m13Flow.test.ts`，两个场景，均为临时工作区 + 真实
`library.db`（v3）/`project.db`（v8）+ 真实 `ProjectRegistry`/`ManuscriptImportService`/
`createIpcHandlers`（真实 `AiSettingsService`/`UsageRepository`/`PricingService`/`BudgetService`/
`ExportRecordRepository`，无网络、无真实 provider），DOCX 由 `buildZip` 构造，`finally` 关闭
registry/数据库并带重试删除临时根目录。

1. **单文件 DOCX 预览与导入（经 IPC）**：构造 `星海.DOCX`（Heading1 `第一章 启程` + 正文段落 +
   含 `w:br`/`w:tab` 的段落 + Heading2 `途中` + 正文 + 中文 `第二章 归途` 段落 + 正文）→
   `projects:previewManuscript` 返回 `suggestedTitle='星海'`、3 章及正确字数（正文含换行/制表符、
   不含标题行）与 `sourceKind='file'` → `projects:importManuscript` 成功创建 `星海`（`chapterCount=3`）
   → `projects:open` → `chapters:list` 3 章标题依次为 `第一章 启程`/`途中`/`第二章 归途` 且全部
   `canon` → 逐章 `chapters:get` 的 revision 正文精确等于 `第一段。\n\n雨落在城墙\n上。\t末尾。`、
   `第二段。`、`第三段。` → 项目库 `facts` 0 行、`usage_ledger` 该项目 0 行（导入不调用 AI）。
2. **混合文件夹与错误拒绝（经 IPC）**：文件夹含 `01-开篇.md`（`# 甲章`）、`02-正文.docx`
   （Heading1 `乙章`）、`03-尾声.TXT`（`第一章 丙`）与 `notes.json` → 预览 `suggestedTitle='合集'`、
   `sourceKind='folder'`、章节按文件名顺序 `甲章`/`乙章`/`第一章 丙` 与正确字数 → 导入创建 3 章
   项目并可打开、章节顺序一致 → 非 ZIP 的 `坏.docx` 在预览与导入均返回
   `INVALID_INPUT('DOCX 手稿无效')` → 空正文 DOCX 返回 `INVALID_INPUT('手稿内容为空')` →
   `手稿.pdf` 在预览与导入均返回 `INVALID_INPUT('只支持 Markdown、纯文本或 DOCX 手稿')` →
   全部失败导入后书库项目数仍为 1（无残留）。

## M13 范围与限制

- **已实现（M13）**：`.docx` 手稿单文件与混合平铺文件夹导入；无依赖 ZIP/XML 转换器
  （`convertDocxToManuscriptText`）与解析器 `'docx'` 切章类型；严格 ZIP 限制与 XML/UTF-8 校验、
  实体解码、跳过修订删除/域指令/文本框/回退内容；`w:tab`/`w:br`/`w:cr` 转换；标题
  `outlineLvl` 0–2 或 `Heading`/`标题` 1–3 样式/纯数字样式 id 映射为 `#`–`###` 标题；Electron
  选择器过滤器与导入页提示/占位符更新；不支持文案统一为 `只支持 Markdown、纯文本或 DOCX 手稿`。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；IPC
  保持 82 个通道；核心契约未变；`apps/desktop` 仅修改选择器过滤器。
- **限制**：仅 `.docx`（OOXML WordprocessingML），不支持 `.doc`/`.rtf`/`.odt`/`.wps`/`.docm`；
  不保留粗体/斜体/字号/颜色/图片/超链接/批注/修订历史/页眉页脚/脚注尾注/表格合并结构/列表
  自动编号（编号前缀不在 `w:t` 文本中会丢失）；每个标题样式/大纲级别段落与正文中恰以 `第N章`
  开头的段落都会切章（与 Markdown 导入一致，混合标题类型同时生效）；不提取内嵌图片到项目资产；
  大文档受 ZIP 限制（1000 条目、单条目 32 MB、总计 64 MB），超限统一报 `DOCX 手稿无效`；导入
  阶段不调用 AI、不生成 Bible 补全或事实抽取。
- **M14+ 推迟**：导入时 AI 抽取（实体/事实/摘要候选与人工确认）、Bible 生成、DOCX 内嵌图片与
  富文本结构、旧版 `.doc`/`.rtf` 转换；自动模型路由（启发式/按复杂度）、服务商级故障切换/重试/
  降级、按功能选择不同服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前成本预估与 Token
  上限、多币种/汇率、价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、成本报表/图表
  导出；字体子集化与字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/
  插图/目录页/书签/页眉页脚、PDF 加密；备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天
  保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；系列/多窗口；Bible/规划/
  锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、
  实体合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；
  userData 路径迁移/清理。
- **手动冒烟**：见 `README.md` 步骤 33–34；本环境未执行 Electron 手动冒烟（不启动 Electron
  且无真实 provider/key），M13 DOCX 导入不依赖 AI，行为由 `m13Flow.test.ts`、服务/IPC/UI
  自动化测试与构建覆盖。
- 详见 `README.md` 的“M13 范围与限制”与 `docs/02-data-model.md` §4.20。
