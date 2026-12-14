# Novel Studio

Novel Studio 是一个本地优先的 AI 长篇小说创作工作室。本仓库当前处于 **M5 修订、影响分析与修复**
阶段：在 M1 的库首页与项目生命周期、AI 服务配置，以及“故事种子 → AI 理解 → 方向选择 →
故事蓝图 → 锚点/蓝图审批”闭环，M2 的“批准蓝图 → 章节草稿 → 编辑 → 原子定稿”首章流程，
M3 的章节抽取、确定性 L0 硬冲突、候选持久化、Canon 应用高置信度事实与下一章状态切片，
以及 M4 的手动章级（L1）语义审阅与问题驳回、草稿候选接受/拒绝、生成上下文快照检查器、项目级
token 用量之上，M5 加入已定稿章节的分支修订与影响预览、确定性事实依赖影响分析、
change set/影响项/一致性债、修复草稿任务、事实纠正与持久 override（抑制/替换/补充），以及
带理由和范围、可撤销的 L0 硬冲突例外。影响分析目前只覆盖确定性事实依赖；Bible/规划/锚点
影响、L2/L3 审阅等留待 M6+。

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
  用量账本）、`packages/server/src/integration/m2Flow.test.ts`（物化 → 生成草稿 → 编辑 →
  原子定稿 → 后续章节上下文）、`packages/server/src/integration/m3Flow.test.ts`
  （生成 → 自动抽取/L0 → 高置信度候选仅在定稿入账 → 状态切片进入下一章上下文；L0 硬冲突
  阻止定稿且账本不变）、`packages/server/src/integration/m4Flow.test.ts`
  （L1 审阅/驳回去重 → 候选接受/拒绝 → 定稿；上下文快照与项目用量；L1 不阻断而 L0 blocker
  仍阻断）和 `packages/server/src/integration/m5Flow.test.ts`（修订 → 预览无写入 → 定稿 →
  下游 stale → 修复草稿 → 重新定稿；事实抑制/替换/补充与重分析 override；L0 例外/撤销；
  首章定稿无 change set 与依赖重建）作为等价验证。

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
15. 退出应用后执行 `npm rebuild better-sqlite3` 恢复系统 Node ABI，再跑一次全部门禁。

注意：

- 存在处于 queued/running 的任务（蓝图、生成、抽取、审阅或修复）时，R17 会阻止打开/关闭/
  删除项目；请先取消或等待任务完成。
- 重启后遗留的 queued/running 任务行会保留且不阻塞导航（M1–M5 均不恢复任务），
  恢复/清理留待后续里程碑（M6+）。

## M1 范围与限制

- 已实现：库首页与项目生命周期、AI 设置与加密 Key、种子 → AI 理解 → 方向 → 蓝图、
  锚点逐条审批与蓝图整体审批、用量账本、单进程任务队列、蓝图审阅 UI。
- M1 蓝图审阅后不会生成章节或后续规划；首章垂直切片见下方“M2 范围与限制”。
- M1 时仍未实现（后续里程碑）：事实账本与 L0（M3 已补齐）、L1 审阅与候选处理（M4 已补齐）、
  修订/影响分析/事实纠正/例外（M5 已补齐）；审阅收件箱、规划审阅 UI、导入/导出、多服务商
  管理留待 M6+。
- **R17**：同一时间只打开一个项目；本进程存在任何存活任务（蓝图、章节生成、抽取、审阅或
  修复）时禁止切换/关闭/删除项目。
- **孤儿任务行**：进程退出时仍在 queued/running 的任务会保留在 `jobs` 表；M1–M5 都不会
  恢复，也不会因此阻塞导航；恢复/清理留待后续里程碑（M6+）。
- AI 设置当前是单服务商表单；修改已有服务商必须重新输入 Key（明文永不回填）。
- **种子不会丢**：开始 AI 理解时，原始种子写入 `project.seed_text`；新建向导在种子步骤把
  书名/种子保存为本地草稿（localStorage），项目创建并开始 intake 后清除草稿。
- **Schema 保护**：`library.db` / `project.db` 记录的最高 schema 版本高于当前应用支持的
  版本时，以 `SCHEMA_TOO_NEW` 拒绝启动/打开，避免旧版本写坏新数据。
- 理解阶段的锚点/空白当前只读（R20）：可先在蓝图审阅中编辑锚点；理解阶段编辑留待后续
  里程碑（M6+）。
- 生成蓝图前必须选择一个方向；跳过/混合方向留待后续里程碑（M6+）。
- 生成设置固定为 director / standard / 默认模型；每次生成/每项目的设置留待后续里程碑
  （M6+）。
- `jobs.prompt_version_id` 与 `audit_log.prompt_version_id` 列已预留，M1–M5 均不写入
  （L1 提示词版本记录在 `review_runs.prompt_version_id`，修复草稿提示词版本记录在
  `chapter_revisions.prompt_version_id`）。
- `package-lock.json` 在当前环境有意通过 `registry.npmmirror.com` 解析；未提交 `.npmrc`。
- `app.setName` 已接入；userData 路径迁移/清理留待后续里程碑（M6+）。
  `%APPDATA%/@novel-studio/desktop` 下已有的冒烟数据保持不动。

## M2 范围与限制

- **已实现（M2）**：批准蓝图后物化卷/章 → 章节清单与章计划 → 预算化上下文预览 →
  非流式生成 `{ content, summary }` 草稿 → Markdown 编辑器防抖自动保存 → 原子定稿。
  定稿后只有 canon 正文与 `active` 摘要会进入后续章节上下文；生成用量按项目归属，
  `feature=generation`。
- **已批准蓝图即 M2 计划**：不做 AI 规划调用、滚动规划或规划变更提案；章节物化后，
  重新生成蓝图与编辑规划项都会被锁定，避免章节与计划漂移。
- **编辑器**：Markdown 文本域。TipTap、流式生成、行内 AI 改写、场景偏移与本地撤销历史
  推迟到 M6+。
- **生成**：结构化非流式输出；一次只处理当前一章，暂不支持批量或跨章并行生成。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含 `generation`）时禁止打开/关闭/删除
  项目；重启后遗留的 queued/running 任务行不阻塞导航（M2 不恢复任务）。
- **草稿与 Canon 严格分离**：未定稿版本/摘要（`summaries.status='draft'`）不会进入任何
  章节上下文；定稿是一个 SQLite 事务，版本、摘要、章节、`ledger_version` 与审计日志同时
  提交。
- **M2 时尚未实现（后续里程碑）**：事实账本与 L0（M3 已补齐）、L1 审阅与候选处理（M4
  已补齐）、修订/影响分析/事实纠正/例外（M5 已补齐）；导入/导出、多服务商管理、章节重排、
  孤儿任务恢复/清理、理解阶段锚点/空白编辑、跳过/混合方向、每次生成/每项目设置、userData
  路径迁移/清理、Tailwind 留待 M6+。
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
  会被丢弃。新实体抽取、实体合并与实体进展线留待 M6+。
- **候选可见但不可处理（M3 时）**：M3 只展示待定/接受/拒绝计数与 L0 问题；候选的接受/
  拒绝已在 M4 落地（仅限当前草稿版本，见“M4 范围与限制”），已定稿章节的事实修正/override
  已在 M5 落地（见“M5 范围与限制”）；审阅收件箱动作与故事医生自然语言修正
  （`fact_corrections`）留待 M6+。低置信度候选在 M3 不会进入 Canon；M4 中只有作者显式
  接受后才于定稿入账。
- **L0 是确定性硬检查子集**：已实现六类阻断规则——矛盾的世界事实、使用未习得能力、使用
  未持有物品、已死亡角色行动、时间区间倒置/事件超出本章时间、伏笔回收缺少埋设；另有
  “伏笔逾期未回收”非阻断警告。时间精度不足（`unknown` 或空边界）最多给出
  `medium` 待确认，不阻断。L1 章级语义审阅已在 M4 落地，L0 blocker 的可撤销例外已在 M5
  落地；锚点/节拍覆盖、POV/认知语义与 L2/L3 留待 M6+。
- **M3 结束时未实现**：L1 审阅与候选接受/拒绝 UI 已在 M4 补齐；影响分析、跨章事实依赖与
  Canon 修订、事实覆盖/纠正与 L0 例外已在 M5 补齐；L2/L3 审阅、Canon 回滚 UI、Bible/规划/
  锚点影响、导入/导出、LLM 语义一致性检查、故事医生与批量操作留待 M6+。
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
  override（见“M5 范围与限制”），story doctor 留待 M6+。
- **上下文快照**：生成草稿时把实际使用的预算化上下文（sections/tokens/budget/droppedFor）
  序列化到 `chapter_revisions.context_json`；检查器展示该快照，而不是重新计算的实时预览。
  M4 之前或非 AI 版本没有快照，显示“无生成上下文快照（旧版本或未记录）。”；快照损坏/
  缺失时读取返回 `null`，不影响编辑与定稿。
- **成本只到 token**：审阅用量按项目写入 `library.db.usage_ledger`
  （`feature='review_l1'`，修复重试累计）；检查器汇总 generation/extraction/review_l1 的
  输入、输出与缓存 token，不显示货币金额，也不设预算/限额。
- **M4 时未实现（后续进展）**：审阅例外、影响分析、Canon 修订、事实覆盖与纠正、跨章事实
  依赖边已在 M5 补齐；L0 blocker 仍不可驳回（M5 仅提供可撤销例外）。L2/L3 审阅、L0 blocker
  驳回、回滚 UI、批量审阅/批量操作、项目级审阅收件箱、故事医生、货币成本/预算与强制限额、
  审阅上下文的 token 预算（M4 使用完整状态切片）、实体进展线、导入/导出留待 M6+。
- **触发方式**：M4 只支持作者手动运行 L1（一次一章，无批量或自动触发）；生成任务本身仍只
  自动执行抽取与 L0。
- **R17/R18 仍然生效**：本进程存在任何存活任务（含生成、独立抽取、审阅与修复）时禁止
  打开/关闭/删除项目；重启后遗留的 queued/running 任务行不阻塞导航（M1–M5 均不恢复任务）。
- **Schema v5（M5 升至 v6）**：M4 时 `project.db` 从 v3 前向迁移：v4 增加
  `chapter_revisions.context_json` 与 `review_issues.resolution_reason`，v5 增加
  `review_runs.prompt_version_id`；M5 再前向迁移到 v6（见“M5 范围与限制”）。旧数据保留，
  较高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m4Flow.test.ts` 作为等价
  验证：临时工作区 + 真实 `library.db`（v1）/`project.db`（当前 v6，含 M4 历史迁移）、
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
  按下游章节分组并附证据。Bible/规划/锚点影响与 LLM 语义影响未实现（M6+）；影响引擎按直接
  依赖边一跳计算，不做递归传递闭包。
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
  较高版本仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- **限制与边界**：只支持单章修订与事实纠正；Bible/规划/锚点仅粗粒度人工评审（链接表为
  M6 设计占位）；不做回滚 UI、不阻断导出/发布、无 L2/L3、无语义一致性检查、不做批量操作、
  不估算货币/不设预算限额；修订草稿与修复草稿都需作者手动定稿。
- **M6+ 推迟**：L2/L3 审阅；故事医生自然语言修正提案（`fact_corrections`）；Bible/规划/锚点
  粗粒度影响入口；LLM 语义影响；回滚 UI；导出/发布阻断；货币成本与预算/限额；批量操作；
  审阅收件箱；新实体抽取、实体合并与实体进展线；孤儿任务恢复/清理；导入/导出；多服务商
  管理；规划/锚点编辑等。
- 没有真实 provider/key 时，以 `packages/server/src/integration/m5Flow.test.ts` 作为等价
  验证：临时工作区 + 真实 `library.db`（v1）/`project.db`（v6）、仓储/服务/任务与
  `FakeAiProvider`，覆盖修订 → 预览（无写入）→ 定稿 → 下游 stale → 修复草稿 → 重新定稿、
  事实抑制/替换/补充与重分析 override、L0 例外/撤销，以及首章定稿无 change set 与依赖重建，
  全程无网络。

## 设计与技术栈

M1–M5 使用 React 19 + 纯 CSS 设计 token（`packages/ui/src/styles/tokens.css`），尚未引入
Tailwind（留待后续里程碑）。SQLite 使用 WAL、外键约束与 forward-only 迁移；库迁移以打包
SQL 形式随主进程分发。
