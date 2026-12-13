# Novel Studio

Novel Studio 是一个本地优先的 AI 长篇小说创作工作室。本仓库当前处于 **M1 地基**阶段：
Electron 应用外壳、npm workspaces 包边界、设计 token 占位与测试/构建门禁。

## 环境要求

- Node.js >= 20.19
- npm >= 10

## 目录结构

```
apps/desktop        Electron 主进程、preload、React 渲染进程外壳
packages/core       领域类型、Zod schema、IPC 契约（Task 2 起）
packages/server     SQLite、仓储、AI provider、任务（Task 3 起）
packages/ui         React 界面、设计 token
```

workspace 包名：`@novel-studio/core`、`@novel-studio/server`、`@novel-studio/ui`、
`@novel-studio/desktop`。

## 安装

```bash
npm install
```

## 常用脚本

```bash
npm run dev        # 启动 Electron 开发窗口
npm run build      # electron-vite 构建主进程 / preload / 渲染进程
npm run typecheck  # 所有 workspace 的 tsc --noEmit
npm test           # 所有 workspace 的 Vitest
npm run lint       # ESLint（flat config）
```

## 原生模块

SQLite 使用 `better-sqlite3`，需要在 Electron ABI 下重建：

```bash
npm run rebuild:native
```

`better-sqlite3` 与 `@electron/rebuild` 会在 Task 3 引入；在此之前该脚本会提示命令不存在。

## 设计 token

`packages/ui/src/styles/tokens.css` 当前是 M1 占位版，只包含
`docs/03-ui-design.md` §2 的纸色/墨色/朱砂等基础变量。Task 10 会扩展为完整 token 与主题。
M1 使用纯 CSS，Tailwind 推迟到 M2。

## 提交前检查

```bash
npm run typecheck && npm test && npm run lint
```

提交信息需以 `Co-Authored-By: Claude Code <noreply@anthropic.com>` 结尾。
