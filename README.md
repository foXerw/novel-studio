# Novel Studio

Novel Studio 是一个本地优先的 AI 长篇小说创作工作室。本仓库当前处于 **M2 首章垂直切片**
阶段：在 M1 的库首页与项目生命周期、AI 服务配置，以及“故事种子 → AI 理解 → 方向选择 →
故事蓝图 → 锚点/蓝图审批”闭环之上，已打通“批准蓝图 → 章节草稿 → 编辑 → 原子定稿”的
首章流程。

## 环境要求

- Node.js >= 20.19
- npm >= 10

## 目录结构

```
apps/desktop        Electron 主进程、preload、React 渲染进程外壳
packages/core       领域类型、Zod schema、IPC 契约
packages/server     SQLite、仓储、AI provider、任务与蓝图服务
packages/ui         React 界面、设计 token、页面与组件
docs/               设计、数据模型、UI 与用户流程规格
```

workspace 包名：`@novel-studio/core`、`@novel-studio/server`、`@novel-studio/ui`、
`@novel-studio/desktop`。

## 安装与首次运行

```bash
npm install
npm run rebuild:native   # 为 Electron ABI 重建 better-sqlite3
npm run dev              # 启动 Electron 开发窗口
```

生产构建：

```bash
npm run build
```

### 未来打包（尚未实现）

打包器（electron-builder 等）接入时，必须把 `better-sqlite3` 作为运行时依赖随包分发，并针对
目标 Electron ABI 重建。它已由 `apps/desktop/electron.vite.config.ts` 外部化，不能打进
main bundle。

### 原生模块（better-sqlite3）ABI 顺序

`better-sqlite3` 是原生模块，Electron 与系统 Node 使用不同的 ABI，同一份二进制不能
同时服务两者，因此顺序很重要：

1. `npm install` 安装的二进制默认匹配系统 Node；`npm test`（Vitest 在系统 Node 中运行）
   可以直接使用。
2. **启动 Electron 前**先执行 `npm run rebuild:native`，把二进制重建为 Electron ABI。
   否则主进程加载 SQLite 会失败（`NODE_MODULE_VERSION` 不匹配），应用无法打开库或项目。
3. **Electron 冒烟结束后**、重新跑 Node 测试前，执行 `npm rebuild better-sqlite3`
   恢复系统 Node ABI，否则 `npm test` 会加载失败。

系统 Node 下的快速加载检查：

```bash
node -e "const D=require('better-sqlite3'); new D(':memory:').close(); console.log('node sqlite ok')"
```

Electron 内的加载由下方手动冒烟验证。

## AI 配置

设置页填写 **协议 / Base URL / API Key / 默认模型**，并可“测试连接”。

- 协议：`OpenAI 兼容` 或 `Anthropic`。
- 本地 Ollama：协议选 `OpenAI 兼容`，Base URL 填 `http://localhost:11434/v1`（按本机
  Ollama 配置调整），默认模型填本地模型名（如 `qwen2.5:7b`）；API Key 可填任意占位值，
  Ollama 不校验。
- API Key 只在主进程写入 OS 加密存储（Electron `safeStorage`），渲染进程永远拿不到明文；
  设置页只显示掩码，保存后输入框保持为空，修改已有服务商时需要重新输入 Key。
- 测试连接失败会返回中文归因（认证失败 / 超时 / 网络等）。

**FakeAiProvider 仅用于自动化测试**：测试通过注入 `resolveAi` 返回假 provider，不会读取
真实配置；生产/手动流程必须配置真实服务商，或使用本地 OpenAI 兼容 mock。

## 常用脚本与门禁

```bash
npm run dev        # 启动 Electron 开发窗口（需 Electron ABI）
npm run build      # electron-vite 构建主进程 / preload / 渲染进程
npm run typecheck  # 所有 workspace 的 tsc --noEmit
npm test           # 所有 workspace 的 Vitest（需系统 Node ABI）
npm run lint       # ESLint（flat config）
```

提交前必须全部通过：

```bash
npm run typecheck && npm test && npm run lint && npm run build
```

提交信息需以 `Co-Authored-By: Claude Code <noreply@anthropic.com>` 结尾。

## 手动冒烟（Electron）

前置：

- `npm run rebuild:native` 已执行（Electron ABI）。
- 已配置可用的 AI 服务商（真实 provider/key，或本地 OpenAI 兼容 mock）。
- 没有 provider/key 时无法完成 AI 步骤；此时以集成测试
  `packages/server/src/integration/m1Flow.test.ts`（intake → generate → 审批 → 切换项目 →
  用量账本）和 `packages/server/src/integration/m2Flow.test.ts`（物化 → 生成草稿 → 编辑 →
  原子定稿 → 后续章节上下文）作为等价验证。

清单：

1. `npm run dev` 启动，确认窗口出现、库首页正常加载（说明原生 SQLite 加载成功）。
2. 新建项目 A：填写书名/种子 → “让 AI 理解” → 查看理解结果 → 选择方向 → 生成蓝图。
3. 进入蓝图审阅：逐条批准全部 `must` 锚点 → 批准蓝图 → 返回库首页。
4. 新建项目 B：打开后蓝图应为空（项目 A 的数据不会串入）。
5. 重新打开项目 A：蓝图仍为已批准状态。
6. 进入章节工作室：确认卷/章清单、本章计划与预算化上下文预览正常显示。
7. 对第 1 章点“生成本章”，等待完成后自动进入编辑器；修改正文并等状态显示“已保存”。
8. 再次修改后立刻点“返回工作室”，重新打开同一章，确认刚才的修改仍在（返回前会先保存）。
9. 点“定稿”，确认编辑器转为只读；回到工作室打开第 2 章，确认上下文预览包含第 1 章的
   近章摘要与上一章结尾。
10. 退出应用后执行 `npm rebuild better-sqlite3` 恢复系统 Node ABI，再跑一次全部门禁。

注意：

- 存在处于 queued/running 的任务（蓝图或章节生成）时，R17 会阻止打开/关闭/删除项目；
  请先取消或等待任务完成。
- 重启后遗留的 queued/running 任务行会保留且不阻塞导航（M1/M2 均不恢复任务），
  恢复/清理留待后续里程碑（M3+）。

## M1 范围与限制

- 已实现：库首页与项目生命周期、AI 设置与加密 Key、种子 → AI 理解 → 方向 → 蓝图、
  锚点逐条审批与蓝图整体审批、用量账本、单进程任务队列、蓝图审阅 UI。
- M1 蓝图审阅后不会生成章节或后续规划；首章垂直切片见下方“M2 范围与限制”。
- 仍未实现（M3+）：事实账本、审阅收件箱、影响分析、规划审阅 UI、导入/导出、
  多服务商管理。
- **R17**：同一时间只打开一个项目；本进程存在任何存活任务（蓝图或章节生成）时禁止
  切换/关闭/删除项目。
- **孤儿任务行**：进程退出时仍在 queued/running 的任务会保留在 `jobs` 表；M1/M2 都不会
  恢复，也不会因此阻塞导航；恢复/清理留待后续里程碑（M3+）。
- AI 设置当前是单服务商表单；修改已有服务商必须重新输入 Key（明文永不回填）。
- **种子不会丢**：开始 AI 理解时，原始种子写入 `project.seed_text`；新建向导在种子步骤把
  书名/种子保存为本地草稿（localStorage），项目创建并开始 intake 后清除草稿。
- **Schema 保护**：`library.db` / `project.db` 记录的最高 schema 版本高于当前应用支持的
  版本时，以 `SCHEMA_TOO_NEW` 拒绝启动/打开，避免旧版本写坏新数据。
- 理解阶段的锚点/空白当前只读（R20）：可先在蓝图审阅中编辑锚点；理解阶段编辑留待后续
  里程碑（M3+）。
- 生成蓝图前必须选择一个方向；跳过/混合方向留待后续里程碑（M3+）。
- 生成设置固定为 director / standard / 默认模型；每次生成/每项目的设置留待后续里程碑
  （M3+）。
- `jobs.prompt_version_id` 与 `audit_log.prompt_version_id` 列已预留，M1/M2 均不写入。
- `package-lock.json` 在当前环境有意通过 `registry.npmmirror.com` 解析；未提交 `.npmrc`。
- `app.setName` 已接入；userData 路径迁移/清理留待后续里程碑（M3+）。
  `%APPDATA%/@novel-studio/desktop` 下已有的冒烟数据保持不动。

## M2 范围与限制

- **已实现（M2）**：批准蓝图后物化卷/章 → 章节清单与章计划 → 预算化上下文预览 →
  非流式生成 `{ content, summary }` 草稿 → Markdown 编辑器防抖自动保存 → 原子定稿。
  定稿后只有 canon 正文与 `active` 摘要会进入后续章节上下文；生成用量按项目归属，
  `feature=generation`。
- **已批准蓝图即 M2 计划**：不做 AI 规划调用、滚动规划或规划变更提案；章节物化后，
  重新生成蓝图与编辑规划项都会被锁定，避免章节与计划漂移。
- **编辑器**：Markdown 文本域。TipTap、流式生成、行内 AI 改写、场景偏移与本地撤销历史
  推迟到 M3+。
- **生成**：结构化非流式输出；一次只处理当前一章，暂不支持批量或跨章并行生成。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含 `generation`）时禁止打开/关闭/删除
  项目；重启后遗留的 queued/running 任务行不阻塞导航（M2 不恢复任务）。
- **草稿与 Canon 严格分离**：未定稿版本/摘要（`summaries.status='draft'`）不会进入任何
  章节上下文；定稿是一个 SQLite 事务，版本、摘要、章节、`ledger_version` 与审计日志同时
  提交。
- **尚未实现（M3+）**：事实账本、L0/L1 审阅、影响分析、Canon 修订、导入/导出、
  多服务商管理、章节重排；孤儿任务恢复/清理；理解阶段锚点/空白编辑、跳过/混合方向、
  每次生成/每项目设置；userData 路径迁移/清理；Tailwind。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m2Flow.test.ts` 作为
  等价验证：临时工作区 + 真实仓储/服务/任务 + `FakeAiProvider`，全程无网络。

## 设计与技术栈

M1/M2 使用 React 19 + 纯 CSS 设计 token（`packages/ui/src/styles/tokens.css`），尚未引入
Tailwind（留待后续里程碑）。SQLite 使用 WAL、外键约束与 forward-only 迁移；库迁移以打包
SQL 形式随主进程分发。
