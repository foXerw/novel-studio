# Novel Studio M29 收尾记录（2026-12-18）

> 范围：M29 规划结构编辑（新增/删除节点、同级排序、beats 与状态）
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m29-plan-structure-editing.md`）。
> 基线 `1f7b589`（master，M28 收尾，与 origin 同步）；分支 `feat/m29-plan-structure-editing`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、1993 个测试全部通过（core 5 files / 201 tests；server 79 / 1269；ui 21 / 523；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M28 基线（104 files / 1965 tests：core 201 / server 1252 / ui 512）增加 1 个文件、28 个测试：
core 不变（channel 计数断言仍为同一测试内更新）；server +17（`blueprintRepository.test.ts` +14、
`handlers.test.ts` +2、新增 `integration/m29Flow.test.ts` +1）；ui +11（`api.test.ts` +3、
`BlueprintPage.test.tsx` +8）。`project.db` 保持 v8、`library.db` 保持 v5；IPC 95 → 98；无新依赖。

## 提交要点（基线 `1f7b589` → 本收尾记录提交前）

- `docs: add M29 plan structure editing plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add plan structure editing channels and patch fields`：`IpcChannels` 新增
  `blueprint:addPlanItem` / `blueprint:deletePlanItem` / `blueprint:movePlanItem`，`blueprint:updatePlanItem`
  补丁扩展 `beats?: string[]` 与 `status?: PlanItemStatus`；`ipc.test.ts` 通道计数 95 → 98。
- `feat(server): add plan structure editing to BlueprintRepository`：`updatePlanItem` 扩展 beats/status
  与 `approvedAt` 维护；新增 `addPlanItem`（层级校验、未知父/空标题错误、同级尾部追加、`proposed`/`user`）、
  `deletePlanItem`（外键级联删除子树与 `plan_revisions`、同级重排）、`movePlanItem`（相邻交换、边界无操作、
  同级重排）与公共 `assertPlanEditable` / `planSiblings`；`blueprintRepository.test.ts` +14。
- `feat(server): expose plan structure editing over IPC`：`handlers.ts` 新增严格 Zod 输入 schema
  （`PlanItemBeatsSchema` 等）与三个处理器，`PlanItemPatchSchema` 扩展 beats/status；`handlers.test.ts`
  通道计数 95 → 98 并 +2；新增 `integration/m29Flow.test.ts` 端到端流程（新增卷/章节、重排、beats/status、
  删除、重新批准并物化后锁定）。
- `feat(ui): edit plan structure, beats, and status on the blueprint page`：`api.ts` 三方法 + 接口；
  `mockApi.ts` 默认实现与 `MockBlueprintOverrides`；`PlanTree.tsx` 重构为共享 `PlanItemForm`（节拍
  textarea、状态 select、本地校验、Esc 取消）并新增添加按钮、上移/下移（首末禁用）、内联确认删除；
  `BlueprintPage.tsx` 接入 `addPlanItem`/`deletePlanItem`/`movePlanItem` 与对应失败告警；`app.css`
  新增 `.plan-tree-toolbar` / `.plan-node-add` / `.plan-delete-confirm`；`BlueprintPage.test.tsx` +8
  并更新既有编辑载荷与批准后禁用断言；`api.test.ts` +3。
- `test: align M29 plan structure editing docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟
  步骤 55 与退出步骤顺延为 56、新增“M29 范围与限制”、M27/M28 推迟列表标注、设计与技术栈 M1–M29）、
  `docs/02-data-model.md`（新增 §4.36 并标注 §4.35 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core `ipc.test.ts` 报 95≠98 后实现转 GREEN；server
  `blueprintRepository.test.ts` 报 `addPlanItem is not a function` 等后实现转 GREEN；`handlers.test.ts`
  报通道不匹配与缺少处理函数后实现转 GREEN；UI `api.test.ts` 报方法不存在、`BlueprintPage.test.tsx`
  报按钮/标签缺失后实现转 GREEN。
- 过程中修正：`MockBlueprintOverrides` 未同步新方法导致 UI typecheck 失败，补齐后 0 错误；`movePlanItem`
  初版存在重复查询，实现后清理为单次查询并通过全量测试。

## 范围之外 / 推迟

- 仅同级上移/下移，不支持跨父节点移动或拖拽；批准锁定仅在界面层（服务端在物化前仍允许，与 M16 一致）；
  `arc_id`/`volume_id` 列仍不写入；无撤销/重做、复制或批量操作。
- 其余推迟项同 README “M29 范围与限制 / M30+ 推迟”与 `docs/02-data-model.md` §4.36。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M29 行为由仓储/处理器/集成流/界面
  测试与完整套件、构建覆盖。手动冒烟步骤见 `README.md` 步骤 55。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
