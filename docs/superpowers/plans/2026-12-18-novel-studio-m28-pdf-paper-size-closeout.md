# Novel Studio M28 收尾记录（2026-12-18）

> 范围：M28 PDF 纸张尺寸（A4 / A5）（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m28-pdf-paper-size.md`）。
> 基线 `b9d3c78`（master，M27 收尾，与 origin 同步）；分支 `feat/m28-pdf-paper-size`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 104 个测试文件、1965 个测试全部通过（core 5 files / 201 tests；server 78 / 1252；ui 21 / 512；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M27 基线（104 files / 1963 tests：core 201 / server 1251 / ui 511）增加 2 个测试：
server +1（`pdfExport.test.ts` 9→10，A5 页面布局用例；其余既有导出/仓储/处理器/集成用例更新期望
加入 `paper`）；ui +1（`ConsistencyPage.test.tsx` 新增 A5 导出并保存默认版式的用例）。无新增测试
文件；`project.db` 保持 v8、`library.db` 保持 v5；IPC 保持 95；无新依赖。

## 提交要点（基线 `b9d3c78` → 本收尾记录提交前）

- `docs: add M28 PDF paper size plan`：计划文档（4 个任务、Global Constraints）。
- `feat(core): add PDF paper size to layout options`：`PDF_PAPERS = ['A4', 'A5']` / `PdfPaper` 类型；
  `PdfLayoutOptions` 新增可选 `paper?: PdfPaper`；`PdfLayoutOptionsSchema` 严格校验 `paper`；
  `schemas.test.ts` 新增合法/非法纸张用例。
- `feat(ui): choose A4 or A5 paper for PDF exports and preferences`：`ConsistencyPage` 导出区新增
  `纸张` 下拉（`A4`/`A5`，默认 `A4`，载入回填/保存回填/导出携带，修改清除提示）；`mockApi.ts`
  默认 `getPdfLayout`/`setPdfLayout` 补 `paper`；`ConsistencyPage.test.tsx` 既有载荷期望加入 `paper`
  并新增 M28 用例；`api.test.ts` 期望加入 `paper`。
- `feat(server): support A4/A5 paper size in PDF exports and layout preferences`：`pdfExport.ts` 新增
  `PDF_A5_WIDTH = 420` / `PDF_A5_HEIGHT = 595`、默认 `paper: 'A4'`，`resolveLayout` 按纸张计算
  `pageWidth`/`pageHeight`/`contentWidth`，居中/换行/分页与 `/MediaBox` 使用生效纸张；`exportService.ts`
  校验非法纸张（`PDF 版式参数无效`）、manifest `pdfLayout` 始终含 `paper`；`exportRecordRepository.ts`
  偏好读写支持 `paper`（非法/损坏/旧值回退 `A4`）；`pdfExport.test.ts` 新增 A5 用例；`exportService.test.ts`、
  `exportRecordRepository.test.ts`、`handlers.test.ts`、`m6Flow`/`m8Flow`/`m10Flow` 的期望与非法载荷
  补 `paper`。
- `test: align M28 PDF paper size docs`（本批提交）：更新 `README.md`（阶段说明、简介、手动冒烟步骤
  54 与退出步骤顺延为 55、新增“M28 范围与限制”、M26/M27 推迟列表标注、设计与技术栈 M1–M28）、
  `docs/02-data-model.md`（新增 §4.35 并标注 §4.34 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- `pdfExport.test.ts` 的 A5 用例先写后实现：首次运行失败于测试断言本身（`text.includes('/Type /Page')`
  同时匹配了 `/Type /Pages`），修正为 `/\/Type \/Page\b/` 后确认 RED（A5 期望 MediaBox 420×595 时
  仍输出 A4），实现 `pdfExport.ts` 纸张解析后转 GREEN。
- 其余测试更新（core schema、仓储、导出服务、IPC、集成流、界面）与实现成对推进，全量门禁均通过。

## 范围之外 / 推迟

- 仅 `A4` / `A5` 竖版两种纸张，不支持自定义尺寸或横向；纸张仍为库级全局偏好（不按项目保存）；
  不支持竖排、PDF/A、独立行距、字体选择/子集化、封面/目录/页码/书签；无恢复默认版式按钮。
- 其余推迟项同 README “M28 范围与限制 / M29+ 推迟”与 `docs/02-data-model.md` §4.35。

## 备注

- 未执行 Electron 手动冒烟（不启动窗口、无真实 provider/key）；M28 行为由 `pdfExport.test.ts`、
  `exportService.test.ts`、`exportRecordRepository.test.ts`、`handlers.test.ts`、`ConsistencyPage.test.tsx`
  与完整套件、构建覆盖。手动冒烟步骤见 `README.md` 步骤 54。
- 当前 `better-sqlite3` 为系统 Node ABI（用于跑测试）；启动 Electron 开发窗口前先执行
  `npm run rebuild:native`。
