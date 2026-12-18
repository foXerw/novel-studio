# Novel Studio M21 收尾记录（2026-12-18）

> 范围：M21 L1 审阅上下文 token 预算（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m21-l1-context-budget.md`）。
> 基线 `0128c61`（master，M20 收尾，本地领先 origin 32 个提交）；分支 `feat/m21-l1-context-budget`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 103 个测试文件、1920 个测试全部通过（core 5 files / 194 tests；server 77 / 1229；ui 21 / 497；desktop 无测试）   |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M20 基线（103 files / 1913 tests：core 194 / server 1222 / ui 497）增加 7 个测试，全部
位于 server：`prompts.test.ts` +6、`chapterReviewService.test.ts` 29→30。无新增测试文件；无
core/ui/IPC/schema/依赖改动（IPC 保持 90；`project.db` v8、`library.db` v4）。

## 提交要点（基线 `0128c61` → 本收尾记录提交前）

- `docs: add M21 L1 context budget plan`：计划文档（含裁剪顺序、占位约定、约束与自审）。
- `feat(server): add budgeted L1 review prompt builder`：`prompts.ts` 重构出内部
  `renderL1ReviewPrompt(input, markers)`（`buildL1ReviewPrompt` 输出不变），新增
  `L1_REVIEW_CONTEXT_BUDGET_TOKENS = 16_000`、`L1ReviewDroppedContext`、`L1ReviewBudgetResult`、
  `buildBudgetedL1ReviewPrompt`（预算规范化、二分最少丢弃、固定裁剪顺序、`- （已省略）` 占位、
  空段落不误标）；`prompts.test.ts` 新增 6 个用例。
- `feat(server): budget the L1 review prompt context`：`ChapterReviewServiceDeps` 新增可选
  `l1ContextBudgetTokens`，`run` 改用 `buildBudgetedL1ReviewPrompt(...).prompt`；
  `chapterReviewService.test.ts` +1（预算 1 时实际 provider 请求裁剪摘要与锚点、保留正文/计划/
  标准并出现 `已省略`）。
- `test: align M21 L1 context budget docs`（本批提交）：更新 `README.md`（阶段说明、简介、新增
  “M21 范围与限制”、M20 推迟列表标注、设计与技术栈 M1–M21）、`docs/02-data-model.md`（新增
  §4.28 并标注 §4.27 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先加 `prompts.test.ts` 6 个用例（RED：常量未导出、函数不存在）；实现后 27 项 GREEN。
  期间修正 3 处测试期望：恰好等于预算时 `budgetTokens` 字段不同、被清空段落的占位与普通空占位
  不同不可整串比较、极小预算断言误将计划摘要中的“青铜钥匙的秘密”当作伏笔内容。
- Task 2：先加 `chapterReviewService.test.ts` 预算用例（RED：未出现 `已省略`），接线后 30 项 GREEN。
- 运行根级全部门禁：typecheck 0 错误、测试 103 files / 1920 tests 全通过、lint 0 错误、build 成功
  （新增测试文件未增加，仅新增用例）。

## 验证范围

M21 为纯服务端提示词层改动，行为由 `prompts.test.ts`（未超预算逐字节一致、边界与非法预算、摘要
从旧到新部分丢弃、摘要→伏笔级联、文风先于事实/锚点丢弃、极小预算保留正文与 6 处占位、空段落
占位不变）与 `chapterReviewService.test.ts`（实际 provider 收到预算裁剪后的提示词）以及完整
套件、typecheck/lint/build 覆盖；无界面变化，未新增手动冒烟步骤，本环境未执行 Electron 人工冒烟。

## M21 范围与限制

- **已实现（M21）**：`buildBudgetedL1ReviewPrompt`（16000 默认预算、`ceil(字符/2)` 估算、未超
  预算原样返回、固定优先级最少丢弃可选上下文、`- （已省略）` 占位、正文/计划/标准/输出要求
  永不裁剪）与 `ChapterReviewService` 接线（`l1ContextBudgetTokens` 可覆盖）。
- **限制**：粗略估算而非精确 tokenizer；预算无设置项/UI，仅构造注入；裁剪明细不持久化、不在
  审阅面板展示；长正文仍可能超预算；`maxTokens` 仍为 4000；`chapter.reviewL1.v1` 未 bump。
- **M22+ 推迟**：裁剪明细持久化与展示（`droppedFor`）、按项目/全局配置预算、精确 tokenizer；
  独立后台定时备份、按项目覆盖开关、K 天保留策略、恢复审计；跨服务商故障切换/降级、按功能
  重试策略、`Retry-After`/抖动、重试指标与告警；故事医生批量动作、评测 harness、规划结构编辑
  （新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与提案、分块重新生成、
  实体类型/别名编辑与合并；自动模型路由、按功能/按项目选择不同服务商、调用前成本预估与 Token
  上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；字体子集化与字体/版式设置、封面/
  插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片与富文本结构、
  旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响与递归依赖
  闭包；批量收件箱例外/修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、实体合并与
  实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M21 范围与限制”与 `docs/02-data-model.md` §4.28。
