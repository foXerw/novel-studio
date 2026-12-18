# Novel Studio M22 收尾记录（2026-12-18）

> 范围：M22 恢复审计记录（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m22-restore-audit.md`）。
> 基线 `2ab45f2`（master，M21 收尾，已推送至 origin）；分支 `feat/m22-restore-audit`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1929 个测试全部通过（core 5 files / 196 tests；server 77 / 1232；ui 21 / 501；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M21 基线（103 files / 1920 tests：core 194 / server 1229 / ui 497）增加 9 个测试：
core +2；server +3（`librarySchema.test.ts` 11→12、`registry.test.ts` +1、`handlers.test.ts`
102→103）；ui +4（`BackupPage.test.tsx` 18→21、`api.test.ts` +1）。无新增测试文件；`project.db`
保持 v8、`library.db` v4 → v5；IPC 90 → 91；无新依赖。

## 提交要点（基线 `2ab45f2` → 本收尾记录提交前）

- `docs: add M22 restore audit plan`：计划文档（6 个任务、Global Constraints）。
- `feat(core): add restore audit contracts and channel`：`RestoreAuditView`、
  `RestoreAuditViewSchema`（严格，`backupReason` 复用 `BackupReasonSchema`）、
  `backups:listRestoreAudit` 通道（IPC 90 → 91）；core 测试 +2、通道计数更新。
- `feat(server): add library migration v5 for restore audit`：新增
  `005_restore_audit.sql`（建表 + CHECK + FK 级联 + 索引）、注册 `libraryMigrations` v5、
  `librarySchema.restoreAudit` 镜像；`librarySchema.test.ts` 迁移列表/版本行/未来版本 6/v2 升级断言
  更新并新增 v5 表测试；`m4Flow`–`m8Flow` 的 library 版本断言 4 → 5。
- `feat(server): record and list restore audit rows`：`registry.ts` `RestoreAuditDbRow`、
  `restoreBackup` 查回快照行 id 并在替换与摘要同步成功后写入审计、`listRestoreAudit`（最多 20 条，
  `requireProject` 门禁）、私有 `recordRestoreAudit`；`registry.test.ts` +1。
- `feat(server): expose restore audit IPC channel`：`ProjectRegistryLike.listRestoreAudit`、
  `handlers.ts` `backups:listRestoreAudit`（活动项目门禁，`z.array(RestoreAuditViewSchema)` 输出）；
  `handlers.test.ts` 102→103（含 91 通道计数）与 Fake 注册表方法。
- `feat(ui): show restore audit history on the backup page`：`api.ts` 新增
  `backups.listRestoreAudit`；`mockApi.ts` 默认 `[]` 与覆盖；`BackupPage.tsx` 初始与恢复后并行
  载入/刷新审计，“恢复记录”卡片（原因标签、快照徽标、恢复时间、文件名、空态）；
  `api.test.ts` +1、`BackupPage.test.tsx` 18→21（+3）。
- `test: align M22 restore audit docs`（本批提交）：修正 `registry.test.ts` 一处 `prepare` 参数
  元组（typecheck 发现）；更新 `README.md`（阶段说明、简介、手动冒烟步骤 49 与退出步骤顺延为 50、
  新增“M22 范围与限制”、M21 推迟列表标注、设计与技术栈 M1–M22）、`docs/02-data-model.md`
  （新增 §4.29 并标注 §4.28 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先加 core 契约测试（RED：通道数 90、schema 未导出），实现后 core 196 项 GREEN。
- Task 2：先更新/新增 `librarySchema.test.ts`（RED 5 项），实现 v5 迁移与 Drizzle 镜像后 12 项
  GREEN；同步更新 `m4Flow`–`m8Flow` 版本断言。
- Task 3：先在 `registry.test.ts` 追加审计用例（RED：`listRestoreAudit` 不存在），实现后 registry
  57 项 GREEN。
- Task 4：先加 `handlers.test.ts` 用例与 Fake 方法（RED：处理器不存在、通道数不匹配），实现后
  103 项 GREEN。
- Task 5：先加 `BackupPage.test.tsx` 3 个用例与 `api.test.ts` 1 项（RED 4 项），实现后 115 项 GREEN。
- 运行根级门禁：typecheck 首次发现 registry 测试 `prepare` 泛型元组少一个参数，修正后 typecheck
  0 错误、测试 103 files / 1929 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M22 行为由 `librarySchema.test.ts`（真实 v5 表结构、CHECK/FK/级联、Drizzle 镜像）、
`registry.test.ts`（真实文件系统恢复：成功写入与快照 id 关联、失败不写、删除备份保留历史、最新
在前、项目门禁）、`handlers.test.ts`（IPC 门禁与 schema）、`BackupPage.test.tsx`（空态、条目
渲染、恢复后刷新）、`api.test.ts` 与完整套件、typecheck/lint/build 覆盖。手动冒烟见
`README.md` 步骤 49；本环境未执行 Electron 人工冒烟（不启动 Electron、无真实 provider/key）。

## M22 范围与限制

- **已实现（M22）**：library v5 `restore_audit` 表；成功恢复后写入被恢复备份元数据、恢复前快照 id
  与恢复时间；`listRestoreAudit`（最新 20 条、最新在前）与 `backups:listRestoreAudit`（IPC 91）；
  备份页“恢复记录”卡片与恢复后刷新。
- **限制**：仅记录成功恢复（无失败原因/操作者/迁移版本/旧库摘要）；最多 20 条、无分页/清理/
  导出；回收站项目不返回审计；无恢复后撤销按钮；不提供后台定时备份/K 天保留。
- **M23+ 推迟**：失败尝试/操作者/迁移版本审计、分页/清理/导出、恢复后撤销；独立后台定时备份、
  按项目覆盖自动备份开关、每 K 天保留策略；L1 裁剪明细持久化与展示、预算配置项、精确 tokenizer；
  跨服务商故障切换/降级、按功能重试策略、`Retry-After`/抖动、重试指标与告警；故事医生批量动作、
  评测 harness、规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更
  影响与提案、分块重新生成、实体类型/别名编辑与合并；自动模型路由、按功能/按项目选择不同服务商、
  调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；字体子集化与
  字体/版式设置、封面/插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成、DOCX
  内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM
  语义影响与递归依赖闭包；批量收件箱例外/修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体
  抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M22 范围与限制”与 `docs/02-data-model.md` §4.29。
