# Novel Studio M36 收尾记录（2026-12-19）

> 范围：M36 L1 被丢弃上下文条目明细展示
> （计划 `docs/superpowers/plans/2026-12-19-novel-studio-m36-l1-dropped-context-details.md`）。
> 基线 `919c6e4`（master，M35 收尾，与 origin 同步）；分支 `feat/m36-l1-dropped-context-details`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2052 个测试全部通过（core 5 files / 207 tests；server 79 / 1300；ui 21 / 545；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M35 基线（105 files / 2048 tests：core 206 / server 1299 / ui 543）增加 4 个测试：
core +1（`schemas.test.ts` 新增明细合法/旧值/非法用例）；server +1（`prompts.test.ts` 新增尾部类别部分裁剪顺序回归用例，
并在既有用例中补充 `droppedItems` 断言与旧值/畸形值覆盖）；ui +2（`ChapterReviewPanel.test.tsx` 新增展开/收起与无按钮用例）。
无新增测试文件；`project.db` 保持 v9、`library.db` 保持 v5；IPC 保持 102；无新依赖。

## 提交要点（基线 `919c6e4` → 本收尾记录提交前）

- `docs: add M36 L1 dropped context details plan`：计划文档（4 个任务、Global Constraints、Review Focus）。
- `feat(core): add dropped L1 context item details contract`：`L1ContextTrimDroppedItems`、`L1ContextTrimView.droppedItems?`、
  严格 `L1ContextTrimDroppedItemsSchema` 与可选的 `L1ContextTrimViewSchema.droppedItems`；`schemas.test.ts` 新增用例。
- `feat(server): persist dropped L1 context item details`：`prompts.ts` 新增 `droppedFactLabel` / `droppedKnowledgeLabel` /
  `l1DroppedItemLabels`，`buildBudgetedL1ReviewPrompt` 记录被丢弃条目标识并返回 `droppedItems`（裁剪顺序与提示词正文不变）；
  `ChapterReviewService.run` 将 `droppedItems` 写入 `contextTrim`；`prompts.test.ts` 与 `chapterReviewService.test.ts` 补充断言
  及旧值/畸形值覆盖。
- `feat(ui): show dropped L1 context items in review runs`：`ChapterReviewPanel` 新增 `TRIM_DETAIL_GROUPS` /
  `contextTrimDetails`、展开状态与 `查看丢弃明细` / `收起明细` 切换及分组明细列表，`app.css` 新增
  `.review-run-trim-details` / `.review-run-trim-toggle` / `.review-run-trim-list`；`ChapterReviewPanel.test.tsx` +2。
- `test: align M36 L1 dropped context details docs`：更新 `README.md`（阶段说明、简介、手动冒烟步骤 62 与退出
  步骤顺延为 63、新增“M36 范围与限制”、M35 推迟列表标注、设计与技术栈 M1–M36）、`docs/02-data-model.md`（新增 §4.43 并标注
  §4.42 推迟项）与本收尾记录。未修改生产代码。
- `test(server): pin partial tail-drop ordering for L1 context details`（本批提交）：独立审查修复，仅新增
  `prompts.test.ts` 回归用例（3 条世界事实在保留前 2 条/前 1 条预算下只记录被丢弃尾项且按原数组顺序）并更新本收尾记录。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core 报 `unrecognized_keys: droppedItems` 与 `L1ContextTrimDroppedItemsSchema`
  undefined 后实现转 GREEN；server 8 个用例因 `droppedItems` 缺失失败后实现转 GREEN；UI 新增 2 个用例中 1 个因找不到
  `查看丢弃明细` 按钮失败（另一个“无按钮”回归用例在实现前即通过）后实现转 GREEN。
- 全部既有测试（含提示词逐字节一致、裁剪顺序、通道契约与审阅流程）保持通过。
- 首次根级 `npm test` 未出现时序偶发失败。
- 整分支独立审查（opus）：无 Critical；1 项 Important（缺少尾部类别部分裁剪顺序回归测试）已修复 —— 新增用例在临时把尾部切片
  实现改为从头部切片时失败（RED），恢复实现后通过（GREEN），随后完整门禁 105 文件 / 2052 测试通过；2 项 Minor 推迟（折叠时
  `aria-controls` 指向未渲染的列表元素；未裁剪空数组摘要未在新增 UI 用例中断言，既有未裁剪摘要用例已覆盖）。

## 范围之外 / 推迟

- 明细只保存简短标识（摘要不含正文、事实/认知省略真值/有效期等字段），不保存完整提示词；仅 L1 运行；不改变粗略 token
  估算、裁剪顺序或提示词正文；旧运行（M32/M35 持久化，无 `droppedItems`）只显示原摘要。
- 其余推迟项同 README “M36 范围与限制 / M37+ 推迟”与 `docs/02-data-model.md` §4.43。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M36 行为由 core/server/ui 测试与完整套件覆盖。手动冒烟步骤见
  `README.md` 步骤 62。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行 `npm run rebuild:native`。
