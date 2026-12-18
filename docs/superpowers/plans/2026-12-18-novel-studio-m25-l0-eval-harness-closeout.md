# Novel Studio M25 收尾记录（2026-12-18）

> 范围：M25 确定性 L0 评测基准（计划 `docs/superpowers/plans/2026-12-18-novel-studio-m25-l0-eval-harness.md`）。
> 基线 `dc38123`（master，M24 收尾，与 origin 同步）；分支 `feat/m25-l0-eval-harness`。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误（退出码 0）                                            |
| `npm test`          | 104 个测试文件、1944 个测试全部通过（core 5 files / 199 tests；server 78 / 1242；ui 21 / 503；desktop 无测试）   |
| `npm run eval:l0`   | 1 个测试文件、4 个评测用例全部通过（基准 70 用例：42 缺陷全检出、28 对照 0 误报、70 完全匹配）                    |
| `npm run lint`      | 0 错误（退出码 0）                                                                                                |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功（退出码 0）                                                    |

最终测试数比 M24 基线（103 files / 1940 tests：core 199 / server 1238 / ui 503）增加 1 个测试文件、
4 个测试（`packages/server/src/eval/l0Benchmark.test.ts`）。`project.db` 保持 v8、`library.db`
保持 v5；IPC 保持 91；无新依赖。

## 提交要点（基线 `dc38123` → 本收尾记录提交前）

- `docs: add M25 L0 eval harness plan`：计划文档（2 个任务、Global Constraints）。
- `feat(server): add deterministic L0 evaluation harness`：新增
  `packages/server/src/eval/l0Benchmark.ts`（`L0_BENCHMARK_RULES`、`buildL0BenchmarkCases` 70 个
  用例、`runL0Benchmark` 汇总召回/误报/精确率/完全匹配率与分规则指标）与
  `packages/server/src/eval/l0Benchmark.test.ts`（4 个用例：用例确定性与覆盖、完美指标、漏检反例、
  误报反例）；根 `package.json` 新增 `eval:l0` 脚本。
- `test: align M25 L0 eval harness docs`（本批提交）：更新 `README.md`（阶段说明、简介、新增
  “M25 范围与限制”、M24 推迟列表标注、设计与技术栈 M1–M25）、`docs/02-data-model.md`（新增
  §4.32 并标注 §4.31 推迟项）与本收尾记录。未修改生产代码。

## TDD 记录

- Task 1：先写 `l0Benchmark.test.ts`（RED：模块不存在），随后实现 `l0Benchmark.ts` 与根脚本后
  4 项 GREEN（一次通过）；实现前修正测试中“对照片例注入缺陷”反例的期望（detected 应为 42、
  exactMatches 应为 69）。`npm run eval:l0` 通过；新模块 eslint 通过。
- 运行根级全部门禁：typecheck 0 错误、测试 104 files / 1944 tests 全通过、lint 0 错误、build 成功。

## 验证范围

M25 为开发者评测工具，行为由 `l0Benchmark.test.ts`（70 用例的确定性/唯一性/规则覆盖、完美指标、
两个指标计算反例）与 `npm run eval:l0` 覆盖；无 UI、无 IPC、无生产逻辑变更，未执行 Electron 人工
冒烟。

## M25 范围与限制

- **已实现（M25）**：确定性 L0 评测基准：7 条规则 ×（6 注入缺陷 + 4 干净对照）= 70 个用例，
  `runL0` 驱动，输出总体与分规则 recall / falsePositiveRate / precision / exactRate；根脚本
  `npm run eval:l0` 作为回归门禁。
- **限制**：仅 L0 规则；模板化合成用例；无 L1/LLM 评测、无人工盲评、无报告持久化/导出/历史对比。
- **M26+ 推迟**：L1/LLM 评测与真实模型回归、人工盲评基线、评测报告持久化/导出与历史对比、更多
  真实手稿样本；跨服务商故障切换/降级、按功能重试策略、`Retry-After`/抖动、重试指标与告警；
  独立后台定时备份、按项目覆盖自动备份设置、按 K 天保留旧备份、恢复失败尝试审计、恢复后撤销；
  PDF 字体选择/子集化、纸张尺寸/竖排/PDF-A、独立行距、封面/插图/目录页/书签/页眉页脚/PDF 加密、
  版式偏好持久化；L1 裁剪明细持久化与展示（`droppedFor`）、预算配置项、精确 tokenizer；故事医生
  批量动作、规划结构编辑（新增/删除节点、排序/重排、beats 与状态）、规划/锚点/Bible 变更影响与
  提案、分块重新生成、实体类型/别名编辑与合并；自动模型路由、调用前成本预估与 Token 上限、
  多币种/汇率、价格档位预设/自动拉取、成本告警/报表；导入时 AI 抽取/Bible 生成、DOCX 内嵌图片
  与富文本结构、旧版 `.doc`/`.rtf` 转换；ZIP 加密/分卷/其它压缩算法；系列/多窗口；LLM 语义影响
  与递归依赖闭包；批量收件箱例外/修复/转候选与批量撤销、导出取消；自动 L2 触发；新实体抽取、
  实体合并与实体进展线；userData 路径迁移/清理。
- 详见 `README.md` 的“M25 范围与限制”与 `docs/02-data-model.md` §4.32。
