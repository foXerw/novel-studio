# Novel Studio M30 收尾记录（2026-12-18）

> 范围：M30 故事医生批量应用 / 批量拒绝
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m30-story-doctor-batch.md`）。
> 基线 `df67b42`（master，M29 收尾，与 origin 同步）；分支 `feat/m30-story-doctor-batch`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2011 个测试全部通过（core 5 files / 203 tests；server 79 / 1277；ui 21 / 531；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M29 基线（105 files / 1993 tests：core 201 / server 1269 / ui 523）增加 18 个测试：
core +2（`schemas.test.ts` 新增 `StoryDoctorBatchInputSchema` 合法/非法用例，`ipc.test.ts` 计数断言更新）；
server +8（`storyDoctorRepository.test.ts` +5、`storyDoctorService.test.ts` +2、`handlers.test.ts` +1）；
ui +8（`api.test.ts` +1、`StoryDoctorPage.test.tsx` +7）。无新增测试文件；`project.db` 保持 v8、
`library.db` 保持 v5；IPC 98 → 99；无新依赖。

## 提交要点（基线 `df67b42` → 本收尾记录提交前）

- `docs: add M30 story doctor batch plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add story doctor batch action contract and channel`：`STORY_DOCTOR_BATCH_ACTIONS` /
  `StoryDoctorBatchAction`；`StoryDoctorBatchInput`；`StoryDoctorBatchInputSchema`；通道 `storyDoctor:batch`
  与契约（输入 `StoryDoctorBatchInput`，输出 `StoryDoctorRunSummaryView[]`）；`ipc.test.ts` 通道计数 98 → 99。
- `feat(server): batch apply and reject story doctor runs atomically`：`StoryDoctorRepository` 将单条
  `applyRun`/`rejectRun` 体抽为事务内 `applyRunInTx`/`rejectRunInTx`（接收 `FactOverrideTx` 共享 `now`），
  新增 `applyRuns`/`rejectRuns`（单事务顺序执行、失败整批回滚）；`StoryDoctorService.batch`（保序去重、
  空/缺失/非待处理预校验、委托仓储、返回刷新列表）；`handlers.ts` 注册 `storyDoctor:batch` 并使用 core
  `StoryDoctorBatchInputSchema`；仓储/服务/处理器测试与通道计数更新。
- `feat(ui): batch apply and reject story doctor runs`：`api.ts` 新增 `storyDoctor.batch` 并接通 IPC；
  `mockApi.ts` 默认实现与 `MockStoryDoctorOverrides`；`StoryDoctorPage.tsx` 新增待处理项复选框、批量工具条、
  内联确认、提交中禁用与状态文案、成功刷新列表/清空选择/重取受影响详情、失败告警并保留选择、刷新后
  剔除失效选择；`app.css` 新增 `.doctor-run-select` / `.doctor-bulk*` / `.doctor-batch-confirm` 及列表项
  弹性布局；`api.test.ts` +1、`StoryDoctorPage.test.tsx` +7。
- `test: align M30 story doctor batch docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤 56
  与退出步骤顺延为 57、新增“M30 范围与限制”、M29 推迟列表标注、设计与技术栈 M1–M30）、
  `docs/02-data-model.md`（新增 §4.37 并标注 §4.36 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core 报通道数 98≠99 与 schema 未定义后实现转 GREEN；server
  仓储报 `applyRuns is not a function`、`rejectRuns is not a function` 后实现并通过；service 报
  `fixture.service.batch is not a function` 后实现并通过；handlers 报通道不匹配与处理器缺失后实现并通过；
  UI `api.test.ts` 报 `api.storyDoctor.batch is not a function`、`StoryDoctorPage.test.tsx` 报复选框缺失后
  实现并通过。
- 过程中修正：`storyDoctorService.test.ts` 新增用例引用 `StoryDoctorRunDetailView` 但未导入类型，补齐
  type import 后 typecheck 通过；计划文档中的一处笔误（里程碑编号）在 amend 计划提交时更正。

## 范围之外 / 推迟

- 单批最多 50 条且仅支持 `apply`/`reject`；批量应用为串行 all-or-nothing，错误文案来自底层修正规则，
  界面不做逐条预校验或影响预览；无整批撤销/恢复；历史列表无筛选/分页；并发窗口以最后一次写入为准。
- 其余推迟项同 README “M30 范围与限制 / M31+ 推迟”与 `docs/02-data-model.md` §4.37。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M30 行为由仓储/服务/处理器/界面测试与
  完整套件、构建覆盖。手动冒烟步骤见 `README.md` 步骤 56。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
