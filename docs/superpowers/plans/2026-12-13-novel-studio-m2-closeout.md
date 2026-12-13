# Novel Studio M2 收尾记录（2026-12-13）

> 范围：Task 12 — 首章端到端集成测试、文档与 M2 收尾。基线 `69a7de9`
> （`feat/m2-chapters`，Tasks 1–11 已完成）。
> 环境：Windows 11，Node v24.22.3，npm 11.19.1，npm workspaces。

## 门禁结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 4 个 workspace（core / server / ui / desktop）全部 0 错误 |
| `npm test` | 37 个测试文件、411 个测试全部通过（core 39 / server 246 / ui 126） |
| `npm run lint` | 0 错误（退出码 0） |
| `npm run build` | electron-vite 构建 main / preload / renderer 成功 |

## 集成测试

新增 `packages/server/src/integration/m2Flow.test.ts`。夹具使用临时工作区与真实的
`library.db`（v1 迁移）和 `project.db`（v2 迁移）、`ProjectRegistry`、真实仓储/服务/任务；
唯一替身是注入 `resolveAi` 的 `FakeAiProvider`，全程无网络。蓝图直接通过
`BlueprintRepository.saveDraft` + `must` 锚点审批 + `approve()` 构建（1 卷 2 章），
不经过 AI。

覆盖链路：

1. **物化**：`ChapterService.list()` 前 `chapters` 行数为 0；调用后得到 2 章且顺序正确，
   `chapters` 行数为 2；再次 `list()` 返回相同 id，`ON CONFLICT DO NOTHING` 不重复物化。
2. **第 1 章定稿前**：第 2 章上下文预览含 `chapter-plan`，但没有 `summary:*` 或
   `previous-ending` 段。
3. **生成第 1 章**：`ChapterJobService.startGenerate` 写入 `generation` 任务；
   `waitForJob` 以 5s 上限、5ms 间隔轮询到 `done`。草稿 revision 为 `draft` / `ai` /
   `fake-model`；摘要存在但 `summaries.status='draft'`（仅一条 draft 行）。生成提示词包含
   `## 本章计划`、`## 锚点`，不含 `## 近章摘要`。
4. **草稿不泄漏**：生成后第 2 章预览仍无 `summary:*` / `previous-ending`；序列化后的预览
   不含 `第一章摘要。`，也不含正文独有标记。
5. **原子定稿**：`ChapterService.commit` 后章节为 `canon`，`canonRevisionId` 指向该
   revision，revision 为 `canon`，摘要提升为 `active`；`project.ledger_version` 从 0 变为 1；
   `audit_log` 恰好一条 `chapter` / `approve`。
6. **定稿后上下文**：第 2 章预览出现 `summary:<第 1 章 id>` 段且包含 `第一章摘要。`，
   同时 `previous-ending` 段包含第 1 章正文结尾标记与 `第一章终。`。
7. **用量归属**：`usage_ledger` 恰好 1 行，`project_id` 为当前项目、`feature='generation'`、
   provider/model 与 token 数（120/80）同注入值一致。

`finally` 中关闭 registry/数据库并删除临时目录；轮询有界，不使用固定长等待。

**TDD 记录**：先写测试并以显式错误占位夹具，首次运行为 RED（1 file / 1 test failed，
`M2 集成测试夹具尚未实现`）；实现夹具后 GREEN（1 file / 1 test passed）。集成未暴露生产
缺陷，本任务未修改任何生产代码。

## M2 范围与限制

- **已实现**：批准蓝图物化卷/章、章节清单与章计划、预算化上下文预览、非流式
  `{ content, summary }` 草稿生成、Markdown 文本域编辑器（防抖自动保存）、原子定稿，
  以及仅 canon 正文 / `active` 摘要进入后续章节上下文。
- **已批准蓝图即 M2 计划**：无 AI 规划调用、滚动规划或规划变更提案；章节物化后蓝图
  重新生成与规划项编辑均被锁定。
- **严格草稿/Canon 分离**：`summaries.status='draft'` 只用于编辑展示，不进入上下文；
  定稿在单个 SQLite 事务内完成版本、摘要、章节、`ledger_version` 与审计写入。
- **M2 未实现（推迟 M3+）**：事实账本、L0/L1 审阅、影响分析、Canon 修订、导入/导出、
  多服务商管理、章节重排、流式生成、行内 AI 改写、TipTap、Tailwind、场景偏移与本地撤销
  历史；孤儿任务恢复/清理；理解阶段锚点/空白编辑、跳过/混合方向、每次生成/每项目设置；
  userData 路径迁移/清理。
- 详见 `README.md` 的“M2 范围与限制”与 `docs/02-data-model.md` §4.9。

## 手动冒烟说明

Task 12 未重复 Electron 手动冒烟：当前环境没有真实 provider/key。M2 UI 行为由
`packages/ui` 的 126 个测试覆盖（含 StudioPage 17、ChapterPage 8），端到端服务链路由
上述集成测试覆盖，`npm run build` 验证三进程构建。需要真实 provider 时可按 README
“手动冒烟（Electron）”执行。
