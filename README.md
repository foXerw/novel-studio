# Novel Studio

把一个故事想法写成可以逐章修改、定稿和导出的中文小说。AI 提供蓝图、草稿和连续性检查，作者决定剧情走向和最终版本。

**当前处于个人试用阶段。** 需要从源码运行，尚无安装包。建议先用一份副本试写三章，验证模型效果、保存与导出，再投入长篇创作。

[项目进度](ROADMAP.md) · [批次目录](docs/batches/) · [试写与回归检查](docs/testing.md) · [架构](docs/architecture.md) · [开发协作](AGENTS.md)

## 从源码启动

建议使用 Node.js 24 和 npm 11。仓库声明的最低版本为 Node.js 20.19 和 npm 10。

```bash
git clone https://github.com/foXerw/novel-studio.git
cd novel-studio
npm ci
npm run rebuild:native
npm run dev
```

首次安装需要下载 Electron 和 SQLite 原生模块。若本机没有匹配的预编译模块，需准备 Python 和 C++ 编译工具。锁文件使用 npmmirror。

### 从一个想法开始

1. 在书库打开「设置」，填写协议、Base URL、API Key 和默认模型，保存并测试连接。
2. 新建故事，写下人物、冲突和你想保留的细节。选择创作方向并生成蓝图。当前向导在蓝图生成前中断，可能无法从原项目继续，建议保留种子原文。
3. 在蓝图中检查设定、章节顺序与节拍，逐条批准必须发生的剧情，再批准蓝图。批准后可在工作室向书末追加章节，已有章节暂不支持直接重排。
4. 选择一章，展开「上下文预览」检查 AI 将看到的内容，按需补充本章指令，点击「生成本章」。
5. 修改正文后停笔约 600 毫秒自动保存，也可按 Ctrl+S 或 ⌘S。重新分析会根据改后的正文更新摘要和事实候选。检查提示，解决阻断问题后定稿。
6. 打开下一章，检查上一章摘要、结尾和角色状态。需要改前文时，从定稿开始修订。

### 从旧稿开始

书库的「导入」支持 Markdown、UTF-8 纯文本、DOCX、项目文件夹与项目 ZIP。导入多文件时建议用 `001.md`、`002.md` 等补零命名，先在预览中核对顺序。

手稿按定稿导入，摘要取每章开头最多 200 个字符。此时没有自动建立人物和事实账本。可手工追加章节，续写前建议把关键设定写入本章指令。

### 模型与费用

支持 OpenAI 兼容接口和 Anthropic。使用本地 Ollama 时，选择 OpenAI 兼容，地址填写 `http://localhost:11434/v1`，模型填写本机已有的名称。如果本地服务无需鉴权，可填写占位 Key。

「测试连接」检查模型列表接口。请先用短故事验证结构化生成和抽取。生成、抽取、审阅与失败重试都可能产生费用。未定价模型只统计 Token。当前全局预算是各项目的默认限额，无法限制所有项目的合计消费。

## 手稿、隐私与备份

- 每本书位于系统文档目录的 `Novel Studio` 下。项目数据库保存正文、草稿、版本、分析和上下文。书库索引和加密保存的 API Key 位于 Electron 的 `userData` 目录。
- 使用远程 AI 时，故事种子、正文和相关设定等会发送给所选服务商。本地保存不代表离线推理。
- 在「一致性」里导出 Markdown、DOCX、ePub、PDF 或 JSON。修订中的章节沿用上一版定稿。未曾定稿的草稿不进入出版稿。JSON 用于导出规划、设定、摘要与账本。
- 在「备份」里创建项目快照或导出项目 ZIP。ZIP 含项目数据库和历史资料，分享正文请使用出版导出。重要手稿另存一份到其他磁盘。
- 正常关闭时会尝试保存尚未落盘的章节修改。进程被强杀或断电仍可能丢失最近输入。历史项目已有的错误摘要需逐章核对。

## 开发与验证

Electron 和系统 Node 使用不同的原生模块 ABI。若出现 `NODE_MODULE_VERSION` 错误，按下表切换。

| 目的 | 命令 |
|---|---|
| 从桌面环境切回 Node 测试 | `npm rebuild better-sqlite3` |
| 类型、测试、静态检查和构建 | `npm run typecheck && npm test && npm run lint && npm run build` |
| 一致性规则样例 | `npm run eval:l0` |
| 切回 Electron 并打开开发窗口 | `npm run rebuild:native && npm run dev` |

`npm run build` 生成桌面应用的主进程、preload 和界面文件，输出到 `apps/desktop/out`。验证方案与已知限制见[测试说明](docs/testing.md)。

## 文档

[文档地图](docs/00-overview.md) 区分当前实现和早期设计。M1–M36 的开发过程可查阅[历史计划](docs/superpowers/plans/)和[旧版 README](https://github.com/foXerw/novel-studio/blob/09273a4d07dc1ef05b5e52cc236d803390174a90/README.md)。
