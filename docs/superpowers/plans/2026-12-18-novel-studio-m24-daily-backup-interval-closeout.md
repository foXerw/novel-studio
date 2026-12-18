# Novel Studio M24 收尾记录（2026-12-18）

> 范围：M24 每日备份间隔（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m24-daily-backup-interval.md`）。
> 基线 `aa2b301`（master，M23 收尾，与 origin 同步）；分支 `feat/m24-daily-backup-interval`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1940 个测试全部通过（core 5 files / 199 tests；server 77 / 1238；ui 21 / 503；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M23 基线（103 files / 1938 tests：core 199 / server 1237 / ui 502）增加 2 个测试：
server +1（`registry.test.ts` 57→58）、ui +1（`BackupPage.test.tsx` 19→20）；core schemas 自动备份
用例与 handlers/UI 既有用例更新为带 `dailyIntervalDays`。无新增测试文件；`project.db` 保持 v8、
`library.db` 保持 v5；IPC 保持 91；无新依赖。

## 提交要点（基线 `aa2b301` → 本收尾记录提交前）

- `docs: add M24 daily backup interval plan`：计划文档（5 个任务、Global Constraints）。
- `feat(core): add daily backup interval to automatic backup settings`：
  `BackupAutoBackupView`/`SetBackupAutoBackupInput` 新增 `dailyIntervalDays`（严格 schema 整数
  1–30），`schemas.test.ts` 自动备份用例更新。
- `feat(server): space daily backups by a configurable UTC day interval`：`registry.ts` 新增
  `BACKUP_DAILY_INTERVAL_SETTING_KEY`/校验消息、`getBackupDailyIntervalDays`、
  `setBackupDailyIntervalDays`、`hasRecentDailyBackup`；`openProject` 按最近 K 个 UTC 自然日判断
  创建 `daily` 或 `auto_open`；`registry.test.ts` +1。
- `feat(server): expose the daily backup interval through the auto-backup IPC`：
  `ProjectRegistryLike` 与 `handlers.ts` 返回/保存组合视图；`handlers.test.ts` 更新自动备份用例
  （组合视图、越界/缺字段/误类型载荷、无活动项目）与 Fake 注册表方法。
- `feat(ui): configure the daily backup interval on the backup page`：`mockApi.ts` 默认值更新；
  `BackupPage.tsx` 新增 `每日备份间隔（天）` 输入与本地校验、与开关一起保存并回填；
  `api.test.ts` 载荷更新、`BackupPage.test.tsx` 19→20（更新开关用例并新增间隔校验用例）。
- `test: align M24 daily backup interval docs`（本批提交）：更新 `README.md`（阶段说明、简介、
  手动冒烟步骤 51 与退出步骤顺延为 52、新增“M24 范围与限制”、M23 推迟列表标注、设计与技术栈
  M1–M24）、`docs/02-data-model.md`（新增 §4.31 并标注 §4.30 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：core 契约与测试同步更新（自动备份 schema 用例扩展为 M20/M24），core 199 项 GREEN。
- Task 2：先在 `registry.test.ts` 追加每日间隔用例（RED：`getBackupDailyIntervalDays` 不存在），
  实现后 58 项 GREEN。
- Task 3：先更新 `handlers.test.ts` 自动备份用例与 Fake 方法（RED：返回缺少字段/拒绝合法载荷），
  实现后 104 项 GREEN。
- Task 4：先更新 `BackupPage.test.tsx` 3 个自动备份用例与 `api.test.ts` 载荷（RED 3 项：缺少
  `每日备份间隔（天）` 输入与保存载荷字段），实现后 116 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 103 files / 1940 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M24 行为由 `registry.test.ts`（真实文件系统：K = 3 时第 1/4 天生成 daily、第 2/3 天仅 auto_open、
手动备份可用、设置持久化/校验/损坏回退）、`handlers.test.ts`（组合视图与 schema 门禁）、
`BackupPage.test.tsx`（载入值、忙碌禁用、本地校验不调用 API、合法保存回填）、core schema 测试与
完整套件、typecheck/lint/build 覆盖。手动冒烟见 `README.md` 步骤 51；本环境未执行 Electron 人工
冒烟（不启动 Electron、无真实 provider/key）。

## M24 范围与限制

- **已实现（M24）**：`backup.dailyIntervalDays`（1–30，默认 1）持久化与校验；打开项目时按最近 K
  个 UTC 自然日判断创建 `daily` 或 `auto_open`；`BackupAutoBackupView`/`SetBackupAutoBackupInput`
  与两个自动备份 IPC 通道扩展 `dailyIntervalDays`（IPC 保持 91）；备份页输入 `每日备份间隔（天）`
  与本地校验并提供说明。
- **限制**：库级全局、UTC 自然日；只控制 `daily` 创建频率，不删除旧备份或改变保留数量；
  `auto_open`/`auto_close` 仍随打开/关闭产生；不提供后台定时备份、按项目覆盖或“保留 K 天”清理。
- **M25+ 推迟**：独立后台定时备份、按项目覆盖自动备份设置、按 K 天保留旧备份、恢复失败尝试/
  操作者/迁移版本审计、分页/清理/导出、恢复后撤销按钮；PDF 字体选择/子集化、纸张尺寸/竖排/
  PDF-A、独立行距、封面/插图/目录页/书签/页眉页脚/PDF 加密、版式偏好持久化；L1 裁剪明细持久化与
  展示（`droppedFor`）、预算配置项、精确 tokenizer；跨服务商故障切换/降级、按功能重试策略、
  `Retry-After`/抖动、重试指标与告警；故事医生批量动作（批量应用/拒绝/取消）、评测 harness、
  规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、分块
  重新生成、实体类型/别名编辑与合并；自动模型路由、按功能/按项目选择不同服务商、调用前成本预估
  与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；导入时 AI 抽取/Bible 生成、
  DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；
  LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/转候选与批量撤销、导出取消；自动 L2 触发；
  新实体抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M24 范围与限制”与 `docs/02-data-model.md` §4.31。
