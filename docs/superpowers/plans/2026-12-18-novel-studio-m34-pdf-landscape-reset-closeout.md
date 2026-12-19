# Novel Studio M34 收尾记录（2026-12-18）

> 范围：M34 PDF 横向纸张与恢复默认版式
> （计划 `docs/superpowers/plans/2026-12-18-novel-studio-m34-pdf-landscape-reset.md`）。
> 基线 `a8cc753`（master，M33 收尾，与 origin 同步）；分支 `feat/m34-pdf-landscape-reset`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 105 个测试文件、2036 个测试全部通过（core 5 files / 204 tests；server 79 / 1293；ui 21 / 539；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M33 基线（105 files / 2033 tests：core 204 / server 1292 / ui 537）增加 3 个测试：
core 不变（`schemas.test.ts` 断言扩展）；server +1（`pdfExport.test.ts` 新增横向 A4/A5 布局用例，其余导出/
仓储/处理器/集成流期望同步加入 `orientation`）；ui +2（`ConsistencyPage.test.tsx` 新增横向导出与保存、
恢复默认版式两个用例，既有载荷期望加入 `orientation`）。无新增测试文件；`project.db` 保持 v9、`library.db`
保持 v5；IPC 保持 100；无新依赖。

## 提交要点（基线 `a8cc753` → 本收尾记录提交前）

- `docs: add M34 PDF landscape and reset layout plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add PDF landscape orientation to layout options`：`PDF_ORIENTATIONS` / `PdfOrientation`；
  `PdfLayoutOptions.orientation?`；`PdfLayoutOptionsSchema` 同步；`schemas.test.ts` 扩展合法/非法方向用例。
- `feat(server): support landscape PDF orientation in export and preferences`：`pdfExport.ts` 默认布局与
  `resolveLayout` 横向宽高交换；`exportService.ts` 校验非法方向与 manifest `orientation`；`exportRecordRepository.ts`
  读写/默认/旧值回退方向；同步更新 `pdfExport.test.ts`、`exportService.test.ts`、`exportRecordRepository.test.ts`、
  `handlers.test.ts`、`m6Flow`/`m8Flow`/`m10Flow` manifest 期望。
- `feat(ui): choose PDF landscape orientation and reset default layout`：`ConsistencyPage.tsx` 新增 `方向` 下拉、
  解析/载入/保存/导出携带 `orientation`、`恢复默认版式` 按钮（本地重置并清除提示/告警）；`mockApi.ts` 默认实现与
  `api.test.ts` 载荷更新；`ConsistencyPage.test.tsx` 既有载荷加入 `orientation` 并新增 2 个用例。
- `test: align M34 PDF landscape and reset layout docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟
  步骤 60 与退出步骤顺延为 61、新增“M34 范围与限制”、M33 推迟列表标注、设计与技术栈 M1–M34）、
  `docs/02-data-model.md`（新增 §4.41 并标注 §4.40 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- 每个包先写/更新测试并确认 RED 后实现：core 报 `PDF_ORIENTATIONS` 未定义后实现转 GREEN；server 9 个用例因缺少
  `orientation` 字段/校验/布局失败后实现转 GREEN；UI 9 个用例因缺少 `方向` 标签/重置按钮或载荷缺 `orientation` 失败后
  实现转 GREEN。
- 过程中修正：批量替换 UI 测试中两处相同缩进模式的参数化 payload 时首次断言唯一性失败（计数为 2），未写入任何文件，
  改为显式替换全部两处后继续；其余既有测试保持通过。

## 范围之外 / 推迟

- 仅纵向/横向两种方向，不支持自定义纸张尺寸；方向与纸张仍为库级全局偏好，不按项目保存；恢复默认版式只重置本地
  输入，不自动保存；不支持竖排、PDF/A、字体选择/子集化、独立行距、封面/目录/页码/书签。
- 其余推迟项同 README “M34 范围与限制 / M35+ 推迟”与 `docs/02-data-model.md` §4.41。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M34 行为由核心契约、PDF 生成、导出服务、仓储、
  处理器、界面测试与完整套件覆盖。手动冒烟步骤见 `README.md` 步骤 60。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
