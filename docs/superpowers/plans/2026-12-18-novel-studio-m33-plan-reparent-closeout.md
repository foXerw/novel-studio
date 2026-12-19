# Novel Studio M33 收尾记录（2026-12-18）

> 范围：M33 规划跨父节点移动
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m33-plan-reparent.md`）。
> 基线 `655aa6c`（master，M32 收尾，与 origin 同步）；分支 `feat/m33-plan-reparent`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2033 个测试全部通过（core 5 files / 204 tests；server 79 / 1292；ui 21 / 537；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M32 基线（105 files / 2022 tests：core 204 / server 1285 / ui 533）增加 11 个测试：
core 不变（通道计数断言更新为 100）；server +7（`blueprintRepository.test.ts` +6、`handlers.test.ts` +1）；
ui +4（`api.test.ts` +1、`BlueprintPage.test.tsx` +3）。无新增测试文件；`project.db` 保持 v9、`library.db`
保持 v5；IPC 99 → 100；无新依赖。

## 提交要点（基线 `655aa6c` → 本收尾记录提交前）

- `docs: add M33 plan reparent plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add plan reparent channel`：`IpcChannels.blueprintReparentPlanItem = 'blueprint:reparentPlanItem'`
  与契约 `[{ id: string; parentId: string | null }, BlueprintView]`；`ipc.test.ts` 通道计数 99 → 100。
- `feat(server): support moving plan nodes across parents`：`BlueprintRepository.reparentPlanItem`（物化守卫、
  未知节点/父节点、同父无操作、层级校验 `isValidPlanChild`、`isSelfOrDescendant` 环检测、单事务移动并追加到目标
  末尾 + 原同级重排）；`handlers.ts` 新增严格 `ReparentPlanItemInput` 与处理器；`blueprintRepository.test.ts` +6、
  `handlers.test.ts` 通道计数 99 → 100 并 +1。
- `feat(ui): move plan nodes across parents on the blueprint page`：`api.ts` 新方法；`mockApi.ts` 默认与覆盖类型；
  `PlanTree.tsx` 新增 `orderedPlanItems`/`reparentCandidatesFor`、`移动` 按钮与内联 `移动规划` 表单（`新的父节点`
  下拉、本地空选择校验、Esc、失败保留）；`BlueprintPage.tsx` 接入 `reparentPlanItem` 与 `移动规划失败：…` 告警；
  `BlueprintPage.test.tsx` +3、`api.test.ts` +1。
- `test: align M33 plan reparent docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤 59 与退出
  步骤顺延为 60、新增“M33 范围与限制”、M32 推迟列表标注、设计与技术栈 M1–M33）、
  `docs/02-data-model.md`（新增 §4.40 并标注 §4.39 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core 报 99≠100 后实现转 GREEN；server 仓储报
  `reparentPlanItem is not a function`、处理器报缺少方法后实现转 GREEN；UI `api.test.ts` 报方法不存在、
  `BlueprintPage.test.tsx` 报缺少 `移动规划：…` 按钮后实现转 GREEN。
- 全部既有测试（含 100 通道契约计数、M29 规划结构编辑套件）保持通过。

## 范围之外 / 推迟

- 仅选择新父节点移动，不支持拖拽排序；卷始终位于根层不可移动；无批量移动；批准锁定仅在界面层（物化后服务端
  拒绝）；并发写入以最后一次为准。
- 其余推迟项同 README “M33 范围与限制 / M34+ 推迟”与 `docs/02-data-model.md` §4.40。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M33 行为由仓储/处理器/界面测试与完整套件、
  构建覆盖。手动冒烟步骤见 `README.md` 步骤 59。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
