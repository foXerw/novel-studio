# Novel Studio

Novel Studio 是一个本地优先的 AI 长篇小说创作工作室。本仓库当前处于 **M14 审阅收件箱批量驳回**
阶段：在 M1 的库首页与项目生命周期、AI 服务配置，以及“故事种子 → AI 理解 → 方向选择 →
故事蓝图 → 锚点/蓝图审批”闭环，M2 的“批准蓝图 → 章节草稿 → 编辑 → 原子定稿”首章流程，
M3 的章节抽取、确定性 L0 硬冲突、候选持久化、Canon 应用高置信度事实与下一章状态切片，
M4 的手动章级（L1）语义审阅与问题驳回、草稿候选接受/拒绝、生成上下文快照检查器、项目级
token 用量，M5 的已定稿章节分支修订与影响预览、确定性事实依赖影响分析、change set/
影响项/一致性债、修复草稿任务、事实纠正与持久 override（抑制/替换/补充）、带理由和范围且
可撤销的 L0 硬冲突例外，M6 的项目级文风档案（生成上下文与 L1 提示词注入）、预算化的
卷级（L2）与全书（L3）建议性审阅及项目级审阅收件箱、Canon 导出快照（M6 起支持
Markdown/JSON，M8 扩展 DOCX/ePub，含未解决阻断影响项门禁与库级导出账本）和项目重开时的
孤儿任务清理，以及 M7 的故事医生（自然语言事实账本修正提案：预算化只读上下文、严格 AI
输出校验与持久化提案、只读影响预览、原子应用/拒绝/撤销，绝不修改章节正文或摘要）和章节
版本历史与回滚（列出全部版本、从 `superseded` 历史版本创建逐字节复制的新草稿并回退历史
摘要、记录 `rollback` 审计，经正常分析+定稿后恢复账本，旧版本永久保留）之上，M8 加入
项目文件夹导入（把已有 Novel Studio 项目文件夹克隆到本地书库并获得新项目 id，源文件夹不被
修改，`project.lock` 不复制）、Markdown/纯文本手稿导入（预览切章 → 创建项目与已批准最小
蓝图 → 章节定稿/版本/摘要/审计与同步计数，导入阶段不调用 AI、不生成事实），以及基于既有
Canon 导出快照流程的 DOCX（最小 OOXML）与 ePub 3 出版导出（仅含已定稿章节，沿用未解决
高严重度阻断影响项门禁与 `running`→`done`/`error` 导出账本）之上，M9 再加入项目备份与恢复
（列出/立即备份/恢复/删除、可配置保留数量 1–50、打开/关闭/每日首次打开/迁移前自动快照）
以及项目压缩包 `.zip` 的导出与安全导入（`VACUUM INTO` 一致快照、新项目 id 克隆、排除锁/
备份/导出快照、严格 ZIP 校验与失败清理）之上，M10 再加入基于嵌入 TrueType 字体的 PDF 出版
导出（Type0/Identity-H CID 字体、CIDToGIDMap、ToUnicode、完整字体程序 Flate FontFile2、
A4 排版与分页，沿用 canon-only 快照、阻断门禁与导出账本，支持系统字体发现与环境变量覆盖）之上，M11 再加入成本透明、预算控制与多服务商管理：模型价格
档位（CNY / 百万 tokens）自动估算 `usage_ledger.cost_estimate`，项目/全局月度预算（UTC 自然月）
在每次 AI 调用前由统一守卫检查并按“提醒/阻断”处理（阻断返回 `BUDGET_EXCEEDED`），设置页支持
多服务商列表/新增/编辑/设为默认/停用启用/删除、价格档位 CRUD 与全局预算，工作室新增“成本”页
展示月度概览、按功能花费与项目预算覆盖，章节审阅成本页显示 CNY 估算之上，M12 再加入按功能
模型路由：8 个可路由 AI 功能（蓝图、生成、抽取、L1 审阅、L2 审阅、L3 审阅、影响分析、故事医生）
可在设置页按功能覆盖模型（全局存于 `library.db.app_settings.ai.featureModels`，空值跟随服务商
默认模型），每个 AI 任务调用按功能解析模型并继续经过预算守卫；同一任务内的生成与抽取/影响修复
与抽取分别解析、分别记录实际模型与成本；设置页新增“按功能模型覆盖”区块（生效模型与价格档位
提示、保存/清除与本地校验），IPC 80 → 82 之上，M13 再加入 DOCX 手稿导入：单个 `.docx` Word
文档或混合 `.docx`/Markdown/纯文本的平铺文件夹可走既有“解析手稿 → 手稿预览 → 导入手稿”流程，
服务端以无依赖 ZIP/XML 解析读取 `word/document.xml`（严格 UTF-8、标签配对与实体解码、跳过批注/
修订删除/域指令/文本框/回退内容），将 Heading 1–3 样式或大纲级别 0–2/标题样式段落转为 `#`/`##`/
`###` 标题并把段落转成正文文本，由手稿解析器同时按 Markdown 标题与 `第N章` 段落切章；导入仍为
最小批准蓝图 + 全已定稿章节 + 确定性摘要，不调用 AI、不生成事实；IPC 保持 82，Electron 手稿
选择器与导入页文案加入 DOCX 之上，M14 再加入审阅收件箱批量驳回：新增 `reviews:inboxDismissMany`
通道（IPC 82 → 83），服务端对多选问题共享同一驳回理由做全量校验（空理由、空选择、缺失/非待处理/
L0 硬冲突均整批拒绝且不产生部分更新）后在一个事务内全部置为已驳回并返回刷新后的收件箱；审阅
收件箱页为可驳回的待处理问题增加复选框与“批量驳回”操作条（仅对当前筛选下的可驳回问题全选、
已选计数、共享理由、本地空理由校验、成功/失败/进行中状态，筛选变化清空选择，单条/刷新后裁剪
选择）。
影响分析仍只覆盖确定性事实依赖；导入时的 AI 抽取候选、Bible/规划/锚点影响、LLM 语义影响与
递归依赖闭包、自动模型路由（启发式/按复杂度）、服务商故障切换/重试、按功能选择不同服务商、
调用前成本预估/Token 上限、多币种、批量收件箱例外/其它批量动作与导出取消、自动 L2 触发、
新实体抽取/实体
合并/实体进展线、评测 harness、规划/锚点编辑、系列/多窗口、备份锁定/独立于打开的后台定时备份、
userData 路径迁移/清理留待 M15+。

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
- 多个服务商：设置页“服务商列表”支持新增、编辑、设为默认、停用/启用与删除（默认服务商不可
  停用；删除默认后默认顺延到最早创建的剩余服务商；停用服务商不参与 AI 调用，重新保存并输入
  新 Key 可重新启用）。
- 成本与预算：“价格档位”按元 / 百万 tokens 配置输入、输出与可选缓存输入价格（未定价模型仍记录
  token 但不计入花费估算）；“全局预算”设置月度限额（留空不限）与超预算处理（提醒 / 阻断）。
- 按功能模型路由：设置页“按功能模型覆盖”列出蓝图、生成、抽取、L1 审阅、L2 审阅、L3 审阅、
  影响分析、故事医生 8 个功能，可分别填写模型名（留空/清除则使用默认服务商的默认模型）并保存，
  每行显示当前生效模型与其价格档位提示；路由只替换模型名，服务商、Base URL 与 Key 仍使用默认
  服务商，预算守卫照常生效。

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
  用量账本）、`packages/server/src/integration/m2Flow.test.ts`（物化 → 生成草稿 → 编辑 →
  原子定稿 → 后续章节上下文）、`packages/server/src/integration/m3Flow.test.ts`
  （生成 → 自动抽取/L0 → 高置信度候选仅在定稿入账 → 状态切片进入下一章上下文；L0 硬冲突
  阻止定稿且账本不变）、`packages/server/src/integration/m4Flow.test.ts`
  （L1 审阅/驳回去重 → 候选接受/拒绝 → 定稿；上下文快照与项目用量；L1 不阻断而 L0 blocker
  仍阻断）、`packages/server/src/integration/m5Flow.test.ts`（修订 → 预览无写入 → 定稿 →
  下游 stale → 修复草稿 → 重新定稿；事实抑制/替换/补充与重分析 override；L0 例外/撤销；
  首章定稿无 change set 与依赖重建）和 `packages/server/src/integration/m6Flow.test.ts`
  （文风档案保存 → 上下文/L1 提示词注入与缺席对照；L2 卷级（仅未回收伏笔）/L3 全书（全部
  伏笔）审阅任务 → 收件箱映射、驳回去重与替换 → 无账本写入；导出门禁（写 `error` 账本行）
  → 解决 → Markdown/JSON 快照与 `done` 账本行 → 未支持格式拒绝（写 `error` 账本行））、
  `packages/server/src/integration/m7Flow.test.ts`（故事医生 `story_doctor` 任务 → 提示词安全与
  只读预览 → 应用/撤销/拒绝与无效 AI 输出；版本历史 → 回滚草稿 → 分析+定稿）与
  `packages/server/src/integration/m8Flow.test.ts`（手稿预览/导入 → 已批准最小蓝图、canon
  章节/摘要/审计与失败清理；独立项目文件夹克隆导入 → 新 id/清单与 DB id 改写/锁定文件排除/
  源不变/重复导入/错误源拒绝；DOCX/ePub 阻断门禁 → 解决 → ZIP 结构/清单/mimetype/章节内容与
  草稿排除 → Markdown/JSON 仍可用 → PDF 导出与导出账本）与
  `packages/server/src/integration/m10Flow.test.ts`（PDF 导出：字体嵌入/文本保真/草稿排除、
  阻断门禁、未知格式与缺失字体账本语义、五种格式共存、IPC 端到端）作为等价验证。

清单：

1. `npm run dev` 启动，确认窗口出现、库首页正常加载（说明原生 SQLite 加载成功）。
2. 新建项目 A：填写书名/种子 → “让 AI 理解” → 查看理解结果 → 选择方向 → 生成蓝图。
3. 进入蓝图审阅：逐条批准全部 `must` 锚点 → 批准蓝图 → 返回库首页。
4. 新建项目 B：打开后蓝图应为空（项目 A 的数据不会串入）。
5. 重新打开项目 A：蓝图仍为已批准状态。
6. 进入章节工作室：确认卷/章清单、本章计划与预算化上下文预览正常显示。
7. 对第 1 章点“生成本章”，等待完成后自动进入编辑器；生成任务会自动执行章节抽取与
   L0 检查，分析面板应显示“就绪”及候选计数；修改正文并等状态显示“已保存”。
8. 再次修改后立刻点“返回工作室”，重新打开同一章，确认刚才的修改仍在（返回前会先保存）。
   编辑后分析状态会变为“已过期”，需先“重新分析”才能定稿。
9. 若第 8 步后分析为“已过期”，先点“重新分析”并等待“就绪”。在章级审阅面板点“运行章级
   审阅”，确认 L1 运行完成并显示问题；在“审阅”页驳回一条并填写理由，重跑后该问题不再
   出现。“上下文”页应显示生成时保存的快照（sections/tokens/budget/droppedFor）；“成本”页
   应显示 generation/extraction/review_l1 的 token 合计。
10. 在“候选”页接受一条低置信度候选、拒绝另一条，然后点“定稿”。定稿后确认编辑器转为
    只读、接受项进入账本、拒绝项不进入，审阅面板出现“事实”页可查看已入账事实；回到工作室
    打开第 2 章，确认上下文预览包含第 1 章近章摘要、上一章结尾，以及已入账的世界状态/
    声称与信念/角色认知/未回收伏笔。
11. M5 修订链路：打开已定稿第 1 章，点“修订本章”，确认编辑器出现新的草稿版本且可编辑；
    修改正文（例如删去支撑某条能力事实的描写）并点“重新分析”等待“就绪”；点“预览影响”，
    确认列出受影响的下游章节、严重度与建议，且此时一致性页尚未新增 change set/影响项；
    点“定稿”，确认旧 canon 版本与摘要变为历史、旧事实被替换、账本版本递增。
12. 一致性页修复链路：从工作室进入“一致性”，确认出现第 1 章修订 change set、受影响下游
    章节的 stale/“待修复”标记与待处理影响项；对下游影响项点“生成修复草稿”，等待 `impact`
    任务完成；打开新草稿确认“上下文”页含“本章现有正文”段；复核并定稿后，确认影响项变为
    “已应用”、change set 归档、下游章节恢复“一致”。
13. 事实纠正与 override：打开已定稿章节的“事实”页，填写理由后抑制一条事实（确认出现
    “正文与作者修正不一致”影响项且本章/下游标 stale）、替换一条事实、补充一条事实；确认
    override 列表更新、账本版本递增。可再点“修订本章”并重新分析，确认被抑制事实不进入
    候选、补充事实以“作者修正”候选（置信度 1）出现。
14. L0 例外：单独场景（另一章或另一项目）生成/分析出含 blocker 级 L0 硬冲突的草稿，确认
    定稿按钮禁用并显示原因，界面没有驳回操作；填写理由并选择范围后点“标为例外”，确认问题
    变为“已标例外”、上下文预览出现“作者声明例外”段；定稿成功后在该问题处点“撤销例外”，
    确认问题恢复未处理，且后续新草稿仍会被阻断。
15. M6 文风档案：打开“文风档案”页，填写视角、时态、叙述距离、语气、句长节奏、用词偏好、
    对话风格、禁用表达（每行一条）与风格样章后点“保存”，确认保存成功；返回工作室打开某章
    确认上下文预览出现“文风档案”段且包含所填字段与禁用表达；对该章运行章级审阅，确认审阅
    正常完成（`review_l1` 用量计入项目）且编辑/定稿不受阻碍。
16. M6 长线审阅与收件箱：进入审阅收件箱，对第一卷运行卷级（L2）审阅，等待 `review` 任务
    完成，确认收件箱出现 L2 问题并映射到具体章节/卷；填写理由驳回一条问题；再运行同一卷，
    确认已驳回的问题不再出现、其余旧问题被“已被新一轮卷级审阅替换”关闭并生成新一轮问题。
    再运行全书（L3）审阅，确认出现 L3 问题、用量记录 `review_l2`/`review_l3`，且 L2/L3 问题
    不阻断定稿或导出。
17. M6/M8 导出门禁：在一致性页保留或制造一条未处理（pending）的 `blocker` 影响项，确认一致性
    页“导出”区的“导出 Markdown”/“导出 JSON”/“导出 DOCX”/“导出 ePub”四个按钮全部禁用，
    并显示提示“存在未处理的高严重度影响项，暂不能导出。”（`exports:snapshot` 服务端对直接
    调用返回的 typed 错误 `存在未解决的高严重度一致性影响项，暂不能导出` 并记录一条 `error`
    导出账本行、不建目录，由服务/IPC 自动化测试覆盖，界面在按钮禁用时不会发起调用）；将影响项
    驳回或标为例外后四个按钮恢复可用。
18. M6/M8 导出：在一致性页“导出”区分别点击“导出 Markdown”“导出 JSON”“导出 DOCX”与
    “导出 ePub”，确认项目文件夹 `exports/<id>/` 生成快照——Markdown 含 `manifest.json` 与
    `manuscript/NNN-标题.md`；JSON 含 `bible.json`/`plan.json`/`facts.jsonl`/
    `foreshadows.json`/`summaries.json` 与 `manifest.json`；DOCX 含 `manifest.json` 与
    `<安全书名>.docx`（ZIP 内 `[Content_Types].xml`/`_rels/.rels`/`word/document.xml`，
    标题、章节标题与正文以 XML 转义）；ePub 含 `manifest.json` 与 `<安全书名>.epub`（ZIP 内
    `mimetype` 首先且不压缩为 `application/epub+zip`，另有 `META-INF/container.xml`、
    `OEBPS/content.opf`、`OEBPS/nav.xhtml`、`OEBPS/styles.css`、`OEBPS/chapter-NNN.xhtml`）；
    确认 canon 章节正文/摘要/账本只包含已定稿内容（草稿正文、草稿摘要与 drafting 章节不出现，
    正文与 canon 版本一致），但 `plan.json` 仍包含全部已批准计划项（含未定稿章节的计划元数据）；
    成功写出后 `library.db` 导出账本新增一条 `done` 行且 `path` 存在。每次导出调用都会先写
    `running` 行再转为 `done`/`error`：格式/门禁/无 canon 等前置拒绝写 `error` 行但不建目录；
    收集/写出/账本终态更新失败时清理目录、尽力写 `error` 行并返回 `导出失败，请稍后重试`。
    界面提供 Markdown/JSON/DOCX/ePub/PDF 五个导出按钮（PDF 由 M10 支持，见步骤 28）；
    未知格式的直接调用在账本启动前以 `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照`
    拒绝（不写账本行、不建目录）。
19. M6 孤儿任务（可选）：在任务运行期间直接退出应用后重新打开项目，确认遗留的
    queued/running/paused 任务被标记为 `error`（应用重启，任务已中断），不阻塞导航，也不会
    自动恢复。
20. M7 故事医生：在已批准蓝图且至少有一章已定稿的项目中，从工作室侧栏进入“故事医生”
    （提示 `故事医生只修正事实账本，不修改章节正文。`），输入例如
    `林昼在第 1 章还没有学会灵视，请把这条能力设定从账本里移除。` 并点“生成修正提案”；
    等待 `story_doctor` 任务完成，确认“历史提案”新增待处理 run、详情显示“理解”、提案
    （章节、目标事实、理由、置信度）与“影响预览”，且应用前账本/章节版本/摘要未变化（可在
    章节“事实”页与“版本历史”核对）。点“应用修正”，确认 run 变为“已应用”、页面不再展示
    “影响预览”区域（仅待处理的 proposed run 显示；无影响时显示 `未影响下游章节`）；打开该章“事实”页确认目标事实被
    抑制/替换/补充与 override 生效，进入“一致性”页确认出现本章正文不一致（仅抑制/替换）
    与下游影响项，且章节正文与摘要不变；点“撤销修正”，确认 run 变为“已撤销”、事实恢复、
    override 撤销，一致性页待处理影响项关闭（`故事医生修正已撤销`）；再生成一条提案并点
    “拒绝提案”，确认变为“已拒绝”且账本不变。项目成本页应出现 `story_doctor` 用量。
21. M7 版本历史与回滚：打开已定稿章节，先点“修订本章”创建复制当前定稿的草稿分支，修改正文
    （以形成与第 1 版不同的第 2 版），点“重新分析”等待“就绪”后再点“定稿”，形成历史版本。
    在编辑器“版本历史”中确认列出当前定稿与历史版本（`当前版本`/草稿/定稿/历史标记）；对历史
    版本点“回滚到此版本”并“确认回滚”，确认提示 `已创建回滚草稿：使用历史版本正文，请分析后定稿。`，
    章节变为草稿且正文逐字节等于历史版本、摘要回退到该历史版本摘要、canon 仍指向旧定稿；
    此时直接点“重新分析”等待“就绪”，再点“定稿”，确认新版本成为当前定稿、旧版本保留为历史、
    账本事实恢复为历史版本内容且产生 chapter 范围 change set。非已定稿章节/当前定稿/已有草稿等
    typed 错误（`只有已定稿章节可以回滚`/`目标版本已是当前定稿`/`章节已有未定稿的草稿`）
    由服务与 IPC 自动化测试覆盖。
22. M8 导入项目文件夹：在库首页点“导入”进入导入页，切到“导入项目文件夹”标签页；点
    “选择文件夹”或直接填写包含 `project.json` 与 `project.db` 的项目文件夹路径，点
    “导入项目文件夹”，确认自动打开导入后的新项目——书库新增一条项目行（新项目 id 与原项目
    不同，源文件夹与其 `project.json`/`project.db` 不被修改，源文件夹内的 `project.lock`
    不复制），章数与字数和导入项目一致；对同一源文件夹再次导入应得到第二个独立项目。空白
    路径提示 `请选择项目文件夹`；工作区内项目文件夹、包含工作区的源文件夹、缺少
    `project.json`/`project.db`、无效清单、损坏数据库或 schema 过新（`SCHEMA_TOO_NEW`）以
    “导入失败”与 typed 文案拒绝且不留下目标文件夹或书库行。
23. M8 导入手稿：在导入页“导入手稿”标签页点“选择文件”或“选择文件夹”（或手动填写路径），
    点“解析手稿”，确认出现“手稿预览”（`共 N 章 · 约 M 字` 与章节标题/字数）并自动预填
    “项目标题”；按需修改“项目标题”与“类型（可选）”（留空时使用建议标题、类型为空），点
    “导入手稿”，确认自动打开新项目，蓝图已批准（前提 `导入的手稿《书名》`、单卷“正文”+每章
    计划项、必选锚点“导入手稿”），章节全部为已定稿且正文与解析结果逐字节一致、摘要为确定性
    规范化文本，事实与一致性债为空（导入不调用 AI）。仅支持 UTF-8 编码手稿（含 BOM 的
    Markdown 会先去除 BOM 再切章）；空白路径提示 `请选择手稿文件或文件夹`，超长标题/类型/路径在
    本地提示对应文案且不调用 API，缺失、不支持、非 UTF-8、空手稿以“解析失败”/“导入失败”与
    typed 文案拒绝且不创建项目。
24. M8 DOCX/ePub 导出：在一致性页有未处理 `blocker` 影响项时，确认四个导出按钮禁用并显示
    `存在未处理的高严重度影响项，暂不能导出。`；驳回或标为例外后分别点击“导出 DOCX”和
    “导出 ePub”，确认出现 `已导出：<项目文件夹>/exports/<id>` 与 `DOCX`/`ePub` 标记，并在
    该目录确认 `manifest.json` 与 `<书名>.docx`/`<书名>.epub` 存在；用 ZIP 工具确认 DOCX 的
    `word/document.xml` 与 ePub 的 `OEBPS/chapter-NNN.xhtml` 只含已定稿章节正文，不包含草稿
    或 drafting 章节；PDF 导出见步骤 28。
25. M9 备份页：在章节工作室左侧“项目导航”点“备份”进入“备份与分享”页；确认“备份记录”至少
    列出打开项目时自动生成的“每日备份”/“打开前自动备份”；点“立即备份”，确认出现“手动备份”
    与 `已创建备份`；把“保留备份数量”改为较小值（如 2）并点“保存保留策略”，确认出现
    `保留策略已保存`；再点“立即备份”，确认只保留最新 2 份（更早的备份从列表与
    `<项目文件夹>/backups/` 消失）；对一份备份点“恢复”→“确认恢复”，确认出现
    `已从备份恢复项目` 且项目保持打开；对另一份点“删除”→“确认删除”，确认出现 `已删除备份`；
    手动删除某份备份文件后刷新页面，对应条目显示 `文件缺失` 且“恢复”按钮禁用。
26. M9 导出项目压缩包：在“备份与分享”页“项目压缩包”区点“导出项目压缩包”并选择目标文件夹，
    确认出现 `已导出项目压缩包：<目录>/<书名>-<id 前 8 位>.zip`；用 ZIP 工具确认压缩包包含
    `project.json`、`project.db` 与 `assets/…` 等文件，且不包含 `project.lock`、`backups/`、
    `exports/`；确认源项目文件夹内容未被修改。
27. M9 导入项目压缩包：在库首页点“导入” → 切到“导入项目压缩包”标签页 → 点“选择文件”（或填写
    `.zip` 路径）→“导入项目压缩包”，确认自动打开导入后的新项目（新项目 id 与源不同，章节正文/
    资产/摘要保留，源压缩包不变，`project.lock` 不复制，书库工作区无 `.archive-import-*` 残留）；
    空白路径提示 `请选择项目压缩包`；非 `.zip`、损坏压缩包、缺少 `project.json`/`project.db`、
    无效清单、损坏数据库或 schema 过新（`SCHEMA_TOO_NEW`）以“导入失败”与 typed 文案拒绝且
    不新增项目或残留目录。
28. M10 PDF 导出：在一致性页导出区点击“导出 PDF”（存在未处理 `blocker` 影响项时与其余
    四个按钮一同禁用并显示 `存在未处理的高严重度影响项，暂不能导出。`），确认出现
    `已导出：<项目文件夹>/exports/<id>` 与 `PDF` 标记，并在该目录确认 `manifest.json` 与
    `<书名>.pdf` 存在；用 PDF 阅读器打开 `<书名>.pdf`，确认中文书名、各章标题 `第 N 章 <标题>`
    与已定稿正文正常显示（字体已嵌入，不依赖阅读器本机字体），内容超出单页时自动分页，草稿或
    drafting 章节不出现。若本机没有可用的中文 TrueType 字体且未设置 `NOVEL_STUDIO_PDF_FONT`，
    导出失败提示 `导出失败，请稍后重试`，导出账本写入错误行且不留下导出目录（字体发现细节见
    “M10 范围与限制”）。
29. M11 多服务商、价格与全局预算：在设置页“服务商列表”确认当前服务商标记 `默认`、显示
    `Key：<掩码>`；点“新增服务商”填写第二个服务商并保存，确认列表出现两条且原默认不变；点
    “设为默认”确认 `默认` 徽标迁移、原默认的“停用”按钮变为可用/新默认的“停用”按钮禁用；
    对非默认服务商点“停用”确认出现 `已停用` 徽标、再点“启用”徽标消失；对默认服务商点“停用”
    应被禁用（或直接调用返回 `默认服务商不能停用，请先将其他服务商设为默认`）；点“删除”→
    “确认删除”删除非默认服务商，确认其 Key 不再出现在设置中；再删除默认服务商确认默认顺延到
    剩余服务商或清空。在“价格档位”新增 `deepseek-chat`（输入 2 / 输出 8 / 缓存输入 1）确认
    列表显示 `输入 ¥2 / 百万 · 输出 ¥8 / 百万 · 缓存输入 ¥1 / 百万`；编辑、删除并验证空模型名
    / 负数价格的本地校验提示。在“全局预算”填写月度预算（如 5）并选择“阻断”，保存后返回
    工作室并刷新页面确认设置持久化。
30. M11 成本页与调用阻断：在工作室左侧点“成本”进入成本与预算页，确认本月（UTC）花费/有效
    预算/全局花费/超预算处理模式与状态徽标正确显示；运行一次 AI 生成/审阅后回到成本页确认
    按功能花费出现对应行与 CNY 金额（章节审阅“成本”页同时显示 `估算花费 ¥x.xx` 与每行金额）。
    当已花费达到全局预算且模式为“阻断”时再次触发 AI 任务，确认任务失败为
    `本月 AI 预算已用尽（已用 ¥x.xx / 预算 ¥x.xx），本次调用已阻止` 且没有新的用量/花费行；
    切回“提醒”模式后相同任务可继续完成；在成本页填写项目月度预算（大于当前花费）并保存，
    确认有效预算更新为项目值、阻断解除；清空项目月度预算并保存，确认重新跟随全局预算。
31. M12 按功能模型覆盖：在设置页“按功能模型覆盖”区确认列出 8 个功能（蓝图/生成/抽取/
    L1 审阅/L2 审阅/L3 审阅/影响分析/故事医生），每行显示 `生效模型：<服务商默认模型>` 与对应
    价格档位提示（未定价显示 `未配置价格档位`，如默认服务商未配置 Key/服务商时显示未配置）。
    为“生成”填写另一个已配置价格档位的模型名并点该行“保存”，确认提示 `功能模型已保存`、
    生效模型与价格提示更新；为“抽取”设置另一个模型后运行一次章节生成，确认该任务两次模型调用
    分别使用生成模型与抽取模型，成本页“按功能花费”的“生成”与“抽取”行按各自模型价格与用量
    计入；对某行点“清除”，确认提示 `已恢复默认模型`、生效模型回到默认服务商默认模型；清空输入
    直接保存显示 `请输入模型名称`，超过 100 字显示 `模型名称不能超过 100 字`。刷新/重开设置页
    确认已保存的覆盖仍在。
32. M12 路由与预算组合：保持全局预算为“阻断”且当前项目已超预算（见步骤 30），触发任意 AI
    任务确认仍提示 `本月 AI 预算已用尽（已用 ¥x.xx / 预算 ¥x.xx），本次调用已阻止` 且不新增
    用量行；提高/清空预算后相同任务按对应功能的生效模型继续完成。
33. M13 DOCX 手稿导入：准备含中文正文与标题样式（Word 的“标题 1/标题 2”，或段落大纲级别
    1/2）的 `.docx` 文件；在导入页“导入手稿”标签页选择该文件或填写路径 → 点“解析手稿”，确认
    出现手稿预览且建议标题去除了 `.docx` 后缀、按各级标题与 `第N章` 段落切章、字数为正文（不含
    标题行）字数；点“导入手稿”确认自动打开新项目，章节全部已定稿，标题与正文（含段内换行与
    制表符）与 Word 内容一致，成本/用量页无新增 AI 调用。把 `.docx` 与 `.md`/`.txt` 混放在同一
    文件夹后解析/导入，确认按文件名顺序切章合并；把非 ZIP、缺少 `word/document.xml` 或 XML 损坏
    的 `.docx` 拖入解析/导入，确认提示 `DOCX 手稿无效` 且不创建项目；`.pdf` 等不支持格式提示
    `只支持 Markdown、纯文本或 DOCX 手稿`；正文为空的合法 DOCX 提示 `手稿内容为空`。
34. M13 选择器与回归：导入页点“选择文件”确认手稿对话框过滤器包含 `.md`/`.markdown`/`.txt`/
    `.docx`；原 Markdown/纯文本手稿与项目文件夹/项目压缩包导入流程保持不变。
35. M14 审阅收件箱批量驳回：进入审阅收件箱（需存在至少 2 条待处理的非 L0 硬冲突问题，可先运行
    卷级/全书审阅或使用已有问题）；确认每条可驳回问题卡片头部出现 `选择问题：<标题>` 复选框，
    L0 硬冲突与已处理问题没有复选框；勾选两条，确认“批量驳回”操作条显示 `已选 2 项`；不填原因
    直接点“批量驳回”应提示 `请填写批量驳回原因。` 且不调用接口；填写原因（如“误报”）后点
    “批量驳回”，确认出现 `已批量驳回 2 个问题`、两条问题从“待处理”列表消失，把状态筛选切到
    “全部”可看到它们为 `已驳回` 且显示对应驳回原因，原因输入框已清空；切换层级/状态/严重度
    任一筛选，确认已选数量归零。
36. M14 筛选全选与单条兼容：把层级筛选为 L2 后点 `全选可驳回问题`，确认只选中当前筛选下可驳回
    的问题（不含 L0 硬冲突）；对一条问题使用单条“驳回 → 确认驳回”，确认成功后剩余的批量选择被
    保留且计数减少；后端若返回错误（例如并发下问题已被处理）确认显示 `批量驳回失败` 告警并保留
    选择与理由。
37. 退出应用后执行 `npm rebuild better-sqlite3` 恢复系统 Node ABI，再跑一次全部门禁。

注意：

- 存在处于 queued/running 的任务（蓝图、生成、抽取、审阅、修复或故事医生）时，R17 会阻止
  打开/关闭/删除项目；请先取消或等待任务完成。
- 重启后遗留的 queued/running/paused 任务行在 M6 起会在项目运行时构建时标记为 `error`
  （应用重启，任务已中断）且不阻塞导航；M1–M7 均不恢复任务。

## M1 范围与限制

- 已实现：库首页与项目生命周期、AI 设置与加密 Key、种子 → AI 理解 → 方向 → 蓝图、
  锚点逐条审批与蓝图整体审批、用量账本、单进程任务队列、蓝图审阅 UI。
- M1 蓝图审阅后不会生成章节或后续规划；首章垂直切片见下方“M2 范围与限制”。
- M1 时仍未实现（后续里程碑）：事实账本与 L0（M3 已补齐）、L1 审阅与候选处理（M4 已补齐）、
  修订/影响分析/事实纠正/例外（M5 已补齐）；审阅收件箱与导出已在 M6 补齐；规划审阅 UI、
  导入、多服务商管理留待 M7+。
- **R17**：同一时间只打开一个项目；本进程存在任何存活任务（蓝图、章节生成、抽取、审阅或
  修复）时禁止切换/关闭/删除项目。
- **孤儿任务行**：进程退出时仍在 queued/running 的任务会保留在 `jobs` 表；M1–M5 都不会
  恢复，也不会因此阻塞导航；M6 起在项目运行时构建时把遗留任务标记为 `error`（见“M6 范围
  与限制”）。
- AI 设置当前是单服务商表单；修改已有服务商必须重新输入 Key（明文永不回填）。
- **种子不会丢**：开始 AI 理解时，原始种子写入 `project.seed_text`；新建向导在种子步骤把
  书名/种子保存为本地草稿（localStorage），项目创建并开始 intake 后清除草稿。
- **Schema 保护**：`library.db` / `project.db` 记录的最高 schema 版本高于当前应用支持的
  版本时，以 `SCHEMA_TOO_NEW` 拒绝启动/打开，避免旧版本写坏新数据。
- 理解阶段的锚点/空白当前只读（R20）：可先在蓝图审阅中编辑锚点；理解阶段编辑留待后续
  里程碑（M7+）。
- 生成蓝图前必须选择一个方向；跳过/混合方向留待后续里程碑（M7+）。
- 生成设置固定为 director / standard / 默认模型；每次生成/每项目的设置留待后续里程碑
  （M7+）。
- `jobs.prompt_version_id` 与 `audit_log.prompt_version_id` 列已预留，M1–M5 均不写入
  （L1 提示词版本记录在 `review_runs.prompt_version_id`，修复草稿提示词版本记录在
  `chapter_revisions.prompt_version_id`）。
- `package-lock.json` 在当前环境有意通过 `registry.npmmirror.com` 解析；未提交 `.npmrc`。
- `app.setName` 已接入；userData 路径迁移/清理留待后续里程碑（M7+）。
  `%APPDATA%/@novel-studio/desktop` 下已有的冒烟数据保持不动。

## M2 范围与限制

- **已实现（M2）**：批准蓝图后物化卷/章 → 章节清单与章计划 → 预算化上下文预览 →
  非流式生成 `{ content, summary }` 草稿 → Markdown 编辑器防抖自动保存 → 原子定稿。
  定稿后只有 canon 正文与 `active` 摘要会进入后续章节上下文；生成用量按项目归属，
  `feature=generation`。
- **已批准蓝图即 M2 计划**：不做 AI 规划调用、滚动规划或规划变更提案；章节物化后，
  重新生成蓝图与编辑规划项都会被锁定，避免章节与计划漂移。
- **编辑器**：Markdown 文本域。TipTap、流式生成、行内 AI 改写、场景偏移与本地撤销历史
  推迟到 M7+。
- **生成**：结构化非流式输出；一次只处理当前一章，暂不支持批量或跨章并行生成。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含 `generation`）时禁止打开/关闭/删除
  项目；重启后遗留的 queued/running 任务行不阻塞导航（M2 不恢复任务）。
- **草稿与 Canon 严格分离**：未定稿版本/摘要（`summaries.status='draft'`）不会进入任何
  章节上下文；定稿是一个 SQLite 事务，版本、摘要、章节、`ledger_version` 与审计日志同时
  提交。
- **M2 时尚未实现（后续里程碑）**：事实账本与 L0（M3 已补齐）、L1 审阅与候选处理（M4
  已补齐）、修订/影响分析/事实纠正/例外（M5 已补齐）、文风档案、L2/L3 审阅、审阅收件箱、
  导出账本与孤儿任务清理（M6 已补齐）；手稿/文件夹导入、DOCX/ePub/PDF 导出、多服务商管理、
  章节重排、理解阶段锚点/空白编辑、跳过/混合方向、每次生成/每项目设置、userData 路径迁移/
  清理、Tailwind 留待 M7+。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m2Flow.test.ts` 作为
  等价验证：临时工作区 + 真实仓储/服务/任务 + `FakeAiProvider`，全程无网络。

## M3 范围与限制

- **已实现（M3）**：章节生成任务在保存草稿后自动执行结构化抽取（事实/事件/认知/伏笔 +
  本章故事时间）与确定性 L0 检查；候选以 `pending` 持久化；定稿要求该版本分析
  `ready` 且没有未解决的 blocker；定稿事务内只应用高置信度（`confidence >= 0.8`，含）
  候选并写入 `facts`/`fact_reveals`/`events`/`knowledge`/`foreshadows`；低置信度候选保持
  `pending`，不进入状态切片或上下文。第 N 章上下文新增世界状态、声称与信念、角色认知、
  未回收伏笔四段，均来自已提交账本并按叙事顺序/故事时间过滤。编辑器提供分析面板与定稿
  门禁，分析/抽取状态可通过 IPC 读取与重跑。
- **只抽取已知实体**：抽取只能引用已批准蓝图中的实体 id；未知实体 id 或无逐字引文的条目
  会被丢弃。新实体抽取、实体合并与实体进展线留待 M7+。
- **候选可见但不可处理（M3 时）**：M3 只展示待定/接受/拒绝计数与 L0 问题；候选的接受/
  拒绝已在 M4 落地（仅限当前草稿版本，见“M4 范围与限制”），已定稿章节的事实修正/override
  已在 M5 落地（见“M5 范围与限制”）；项目级审阅收件箱已在 M6 落地，故事医生自然语言修正
  （`fact_corrections`）留待 M7+。低置信度候选在 M3 不会进入 Canon；M4 中只有作者显式
  接受后才于定稿入账。
- **L0 是确定性硬检查子集**：已实现六类阻断规则——矛盾的世界事实、使用未习得能力、使用
  未持有物品、已死亡角色行动、时间区间倒置/事件超出本章时间、伏笔回收缺少埋设；另有
  “伏笔逾期未回收”非阻断警告。时间精度不足（`unknown` 或空边界）最多给出
  `medium` 待确认，不阻断。L1 章级语义审阅已在 M4 落地，L0 blocker 的可撤销例外已在 M5
  落地，L2/L3 长线审阅已在 M6 落地；锚点/节拍覆盖、POV/认知语义留待 M7+。
- **M3 结束时未实现**：L1 审阅与候选接受/拒绝 UI 已在 M4 补齐；影响分析、跨章事实依赖与
  Canon 修订、事实覆盖/纠正与 L0 例外已在 M5 补齐；L2/L3 审阅、审阅收件箱与导出已在 M6
  补齐；Canon 回滚 UI、Bible/规划/锚点影响、手稿/文件夹导入与 DOCX/ePub/PDF 导出、LLM
  语义一致性检查、故事医生与批量操作留待 M7+。
- **草稿与 Canon 仍严格分离**：未定稿的正文、候选与 L0 问题不会进入任何章节上下文；
  定稿是单个 SQLite 事务，版本/摘要/章节/`ledger_version`/审计与高置信度账本行同时提交，
  任一写入失败整体回滚。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含生成、独立抽取、审阅与修复任务）时禁止
  打开/关闭/删除项目；重启后遗留的 queued/running 任务行不阻塞导航（M3–M5 均不恢复任务）。
- **Schema v3**：`project.db` 从 v2 前向迁移到 v3，旧数据保留；高于当前支持版本的库仍以
  `SCHEMA_TOO_NEW` 拒绝打开。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m3Flow.test.ts` 作为
  等价验证：临时工作区 + 真实 `library.db`/`project.db`、仓储/服务/任务与
  `FakeAiProvider`，覆盖成功入账与 L0 阻断两条链路，全程无网络。

## M4 范围与限制

- **已实现（M4）**：手动触发的章级（L1）语义审阅——编辑器“运行章级审阅”创建持久化
  `review` 任务，读取当前版本正文、本章计划、已批准锚点、状态切片与近章摘要，按
  `chapter.reviewL1.v1` 提示词返回结构化建议。运行以 `running → done/error/cancelled`
  记录；`review_runs.input_tokens/output_tokens` 保存本次（含修复重试）的输入/输出 token，
  `prompt_version_id` 记录提示词版本。L1 问题以 `open` 保存，可按严重度/类别/锚句查看。
  驳回必须填写理由；同一去重键的已驳回问题在再次审阅时不会重复出现。新一轮审阅会把上一轮
  仍 `open` 的 L1 问题以“已被新一轮章级审阅替换”关闭。
- **L1 是建议，不是门禁**：L1 问题永不阻断定稿，也不写 `facts`/`fact_reveals` 等账本；
  只有 `open` 的 L0 `blocker` 阻止定稿；M4 时 L0 blocker 不可驳回，M5 已提供带理由、可撤销
  的例外流程（见“M5 范围与限制”）。
- **候选处理（仅草稿）**：编辑器候选区可接受/拒绝当前草稿版本的候选。接受低置信度
  （`< 0.8`）候选后，定稿事务会应用它；拒绝的候选永不入账；未处理的低置信度候选保持
  `pending`。定稿后（canon 版本）的候选不可逐条接受/拒绝；M5 提供已定稿章节的事实纠正/
  override（见“M5 范围与限制”），story doctor 留待 M7+。
- **上下文快照**：生成草稿时把实际使用的预算化上下文（sections/tokens/budget/droppedFor）
  序列化到 `chapter_revisions.context_json`；检查器展示该快照，而不是重新计算的实时预览。
  M4 之前或非 AI 版本没有快照，显示“无生成上下文快照（旧版本或未记录）。”；快照损坏/
  缺失时读取返回 `null`，不影响编辑与定稿。
- **成本只到 token**：审阅用量按项目写入 `library.db.usage_ledger`
  （`feature='review_l1'`，修复重试累计）；检查器汇总 generation/extraction/review_l1 的
  输入、输出与缓存 token，不显示货币金额，也不设预算/限额。
- **M4 时未实现（后续进展）**：审阅例外、影响分析、Canon 修订、事实覆盖与纠正、跨章事实
  依赖边已在 M5 补齐；L0 blocker 仍不可驳回（M5 仅提供可撤销例外）；文风档案、L2/L3 审阅、
  项目级审阅收件箱、导出与孤儿任务清理已在 M6 补齐。L0 blocker 驳回、回滚 UI、批量审阅/
  批量操作、故事医生、货币成本/预算与强制限额、L1 审阅上下文的 token 预算（M4 使用完整
  状态切片）、实体进展线、手稿/文件夹导入与 DOCX/ePub/PDF 导出留待 M7+。
- **触发方式**：M4 只支持作者手动运行 L1（一次一章，无批量或自动触发）；生成任务本身仍只
  自动执行抽取与 L0。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含生成、独立抽取、审阅与修复）时禁止
  打开/关闭/删除项目；重启后遗留的 queued/running 任务行不阻塞导航（M1–M5 均不恢复任务）。
- **Schema v5（M5 升至 v6）**：M4 时 `project.db` 从 v3 前向迁移：v4 增加
  `chapter_revisions.context_json` 与 `review_issues.resolution_reason`，v5 增加
  `review_runs.prompt_version_id`；M5 再前向迁移到 v6（见“M5 范围与限制”）。旧数据保留，
  较高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m4Flow.test.ts` 作为等价
  验证：临时工作区 + 真实 `library.db`（v3）/`project.db`（v8，含 M4 历史迁移）、
  仓储/服务/任务与 `FakeAiProvider`，覆盖 L1 审阅与驳回去重、候选接受/拒绝与定稿、上下文
  快照、项目用量，以及 L1 不阻断而 L0 blocker 仍阻断，全程无网络。

## M5 范围与限制

- **已实现（M5）**：已定稿章节的分支修订——编辑器“修订本章”从 canon 版本创建草稿分支
  （`parent_revision_id`/`root_revision_id` 指向旧 canon，`revision_no` 递增，复制正文并
  暂存草稿摘要），修改后可“重新分析”“预览影响”“定稿”。修订定稿在单个 SQLite 事务内替换
  本章账本贡献（旧事实 `superseded`、事件/认知/伏笔链接替换、伏笔回退/复用/放弃），记录
  change set 与影响项、标记下游章 `stale`、应用针对本章的待处理影响项，并递增
  `ledger_version`。
- **确定性依赖与影响**：仅覆盖世界事实的确定性规则边——`uses_ability → has_ability`、
  `uses_item → owns`（同主体、同非空对象/值键、有效期重叠）；低置信度/不确定边降级为
  `medium`，其余能力/物品依赖为 `blocker`，被移除的伏笔埋设若有下游回收为 `high`；影响项
  按下游章节分组并附证据。Bible/规划/锚点影响与 LLM 语义影响未实现（M6 未实现，留待 M7+）；
  影响引擎按直接依赖边一跳计算，不做递归传递闭包。
- **一致性债与修复流程**：影响命中的下游章节标 `stale` 并保留旧 `verified_ledger_version`；
  “一致性”页展示 ledger version、stale 章节、待处理影响项与 change set；影响项可带理由
  驳回、标为例外，或生成修复草稿。修复任务（`impact` 任务）使用 `chapter.repair.v1` 提示词
  生成最小幅度修订草稿，上下文包含目标章当前 canon 正文（`current-body` 段），自动重新
  抽取/L0 分析但**不会自动定稿**，用量按项目记录为 `impact` 与 `extraction`；重新定稿后
  影响项记为“已应用”、change set 归档、章节恢复一致。
- **事实纠正与持久 override**：已定稿章节的“事实”页可抑制、替换或补充账本事实（需理由）；
  立即修正写 `fact_overrides`（`active`、`chapter` 作用域）并同步变异账本、写“作者修正”
  reveal、重建依赖、递增 ledger version、写审计；抑制/替换还会生成针对本章正文不一致的
  高严重度影响项（与下游影响合并），补充事实生成已应用的 change set。后续分析按 override
  创建顺序应用：`suppress` 丢弃、`replace` 覆盖并置置信度 1、`assert` 追加合成候选
  （置信度 1）；`revision` 作用域在 M5 忽略，`project` 作用域由仓储读取并应用。已定稿章节
  的候选仍不可逐条接受/拒绝，而是通过事实纠正处理。
- **L0 例外**：只有 `open` 的 L0 `blocker` 可标为例外（必填理由，范围 `chapter`/`book`）；
  例外写入 `consistency_exceptions` 并把问题置 `exception`，从而解除定稿门禁；撤销例外会
  恢复问题为 `open` 并重新阻断后续草稿。激活的例外注入生成上下文“作者声明例外”
  （`exceptions`）段且不可被预算裁剪；`book` 范围作用于全书，`chapter` 范围仅作用于对应章节。
- **Schema v6**：`project.db` 前向迁移新增 `fact_dependencies`、`change_sets`、
  `impact_items`、`impact_evidence`、`consistency_exceptions`、`fact_overrides`；旧数据保留，
  较高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开（M6 再前向迁移至 v7，见“M6 范围与限制”）。
- **限制与边界**：只支持单章修订与事实纠正；Bible/规划/锚点仅粗粒度人工评审（链接表为
  后续里程碑设计占位，M6 未实现）；M5 时不提供回滚 UI、导出阻断、L2/L3、语义一致性检查、
  批量操作、货币估算/预算限额；修订草稿与修复草稿都需作者手动定稿。
- **M6 已补齐 / M7+ 推迟**：L2/L3 审阅、项目级审阅收件箱、文风档案、导出/发布阻断与孤儿
  任务清理已在 M6 落地（见“M6 范围与限制”）。M5 时列出的其它推迟项中，故事医生自然语言
  修正提案（`fact_corrections`）、Bible/规划/锚点粗粒度影响入口、LLM 语义影响、回滚 UI、
  货币成本与预算/限额、批量操作、新实体抽取/合并/实体进展线、导入与 DOCX/ePub/PDF 导出、
  多服务商管理、规划/锚点编辑等仍留待 M7+。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m5Flow.test.ts` 作为等价
  验证：临时工作区 + 真实 `library.db`（v3）/`project.db`（v8）、仓储/服务/任务与
  `FakeAiProvider`，覆盖修订 → 预览（无写入）→ 定稿 → 下游 stale → 修复草稿 → 重新定稿、
  事实抑制/替换/补充与重分析 override、L0 例外/撤销，以及首章定稿无 change set 与依赖重建，
  全程无网络。

## M6 范围与限制

- **已实现（M6）**：项目级文风档案、卷级（L2）/全书（L3）建议性语义审阅与项目级审阅收件箱、
  Canon 导出快照（Markdown/JSON，含未解决阻断影响项门禁与库级导出账本），以及项目重开时的
  孤儿任务清理。
- **文风档案**：保存视角、时态、叙述距离、语气、句长节奏、用词偏好、对话风格、禁用表达与
  风格样章（`style_profiles`，`project.style_profile_id` 指向当前项目档案）；保存后进入生成
  上下文预览的 `style` 段（`文风档案`，位于锚点之后，超过预算时可被丢弃）与 L1 审阅提示词
  的 `## 文风档案与禁用表达` 一节；未保存或字段全空时上下文预览不出现 `style` 段，L1 在
  已保存档案（即使仅填写名称）时仍输出该节（字段全空时仅标题行，否则含可渲染字段行）；
  档案不阻断定稿或任何流程。M6 仅提供项目范围档案；人物级档案仅保留 schema，无编辑 UI。
- **L2/L3 长线审阅**：作者手动触发，作为持久化 `review` 任务运行；上下文预算化（L2 12k /
  L3 16k tokens），只读卷/全书规划、已定稿章节摘要、状态切片事实（世界事实/声称）/伏笔与
  已批准蓝图的主要角色卡，**从不读取章节正文**；超过预算按既定顺序丢弃并记录 `droppedFor`，
  存在待修复章节时附带
  不可裁剪的一致性提示。L2 只使用 `open` 的未回收伏笔；L3 的 `伏笔总览` 使用全部伏笔
  （`open`/`resolved`/`abandoned`，按 `created_at`/`rowid` 排序并显示 `未回收`/`已回收`/
  `已放弃` 状态）。L2 审阅卷内已定稿章节，L3 审阅全书已定稿章节；`review_runs` 记录
  `layer`/`scope`/`target_id`、`prompt_version_id`（`volume.reviewL2.v1`/`book.reviewL3.v1`）
  与输入/输出 token；用量按项目写入 `usage_ledger`（`review_l2`/`review_l3`）。L3 事实行与
  L2 一样把实体 id 解析为名称。
- **审阅收件箱与去重**：`getInbox()` 汇总 L0–L3 问题、L2/L3 运行、各卷已定稿章节计数与
  stale 章节计数；L2 问题按 `chapterOrder` 映射到卷内已定稿章节，L3 映射到全书已定稿章节，
  无法映射时仅保留卷/全书范围。L2/L3 问题仅作建议，严重度不含 `blocker`，不会写入事实/
  change set/影响项，也不阻断定稿或导出。去重键为 `l2:<volumeId>:<category>:<标题>` 与
  `l3:<projectId>:<category>:<标题>`（标题 trim、折叠空白、转小写）；作者驳回的问题在重跑时
  不重报（原问题保持驳回），重新运行会把同层同范围仍 `open` 的旧问题以“已被新一轮卷级/
  全书审阅替换”关闭并写入新一轮问题。收件箱可填写理由驳回非阻断问题；`open` 的 L0
  `blocker` 仍拒绝驳回（请修复或标为例外）。
- **导出快照与门禁**：`exports:snapshot` 支持 `markdown`（`manifest.json` +
  `manuscript/NNN-标题.md`）、`json`（`bible.json`/`plan.json`/`facts.jsonl`/
  `foreshadows.json`/`summaries.json` + `manifest.json`），M8 扩展的 `docx` 与 `epub`（最小
  OOXML / ePub 3 ZIP 与各自 `manifest.json`，生成细节见“M8 范围与限制”与
  `docs/02-data-model.md` §4.15），以及 M10 扩展的 `pdf`（嵌入 TrueType 字体的 PDF 1.4，见
  “M10 范围与限制”与 §4.17）；写出到 `<项目文件夹>/exports/<exportId>/`
  （`manifest.json` 记录 `schemaVersion`/`projectId`/`title`/`format`/`exportedAt`/
  章节或文件列表）。canon 章节正文、`active` 摘要与当前账本数据只包含已定稿内容；草稿章节
  正文/摘要与 superseded 内容不会进入导出，但 `plan.json`/`planItems` 仍包含全部已批准计划项
  （含未定稿章节的计划元数据）。存在任意 `pending` 的 `blocker` 影响项时以
  `存在未解决的高严重度一致性影响项，暂不能导出` 拒绝；无已定稿章节时以
  `没有可导出的已定稿章节` 拒绝；未知格式（仅直接调用/类型断言可到达）在写入账本前以
  `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照` 拒绝且不写账本行（M6 时未支持格式在
  写账本后以旧文案拒绝，M8/M10 起 `docx`/`epub`/`pdf` 均已支持）。支持的每次 `exportSnapshot`
  调用都会先在 `library.db.exports` 写入一行 `running`，随后转为 `done` 或 `error`。上述前置
  拒绝（pending blocker 门禁、无 canon 章节，以及 M6 时的未支持格式）会写入 `error` 账本行
  （保留原始 `INVALID_INPUT` 消息）、不创建快照目录，并抛出原 typed 错误。收集快照、写文件或把账本行
  更新为 `done` 失败时，尽力删除导出目录、尽力写入 `error` 账本行（保留原始错误文本或回退
  `导出失败`），并抛出 `INTERNAL('导出失败，请稍后重试')`。导出记录按项目列出；外键
  `ON DELETE CASCADE` 仅在物理删除项目行时生效，当前应用删除项目为软删除（移入回收站并
  保留 library 项目行），因此导出记录仍保留。
- **孤儿任务清理**：项目运行时构建（`handlers.ts getRuntime`）在 `JobRunner` 创建后调用
  `failOrphaned()`，把上一进程遗留的 `queued`/`running`/`paused` 任务标记为 `error`
  （`应用重启，任务已中断`，写入 `finishedAt`），不恢复任务；仍不阻塞打开/关闭/删除项目，
  本进程存活任务门禁（R17/R18）不变。分析中断仍按既有规则恢复为 `应用重启，分析已中断`。
- **Schema 版本**：`project.db` 升至 v7（新增 `style_profiles`）；`library.db` 升至 v2（新增
  `exports`）。均为 forward-only，旧数据保留；更高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- **限制与边界**：L2/L3 仅手动触发（无自动卷级/全书审阅，也无批量审阅/取消）；长线审阅
  上下文只来自摘要/规划/状态切片事实/伏笔/角色卡，不读取草稿正文；M6 时导出仅 Markdown/JSON，
  M8 已扩展 DOCX/ePub 出版导出、M10 已补齐 PDF 字体嵌入导出（仍不含封面/插图/排版，也不做导出取消）；文风
  档案仅项目级且不提供评分或质量门禁；L1 审阅仍使用完整上下文（无独立 token 预算）；影响
  引擎仍只覆盖确定性事实依赖；成本只记录 token，无货币估算/预算限额。
- **M7+ 推迟（R8）**：M7 已落地故事医生与回滚 UI，M8 已落地手稿/文件夹导入与 DOCX/ePub 导出，
  M9 已落地备份/恢复与项目压缩包，M10 已落地 PDF 导出与字体嵌入（见“M8/M9/M10 范围与限制”）。
  故事医生之外的 Bible/规划/锚点影响、评测
  harness、批量收件箱动作与导出取消、货币成本估算/预算、L1 审阅上下文 token 预算、自动 L2
  触发、跨章并行/批量生成、人物级文风档案、多服务商管理、规划/锚点编辑、新实体抽取、实体
  合并与实体进展线、LLM 语义影响与递归依赖闭包、用户数据路径迁移/清理仍留待 M9+。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m6Flow.test.ts` 作为等价
  验证：临时工作区 + 真实 `library.db`（v3）/`project.db`（v8）、2 卷 4 章批准蓝图、仓储/
  服务/任务与 `FakeAiProvider`，覆盖文风档案保存 → 上下文与 L1 提示词（含缺席对照、不阻断
  定稿）；真实生成/定稿 3 章 → L2 卷级任务（未回收伏笔）→ 收件箱映射/`review_l2` 账本/
  无账本写入 → 驳回 → 重跑去重与替换 → L3 全书任务（全部伏笔含已回收）与实体名解析（R11）
  → 无事实/change set/影响项；`pending blocker` 影响项的导出门禁（写 `error` 行、不建目录）
  → 解决 → Markdown/JSON 快照（草稿排除、正文逐字节一致、manifest 清单与 `done` 账本行）
  → 未支持格式拒绝（M8 起 DOCX/ePub、M10 起 PDF 均已支持；未知格式在账本启动前以
  `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照` 拒绝）；全程无网络。

## M7 范围与限制

- **已实现（M7）**：故事医生（Story Doctor）自然语言事实账本修正提案，以及已定稿章节的版本
  历史与回滚草稿。
- **故事医生**：作者在工作室侧栏“故事医生”页用一句话描述要修正的设定（trim 后 1–2000 字），
  创建持久化 `story_doctor` 任务；服务先校验至少存在一个已定稿章节（否则
  `尚无已定稿章节，无法使用故事医生`，且不写入任务行）。上下文由
  `StoryDoctorRepository.loadSnapshot()` 生成：作者的话、实体列表、已定稿章节（按章序，附 active
  一级摘要）与当前可修正事实（仅 `status='active'` 且断言章节存在且为 `canon` 的事实；草稿章节
  事实与未关联章节事实不进入快照/上下文，加载时按 reveal 顺序，解析实体名称/值/真伪与叙事模式/
  断言章/有效期；上下文按断言章序升序、id 升序渲染）。完整渲染上下文（含所有标题与省略标记）
  硬性预算 10k tokens，最多 160 条事实：章节核心行（`第 N 章《标题》（id：…）`）与消息相关实体/
  事实优先；实体不足时按消息是否提及名称/别名优先、再按输入顺序保留并标注
  `（已省略 K 个实体）`；章节核心行不足时从末尾截断并标注 `（已省略 K 个章节）`；摘要仅在总预算
  仍允许时贪心追加，未渲染的章节摘要标注 `（已省略 K 个章节摘要）`（预算中预留该标记空间）；事实
  仅从断言章节仍在已渲染章节列表中的事实里按与作者消息的相关性及章序优先选择（断言章节被裁剪的
  事实不可选并计入省略数；超预算的事实跳过，继续尝试后续更小的事实，选满 160 条停止），并在事实
  段末尾标注 `（已省略 N 条事实；请只引用上方列出的 ID）`；没有任何事实能连同标记放入预算时整段
  省略事实段；小上下文输出格式保持不变；上下文不读取章节正文，也不把正文引文渲染进提示词
  （`sourceQuote` 仅用于相关性匹配）。
  AI 输出严格 JSON `{ interpretation, corrections }`（提示词版本 `story.doctor.v1`，
  `maxTokens=3000`，最多 8 条；修正动作复用 M5 事实修正语义 `suppress`/`replace`/`assert`，含
  `reason`/`explanation`/`confidence`）。提示词声明长度上限（`interpretation` 最多 2000 字，
  `reason`/`explanation` 各最多 1000 字）、字段分工（`patch` 仅含 objectId/value/truthStatus/
  narrativeMode；`assertion` 必须含 subjectId+predicate 并可含对象/值/真伪/叙事模式/有效期/时间
  精度），并说明上下文中每条事实都断言于列出的已定稿章节：suppress/replace 的 `chapterId` 必须是
  该事实断言章节 id，assert 选择列出的合适已定稿章节。模型只能引用上下文中列出的已定稿章节/
  active 事实/实体 id；空 `corrections` 以 `未能从当前账本中定位到需要修正的事实，请补充实体或
  章节信息后重试` 失败，引用不存在或无效的章节/事实/实体，或同一批提案对同一事实重复
  suppress/replace（冲突提案）以 `故事医生返回的修正提案无效，请重试` 失败；结构化
  输出不合规范先自动修复重试一次，最终失败为 `AI 生成的故事医生不符合结构要求：…` 形态的
  `AI_INVALID_OUTPUT`。失败时**不持久化 run/proposal**，但每次返回用量的 provider 调用（含修复
  重试与失败前的调用）都会写入 `usage_ledger` 的 `story_doctor` 行并保留任务错误信息；未报告
  用量的传输/鉴权/取消失败不记用量。提案校验与读取 `getRun` 都按提案顺序在一次始终回滚的事务内
  用与 apply 相同的修正路径顺序模拟整批提案（前一步的账本变更与依赖重建会影响后续预览；尚未
  应用的生成事实使用确定性 `preview-` 前缀临时 id，重复预览完全一致），拼接
  各步只读影响预览（下游 blocker/影响项；suppress/replace 另追加本章正文不一致高严重度项，assert
  仅含引擎影响项）；`getRun` 在模拟失败（账本漂移、旧冲突数据或损坏 payload）时返回空 impacts 而
  不展示误导性部分预览；不写任何表、不递增 `ledger_version`、不改正文/摘要/版本。
- **故事医生生命周期与错误语义**：`applyRun` 在一个事务中按提案顺序调用共享的 M5 事实修正管线
  （`suppress` 置旧事实 `retconned`；`replace` 旧事实 `superseded` 并新增替换事实；`assert` 新增
  active 事实与“作者修正”reveal），同时写入 chapter 作用域、`created_by='user'` 的 active override，
  scope `fact` 的 change set（summary `事实修正：…`），下游影响项/证据，suppress/replace 另追加
  本章正文不一致（high）影响项，重建规则依赖、标记 stale 章节、递增 `project.ledger_version` 并写
  `audit_log`（`fact`/`update`，理由为作者修正理由）。任一提案失败整批回滚，不留下部分事实/
  override/change set。`rejectRun`
  原子置提案与 run 为 `rejected`，不触碰账本/change set/正文/审计。`undoRun` 仅允许 `applied`
  run（否则 `只能撤销已应用的提案`；不存在为 `提案不存在`），且要求每个 override 仍 active、
  对应账本状态未被改动（否则 `修正后的账本已发生变化，无法撤销`）且该 change set 的所有影响项仍为
  `pending`（否则 `修正后的影响已处理，无法撤销`）；撤销会恢复事实（`suppress` 回到 active；
  `replace` 恢复旧事实并撤回替换事实；`assert` 撤回新增事实）、将 override 置 `revoked`、change set
  置 `dismissed`、其 pending 影响项置 `dismissed` 且 `resolution_reason='故事医生修正已撤销'`、
  重建依赖、递增 `ledger_version`、写 `audit_log`（`fact`/`rollback`，理由 `故事医生修正已撤销`），
  并把提案与 run 置 `undone`。故事医生**只改事实账本**，绝不改写章节正文、章节摘要、章节版本、
  实体或伏笔；影响项被处理（applied/exception 等非 pending）后不可再撤销。任务使用
  `jobs.type='story_doctor'`（经 JobRunner FIFO 并发 1；服务无独立单任务限流，界面在轮询当前任务
  期间禁用表单），用量记账 `usage_ledger.feature='story_doctor'`（项目归属，记录
  provider/model/输入/输出与缓存 token）。界面文案与操作：`历史提案`、`理解`、`影响预览`、
  `应用修正`、`拒绝提案`、`撤销修正`，状态 `待处理`/`已应用`/`已拒绝`/`已撤销`；“影响预览”
  区域仅对 `proposed` run 显示，已应用/已拒绝/已撤销后隐藏。
- **版本历史与回滚**：章节页“版本历史”按版本号倒序展示全部草稿/定稿/历史版本
  （`chapters:revisions` / `ChapterService.listRevisions`；章节不存在为 `章节不存在`）。只有已定稿
  章节可对历史（`superseded`）版本点“回滚到此版本”→“确认回滚”，回滚在单事务内创建新草稿版本
  （`revision_no = max + 1`，父版本为当前 canon、root 继承，正文与格式/字数逐字节复制目标历史
  版本，`source='human'`、`model`/`promptVersionId`/`contextJson` 为 null、`diffSummary='回滚自第 N 版'`、
  `analysisStatus='none'`），并暂存摘要（优先引用目标版本的最高版本号历史摘要，否则回退当前
  active 摘要；无摘要以 `定稿章节缺少摘要` 失败，version 取本章摘要最大值 +1、
  `source_revision_ids` 指向新草稿），把章节置为 `drafting` 并切换 `summaryId` 到新草稿摘要；
  当前 `canonRevisionId`、canon 版本、active 摘要与事实账本保持不变。回滚写入 `audit_log`
  （`chapter`/`rollback`，before `{canonRevisionId, canonRevisionNo}`、after
  `{revisionId, fromRevisionId, fromRevisionNo}`，reason `回滚到第 N 版`）。回滚草稿不会自动分析
  或定稿：需按普通草稿流程“重新分析”后“定稿”，定稿时才会替换账本、将旧 canon 置 `superseded`、
  按新旧 canon 生成 `chapter` 范围 change set 并递增 `ledger_version`；旧版本永不删除。校验顺序
  与文案：章节不存在 `章节不存在`；非 canon 章节/章节 canon 缺失/回滚草稿存在期间再次回滚
  `只有已定稿章节可以回滚`；章节头仍为 canon 但已有更新草稿 `章节已有未定稿的草稿`；目标不存在
  或不属于本章 `版本不存在`；目标已是当前定稿 `目标版本已是当前定稿`；目标非历史定稿
  `只能回滚到历史定稿版本`。界面成功提示 `已创建回滚草稿：使用历史版本正文，请分析后定稿。`，
  失败提示“回滚失败”及服务端 typed message；非 canon 章节禁用回滚并显示
  `只有已定稿章节可以回滚`。一次只允许一个未定稿草稿；不提供差异对比器或自动回滚/自动定稿。
- **Schema 版本**：`project.db` 升至 v8（新增 `story_doctor_runs`、`fact_corrections`；原地重建
  `jobs` 的 `type` CHECK 加入 `story_doctor`，保留全部行/列/默认值/约束/索引）；`library.db` 升至
  v3（原地重建 `usage_ledger` 的 `feature` CHECK 加入 `story_doctor`，保留全部行）。均为
  forward-only，旧数据保留；更高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- **限制与边界**：故事医生只修事实账本；预览只读、应用/拒绝/撤销原子，但**不会修改章节正文或
  摘要**（suppress/replace 的正文不一致与下游影响以待处理 change set/影响项交给作者处理）；
  撤销仅在所有影响项仍
  `pending` 且账本未漂移时可用；回滚仅支持 canon → superseded（单草稿、需手动分析+定稿、无 diff
  查看器）；故事医生一次提案最多 8 条、完整渲染上下文 10k tokens（含标题与省略标记）/160 事实；
  成本仍只记 token，无货币
  预算/限额；不提供故事医生任务取消按钮或批量操作。
- **M8+ 推迟**：M8 已落地手稿/文件夹导入与 DOCX/ePub 出版导出，M9 已落地备份/恢复与项目压缩
  包，M10 已落地 PDF 导出与字体嵌入（见“M8/M9/M10 范围与限制”）；仍推迟的包括导入时 AI 抽取
  实体/事实/摘要候选、Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包；货币成本估算/预算；批量收件箱动作与导出
  取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商
  管理；系列/多窗口；userData 路径迁移/清理。M1–M7 已落地的约束（R17/R18 存活任务门禁、草稿/
  Canon 分离、L0 门禁、L2/L3 建议性、导出门禁与账本、故事医生只改账本、回滚草稿需正常分析+定稿等）
  继续生效。
- **手动冒烟（M7，可选，需真实 provider/key）**：见上方“手动冒烟（Electron）”步骤 20–21；本环境
  未执行 Electron 手动冒烟（无真实 provider/key），M7 行为由自动化测试等价覆盖。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m7Flow.test.ts` 作为等价验证：
  临时工作区 + 真实 `library.db`（v3）/`project.db`（v8）、2 章批准蓝图（含独立能力实体 灵视）、
  仓储/服务/任务与 `FakeAiProvider`，覆盖故事医生任务/提示词安全/只读预览/应用/撤销/拒绝/无效
  AI 输出，以及版本列表/回滚校验/回滚草稿（历史摘要+审计）/分析+重新定稿，全程无网络。

## M8 范围与限制

- **已实现（M8）**：项目文件夹导入（克隆到本地书库）、Markdown/纯文本手稿文件或文件夹导入
  （预览 → 项目 + 已批准最小蓝图 + 定稿章节/版本/摘要/审计），以及 Canon 快照的 DOCX（最小
  OOXML）与 ePub 3 出版导出；库首页“导入”入口与导入页、路径选择器、一致性页 DOCX/ePub 导出
  按钮，IPC 通道 59→63（`app:pickPath`、`projects:importFolder`、
  `projects:previewManuscript`、`projects:importManuscript`）。
- **项目文件夹导入**：`ProjectRegistry.importFolder(sourcePath)` 始终把源文件夹**克隆**为工作区
  内的新项目（新 id、文件夹名为净化标题 + 新 id 前 8 位），源文件夹、`project.json` 与
  `project.db` 绝不被修改、移动或加锁。校验顺序与文案：空白 `请选择项目文件夹`；不存在/非目录
  `项目文件夹不存在`；源路径等于或位于工作区内（含解析符号链接/junction 后）`不能导入工作区内的
  项目文件夹`，或源路径是工作区的祖先（包含工作区）`不能导入包含工作区的项目文件夹`（均在复制前
  拒绝）；缺少 `project.json` `项目文件夹缺少 project.json`；清单 JSON/schema/空标题无效
  `项目清单无效`；缺少 `project.db` `项目文件夹缺少 project.db`。复制时使用递归复制并排除源根目录
  的 `project.lock`（嵌套同名文件照常复制）；校验 SQLite 头/页大小/文件长度（无效为
  `项目数据库无效`），在副本上应用 forward-only 迁移（更高 schema 版本以 `SCHEMA_TOO_NEW` 拒绝
  且不降级），验证 `project` 行存在后改写 `project.id = 新 id`、`project.title = 清单标题`，按
  清单标题重写 `project.json`（`projectId` 新 id、`title` 清单标题）并计算其 sha256 作为
  `manifest_hash`；从副本 `chapters` 统计 `chapter_count` 与 `word_count` 写入 `library.db`
  （`status='active'`、`last_opened_at=NULL`）。任何失败关闭数据库、删除已创建的目标文件夹并
  不写书库行，原错误原样抛出；同一源文件夹可重复导入为多个互不冲突的项目。
  `syncProjectSummary(projectId)` 依据项目库重算并更新书库计数；`discardNewProject` 用于撤销刚
  创建的项目（必要时先关闭 active、删除文件夹与书库行，尽力清理）。工作区内部源、包含工作区的
  祖先源、损坏/无效库、schema 过新与缺失文件均不留下目标文件夹或书库行。
- **手稿导入**：`ManuscriptImportService.previewManuscript(sourcePath)` 与
  `importManuscript(input)` 支持 UTF-8 编码的 `.md`/`.markdown`/`.txt` 文件，或包含这些文件的
  **单层**文件夹（不递归；只读取顶层文件；按文件名 `zh-CN` 排序并以代码单元序决胜；忽略其它
  扩展名与子目录）。文件以 Buffer 读取并用 `new TextDecoder('utf-8', { fatal: true })` 严格解码，
  非法 UTF-8 字节（如 GBK/UTF-16；文件或文件夹内任一受支持文件）以
  `手稿文件不是有效的 UTF-8 编码` 拒绝；开头 UTF-8 BOM（`U+FEFF`）在切章前去除且不计入正文/字数。
  大小写不敏感；文件或文件夹基名去掉支持的扩展名、trim 后作为 `suggestedTitle`（截断到最长 100 个
  UTF-16 码元且不拆代理对，去除截断后尾空白，空时回退 `导入手稿`）。解析是确定性的：Markdown 按
  ATX 标题行 `/^#{1,3}\s+(.+?)\s*#*\s*$/` 切章；
  纯文本按中文章节标题行 `/^\s*第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*[章节回卷](?:[\s:：、.-]+(.*))?$/`
  切章；首个标题之前的非空文本成为以文件名/来源名为标题的章节；没有任何标题时整份内容成为
  一个该名称的单章；每个章节内容去掉首尾空白，空内容章节被丢弃，空标题回退 `第 N 章`，字数用
  `countCharacters` 计算；文件按给定顺序合并、`totalWords` 求和。预览返回 `suggestedTitle`、
  各章 `{title, wordCount}`、`totalWords` 与 `sourceKind`（`file`/`folder`）。输入校验文案：
  空白 `请选择手稿文件或文件夹`；路径 trim 后超过 4096 字符 `路径不能超过 4096 个字符`；路径不存在
  `手稿路径不存在`；文件扩展名不支持、或文件夹中没有受支持文件 `只支持 Markdown 或纯文本手稿`
  （M13 起该文案为 `只支持 Markdown、纯文本或 DOCX 手稿` 并支持 `.docx`，见“M13 范围与限制”）；
  非法 UTF-8 `手稿文件不是有效的 UTF-8 编码`；解析后无章节 `手稿内容为空`；`importManuscript`
  输入标题 trim 后超过 100 字 `项目标题不能超过 100 字`；类型 trim 后超过 50 字
  `类型不能超过 50 字`；标题为空/全空白时回退 `suggestedTitle`（仅当最终标题仍为空时才防御性拒绝
  `项目标题不能为空`，正常解析下 `suggestedTitle` 总会回退 `导入手稿`，不会触发）。所有解析/
  校验失败都发生在创建项目之前。
  `importManuscript` 创建项目（`title` 取输入 trim 值或建议标题；`genre` 取输入 trim 值或
  `null`；`permissionMode='director'`、`reviewPreset='standard'`），随后在单次导入中构建并
  批准最小蓝图（前提 `导入的手稿《<title>》`，`storyContract` 为输入类型与空字段，无实体/
  Bible 条目，1 条必选 `event` 锚点“导入手稿”覆盖第 1–N 章，1 卷“正文”下 N 个章节规划项），
  物化章节，并以一个事务导入全部定稿章节：每章 canon 版本 1（正文逐字节等于解析文本、格式
  markdown、`source='human'`、无模型/提示词/上下文、`analysisStatus='none'`、`approvedAt` 非空）、
  active 一级章节摘要（空白折叠为单空格、trim、截取前 200 字符，正文为空时回退章节标题，
  版本 1、`source_revision_ids=[版本 id]`、model null）、章节置 `canon` 且
  `consistencyStatus='ok'`、`verifiedLedgerVersion=0`，并写 `chapter`/`create` 审计（actor
  `user`、reason `导入手稿`、after `{revisionId, summaryId}`）；导入过程不调用 AI、不写事实/
  事件/认知/伏笔/change set/影响项，账本版本保持 0。随后 `syncProjectSummary` 同步书库
  `word_count`/`chapter_count`。创建项目后任何失败（如章节导入异常）都会关闭数据库、尽力丢弃
  新项目（删除文件夹与书库行）并原样抛出原错误。导入后的项目可直接 `ProjectRegistry.open`，
  蓝图、章节、版本、摘要与上下文预览按普通项目工作。
- **DOCX/ePub 出版导出**：无新依赖，基于 Node 内置 `zlib` 的纯 ZIP 写入器（CRC32、UTF-8 文件名
  标记、deflate 或 store、固定 DOS 时间戳由 `modifiedAt` 派生，默认 1980-01-01T00:00:00Z；
  拒绝重复或穿越/绝对/反斜杠路径）与纯 DOCX/ePub 生成器。`ExportService.exportSnapshot` 支持
  `markdown`/`json`/`docx`/`epub`，全部沿用同一 Canon 快照、待处理 `blocker` 门禁、无 canon
  章节拒绝与 `running`→`done`/`error` 生命周期（前置拒绝写 `error` 行且不建目录；收集/写出/
  终态写账本失败清理目录、尽力写 `error` 行并抛 `INTERNAL('导出失败，请稍后重试')`）。DOCX/ePub
  只含 `status='canon'` 章节的 canon 版本正文，草稿/未定稿/drafting 章节与 superseded 内容绝不
  进入；`plan.json` 等既有行为不变。DOCX 输出 `<安全书名>.docx`（ZIP 内 `[Content_Types].xml`、
  `_rels/.rels`、`word/document.xml`，含标题、各章 `第 N 章 <标题>` 与小节正文段落，XML 文本清理
  XML 1.0 非法码点后按 `& < > " '` 转义）；ePub 输出 `<安全书名>.epub`（条目顺序固定：
  `mimetype` 第一且不压缩、内容精确为 `application/epub+zip`；`META-INF/container.xml`；EPUB 3.0
  `OEBPS/content.opf`（标识符 `urn:novel-studio:<projectId>`、`dc:title`、`dc:language`、
  `dcterms:modified`、manifest nav/styles/chapter-NNN、spine 按章序）；`OEBPS/nav.xhtml` 目录链接；
  `OEBPS/styles.css`；
  `OEBPS/chapter-NNN.xhtml` 标题 `第 N 章 · <标题>` 与转义正文段落）。安全书名把
  `\ / : * ? " < > |` 与控制字符替换为 `_`、去尾点/空格、空时回退 `book`、词干最长 60、不加
  路径分隔符；Windows 保留设备名（`CON`/`PRN`/`AUX`/`NUL`/`COM1`–`COM9`/`LPT1`–`LPT9`，按整段或
  首个 `.` 前段大小写不敏感匹配）前加 `_`（如 `CON` → `_CON.docx`，加前缀后词干最长 61）。
  DOCX/ePub 的所有文本与属性先替换 XML 1.0 非法码点（C0 控制字符除 `U+0009`/`U+000A`/`U+000D`、
  代理项 `U+D800`–`U+DFFF`、`U+FFFE`/`U+FFFF`，替换为 `U+FFFD`）再转义 `& < > " '`；合法制表符/
  换行/回车保留。每次 DOCX/ePub 导出写出 `manifest.json`：
  `{schemaVersion:1, projectId, title, format, exportedAt, files}`，`files` 为
  `[<书名文件>, 'manifest.json']` 排序后的相对路径；成功行在
  `library.db.exports` 为 `done` 且 `path` 存在。（M8 时 PDF 以 `INVALID_INPUT('只支持导出
  Markdown、JSON、DOCX 或 ePub 快照')` 拒绝；M10 已实现 PDF 导出与字体嵌入，见“M10 范围与
  限制”。）
- **IPC 与界面**：新增 4 通道（共 63）：`app:pickPath`（主进程注入 `pickPath`，Electron 用
  `dialog.showOpenDialog` 选择文件/文件夹，取消返回 `null`；渲染进程不直接访问文件系统）、
  `projects:importFolder`、`projects:previewManuscript`、`projects:importManuscript`，均使用
  严格 Zod 输入校验与 `ProjectSummary`/`ManuscriptPreviewView` 输出。库首页新增“导入”按钮；
  导入页（`ImportPage`）有“导入手稿”/“导入项目文件夹”两个标签页：手稿页提供路径输入、
  “选择文件”/“选择文件夹”、“解析手稿”、预览（`共 N 章 · 约 M 字` 与章节列表）、“项目标题”、
  “类型（可选）”、“导入手稿”与“返回书库”；文件夹页提供路径输入、“选择文件夹”、“导入项目
  文件夹”；导入成功后自动打开新项目。项目标题/类型/两个路径输入设 `maxLength` 100/50/4096；
  提交时本地校验 trim 后超长输入（`项目标题不能超过 100 字`、`类型不能超过 50 字`、`路径不能
  超过 4096 个字符`）并在字段下方提示、不发起 API 调用；预览返回的超长建议标题预填时截断到
  ≤100。一致性页导出区提供“导出 Markdown”“导出 JSON”“导出 DOCX”“导出 ePub”，存在未处理
  blocker 时四个按钮全部禁用并显示
  `存在未处理的高严重度影响项，暂不能导出。`，成功显示 `已导出：<path>` 与格式标记。
- **Schema 与依赖**：M8 不新增 schema 迁移、不新增依赖；`project.db` 保持 v8、`library.db` 保持
  v3，`SCHEMA_TOO_NEW` 保护不变，M1–M7 所有约束继续生效。
- **限制与边界**：手稿导入仅支持 UTF-8 编码的 `.md`/`.markdown`/`.txt` 文件或单层文件夹
  （不递归），不调用 AI，不抽取实体/事实/摘要候选、不生成或推断 Bible 条目，也不转换 DOCX。
  文件夹导入始终复制而非移动，不覆盖已有项目，只排除源根目录 `project.lock`（嵌套同名文件
  保留）；源为工作区内部路径或包含工作区的祖先路径会被拒绝。DOCX/ePub 导出是
  最小可用出版包（M8 时不含 PDF；M10 已补齐 PDF 导出与字体嵌入，见“M10 范围与限制”），
  不包含封面/插图/目录页排版；M8 时无导出取消、无下载 UI，文件写到项目文件夹 `exports/<id>/`；
  项目文件夹导出/压缩分享/备份分享已在 M9 落地。
- **M9+ 推迟**：导入时的 AI 抽取（实体/事实/摘要候选与人工确认）、Bible
  生成、DOCX 手稿转换；系列/多窗口；Bible/规划/锚点影响；
  LLM 语义影响与递归依赖传递闭包；货币成本估算/预算/强制限额；批量收件箱动作与导出取消；
  自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；多服务商管理；
  故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。（备份/恢复与项目压缩包分享
  已在 M9 落地，见“M9 范围与限制”。）
- **手动冒烟（M8，可选）**：见上方“手动冒烟（Electron）”步骤 22–24；本环境未执行 Electron
  手动冒烟（按计划不启动 Electron，且无真实 provider/key），M8 导入与出版导出本身不需要 AI，
  行为由 `packages/server/src/integration/m8Flow.test.ts`、服务/仓储/IPC/UI 自动化测试与构建
  等价覆盖。步骤 22–24 覆盖库首页“导入” → 导入页两模式、路径选择与预览、成功打开新项目与
  typed 错误，以及一致性页“导出 DOCX”/“导出 ePub”、门禁拦截（PDF 服务端拒绝在 M10 改为
  成功导出，见 m10Flow）。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m8Flow.test.ts` 作为等价验证：
  临时工作区 + 真实 `library.db`（v3）/`project.db`（v8），覆盖手稿预览/导入（ATX 与中文标题、
  文件夹排序、标题/类型覆盖、无效输入、失败清理）、独立项目文件夹克隆导入（新 id、清单/DB
  id 改写、锁定文件排除、源不变、重复导入、工作区内/缺失/无效/损坏/schema 过新拒绝且无残留），
  以及发布导出（pending blocker 门禁与解决、DOCX/ePub ZIP 结构与 manifest、仅 canon 章节、
  Markdown/JSON 仍可用、PDF 导出（M10 更新）、导出账本 done/error 行与路径）。全程无网络。

## M9 范围与限制

- **已实现（M9）**：项目备份与恢复（备份列表/手动备份/从备份恢复/删除/保留数量设置，以及
  打开前、关闭时、每日首次打开、迁移前自动快照）与项目压缩包 `.zip` 的导出/导入；新增 7 个
  IPC 通道（63→70：`projects:exportArchive`、`projects:importArchive`、`backups:list`、
  `backups:create`、`backups:restore`、`backups:delete`、`backups:setRetention`）；路径选择器
  新增 `archive` 类型（`.zip` 过滤器）；新增“备份与分享”页（章节工作室左侧导航“备份”进入）与
  导入页“导入项目压缩包”标签页。
- **ZIP 读取器**：无新依赖，基于 Node 内置 `node:zlib` 的 `inflateRawSync`（`zipReader.ts`）。
  只信任中央目录；支持 stored（0）与 deflate（8）与 data-descriptor 标志（bit 3）；跳过目录
  条目（名称以 `/` 结尾，仍校验路径）；严格校验 UTF-8 文件名、CRC-32 与解压后长度。拒绝条件
  与文案（均为 `AppError('INVALID_INPUT', ...)`）：多盘、Zip64 标记（0xFFFF/0xFFFFFFFF）、
  截断/越界/损坏 EOCD/中央目录/本地头、CRC 或长度不符、文件名非 UTF-8、zlib 解压失败 →
  `压缩包无效`；加密标志（bit 0 或 bit 6）→ `压缩包已加密，暂不支持`；非 0/8 压缩方式 →
  `不支持的压缩方式`；不安全路径（空段、`.`/`..`、绝对路径、`\`、`:` 等非法字符
  `<>:"|?*`、控制字符、段尾 `.`/空格、Windows 保留设备名 `CON`/`PRN`/`AUX`/`NUL`/`COM1`–`9`/
  `LPT1`–`9` 按整段或首个 `.` 前段大小写不敏感匹配）→ `压缩包路径无效`；重复文件路径 →
  `压缩包条目重复`；条目数超过 `maxEntries` → `压缩包条目过多`；单条或累计解压后大小超过限制
  → `压缩包内容过大`。默认上限：`maxEntries=10000`、单条 256 MiB、累计 512 MiB。
- **项目压缩包导出**：`ProjectRegistry.exportArchive(projectId, destinationDir)` 对非回收站
  项目只读导出：目标目录空白 `请选择导出目录`、不存在 `导出目录不存在`、不是目录
  `导出目录无效`；项目/数据库文件缺失 `项目文件已丢失`。项目数据库用 `VACUUM INTO` 生成
  WAL 一致快照（包含尚未 checkpoint 的已提交写入；活动项目复用当前连接，否则临时打开副本/
  源库后关闭），临时快照目录位于系统临时目录并在 `finally` 清理。压缩包条目顺序固定为
  `project.json`（精确字节，缺失 `项目文件夹缺少 project.json`，无效 `项目清单无效`）、
  `project.db`（快照），其后为项目根目录其余文件按路径代码单元序排序；根目录排除
  `project.lock`、`backups/`、`exports/`、`project.db`、`project.db-wal`、`project.db-shm`、
  `project.db-journal` 以及 `.project.json.*`、`.restore-*` 临时文件；跳过符号链接；支持
  `assets/` 子目录与自定义根文件。文件名 `<makeProjectFolderName(书名, 项目 id)>.zip`
  （即 `<净化书名>-<id 前 8 位>.zip`），冲突时依次追加 `-1`、`-2`…；ZIP 由 `buildZip` 生成
  （固定时间取注入时钟 `now()`），先写目标目录隐藏临时文件再原子重命名；失败清理临时文件
  并抛 `INTERNAL('导出项目压缩包失败，请稍后重试')`（上述 typed 前置错误保留）。返回
  `{ path, sizeBytes }`；源项目文件与数据库内容不被修改（仅 SQLite 运行时 `-shm`/`-wal`
  辅助文件可能由读取连接更新）。
- **项目压缩包导入**：`ProjectRegistry.importArchive(archivePath)` 只接受 `.zip`：空白
  `请选择项目压缩包`；路径不存在/非文件 `项目压缩包不存在`；扩展名不是 `.zip`
  `只支持导入 .zip 项目压缩包`；文件大于 512 MiB、`readZip` 任意失败（含加密/不支持方式/
  不安全路径/重复/CRC/限额等）压缩为 `INVALID_INPUT('项目压缩包无效')`。解压到工作区下隐藏
  暂存目录 `.archive-import-<uuid>`（`extractProjectArchive` 跳过根目录 `project.lock` 条目；
  写文件冲突/失败 → `项目压缩包无效`），随后校验并复用文件夹克隆管线：缺少
  `project.json` `项目压缩包缺少 project.json`；缺少 `project.db` `项目压缩包缺少 project.db`；
  清单 JSON/schema/空标题无效 `项目清单无效`；SQLite 头/损坏库/无 `project` 行
  `项目数据库无效`；schema 高于支持版本 `SCHEMA_TOO_NEW`。克隆为新项目 id（文件夹
  `<净化标题>-<新 id 前 8 位>`）、排除根 `project.lock`、在副本上迁移/改写 `project.id`/
  `project.title`、清单 `projectId`/`title` 与 `manifest_hash`、统计章数/字数并写书库行；
  源压缩包不被修改、不覆盖已有项目、重复导入得到独立项目；任何失败删除目标文件夹与书库行，
  暂存目录始终在 `finally` 清理（不留 `.archive-import-*`）。
- **备份管理**：`backups` 表（library v3 既有表，无迁移）记录 `reason` 为 `manual`/
  `auto_open`/`auto_close`/`daily`/`pre_migration` 的快照，文件位于
  `<项目文件夹>/backups/<reason>-<时间戳>.db`（`VACUUM INTO` 生成，冲突加后缀）。注入时钟
  `now()` 同时决定文件名与 `created_at`。`listBackups(projectId)`/`getBackupListView` 返回
  `BackupView { id, projectId, path, fileName, reason, schemaVersion, sizeBytes, createdAt,
  exists }`（`fileName` 为路径 basename，`exists` 检查文件是否仍在）与当前 `retention`；
  回收站/不存在项目 `NOT_FOUND('项目不存在')`。保留数量存 `app_settings` 键
  `backup_retention`（JSON 数字，1–50，默认 5；缺失或存储值非法回退 5），
  `setBackupRetention` 非法（非整数/越界）抛 `INVALID_INPUT('备份保留数量必须是 1 到 50 之间的
  整数')`；设置本身不立即清理，下一次成功备份后 `pruneBackups` 按 `created_at DESC, rowid DESC`
  保留最新 N 份并删除更早的行与文件（只删除位于该项目 `backups/` 目录内的文件；按项目隔离）。
  `backup(projectId, reason)` 仍是同步返回路径，创建后自动执行保留清理；手动/自动失败行为：
  手动备份失败原样抛出（如 `备份项目数据库失败：…`）。
- **自动快照**：`open()` 取得项目锁后先探测 `schema_migrations` 最高版本：
  - `0 < 版本 < 支持版本`：迁移前严格创建 `pre_migration` 备份并清理保留；备份失败则中止
    打开（数据库保持旧版本、释放锁、写 `last_error`）；成功则迁移并跳过本次的 `daily`/
    `auto_open`。
  - `版本 === 支持版本`：尽力创建自动备份——当天（UTC 日期 `now().slice(0,10)`）尚无
    `daily` 备份时创建 `daily`（每日第一次打开），否则创建 `auto_open`；失败被吞掉，不阻塞
    打开。
  - `版本 > 支持版本` 或无版本表：不创建自动备份，沿用既有打开/迁移流程（更高版本仍以
    `SCHEMA_TOO_NEW` 拒绝）。
  `close()` 关闭数据库后尽力创建 `auto_close`（失败吞掉）再释放锁；`delete()`、
  `discardNewProject()` 与恢复流程内部关闭不创建 `auto_close`，恢复后的重新打开也不创建自动
  备份。所有自动备份同样应用保留清理。
- **备份恢复**：`restoreBackup(backupId)` 校验备份行（不存在 `备份不存在`）、项目行非回收站
  （否则 `项目不存在`）与备份文件存在（`备份文件不存在`）。先把备份复制到项目目录内临时
  `.restore-<uuid>.db`：SQLite 头无效 `备份数据库无效`；打开并切换为 `journal_mode=DELETE`、
  应用 forward-only 迁移（旧备份自动升到当前 schema；更高版本以 `SCHEMA_TOO_NEW` 拒绝），
  要求 `project` 行存在（否则 `备份数据库无效`）且 `project.id` 与目标项目一致（否则
  `备份与项目不匹配`）。校验全部在临时副本完成，失败删除临时文件、原项目不变。随后活动项目
  先内部关闭（不自动备份），非活动项目先取项目锁；把旧 `project.db` 及 `-wal`/`-shm`/
  `-journal` 重命名为 `.restore-old-*`，将临时文件重命名为 `project.db`（失败回滚旧文件并抛
  `INTERNAL('恢复备份失败，请稍后重试')`），成功后删除旧文件，从而丢弃恢复后不应重放的旧 WAL；
  更新书库 `schema_version` 为当前最新并通过 `syncProjectSummary` 同步 `word_count`/
  `chapter_count`；活动项目以跳过自动备份的内部打开重新打开并保持 active，非活动项目释放锁后
  返回摘要。恢复不修改 `project.json`、不创建额外备份（无预恢复快照）、不改写备份历史行。
- **备份删除**：`deleteBackup(backupId)` 备份不存在 `NOT_FOUND('备份不存在')`；仅当记录的路径
  位于所属项目 `backups/` 目录内才删除文件（缺失文件忽略；目录外路径不删除），随后删除书库
  行。
- **核心契约与 IPC**：核心新增 `BACKUP_REASONS`/`BackupReason`、`BackupView`、
  `BackupListView`、`ExportArchiveInput`、`ImportArchiveInput`、`ProjectArchiveView`、
  `SetBackupRetentionInput` 及对应严格 Zod schema；`PickPathKind` 增加 `'archive'`。7 个新通道
  共 70 个：
  - `projects:exportArchive`（输入 `{ destinationDir }` trim 1–4096；要求活动项目，否则
    `NO_ACTIVE_PROJECT('请先打开一个项目')`；调用 `registry.exportArchive(active.id, dest)`）
  - `projects:importArchive`（输入 `{ path }` trim 1–4096；不要求活动项目；调用
    `registry.importArchive(path)`）
  - `backups:list`（无输入；要求活动项目；返回 `BackupListView`）
  - `backups:create`（无输入；要求活动项目；`backup(active.id, 'manual')` 后返回刷新后的
    `BackupListView`）
  - `backups:restore`（输入 `{ backupId }`；要求活动项目且无本进程存活任务，否则
    `JOB_RUNNING`；备份必须属于活动项目的列表否则 `NOT_FOUND('备份不存在')`；恢复后丢弃该
    项目缓存的 IPC runtime 并返回 `ProjectSummary`）
  - `backups:delete`（输入 `{ backupId }`；要求活动项目且备份属于活动项目否则
    `NOT_FOUND('备份不存在')`；返回刷新后的 `BackupListView`）
  - `backups:setRetention`（输入 `{ retention }` 整数 1–50；要求活动项目；返回刷新后的
    `BackupListView`）。
  Electron 主进程 `pickPath` 对 `archive` 使用 `openFile` + `项目压缩包` `zip` 过滤器；
  `ProjectRegistryLike` 增加对应方法供 IPC 测试替身实现。全部输入经严格 Zod 校验（未知键/
  越界/空白路径/非法 backupId 返回 `INVALID_INPUT('输入参数无效')`），错误按既有信封映射
  （`AppError` 保留 code/文案，原始异常统一 `INTERNAL('发生内部错误，请稍后重试')` 不泄露路径
  或密钥）。
- **界面**：`BackupPage`（“备份与分享”）由章节工作室左侧“项目导航”新增的“备份”入口进入，
  提供：当前保留数量输入与“保存保留策略”、 “立即备份”、“备份记录”列表（中文原因标签
  `手动备份`/`打开前自动备份`/`关闭时自动备份`/`每日备份`/`迁移前备份`、本地时间
  `YYYY-MM-DD HH:mm`、字节/KB/MB 大小、文件名、缺失徽标 `文件缺失`）、“恢复”/“删除”内联
  二次确认（`确认恢复到此备份？当前项目数据会被覆盖。`/`确认删除这份备份？`）、以及“项目
  压缩包”区的“导出项目压缩包”（先调用 `pickPath({kind:'folder'})` 选择目录，取消不调用
  导出，成功显示 `已导出项目压缩包：<path>`）；错误分别以 `备份载入失败`/`备份失败`/`保存
  失败`/`操作失败`/`无法选择导出目录`/`导出失败` 显示并保持页面可用，缺文件备份禁用“恢复”。
  `ImportPage` 新增第三个标签页“导入项目压缩包”（`项目压缩包路径` 输入、“选择文件”使用
  `pickPath({kind:'archive'})`、“导入项目压缩包”按钮；空白 `请选择项目压缩包`、超长
  `路径不能超过 4096 个字符` 本地校验不调用 API；成功 `onImported` 自动打开新项目；失败
  “导入失败”+typed 文案并保留输入）。`App` 新增 `'backup'` 视图并在工作室与备份页间往返。
- **Schema 与依赖**：M9 不新增 schema 迁移、不新增依赖；`project.db` 保持 v8、`library.db`
  保持 v3，复用既有 `backups` 表与 `app_settings`；M1–M8 所有约束（草稿/Canon 分离、L0 门禁、
  影响/override/故事医生/回滚、导出门禁与账本、导入不调用 AI、IPC 63 通道语义等）继续生效。
- **限制与边界**：ZIP 仅支持 stored/deflate、非加密、非 Zip64/非分卷、UTF-8 文件名；不支持
  分卷/加密压缩包、目录属性、ZIP 注释以外的额外扩展字段语义。项目压缩包是完整项目克隆
  （不是 Canon 快照，不写导出账本，不进入 `exports/`）；导出不包含 `backups/`、`exports/`
  与 `project.lock`；导入时若压缩包含有根 `project.lock` 会被忽略，`backups/`/`exports/` 等
  其它安全路径条目会随项目复制。备份没有锁定/置顶保护（保留清理可能删除任意原因的最旧备份）；
  每日备份只在当天首次打开项目时触发，不提供独立于项目打开的定时后台任务；恢复不自动创建
  预恢复快照、不恢复 `project.json`/书库标题元数据；关闭/打开/每日自动备份失败被静默忽略
  （仅迁移前备份失败阻止打开）；`backups` 行只按项目维度清理，回收站项目的备份行保持但路径
  失效；压缩包导出/导入为同步操作，超大项目会占用内存与事件循环；导入不调用 AI，不做安全
  扫描或病毒检测。
- **M10+ 推迟**：导入时的 AI 抽取（实体/事实/摘要候选与人工确认）、Bible
  生成、DOCX 手稿转换；备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；
  预恢复自动快照与恢复历史审计；zip 加密/分卷/压缩算法扩展；项目压缩包增量/断点导入；系列/
  多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包；货币成本估算/预算/强制限额；
  批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；
  规划/锚点编辑；多服务商管理；故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/
  清理。（PDF 导出与字体嵌入已在 M10 落地，见“M10 范围与限制”。）
- **手动冒烟（M9，可选）**：见上方“手动冒烟（Electron）”步骤 25–27；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M9 备份/恢复与项目压缩包不依赖 AI，
  行为由 `packages/server/src/integration/m9Flow.test.ts`、`zipReader`/`projectArchive`/
  `registry`/`handlers` 与 UI 自动化测试及构建覆盖。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m9Flow.test.ts` 作为等价验证：
  临时工作区 + 真实 `library.db`（v3）/`project.db`（v8）+ 可注入时钟，覆盖自动 `daily`/
  `auto_open`/`auto_close`、手动备份、活动/非活动恢复与计数同步、保留清理行/文件、损坏备份
  拒绝与删除；项目压缩包导出（WAL 一致快照与排除项、源不变）→ 新工作区导入克隆（新 id、
  清单/DB id 改写、章节/风格/资产保留、重复导入、`.archive-import-*` 清理）与无效/损坏/
  缺清单/缺库/损坏库/schema 过新/不安全路径拒绝；以及经真实 IPC handlers 的打开 → 备份 →
  改动 → 恢复后 runtime 刷新（`style:get`/`chapters:list`）→ 导出/导入 → 删除/保留/非法输入/
  无活动项目门禁。全程无网络。

## M10 范围与限制

- **已实现（M10）**：PDF 出版导出（`format: 'pdf'`），补齐 Markdown/JSON/DOCX/ePub/PDF 全部
  五种格式；纯 TrueType 字体解析与 TTC 提取、系统中文 TrueType 字体发现（环境变量
  `NOVEL_STUDIO_PDF_FONT` 覆盖）、A4 排版/自动换行/自动分页、最小 PDF 1.4（Type0/Identity-H
  CID 字体 + CIDToGIDMap + ToUnicode + 完整字体程序 Flate FontFile2 嵌入）与确定性输出；
  `ExportService` 注入式 `loadPdfFont`（默认系统发现）与 `buildPdfFiles`；IPC `exports:snapshot`
  支持 `pdf`（仍无新通道，保持 70 个；handlers 可选注入 `loadPdfFont` 供测试）；一致性页新增
  “导出 PDF”按钮。无 schema 迁移、无新依赖（`project.db` 保持 v8、`library.db` 保持 v3）。
- **TrueType 解析（`truetypeFont.ts`）**：支持普通 sfnt（版本 `0x00010000`/`true`）与 TTC
  集合（`ttcf`，取第一张 face；将所选 face 的表重新打包为独立 sfnt，按 tag 排序、4 字节对齐、
  重算表校验和与 `head.checkSumAdjustment` 使整字体校验和等于 `0xB1B0AFBA`）；拒绝
  `OTTO`/含 `CFF `/`CFF2` 表的字体（`INVALID_INPUT('PDF 字体格式不受支持（仅支持 TrueType
  轮廓字体）')`）与缺失必需表（`head`/`hhea`/`maxp`/`hmtx`/`cmap`/`loca`/`glyf`）、越界/截断、
  非法 `unitsPerEm`（16–16384）、零字形、非法 `hmtx`/`loca`/`glyf` 长度、`locFormat` 非 0/1、
  非法 `head` magic / bbox / ascent-descent、无受支持 cmap 子表
  （`INVALID_INPUT('PDF 字体无效')`）。`cmap` 支持 format 12（Unicode 全平面，优先 platform
  3/10 或 0/4/0/6）与 format 4（BMP，platform 3/1 或 0；支持 `idDelta` 与 `idRangeOffset`
  字形数组），缺失码点映射到 glyph 0；`hmtx` 按 `numberOfHMetrics` 读取并重复最后宽度；
  `postScriptName` 取 `name` nameID 6（平台 3 UTF-16BE 或平台 1 ASCII），净化到
  `[A-Za-z0-9._-]` 并截断 63，缺失/空回退 `NovelStudioFont`。仅解析度量/映射，不解析字形轮廓
  （整字体嵌入）。
- **字体发现（`pdfFont.ts`）**：候选顺序为去空白后非空的 `NOVEL_STUDIO_PDF_FONT`，随后按平台：
  Windows `%SystemRoot%`（否则 `windir`，否则 `C:\Windows`）下 `Fonts/` 的 `simhei.ttf`、
  `Deng.ttf`、`Dengb.ttf`、`msyh.ttc`、`simsun.ttc`；macOS `/System/Library/Fonts/STHeiti
  Medium.ttc`、`Hiragino Sans GB.ttc`、`Supplemental/Songti.ttc`、`/Library/Fonts/Arial
  Unicode.ttf`；Linux wqy-zenhei / arphic uming / Noto CJK 路径；去重保序。逐一跳过不存在、
  读取失败、解析失败（含 CFF）或缺少探针码点 `第`(U+7B2C)/`章`(U+7AE0)/`的`(U+7684)/
  `一`(U+4E00) 的候选，返回第一个合格字体；全部失败抛
  `INVALID_INPUT('未找到可嵌入的中文字体，无法导出 PDF（可设置环境变量 NOVEL_STUDIO_PDF_FONT 指向 TrueType 字体文件）')`。
- **PDF 生成（`pdfExport.ts`）**：`buildPdfBuffer({ title, chapters, font, modifiedAt? })` 纯函数。
  页面 A4 `595×842pt`，左右边距 64pt、上下 72pt；书名 20pt 居中（行高 28pt、后距 14pt）；
  章节标题 `第 N 章 <标题>`（标题空时为 `第 N 章`）16pt（行高 24pt、前距 14pt、后距 8pt）；
  正文 12pt、行高 19pt、段后 6pt；正文按 `\r?\n` 切段并跳过空白行；逐码点测量宽度
  （`glyphWidth × 1000 / unitsPerEm`；缺失字形回退 1000、缺失空格回退 250），CJK 可任意换行、
  ASCII 单词（字母/数字/下划线连续串）在换行点尽量整体移至下一行；放不下时自动换页（页首跳过
  段前距），空内容仍生成 1 页有效 PDF。所有绘制字符按首次出现顺序分配从 1 开始的 CID
  （0 保留 `.notdef`；超过 65535 种字符抛 `INVALID_INPUT('PDF 导出文本包含过多不同字符')`），
  `CIDToGIDMap` 流逐 CID 写入 2 字节大端 glyph id（缺失字形为 0，CID 0 为 0）；`W` 为
  `[1 [w1 ...]]` 1000 单位宽度；Type0 字体 `/Encoding /Identity-H`、`/DescendantFonts`
  CIDFontType2（`/CIDSystemInfo Adobe/Identity/0`、`/DW 1000`）、FontDescriptor（`/Flags 4`、
  `/FontBBox`、`/Ascent`、`/Descent`、`/CapHeight`、`/StemV 80`、`/FontFile2`）；`FontFile2`
  为完整 `font.data` 的 Flate 压缩流（`/Length1` 为未压缩长度）；`ToUnicode` CMap
  （`/Adobe-Identity-UCS`、`<0000> <FFFF>`、每个 `beginbfchar` 最多 100 条，补充平面输出
  UTF-16BE 代理对）；内容流为每行 `BT /F1 <size> Tf 1 0 0 1 <x> <y> Tm <hex CIDs> Tj ET`
  （Flate 压缩，坐标四舍五入 2 位）；Info 含 `/Producer (Novel Studio)`、`/CreationDate`
  （UTC `D:YYYYMMDDHHmmSSZ`，来自 `modifiedAt`，缺失/非法回退 `D:19700101000000Z`）与 UTF-16BE
  BOM 十六进制 `/Title`；字节准确的 xref 表/`trailer`/`startxref`/`%%EOF` 与二进制注释头。
  相同输入与 `modifiedAt` 产生逐字节相同输出。
- **导出集成（`exportService.ts` / `publishingExport.ts`）**：`safeBookFileName` 扩展
  `'pdf'`（与 DOCX/ePub 相同净化/保留名/60 单元截断规则）；`ExportServiceDeps` 新增可选
  `loadPdfFont?: () => TrueTypeFont`（默认 `discoverPdfFont`）。支持集合为
  `markdown/json/docx/epub/pdf`；其它格式（仅可能经直接调用/类型断言到达）在写入账本行之前以
  `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照')` 拒绝，不写账本行也不建
  目录（因为 `library.db.exports.format` 的 CHECK 仅允许这五种枚举值）。PDF 分支调用
  `loadPdfFont()` 与 `buildPdfBuffer`，写出 `safeBookFileName(title, 'pdf')` 与 `manifest.json`
  （`{ schemaVersion: 1, projectId, title, format: 'pdf', exportedAt, files: [pdfFile,
  'manifest.json'].sort() }`，2 空格缩进带尾换行）。PDF 沿用所有格式的 canon-only 快照、
  pending `blocker` 门禁、无 canon 拒绝与 `running`→`done`/`error` 生命周期：字体缺失/生成失败
  删除导出目录、尽力写 `error` 行（原始字体错误文案）并抛
  `INTERNAL('导出失败，请稍后重试')`。
- **IPC 与界面**：不新增 IPC 通道（保持 70）。`exports:snapshot` 的 `format` 枚举已包含 `pdf`；
  `IpcHandlerDeps` 新增可选 `loadPdfFont` 并透传给每个项目 runtime 的 `ExportService`（生产
  省略 → 系统字体发现；测试注入合成字体）。一致性页导出区新增“导出 PDF”按钮：与其余四个按钮
  一样在存在未处理 `blocker` 时全部禁用并显示 `存在未处理的高严重度影响项，暂不能导出。`，
  导出进行中所有按钮禁用，点击调用 `exports:snapshot({ format: 'pdf' })`，成功显示
  `已导出：<path>` 与 `PDF` 标记，失败显示 `导出失败` + 错误文案并保持页面可用。
- **测试与冒烟**：`truetypeFont` 10 项（TTF/TTC/format 4&12/补充平面/校验和/错误文案）、
  `pdfFont` 8 项（候选顺序/平台列表/注入式发现/跳过无效与 CFF/非 CJK）、`pdfExport` 7 项
  （PDF 结构/嵌入字体字节/ToUnicode/缺失字形与代理对/分块/换行分页/坐标/ASCII 词/确定性/字符
  上限）、`exportService` 21 项与 `publishingExport` 19 项、handlers 与 UI 测试及新增
  `packages/server/src/integration/m10Flow.test.ts`（PDF 导出、草稿排除、阻断门禁、五种格式
  共存、未知格式、字体失败账本、IPC 端到端）。本地另以真实 Windows 字体（`simhei.ttf`、
  `msyh.ttc`、`simsun.ttc`）通过 `vite-node` 生成 PDF 并用测试提取器核对结构与文本（未提交
  脚本/产物）；headless Edge 截图无法渲染 PDF 插件，未做人工 PDF 阅读器视觉验收。
- **限制与边界**：仅支持 TrueType `glyf` 轮廓字体（CFF/OTTO 被拒绝；TTC 仅取第一张 face）；
  嵌入完整字体程序而非子集化，PDF 体积随字体增大（真实系统字体约 5–12 MB/册）；无内置字体，
  依赖系统装有受支持的中文字体或设置 `NOVEL_STUDIO_PDF_FONT`（不提供 UI 字体选择/设置项）；
  版式为固定 A4 与内置字号/边距/行距，无封面、插图、目录页、书签、页眉页脚/页码绘制、分节、
  竖排、PDF/A 或加密；布局在内存中同步完成，超长书稿占用内存与事件循环；`modifiedAt` 仅用于
  文档信息日期与确定性（不写入正文）；未知格式拒绝不写导出账本行；导出前可选 L3 审计仍未
  实现。
- **M11+ 推迟（货币成本估算/预算与多服务商管理已在 M11 落地，见下文“M11 范围与限制”）**：
  字体子集化与内置/可配置字体设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/
  插图/目录页/书签/页眉页脚、PDF 加密；导入时的 AI 抽取（实体/事实/摘要候选与人工确认）、
  Bible 生成、DOCX 手稿转换；备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；
  预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点影响；
  LLM 语义影响与递归依赖传递闭包；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体
  合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；
  userData 路径迁移/清理。
- **手动冒烟（M10，可选）**：见上方“手动冒烟（Electron）”步骤 28；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M10 PDF 导出不依赖 AI；行为由
  `m10Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m10Flow.test.ts` 作为等价验证：
  临时工作区 + 真实 `library.db`（v3）/`project.db`（v8）、手稿导入项目与注入式合成 TrueType
  字体，覆盖 pending blocker 拒绝 PDF（`error` 行、无目录）→ 驳回后导出 `<书名>.pdf` +
  `manifest.json`（manifest 精确形状与排序、PDF 头、FontFile2 解压等于字体数据、解码文本含
  书名/章节标题/正文且排除 `归途`/草稿标记/第 2 章）→ Markdown/JSON/DOCX/ePub 同时可用与
  账本计数 → 未知格式前置拒绝 → 字体发现失败记录原始字体文案、清理目录并抛
  `INTERNAL('导出失败，请稍后重试')`；以及经真实 IPC handlers 的打开 → PDF 成功 → 阻断门禁
  信封 → 非法格式输入 → 无字体 handler 失败账本。全程无网络。

## M11 范围与限制

- **已实现（M11）**：模型价格档位（CNY / 百万 tokens）与自动成本估算；项目/全局月度预算
  （UTC 自然月）与提醒/阻断模式、调用前统一守卫（`BUDGET_EXCEEDED`）；多服务商删除、设为默认、
  停用/启用生命周期；设置页服务商列表 + 价格档位 + 全局预算管理；工作室新增“成本”页（月度概览、
  按功能花费、项目预算覆盖）；章节审阅成本页 CNY 显示；`UsageSummary` 增加 `costEstimate`。
  无 schema 迁移、无新依赖（`project.db` 保持 v8、`library.db` 保持 v3）；IPC 70 → 80。
- **定价与成本估算**：`PricingService` 将价格档位存于 `library.db.app_settings` 键
  `pricing.models`（JSON 数组 `{ model, inputPerMillion, outputPerMillion, cachedInputPerMillion }`），
  按模型名 code-unit 排序；模型名 trim 后 1–100 字，非法抛
  `INVALID_INPUT('请输入模型名称（1–100 字）')`；价格须为 0–1,000,000 的有限数，非法抛
  `INVALID_INPUT('模型价格无效，请输入 0 到 1000000 之间的非负数')`；`delete` 幂等；损坏存储
  回退空列表并忽略非法条目。`calculateModelCost`：有效缓存 token = `min(max(0,cached),
  max(0,input))`，可计费输入 = `input - cached`，缓存单价缺省回退输入单价，负/非有限 token 视为
  0，`cost = (可计费输入×输入价 + 缓存×缓存价 + max(0,output)×输出价) / 1,000_000` 四舍五入 6 位
  小数；无价格档位返回 `null`。`UsageRepository` 支持注入时钟：`record` 仅在 `costEstimate`
  未显式提供（`undefined`）时按 `model` 自动计算并写 `cost_estimate`，显式数字或 `null` 原样
  保留；`summary(projectId)` 在总计与每个 `byFeature` 行增加 `costEstimate`（`NULL` 行计入
  token、贡献 0 花费）。
- **预算与守卫**：全局预算存于 `library.db.app_settings` 键 `budget.monthlyLimit`（`null` 或
  0–1,000,000,000）与 `budget.enforcement`（`warn` 默认 / `block`）；`setGlobal` 非法金额抛
  `INVALID_INPUT('预算金额必须是 0 到 1000000000 之间的数字')`，非法模式抛
  `INVALID_INPUT('超预算处理方式无效')`；存储损坏回退 `null` / `warn`。项目覆盖位于
  `project.ai_settings_json.budget.monthlyLimit`（合并保留其它设置；`null` 清除覆盖并删除空
  `budget` 对象），`getProjectOverride` 对损坏 JSON 或非法值视为未设置。`getOverview` 按月
  （UTC `YYYY-MM`）聚合：`projectSpent`（本项目本月定价行花费之和）、`globalSpent`（全库本月）、
  `projectLimitOverride`、`globalMonthlyLimit`、`effectiveLimit = 覆盖 ?? 全局`、
  `enforcement`、`overBudget = effectiveLimit !== null && projectSpent >= effectiveLimit`（限额 0
  立即超预算）、`unpricedCalls`（本月本项目有 token 但 `cost_estimate IS NULL` 的行数）、
  `byFeature`（仅含本月有用量的功能，按 `USAGE_FEATURES` 顺序，token + costEstimate）。每个项目
  runtime 的 AI 调用解析统一经 `guardAiProvider` 包装，全部 7 个 AI 任务服务（蓝图、生成、抽取、
  章级审阅、影响修复、L2/L3 长线审阅、故事医生）在调用 provider 前执行 `assertCanCall`：
  `warn` 模式永不阻断；`block` 模式且超预算时抛
  `AppError('BUDGET_EXCEEDED', '本月 AI 预算已用尽（已用 ¥x.xx / 预算 ¥y.yy），本次调用已阻止')`
  （金额两位小数），任务进入 `error` 且不调用 provider、不写用量行；测试连接不检查预算；
  未定价调用不增加花费也不触发超预算。
- **多服务商生命周期**：`AiSettingsService.deleteProvider`（不存在抛
  `NOT_FOUND('AI 服务商不存在')`；先删 SecretStore 密钥再删行，密钥删除失败则行与默认不变；
  删除默认时默认顺延到 `created_at ASC, rowid ASC` 的第一家剩余服务商，无剩余则清除默认设置）、
  `setDefaultProvider`（停用服务商抛 `INVALID_INPUT('已停用的服务商不能设为默认')`）、
  `setProviderEnabled`（停用当前默认抛
  `INVALID_INPUT('默认服务商不能停用，请先将其他服务商设为默认')`；停用非默认/启用更新
  `updated_at`）；`resolve` 选到停用服务商时在读取密钥前抛
  `AI_NOT_CONFIGURED('AI 服务商已停用，请启用或选择其它默认服务商')`。既有 `save` 仍需重新输入
  API Key 并将服务商重新启用；视图只返回 `hasKey`/`keyMask`，明文 Key 不离开主进程。
- **IPC 与界面**：新增 10 个通道（共 80）：
  `ai:deleteProvider`、`ai:setDefaultProvider`、`ai:setProviderEnabled`、
  `cost:getPricing`、`cost:savePrice`、`cost:deletePrice`、
  `budget:getGlobal`、`budget:setGlobal`、`budget:getOverview`、`budget:saveProject`，均使用严格
  Zod 输入/输出 schema 校验（非法输入返回通用 `INVALID_INPUT('输入参数无效')`）；
  `budget:getOverview`/`budget:saveProject` 需要活动项目（否则 `NO_ACTIVE_PROJECT`），
  `budget:saveProject` 保存覆盖后返回刷新后的概览。`IpcHandlerDeps` 新增必填
  `pricing: PricingService` 与 `budget: BudgetService`，Electron 主进程与集成测试夹具已更新。
  `SettingsPage` 并行加载设置/价格/全局预算，新增“服务商列表”（`默认`/`已停用` 徽标、
  `Key：<mask>`/`未保存 Key`、编辑/设为默认/停用启用/内联确认删除/新增服务商）、“价格档位”
  （列表、编辑、内联确认删除、表单与本地校验、`价格已保存`/`价格已删除`）与“全局预算”
  （`全局月度预算（元）`、`超预算处理` 提醒/阻断、`保存预算`）区块；新增 `BudgetPage`（工作室
  左栏“成本”，App 视图 `budget`）：本月概览（`项目本月花费 ¥x.xx`、`有效预算 ...`、
  `全局本月花费`、`超预算处理：提醒模式/阻断模式`、状态 `预算内` / `已超出预算` /
  `已超出预算，新的 AI 调用将被阻止`、未定价提示 `有 N 次调用未设置模型价格，未计入花费估算。`）、
  `按功能花费` 列表（输入/输出/缓存 token 与 `¥x.xx`）与 `项目预算` 覆盖表单（留空跟随全局，
  `项目预算已保存`，非法金额提示 `预算金额必须是 0 到 1000000000 之间的数字`）；`formatCurrency`
  统一 `¥` + 两位小数（无千分位，负数 `-¥x.xx`，非有限值 `¥0.00`）；`ChapterReviewPanel` 成本页
  显示 `估算花费 ¥x.xx` 与每功能行 CNY 金额。无新依赖、无 Tailwind。
- **测试**：`pricing` 10 项（公式/缓存/钳制/舍入/CRUD/校验/损坏回退）、`usage` 5 项（自动估算、
  显式值保留、summary 成本、注入时钟）、`budget` 19 项（全局/覆盖/概览/边界/守卫/未定价/舍入）、
  `budgetGuard` 6 项、`settings` 24 项（新增 9 项生命周期）、`schemas` 与 `ipc` 契约测试（80 通道）、
  `handlers` 94 项（新增 9 项 IPC/守卫用例）、`api.test` 83 项、`SettingsPage` 24 项（新增 13 项）、
  `BudgetPage` 14 项、`formatCurrency` 2 项、`StudioPage`/`App` 路由与 `ChapterReviewPanel` 成本
  显示用例，以及新增 `packages/server/src/integration/m11Flow.test.ts` 3 个端到端场景。
- **限制与边界**：币种固定 CNY，价格由用户手工维护（无内置预设、不自动拉取服务商价格、无多币种/
  汇率）；预算按月（UTC 自然月）统计，无日/周预算、无 Token 上限、无调用前金额预估、无超预算
  通知/图表/导出报表；预算只拦截 AI 调用，不影响手动编辑/导入/导出/备份；达到限额用 `>=`
  判定（限额 0 立即超预算），`block` 模式下若项目已超预算则所有 AI 调用（含重试/小调用）均被
  阻止，直到提高限额、改为 `warn` 或进入下一自然月；未定价模型（或价格档位被删除后的历史新增
  调用）不增加花费也不计入阻断判定；显式写入的 `cost_estimate` 不会被后续价格变更重算，历史行
  不追溯重算；每个 AI 服务默认使用服务商默认模型（按功能模型覆盖已在 M12 落地，见下文
  “M12 范围与限制”；自动模型路由仍未实现）；`testConnection` 不受预算限制；费用仅为估算，
  可能与服务商账单存在差异；无多窗口/系列等跨项目预算。
- **M12+ 推迟**：自动模型路由（按复杂度/成本启发式）、L1 审阅上下文 token 预算、调用前成本
  预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、
  成本报表/图表导出；字体子集化与字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、
  封面/插图/目录页/书签/页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/
  置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/
  分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱
  动作与导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；
  故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟（M11，可选）**：见上方“手动冒烟（Electron）”步骤 29–30；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M11 的定价/预算/守卫/多服务商生命周期
  不依赖真实网络，行为由 `m11Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。

## M12 范围与限制

- **已实现（M12）**：按功能模型路由。`AI_ROUTING_FEATURES` 固定 8 个功能（`blueprint` 蓝图、
  `generation` 生成、`extraction` 抽取、`review_l1` L1 审阅、`review_l2` L2 审阅、`review_l3`
  L3 审阅、`impact` 影响分析、`story_doctor` 故事医生），可在设置页为每个功能覆盖模型名；覆盖
  全局存于 `library.db.app_settings` 键 `ai.featureModels`（稀疏 JSON 对象 `{ feature: model }`），
  未设置/清除时跟随默认服务商的默认模型；全部 7 个 AI 任务服务按调用目的传入功能解析模型，
  同一任务内的生成/影响修复与抽取分析分别解析；每次调用仍经 M11 预算守卫；设置页新增“按功能
  模型覆盖”区块并显示生效模型与价格档位提示；IPC 80 → 82。无 schema 迁移、无新依赖（`project.db`
  保持 v8、`library.db` 保持 v3）。
- **存储与校验（`AiSettingsService`）**：`getFeatureModels()` 按 `AI_ROUTING_FEATURES` 顺序返回
  8 行 `{ feature, model: string | null }`；存储 JSON 损坏/非对象/未知功能键/空白或超长值均视为
  未设置，合法字符串读取时 trim。`setFeatureModel({ feature, model })`：非法功能抛
  `INVALID_INPUT('AI 功能无效')`；模型为 `null` 时清除该覆盖（持久化为不含该键的对象，全空为
  `{}`），字符串则 trim 后须 1–100 字，否则抛
  `INVALID_INPUT('模型名称不能为空且不超过 100 字')`；写入 `updated_at = nowIso()`，返回刷新后的
  8 行列表。`resolveForFeature(feature)` 使用该功能覆盖模型（否则服务商 `defaultModel`）再复用现有
  `resolve`（默认服务商选择、服务商不存在/缺少 Key/已停用错误保持不变）；既有
  `resolve(providerId?, modelOverride?)` 行为与签名不变，显式调用不受功能覆盖影响。
- **任务路由与成本**：`resolveAi` 依赖签名变为 `(feature: AiRoutingFeature) => Promise<Resolved>`。
  调用映射：蓝图 intake/generate → `blueprint`；章节独立分析（`ChapterAnalysisJobService`）→
  `extraction`；章级 L1 审阅 → `review_l1`；故事医生提案 → `story_doctor`；L2 卷级审阅 →
  `review_l2`、L3 全书审阅 → `review_l3`；章节生成任务先生成（`generation`）再分析（`extraction`），
  影响修复任务先修复（`impact`）再分析（`extraction`），两者对两次调用分别 `resolveAi`，各自传入
  provider/model；草稿 revision 的 `model` 元数据记录生成/修复所用模型，用量账本分别记录每次调用
  的功能、实际模型、provider 与实际花费（按对应模型价格档位估算）。IPC 运行时 `resolveAi(feature)`
  调用 `deps.aiSettings.resolveForFeature(feature)` 后仍用 `guardAiProvider` 包装，因此预算守卫
  对每个功能调用照常生效（`block` 模式超预算时仍在调用 provider 前抛 `BUDGET_EXCEEDED`）。
- **IPC 与界面**：新增 2 个通道（共 82）：`ai:getFeatureModels`（`void` →
  `AiFeatureModelView[]`）与 `ai:setFeatureModel`（`SetAiFeatureModelInput` → 更新后的
  `AiFeatureModelView[]`），均用严格 Zod schema 校验（功能枚举、模型 `string.trim().min(1).max(100)`
  或 `null`），非法输入返回通用 `INVALID_INPUT('输入参数无效')`。`AiSettingsLike` 新增
  `getFeatureModels`/`setFeatureModel`/`resolveForFeature`；Electron 主进程无需新增构造参数（同一
  `AiSettingsService` 实例）。`SettingsPage` 并行加载设置/价格/全局预算/功能模型，新增“按功能模型
  覆盖”卡片：每行功能中文标签（复用 `USAGE_FEATURE_LABELS`）、输入框标签 `<功能>模型`（placeholder
  `留空使用默认模型`）、`生效模型：<覆盖 ?? 默认服务商默认模型 ?? 未配置>`、价格提示
  `输入 ¥x / 百万 · 输出 ¥y / 百万`（有缓存输入价时追加 ` · 缓存输入 ¥z / 百万`；生效模型无价格档位
  显示 `未配置价格档位`）、`保存` / `清除` 按钮（无覆盖时清除禁用；请求进行中该行输入与按钮禁用、
  保存按钮显示 `保存中…`）。本地校验 `请输入模型名称` / `模型名称不能超过 100 字`；成功提示
  `功能模型已保存` / `已恢复默认模型`；失败在共享告警中以 `操作失败` + `保存模型失败：<msg>` /
  `清除模型失败：<msg>` 显示。无新依赖、无 Tailwind。
- **测试**：`schemas` +5（路由功能枚举顺序、视图/输入 schema 校验）与 `ipc` 通道数 82；
  `settings` 24→31（默认 8 行、稀疏持久化与跨实例、trim/更新/null 清除、损坏与部分非法回退、非法
  功能/模型拒绝不写入、`resolveForFeature` 覆盖/回退/显式 `resolve` 不受影响、缺失/无 Key/停用
  错误保持）；7 个任务服务测试各 +1（共 +7：各功能参数断言，章节生成与影响修复分别解析并记录
  不同模型与用量/草稿元数据）；`handlers` 94→96（IPC 列表/设置/清除/非法输入、覆盖模型实际路由到
  provider 与账本、清除后回退默认模型、预算阻断与路由组合）；`api.test` 83→85；`SettingsPage`
  24→29（8 行渲染/生效模型与价格提示、保存更新、本地校验、清除恢复、错误与进行中状态）；新增
  `packages/server/src/integration/m12Flow.test.ts` 2 个端到端场景。
- **限制与边界**：覆盖为全局设置（无按项目模型覆盖）；只替换模型名称，服务商/Base URL/Key 仍
  使用默认服务商（无按功能选择不同服务商）；模型名是不透明字符串，不校验服务商是否真实提供该
  模型（无效模型在调用时由 provider 报错）；无自动模型路由（按复杂度/成本启发式）与服务商故障
  切换/重试/降级；覆盖只影响之后的调用，不追溯修改已产生的运行/用量/草稿元数据；`plan`、`summary`、
  `import`、`other` 当前无 AI 任务，不在可路由列表；预算守卫按活动项目逐次检查，`testConnection`
  不受预算/路由影响；未配置服务商时设置页仍可编辑/保存覆盖但不显示生效模型价格提示。
- **M13+ 推迟**：自动模型路由（启发式/按复杂度）、服务商级故障切换/重试/降级、按功能选择不同
  服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、
  价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、成本报表/图表导出；字体子集化与
  字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/
  页眉页脚、PDF 加密；导入时 AI 抽取/Bible 生成（DOCX 手稿导入已在 M13 落地，见下文“M13 范围与限制”）；备份锁定/置顶、独立后台定时
  备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；
  系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱动作与导出取消；
  自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/
  取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟（M12，可选）**：见上方“手动冒烟（Electron）”步骤 31–32；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M12 的覆盖存储/解析/任务路由不依赖真实
  网络，行为由 `m12Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。

## M13 范围与限制

- **已实现（M13）**：DOCX（`.docx` WordprocessingML）手稿导入。单个 `.docx` 文件或平铺文件夹中与
  `.md`/`.markdown`/`.txt` 混合的 `.docx` 均可通过既有 `projects:previewManuscript`/
  `projects:importManuscript` 流程解析、预览与导入（IPC 保持 82 个通道）；新增无依赖纯函数转换器
  `convertDocxToManuscriptText`（严格 ZIP 读取 + 轻量 XML 扫描）与解析器 `'docx'` 文件类型；导入
  仍创建最小已批准蓝图、全部已定稿章节、确定性摘要与同步字数，不调用 AI、不写用量/事实行；无
  schema 迁移、无新依赖（`project.db` 保持 v8、`library.db` 保持 v3）。
- **ZIP 与 XML 校验（`docxManuscript.ts`）**：以既有严格 `readZip` 读取 `.docx`，限制为最多 1000
  个条目、单条目解压 ≤ 32 MB、总解压 ≤ 64 MB；任何 ZIP 读取/校验失败（非 ZIP、损坏、加密、路径
  不安全、条目/大小超限等）统一包装为 `INVALID_INPUT('DOCX 手稿无效')`。仅读取精确路径
  `word/document.xml`，缺失/非严格 UTF-8（去 BOM 后解码失败）/缺少 `w:document` 或 `w:body`/
  标签不配对、未闭合或注释未结束/`<` 未终止均抛 `INVALID_INPUT('DOCX 手稿无效')`。合法但无正文
  文本的 DOCX 返回空文本，交由导入层以 `INVALID_INPUT('手稿内容为空')` 拒绝。
- **转换规则**：仅提取最外层 `w:p` 段落中的 `w:t` 文本（嵌套段落忽略）；跳过 `w:del`、
  `w:instrText`、`w:txbxContent`、`mc:Fallback` 容器内文本；`w:tab` → `\t`，`w:br`/`w:cr` → `\n`；
  文本与属性值解码 XML 实体（`&amp;`/`&lt;`/`&gt;`/`&quot;`/`&apos;` 及十进制/十六进制数字字符
  引用含代理对；无效实体保留原文）；忽略注释、处理指令与声明，CDATA 内容按字面保留；属性值中
  引号内的 `>` 不结束标签。段落文本去首尾空白，空段落/自闭合段落跳过，段落间以 `\n\n` 连接。
  标题判定：段落内 `w:outlineLvl` 为 0–2 时优先映射为 1–3 级标题；否则 `w:pStyle` 匹配
  `Heading1`–`Heading3`、`Heading 1`–`Heading 3`、`标题 1`–`标题 3`、`标题1`–`标题3`（忽略大小写）
  或本地化纯数字样式 id `1`/`2`/`3` 映射为对应级别；四级及以上样式/大纲级别与 `Title` 等其他
  样式按正文段落处理。标题段落输出 `'#'×级别 + ' ' + 折叠空白后的标题文本`（段内换行折叠为空格），
  正文段落按原样（保留内部换行/制表符）输出。不解析图片、表格结构、自动编号/项目符号、页眉
  页脚、脚注尾注、批注、超链接结构与样式。
- **解析与导入集成（`manuscriptParser.ts` / `manuscriptImportService.ts`）**：`ParseManuscriptFile.kind`
  扩展为 `'markdown' | 'text' | 'docx'`；`docx` 类型的切章行匹配同时接受 Markdown ATX 标题
  （`#`–`###`）与中文文本标题（`第N章/节/回/卷...`，与纯文本规则相同）；`combineManuscriptFiles`
  的 `.docx` 后缀（忽略大小写）从建议标题中去除。`ManuscriptImportService` 识别 `.docx`（忽略
  大小写）为 `docx` 类型并调用转换器；`.md`/`.markdown`/`.txt` 仍严格 UTF-8。文件夹导入按文件
  名 zh-CN 排序读取顶层 `.md`/`.markdown`/`.txt`/`.docx` 并逐个文件独立解析（支持混合格式）。
  不支持的文件/文件夹统一提示 `INVALID_INPUT('只支持 Markdown、纯文本或 DOCX 手稿')`（取代旧文案
  `只支持 Markdown 或纯文本手稿`）；转换/校验在创建项目之前完成，失败不创建项目或残留目录。
- **选择器与界面**：Electron `app:pickPath` 的 `kind: 'file'` 手稿过滤器扩展为
  `['md', 'markdown', 'txt', 'docx']`；导入页手稿提示更新为 `支持 Markdown、纯文本或 DOCX 手稿；
  选择文件夹时会按文件名顺序解析其中的章节文件。`，路径占位符更新为
  `例如：D:/手稿/第一卷.md 或 D:/手稿/第一卷.docx`。预览/导入按钮、校验、错误展示与其余标签页
  行为不变。
- **任务无关与测试**：`docxManuscript` 14 项（段落/标题样式与大纲级别/属性与实体/CDATA/跳过容器/
  嵌套段落/空白/空文档/属性引号/各类无效 ZIP、XML 与 UTF-8 拒绝）、`manuscriptParser` +3（DOCX
  混合标题切章、前言与无标题回退、空章节丢弃；标题去 `.docx` 后缀）、
  `manuscriptImportService` +4（DOCX 预览、混合文件夹顺序、空/损坏 DOCX、DOCX 导入正文换行与
  已定稿章节；更新不支持文案与夹具）、`ImportPage.test` +1（DOCX 提示与占位符），以及新增
  `packages/server/src/integration/m13Flow.test.ts` 2 个经真实 IPC 的端到端场景；既有 `m8Flow`
  不支持夹具由 `.docx` 改为 `.pdf` 并更新文案。
- **限制与边界**：仅 `.docx`（OOXML WordprocessingML），不支持旧版 `.doc`、`.rtf`、`.odt`、
  `.wps`；仅提取正文段落文本与标题样式，不保留粗体/斜体/字号/颜色/图片/超链接/批注/修订历史/
  页眉页脚/脚注尾注/表格合并单元格/列表自动编号（编号前缀文本不在 `w:t` 中，会丢失）；DOCX 中
  每个 Heading 1–3、大纲级别 0–2 或 `第N章` 段落都会切为新章（与 Markdown 导入一致），混合
  标题类型时同时生效，正文中恰好以 `第N章` 开头的普通段落也会被识别为章节标题；加密/受保护
  文档、宏启用 `.docm` 不支持；导入阶段不调用 AI、不生成提纲/Bible 补全/事实抽取（仍留待后续）；
  不支持 `.docx` 内嵌图片提取为项目资产；大文档受 ZIP 解压上限（单条目 32 MB/总计 64 MB）限制。
- **M14+ 推迟**：导入时 AI 抽取（实体/事实/摘要候选与人工确认）、Bible 生成、DOCX 内嵌图片与
  富文本结构、旧版 `.doc`/`.rtf` 转换；自动模型路由（启发式/按复杂度）、服务商级故障切换/
  重试/降级、按功能选择不同服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前成本预估与
  Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；字体子集化与字体/版式设置
  （UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/页眉页脚、PDF 加密；
  备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；
  ZIP 加密/分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；
  批量收件箱动作（批量驳回已在 M14 落地，见“M14 范围与限制”；其它批量动作与导出取消仍推迟）；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；
  规划/锚点编辑；故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟（M13，可选）**：见上方“手动冒烟（Electron）”步骤 33–34；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M13 DOCX 导入不依赖 AI，行为由
  `m13Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。

## M14 范围与限制

- **已实现（M14）**：审阅收件箱批量驳回。新增 `DismissInboxManyInput`/`DismissInboxManyInputSchema`
  与 IPC 通道 `reviews:inboxDismissMany`（82 → 83）；`ReviewInboxRepository.dismissIssues` 在单个
  事务内更新所有目标行；`LongReviewService.dismissIssues` 对共享理由与全部目标做原子校验后批量
  驳回并返回刷新后的 `ReviewInboxView`；审阅收件箱页为可驳回的待处理问题增加复选框与批量操作条。
  无 schema 迁移、无新依赖（`project.db` 保持 v8、`library.db` 保持 v3），既有单条驳回行为不变。
- **服务端语义**：`dismissIssues(issueIds, reason)` 先 trim 理由，空串抛
  `INVALID_INPUT('驳回理由不能为空')`；ID 按首次出现顺序去重，空列表抛
  `INVALID_INPUT('请选择要驳回的问题')`；随后在写入前顺序校验每个 ID：不存在抛
  `NOT_FOUND('问题不存在')`，状态非 `open` 抛 `INVALID_INPUT('只能驳回未处理的问题')`，
  `L0` + `blocker` 抛 `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为例外')` —— 任一失败均不修改
  任何问题；全部通过后仓库在 `db.transaction` 内把每个目标更新为 `status='dismissed'`、
  `resolution_reason=trimmedReason`、`updated_at=nowIso()`，返回 `getInbox()`。单条 `dismissIssue`
  逻辑与文案不变。
- **IPC 契约**：`DismissInboxManyInput { issueIds: string[]; reason: string }`，严格 schema 为
  `issueIds: z.array(z.string().min(1)).min(1).max(500)`、`reason: z.string().max(1000)`（不 trim
  以保留服务层空理由文案）；IPC 层非法载荷（空数组、超过 500 个 ID、空 ID、超长理由、缺字段/多余
  字段、非数组）返回通用 `INVALID_INPUT('输入参数无效')`。`reviews:inboxDismissMany` 输出
  `ReviewInboxView`；`UiApi.reviews.inboxDismissMany`、`mockApi` 默认实现与 `api.test` 调用表同步。
- **界面**：审阅收件箱问题卡片中仅 `status === 'open'` 且非 L0 硬冲突的问题渲染复选框
  （`aria-label="选择问题：<标题>"`）；当当前筛选结果含可驳回问题或存在已选项时显示
  `role="group" aria-label="批量驳回"` 操作条：`全选可驳回问题` 复选框（仅全选/取消当前筛选下
  可驳回问题，无选中项时禁用）、`已选 N 项` 计数、`批量驳回原因` 输入框与 `批量驳回` 按钮
  （进行中显示 `批量驳回中…`）。空/全空白理由点击时显示 `请填写批量驳回原因。`（role status）且
  不调用 API；成功后采纳返回的收件箱、清空选择与理由并显示 `已批量驳回 N 个问题`（N 为提交的
  选择数，role status）；失败显示 `role="alert"` 告警（`批量驳回失败` + 错误信息）并保留选择与
  理由。批量请求中操作条、所有复选框与单条驳回按钮/输入均禁用；单条驳回进行中时批量控件禁用。
  切换层级/状态/严重度筛选清空选择与批量提示/错误/成功信息（保留理由文本）；单条驳回成功、任务
  完成刷新收件箱时按新收件箱裁剪已选集合（仅保留仍可驳回的 ID）。样式复用现有 token（新增
  `.reviews-bulk*` 类），无新依赖、无 Tailwind。
- **测试**：`schemas` +2（M14 输入 schema 接受/拒绝）与 `ipc` 通道数 83；`longReviewService` +4
  （理由/空选择校验、去重与共享理由清空多问题、缺失/已处理/L0 阻塞的整批原子拒绝、L2 批量驳回与
  单条兼容）；`handlers` 96→97（IPC 严格校验、服务错误文案、原子拒绝、成功混合状态与重复驳回）；
  `api.test` 85→86；`ReviewInboxPage` 20→27（仅可驳回问题有复选
  框、选择+理由+成功清空、全选仅作用当前筛选+筛选清空选择、空理由校验、错误保留选择、进行中
  禁用、单条成功后裁剪选择）；新增 `packages/server/src/integration/m14Flow.test.ts` 1 个端到端
  场景。
- **限制与边界**：批量操作仅支持“驳回”一种动作（批量标为例外、批量修复/转候选、批量转任务等仍
  推迟）；一次最多 500 个问题（IPC 限制）；共享同一驳回理由（不能为每个问题写不同理由）；操作
  非事务性跨进程并发防护（单写连接串行；若校验后问题被其它窗口处理会报错或覆盖为已驳回，依单进程
  约束）；无撤销/批量恢复（沿用单条驳回无撤销）；选择仅在当前页面状态保存，刷新/重新进入页面后
  清空；不改变问题分类、严重度、去重键或统计；`L0 blocker` 仍不可驳回（需例外或修复）；
  无批量操作审计新增（仅沿用问题行 `resolution_reason` 与 `updated_at`）。
- **M15+ 推迟**：批量收件箱例外/修复/转候选与批量撤销、导出取消；导入时 AI 抽取/Bible 生成、
  DOCX 内嵌图片与富文本结构、旧版 `.doc`/`.rtf` 转换；自动模型路由（启发式/按复杂度）、服务商级
  故障切换/重试/降级、按功能选择不同服务商、按项目模型覆盖、L1 审阅上下文 token 预算、调用前
  成本预估与 Token 上限、多币种/汇率、价格档位预设/自动拉取、成本告警/报表；字体子集化与字体/
  版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/书签/页眉页脚、
  PDF 加密；备份锁定/置顶、独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与
  恢复审计；ZIP 加密/分卷/其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归
  依赖闭包；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；故事
  医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。
- **手动冒烟（M14，可选）**：见上方“手动冒烟（Electron）”步骤 35–36；本环境未执行 Electron
  手动冒烟（不启动 Electron 且无真实 provider/key），M14 批量驳回不依赖 AI，行为由
  `m14Flow.test.ts`、服务/IPC/UI 自动化测试与构建覆盖。

## 设计与技术栈

M1–M14 使用 React 19 + 纯 CSS 设计 token（`packages/ui/src/styles/tokens.css`），尚未引入
Tailwind（留待后续里程碑）。SQLite 使用 WAL、外键约束与 forward-only 迁移；库迁移以打包
SQL 形式随主进程分发。
