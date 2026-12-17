# Novel Studio M16 收尾记录（2026-12-18）

> 范围：M16 蓝图内联编辑补全（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m16-blueprint-inline-editing.md`）。
> 基线 `8b8a073`（master，M15 收尾，本地领先 origin 6 个提交）；分支 `feat/m16-blueprint-inline-editing`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 100 个测试文件、1856 个测试全部通过（core 5 files / 188 tests；server 75 / 1199；ui 20 / 469；desktop 无测试）     |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M15 基线（100 files / 1850 tests：core 188 / server 1199 / ui 463）增加 6 个测试
（全部位于 `packages/ui/src/pages/BlueprintPage.test.tsx` 11→17）。无新增测试文件、无
core/server/IPC/schema/依赖改动。

## 提交要点（基线 `8b8a073` → 本收尾记录提交前）

- `docs: add M16 blueprint inline editing plan`：计划文档（3 个任务、Global Constraints、Self-Review）。
- `feat(ui): add inline editing for blueprint entities, Bible entries, and plan items`：
  - `CharacterRow`：`disabled`/`busy`/`onSave` props，内联编辑表单（`名称`/`摘要`、`编辑实体`、
    `实体名称不能为空`、`保存`/`取消`、Esc 取消、保存成功才关闭）。
  - `BibleRow`：`disabled`/`busy`/`onSave` props，内联编辑表单（`标题`/`内容`、`编辑设定`、
    `设定标题不能为空`）。
  - `PlanTree`：`disabled`/`busy`/`onSave` props（递归节点共享），内联编辑表单（`标题`/`摘要`、
    `编辑规划`、`规划标题不能为空`）；无 `onSave` 时编辑按钮禁用。
  - `BlueprintPage`：新增 `saveEntity`/`saveBibleEntry`/`savePlanItem`（已批准/忙时拒绝、`pending`
    互斥、调用既有 `updateEntity`/`updateBibleEntry`/`updatePlanItem`、成功采纳视图、失败显示
    `保存实体失败：…`/`保存设定失败：…`/`保存规划失败：…`）；将 `disabled`/`busy`/`onSave` 传入
    三类行/树；移除三个禁用 `编辑（M2）` 占位按钮（分块“重新生成（M2）”保持禁用）。
  - `BlueprintPage.test.tsx`：更新首屏/已批准用例；新增 6 个用例（实体内联编辑、Bible 内联编辑、
    嵌套规划项内联编辑、三类表单空值校验不调用 API、保存失败告警且保留表单、Esc 取消不调用 API）。
- `test: align M16 blueprint editing docs`（本批提交）：更新 `README.md`（阶段说明、手动冒烟步骤
  39–40 与退出步骤顺延为 41、新增“M16 范围与限制”、M15 推迟列表标注、设计与技术栈 M1–M16）、
  `docs/02-data-model.md`（新增 §4.23）与本收尾记录。未修改生产代码。

## TDD 记录

- 先更新 `BlueprintPage.test.tsx` 首屏与已批准断言并追加 6 个内联编辑用例，运行确认 8 项失败
  （`编辑（M2）` 占位仍存在、找不到 `编辑实体：…`/`编辑设定：…`/`编辑规划：…` 按钮与对应表单），
  RED 明确来自缺失功能而非笔误。
- 实现 `CharacterRow`/`BibleRow`/`PlanTree` 内联表单与 `BlueprintPage` 保存处理/接线后，同一测试
  文件 17 项全部 GREEN；既有 11 项（除有意更新的占位/锁定断言外）保持通过。
- 运行根级全部门禁：typecheck 0 错误、测试 100 files / 1856 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M16 为纯界面里程碑，无服务端/集成测试新增；行为由 `BlueprintPage.test.tsx`（组件渲染、API 载荷、
视图更新、本地校验、失败保留表单、Esc 取消、已批准锁定）与完整 UI 测试套件、typecheck/lint/build
覆盖。手动冒烟见 `README.md` 步骤 39–40；本环境未执行 Electron 人工冒烟。

## M16 范围与限制

- **已实现（M16）**：角色与实体（名称/摘要）、世界观设定（标题/内容）、卷/弧/章规划项（标题/摘要，
  含嵌套章节节点）的内联编辑表单与 `BlueprintPage` 接线；空值本地校验；保存中禁用/失败保留表单；
  Esc/取消；批准后界面层锁定全部编辑按钮；分块重新生成占位仍禁用；IPC 保持 85，无 schema 迁移/
  新依赖。
- **限制**：编辑锁定仅在界面层（服务端 `blueprint:update*` 通道未校验批准状态，直接调用仍可修改，
  与既有锚点编辑一致）；实体不可改类型/别名/状态；Bible 不可改 `kind`/关联实体；规划项不可增删/
  重排/编辑 beats 与状态；一句话核心与故事契约仍只读；编辑仅更新 `updated_at`，无历史审计、无
  乐观并发（页面 `busy` 互斥、后写覆盖）；无批量编辑、无分块重新生成、无规划/锚点/Bible 变更影响
  与提案流程。
- **M17+ 推迟**：规划结构编辑（新增/删除节点、排序/重排、beats/状态）、规划/锚点/Bible 变更影响
  与提案、分块重新生成、实体类型/别名编辑与合并、Bible/规划/锚点影响分析；自动模型路由（启发式/
  按复杂度）、服务商级故障切换/重试/降级、按功能/按项目选择不同服务商、L1 审阅上下文 token 预算、
  调用前成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；字体子集化与
  字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/页眉
  页脚、PDF 加密；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；
  备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；
  ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖闭包；批量收件箱例外/修复/转
  候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；故事
  医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- 详见 `README.md` 的“M16 范围与限制”与 `docs/02-data-model.md` §4.23。
