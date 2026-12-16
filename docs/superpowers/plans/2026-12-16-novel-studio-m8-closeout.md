# Novel Studio M8 收尾记录（2026-12-16）

> 范围：Task 10 — M8 导入与出版导出的端到端集成测试、文档与收尾。
> 基线 `1eea40c`（`feat/m8-import-publishing`，Tasks 1–9 已完成；计划基线 `554edcf`）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 82 个测试文件、1517 个测试全部通过（core 5 files / 150 tests；server 60 / 1006；ui 17 / 361；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M8 计划基线（76 files / 1356 tests：core 139 / server 890 / ui 327）多 6 个文件、
161 个测试：core +11（导入/路径选择契约与 schema，150）；server +5 files / +116（`zipWriter` 8、
`publishingExport` 18、`manuscriptParser` 37、`manuscriptImportService` 15、`exportService` 扩展、
`chapterRepository`/`registry`/`handlers` 增补与新增 `integration/m8Flow.test.ts` 3，1006）；ui
+1 file / +34（`ImportPage` 20、`LibraryPage`/`App`/`api`/`ConsistencyPage` 增补，361）。
上述计数包含最终全分支评审修复波次新增的服务端 14 个与 UI 4 个测试（BOM 切章、XML 1.0 非法码点、
标题/类型/路径长度限制、工作区祖先源拒绝、Windows 保留书名、UTF-8 严格解码）；Task 10 原始
`m8Flow` 场景未改动。

## 提交要点（Tasks 1–9，基线 `554edcf` → `1eea40c`）

- Task 1 `75d41e0`：无依赖 ZIP 写入器（`zlib`、CRC32、UTF-8 名称、store/deflate、固定 DOS 时间）
  与纯 DOCX（最小 OOXML）/ePub 3（mimetype/container/OPF/nav/XHTML）生成器。
- Task 2 `316ab82`：`ExportService` 支持 `markdown`/`json`/`docx`/`epub`；PDF 以新文案
  `只支持导出 Markdown、JSON、DOCX 或 ePub 快照` 拒绝；沿用快照/门禁/账本生命周期。
- Task 3 `67bf64c`：纯手稿解析器（Markdown ATX 与中文章节标题、前言、无标题单章、空章丢弃、
  `countCharacters`、确定性排序/合并）。
- Task 4 `ffa988f`：核心类型与严格 schema（`ManuscriptPreviewView`、`ImportManuscriptInput`、
  `ImportFolderInput`、`PickPathInput` 等）。
- Task 5 `986696e` + 修复 `5578097`：`ProjectRegistry.importFolder` 克隆导入、清单/数据库 id 改写、
  锁定文件排除、SQLite 头/损坏库处理、失败清理；`syncProjectSummary`/`discardNewProject`。
- Task 6 `58abcb9`：`ChapterRepository.importCanonChapters` 事务导入定稿章节与摘要/审计；
  `ManuscriptImportService` 预览与导入、最小蓝图批准、失败丢弃项目。
- Task 7 `ef97106`：IPC 通道 59→63（`app:pickPath`、`projects:importFolder`、
  `projects:previewManuscript`、`projects:importManuscript`）、客户端/mock 与 Electron 路径选择器。
- Task 8 `e12bcac`：`ImportPage`（手稿/项目文件夹两模式、路径选择、预览、标题/类型）与库首页
  “导入”入口。
- Task 9 `1eea40c`：一致性页“导出 DOCX”/“导出 ePub”按钮与门禁/格式标签。
- Task 10：新增 `packages/server/src/integration/m8Flow.test.ts`、更新 `README.md` 与
  `docs/02-data-model.md`（新增 §4.15）、本收尾记录；提交 `test: add M8 import and publishing flow`。
  Task 10 未修改生产代码。

## 集成测试

新增 `packages/server/src/integration/m8Flow.test.ts`。夹具沿用 `m6Flow`/`m7Flow` 模式：临时
工作区、真实 `library.db`（v3 迁移）与 `project.db`（v8 迁移）、`ProjectRegistry`、
`ManuscriptImportService`、`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、
`ImpactRepository`、`ImpactService`、`ExportRepository`、`ExportRecordRepository`、`ExportService`、
`ChapterContextService` 与 `openSqlite`；M8 导入/导出无需 AI，因此不使用任何 provider 替身或
网络。测试本地实现 ZIP 读取器（解析 central directory/local header 并用 `zlib.inflateRawSync`），
不依赖生产读取器。全部临时目录在 `finally` 中关闭 registry/数据库并带重试删除（Windows 文件
锁安全）。三个场景均断言 `library.db` v3 与 `project.db` v8。

覆盖场景：

1. **手稿预览与导入（含无效输入与失败清理）**：
   - Markdown 文件（ATX 一级/二级标题、多段）与纯文本文件夹（`01-开篇.txt`、
     `02-归途.TXT`、忽略 `notes.json` 与子目录 `nested/03-隐藏.md`）的 `previewManuscript`
     确定性断言：`suggestedTitle`（`星海`/`短篇集`）、章节标题与 `wordCount`、`totalWords`、
     `sourceKind`（`file`/`folder`）；重复调用结果一致（CRLF 归一化、仅标题/无标题、空章丢弃等
     解析器边界由 `manuscriptParser.test.ts` 与 `manuscriptImportService.test.ts` 覆盖）。
   - 在创建任何项目之前，空白路径、缺失路径、不支持扩展名（`.docx`）、无受支持文件文件夹、
     空文件（`空.md`）与只含空白文本的文件夹（`空文件夹/空.txt`）分别以
     `INVALID_INPUT('请选择手稿文件或文件夹')`、`NOT_FOUND('手稿路径不存在')`、
     `INVALID_INPUT('只支持 Markdown 或纯文本手稿')`、`INVALID_INPUT('手稿内容为空')` 拒绝
     （`previewManuscript` 与 `importManuscript` 均验证），书库项目数为 0、工作区未产生文件夹。
   - 默认 `importManuscript({ path })` 创建项目 `星海`：`ProjectRegistry.list()` 返回同步计数
     （`chapterCount=2`、`wordCount=total`、`genre=null`），书库原始行与文件夹名称
     `星海-<id 前 8 位>` 一致；`registry.open` 成功并读取 v8 项目库。`BlueprintRepository.get()`
     显示 `approved=true`、`premise='导入的手稿《星海》'`、`storyContract` 全空、
     `entities/bibleEntries` 为空、1 条已批准 `must` `event` 锚点“导入手稿”（目标章 1–2）、
     计划 3 项全部 `approved`（1 卷“正文”+2 章节项“雨夜”/“归途”，父子关系正确）。
     `ChapterRepository.list()` 按章序返回 canon 章节与字数；每章 `get` 校验
     `canonRevisionId`、`consistencyStatus='ok'`、`verifiedLedgerVersion=0`、版本 1 正文逐字节
     等于解析文本（`雨落在无光之城的城墙上。\n\n少年听见影子低语。` 等）、`source='human'`、
     `status='canon'`、`approvedAt` 非空、model/prompt 为空；active 摘要内容为折叠空白的确定性
     文本、`source_revision_ids_json=[版本 id]`、`version=1`、`status='active'`、model null；
     `facts`/`fact_reveals`/`events`/`knowledge`/`foreshadows`/`change_sets`/`impact_items`
     行数均为 0；`audit_log` 有 2 条 `chapter`/`create`（actor user、reason `导入手稿`、
     afterJson `{revisionId, summaryId}`）。对第 2 章构建 `ChapterContextService.preview`，
     确认 `story`/`chapter-plan`/`anchors`/`summary:<ch1>`/`previous-ending` 段可用且内容正确。
   - `title:' 我的书名 '`、`genre:' 奇幻 '` 覆盖导入：项目/书库/蓝图前提（`导入的手稿《我的书名》`）
     与 `storyContract.genre`、`project.title/genre` 同步更新；两个项目共存于书库。
   - 成功导入后再次提交无效手稿输入仍以 typed 错误拒绝且不新增项目/文件夹；spy
     `ChapterRepository.prototype.importCanonChapters` 抛 `AppError('INTERNAL','模拟导入失败')`
     时 `importManuscript` 原样抛出该错误、调用一次、关闭数据库并丢弃新项目（书库行数与工作区
     目录均恢复为导入前），随后恢复 spy。

2. **项目文件夹克隆导入（独立源、重复导入与错误清理）**：
   - 在独立临时工作区/书库中通过 `ProjectRegistry` + `ManuscriptImportService` 创建真实源项目
     `源初之书`（类型 `奇幻`、2 章 canon 内容与已批准蓝图），关闭源 registry/书库；向源文件夹写入
     `assets/cover.txt` 并用 `acquireProjectLock` 放置真实 `project.lock`，记录源文件列表与
     `project.json` 原文。
   - `destRegistry.importFolder`（路径带首尾空白）返回新 id ≠ 源 id、目标文件夹位于工作区
     （标题净化 + 新 id 前 8 位）、计数 `chapterCount=2`/`wordCount=total`、genre 保留；目标根目录
     无 `project.lock`；`assets/cover.txt` 复制；目标 `project.json` 与书库行 `manifest_hash`
     匹配且 `projectId`/标题已改写；`library.db` 行字段与计数正确（含 `createdAt`、`schema_version=1`、
     `pinned=0`、`last_opened_at=NULL`）。
   - `destRegistry.open(newId)` 后项目库 v8：`project.id=newId`、标题/类型正确；`ChapterRepository`
     读取两章 canon 正文/标题/摘要保留（与源 manuscript 解析结果一致）；源文件夹文件列表、
     `project.json` 原文/哈希、`project.db` 哈希与 `project.lock` 哈希/存在性均未变。
   - 同一源再次导入生成第二个独立 id 与文件夹；书库共 2 个项目且各自 `project.json`/DB id 指向
     自己；再次打开第二个项目校验 `project.id` 与 canon 章节。
   - 错误校验逐项验证并断言书库行数、工作区根目录列表不变（无目标文件夹/书库行残留）：
     工作区根目录与工作区内已导入项目文件夹 → `INVALID_INPUT('不能导入工作区内的项目文件夹')`；
     不存在路径 → `NOT_FOUND('项目文件夹不存在')`；缺少 `project.json` → `NOT_FOUND('项目文件夹
     缺少 project.json')`；缺少 `project.db` → `NOT_FOUND('项目文件夹缺少 project.db')`；无效
     清单 JSON 与 schema 无效清单 → `INVALID_INPUT('项目清单无效')`；损坏数据库 →
     `INVALID_INPUT('项目数据库无效')`；向 `schema_migrations` 插入版本 999 的数据库 →
     `SCHEMA_TOO_NEW`（文案含 `999`）。

3. **出版导出（阻断门禁、DOCX/ePub ZIP 结构、canon-only、账本与 PDF 拒绝）**：
   - 导入 2 章手稿项目 `星海` 并打开；对第 2 章调用 `ChapterRepository.startRevision` 使其变为
     `drafting`（canon 版本/正文仍保留，`canonRevisionId` 不变），再用 `updateDraft` 把草稿正文
     改为 `DRAFT_MARKER` 文本；原始 `chapter_revisions` 校验 canon 行仍为原正文、草稿行为 draft。
   - 通过原始 SQL 在目标第 1 章种子 1 条 `pending`/`blocker` 影响项与 `change_set`；`docx` 与
     `epub` 导出均以 `INVALID_INPUT('存在未解决的高严重度一致性影响项，暂不能导出')` 拒绝，各写
     1 条 `error` 账本行、`path` 不存在、`exports/` 目录为空。调用
     `ImpactService.resolveImpact(blockerId,'dismiss','测试驳回')` 后影响项变为 `dismissed` 且无
     pending blocker。
   - DOCX 导出成功：`manifest.json` 与 `星海.docx` 存在，manifest 精确为
     `{schemaVersion:1, projectId, title:'星海', format:'docx', exportedAt, files:['manifest.json','星海.docx']}`
     且为 2 空格缩进带尾换行；ZIP 条目为 `[Content_Types].xml`/`_rels/.rels`/`word/document.xml`；
     document.xml 含书名、`第 1 章 雨夜` 与第 1 章两段正文，不含第 2 章标题 `归途`、第 2 章
     canon 正文、`DRAFT_MARKER` 或 `第 2 章`。
   - ePub 导出成功：`manifest.json` 与 `星海.epub` 存在，manifest 格式 `epub`、文件排序一致；
     ZIP 条目顺序精确为 `mimetype`、`META-INF/container.xml`、`OEBPS/content.opf`、
     `OEBPS/nav.xhtml`、`OEBPS/styles.css`、`OEBPS/chapter-001.xhtml`；`mimetype` 为 method 0
     存储且内容精确 `application/epub+zip`；container 指向 `OEBPS/content.opf`；OPF 含
     `urn:novel-studio:<projectId>`、`<dc:title>星海</dc:title>`、`<dc:language>zh-CN</dc:language>`、
     `dcterms:modified` 与 `manifest`/`spine` 的 `chapter-001`；nav 只有指向
     `chapter-001.xhtml` 的 `雨夜` 链接且与 spine 一致；chapter-001.xhtml 含
     `<h1>第 1 章 · 雨夜</h1>` 与两段正文；全部条目文本不含 `归途`、第 2 章 canon 正文或
     `DRAFT_MARKER`。
   - Markdown 与 JSON 导出仍成功且 canon-only：Markdown 仅 `manifest.json` +
     `manuscript/001-雨夜.md`（正文逐字节等于第 1 章 canon），JSON 六个文件、`summaries.json`
     仅第 1 章、`facts.jsonl` 为空，均不含草稿标记或第 2 章正文（解析 `plan.json` 断言计划项
     仍含“正文”“雨夜”“归途”已批准计划元数据）。
   - PDF 导出以 `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX 或 ePub 快照')` 拒绝并写 1 条
     `error` 账本行、不建目录。最终导出账本共 7 行：4 条 `done`（docx/epub/markdown/json，`path`
     均存在且与返回结果 id/path 匹配、`error=NULL`）、3 条 `error`（两条门禁 docx/epub + 一条 PDF
     格式，`path` 均不存在），无 `running` 行；`exports/` 目录恰有 4 个快照目录。

**TDD 记录**：先写入占位集成测试运行，RED（1 file / 1 test failed，占位断言 3 vs 8）；随后实现
完整夹具与 3 个场景，首次运行暴露 1 处测试夹具问题（`PROJECT_LOCK_FILE` 应从 `projects/lock`
导入而非 `projects/workspace`，导致断言 undefined），修正后 GREEN（1 file / 3 tests passed，
约 0.4s）；集成未暴露生产缺陷，本任务未修改任何生产代码。

## M8 范围与限制

- **已实现（M8）**：项目文件夹导入（克隆到本地书库）、Markdown/纯文本手稿文件或文件夹导入
  （预览 → 项目 + 已批准最小蓝图 + 定稿章节/版本/摘要/审计），以及基于 Canon 快照的 DOCX
  （最小 OOXML）与 ePub 3 出版导出；库首页“导入”入口、`ImportPage`（两模式/路径选择/预览/
  标题/类型）、一致性页 DOCX/ePub 导出按钮，IPC 59→63。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  更高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开/导入；既有 M1–M7 表/索引/约束不变。
- **限制**：手稿导入仅支持 UTF-8 编码（严格解码、BOM 先去除）且不调用 AI，不抽取实体/事实/
  摘要候选、不生成 Bible、不解析 DOCX，文件夹仅单层非递归；文件夹导入始终复制（源不变、不覆盖
  已有项目），仅排除源根 `project.lock`，拒绝工作区内部源与包含工作区的祖先源、无效清单/损坏库/
  schema 过新并清理目标文件夹与书库行；DOCX/ePub 为最小出版包（无封面/插图/排版/字体嵌入/PDF），
  仅含 canon 章节，沿用 blocker 门禁与 `running`→`done`/`error` 账本，无导出取消或下载 UI；PDF
  仍以新文案拒绝并推迟。
- **M9+ 推迟**：PDF 导出与字体嵌入；导入时可选 AI 抽取（实体/事实/摘要候选与人工确认）、
  Bible 生成、DOCX 手稿转换；项目文件夹导出/压缩分享/备份分享；系列/多窗口；Bible/规划/锚点
  影响；LLM 语义影响与递归依赖传递闭包；货币成本估算/预算/强制限额；批量收件箱动作与导出
  取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商
  管理；故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- 详见 `README.md` 的“M8 范围与限制”与 `docs/02-data-model.md` §4.15。

## 裁定要点（R1–R5）

- **R1**：M8 不新增 schema 迁移与依赖；DOCX/ePub 由 Node 内置 `zlib` 与纯生成器构建（无第三方
  ZIP/Office 库）。
- **R2**：支持的导出格式扩展为 `markdown`/`json`/`docx`/`epub`；PDF 以 typed
  `只支持导出 Markdown、JSON、DOCX 或 ePub 快照` 拒绝；所有格式保持
  `running`→`done`/`error` 账本生命周期，前置拒绝写 `error` 行且不建目录。代价：PDF 在字体
  嵌入里程碑之前不可用。
- **R3**：文件夹导入始终克隆为新项目 id 到工作区（源不变、绝不覆盖）；工作区内部源与包含工作区
  的祖先源拒绝；根 `project.lock` 排除；失败清理目标文件夹与书库行。
- **R4**：手稿导入创建项目 + 已批准最小蓝图（一卷、章节规划、一条已批准 `must` 锚点）+ canon
  章节/版本/active 摘要（`source='human'`、确定性摘要），导入阶段无 AI、无事实；项目创建后
  失败则丢弃新项目。
- **R5**：路径选择经注入的 `pickPath` 依赖（Electron 主进程 `dialog.showOpenDialog`；渲染进程
  不访问文件系统）；新增 4 个 IPC 通道（59→63）。
- **执行说明**：Tasks 1–10 按计划顺序执行；Task 5 评审修复波次 `986696e`→`5578097` 加固损坏库
  清理与数据库校验；Task 10 未触发新的控制器裁定。

## 推迟到 M9+

- PDF 导出/字体嵌入；导入时 AI 抽取（实体/事实/摘要候选）与 Bible 生成；DOCX 手稿转换。
- 项目文件夹导出、压缩分享与备份分享；系列/多窗口。
- Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包。
- 货币成本估算、预算与强制限额；批量收件箱动作/批量审阅、导出取消；自动 L2 触发。
- 新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商管理。
- 故事医生批量操作/取消按钮；回滚 diff 查看器与自动分析/定稿；userData 路径迁移/清理。
- M1–M8 既有约束（R17/R18 存活任务门禁、草稿/Canon 分离、L0 门禁、L2/L3 建议性、导出快照
  门禁与账本语义、故事医生只改账本、回滚草稿需正常分析+定稿、导入不调用 AI 等）继续生效。

## 手动冒烟说明

Task 10 未执行 Electron 手动冒烟：按计划不启动 Electron，且当前环境没有真实 provider/key，
无法在桌面窗口中逐项点击导入/导出界面；此外 M8 的导入与出版导出本身不依赖 AI provider。
M8 行为由自动化测试与构建覆盖：`npm test` 共 82 files / 1517 tests（core 5/150；server
60/1006，含新增 `m8Flow.test.ts` 3 个端到端场景、`manuscriptParser` 37、
`manuscriptImportService` 15、`chapterRepository` 90、`registry` 36、`zipWriter` 8、
`publishingExport` 18、`exportService` 19、`handlers` 78；ui 17/361，含 `ImportPage.test.tsx`
20、`ConsistencyPage.test.tsx` 28、`LibraryPage.test.tsx` 9、`App.test.tsx` 13、`api.test.ts`
66），`npm run typecheck`、`npm run lint` 与 `npm run build`（main / preload / renderer）均通过。

需要真实桌面验证时可按 README“手动冒烟（Electron）”步骤 22–24 执行：库首页点“导入” →
导入页“导入项目文件夹”标签页选择/填写包含 `project.json` 与 `project.db` 的项目文件夹 →
“导入项目文件夹”，确认自动打开新项目且源文件夹不变；切到“导入手稿”标签页，用“选择文件”/
“选择文件夹”或手填路径 →“解析手稿”→ 查看预览（`共 N 章 · 约 M 字`、章节列表）并预填/
修改“项目标题”与“类型（可选）”→“导入手稿”，确认打开的新项目蓝图已批准、章节为定稿且
事实/一致性债为空；无效路径与不支持/空手稿确认“解析失败”/“导入失败”及 typed 文案。在
一致性页制造或保留 pending blocker，确认四个导出按钮禁用与
`存在未处理的高严重度影响项，暂不能导出。`；驳回或标为例外后分别点“导出 DOCX”/“导出 ePub”，
确认 `已导出：<项目文件夹>/exports/<id>` 与对应 `<书名>.docx`/`<书名>.epub`、`manifest.json`
及 ZIP 结构正确且只含已定稿章节；PDF 无界面按钮，服务端 typed 错误
`只支持导出 Markdown、JSON、DOCX 或 ePub 快照` 与 `error` 账本行由自动化测试覆盖。
