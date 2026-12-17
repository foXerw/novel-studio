# Novel Studio M18 收尾记录（2026-12-18）

> 范围：M18 备份锁定与恢复前自动快照（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m18-backup-protection.md`）。
> 基线 `6989c64`（master，M17 收尾，本地领先 origin 14 个提交）；分支 `feat/m18-backup-protection`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 101 个测试文件、1883 个测试全部通过（core 5 files / 190 tests；server 75 / 1204；ui 21 / 489；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M17 基线（101 files / 1873 tests：core 188 / server 1199 / ui 486）增加 10 个测试
（core +2、server +5、ui +3）：`schemas.test.ts` +2、`librarySchema.test.ts` 10→11、`handlers.test.ts`
100、`registry.test.ts` +3、`api.test.ts` +1、`BackupPage.test.tsx` 14→16；无新增测试文件。
`library.db` v3 → v4；`project.db` 保持 v8；IPC 85 → 86；无新依赖。

## 提交要点（基线 `6989c64` → 本收尾记录提交前）

- `docs: add M18 backup protection plan`：计划文档（5 个任务、Global Constraints、Self-Review）。
- `feat(core): add backup pin and pre-restore contracts and channel`：`BACKUP_REASONS` 追加
  `'pre_restore'`；`BackupView.pinned`；`SetBackupPinnedInput`/`SetBackupPinnedInputSchema`；
  `backups:setPinned` 通道（IPC 85 → 86）；`schemas.test.ts`、`ipc.test.ts` 更新。
- `feat(server): add library migration v4 for backup pin and pre-restore reason`：新增
  `004_backup_pin_pre_restore.sql`（重建 `backups`：`pinned INTEGER NOT NULL DEFAULT 0 CHECK
  (pinned IN (0, 1))`、reason CHECK 加入 `pre_restore`、既有行 `pinned = 0`）；`libraryMigrations.ts`
  注册 v4；`librarySchema.ts` 新增 `pinned`；`librarySchema.test.ts` 迁移列表/版本断言更新并新增
  v3→v4 升级测试（列顺序、旧行保留、默认值、CHECK、级联删除）。
- `feat(server): pin backups against pruning and snapshot before restore`：
  - `registry.ts`：`BackupDbRow`/`toBackupView` 映射 `pinned`；`setBackupPinned`（未知 id →
    `NOT_FOUND('备份不存在')`）；`pruneBackups` 仅对未锁定行应用保留数量（锁定行永不清理、不计入
    保留数量）；`restoreBackup` 在目标校验通过后、替换当前数据库前创建 `pre_restore` 快照并清理，
    失败抛 `INTERNAL('恢复前自动备份失败，已取消恢复')`。
  - `handlers.ts`：`ProjectRegistryLike.setBackupPinned` 与 `backups:setPinned` 处理器（活动项目
    门禁、归属校验、非法载荷 `INVALID_INPUT`、返回刷新列表）。
  - 测试：`registry.test.ts` +3（锁定/解锁/保留/手动删除、恢复前快照可撤销、快照失败中止恢复）并
    更新既有恢复计数断言；`handlers.test.ts` 99→100（正常/非法/越权/无活动项目/86 通道）；
    `m9Flow.test.ts` 更新恢复后 `pre_restore` 列表与保留期望；`m4Flow`–`m8Flow` 的 `library.db`
    版本断言 3 → 4。
- `feat(ui): show backup pin control and pre-restore snapshots`：`api.ts` 新增
  `backups.setPinned`；`mockApi.ts` `makeBackupView` 默认 `pinned: false` 与 `setPinned` 覆盖/默认；
  `BackupPage.tsx` 新增 `恢复前备份` 标签、`已锁定` Badge、`锁定`/`解锁` 切换（`aria-pressed`、忙碌
  与文件缺失禁用、`已锁定备份`/`已取消锁定备份` 提示、`操作失败` 告警）、恢复确认与提示文案更新；
  `api.test.ts` +1、`BackupPage.test.tsx` 14→16（+2）。
- `test: align M18 backup protection docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟
  步骤 43–44 与退出步骤顺延为 45、新增“M18 范围与限制”、M17 推迟列表标注、设计与技术栈 M1–M18）、
  `docs/02-data-model.md`（新增 §4.25 并标注 §4.24 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先加 core 契约测试，RED 为 `BACKUP_REASONS` 少一项、`BackupViewSchema` 不接受 `pinned`、
  `SetBackupPinnedInputSchema` 未导出、通道数 85；实现后 core 190 项 GREEN（期间把 `backupId`
  空格用例按既有 `BackupIdInput` 的 `z.string().min(1)` 语义从测试中移除）。
- Task 2：先更新/新增 `librarySchema.test.ts`（迁移长度、版本行、未来版本 5 拒绝、v3→v4 升级），RED
  5 项；实现迁移 SQL 与注册后 GREEN 11 项（修正一处测试 SQL 占位符数）。
- Task 3：先写 registry 3 个新用例并更新既有恢复计数、m9Flow 恢复/保留期望，RED 6 项；实现后
  m9Flow 与 registry 58 项 GREEN（修正测试中两处预期：解锁后所有备份都未锁定故只剩最新一份；
  失败用例中 `close()` 还会生成 `auto_close` 备份）。随后写 handlers 测试 RED 3 项，实现处理器后
  100 项 GREEN；全 server 测试首次发现 `m8Flow` 4 处 `library` 版本 3 断言，更新为 4 后 75 files /
  1204 tests 全通过。
- Task 4：先更新 `BackupPage.test.tsx` 确认文案/缺失文件禁用断言并新增 2 个用例、`api.test.ts` 新增
  1 项，RED 5 项；实现 `api`/`mockApi`/`BackupPage` 后 105 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 101 files / 1883 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M18 行为由 `librarySchema.test.ts`（真实 v3 库文件升级与约束）、`registry.test.ts`（锁定与保留清理、
手动删除、恢复前快照与撤销、快照失败中止）、`m9Flow.test.ts`（真实文件系统备份/恢复生命周期更新）、
`handlers.test.ts`（IPC 门禁与错误映射）、`BackupPage.test.tsx`（界面交互）与完整套件、typecheck/
lint/build 覆盖。手动冒烟见 `README.md` 步骤 43–44；本环境未执行 Electron 人工冒烟（不启动
Electron、无真实 provider/key）。

## M18 范围与限制

- **已实现（M18）**：备份锁定（`pinned` 列、`backups:setPinned`、`pruneBackups` 跳过锁定行、界面
  `已锁定`/`锁定`/`解锁`）与恢复前自动快照（`pre_restore` 备份原因、`restoreBackup` 校验后替换前
  创建快照并清理、失败中止恢复且不触碰当前数据、可通过恢复该快照撤销）。
- **限制**：锁定只防自动清理，不阻止手动删除/恢复、不额外复制文件；锁定状态在 `library.db`，
  不在备份 `.db` 文件内；`pre_restore` 快照共用保留数量，保留数量很小时可能被后续创建清理；源
  `project.db` 缺失/损坏或磁盘不可写会中止恢复；无恢复审计日志/撤销按钮/后台定时备份/自动备份
  开关/K 天保留/备份备注。
- **M19+ 推迟**：独立后台定时备份、自动备份开关与 K 天保留策略、恢复审计；故事医生批量动作、
  评测 harness、规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更
  影响与提案、分块重新生成、实体类型/别名编辑与合并；自动模型路由、服务商级故障切换/重试/降级、
  按功能/按项目选择不同服务商、L1 上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、
  价格档位预设/自动拉取、成本告警/报表；字体子集化与字体/版式设置、封面/插图/目录页/书签/
  页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf`
  转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/
  修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData
  路径迁移/清理。
- 详见 `README.md` 的“M18 范围与限制”与 `docs/02-data-model.md` §4.25。
