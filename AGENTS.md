# Novel Studio 仓库协作指南

用中文向作者汇报。作者关心能否连续写作、手稿是否安全、AI 是否尊重改稿和每章实际成本。以作者可观察的结果衡量进度。

## 开始任务

1. 检查 `git status -sb` 和当前提交，保留已有修改。先读 [ROADMAP.md](ROADMAP.md) 以及本次指定的批次。按需查看 [架构](docs/architecture.md) 和 [测试流程](docs/testing.md)。
2. 用户只要求规划或评审时，不自行实现后续批次。执行批次时聚焦该批验收场景，把相邻问题记入待办。避免顺手重构、改依赖或格式化无关文件。
3. 用 `rg` 定位相关入口和附近的测试。旧设计、M1–M36 记录和原型用于解释历史选择，当前实现以源码、复现结果和最新批次决定为准。无需通读历史档案。
4. 先复现影响作者的行为，补回归测试，再改最小必要范围。历史测试与新需求冲突时，说明原约定并保留对其他数据的保护断言。

## 代码地图

| 任务 | 起点 |
|---|---|
| 窗口、退出、系统密钥 | `apps/desktop/src/{main,preload,renderer}` |
| 类型、枚举、校验、通信 | `packages/core/src/{types,enums,schemas,ipc}.ts` |
| 创作界面 | `packages/ui/src/pages`、`components`、`lib/api.ts` |
| 生成与审阅 | `packages/server/src/ai`、`services`、`jobs` |
| 版本、摘要、事实和导出 | `packages/server/src/repositories` |
| 数据库、项目锁和备份 | `packages/server/src/db`、`projects` |
| 跨模块回归 | `packages/server/src/integration`、`packages/ui/src/test/mockApi.ts` |

## 修改时守住的约定

- 用户的正文优先。保存不得被晚到的模型响应覆盖。正文变化后旧摘要和分析失效，异步结果写入前核对章节、版本和原文。
- 修改已定稿章节应创建修订草稿。保留 `canonRevisionId` 指向的有效定稿，直到新定稿事务成功。导出不能混入草稿，也不能遗漏已有定稿。
- 保留历史版本、用户纠正、章节 ID 与顺序。新增迁移按库级与项目级分开，提供旧库升级和失败恢复测试。不要直接改作者的数据库或手稿。
- IPC 变更同步契约、主进程校验、UI API、mock 和调用测试。普通请求用异步 IPC，关闭前同步写入只用于最后一次正文保存。
- AI 调用沿用服务商解析、预算、用量记录、取消及错误映射。变更提示词时同步版本，验证缺字段、错误输出和重试。自动测试默认使用合成文本、临时库和模拟服务商，不读取真实密钥。
- 延续 TypeScript strict、两空格、单引号、无分号的现有风格。尽量把新业务逻辑放进职责明确的小模块。

## 验证与交付

- 优先跑改动相关的 Vitest 文件。批次结束跑类型检查、全量测试、lint、构建及 `git diff --check`。涉及窗口、原生模块或退出时，另验 Electron。实际执行命令见 [docs/testing.md](docs/testing.md)。
- 报告验证平台、用例、失败原因和未验证范围。模拟模型只能验证程序行为。付费模型、真实手稿和文学质量要分别标注。
- 更新当前批次结果和路线图状态，用户可见操作变化同步 README。后续批次保持待办，直到作者安排。
- 提交聚焦单一目的。按作者要求，foXerw 与 Codex 共同署名。保留用户的 GitHub 作者身份，Codex 参与的提交添加独立尾注 `Co-authored-by: Codex <noreply@openai.com>`，不要沿用旧工具署名。
