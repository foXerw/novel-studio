# Novel Studio M3 收尾记录（2026-12-13）

> 范围：Task 10 — M3 一致性引擎端到端集成测试、文档与收尾。基线 `9bdd4b0`
> （`feat/m3-consistency`，Tasks 1–9 已完成）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令                | 结果                                                               |
| ------------------- | ------------------------------------------------------------------ |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误          |
| `npm test`          | 44 个测试文件、576 个测试全部通过（core 53 / server 366 / ui 157） |
| `npm run lint`      | 0 错误（退出码 0）                                                 |
| `npm run build`     | electron-vite 构建 main / preload / renderer 成功                  |

测试文件数比 M3 基线（Tasks 1–9 结束时 43 files / 574 tests）多 1 个文件、2 个测试，
即本任务新增的 `packages/server/src/integration/m3Flow.test.ts`。

## 集成测试

新增 `packages/server/src/integration/m3Flow.test.ts`。夹具沿用 `m2Flow.test.ts` 模式：
临时工作区与真实的 `library.db`（v1 迁移）和 `project.db`（v3 迁移）、
`ProjectRegistry`、`BlueprintRepository`、`ChapterRepository`、`ConsistencyRepository`、
`ChapterService`、`ChapterAnalysisService`、`ChapterContextService`、`JobRunner` 与
`UsageRepository`；唯一替身是注入 `resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接
通过 `BlueprintRepository.saveDraft` + `must` 锚点审批 + `approve()` 构建（1 卷 2 章，
4 个已知实体），不经过 AI。

覆盖链路（成功场景）：

1. **生成 + 自动分析**：`ChapterJobService.startGenerate` 产生 `generation` 任务；队列先返回
   schema-valid 草稿，再返回 schema-valid 抽取。任务 `done` 后草稿 revision 为
   `draft` / `ai` / `fake-model` / `analysisStatus='ready'`。
2. **抽取运行与候选**：`extraction_runs` 恰好 1 条（`done`）；分析视图 `chapterId` /
   `revisionId` / `status='ready'` / `chapterTime={label:'雨夜',startTick:10,endTick:12}`；
   候选 6 条且全部 `pending`：高置信度 `has_ability`（0.95）、低置信度 `owns`（0.5）、
   `claim` 事实（0.9）、事件（0.9）、认知（0.9）、伏笔埋设（0.9）。引用均通过正文逐字
   引文与实体 id 校验。
3. **L0 运行**：`review_runs` 恰好 1 条 L0 运行；本场景无硬冲突，`review_issues` 为 0。
4. **提交前不入账**：`project.ledger_version=0`；`facts`/`fact_reveals`/`events`/
   `knowledge`/`foreshadows`/`foreshadow_links` 均为 0 行；第 2 章状态切片四桶为空；
   第 2 章预览没有 `world-state`/`claims`/`knowledge`/`foreshadows` 段，且不含草稿引文或
   伏笔标题，证明 pending 候选与草稿不泄漏。
5. **定稿原子应用**：`ChapterService.commit` 后章节 `canon`、`canonRevisionId` 指向该
   revision；章故事时间写入 `雨夜` / 10 / 12；`ledger_version=1`；只记录一条
   `chapter`/`approve` 审计。账本新增 2 条事实（能力 + 声称）与 2 条 order=1 的
   `fact_reveals`，1 条事件、1 条认知、1 条 open 伏笔与 1 条 plant 链接。候选状态为
   `accepted, pending, accepted, accepted, accepted, accepted`；低置信度 `owns` 仍为
   `pending` 且 `resolved_at=NULL`。定稿后分析视图计数为
   `total=6 / pending=1 / accepted=5 / rejected=0`。
6. **第 2 章状态切片**：世界状态桶恰好 1 条 `has_ability`（不放 `owns`），声称桶 1 条
   `status='claim'`，认知 1 条（`learnedInOrder=1`），伏笔 1 条（open、埋设第 1 章、计划
   第 2 章前回收）。第 2 章预览对应四段分别包含“林昼 拥有能力：听见影子低语”、
   “无光之城 身份/状态：早已灭亡”（带声称警告）、“林昼 知道：无光之城（第1章习得；
   故事时间 10）”、“青铜钥匙的秘密（…埋设：第1章；应在第2章前回收）”；世界状态段不含
   低置信度引文或“持有”。
7. **用量归属**：`usage_ledger` 恰好 2 行，均归属当前项目：generation（120/80）与
   extraction（70/25），provider/model 与注入值一致；两次 provider 调用的提示词分别包含
   本章计划段与正文引文。

覆盖链路（L0 阻断场景）：

1. 生成任务的抽取只含一条高置信度 `uses_ability`（`唤起火焰`），没有 `has_ability`。
   自动分析后状态 `ready`、候选 1 条 `pending`、L0 产生 1 条 blocker
   （`使用了未掌握的能力`，`dedupKey=l0:ability:<主角 id>`，`targetType='fact'`）。
2. `commit` 抛出 `AppError`（`INVALID_INPUT` / `本章存在未解决的硬冲突`）。
3. 拒绝后章节仍 `drafting`、`canonRevisionId=NULL`、故事时间为空；`ledger_version=0`；
   `facts`/`fact_reveals`/`events`/`knowledge`/`foreshadows`/`foreshadow_links` 均 0 行；
   没有 `chapter` 审计；候选仍为 1 条 `pending`，`review_issues` 保持 1 条 open，证明
   canon/ledger/账本未被部分写入。

`finally` 中关闭 registry/数据库并删除临时目录；任务等待使用 5s 上限、5ms 间隔的有界
轮询，不使用固定长等待。

**TDD 记录**：先写测试并以显式错误占位夹具，首次运行为 RED（1 file / 2 tests failed，
`M3 集成测试夹具尚未实现`）；实现夹具后仅剩一处测试自身断言错误（把段标签当成了段内容），
修正后 GREEN（1 file / 2 tests passed）。集成未暴露生产缺陷，本任务未修改任何生产代码。

## M3 范围与限制

- **已实现**：生成草稿后自动抽取（事实/事件/认知/伏笔 + 本章故事时间）与确定性 L0；
  候选持久化（`fact_candidates.kind`，默认 `pending`）；`analysis_status/error` 生命周期
  （`none → running → ready/error`，编辑后 `stale`）；定稿要求 `ready` 且无 open blocker，
  在单个事务内应用高置信度（`>= 0.8`）候选并写入账本；第 N 章状态切片（世界状态、声称与
  信念、角色认知、未回收伏笔）进入上下文；分析 IPC 与编辑器分析面板/定稿门禁。
- **只抽取已知实体**：只能引用已批准蓝图实体 id；未知实体或无逐字引文的条目被丢弃。
  新实体抽取、实体合并与进展线留待 M4+。
- **候选可见但不可处理**：M3 只展示 pending/accepted/rejected 计数与 L0 问题；候选
  接受/拒绝、审阅收件箱、事实覆盖/纠正（`fact_overrides`/`fact_corrections`）留待 M4+。
  因此低置信度候选在 M3 不会进入 Canon。
- **L0 实现的规则**：矛盾的世界事实、使用未习得能力、使用未持有物品、已死亡角色行动、
  时间区间倒置/事件超出本章时间、伏笔回收缺少埋设（六类阻断），以及伏笔逾期未回收警告。
  时间精度不足最多给出 `medium` 待确认，不阻断。
- **推迟（M4+）**：L1/L2/L3 审阅、语义与锚点/节拍覆盖、POV/认知语义、影响分析、
  Canon 修订/回溯、候选接受/拒绝 UI、导入/导出、Canon 例外机制、跨章依赖图。
- **仍然生效**：R17/R18（存活任务禁止项目切换/关闭/删除）；草稿/摘要/候选/问题不进入
  其他章节上下文；Schema v2→v3 前向迁移保留旧数据，更高版本仍 `SCHEMA_TOO_NEW`。
- 详见 `README.md` 的“M3 范围与限制”、`docs/02-data-model.md` §4.10。

## 手动冒烟说明

Task 10 未重复 Electron 手动冒烟：当前环境没有真实 provider/key。M3 UI 行为由
`packages/ui` 的 157 个测试覆盖（含 ChapterPage 34），端到端服务链路（成功入账 + L0 阻断）
由上述集成测试覆盖，`npm run build` 验证三进程构建。需要真实 provider 时可按 README
“手动冒烟（Electron）”执行：生成后等待分析“就绪”，确认第 2 章上下文包含状态切片四段，
并在存在 blocker 时确认定稿被禁用。
