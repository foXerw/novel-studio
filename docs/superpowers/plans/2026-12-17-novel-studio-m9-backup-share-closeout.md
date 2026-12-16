# Novel Studio M9 收尾记录（2026-12-17）

> 范围：M9 备份、恢复与项目压缩包分享（计划 `docs/superpowers/plans/2026-12-17-novel-studio-m9-backup-share.md`）。
> 基线 `7eb9fd2`（master）；分支 `feat/m9-backup-share`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。
> 说明：开始实现前发现 `node_modules/better-sqlite3` 二进制为 Electron ABI（`NODE_MODULE_VERSION 130`，
> 系统 Node 需要 137），按 README 执行 `npm rebuild better-sqlite3` 恢复系统 Node ABI 后基线门禁
> 82 files / 1517 tests 全绿；该重建只影响 `node_modules`，未提交任何代码差异。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 86 个测试文件、1610 个测试全部通过（core 5 files / 163 tests；server 62 / 1054；ui 19 / 393；desktop 无测试）      |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M9 计划基线（82 files / 1517 tests：core 150 / server 1006 / ui 361）多 4 个文件、
93 个测试：core +13（`BACKUP_REASONS` 与 6 个新 schema 及 `PickPathKind: 'archive'`，`ipc.test`
63→70 通道断言，163）；server +2 files / +48（新增 `zipReader.test.ts` 20、`integration/m9Flow.test.ts`
3；`registry.test.ts` 36→52（+16：归档导出/导入 6、备份生命周期 10）、`handlers.test.ts` 78→87
（+9：M9 通道、作用域、runtime 刷新、错误映射），1054）；ui +2 files / +32（新增
`lib/format.test.ts` 4、`pages/BackupPage.test.tsx` 14；`lib/api.test.ts` 66→73（+7 调用表）、
`pages/ImportPage.test.tsx` 20→24（+4 压缩包标签页）、`pages/StudioPage.test.tsx` 31→33（+2 备份
rail 入口）、`App.test.tsx` 13→14（+1 备份页往返），393）。

## 提交要点（基线 `7eb9fd2` → M9 文档提交前）

- `docs: add M9 backup and sharing plan`：计划文档（7 个任务、Global Constraints、Review Focus、
  Self-Review）。
- `feat: add dependency-free ZIP reader with safety validation`：`zipWriter.ts` 导出 `crc32`；
  新增 `zipReader.ts`（中央目录/EOCD 解析、strict UTF-8、stored/deflate、data-descriptor、
  目录条目跳过、路径安全、重复/加密/ Zip64/多盘/CRC/长度/限额拒绝），20 个测试。
- `feat: add M9 backup and archive contracts`：核心 `BACKUP_REASONS`/`BackupReason`（
  `librarySchema.ts` 改为复用并 re-export）、`BackupView`、`BackupListView`、`ExportArchiveInput`、
  `ImportArchiveInput`、`ProjectArchiveView`、`SetBackupRetentionInput` 及 6 个严格 schema；
  `PickPathKind` 增加 `'archive'`；核心测试更新（IPC 通道契约随 Task 5 一起落地以保持每个提交可编译）。
- `feat: add project archive export and import`（含 `fix: remove unused archive test variable`）：
  `projectArchive.ts`（`collectProjectArchiveFiles`/`extractProjectArchive` 与常量）；`registry.ts`
  抽出共享 `cloneProjectFolder`，新增 `exportArchive`（`VACUUM INTO` 快照、条目收集/排除、
  冲突后缀、临时文件+重命名、错误包装）与 `importArchive`（`.zip` 校验、暂存解压、清单/DB
  校验、克隆管线、暂存清理），6 个注册表测试。
- `feat: add backup lifecycle, automatic snapshots, and restore to registry`：`registry.ts` 新增
  `listBackups`/`getBackupListView`/`getBackupRetention`/`setBackupRetention`/`pruneBackups`/
  `deleteBackup`/`restoreBackup` 与内部 `openProject`/`closeActive`/`tryCreateAutoBackup`/
  `readAppliedProjectVersion`；`backup()` 使用注入时钟并在成功后清理保留；`open()` 探测 schema
  版本执行 `pre_migration`（严格）或 `daily`/`auto_open`（尽力），`close()` 尽力 `auto_close`；
  `delete`/`discardNewProject` 内部关闭不自动备份；10 个新测试并同步既有 backup 测试的自动
  `daily` 行断言。
- `feat: expose M9 backup and archive IPC`：核心 `ipc.ts` 7 个新通道（63→70）与 `ipc.test.ts`
  更新；`handlers.ts` 新 `ProjectRegistryLike` 方法、严格输入 schema 与 7 个 handler（活动项目
  门禁、恢复/删除对活动项目备份归属校验、`backups:restore` 的 `assertNoActiveJob` +
  `discardRuntime`、输出 schema）；Electron `pickPath` 支持 `archive`（`.zip` 过滤器）；
  `api.ts` 客户端 `projects.exportArchive`/`importArchive` 与 `backups` 命名空间；`mockApi.ts`
  新增 `makeBackupView`/`makeBackupListView`/`makeProjectArchiveView` 与默认实现；handlers 87
  测试、api 73 测试。
- `feat: add backup page and archive import UI`：`format.ts` 新增 `formatDateTime`/
  `formatFileSize`（+4 测试）；新增 `BackupPage.tsx`（+14 测试）与 `app.css` 备份样式；
  `ImportPage.tsx` 第三标签页“导入项目压缩包”（+4 测试）；`StudioPage.tsx` 可选 `onBackups`
  “备份” rail 入口（+2 测试）；`App.tsx` `'backup'` 视图（+1 测试）。
- `test: add M9 backup and sharing flow`：新增 `packages/server/src/integration/m9Flow.test.ts`
  3 个端到端场景（见下）。
- 文档收尾：更新 `README.md`（阶段说明、手动冒烟步骤 25–28、M8 推迟说明、新增“M9 范围与限制”、
  “设计与技术栈”阶段）、`docs/02-data-model.md`（§2.3/§4.13/§4.14/§4.15/§6.3/§9.2 交叉引用与
  新增 §4.16）、本收尾记录。未修改生产代码。

## 集成测试

新增 `packages/server/src/integration/m9Flow.test.ts`。夹具：临时根目录下独立工作区 +
真实 `library.db`（v3 迁移）/`project.db`（v8 迁移）、可注入 `nowRef` 时钟、`ProjectRegistry`、
`ManuscriptImportService`、`ChapterRepository`、`BlueprintRepository`、`StyleProfileRepository`、
`UsageRepository`、`ExportRecordRepository`、`AiSettingsService`（`MemorySecretStore`）、
`createIpcHandlers`、`readZip`/`buildZip`；无需 AI provider/网络；每个场景在 `finally` 关闭
registry/数据库并带重试删除临时根目录；所有场景断言 `project.db` v8 与 `library.db` v3 行为。
**TDD 记录**：Task 1–6 的所有生产代码均先写/运行失败测试（RED）再实现至 GREEN，期间仅修正
测试自身夹具问题（如 SQLite `-shm` 易变辅助文件、缺失文件的 `statSync`、`prepare` 泛型元数、
`queryByText` 断言、`PROJECT_LOCK_FILE` 从 `lock.ts` 导入）。`m9Flow.test.ts` 在实现完成后编写，
首次运行即 GREEN（3 tests / 约 0.5s），未修改生产代码。

覆盖场景：

1. **备份生命周期**：导入 2 章手稿项目 `星海`（`chapterCount=2`、`wordCount=TOTAL`）→ 打开生成
   `daily` 快照（`schemaVersion=8`、`exists`、大小/文件名/时间来自注入时钟）→ 保存文风档案
   `初始风格` → 推进时钟创建手动备份（行 `path`/`created_at` 匹配；备份库可打开并含 2 章 canon
   正文与 `初始风格`）→ 改动为 `改动后风格` → `close()` 生成 `auto_close`、同日重开生成
   `auto_open`（列表顺序 `auto_open/auto_close/manual/daily`）→ 活动状态下 `restoreBackup`
   恢复手动备份：文风回退 `初始风格`、章节 2 章、摘要计数同步（`chapter_count=2`、
   `word_count=TOTAL`、`schema_version=8`）、项目保持 active、备份行数不变；`setBackupRetention(2)`
   持久化 `app_settings.value_json='2'` → 再手动备份触发清理：仅保留最新 2 行（`manual`/
   `auto_open`）、旧 `daily`/`manual` 文件删除、`backups/` 恰有 2 个 `.db`；插入损坏备份行后
   `restoreBackup` 以 `INVALID_INPUT('备份数据库无效')` 拒绝且活动项目仍可读 `初始风格`；
   `deleteBackup` 删除文件与行、重复删除 `NOT_FOUND('备份不存在')`；推进到次日关闭/重开后生成
   新 `daily`（跨日去重与保留清理后仍保留 1 条 `daily`）。
2. **项目压缩包导出与导入往返**：活动手稿项目 `星海` 保存文风 `原始风格`（已提交 WAL）并写入
   `assets/cover.txt`、`notes.txt`、`backups/old.db`、`exports/snap/x.md`、`.restore-temp.db`、
   `project.lock` → `exportArchive` 输出 `<净化书名>-<id 前 8 位>.zip`（`sizeBytes` 与文件大小
   一致）；`readZip` 断言条目含 `project.json`（首）、`project.db`（次）、`assets/cover.txt`、
   `notes.txt`，不含锁/备份/导出/`.restore-*`；源清单与笔记哈希不变；快照 `project.db` 含源
   `project id`/`星海`/`原始风格` 与两章 canon 正文（含 WAL 写入）→ 全新工作区 + 新 `library.db`
   `importArchive`（路径带首尾空白）：新 id ≠ 源、书名/类型/计数保留、文件夹位于新工作区并等于
   `makeProjectFolderName`、新书库 1 行；导入文件夹无 `project.lock`、含 `assets/cover.txt` 与
   `notes.txt`、清单/DB `projectId`/`title` 已改写、DB 含两章 canon 正文与 `原始风格`；
   `open` 后蓝图 `approved=true`、章节 2 章；再次导入得第二个独立项目（书库 2 行，压缩包哈希
   不变）；随后无效 `.tar` 扩展名、非 zip 字节、缺 `project.json`、缺 `project.db`、损坏 DB、
   schema 999（`SCHEMA_TOO_NEW` 精确文案含 999）与不安全路径（`../evil`）逐项以 typed 错误拒绝，
   书库计数与工作区列表保持不变且无 `.archive-import-*` 残留。
3. **IPC 端到端**：真实 `createIpcHandlers`（真实 registry/library、`AiSettingsService`、
   `UsageRepository`、`ExportRecordRepository`、注入 `pickPath`）打开导入的手稿项目 →
   `style:save('初始风格')`（构建/缓存 runtime）→ `backups:create` 返回 `manual` 在前的列表
   （`retention=5`）→ `style:save('改动后风格')` → `backups:restore` 恢复手动备份成功 →
   `style:get` 返回 `初始风格`、`chapters:list` 返回 2 章（证明 handler `discardRuntime` 后
   runtime 在恢复后的数据库上重建）→ `backups:setRetention(3)` 成功、`0` 返回通用
   `INVALID_INPUT('输入参数无效')` → `projects:exportArchive`（带空白目录）成功且文件存在 →
   `app:pickPath({kind:'archive'})` 到达注入 picker 并返回导出的压缩包 → `projects:importArchive`
   成功新增项目（`projects:list` 2 项）→ 未知 `backupId` 的 `backups:restore`/`backups:delete`
   均返回 `NOT_FOUND('备份不存在')` → `backups:delete` 删除 `daily` 后列表不再含该 id →
   空白 `destinationDir`/空 `backupId` 返回通用 `INVALID_INPUT` → `projects:close` 后
   `backups:list` 与 `projects:exportArchive` 返回 `NO_ACTIVE_PROJECT('请先打开一个项目')`。

## M9 范围与限制

- **已实现（M9）**：ZIP 读取器（无依赖、strict 校验）；项目压缩包 `.zip` 导出（WAL 一致
  `VACUUM INTO` 快照、排除根锁/备份/导出/临时文件、原子落盘、冲突后缀）与导入（暂存解压、
  跳过根锁、复用文件夹克隆管线得新项目 id、严格错误与清理）；备份生命周期（列表/创建/恢复/
  删除、保留数量 1–50 持久化 `app_settings.backup_retention` 默认 5、每次备份后清理、按项目
  隔离、仅清理/删除 `backups/` 目录内文件）；自动快照（迁移前严格、每日首次打开 `daily`、
  其余打开 `auto_open`、关闭 `auto_close`，内部关闭/恢复重开跳过）；7 个 IPC 通道（63→70）、
  `pickPath` 的 `archive` 类型、UI API 客户端与 mock 工厂；`BackupPage`（章节工作室 rail“备份”）
  与导入页“导入项目压缩包”标签页；`formatDateTime`/`formatFileSize`；IPC 恢复的
  `assertNoActiveJob` 与 runtime 刷新。
- **Schema 与依赖**：无 schema 迁移、无新依赖；`project.db` 保持 v8、`library.db` 保持 v3；
  复用既有 `backups` 表与 `app_settings`；更高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开/导入。
  `BACKUP_REASONS`/`BackupReason` 移至 core 枚举并由 `librarySchema.ts` re-export，保持既有
  导入路径可用。
- **限制**：ZIP 仅支持 stored/deflate、非加密、非 Zip64/分卷与 UTF-8 文件名；默认上限
  10,000 条目、单条 256 MiB、累计/导入文件 512 MiB。项目压缩包是整项目克隆而非 Canon 快照，
  不写导出账本、不进入 `exports/`；导出不含 `backups/`、`exports/`、`project.lock`；导入时
  根 `project.lock` 条目被忽略，其余安全路径（含 `backups/`/`exports/` 若存在）随项目复制。
  自动备份只在迁移前失败时中止打开，`daily`/`auto_open`/`auto_close` 失败静默忽略；`daily`
  只在当天首次打开时创建，没有独立于打开的后台定时任务；没有备份锁定/置顶，保留清理按全部
  原因的最新 N 份执行；`setBackupRetention` 不立即清理。恢复不自动创建预恢复快照、不恢复
  `project.json`/书库名称，仅在当前活动项目内保持其打开；`backups:restore` 在存在本进程存活
  任务时以 `JOB_RUNNING` 拒绝。回收站项目的备份行保留但路径随迁移失效。压缩包导出/导入为
  同步内存操作，超大项目占用内存与事件循环。
- **M10+ 推迟**：PDF 导出与字体嵌入；导入时 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/置顶、
  自动备份开关、每 K 天保留策略、独立后台定时备份；预恢复自动快照与恢复审计；ZIP 加密/分卷/
  其它压缩算法；项目压缩包增量/断点导入；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与
  递归依赖传递闭包；货币成本估算/预算/强制限额；批量收件箱动作与导出取消；自动 L2 触发；
  新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商管理；故事医生
  批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- 详见 `README.md` 的“M9 范围与限制”与 `docs/02-data-model.md` §4.16。

## 裁定要点（R1–R6）

- **R1**：M9 不新增 schema 迁移与依赖；直接复用既有 `backups` 表（库 v3）与 `app_settings`
  键 `backup_retention`；`BACKUP_REASONS`/`BackupReason` 上移至 core 供 schema 复用。
- **R2**：ZIP 读取只信任中央目录，支持 stored/deflate 与 data-descriptor；默认限额
  10,000 条目 / 单条 256 MiB / 累计 512 MiB；`zipReader` 抛出细分文案，`importArchive` 将所有
  读取失败统一为 `INVALID_INPUT('项目压缩包无效')`。代价：加密、分卷、Zip64 与非 UTF-8 文件名
  压缩包不支持。
- **R3**：项目压缩包导出为只读快照（`VACUUM INTO` + 清单精确字节 + 其余文件排序，根目录排除
  锁/备份/导出/运行时临时文件，名字冲突追加 `-1`、`-2`…，临时文件+重命名）；导入解压到
  `.archive-import-<uuid>` 并复用 `cloneProjectFolder` 克隆为新 id，暂存/目标/书库行失败
  全部清理；源文件与压缩包始终不变。
- **R4**：自动快照策略——`pre_migration` 严格（失败中止打开，数据库保持旧 schema）；其余
  `daily`（每日 UTC 首次打开）优先于 `auto_open`、`auto_close` 与所有自动备份失败均
  best-effort；删除/丢弃/恢复内部关闭与恢复重开不触发自动备份；保留清理在每次成功手动或自动
  备份后执行，`setBackupRetention` 仅校验并持久化。代价：无独立定时后台备份与锁定保护。
- **R5**：恢复在项目内临时副本上完成校验/迁移（`journal_mode=DELETE`、`applyProjectMigrations`、
  `project.id` 匹配）后才操作原库；旧库及 `-wal`/`-shm`/`-journal` 重命名为 `.restore-old-*`
  以丢弃旧 WAL，重命名失败回滚旧文件；成功后同步 `schema_version` 与计数、活动项目跳过自动
  备份重开。IPC 层要求活动项目且备份属于活动项目并 `assertNoActiveJob`，恢复后丢弃 runtime。
  代价：无预恢复快照与恢复审计。
- **R6**：`PickPathKind` 增加 `'archive'`（Electron `openFile` + `.zip` 过滤器），IPC 63→70；
  `BackupPage` 采用内联二次确认与独立错误/成功状态，`ImportPage` 三标签页互不干扰；不引入新
  UI 依赖。
- **执行说明**：Task 1–7 按计划顺序执行；IPC 通道契约（原计划 Task 2）随 Task 5 的 handlers/
  API/mock 一起提交，以保持每个提交可编译且门禁通过；期间无控制器裁定外的范围变更。

## 手动冒烟说明

Task 7 未执行 Electron 手动冒烟：按计划不启动 Electron，且当前环境没有真实 provider/key；
M9 备份/恢复与项目压缩包本身不依赖 AI provider。行为由自动化测试与构建覆盖：`npm test` 共
86 files / 1610 tests（core 5/163；server 62/1054，含 `m9Flow.test.ts` 3 个端到端场景、
`zipReader` 20、`registry` 52、`handlers` 87；ui 19/393，含 `BackupPage.test.tsx` 14、
`ImportPage.test.tsx` 24、`App.test.tsx` 14、`StudioPage.test.tsx` 33、`api.test.ts` 73、
`format.test.ts` 4），`npm run typecheck`、`npm run lint` 与 `npm run build`（main / preload /
renderer）均通过。需要真实桌面验证时可按 README“手动冒烟（Electron）”步骤 25–27 执行备份
列表/创建/恢复/删除/保留策略与 `文件缺失` 状态、导出项目压缩包与排除项检查、以及导入项目
压缩包标签页的成功/失败路径；完成后按步骤 28 执行 `npm rebuild better-sqlite3` 恢复系统 Node
ABI 再跑全部门禁。
