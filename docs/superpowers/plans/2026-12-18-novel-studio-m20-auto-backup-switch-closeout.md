# Novel Studio M20 收尾记录（2026-12-18）

> 范围：M20 自动备份开关（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m20-auto-backup-switch.md`）。
> 基线 `a7f9a7a`（master，M19 收尾，本地领先 origin 26 个提交）；分支 `feat/m20-auto-backup-switch`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1913 个测试全部通过（core 5 files / 194 tests；server 77 / 1222；ui 21 / 497；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M19 基线（103 files / 1905 tests：core 192 / server 1220 / ui 493）增加 8 个测试：
core +2；server +2（`registry.test.ts` +1、`handlers.test.ts` 101→102）；ui +4（`BackupPage.test.tsx`
16→18、`api.test.ts` +2）。无新增测试文件；`project.db` 保持 v8、`library.db` 保持 v4；IPC 88 → 90；
无新依赖。

## 提交要点（基线 `a7f9a7a` → 本收尾记录提交前）

- `docs: add M20 automatic backup switch plan`：计划文档（5 个任务、Global Constraints）。
- `feat(core): add automatic backup switch contracts and channels`：`BackupAutoBackupView`、
  `SetBackupAutoBackupInput`、对应严格 schema（布尔）与 `backups:getAutoBackup` /
  `backups:setAutoBackup` 通道（IPC 88 → 90）；core 测试 +2、通道计数更新。
- `feat(server): gate automatic backups behind a persisted switch`：`registry.ts` 新增
  `BACKUP_AUTO_SETTING_KEY = 'backup.autoEnabled'`、`BACKUP_AUTO_INVALID_MESSAGE =
  '自动备份设置无效'`、`getBackupAutoBackup`（缺失/损坏回退 true）、`setBackupAutoBackup`
  （非布尔 `INVALID_INPUT`，upsert 持久化）；`openProject` 的 `daily`/`auto_open` 与
  `closeActive(true)` 的 `auto_close` 受开关门禁，`pre_migration`、手动备份、`pre_restore`
  快照不受影响；`registry.test.ts` +1。
- `feat(server): expose automatic backup switch IPC channels`：`ProjectRegistryLike` 扩展、
  `handlers.ts` 新增两处理（活动项目门禁、返回 `{ autoBackup }`）；`handlers.test.ts`
  101→102（读写、非法载荷、无活动项目、90 通道计数）与 Fake 注册表方法。
- `feat(ui): toggle automatic backups from the backup page`：`api.ts` 新增 `backups.getAutoBackup`
  / `setAutoBackup`；`mockApi.ts` 默认与覆盖；`BackupPage.tsx` 并行载入开关，新增 `启用自动备份`
  复选框、`保存自动备份设置`/`保存中…`、`自动备份设置已保存`、`保存失败` 告警与 `anyBusy`
  纳入保存中；`app.css` 新增 `.backup-checkbox`；`api.test.ts` +2、`BackupPage.test.tsx` 16→18。
- `test: align M20 automatic backup switch docs`（本批提交）：更新 `README.md`（阶段说明、简介、
  手动冒烟步骤 47–48 与退出步骤顺延为 49、新增“M20 范围与限制”、M19 推迟列表标注、设计与技术栈
  M1–M20）、`docs/02-data-model.md`（新增 §4.27 并标注 §4.26 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先加 core schema/通道测试（RED：通道数 88、schema 未导出），实现后 core 194 项 GREEN。
- Task 2：先在 `registry.test.ts` 追加自动备份开关用例（RED：`getBackupAutoBackup` 不存在），实现
  后 registry 56 项 GREEN（首次补丁锚点注释不匹配导致脚本中止未写入，修正锚点后通过）。
- Task 3：先加 `handlers.test.ts` 用例与 Fake 方法（RED：处理器不存在、通道数不匹配），实现后
  102 项 GREEN。
- Task 4：先加 `BackupPage.test.tsx` 2 个用例与 `api.test.ts` 2 个调用断言（RED 4 项），实现
  `api`/`mockApi`/`BackupPage`/CSS 后 111 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 103 files / 1913 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M20 行为由 `registry.test.ts`（真实文件系统：开关持久化、打开/关闭门禁、手动/`pre_restore`/
`pre_migration` 仍生效、重新开启、损坏值回退）、`handlers.test.ts`（IPC 门禁与 schema）、
`BackupPage.test.tsx`（界面交互与忙碌/错误状态）、`api.test.ts` 与完整套件、typecheck/lint/build
覆盖。手动冒烟见 `README.md` 步骤 47–48；本环境未执行 Electron 人工冒烟（不启动 Electron、无真实
provider/key）。

## M20 范围与限制

- **已实现（M20）**：自动备份总开关（默认开启）：`backup.autoEnabled` 持久化、
  `getBackupAutoBackup`/`setBackupAutoBackup`、打开/关闭/每日自动备份门禁（`pre_migration`、
  手动备份、`pre_restore` 快照不受影响）、IPC `backups:getAutoBackup`/`backups:setAutoBackup`
  （IPC 88 → 90）、备份页 `启用自动备份` 复选框与 `保存自动备份设置`。
- **限制**：库级全局开关不按项目覆盖；不删除已有自动备份；不提供独立后台定时备份、K 天保留、
  恢复审计或时间窗口；开关在下一次打开/关闭时生效。
- **M21+ 推迟**：独立后台定时备份、按项目覆盖开关、每 K 天保留策略、恢复审计；跨服务商故障
  切换/降级、按功能重试策略、`Retry-After`/抖动、重试指标与告警；故事医生批量动作、评测
  harness、规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与
  提案、分块重新生成、实体类型/别名编辑与合并；自动模型路由、按功能/按项目选择不同服务商、
  L1 上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本
  告警/报表；字体子集化与字体/版式设置、封面/插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI
  抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩
  算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/转候选与批量撤销、导出
  取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M20 范围与限制”与 `docs/02-data-model.md` §4.27。
