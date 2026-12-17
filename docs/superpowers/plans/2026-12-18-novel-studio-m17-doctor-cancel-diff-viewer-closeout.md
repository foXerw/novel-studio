# Novel Studio M17 收尾记录（2026-12-18）

> 范围：M17 故事医生取消 UI 与版本历史回滚 diff 查看器（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m17-doctor-cancel-diff-viewer.md`）。
> 基线 `0818185`（master，M16 收尾，本地领先 origin 9 个提交）；分支 `feat/m17-doctor-cancel-diff-viewer`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 101 个测试文件、1873 个测试全部通过（core 5 files / 188 tests；server 75 / 1199；ui 21 / 486；desktop 无测试）    |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M16 基线（100 files / 1856 tests：core 188 / server 1199 / ui 469）增加 17 个测试、
新增 1 个测试文件：`packages/ui/src/lib/textDiff.test.ts`（8 个）、`StoryDoctorPage.test.tsx`
18→22（+4）、`ChapterPage.test.tsx` 54→59（+5）。无 core/server/IPC/schema/依赖改动（IPC 保持 85）。

## 提交要点（基线 `0818185` → 本收尾记录提交前）

- `docs: add M17 story doctor cancel and diff viewer plan`：计划文档（3 个任务、Global Constraints、
  Self-Review）。
- `feat(ui): add line diff utility for revision comparison`：
  - 新增 `packages/ui/src/lib/textDiff.ts`：`DiffLineKind = 'same' | 'added' | 'removed'`、
    `DiffLine { kind, text, oldLineNo, newLineNo }`、`diffLines(oldText, newText)`；CRLF/CR 规范化、
    空串→零行、保留空行、公共前缀/后缀裁剪 + Myers 最短编辑脚本回溯、旧/新行号标注、替换渲染为
    removed 后 added、确定性输出。
  - 新增 `textDiff.test.ts` 8 个用例（相同/新增/删除/替换/空串/CRLF/空行保留/行号与确定性）。
- `feat(ui): allow cancelling a live Story Doctor proposal job`：
  - `StoryDoctorPage.tsx`：新增 `cancelling`/`cancelError`；`handlePropose` 重置取消状态；新增
    `handleCancel` 调用 `api.jobs.cancel({ jobId })`：`cancelled` → 标记 job 已处理、清空 `jobId`、
    显示既有 `提案生成已取消。` 并重新启用表单；`error` → 展示任务错误；`done` → 走完成处理；
    其它状态刷新任务；抛错显示 `无法取消生成` 告警并保留任务可再次取消；`finally` 复位忙碌。
  - `.doctor-form-actions` 在 `jobId !== null && proposeLive` 时渲染 `取消生成`/`取消中…` 按钮
    （`cancelling` 时禁用），告警区新增 `无法取消生成` 告警。
  - `StoryDoctorPage.test.tsx`：`renderPage` 选项新增 `cancel` 并透传 `mockApi({ jobs: { get, cancel } })`；
    新增 `describe('StoryDoctorPage cancel')` 4 个用例（取消成功、请求中忙碌标签、取消失败告警、
    无存活任务不显示按钮）。
- `feat(ui): show inline line diff for historical chapter revisions`：
  - `ChapterPage.tsx`：新增 `diffRevisionId` 状态并在章节重置副作用与 `loadRevisions` 开始处清空；
    版本历史非当前且当前正文可用的条目显示 `查看差异`/`收起差异` 切换（`aria-expanded`、
    `rollbackBusy` 禁用；当前版本无按钮）；展开 `role="region"` `aria-label="版本差异：第 N 版"`
    的内联区域（标题 `版本差异（当前版本 → 第 N 版）`、汇总 `+a 行 / -r 行`、`aria-label="差异行"`
    列表、`editor-history-diff-line editor-history-diff-<kind>` 行 + 符号列 + 文本）；无增删行时显示
    `两个版本内容相同。`；差异按 `diffLines(当前版本正文, 历史版本正文)` 计算。
  - `styles/app.css`：新增 `.editor-history-diff*` 样式（`same` 弱化、`added` 用 `--tone-ok-*`、
    `removed` 用 `--tone-danger-*`、等宽与保留空白）。
  - `ChapterPage.test.tsx`：新增 5 个用例（逐行差异与汇总、切换/收起/当前版本无按钮、章节切换
    重置、回滚重载后收起且回滚中按钮禁用、内容相同提示）。
- `test: align M17 docs`（本批提交）：修复 `StoryDoctorPage.test.tsx` 类型导入（补充 `JobRecord`，
  由 `npm run typecheck` 发现）；更新 `README.md`（阶段说明、简介、手动冒烟步骤 41–42 与退出步骤
  顺延为 43、新增“M17 范围与限制”、M16 推迟列表标注、设计与技术栈 M1–M17）、
  `docs/02-data-model.md`（新增 §4.24）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 `textDiff.test.ts` 8 个用例，运行确认模块不存在而失败，再实现 `textDiff.ts` 后 8 项
  GREEN（首个成功运行）。
- Task 2：先给 `StoryDoctorPage.test.tsx` 追加 4 个取消用例，运行确认 3 项因找不到 `取消生成` 按钮
  而失败（第 4 项为“无存活任务不显示按钮”，在功能缺失时天然通过，作为回归护栏），再实现取消
  逻辑与按钮后同一文件 22 项 GREEN。
- Task 3：先给 `ChapterPage.test.tsx` 追加 5 个 diff 用例，运行确认 5 项均因找不到 `查看差异` 按钮
  失败，再实现 diff 查看器与 CSS 后同一文件 59 项 GREEN（中途将两处无名称的 `queryByRole('region')`
  收窄为 `{ name: /版本差异/ }`，因页面其它 `<section>` 也具 region 角色）。
- 运行根级全部门禁：typecheck 首次发现 `StoryDoctorPage.test.tsx` 缺少 `JobRecord` 类型导入，修复后
  typecheck 0 错误、测试 101 files / 1873 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M17 为纯界面里程碑，无服务端/集成测试新增；行为由 `textDiff.test.ts`（纯函数边界）、
`StoryDoctorPage.test.tsx`（取消交互/API 载荷/错误与忙碌状态）、`ChapterPage.test.tsx`（差异
渲染/汇总/切换/重置/内容相同）与完整 UI 测试套件、typecheck/lint/build 覆盖。手动冒烟见
`README.md` 步骤 41–42；本环境未执行 Electron 人工冒烟（不启动 Electron、无真实 provider/key）。

## M17 范围与限制

- **已实现（M17）**：故事医生提案任务存活时的 `取消生成` UI（请求中 `取消中…`、成功复用
  `提案生成已取消。`、失败 `无法取消生成` 告警、活动任务完成后按钮消失）；版本历史非当前版本的
  `查看差异`/`收起差异` 内联逐行差异查看器（当前版本 → 历史版本、`+a 行 / -r 行` 汇总、same/
  removed/added 行与符号列、内容相同提示、切换条目替换、章节切换/历史重载自动收起、回滚中禁用）；
  IPC 保持 85，无 schema 迁移/新依赖。
- **限制**：差异为逐行纯文本（无词内高亮、无相同区段折叠、不显示行号列）；方向固定为当前版本 →
  历史版本，不支持任意两历史版本互比；版本历史面板关闭再打开不刷新数据（沿用既有行为）；故事
  医生取消仅调用既有 `jobs:cancel`，无批量操作；取消运行中任务仍受既有任务/运行时规则约束。
- **M18+ 推迟**：故事医生批量动作（批量应用/拒绝/取消）、评测 harness、规划结构编辑（新增/删除
  节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、分块重新生成、实体类型/别名
  编辑与合并；自动模型路由（启发式/按复杂度）、服务商级故障切换/重试/降级、按功能/按项目选择
  不同服务商、L1 上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/
  自动拉取、成本告警/报表；字体子集化与字体/版式设置、封面/插图/目录页/书签/页眉页脚、PDF
  加密；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；备份
  锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略、预恢复自动快照与恢复审计；ZIP
  加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/转候选
  与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M17 范围与限制”与 `docs/02-data-model.md` §4.24。
