# Novel Studio 数据结构文档

> 版本：0.1 ｜ 日期：2026-12-13 ｜ 状态：Draft for review
> 上游：`01-design.md` ｜ 下游：实现计划、迁移脚本、备份/导入导出
> 标记：✅ 已确认 ｜ 🟡 提议待评审 ｜ ❓ 未决

---

## 0. 摘要

- **一本小说 = 一个项目文件夹**，内含 `project.json`、`project.db`、`assets/`、`exports/`、`backups/`。
- 应用级 `library.db` 管项目卡、最近、全局设置、跨项目用量、模板、备份/导出记录。
- 每本书独立 SQLite：隔离、可搬、可备份、可分享；跨项目搜索后续聚合，不做全局大库。
- 正文以 **Markdown 文本** 为唯一真相；`chapter_revisions` 版本化；`chapters.canon_revision_id` 指向定稿版本。
- 事实账本 append-only；事实带三重时间（故事时间/叙事揭示/角色认知）与叙事模式/真值；关系/能力/物品/位置都是事实谓词。
- 草稿、规划提案、抽取候选、审阅意见都有 `status`；只有人批准/定稿才进 Canon/approved。
- 所有内容变更走审计日志；影响分析沿 `fact_dependencies` / 链接表遍历。

---

## 1. 存储模型总览

### 1.1 两层数据库

| 数据库 | 位置 | 职责 |
|---|---|---|
| `library.db` | 应用数据目录 | 项目索引、最近/置顶/归档/回收站、全局设置、AI provider、跨项目用量、模板、备份/导出记录、编辑会话 |
| `project.db` | 每个项目文件夹 | 该书的 Bible、规划、正文、事实、认知、事件、摘要、审阅、任务、搜索索引 |
| `eval.db`（开发期） | 开发者本地 | 评测用例/评测运行；不随书分发 |

### 1.2 项目文件夹

```
Workspace/
├─ library.db
├─ Novel A/
│  ├─ project.json          # 人可读清单（id/书名/schema 版本/简介/封面）
│  ├─ project.db            # SQLite 主库
│  ├─ project.lock          # 单写实例锁（PID + 时间戳 + 主机名）
│  ├─ assets/               # 封面、插图、地图
│  ├─ exports/              # Markdown/JSON/DOCX/ePub/PDF 快照
│  └─ backups/              # 自动/手动备份（时间戳命名）
└─ Novel B/...
```

### 1.3 SQLite 约定

- `PRAGMA journal_mode=WAL;`
- `PRAGMA foreign_keys=ON;`
- `PRAGMA busy_timeout=5000;`
- `PRAGMA synchronous=NORMAL;`
- ID：TEXT，UUID（建议 UUID v7，时间有序；不强制）。
- 时间戳：ISO 8601 UTC 字符串。
- 布尔：INTEGER 0/1。
- JSON：TEXT，写前 `json_valid()`/应用校验；读侧宽容。
- 枚举：TEXT + `CHECK` 约束（迁移时修订）。
- 所有项目内表都有 `created_at`/`updated_at`；纯派生表可省略。
- 不存 AI 密钥；密钥在 OS keychain/加密配置，`ai_providers.key_ref` 只存引用。
- `project.db` 与 `library.db` 各有 `schema_migrations`。

### 1.4 命名约定

- 表/列：`snake_case`。
- 实体 id：`entities.id`；事实 id：`facts.id`；章节 id：`chapters.id`。
- “叙事顺序”统一叫 `order`；“故事时间”统一用 `tick` 整数；“揭示顺序”用 `revealed_in_order`。
- 章节正文规范格式：**Markdown**（`content_text`）；编辑器状态可另存 `content_json`，但不作为分析/导出真相。

---

## 2. 库索引 `library.db`

### 2.1 `projects`

| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK，UUID |
| name | TEXT | NOT NULL |
| folder_path | TEXT | NOT NULL UNIQUE |
| manifest_hash | TEXT | project.json 内容哈希，用于检测外部改动 |
| genre | TEXT | 类型/题材 |
| status | TEXT | `active`/`archived`/`trash`，默认 active |
| series_id | TEXT | NULL，FK `series.id` |
| cover_path | TEXT | 相对项目文件夹路径 |
| word_count | INTEGER | 缓存值 |
| chapter_count | INTEGER | 缓存值 |
| last_opened_at | TEXT | ISO |
| created_at / updated_at | TEXT | ISO |
| schema_version | INTEGER | 当前项目 DB schema 版本 |
| pinned | INTEGER | 0/1 |
| sort_order | INTEGER | 库首页排序 |
| last_error | TEXT | 打开/迁移失败的最近错误 |

索引：`status`、`last_opened_at`、`series_id`、`pinned`。

### 2.2 `series`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| name | TEXT | NOT NULL |
| description | TEXT | |
| created_at / updated_at | TEXT | |

### 2.3 `backups`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| project_id | TEXT | FK projects |
| path | TEXT | 备份文件/文件夹路径 |
| reason | TEXT | `auto_open`/`auto_close`/`daily`/`manual`/`pre_migration` |
| schema_version | INTEGER | |
| size_bytes | INTEGER | |
| created_at | TEXT | |

M9 起启用（无 schema 变更）：快照文件位于 `<项目文件夹>/backups/<reason>-<时间戳>.db`，
保留数量存 `app_settings.backup_retention`，详见 §4.16。

### 2.4 `exports`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| project_id | TEXT | FK projects |
| format | TEXT | `markdown`/`json`/`docx`/`epub`/`pdf` |
| path | TEXT | |
| status | TEXT | `running`/`done`/`error` |
| error | TEXT | |
| created_at | TEXT | |

### 2.5 `app_settings`

| 列 | 类型 | 说明 |
|---|---|---|
| key | TEXT | PK |
| value_json | TEXT | |
| updated_at | TEXT | |

常见键：`theme`、`language`、`workspace_path`、`default_provider_id`、`default_review_preset`、`telemetry_enabled`、`backup_retention`、`auto_update`，以及 M11 新增的 `pricing.models`（模型价格档位 JSON 数组）、`budget.monthlyLimit`（全局月度预算，可为 `null`）、`budget.enforcement`（`warn`/`block`）与 M12 新增的 `ai.featureModels`（按功能模型覆盖的稀疏 JSON 对象 `{ feature: model }`）。

### 2.6 `ai_providers`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| name | TEXT | 显示名 |
| protocol | TEXT | `openai_compatible`/`anthropic`/`google`/`ollama` |
| base_url | TEXT | |
| default_model | TEXT | |
| key_ref | TEXT | keychain/加密存储引用；**不存明文 key** |
| enabled | INTEGER | 0/1 |
| created_at / updated_at | TEXT | |

### 2.7 `usage_ledger`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| project_id | TEXT | NULL，FK projects |
| feature | TEXT | `blueprint`/`plan`/`generation`/`extraction`/`review_l1`/`review_l2`/`review_l3`/`summary`/`impact`/`import`/`other` |
| provider_id | TEXT | NULL |
| model | TEXT | |
| input_tokens | INTEGER | |
| output_tokens | INTEGER | |
| cached_tokens | INTEGER | 默认 0 |
| cost_estimate | REAL | NULL，按模型价格档位自动估算（CNY，M11）；未定价模型保持 NULL |
| created_at | TEXT | |

### 2.8 `templates`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| name | TEXT | NOT NULL |
| genre | TEXT | |
| description | TEXT | |
| blueprint_json | TEXT | 世界观/角色/锚点模板 |
| plan_json | TEXT | 卷/章节拍模板 |
| created_at / updated_at | TEXT | |

### 2.9 `editor_sessions`

| 列 | 类型 | 说明 |
|---|---|---|
| project_id | TEXT | PK，FK projects |
| chapter_id | TEXT | 上次章节 |
| revision_id | TEXT | 上次草稿/定稿版本 |
| cursor_offset | INTEGER | |
| scroll_top | INTEGER | |
| open_tabs_json | TEXT | 打开的章节/面板 |
| updated_at | TEXT | |

### 2.10 `schema_migrations`

| 列 | 类型 | 说明 |
|---|---|---|
| version | INTEGER | PK |
| description | TEXT | |
| applied_at | TEXT | |

---

## 3. 项目清单与项目元信息

### 3.1 `project.json`

```json
{
  "schemaVersion": 1,
  "projectId": "uuid",
  "title": "星海拾荒者",
  "genre": "科幻",
  "premise": "一句话核心",
  "createdAt": "2026-12-13T00:00:00.000Z",
  "appVersion": "0.1.0",
  "cover": "assets/cover.png"
}
```

用途：库扫描/搬运/导入识别；**不是内容真相**，内容以 `project.db` 为准。

### 3.2 `project`（项目 DB 单行表）

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK，UUID |
| title | TEXT | NOT NULL |
| genre | TEXT | |
| seed_text | TEXT | 用户原始故事种子（原文保留） |
| premise | TEXT | 一句话核心 |
| target_length | INTEGER | NULL，目标字数 |
| language | TEXT | 默认 `zh-CN` |
| permission_mode | TEXT | `director`/`auto`/`chapter`，默认 `director` |
| review_preset | TEXT | `fast`/`standard`/`deep`，默认 `standard` |
| default_provider_id | TEXT | NULL，引用 library.ai_providers |
| ai_settings_json | TEXT | 按功能模型覆盖、预算、温度等 |
| story_contract_json | TEXT | 读者承诺/类型/基调/主题/受众/结局方向 |
| planning_horizon_json | TEXT | 滚动规划窗口（当前弧/卷 + 未来 N 章节拍） |
| style_profile_id | TEXT | NULL，FK style_profiles |
| ledger_version | INTEGER | 事实账本版本；每次 canon 事实变化 +1 |
| created_at / updated_at | TEXT | |

---

## 4. 项目 DB 表结构

### 4.1 结构：弧/卷/章/版本/场景

#### `arcs`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| title | TEXT | NOT NULL |
| order | INTEGER | NOT NULL |
| summary | TEXT | |
| status | TEXT | `planned`/`active`/`done`/`abandoned` |
| start_chapter_id | TEXT | NULL |
| end_chapter_id | TEXT | NULL |
| created_at / updated_at | TEXT | |

唯一：`order`。

#### `volumes`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| arc_id | TEXT | NULL，FK arcs |
| title | TEXT | NOT NULL |
| order | INTEGER | NOT NULL |
| summary | TEXT | |
| status | TEXT | `planned`/`drafting`/`done` |
| created_at / updated_at | TEXT | |

唯一：`order`。

#### `chapters`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| volume_id | TEXT | NULL，FK volumes |
| arc_id | TEXT | NULL，FK arcs（冗余便于查询） |
| order | INTEGER | NOT NULL，叙事顺序，稠密 1..n |
| title | TEXT | NOT NULL |
| status | TEXT | `planned`/`drafting`/`reviewing`/`canon` |
| canon_revision_id | TEXT | NULL，指向定稿 revision（应用层保证） |
| consistency_status | TEXT | `ok`/`stale`/`repairing`，默认 ok |
| stale_since | TEXT | NULL，最近一次被上游改动波及的时间 |
| verified_ledger_version | INTEGER | 上次一致性校验时的 `project.ledger_version` |
| pov_entity_id | TEXT | NULL，FK entities |
| narrator_type | TEXT | `limited`/`omniscient`/`unreliable`，默认 limited |
| story_time_start_tick | INTEGER | NULL |
| story_time_end_tick | INTEGER | NULL |
| story_time_label | TEXT | 展示用 |
| target_word_count | INTEGER | NULL |
| word_count | INTEGER | 缓存 |
| summary_id | TEXT | NULL，FK summaries |
| created_at / updated_at | TEXT | |

唯一：`order`。索引：`volume_id`、`arc_id`、`status`、`consistency_status`、`pov_entity_id`。
`canon_revision_id` 不加 FK（循环），由应用事务保证；可选 deferred FK。

#### `chapter_revisions`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| chapter_id | TEXT | NOT NULL，FK chapters，ON DELETE CASCADE |
| revision_no | INTEGER | NOT NULL |
| parent_revision_id | TEXT | NULL，FK chapter_revisions |
| root_revision_id | TEXT | NULL，血统根，便于树查询 |
| content_text | TEXT | NOT NULL，Markdown 唯一正文真相 |
| content_json | TEXT | NULL，编辑器状态缓存 |
| format | TEXT | 默认 `markdown` |
| source | TEXT | `ai`/`human`/`hybrid` |
| model | TEXT | NULL |
| prompt_version_id | TEXT | NULL |
| status | TEXT | `draft`/`canon`/`superseded` |
| word_count | INTEGER | NOT NULL |
| diff_summary | TEXT | NULL，相对父版本 |
| analysis_status | TEXT | M3：`none`/`running`/`ready`/`stale`/`error`，默认 `none` |
| analysis_error | TEXT | NULL，最近一次抽取/分析失败的中文错误信息 |
| context_json | TEXT | NULL，M4 生成上下文快照（`ChapterContextPreview` JSON）；旧版本为 NULL |
| created_at | TEXT | |
| approved_at | TEXT | NULL |

唯一：`(chapter_id, revision_no)`。
部分唯一索引：`CREATE UNIQUE INDEX ... ON chapter_revisions(chapter_id) WHERE status='canon'`。
索引：`chapter_id`、`status`、`parent_revision_id`、`root_revision_id`。

#### `scenes`

场景是 **revision 文本内的区间**，不是第二份正文；用于 POV/地点/时间/审阅/局部重生成。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NOT NULL，FK chapter_revisions ON DELETE CASCADE |
| order | INTEGER | NOT NULL |
| start_offset | INTEGER | 字符偏移（UTF-16 码元，JS string index） |
| end_offset | INTEGER | 字符偏移（不含，UTF-16 码元） |
| title | TEXT | |
| pov_entity_id | TEXT | NULL |
| location_entity_id | TEXT | NULL |
| story_time_start_tick | INTEGER | NULL |
| story_time_end_tick | INTEGER | NULL |
| narrative_mode | TEXT | 默认 reality |
| goal | TEXT | 场景目标 |
| conflict | TEXT | |
| outcome | TEXT | |
| summary | TEXT | |
| created_at | TEXT | |

唯一：`(revision_id, order)`。索引：`chapter_id`、`revision_id`。

---

### 4.2 实体与设定

#### `entities`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| type | TEXT | `character`/`location`/`faction`/`item`/`ability`/`concept`/`organization`/`event`/`creature`/`deity`/`other` |
| name | TEXT | NOT NULL |
| aliases_json | TEXT | 数组，冗余便于展示；匹配用 entity_aliases |
| summary | TEXT | |
| status | TEXT | `active`/`merged`/`deleted` |
| merged_into_id | TEXT | NULL |
| created_at / updated_at | TEXT | |

索引：`type`、`name`、`status`。

#### `entity_aliases`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| entity_id | TEXT | NOT NULL，FK entities |
| alias | TEXT | NOT NULL |
| kind | TEXT | `name`/`nickname`/`title`/`pronoun`/`other` |
| created_at | TEXT | |

唯一：`(entity_id, alias)`。索引：`alias`。

#### `bible_entries`

世界规则/角色核心设定/力量体系。恒真约束，可版本化。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| entity_id | TEXT | NULL，FK entities；NULL = 世界级规则 |
| kind | TEXT | `trait`/`rule`/`axiom`/`constraint`/`background`/`voice`/`other` |
| title | TEXT | |
| content | TEXT | NOT NULL，自然语言描述 |
| constraint_json | TEXT | NULL，可结构化规则（L0 用） |
| version | INTEGER | 默认 1 |
| supersedes_id | TEXT | NULL |
| source | TEXT | `human`/`ai` |
| status | TEXT | `active`/`superseded` |
| created_at / updated_at | TEXT | |

索引：`entity_id`、`kind`、`status`。

`constraint_json` 示例：

```json
{
  "type": "requires_before_use",
  "abilityEntityId": "uuid",
  "learnedAtFactId": "uuid",
  "severity": "blocker"
}
```

只支持少量可结构化规则；其余交给 L1/L2 语义审阅。

#### `style_profiles`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| scope | TEXT | `project`/`character` |
| entity_id | TEXT | NULL，角色声音 |
| name | TEXT | NOT NULL |
| pov | TEXT | 第一/第三限知/全知 |
| tense | TEXT | 过去/现在 |
| narrative_distance | TEXT | |
| tone | TEXT | |
| sentence_rhythm | TEXT | |
| vocabulary | TEXT | |
| dialogue_style | TEXT | |
| banned_phrases_json | TEXT | AI 味/禁用短语 |
| sample_text | TEXT | 风格样章 |
| created_at / updated_at | TEXT | |

---

### 4.3 规划与锚点

#### `anchors`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| title | TEXT | NOT NULL |
| description | TEXT | |
| type | TEXT | `event`/`relationship`/`ending`/`state`/`scene` |
| hardness | TEXT | `must`/`should` |
| status | TEXT | `planned`/`achieved`/`changed`/`abandoned` |
| source | TEXT | `user`/`ai` |
| approved_at | TEXT | NULL |
| target_chapter_start / end | INTEGER | NULL，叙事顺序范围 |
| target_tick_start / end | INTEGER | NULL，故事时间范围 |
| depends_on_json | TEXT | 锚点 id 数组 |
| completion_evidence_json | TEXT | 章节/事实 id |
| created_at / updated_at | TEXT | |

索引：`status`、`hardness`、`approved_at`。

#### `plan_items`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| parent_id | TEXT | NULL，FK plan_items |
| level | TEXT | `book`/`arc`/`volume`/`chapter`/`scene`/`beat` |
| arc_id | TEXT | NULL |
| volume_id | TEXT | NULL |
| chapter_id | TEXT | NULL |
| order | INTEGER | NOT NULL |
| title | TEXT | NOT NULL |
| summary | TEXT | |
| beats_json | TEXT | NULL，节拍数组 |
| constraints_json | TEXT | NULL，字数/节奏/禁忌 |
| status | TEXT | `proposed`/`approved`/`superseded` |
| version | INTEGER | 默认 1 |
| source | TEXT | `user`/`ai` |
| approved_at | TEXT | NULL |
| target_chapter_start / end | INTEGER | NULL |
| target_tick_start / end | INTEGER | NULL |
| created_at / updated_at | TEXT | |

索引：`parent_id`、`level`、`status`、`chapter_id`、`arc_id`、`volume_id`。

`beats_json` 元素建议：

```json
{
  "order": 1,
  "description": "林澈第一次使用灵视，看见村长身上的黑气",
  "purpose": "建立能力/埋设伏笔",
  "pov": "character_uuid",
  "locationId": "location_uuid",
  "entityIds": ["..."],
  "expectedFacts": ["..."],
  "expectedEvents": ["..."],
  "anchorIds": ["..."],
  "expectedStateChanges": ["..."],
  "foreshadowPlantIds": ["..."],
  "foreshadowPayoffIds": ["..."],
  "anchorId": "anchor_uuid",
  "wordTarget": 1500,
  "hook": "黑气是什么？"
}
```

> beat 级节拍一般存 `beats_json`；`level=beat` 仅用于需要单独审批/引用/追踪的节拍，避免同一节拍维护两份真相。

#### `plan_revisions`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| plan_item_id | TEXT | NOT NULL，FK plan_items |
| version | INTEGER | NOT NULL |
| content_json | TEXT | NOT NULL，完整快照 |
| status | TEXT | `proposed`/`approved`/`superseded` |
| created_by | TEXT | `user`/`ai` |
| created_at | TEXT | |

唯一：`(plan_item_id, version)`。

#### `foreshadows`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| title | TEXT | NOT NULL |
| description | TEXT | |
| planted_chapter_id | TEXT | NULL，FK chapters |
| planted_scene_id | TEXT | NULL，FK scenes |
| planned_payoff_chapter_id | TEXT | NULL |
| due_by_chapter_id | TEXT | NULL，逾期判定 |
| resolved_chapter_id | TEXT | NULL |
| status | TEXT | `open`/`resolved`/`abandoned` |
| importance | TEXT | `low`/`medium`/`high` |
| related_entity_ids_json | TEXT | |
| setup_quote | TEXT | |
| payoff_quote | TEXT | NULL |
| created_at / updated_at | TEXT | |

索引：`status`、`planted_chapter_id`、`planned_payoff_chapter_id`、`due_by_chapter_id`。

#### `foreshadow_links`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| foreshadow_id | TEXT | NOT NULL |
| chapter_id | TEXT | NOT NULL |
| scene_id | TEXT | NULL |
| kind | TEXT | `plant`/`mention`/`payoff` |
| quote | TEXT | |
| created_at | TEXT | |

---

### 4.4 事实、认知、事件

#### `facts`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| subject_id | TEXT | NULL，FK entities；NULL = 世界事实 |
| predicate | TEXT | NOT NULL，如 `has_ability`/`owns`/`located_at`/`alive`/`relation` |
| object_id | TEXT | NULL，FK entities（实体值） |
| value_json | TEXT | NULL，标量/复合值（数量、状态、备注） |
| valid_from_tick | INTEGER | NULL，故事时间起点 |
| valid_to_tick | INTEGER | NULL，终点（开区间） |
| time_precision | TEXT | `exact`/`approx`/`unknown` |
| revealed_in_chapter_id | TEXT | NULL，读者何时知道 |
| revealed_in_order | INTEGER | NULL，冗余 = chapters.order，便于切片 |
| asserted_in_chapter_id | TEXT | NULL，哪章建立 |
| source_revision_id | TEXT | NULL，FK chapter_revisions |
| source_quote | TEXT | NULL，逐字引文 |
| narrative_mode | TEXT | `reality`/`flashback`/`dream`/`vision`/`hypothetical`/`in_world_fiction`/`unreliable` |
| truth_status | TEXT | `true`/`claim`/`belief`/`unknown`/`contradicted` |
| confidence | REAL | 0..1 |
| status | TEXT | `active`/`superseded`/`retconned` |
| superseded_by_id | TEXT | NULL，FK facts |
| created_at / updated_at | TEXT | |

索引：

- `(subject_id, predicate, status)`
- `(object_id, predicate, status)`
- `(valid_from_tick, valid_to_tick)`
- `(revealed_in_order)`
- `(asserted_in_chapter_id)`
- `(status, truth_status)`

说明：

- 关系、能力、物品、位置、生死都是 fact predicate；不要另建第二份“当前值”表。
- `revealed_in_order` 是 `chapters.order` 的冗余，章序重排时在事务内维护；查询更快。
- 事实 append-only：修订时旧的 `superseded`，新的入账；不物理删除历史。
- `truth_status=claim` 用于“文本声称但未证实/角色谎言/不可靠叙述”；`belief` 用于角色误信（也可放 knowledge）。
- `facts.truth_status`/`narrative_mode` 是**初始/默认**值；真值随叙事揭示变化时，用 `fact_reveals` 记录事件链。

#### `fact_reveals`

真值/叙事模式不是静态字段：第 3 章是“声称”，第 20 章被推翻；第 5 章是梦境，第 10 章被证实；不可靠叙述在第 30 章被纠正。状态切片按第 N 章取最新的揭示记录。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| fact_id | TEXT | NOT NULL，FK facts |
| chapter_id | TEXT | NOT NULL，FK chapters |
| order | INTEGER | NOT NULL，叙事顺序冗余 |
| truth_status | TEXT | `true`/`claim`/`belief`/`unknown`/`contradicted` |
| narrative_mode | TEXT | `reality`/`flashback`/`dream`/`vision`/`hypothetical`/`in_world_fiction`/`unreliable` |
| note | TEXT | 为什么变（如“第 20 章揭穿是谎言”） |
| source_revision_id | TEXT | NULL，FK chapter_revisions |
| created_at | TEXT | |

唯一：`(fact_id, order)`。索引：`fact_id`、`order`。
状态切片：取 `order <= N` 的最新一条；没有则回退到 `facts.truth_status`/`narrative_mode`。

#### `fact_dependencies`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| from_fact_id | TEXT | NOT NULL，依赖方 |
| to_fact_id | TEXT | NOT NULL，被依赖方/前提 |
| relation | TEXT | `requires`/`produces`/`contradicts`/`pays_off`/`knows`/`about`/`reveals` |
| confidence | REAL | 0..1；规则派生为 1，LLM 抽取可低于 1 |
| source | TEXT | `rule`/`extraction`/`manual` |
| status | TEXT | `active`/`uncertain`/`stale` |
| created_at | TEXT | |

唯一：`(from_fact_id, to_fact_id, relation)`。索引：`from_fact_id`、`to_fact_id`。
影响分析遍历 `active` + `uncertain`；`uncertain` 影响项降级为建议，不硬阻断。

方向约定：`to_fact_id` 变化 → `from_fact_id` 受影响。例如“使用灵视”依赖“已习得灵视”：`from=使用, to=习得`。

#### `knowledge`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| character_id | TEXT | NOT NULL，FK entities |
| target_type | TEXT | `fact`/`event`/`entity`/`secret`/`plan`/`other` |
| target_id | TEXT | NULL |
| proposition_text | TEXT | NULL，无法引用实体时用文本 |
| learned_at_tick | INTEGER | NULL |
| learned_in_chapter_id | TEXT | NULL |
| learned_in_order | INTEGER | NULL，冗余 |
| status | TEXT | `knows`/`forgets`/`false_belief`/`suspects` |
| confidence | REAL | 0..1 |
| source_revision_id | TEXT | NULL |
| source_quote | TEXT | NULL |
| created_at / updated_at | TEXT | |

索引：`character_id`、`(target_type, target_id)`、`learned_in_order`、`status`。

#### `events`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NULL |
| scene_id | TEXT | NULL |
| order_in_chapter | INTEGER | |
| story_tick | INTEGER | NULL |
| story_time_label | TEXT | NULL |
| title | TEXT | NOT NULL |
| description | TEXT | |
| participant_ids_json | TEXT | 实体 id 数组 |
| location_id | TEXT | NULL |
| pov_entity_id | TEXT | NULL |
| narrative_mode | TEXT | 默认 reality |
| truth_status | TEXT | 默认 true |
| consequences_fact_ids_json | TEXT | |
| source_quote | TEXT | |
| created_at | TEXT | |

索引：`chapter_id`、`story_tick`、`scene_id`。

#### `story_time_points`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| tick | INTEGER | NOT NULL UNIQUE |
| label | TEXT | NOT NULL，如“第一年·秋” |
| kind | TEXT | `exact`/`approx`/`era`/`relative` |
| description | TEXT | |
| created_at | TEXT | |

故事时间用整数 `tick`；作者/AI 可先给近似值，后续细化。`tick` 只是排序标尺，不是真实日历。

---

### 4.5 摘要、索引与提及

#### `summaries`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| scope | TEXT | `chapter`/`volume`/`arc`/`book` |
| target_id | TEXT | 章/卷/弧/项目 id |
| level | INTEGER | 1=章，2=卷，3=弧，4=全书 |
| content | TEXT | NOT NULL |
| source_revision_ids_json | TEXT | |
| version | INTEGER | 默认 1 |
| status | TEXT | `active`/`superseded` |
| model | TEXT | |
| created_at / updated_at | TEXT | |

部分唯一索引：`(scope, target_id, level) WHERE status='active'`。
章摘要定稿后冻结；卷/弧摘要可版本化重算。

#### `entity_mentions`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| entity_id | TEXT | NOT NULL |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NULL |
| scene_id | TEXT | NULL |
| start_offset | INTEGER | UTF-16 码元偏移 |
| end_offset | INTEGER | UTF-16 码元偏移 |
| quote | TEXT | |
| kind | TEXT | `mention`/`appearance`/`important` |
| created_at | TEXT | |

索引：`entity_id`、`chapter_id`。

#### `search_index`（FTS5）

```sql
CREATE VIRTUAL TABLE search_index USING fts5(
  doc_type, doc_id, title, content,
  tokenize='trigram'
);
```

- `doc_type`：`chapter`/`entity`/`bible`/`plan`/`summary`/`review_issue`。
- 中文用 `trigram`；后续可换分词器。
- 由应用在定稿/保存/审阅后增量更新；可重建。

---

### 4.6 审阅

#### `review_runs`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| scope | TEXT | `chapter`/`volume`/`arc`/`book` |
| target_id | TEXT | NOT NULL |
| revision_id | TEXT | NULL |
| layer | TEXT | `L0`/`L1`/`L2`/`L3` |
| preset | TEXT | NULL |
| status | TEXT | `queued`/`running`/`done`/`error`/`cancelled` |
| model | TEXT | NULL |
| prompt_version_id | TEXT | NULL；L1 写 `chapter.reviewL1.v1`，确定性 L0 为 NULL（v5） |
| input_tokens / output_tokens | INTEGER | 默认 0 |
| cost_estimate | REAL | NULL |
| started_at / finished_at | TEXT | |
| error | TEXT | |
| created_at | TEXT | |

索引：`target_id`、`layer`、`status`。

#### `review_issues`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| run_id | TEXT | NOT NULL，FK review_runs |
| severity | TEXT | `blocker`/`high`/`medium`/`low`/`info` |
| category | TEXT | `consistency`/`knowledge`/`timeline`/`foreshadow`/`plan`/`pacing`/`character`/`prose`/`continuity`/`style`/`safety` |
| title | TEXT | NOT NULL |
| description | TEXT | |
| suggestion | TEXT | |
| anchor_quote | TEXT | 原文锚句 |
| anchor_para_index | INTEGER | NULL |
| anchor_start / end | INTEGER | NULL，字符偏移 |
| status | TEXT | `open`/`dismissed`/`fixed`/`converted`/`exception` |
| resolution_reason | TEXT | NULL，驳回理由（M4 v4；`open` 时为 NULL） |
| dedup_key | TEXT | 去重键 |
| exception_id | TEXT | NULL，FK consistency_exceptions |
| target_type / target_id | TEXT | NULL |
| created_at / updated_at | TEXT | |

索引：`run_id`、`status`、`severity`、`dedup_key`。

M3 写入 L0 运行；M4 增加 L1 运行。L0 运行在每次章节分析时同步生成（`scope='chapter'`、
`layer='L0'`、`model=NULL`、`prompt_version_id=NULL`、`status='done'`），规则问题写入
`review_issues`；同一 revision 重新分析时，上一轮仍为 `open` 的 L0 问题会被置为
`dismissed`，避免过期问题继续阻断定稿。

L1 是手动触发、只提供建议的章级审阅：运行行在调用模型前以 `running` 写入，成功置 `done`
（`model` 与 `prompt_version_id='chapter.reviewL1.v1'` 非空，`input_tokens`/
`output_tokens` 累计本次调用及一次修复重试），失败置 `error`，取消置 `cancelled`；失败与
取消仍保留已消耗 token。`review_runs` 不保存缓存 token，缓存 token 只写
`library.db.usage_ledger`（`feature='review_l1'`）。L1 问题不写 Canon 账本，也永不阻断
定稿；只有 `open` 的 L0 `blocker` 阻止定稿。

L1 成功完成时，同一 chapter+revision 上一轮仍 `open` 的问题会以 `dismissed` +
`resolution_reason='已被新一轮章级审阅替换'` 关闭，再插入本轮问题；作者驳回必须提供理由并
将问题置 `dismissed`，之后的审阅会按去重键
（`l1:<chapterId>:<category>:<归一化 anchor_quote 或 title>`）跳过该作者已驳回的发现，不再
重复创建。非空 `anchor_quote` 必须是当前正文的逐字引文，否则该问题不入库；`anchor_quote`
为 NULL 的整体性建议允许保留。L0 blocker 不可驳回；自 M5 起可经 `consistency_exceptions`
标为带理由和范围的例外（`scope` 为 `chapter`/`book`，可撤销），例外激活时解除定稿门禁并注入
生成上下文的 `exceptions` 段，撤销后问题恢复 `open` 并重新阻断（见 §4.12）。

#### `review_issue_links`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| issue_id | TEXT | NOT NULL |
| link_type | TEXT | `fact`/`chapter`/`entity`/`plan`/`anchor`/`foreshadow` |
| link_id | TEXT | NOT NULL |
| created_at | TEXT | |

---

### 4.7 修订与影响分析

#### `change_sets`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| scope | TEXT | `chapter`/`bible`/`plan`/`anchor`/`fact` |
| target_id | TEXT | NOT NULL |
| base_revision_id | TEXT | NULL |
| new_revision_id | TEXT | NULL |
| status | TEXT | `draft`/`analyzing`/`ready`/`applying`/`applied`/`dismissed` |
| summary | TEXT | |
| created_at / applied_at | TEXT | |

#### `impact_items`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| change_set_id | TEXT | NOT NULL |
| target_type | TEXT | `fact`/`chapter`/`foreshadow`/`plan`/`review_issue`/`entity` |
| target_id | TEXT | NOT NULL |
| severity | TEXT | `blocker`/`high`/`medium`/`low` |
| reason | TEXT | NOT NULL |
| suggested_fix | TEXT | |
| auto_fixable | INTEGER | 0/1 |
| status | TEXT | `pending`/`applied`/`dismissed`/`exception` |
| resolution_reason | TEXT | NULL；处理/应用/例外理由（v6） |
| resolved_at | TEXT | NULL；解决时间（v6） |
| created_at / updated_at | TEXT | |

#### `impact_evidence`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| impact_item_id | TEXT | NOT NULL |
| evidence_type | TEXT | `fact`/`chapter`/`quote` |
| evidence_id | TEXT | NULL |
| quote | TEXT | NULL |
| created_at | TEXT | |

#### `consistency_exceptions`

作者显式覆盖 L0 硬冲突；记录理由和范围，避免重复报同一问题。生成上下文会带上“作者已声明例外”，避免 AI 反复“修正”。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| target_type | TEXT | `fact`/`issue`/`chapter` |
| target_id | TEXT | NOT NULL |
| reason | TEXT | NOT NULL |
| scope | TEXT | `chapter`/`volume`/`arc`/`book` |
| created_by | TEXT | `user` |
| created_at | TEXT | |
| revoked_at | TEXT | NULL；撤销后冲突重新出现 |

#### `extraction_runs`

每次抽取的可复现记录：同一 revision 用同模型/同提示词重跑，结果应可比；换模型/提示词可看出差异。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NOT NULL |
| model | TEXT | |
| prompt_version_id | TEXT | |
| status | TEXT | `running`/`done`/`error`/`cancelled` |
| stats_json | TEXT | 候选数/接受数/耗时等 |
| started_at / finished_at | TEXT | |
| error | TEXT | |

索引：`(chapter_id, revision_id)`。

#### `fact_candidates`

抽取候选（M3 含事实/事件/认知/伏笔四种），低置信度候选不自动进 Canon。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| extraction_run_id | TEXT | NOT NULL，FK extraction_runs |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NOT NULL |
| kind | TEXT | M3：`fact`/`event`/`knowledge`/`foreshadow`，决定 `payload_json` 结构 |
| payload_json | TEXT | NOT NULL，对应 kind 的完整抽取载荷 |
| confidence | REAL | 0..1；`>= 0.8` 为高置信度 |
| source_quote | TEXT | 正文逐字引文 |
| status | TEXT | `pending`/`accepted`/`rejected`/`merged` |
| created_at / resolved_at | TEXT | |

#### `fact_corrections`

用户自然语言/UI 纠正事实的提案。**M5 未使用**：M5 的事实纠正走下方 `fact_overrides` 的
`chapter` 作用域即时修正；自然语言提案（故事医生）仍留待 M7+。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| fact_id | TEXT | NULL |
| action | TEXT | `create`/`update`/`supersede`/`delete` |
| payload_json | TEXT | NOT NULL |
| reason | TEXT | |
| source | TEXT | `user`/`ai` |
| status | TEXT | `proposed`/`applied`/`rejected` |
| created_at / applied_at | TEXT | |

#### `fact_overrides`

用户对抽取结果的持久修正：不改原文，但重抽取后仍然生效。解决“Canon 文本是事实来源，但人可以在不修改正文的情况下纠正账本”的冲突。

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| chapter_id | TEXT | NOT NULL |
| revision_id | TEXT | NULL；`revision` 作用域用 |
| target_fact_id | TEXT | NULL，FK facts；纠正既有事实时用 |
| match_key | TEXT | 抽取匹配键：`factSemanticKey`（subject/predicate/object/归一化 value），M5 v6 实现 |
| action | TEXT | `suppress`/`assert`/`replace` |
| payload_json | TEXT | `assert`/`replace` 的新事实载荷 |
| scope | TEXT | `revision`/`chapter`/`project`（M5 忽略 `revision`；即时修正写 `chapter`） |
| reason | TEXT | 用户理由 |
| status | TEXT | `active`/`revoked` |
| created_by | TEXT | `user`/`ai` |
| created_at / updated_at | TEXT | |

应用顺序：抽取 → 应用 overrides → 校验 → 入账。`suppress` 让匹配的抽取结果不进入 Canon；`assert` 补一条事实；`replace` 替换对象/值/状态。
若文本直接断言与 override 相反：账本以 override 为准，UI 标“文本与修正不一致”，让用户选择改正文、标 claim/不可靠叙述，或撤销 override。
M5 的实现细节（顺序组合、即时修正、影响项与审计）见 §4.12。

#### Bible/规划/锚点的依赖链接

影响分析不仅要遍历事实依赖，还要处理“改 Bible/规划/锚点”的影响。补三张链接表：

**`bible_dependencies`**

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| bible_entry_id | TEXT | NOT NULL，FK bible_entries |
| target_type | TEXT | `fact`/`event`/`chapter`/`plan`/`anchor` |
| target_id | TEXT | NOT NULL |
| relation | TEXT | `constrains`/`derives`/`references` |
| created_at | TEXT | |

索引：`bible_entry_id`、`(target_type, target_id)`。

**`plan_links`**

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| plan_item_id | TEXT | NOT NULL，FK plan_items |
| link_type | TEXT | `anchor`/`foreshadow`/`entity`/`chapter` |
| link_id | TEXT | NOT NULL |
| created_at | TEXT | |

索引：`plan_item_id`、`(link_type, link_id)`。

**`anchor_links`**

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| anchor_id | TEXT | NOT NULL，FK anchors |
| link_type | TEXT | `chapter`/`fact`/`plan`/`foreshadow` |
| link_id | TEXT | NOT NULL |
| created_at | TEXT | |

索引：`anchor_id`、`(link_type, link_id)`。

这三张表让“改设定/改规划/改锚点”的影响分析有确定入口。**M5 未创建/未使用**这些链接表
（当前只有事实间的 `fact_dependencies`）；Bible/规划/锚点影响仍留待 M7+。

---

### 4.8 任务、提示词与审计

#### `jobs`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| type | TEXT | `blueprint`/`plan`/`generation`/`extraction`/`review`/`impact`/`summary`/`import`/`export` |
| target_type / target_id | TEXT | |
| status | TEXT | `queued`/`running`/`paused`/`done`/`error`/`cancelled` |
| priority | INTEGER | 默认 0 |
| progress | REAL | 0..1 |
| input_json | TEXT | |
| output_json | TEXT | |
| model | TEXT | |
| prompt_version_id | TEXT | |
| input_tokens / output_tokens | INTEGER | |
| cost_estimate | REAL | |
| error | TEXT | |
| cancel_requested | INTEGER | 0/1 |
| created_at / started_at / finished_at | TEXT | |

索引：`status`、`type`、`created_at`。

#### `job_events`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| job_id | TEXT | NOT NULL |
| seq | INTEGER | NOT NULL |
| kind | TEXT | `chunk`/`log`/`status` |
| payload_json | TEXT | |
| created_at | TEXT | |

唯一：`(job_id, seq)`；可按保留策略清理旧事件。

#### `audit_log`

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| entity_type | TEXT | `chapter`/`bible`/`plan`/`anchor`/`fact`/`entity`/`project` |
| entity_id | TEXT | |
| action | TEXT | `create`/`update`/`supersede`/`delete`/`approve`/`rollback` |
| before_json | TEXT | |
| after_json | TEXT | |
| actor | TEXT | `user`/`ai`/`system` |
| model | TEXT | NULL |
| prompt_version_id | TEXT | NULL |
| reason | TEXT | |
| created_at | TEXT | |

#### `schema_migrations`

同库索引结构：`version`/`description`/`applied_at`。

#### `prompt_versions`（应用级，可放 library.db 或随项目快照）

| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK |
| key | TEXT | 如 `chapter.generate` |
| version | INTEGER | |
| template | TEXT | 提示词模板 |
| schema_json | TEXT | 结构化输出 schema |
| model_recommendation | TEXT | |
| notes | TEXT | |
| created_at | TEXT | |

项目内 revision/job/review 只存 `prompt_version_id`；为了跨机器可复现，可把渲染后的 prompt 哈希存入 audit，不存全文。

---

### 4.9 M2 首章垂直切片实现说明

M2 只落地“批准蓝图 → 章节草稿 → 编辑 → 原子定稿”的首章闭环，以下为实现约定：

- **章节/卷 id 镜像规划项 id**：`volumes.id` 与 `chapters.id` 直接使用已批准
  `plan_items.id`（分别对应 level=volume / level=chapter）。物化使用
  `INSERT ... ON CONFLICT DO NOTHING` 幂等执行，重复 `chapters.list` 不新增、不重排；
  章节 `order` 按“卷 order → 规划项 order”压成全局稠密 1..n。
- **摘要暂存**：生成草稿时同时写入一条 `summaries` 草稿行，`status='draft'`、
  `version=1`、`source_revision_ids_json` 指向该草稿 revision。它只用于编辑器展示，
  不进入任何章节上下文。定稿事务将同一行提升为 `status='active'` 并分配正式
  `version`；M2 一章只能定稿一次。
- **规划锁定**：章节物化后，`BlueprintRepository.saveDraft` 拒绝重新生成蓝图，
  `updatePlanItem` 拒绝编辑规划项；M2 不提供规划变更提案。
- **编辑器**：正文真相仍是 `chapter_revisions.content_text`（Markdown）；M2 编辑器是
  Markdown 文本域 + 防抖自动保存，不写 `content_json`，不计算场景偏移。
- **生成**：结构化非流式 `{ content, summary }`，一次一章；不做流式、行内改写或批量生成。
- **推迟**：事实/认知/事件、L0/L1 审阅、影响分析与 Canon 修订均未在 M2 落地；
  `facts` 等表与相关查询在 M2 时为设计占位（M3–M5 已分别落地，见 §4.10–§4.12）。

### 4.10 M3 一致性引擎实现说明

M3 落地“生成 → 抽取 → 候选/L0 → 定稿入账 → 下一章状态切片”的闭环，以下为已实现的
约定（`docs/02-data-model.md` §4.3–4.7、§5.1 的落地子集）：

- **分析状态**：`chapter_revisions.analysis_status` / `analysis_error` 是版本级生命周期。
  新建草稿为 `none`；分析开始置 `running`；抽取成功且同一事务写入候选/L0/统计后置
  `ready`；任何失败置 `error` 并写入错误信息；编辑正文（`updateDraft`）置 `stale` 并清空
  错误。定稿只接受 `ready`，且要求存在该版本的已完成抽取运行；抽取期间正文被并发修改时，
  完成事务以“正文未变”CAS 拒绝，不会把旧文本的分析标成 `ready`。
- **抽取运行**：每次分析写一条 `extraction_runs`（`status` `running`→`done`/`error`，
  `prompt_version_id='chapter.extract.v1'`）。`stats_json` 保存
  `{ chapterTime, total, pending, accepted, rejected }`；`total` 是校验前条目数。定稿后
  同一 run 的统计会被重写为实际接受/待定计数，`chapterTime` 保留。
- **候选**：`fact_candidates.kind` 区分 `fact`/`event`/`knowledge`/`foreshadow`，
  `payload_json` 保存对应类型的完整载荷，`confidence`/`source_quote` 提升为列。抽取后所有
  有效候选以 `pending` 写入；重新分析同一 revision 时旧 `pending` 行置 `rejected` 后再插入
  新行，不会留下两批待定候选。抽取/分析阶段不写 `facts`/`events`/`knowledge`/
  `foreshadows`；这些账本行只在 Canon 定稿事务中按高置信度候选应用（见下文“定稿应用”）。
- **L0 审阅运行**：每次分析写一条已完成的 `review_runs`（`layer='L0'`、`scope='chapter'`、
  `model=NULL`）及其 `review_issues`。M3 的阻断规则是：矛盾的世界事实、使用未习得能力、
  使用未持有物品、已死亡角色行动、时间区间倒置/事件超出本章时间、伏笔回收缺少埋设；
  “伏笔逾期未回收”为 `high` 警告。`open` 的 `blocker` 阻止定稿；重新分析会关闭上一轮
  `open` 问题（记为 `dismissed`）。
- **状态切片**：`ConsistencyRepository.stateSlice(order, storyTick)` 按 §5.1 的简化版实现：
  只读取已提交账本；事实要求 `status='active'`、`revealed_in_order <= N`、在 `storyTick`
  有效（空 tick 表示不限），并由 `order <= N` 的最新 `fact_reveals` 决定有效真值/叙述模式；
  `true` + `reality`/`flashback` 进入世界状态桶，`claim`/`belief`/`unknown` 进入声称桶；
  认知要求 `learned_in_order <= N`、状态为 `knows`/`suspects`/`false_belief`，并受
  `learned_at_tick` 约束；伏笔要求 `status='open'` 且 `planted_in_order <= N`。M3 不做
  §5.1 Step 1 的实体预过滤（数据规模小，按全表选择），实体进展线留待 M7+。
- **0.8 自动接受阈值**：`confidence >= 0.8`（含）为高置信度。高置信度候选参与 L0，并在
  Canon 定稿时应用；低置信度（`< 0.8`）保持 `pending`，不参与 L0 阻断、不进入状态切片、
  不进入上下文。M3 没有 `fact_overrides`/`fact_corrections`，作者不能在接受前修正候选；
  M4 提供仅限当前草稿的候选接受/拒绝（见 §4.11）；M5 提供已定稿章节的事实纠正与持久
  override（见 §4.12），故事医生自然语言提案（`fact_corrections`）留待 M7+。
- **定稿应用**：单个 SQLite 事务内先完成既有 Canon 校验（`ready`、无 blocker、正文非空、
  摘要存在、规划已批准），再提升版本/摘要/章节、递增 `ledger_version`、写审计，并应用
  最新已完成 run 的高置信度候选：事实行 + 章节 order 上的初始 `fact_reveals`、事件行、
  认知行、伏笔埋设行 + `foreshadow_links`（mention 仅在已有同名伏笔时链接；payoff 解析
  同名 open 伏笔，缺少埋设会中止并整体回滚）。章节 `story_time_*` 来自 run 的
  `chapterTime`；低置信度候选保持 `pending`。任一应用步骤失败都回滚整个定稿，不留下
  canon/ledger/账本半状态。
- **M3 未使用（后续进展）**：`fact_dependencies`、`fact_overrides`、`change_sets`、
  `impact_items`/`impact_evidence`、`consistency_exceptions` 在 M3 时为设计占位，已在 M5
  落地（见 §4.12）；L1 已在 M4 落地（见 §4.11）；`fact_corrections`（故事医生自然语言提案）、
  L2/L3 已在 M6 落地（见 §4.13）；锚点检查与 Bible/规划/锚点影响留待 M7+。

### 4.11 M4 章级审阅与候选处理实现说明

M4 落地“可选章级审阅 + 候选人工裁决 + 生成上下文快照 + 项目 token 用量”，以下为已实现
约定（§4.5–4.7、设计 §9.1–9.6 的落地子集）：

- **Schema v4/v5**：`project.db` 前向迁移。v4 在 `chapter_revisions` 增加 `context_json`
  （生成上下文快照），在 `review_issues` 增加 `resolution_reason`；v5 在 `review_runs`
  增加 `prompt_version_id`。旧行保持 NULL，不重写历史。
- **L1 运行**：`ChapterReviewJobService.startReview` 创建持久化 `review` 任务，写入
  `review_runs`（`scope='chapter'`、`layer='L1'`、`target_id=chapterId`、
  `revision_id=当前版本`、`model=解析到的模型`、`prompt_version_id='chapter.reviewL1.v1'`）。
  运行从 `running` 进入 `done`/`error`/`cancelled`；成功时累计的输入/输出 token 写回 run，
  失败/取消保留已消耗 token。审阅前后正文被编辑时，完成事务以“正文未变”CAS 拒绝，问题与
  关闭操作整体回滚。L1 只允许当前 revision（含 canon），不写 `facts`/`fact_reveals` 等
  账本，也不参与定稿门禁。
- **问题生命周期**：模型返回的非空 `anchor_quote` 必须逐字出现在正文中，否则丢弃；`null`
  引文允许保留。同一响应内相同去重键只保留第一条。新一轮成功审阅会把同一 chapter+revision
  上一轮仍 `open` 的 L1 问题置为 `dismissed` 并记录
  `resolution_reason='已被新一轮章级审阅替换'`；作者驳回必须提供非空理由，记录在
  `resolution_reason`。作者驳回的 L1 去重键在后续审阅中被跳过，不会重复创建（系统替换理由
  不参与该抑制）。L0 blocker 不可驳回；M5 起可标为带理由和范围的例外，其余 L0/L1 问题
  仍可驳回（见 §4.12）。
- **候选处理（仅当前草稿）**：`ChapterRepository.commit` 应用候选的条件是
  `confidence >= 0.8` 或候选行 `status='accepted'`；`rejected` 永不应用，未处理的低置信度
  行保持 `pending`。`acceptCandidate`/`rejectCandidate` 只接受当前草稿 revision 的候选；
  已定稿章节的候选返回
  `INVALID_INPUT('已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实')`（M5 中通过
  “事实”页的 `fact_overrides` 即时修正处理，候选本身仍不可逐条裁决），旧草稿候选返回
  `INVALID_INPUT('只能处理当前草稿版本的候选')`。候选解析只改
  `fact_candidates.status`/`resolved_at`，账本写入仍只发生在定稿事务内。重复接受/拒绝同一
  状态幂等，翻转已处理候选被拒绝。
- **生成上下文快照**：`ChapterService.generateDraft` 在调用模型前计算预算化上下文，并把
  `JSON.stringify(preview)` 写入新 revision 的 `context_json`；`ChapterRepository.getContext`
  用 `ChapterContextPreviewSchema` 校验后返回，缺列/缺值/坏 JSON/结构不符均返回 `null`。
  `ChapterReviewView.context` 直接返回该存储快照（`sections`/`totalEstimatedTokens`/
  `budgetTokens`/`droppedFor`），不会用当前状态重新生成预览；M4 之前或人写 revision 没有
  快照。
- **项目用量**：每次 L1 provider 调用（含修复重试）按 `projectId` 写
  `library.db.usage_ledger`（`feature='review_l1'`、provider/model、输入/输出/缓存 token）。
  `review_runs` 只保存输入/输出 token；缓存 token 只在账本中。`ChapterReviewView.usage`
  汇总当前项目的 generation/extraction/review_l1 等已发生 feature，token 之外没有货币估算
  或预算执行。
- **M4 未使用（后续进展）**：L2/L3 运行、审阅例外、批量操作、项目级收件箱、影响分析、
  Canon 修订、`fact_corrections`/`fact_overrides`、故事医生与货币预算在 M4 时为设计占位；
  其中审阅例外、影响分析、Canon 修订、`fact_overrides` 已在 M5 落地（见 §4.12），
  L2/L3 与项目级审阅收件箱已在 M6 落地（见 §4.13）；`fact_corrections`/故事医生、批量操作
  与货币预算留待 M7+。

### 4.12 M5 修订与影响实现说明

M5 落地“修订章节 / 纠正事实 → 确定性影响 → 一致性债 → 修复草稿 → 例外”的闭环，以下为
已实现约定（§4.4、§4.7、§5.2、§8.2 的落地子集）：

- **Schema v6**：`project.db` 前向迁移新增六张表，无 ALTER，旧数据保留：
  `fact_dependencies`（`from_fact_id`/`to_fact_id`/`relation`/`confidence`/`source`/`status`，
  UNIQUE `(from,to,relation)`）、`change_sets`、`impact_items`（含 `resolution_reason`/
  `resolved_at`、`auto_fixable` 0/1）、`impact_evidence`、`consistency_exceptions`、
  `fact_overrides`。索引覆盖依赖两端、change set/状态/目标、证据归属、例外目标/撤销时间、
  override 章节/状态/匹配键。schema 版本高于 6 仍以 `SCHEMA_TOO_NEW` 拒绝。
- **修订生命周期**：`startRevision(chapterId)` / `beginRevision(chapterId, draft, meta)` 要求
  章节为 `canon` 且有 canon revision，且不存在比 canon revision 更新的草稿 revision，否则以
  `只有已定稿章节可以修订` / `章节已有未定稿的草稿` 拒绝。新 revision 的
  `revision_no = max + 1`、`parent_revision_id = 旧 canon`、`root_revision_id = 旧根`，
  复制 canon 正文（或采用修复草稿内容）并暂存一条引用新 revision 的 `draft` 摘要；
  `startRevision` 记 `source='human'`/`model=NULL`/`prompt_version_id=NULL`/`context_json=NULL`，
  `beginRevision` 记录调用方元数据与上下文快照。章节置 `drafting`，但
  `canon_revision_id`、旧 canon revision 与 active 摘要保持不变；再次修订会因已有草稿被拒。
  当前版本选择优先取比 canon 新的最高 `revision_no` 草稿，否则取 canon revision。
- **修订分析与上下文**：修订草稿的抽取分析与生成/修复上下文都读取严格早于本章的状态切片
  `stateSlice(order - 1, …)`，因此不会看到本章即将被替换的旧 canon 账本；章节分析使用
  `storyTick=null`，上下文使用章节已记录的故事时间起点。L1 审阅同样使用
  `stateSlice(order - 1, null)`，修订的旧 canon 行不会泄入建议审阅。定稿仍要求当前草稿
  `analysisStatus='ready'`、存在已完成抽取运行、无 open L0 blocker、规划已批准、暂存摘要
  引用该 revision。
- **修订定稿的账本替换**：在同一个 SQLite 事务内，先完成 canon 校验并提升版本/摘要/章节、
  递增 `ledger_version`；随后替换本章贡献：
  1. 本章所有 active 事实置 `superseded`；应用新候选后将语义键（`factSemanticKey`）匹配的
     新旧事实以 `superseded_by_id` 关联（未匹配者为 NULL）。
  2. 删除本章 `events`（`chapter_id`）、`knowledge`（`learned_in_chapter_id`）、
     `foreshadow_links`（`chapter_id`）旧行。
  3. 将本章回收的 `foreshadows`（`resolved_chapter_id = 本章`）回退为 `open`、清空
     `resolved_chapter_id`/`payoff_quote`；本章埋设但新候选未重植的 `open` 伏笔置
     `abandoned`（已回收的保持 `resolved` 以便报告影响）。
  4. 重植同名伏笔（归一化标题匹配、同 `planted_chapter_id`）复用既有行与 id，更新描述/
     相关实体/到期章/埋设引文并保留/恢复状态（`abandoned` 可重新打开为 `open`），不插入重复行。
  5. 应用候选后、重建依赖前，用**重建前**的依赖边与本章旧/新事实运行影响引擎，写入
     `change_sets`（`scope='chapter'`、`base_revision_id=旧 canon`、`new_revision_id=新
     revision`、有影响项时 `ready`、否则 `applied`）与影响项/证据；首次定稿不建 change set。
  6. 应用针对本章的待处理影响项，重建规则依赖，最后将本章更新为 `consistency_status='ok'`、
     `stale_since=NULL`、`verified_ledger_version=ledger_version`；旧 canon revision 与
     active 摘要置 `superseded`，新 revision/摘要提升为 `canon`/`active`，写
     `chapter`/`approve` 审计。任一步失败整体回滚。
- **确定性依赖与影响**：`deriveFactDependencyEdges` 只为世界事实（`truthStatus='true'` 且
  `narrativeMode` 为 `reality`/`flashback`）建 `requires` 边：`uses_ability → has_ability`、
  `uses_item → owns`，要求同非空主体、相同非空 `objectId ?? value` 键、`[from,to)` 有效期
  重叠，排除自环与重复，结果按事实 id 确定性排序。`rebuildRuleDependencies` 先删除
  `source='rule'` 边，保留抽取/人工边并跳过已存在的 `(from,to,relation)` 键后重插规则边；
  运行时打开项目、每次 canon 定稿（含首次）与每次事实修正都会重建；**预览不重建、不写库**。
  影响引擎按事实语义键 + 真值/叙事模式/有效期/时间精度做 diff（`removed`/`changed.before`
  为变更旧事实，`added` 为新事实）。对每个变更旧事实沿 active/uncertain 依赖边（忽略
  `stale` 边）找直接下游，同一目标事实的多条下游边按依赖事实的可观察字段（不含事实 id）确定性
  排序以保证预览合成 id 与 apply 真实 id 顺序一致：依赖事实缺失、同章或目标章
  `order <= 改动章 order` 时跳过；
  边为 uncertain 或 `confidence < 0.8` 时降级 `medium`，否则 `requires` 且依赖事实为
  `uses_ability`/`uses_item` 时为 `blocker`，其余为 `high`。被移除埋设且下游仍有回收的伏笔
  产生 `high` 影响。影响按目标章分组（每章一项、取最高严重度、原因以 `；` 连接、证据去重、
  按严重度再按章序排序）。汇总格式为
  `第N章修订：移除 X 条、变更 Y 条、新增 Z 条事实，影响 K 个下游章节`（0 项时为
  `未影响下游章节`）。M5 只做直接依赖一跳，不做递归传递闭包；§5.2 的递归查询为后续设计。
- **change set / 影响项 / stale 生命周期**：影响项初始 `pending`；作者可经 `ImpactService.resolveImpact`
  带非空理由 `dismiss` 或置 `exception`，仅 pending 项可处理。重新定稿目标章节时，所有
  `target_type='chapter'` 且 pending 的项置 `applied`、`resolution_reason='章节已重新定稿'`、
  写 `resolved_at`。change set 的状态由项聚合刷新：仍有 pending 时保持 `ready`；无 pending 后
  若存在 applied 项为 `applied`，否则为 `dismissed`；`applied_at` 在首次 applied 时补齐。
  `insertChangeSetInTx` 对项的不同目标章节写 `consistency_status='stale'` 并用
  `COALESCE(stale_since, now)` 保留首次 stale 时间；`verified_ledger_version` 保持旧值。
  每次定稿或事实修正均递增 `project.ledger_version`；重新定稿章节恢复 `ok`、清空 `stale_since`
  并把 `verified_ledger_version` 设为当前 ledger version。overview 按章序返回 stale 章节、
  按创建时间倒序返回 change set、按 pending 优先/严重度/时间倒序返回影响项。
- **事实 override 管线**：`listActiveForChapter` 只加载 `status='active'` 且
  `scope='project'` 或（`scope='chapter'` 且 `chapter_id=本章`）的行，按 rowid 顺序；
  `scope='revision'` 在 M5 忽略，损坏 payload 跳过而不崩溃。分析在抽取之后、L0 与候选
  持久化之前按创建顺序应用 override：`suppress` 丢弃当前语义键匹配的 fact 候选；`replace`
  覆盖 payload 提供的字段、保留原引文并把置信度置 1（后续 override 按新语义键匹配）；
  `assert` 仅当无匹配键候选时追加合成 fact（默认 `truth:'true'`/`reality`/`unknown`/空时间，
  引文 `作者修正：<reason>`、置信度 1）。非 fact 候选原样通过；输出顺序为存活候选后按
  override 顺序追加 assert。立即修正要求章节为 canon 且有 canon revision、理由 trim 后非空，
  在校验器与实体后于单事务内：写 active `fact_overrides`（`scope='chapter'`、
  `created_by='user'`、`match_key=factSemanticKey`、`target_fact_id` 仅 suppress/replace、
  payload 为 patch/规范化 assertion 或 NULL）；`suppress` 将旧事实置 `retconned`；
  `replace` 插入新 active 事实（沿用主体/谓词/揭示与断言章/来源 revision/引文/置信度，
  应用对象/值/真值/模式 patch）、写 `作者修正` reveal（章节 order）、旧事实置 `superseded`
  并填 `superseded_by_id`；`assert` 插入置信度 1、`source_quote='作者修正：<reason>'` 的
  active 事实与 `作者修正` reveal。suppress/replace 还会用引擎计算下游影响并前置/合并一条
  指向本章的高严重度“正文与作者修正不一致”项（`targetType='chapter'`，理由
  `正文与作者修正不一致：正文仍支持「…」，账本已按修正更新。`，证据旧事实 + 章节）；
  assert 无影响项且 change set 直接 `applied`。修正统一写 `change_sets`（`scope='fact'`、
  `target_id` 为被修正事实或新断言事实 id、base/new revision 为 NULL）、重建规则依赖、
  递增 ledger version、写 `audit_log`（`entity_type='fact'`、`action='update'`、`actor='user'`、
  `reason` 与包含 `overrideId/action/matchKey` 的 `after_json`）。任一步失败整体回滚。
  事实页读取接口返回本章 active 事实（含主体/对象名称解码）、active override（最新在前）与
  可按名选择的实体列表；仅 canon 章节 `editable=true`。
- **L0 例外与上下文**：`addException(issueId, reason, scope)` 只接受 open 的
  `L0`/`blocker`（理由 trim 非空，scope 为 `chapter`/`book`；schema 允许 `volume`/`arc` 但
  M5 不映射到章节上下文），插入 `consistency_exceptions`（`target_type='issue'`）并在同一
  事务把问题置 `status='exception'`、填 `exception_id` 与 `resolution_reason`；
  `revokeException(exceptionId)` 写 `revoked_at` 并把关联问题恢复为 `open`、清空
  `exception_id`/`resolution_reason`。定稿门禁仍只检查 open blocker，因此激活例外允许定稿；
  撤销后旧问题重新打开，后续新草稿仍需新的例外或修复才能定稿。L0 blocker 仍不可用
  `dismissIssue` 驳回。激活例外注入生成/修复上下文：`exceptions` 段位于 anchors 之后、不可
  被预算裁剪，内容为每行 `- <reason>（范围：本章/全书）`；`chapter` 范围匹配问题所属
  review run 的目标章节，`book` 范围对所有章节生效，撤销或孤立链接不注入。
- **预览只读与修复任务**：`ImpactService.previewImpact(chapterId, revisionId)` 只接受当前草稿
  revision；`canonRevisionId === null` 时直接返回 `首次定稿不会影响下游章节`（不要求分析）；
  修订预览要求分析 `ready`，用当前账本快照与最新已完成抽取运行的可应用候选（非 rejected 且
  accepted 或置信度 >= 0.8）运行同一影响引擎，只返回内存投影，不写 change set/影响项/stale/
  依赖。`ImpactRepairJobService.startRepair` 只接受 pending 的章节影响项且目标章节为 canon
  （已有草稿时提示直接处理草稿），创建持久化 `impact` 任务（target 为章节）：将影响项理由/
  建议/证据拼成 ≤2000 字符的指令，`context.previewForRepair` 额外加入目标章当前 canon 正文的
  `current-body` 段；以 `chapter.repair.v1` 提示词生成 `{content, summary}`，用
  `beginRevision` 建父级为新 canon 的草稿 revision 并保存上下文快照，再自动运行抽取/L0 分析；
  **不会自动定稿**，影响项保持 pending；用量按项目记为 `impact` 与 `extraction`；分析失败
  保留已保存草稿并令任务失败；任务处理前会再次校验影响项/章节状态，取消后不持久化草稿。
- **M6 已落地 / 留待 M7+**：L2/L3 审阅、审阅收件箱、文风档案、导出/发布阻断与孤儿任务清理
  已在 M6 落地（见 §4.13）；仍留待 M7+ 的是故事医生自然语言提案（`fact_corrections`）、
  Bible/规划/锚点粗粒度影响（`bible_dependencies`/`plan_links`/`anchor_links` 未创建）、
  LLM 语义影响、回滚 UI、货币成本与预算/限额、批量操作、实体进展线与新实体抽取。

---

### 4.13 M6 长线审阅、文风与导出实现说明

M6 落地“文风档案 → 上下文/L1 审阅”“卷级（L2）/全书（L3）建议性审阅 → 项目级审阅收件箱”
“Canon 导出快照 + 阻断影响项门禁 + 导出账本”以及“项目重开孤儿任务清理”，以下为已实现约定：

- **Schema v7 / library v2**：
  - `project.db` v7（`007_quality.sql`，无 ALTER，旧数据保留）新增 `style_profiles`：
    `id`、`scope`（`project`/`character`，默认 `project`）、`entity_id`、`name`、`pov`、
    `tense`、`narrative_distance`、`tone`、`sentence_rhythm`、`vocabulary`、`dialogue_style`、
    `banned_phrases_json`（NOT NULL 默认 `'[]'`）、`sample_text`、`created_at`、`updated_at`；
    部分唯一索引 `uq_style_profiles_project ON style_profiles(scope) WHERE scope='project'`
    保证至多一条项目档案，`idx_style_profiles_entity(entity_id)` 为后续人物档案预留。
    `project.style_profile_id` 列自 v1 已存在，M6 由仓储写入并跟随它读取当前项目档案。
  - `library.db` v2（`002_exports.sql`，旧数据保留）新增 `exports`：
    `id`、`project_id`（FK `projects(id) ON DELETE CASCADE`）、`format`
    （`markdown`/`json`/`docx`/`epub`/`pdf`）、`path`、`status`
    （`running`/`done`/`error`）、`error`、`created_at`，索引 `project_id` 与 `created_at`。
  - 两库均为 forward-only；版本高于当前支持时仍以 `SCHEMA_TOO_NEW` 拒绝打开。
- **文风档案仓储**：`StyleProfileRepository.save(input)` 用 `StyleProfileInputSchema` 校验
  （`name` trim 后 1–100 字，文本字段 ≤500 字，`bannedPhrases` ≤50 条、每条 ≤100 字，
  `sampleText` ≤4000 字），把禁用表达逐条 trim、丢弃空串并保留顺序；单事务内无项目档案时
  插入 `scope='project'`/`entity_id=NULL` 行，已有则更新并保留 `id`/`created_at`，同时把
  `project.style_profile_id` 指向该行并更新 `project.updated_at`。`get()` 优先读取
  `project.style_profile_id` 指向的 project 行，否则取最新的 project 行；不存在返回 `null`；
  存储的 null 文本字段映射为 `''`，损坏或非数组的 `banned_phrases_json` 降级为 `[]` 而不抛出。
  M6 只写入 project 档案；`character` 作用域无 UI 与写入入口。
- **文风档案进入生成上下文与 L1**：`ChapterContextService` 注入可选 `styleProfiles?`，在
  `anchors` 之后、`exceptions` 之前检查项目档案，用共享的 `formatStyleProfileLines` 渲染
  非空行（`视角：`、`时态：`、`叙述距离：`、`语气：`、`句长节奏：`、`用词偏好：`、
  `对话风格：`、`禁用表达：a、b`、`风格样章：…`）；仅当渲染内容非空时加入
  `{ id:'style', label:'文风档案', included:true }` 段。该段属于可裁剪段，预算裁剪顺序在
  `entities` 之后、`bible` 之前；无档案或字段全空时不出现，原有上下文不变。`ChapterReviewService`
  同样注入可选 `styleProfiles?`（未注入或 `null` 时不改变既有 M4 行为），并把档案传给
  `buildL1ReviewPrompt`：档案非空时在 `## 审阅标准` 之前插入
  `## 文风档案与禁用表达` 一节（同一组非空字段行；字段全空时仅标题），`L1_REVIEW_SYSTEM`
  说明可据此检查文风一致性与禁用表达。L1 提示词版本仍为 `chapter.reviewL1.v1`；档案与 L1
  问题均为建议，不阻断定稿、导出或任何门禁。
- **L2/L3 上下文与提示词**：新建纯函数 `buildVolumeReviewContext`（默认预算
  `L2_CONTEXT_BUDGET_TOKENS=12000`）与 `buildBookReviewContext`（`L3_CONTEXT_BUDGET_TOKENS=16000`），
  输出与 `ChapterContextPreview` 同形（`sections`/`totalEstimatedTokens`/`budgetTokens`/
  `droppedFor`）。两段上下文都只消费卷/全书规划、canon 章节摘要、状态切片事实与伏笔、批准
  蓝图实体，**不读取任何章节正文**：
  - L2 段顺序：`volume-plan`（`本卷规划`，不可裁剪：作品名、卷序号/标题/摘要、卷内每章
    标题与计划标题/摘要/节拍）、`stale-note`（`一致性提示`，仅当卷内存在 canon 且非 `ok`
    章节时，内容 `本卷存在 N 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。`，
    不可裁剪）、`summary:<chapterId>`（`章节摘要：第 N 章《title》`，仅 canon 章节非空摘要）、
    `characters`（`主要角色`，`type='character'` 且摘要非空，行 `名称：摘要`）、
    `foreshadows`（`未回收伏笔`，仅 `open` 伏笔，来自 `stateSlice`）、`state-facts`
    （`卷末状态切片`，从卷内最大 canon 章序 `stateSlice(lastOrder, null)` 取世界事实/声称并把
    实体 id 解析为名称）。裁剪顺序：最旧摘要（按章序）→ `characters` → `foreshadows` →
    `state-facts`；强制段仍超预算时追加 `预算仍超出`。
  - L3 段顺序：`book-meta`（`全书概要`，不可裁剪：作品名、前提与故事契约字段）、`stale-note`
    （`全书存在 N 个待修复章节，…`，仅当全书存在 canon 且非 `ok` 章节）、`volumes`
    （`分卷规划`，各卷标题/摘要与章节计划摘要，含未定稿章节的计划）、canon 章节摘要（全书
    叙事顺序）、`foreshadows`（`伏笔总览`，使用
    `ReviewInboxRepository.listAllForeshadows()` 的全部伏笔，含 `open`/`resolved`/`abandoned`
    并按 `created_at ASC, rowid ASC` 排序，渲染 `状态：未回收/已回收/已放弃`、埋设章、应于章、
    重要度与描述）、`facts`（`事实账本概览`，
    从全书最大 canon 章序 `stateSlice(lastOrder, null)` 取事实；R11：与 L2 一样用批准蓝图
    实体把主体/对象 id 解析为名称，未知实体回退原 id，null 主体为 `世界`）。裁剪顺序：最旧
    摘要 → `foreshadows` → `facts` → `volumes`；强制段仍超预算时追加 `预算仍超出`。
  - 提示词版本：`L2_REVIEW_PROMPT_VERSION_ID='volume.reviewL2.v1'`、
    `L3_REVIEW_PROMPT_VERSION_ID='book.reviewL3.v1'`；`L2_REVIEW_SYSTEM`/`L3_REVIEW_SYSTEM`
    输出严格 JSON `{ issues: LongReviewIssuePayload[] }`（severity 仅取 `L1_SEVERITIES`，
    绝不含 `blocker`；category 取 `L1_CATEGORIES`；`chapterOrder` 为正整数或 `null`；
    `confidence` 0–1；无 anchorQuote），明确仅作建议、不阻断定稿/提交/导出；结构化生成
    `maxTokens=4000`，无效输出最多修复重试一次。
- **L2/L3 运行与问题持久化**：复用 `review_runs` / `review_issues`。`startLongReviewRun`
  写入 `status='running'`、`scope`（`volume`/`book`）、`target_id`（L2 为卷 id；L3 为项目
  id）、`revision_id=NULL`、`layer='L2'/'L3'`、`preset=NULL`、`model`、输入/输出 token 0、
  `cost_estimate=NULL`、`prompt_version_id` 与时间戳。`completeLongReview` 单事务内校验 run
  仍为 `running` 且 layer/scope/target 匹配（否则 `INVALID_INPUT('审阅任务状态已变化，请重新运行审阅')`），
  把同 layer 且同 target 的先前所有 run 中仍 `open` 的问题置 `dismissed` 并写
  `L2_REPLACED_RESOLUTION_REASON='已被新一轮卷级审阅替换'` 或
  `L3_REPLACED_RESOLUTION_REASON='已被新一轮全书审阅替换'`（更新 `updated_at`），随后插入新
  问题（`status='open'`、`resolution_reason=NULL`、`anchor_quote=NULL`、`target_type` 为
  `'chapter'` 或 NULL、`target_id` 为映射出的 canon 章节 id 或 NULL、`dedup_key`），并将 run
  置 `done`、写入累计输入/输出 token 与 `finished_at`、清空 error。空问题列表仍会把先前的
  `open` 问题以替换原因关闭并完成 run（没有 `commit` 路径消费 L2/L3 完成状态）。
  `failLongReviewRun` 只把仍 `running`
  的 run 置 `error` 或 `cancelled`（取消由 `signal.aborted` 决定）、保存 error 与已消耗 token
  及 `finished_at`；持久化前检查取消，已取消的响应不会落问题。
- **去重、映射与替换**：去重键 `l2:<volumeId>:<category>:<normalizedTitle>` 与
  `l3:<projectId>:<category>:<normalizedTitle>`；`normalizedTitle` 为 `trim()`、内部连续空白
  折叠为单空格、转小写。单次响应内重复键保留首条。`LongReviewService` 在完成前读取该层/
  target 的作者驳回键集合：`dismissed` 且 `resolution_reason` 不等于对应替换原因的记录
  （`null` 也视为作者驳回）才抑制重报；系统替换驳回不会抑制后续重报。`chapterOrder` 只映射
  到本次范围内 `status='canon'` 的章节（L2 仅卷内 canon 章；L3 全书 canon 章），其余（null、
  非 canon、范围外）映射为 `chapterId=NULL`，写问题 `target_type`/`target_id` 为 NULL。
- **项目审阅收件箱**：`ReviewInboxRepository.getInbox()` 返回：
  - `issues`：L0–L3 全部问题，按 status（open 优先）→ severity（blocker/high/medium/low）→
    created_at 倒序 → rowid 倒序。`chapterId` 取问题自身 `target_type='chapter'` 的 target，
    否则若 run 为 chapter 范围取 run target，否则 NULL；`volumeId` 若 run 为 volume 范围取
    run target，否则取章节所属 `volume_id`（均可为 NULL）；标题从章节/卷表解析，缺失为
    NULL。字段包含 severity/category/title/description/suggestion/anchorQuote/status/
    dedupKey/resolutionReason/exceptionId/exceptionScope/createdAt/chapterId/chapterTitle/
    volumeId/volumeTitle。
  - `runs`：仅 L2/L3 run，按 created_at 倒序 → rowid 倒序；`targetTitle` 对 L2 取卷标题、
    对 L3 取项目标题（缺失为 NULL），并带 model/promptVersionId/inputTokens/outputTokens/
    createdAt/finishedAt/status。
  - `volumes`：全部卷按 order 升序，附该卷 `status='canon'` 章节数
    （`canonChapterCount`）；`staleChapterCount` 为全部章节中 `consistency_status` 为
    `stale` 或 `repairing` 的数量（注意与 L2/L3 上下文一致提示仅统计 canon 章节 stale 的
    口径不同）。
  - `dismissIssue(issueId, reason)`（服务层）：理由 trim 后非空（否则
    `INVALID_INPUT('驳回理由不能为空')`）；问题必须存在且 `open`（否则 NOT_FOUND /
    `只能驳回未处理的问题`）；`L0`+`blocker` 拒绝 `L0 硬冲突不能驳回，请修复或标为例外`；
    其余问题写 `status='dismissed'`、`resolution_reason=reason`、`updated_at=now` 并返回
    最新收件箱。L2/L3 问题永不写入事实/change set/影响项，也永不参与定稿或导出阻断。
- **长线审阅任务与用量**：`LongReviewJobService` 在写任务前用
  `LongReviewService.assertVolumeReviewable` / `assertBookReviewable` 校验（卷存在、
  有 canon 章节、蓝图已批准；无 canon 章节分别为 `本卷尚无已定稿章节，无法进行卷级审阅` /
  `尚无已定稿章节，无法进行全书审阅`；蓝图缺失/未批准为 `尚未生成故事蓝图` /
  `蓝图尚未批准`）。创建持久化 `review` 任务：L2 输入 `{ volumeId }`、target
  `volume/volumeId`，输出 `{ volumeId, runId }`；L3 输入 `{}`、target
  `project/projectId`，输出 `{ runId }`；`runId` 取收件箱 runs 中匹配该层/范围/target 的
  最新 `done` run，找不到时任务以 `INTERNAL('审阅结果未保存')` 失败。每次 provider usage
  回调按项目写 `library.db.usage_ledger`：L2 `feature='review_l2'`、L3
  `feature='review_l3'`，记录 provider/model/输入/输出 token，`cachedTokens` 存在时一并
  记录（run 行只保存输入/输出 token）；任务进度 0.05 → 0.15 → 0.85 → 0.95 → 1。L2/L3 仅
  手动触发，无自动后台审阅。
- **导出快照与门禁**：每次 `ExportService.exportSnapshot({ format })` 调用（接受 `ExportFormat`
  枚举，包括 `docx`/`epub`/`pdf`；未知格式在 M10 起于账本启动前拒绝，见 §4.17）先计算
  `exportId`/目录/`exportedAt`，并通过
  `ExportRecordRepository.start()` 向 `library.db.exports` 插入一行 `status='running'`、
  `error=NULL`（若插入本身失败则不创建目录并抛
  `INTERNAL('导出失败，请稍后重试')`）。随后按顺序前置校验：
  1. 格式：`markdown`/`json`/`docx`/`epub`/`pdf` 受支持（`docx`/`epub` 为 M8 扩展、`pdf` 为
     M10 扩展，生成细节见 §4.15/§4.17；M6 时 `pdf` 以 `INVALID_INPUT('只支持导出 Markdown、
     JSON、DOCX 或 ePub 快照')` 拒绝且不查概览；M8/M10 起五种枚举格式均支持，未知格式改为
     在写入账本行之前以 `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照` 拒绝、不写账本
     行）。
  2. `ImpactRepository.getOverview()`：存在 `status='pending'` 且 `severity='blocker'` 的
     影响项即以 `INVALID_INPUT('存在未解决的高严重度一致性影响项，暂不能导出')` 拒绝；
     `high`/`medium`/`low` 或已 `applied`/`dismissed`/`exception` 的 blocker 不阻断。
  3. `ExportRepository.collectSnapshot()` 收集 canon 数据：项目元数据、按 order 的
     volumes/planItems（beats/aliases 损坏 JSON 降级 `[]`）、entities/bibleEntries/anchors
     （原始行序）、`status='canon'` 章节及其 canon revision 正文（缺 canon revision/正文以
     `INTERNAL('定稿章节缺少定稿正文')` 失败）、该章 `active` 一级摘要、`status='active'`
     事实（按 revealed_in_order/rowid）、全部伏笔（按 created_at/rowid）与 canon 章节
     active 摘要；空值归一为：实体 summary/Bible title/锚点 description 用 `''`，卷/计划
     summary 保持 `null`。
  4. 无 canon 章节时以 `INVALID_INPUT('没有可导出的已定稿章节')` 拒绝。
  - 前置拒绝（未支持格式、pending blocker 门禁、无 canon 章节）尽力调用
    `finish(id, { status: 'error', error: message })` 写入 `error` 账本行、不创建目录，并
    原样抛出同一个 typed `AppError`（保留精确 `INVALID_INPUT` 文案）。`collectSnapshot()`
    失败（例如 canon 章节缺少/悬挂 `canon_revision_id`）或任何非前置拒绝的异常走统一失败
    路径：尽力 `rm(dir, { recursive: true, force: true })`、尽力 `finish(id, { status:
    'error', error })`（错误文本取原始 `Error.message`，为空时回退 `导出失败`，截断至 1000
    字符），随后抛出 `INTERNAL('导出失败，请稍后重试')`。
  - 输出目录为 `<项目文件夹>/exports/<exportId>/`（`exportId = newId()`）；`result.path`
    指向该目录，`result.id` 为导出账本行 id（即 `start` 返回的 id），二者独立生成；
    `result.createdAt` 为 `start` 行创建时间。
  - Markdown：每个 canon 章写 `manuscript/<三位章序>-<safeTitle>.md`（safeTitle 把
    `\ / : * ? " < > |` 与控制字符替换为 `_`，去除首尾空白与末尾 `.`/空格，空标题回退
    `chapter-<order>`，最长 60 字符），内容即 canon revision 正文原文；`manifest.json`
    含 `schemaVersion:1`、`projectId`、`title`、`format:'markdown'`、`exportedAt`、
    `chapters:[{order,title,file,wordCount}]` 与排序后的 `files`（含章节文件与
    `manifest.json`）。
  - JSON：`bible.json`（`{entities,bibleEntries,anchors}`）、`plan.json`
    （`{volumes,planItems}`）、`facts.jsonl`（每条 active 事实一行 JSON，可为空文件）、
    `foreshadows.json`（`{foreshadows}`）、`summaries.json`（`{summaries}`）及
    `manifest.json`（`schemaVersion:1`、`projectId`、`title`、`format:'json'`、
    `exportedAt` 与排序后的 `files`）；JSON 文档（`bible.json`/`plan.json`/
    `foreshadows.json`/`summaries.json`/`manifest.json`）以 2 空格缩进并带尾换行，
    `facts.jsonl` 则为紧凑的单行 JSON 对象（每行一条、带尾换行，无事实时为空文件）。
  - DOCX/ePub（M8 扩展）：分别写出 `<安全书名>.docx` / `<安全书名>.epub` 与 `manifest.json`
    （`schemaVersion:1`、`projectId`、`title`、`format:'docx'|'epub'`、`exportedAt` 与
    排序后的 `files`，即书名文件与 `manifest.json`）；OOXML/ePub 3 ZIP 结构、XML 转义、安全
    书名与 canon-only 规则见 §4.15，同样遵守上述门禁、账本生命周期与 `running`→`done`/`error`
    语义。
  - 成功写出文件后调用 `finish(id, { status: 'done', error: null })` 并把账本行转为
    `done`，随后返回 `ExportResultView`。若该 `done` 更新失败，同样进入统一失败路径：删除
    已写出的（含最终）目录、尽力写 `error` 行并抛出
    `INTERNAL('导出失败，请稍后重试')`。账本可写时，每次调用（包括前置拒绝与失败）最终只留下
    一行终态 `done`/`error`；若 `start` 或 `finish` 本身写库失败，则不保证残留状态（`start`
    失败时无记录、无目录）。
    `ExportRecordRepository.start()` 插入 `running` 行，`finish()` 按 id 更新 `status`/
    `error`；既有 `record()` 仍直接插入给定状态行；`list(projectId?)` 按 created_at 倒序 →
    rowid 倒序返回记录，可按项目过滤。`exports.project_id` 外键为
    `REFERENCES projects(id) ON DELETE CASCADE`，
    仅在物理删除 `projects` 行时级联删除；当前应用删除项目为软删除（移入回收站并保留
    library 项目行），不会触发级联，导出记录仍保留。草稿章节正文/摘要与 superseded 内容
    永不进入快照（`plan.json`/`planItems` 仍包含全部已批准计划项，含未定稿章节的计划元数据）。
- **孤儿任务清理**：`JobRepository.failOrphaned(now)` 把 `status IN ('queued','running','paused')`
  的任务更新为 `status='error'`、`error='应用重启，任务已中断'`、`finished_at=now`，其余
  字段与 `done`/`error`/`cancelled` 行保持不变；`JobRunner.failOrphaned()` 以当前时间调用。
  `handlers.ts getRuntime()` 在 `const jobs = new JobRunner(active.db)` 之后调用
  `jobs.failOrphaned()`（仅在无进程内存活任务时构建 runtime，因此仍为 queued/running/paused
  的持久行必来自上一进程；本进程存活任务不受影响）。孤儿任务不再保留为伪运行态，但仍不
  参与 R17/R18 的项目打开/关闭/删除门禁，也不恢复；`recoverInterruptedAnalyses()` 保持
  现有行为（running 分析置 `error` + `应用重启，分析已中断`）。
- **M6 明确未实现 / 后续里程碑**：故事医生自然语言修正提案（`fact_corrections`）与回滚 UI 已在
  M7 落地（§4.14）；手稿/文件夹导入与 DOCX/ePub 出版导出已在 M8 落地（§4.15），备份/恢复与
  项目压缩包分享已在 M9 落地（§4.16），PDF 导出与字体嵌入已在 M10 落地（§4.17）；导入时的 AI
  抽取候选（实体/事实/摘要）与 Bible 生成仍推迟。以下继续留待 M11+：Bible/规划/锚点影响；评测 harness；批量收件箱动作与导出取消；货币成本
  估算/预算；L1 审阅上下文 token 预算；自动 L2 触发；人物级文风档案 UI；跨章并行/批量生成；
  多服务商管理；规划/锚点编辑；新实体抽取/合并/进展线；LLM 语义影响与递归依赖闭包；系列/
  多窗口；userData 路径迁移/清理。（备份/恢复与项目压缩包分享已在 M9 落地，见 §4.16。）

### 4.14 M7 故事医生与版本回滚实现说明

M7 落地“故事医生（Story Doctor）自然语言事实账本修正提案 → 只读影响预览 → 原子应用/拒绝/撤销”
与“章节版本历史 → 回滚为新草稿 → 正常分析+定稿”，以及 `project.db` v8 / `library.db` v3，
以下为已实现约定：

- **Schema v8 / library v3**：
  - `project.db` v8（`008_story_doctor.sql`，forward-only，旧数据保留）：
    - 新增 `story_doctor_runs`：`id`、`message`（NOT NULL）、`interpretation`（NOT NULL）、
      `status`（CHECK `proposed`/`applied`/`rejected`/`undone`）、`model`、`prompt_version_id`、
      `input_tokens`（NOT NULL 默认 0）、`output_tokens`（NOT NULL 默认 0）、`created_at`（NOT NULL）、
      `resolved_at`；索引 `idx_story_doctor_runs_created_at(created_at)`。
    - 新增 `fact_corrections`：`id`、`run_id`（NOT NULL，FK `story_doctor_runs(id) ON DELETE CASCADE`）、
      `chapter_id`（NOT NULL）、`action`（CHECK `suppress`/`replace`/`assert`）、`fact_id`、
      `payload_json`（NOT NULL 默认 `'{}'`；仓储契约：suppress 存 `{}`、replace 存
      `{"patch":{...}}`、assert 存 `{"assertion":{...}}`）、`reason`、`explanation`、
      `confidence`（REAL，NOT NULL）、`status`（默认 `proposed`，CHECK `proposed`/`applied`/
      `rejected`/`undone`）、`override_id`、`change_set_id`、`created_at`、`resolved_at`；索引
      `idx_fact_corrections_run_id(run_id)`、`idx_fact_corrections_status(status)`。
    - 原地重建 `jobs` 表：`type` CHECK 加入 `'story_doctor'`（完整列表 `blueprint`、`plan`、
      `generation`、`extraction`、`review`、`impact`、`summary`、`import`、`export`、`story_doctor`），
      保留全部列、顺序、默认值、其余 CHECK 约束与既有行，重建 `idx_jobs_status`、`idx_jobs_type`、
      `idx_jobs_created_at`。
  - `library.db` v3（`003_story_doctor_usage.sql`，forward-only）：原地重建 `usage_ledger`，在
    `feature` CHECK 中加入 `'story_doctor'`（完整列表含 blueprint/plan/generation/extraction/
    review_l1/review_l2/review_l3/summary/impact/import/story_doctor/other），保留全部列、默认值
    与既有行（v1–v3 无额外索引）。
  - 两库版本高于当前支持时仍以 `SCHEMA_TOO_NEW` 拒绝打开；核心枚举新增 `STORY_DOCTOR_RUN_STATUSES`、
    `STORY_DOCTOR_CORRECTION_STATUSES` 与 `USAGE_FEATURES` 的 `story_doctor`，`JobRepository.JOB_TYPES`
    同步加入 `story_doctor`。
- **故事医生快照与上下文**：
  - `StoryDoctorRepository.loadSnapshot()` 返回：实体（按 rowid；`id`/`type`/`name`/解析后的
    `aliases`）、已定稿章节（仅 `status='canon'`，按 `order ASC, rowid ASC`，左连接该章
    `scope='chapter'`、`level=1`、`status='active'` 的摘要作为 `summary`，缺失为 `null`）、当前
    可修正 active 事实（仅 `status='active'` 且通过 inner join `chapters` 限定断言章节存在且
    `chapters.status='canon'`；草稿/非 canon 章节事实与未关联章节事实均被排除；按
    `revealed_in_order ASC NULLS LAST, rowid ASC`，带主体/对象实体名、解码后的 `value_json`、
    真伪/叙事模式/有效期、断言章节章序与标题）。
  - `buildStoryDoctorContext()` 为纯确定性函数，先防御性地把输入事实过滤为
    `assertedInChapterId` 属于输入 canon 章节集合的事实；段落顺序固定：`author-message`（`作者的话`，
    内容为 trim 后的作者消息，不可省略；超长时防御性截断）、`entities`（`实体列表`，行格式
    `- ${id}｜${name}（${type}${aliases.length > 0 ? `；别名：${aliases.join('、')}` : ''}）`，无实体时
    省略）、`chapters`（`已定稿章节`，按章序，行格式
    `- 第 ${order} 章《${title}》（id：${id}）${summary ? `：${summary}` : ''}`，无已定稿章节时省略）、
    `facts`（`当前有效事实`，行格式 `- [${id}] ${subject ?? '世界'} ${谓词中文标签}
    ${objectName ?? value ?? ''}（${真伪中文}·${叙事模式中文}；第 N 章《title》；
    ${有效期}）`；有效期文案为 `有效期不限`、`故事时间 ${from}–${to}（含起点，不含终点）`、
    `故事时间 ${from} 起`、`故事时间 ${to} 前（不含）`；无事实时省略）。段落以
    `## ${label}\n${content}` 用空行连接。所有段落不超预算时输出与旧版一致。
  - 上下文预算 `STORY_DOCTOR_CONTEXT_BUDGET_TOKENS=10000`、事实上限 `STORY_DOCTOR_MAX_FACTS=160`。
    完整渲染文本（含所有标题、空行与省略标记）始终满足 `estimateTokens(text) <= 10000`
    （等价字符上限 20000）；此时按确定性优先级裁剪（小上下文保持原格式）：
    1. 作者的话始终保留；章节核心行优先，若核心行无法全部放入则保留前缀、从末尾截断并追加
       `（已省略 K 个章节）`；实体不足时按名称/别名出现在作者消息中的优先、其余按输入顺序保留，
       追加 `（已省略 K 个实体）`（仅当标记本身可放入预算，否则省去该段）；章节摘要为可选内容，
       最后按章序贪心加入，仅在总预算仍允许时保留；只要有非空章节摘要未渲染（含章节被截断或摘要
       未装入预算），在章节段末尾追加 `（已省略 K 个章节摘要）`，并在分配阶段预留该标记的最坏长度
       预算（若无摘要被省略则不输出该标记）。
    2. 事实仍按原相关性排序选择，但仅从断言章节仍出现在已渲染章节列表中的事实里选择：断言章节被
       裁剪的事实不可选并计入 `omittedFacts`。作者消息包含该事实的非空主体名/对象名/值/
       `sourceQuote` 或任一实体名视为匹配，匹配优先，其余按断言章序倒序、id 升序；按该顺序逐条
       尝试加入（加入后连同事实段标题与省略标记的完整文本须不超预算），超预算的事实跳过并继续
       尝试后续更小的事实，选满 160 条即停止；选中事实按断言章序升序、id 升序渲染。有省略且至少
       渲染一条事实时，事实段末尾追加
       `（已省略 ${omittedFacts} 条事实；请只引用上方列出的 ID）`；若没有任何事实（含标记）能放入
       预算，则整段省略事实段且不渲染标记，`omittedFacts` 记录输入可修正事实总数（含断言章节被
       裁剪的事实）。
       返回 `includedFactIds`（渲染顺序）、`omittedFacts` 与完整 `text`。**上下文不读取章节正文，
       `sourceQuote` 仅从事实行取出用于相关性匹配，不会渲染进上下文或提示词（提示词只包含作者的
       话、实体、章节摘要与事实行）。**
- **故事医生提示词与输出校验**：
  - `STORY_DOCTOR_PROMPT_VERSION_ID='story.doctor.v1'`；`STORY_DOCTOR_SYSTEM` 与
    `buildStoryDoctorPrompt()` 要求模型只修正事实账本，绝不改写正文、摘要、计划、实体或伏笔；
    只能引用上下文列出的已定稿章节 id、active 事实 id 与实体 id；说明 `suppress`（移除错误事实，
    必须 factId、不得带 patch/assertion）、`replace`（修正既有事实的对象/值/真伪/叙事模式，必须
    factId+patch）、`assert`（补充缺失事实，必须 assertion）语义；明确每条 `当前有效事实` 均断言于
    列出的已定稿章节，suppress/replace 的 `chapterId` 必须是该事实行“第 N 章《标题》”对应的
    已定稿章节 id，assert 选择列出的合适已定稿章节 id；`patch` 仅含 objectId/value/truthStatus/
    narrativeMode，`assertion` 必须含 subjectId 与 predicate（可含 objectId/value/truthStatus/
    narrativeMode/validFromTick/validToTick/timePrecision），predicate 与时间字段不能出现在 patch；
    声明长度/数量上限（`interpretation` 最多 2000 字，`reason` 与 `explanation` 各最多 1000 字，
    `corrections` 最多 8 条；`reason`/`explanation` 为中文非空，`confidence` 0–1）；输出严格 JSON
    `{ interpretation, corrections }`（无法定位则返回空 corrections 并解释）；
    `generateStructured` 以 `label='故事医生'`、`maxTokens=3000` 调用，结构化
    输出不合规范时按共享 runner 自动修复重试一次，最终失败为
    `AI_INVALID_OUTPUT('AI 生成的故事医生不符合结构要求：…')`。
  - 核心 schema：`StoryDoctorAiCorrectionSchema`（严格对象；`action`、`chapterId`、可选 `factId`/
    `patch`/`assertion`、`reason`/`explanation` trim 后 1–1000、`confidence` 0–1，动作字段约束复用
    `FactCorrectionRequestSchema` 的 superRefine）；`StoryDoctorAiResultSchema`（严格对象；
    `interpretation` trim 后 1–2000；`corrections` 最多 8 条，允许空数组）；持久化视图
    `StoryDoctorProposalView`、`StoryDoctorRunSummaryView`、`StoryDoctorRunDetailView` 与其严格 schema。
- **故事医生服务、任务与错误文案**：
  - `StoryDoctorService.assertProposable()`：快照无 canon 章节 → `INVALID_INPUT('尚无已定稿章节，无法使用故事医生')`。
  - `propose()`：消息 trim 后空 → `请描述要修正的内容`、长度 > 2000 → `描述不能超过 2000 字`；
    校验 canon 后构建上下文并调用模型；累计每次 provider 回调的输入/输出 token 并逐个转发给
    `onUsage`；provider 返回后若 `signal.aborted` 为真则抛 `AI_CANCELLED('AI 请求已取消')` 且不落库。
    校验顺序：`corrections.length === 0` → `AI_INVALID_OUTPUT('未能从当前账本中定位到需要修正的事实，
    请补充实体或章节信息后重试')`；逐条以 `FactCorrectionRequestSchema` 校验；若同一非空 factId 在
    同一批 suppress/replace 提案中出现多次（冲突提案），或调用
    `facts.previewCorrections(requests)`（按提案顺序在始终回滚的单事务内复用
    `applyCorrectionInTx` 路径模拟整批修正，与 apply 同一套校验/错误）失败，统一转为
    `AI_INVALID_OUTPUT('故事医生返回的修正提案无效，请重试')`。**任何失败都不创建 run/proposal**。
    成功时 `StoryDoctorRepository.createRun()` 在单事务内写入 `status='proposed'` run（`message`、
    trim 后的 `interpretation`、`model`、`promptVersionId='story.doctor.v1'`、累计 `inputTokens`/
    `outputTokens`）与按输入顺序的 proposals（`payload_json` 按上述契约，`status='proposed'`，
    `override_id`/`change_set_id`/`resolved_at` 为 null）。
  - `listRuns()` 按 `created_at DESC, rowid DESC` 返回摘要与 `proposalCount`（子查询计数）。
    `getRun(runId)`：不存在 → `NOT_FOUND('提案不存在')`；提案按 rowid 顺序映射 `chapterTitle`/
    `chapterOrder`（章节缺失为 null）、`targetFactLabel`（用实体名解析为目标事实标签，如
    `林昼 拥有能力：灵视`；无目标事实或缺失为 null）、`patch`（仅 replace）/`assertion`（仅 assert）、
    `status`/`overrideId`/`changeSetId`/时间戳。仅当 run 仍为 `proposed` 时，对全部提案调用一次
    `facts.previewCorrections()`（按提案顺序、在始终回滚的单事务内顺序应用并重建依赖，前一步状态
    影响后续预览；尚未应用的生成事实使用确定性 preview-scoped 临时 id，重复读取输出一致）并按
    提案顺序拼接 `Impacts`；若顺序模拟失败（账本漂移、旧冲突数据或损坏 payload），返回
    `impacts: []` 而非误导性部分预览；非 `proposed` run 的 `impacts` 恒为 `[]`（UI 仅对
    `proposed` run 显示“影响预览”，应用/拒绝/撤销后隐藏该区域）。预览/读取不写任何表。
  - `StoryDoctorJobService.startProposal({ message })`：写任务前先 trim 校验（空/超长同上）并调用
    `assertProposable()`，非法请求不创建任务行；随后 `jobs.start('story_doctor', { message }, ...,
    { targetType: 'project', targetId: projectId })`，进度 0.05 → 0.15 →（usage 后）0.85 → 0.95 →
    1，输出 `{ runId }`。每次 provider 用量回调写入 `library.db.usage_ledger`：
    `projectId` 归属项目、`feature='story_doctor'`、`providerId`/`model`/输入/输出 token，
    `cachedTokens` 存在时一并记录（含修复重试与最终失败前的调用；run 行只存输入/输出 token）。
    失败时 JobRunner 将 `error.message` 写入任务 `error` 列，不产生 run/proposal 但保留已报告的
    用量行；未报告用量的传输/鉴权/取消错误不产生用量行。
    JobRunner 为 FIFO 并发 1；服务层不单独限制同时排队的故事医生任务数量，界面在轮询当前任务期间
    禁用提交表单。
- **事实修正预览、批量应用与撤销（共享 M5 管线）**：
  - `FactOverrideRepository.previewCorrection(input)` 与 `applyCorrectionInTx()` 共用
    `planCorrection()`：相同校验顺序/错误（章节不存在 `章节不存在`、非 canon `只有已定稿章节可以纠正
    事实`、空理由 `修正理由不能为空`、事实不存在 `事实不存在`、替换字段/实体/补充主体谓词等），
    纯计算账本变异、change set summary 与影响项；抑制/替换在引擎下游影响项前追加“本章正文不一致”
    high 影响项（reason `正文与作者修正不一致：正文仍支持「…」，账本已按修正更新。`，suggestedFix
    `修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。`），并在证据中包含旧事实与本章。
    `previewCorrection()` 不写任何行（facts/overrides/change_sets/impact_items/impact_evidence/
    audit_log/依赖/`ledger_version` 均不变），返回 `{ summary, items: ImpactPreviewItem[] }`。
  - `previewCorrections(inputs)` 在一个始终回滚的单事务中按顺序调用 `applyCorrectionInTx()` 并
    捕获每步的 `{ summary, items }`（与 `previewCorrection()` 同形，含步骤间依赖重建效果），
    不留下任何写入；任一真实校验/数据库错误向上抛出并回滚。预览模拟期间新建的所有记录（新事实
    `preview-fact:<n>`，以及 override/change set/影响项/证据/reveal/依赖/审计的 `preview-<n>`）
    使用每次序列重置的确定性 preview-scoped 合成 id，不生成真实 UUID；已有真实事实与章节保持原
    id。因此跨步骤证据中由前序步骤生成的事实引用是确定且可复现的 preview id（apply 时则为真实
    持久化 UUID），且下游边按依赖事实的可观察语义字段（不含事实 id）排序，保证预览与 apply
    的影响项/证据顺序一致。
  - `applyCorrections(inputs)` 在一个事务中按顺序调用 `applyCorrectionInTx()`，任一失败整批回滚。
    单条修正的原子写入：事实变异（suppress 置 `retconned`、`superseded_by_id=NULL`；replace 插入
    新 active 事实与“作者修正”reveal 后把旧事实置 `superseded` 并链接 `superseded_by_id`；assert
    插入新 active 事实（`confidence=1`、`sourceQuote='作者修正：<reason>'` 截断至 300 字）与
    “作者修正”reveal）、写入 `fact_overrides`（`chapter_id`、`revision_id=NULL`、`target_fact_id`
    对 suppress/replace 为旧事实 id、assert 为 null、`match_key=factSemanticKey`、`action`、payload、
    `scope='chapter'`、`reason`、`status='active'`、`created_by='user'`）、写入 `change_sets`
    （`scope='fact'`，target 为旧事实 id 或 assert 新事实 id，base/new revision 为 null，summary
    `事实修正：抑制/替换/补充事实「标签」`，有影响项时 `status='ready'`、无影响项时直接
    `status='applied'` 并写 `applied_at`）、`impact_items`/`impact_evidence`、标记受影响章节 stale、
    `rebuildRuleDependenciesInTx()`、`project.ledger_version + 1`、`audit_log`（`entity_type='fact'`、
    `entity_id` 为审计事实 id、`action='update'`、`actor='user'`、reason 为作者理由、after_json
    `{ overrideId, action, matchKey }`）。
  - 故事医生 `applyRun(runId)`：单事务；run 不存在 → `NOT_FOUND('提案不存在')`；状态非 `proposed` →
    `INVALID_INPUT('只能应用待处理的提案')`；应用前先重建并校验全部提案请求，若同一非空 factId 在
    suppress/replace 提案中重复出现（损坏或旧数据）→
    `INVALID_INPUT('修正提案存在冲突，无法应用')`，不应用任何提案；否则按 proposal rowid 顺序调用
    `applyCorrectionInTx()`，逐条把 proposal 置 `applied` 并记录 `override_id`/`change_set_id`/
    `resolved_at`，最后把 run 置 `applied`/`resolved_at=now`；任一失败整批回滚（含已应用的前序提案）。
  - `rejectRun(runId)`：单事务；不存在 `提案不存在`；非 `proposed` → `只能拒绝待处理的提案`；
    把该 run 的所有 proposal 与 run 置 `rejected`、`resolved_at=now`；不触碰账本、change set、正文或
    审计。
  - `undoRun(runId)` 与 `undoCorrectionInTx()`：单事务；run 不存在 → `提案不存在`；非 `applied` →
    `只能撤销已应用的提案`；按 proposal rowid 顺序对每个 applied proposal 反向处理：override 必须
    存在、`status='active'` 且 chapter/action 匹配（否则 `修正后的账本已发生变化，无法撤销`）；
    change set 必须存在（否则同文案）；该 change set 的任一影响项状态非 `pending`（如已被应用/标为
    例外）→ `修正后的影响已处理，无法撤销`；按动作恢复事实（suppress 目标事实需 `retconned`→`active`；
    assert 新事实需 active 且属于本章→`retconned`；replace 替换事实需 active→`retconned` 且
    `superseded_by_id=NULL`，旧事实需 `superseded` 且指向替换事实→`active` 且 `superseded_by_id=NULL`；
    任一状态漂移 → `修正后的账本已发生变化，无法撤销`），将 override 置 `revoked`、change set 置
    `dismissed`、其仍 `pending` 的影响项置 `dismissed` + `resolution_reason='故事医生修正已撤销'` +
    `resolved_at`/`updated_at=now`（保留 `impact_evidence`）、重建规则依赖、`ledger_version + 1`、
    写 `audit_log`（`entity_type='fact'`、实体 id 为被恢复/撤回事实、`action='rollback'`、
    `actor='user'`、reason `故事医生修正已撤销`、after_json `{ overrideId, changeSetId, action }`），
    最后把 proposals 与 run 置 `undone`、`resolved_at=now`；任一步失败整批回滚。
  - 章节正文、章节摘要、章节版本、实体与伏笔不被故事医生任何生命周期改动；影响项被处理后不可再撤销。
- **版本历史与回滚**：
  - `ChapterRepository.listRevisions(chapterId)`（`ChapterService.listRevisions` 委托）：章节不存在 →
    `NOT_FOUND('章节不存在')`；返回该章全部版本的 `ChapterRevisionView`（`revision_no DESC`，含正文、
    格式、来源/模型/提示词版本、状态、字数、diffSummary、分析状态/错误与时间）。
  - `ChapterRepository.rollbackToRevision(chapterId, targetRevisionId)`（`ChapterService.rollbackToRevision`
    委托）在单事务内按以下顺序校验并执行：
    1. 章节不存在 → `NOT_FOUND('章节不存在')`。
    2. 章节 `status!=='canon'` 或 `canon_revision_id` 为空或 canon 版本行不属于本章 →
       `INVALID_INPUT('只有已定稿章节可以回滚')`。
    3. 存在 `revision_no > canon.revision_no` 的 `draft` 版本 → `INVALID_INPUT('章节已有未定稿的草稿')`
       （注意：成功回滚后章节已翻为 `drafting`，再次回滚会先命中步骤 2 的
       `只有已定稿章节可以回滚`）。
    4. 目标版本不存在或不属于本章 → `NOT_FOUND('版本不存在')`；目标即当前 canon →
       `INVALID_INPUT('目标版本已是当前定稿')`；目标 `status!=='superseded'` →
       `INVALID_INPUT('只能回滚到历史定稿版本')`。
    5. 摘要选择：在本章 `scope='chapter'`、`level=1` 的摘要中按 `version DESC, created_at DESC,
       id DESC` 找 `source_revision_ids_json` 包含目标版本 id 的最新历史摘要取其内容；找不到则回退
       当前 `status='active'` 的章节摘要；仍无 → `INTERNAL('定稿章节缺少摘要')`。
    - 新建草稿版本：`id=newId()`、`revisionNo=max(revision_no)+1`、`parentRevisionId=canonRevisionId`、
      `rootRevisionId=canon.rootRevisionId ?? canon.id`、`contentText=target.contentText`（逐字节）、
      `format=target.format`、`wordCount=target.wordCount`、`source='human'`、`model=NULL`、
      `promptVersionId=NULL`、`contextJson=NULL`、`status='draft'`、`diffSummary='回滚自第 N 版'`、
      `analysisStatus='none'`、`analysisError=NULL`、`approvedAt=NULL`、`createdAt=now`。
    - 摘要：把该章既有 `status='draft'` 摘要置 `superseded`；插入新草稿摘要（`scope='chapter'`、
      `targetId=chapterId`、`level=1`、选中内容、`sourceRevisionIdsJson=[newRevisionId]`、
      `version=max(全部该章摘要版本)+1`、`status='draft'`、`model=NULL`、时间 now）；章节表更新
      `status='drafting'`、`wordCount=target.wordCount`、`summaryId=newSummaryId`；`canonRevisionId`、
      canon 版本行与 active 摘要保持不变，事实账本与 `ledger_version` 不变。
    - 审计：插入 `audit_log`（`entity_type='chapter'`、`entity_id=chapterId`、`action='rollback'`、
      `before_json={ canonRevisionId, canonRevisionNo }`、
      `after_json={ revisionId: newRevisionId, fromRevisionId: targetRevisionId, fromRevisionNo: target.revisionNo }`、
      `actor='user'`、model/promptVersion null、`reason='回滚到第 N 版'`）。
    - 返回 `this.get(chapterId)`。后续“重新分析”走普通 `extraction` 任务；定稿走普通
      `ChapterRepository.commit()`（需分析 ready 且无 open L0 blocker）：新草稿成为 canon、旧 canon
      版本置 `superseded`、其 active 摘要置 `superseded` 并提升回滚草稿摘要为 active（version 取非草稿
      摘要最大值 +1）、按当前 canon 旧事实与新候选生成 chapter 范围 change set（base=旧 canon、
      new=回滚版本；无下游影响时直接 `applied`）、替换账本事实、标记受影响下游 stale、重建规则依赖、
      `ledger_version + 1`、写 `chapter`/`approve` 审计；所有旧版本行永久保留。
- **M7 明确未实现 / 后续里程碑**：项目文件夹导入与 Markdown/纯文本手稿导入、DOCX/ePub 出版导出
  已在 M8 落地（§4.15）；备份/恢复与项目压缩包分享已在 M9 落地（§4.16）；PDF 导出与字体嵌入
  已在 M10 落地（§4.17）；导入时的 AI 抽取（实体/事实/摘要候选）与 Bible 生成、系列/多窗口仍
  推迟。以下继续留待 M11+：Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包；货币成本估算/预算/
  强制限额；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测
  harness；规划/锚点编辑；多服务商管理；userData 路径迁移/清理；故事医生批量/取消 UI；回滚
  diff 查看器与自动分析/定稿。

---

### 4.15 M8 导入与出版导出实现说明

M8 落地“项目文件夹导入 → Markdown/纯文本手稿导入 → DOCX/ePub 出版导出”，以及 4 个新 IPC
通道（59→63）与导入/导出界面，以下为已实现约定（其中手稿导入的 `.docx` 支持、`'docx'` 解析
类型与文案 `只支持 Markdown、纯文本或 DOCX 手稿` 为 M13 扩展，见 §4.20；下文保留 M8 原始约定）：


- **无 schema 迁移 / 无新依赖**：`project.db` 保持 v8、`library.db` 保持 v3，`schema_migrations`
  不新增版本；M8 不新增 npm 依赖。ZIP/DOCX/ePub 生成仅用 Node 内置 `zlib` 与纯函数；两库版本
  高于当前支持时仍以 `SCHEMA_TOO_NEW` 拒绝打开/导入。既有 M1–M7 表、索引与约束不变。
- **项目文件夹导入（`ProjectRegistry.importFolder`）**：
  - 校验顺序与文案：`sourcePath` trim 后为空 → `INVALID_INPUT('请选择项目文件夹')`；路径不存在
    或不是目录 → `NOT_FOUND('项目文件夹不存在')`；源目录（解析 `resolve` 与 `realpathSync.native`
    规范化后的路径，Windows 大小写不敏感）等于或位于 `workspaceDir` 内（含符号链接/junction
    指向工作区）→ `INVALID_INPUT('不能导入工作区内的项目文件夹')`；源目录是 `workspaceDir` 的祖先
    （工作区位于源目录内，按词法或规范化后判断）→ `INVALID_INPUT('不能导入包含工作区的项目文件夹')`；
    以上两种拒绝均发生在复制之前。缺少 `project.json` →
    `NOT_FOUND('项目文件夹缺少 project.json')`；清单 JSON/schema 无效或标题 trim 后为空 →
    `INVALID_INPUT('项目清单无效')`；缺少 `project.db` → `NOT_FOUND('项目文件夹缺少 project.db')`。
  - 克隆：生成新 `id = newId()`，目标文件夹为
    `join(workspaceDir, makeProjectFolderName(manifest.title, id))`（标题 NFC 规范化、非法/控制
    字符替换为 `-`、去首尾空白与 `.`/`-`、最长 80 字符、Windows 保留名加 `_` 前缀、空标题回退
    `project`，再加 `-` 与新 id 前 8 位）。递归复制（`cpSync`，`dereference: true`）**仅过滤源根
    目录的 `project.lock`**（子目录内同名文件照常复制）；源文件夹从不被修改、移动或加锁。
  - 副本校验与改写：复制后先校验 SQLite 文件头（`SQLite format 3\0`、读写版本字节、页大小
    在合法集合内、文件大小 ≥ 页大小且为页大小整数倍，无效 → `INVALID_INPUT('项目数据库无效')`），
    再打开副本并应用 forward-only 项目迁移（更高版本 `SCHEMA_TOO_NEW` 原样传播；SQLite 错误
    归一化为 `INVALID_INPUT('项目数据库无效')`）。要求副本 `project` 表存在一行（否则同一错误），
    然后 `UPDATE project SET id = 新 id, title = 清单标题`；按副本 `chapters` 计算
    `chapterCount = COUNT(*)` 与 `wordCount = COALESCE(SUM(word_count), 0)`；关闭副本数据库。
    最后用 `writeProjectManifest` 重写副本 `project.json`（`...manifest, projectId: 新 id,
    title: 清单标题`，原子写入并 2 空格缩进 + 尾换行），其序列化文本的 sha256 作为
    `manifest_hash`。
  - 书库行与失败清理：向 `library.db.projects` 插入 `id`、`name = 清单标题`、
    `folder_path = 目标文件夹`、`manifest_hash`、`genre = 清单 genre`、`status='active'`、
    `word_count`、`chapter_count`、`last_opened_at=NULL`、`created_at=updated_at=now`、
    `schema_version=1`、`pinned=0`、`sort_order=0`、`last_error=NULL`，返回含同步计数的
    `ProjectSummary`。复制/校验/迁移/插入任一失败都关闭数据库、删除已创建的目标文件夹
    （最多重试 5 次）并**不写书库行**，原错误原样抛出。同一源文件夹可重复导入为多个不同 id 与
    文件夹的项目；既有书库项目与文件夹绝不被覆盖。导入后的项目通过 `ProjectRegistry.open`
    正常打开（读取章节、版本、蓝图、事实等）。
  - `syncProjectSummary(projectId)`：非回收站项目不存在 → `NOT_FOUND('项目不存在')`；文件夹或
    `project.db` 丢失 → `NOT_FOUND('项目文件已丢失')`；数据库头无效 →
    `INVALID_INPUT('项目数据库无效')`；打开数据库（不应用迁移）读取 `chapters` 计数与字数和，更新
    书库行 `word_count`/`chapter_count`/`updated_at` 并同步 active summary（若正在打开）。
    `discardNewProject(projectId)` 用于撤销刚创建的项目：若该项目为 active 先 `close()`；
    尽力删除项目文件夹（存在时最多重试 5 次）并删除书库行；不存在的项目安全返回，清理错误不覆盖
    原始失败。
- **手稿解析器（`manuscriptParser.ts`）**：
  - 输入文件 `{ fileName, content, kind: 'markdown' | 'text' }`：先把 `\r\n?` 规范为 `\n` 再按行
    切分；内容开头的 UTF-8 BOM（`U+FEFF`）会在切分前去除，不计入正文与字数。
    Markdown 标题行匹配 `/^#{1,3}\s+(.+?)\s*#*\s*$/`，标题取捕获组 trim；纯文本标题行匹配
    `/^\s*第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*[章节回卷](?:[\s:：、.-]+(.*))?$/`，
    标题取整行 trim。每个标题开始一个新章节，标题之间内容按 `\n` 连接后 trim；首个标题之前的
    非空文本成为标题为“文件名去掉受支持扩展名并 trim”的章节；没有任何标题时整份内容（trim）
    成为同名的单章。
  - 丢弃 trim 后内容为空的章节；空标题回退为按保留章节 1-based 位置生成的 `第 N 章`；每章
    `wordCount = countCharacters(content)`。`combineManuscriptFiles(sourceName, files)` 按给定
    文件顺序拼接各文件的解析章节并累加 `totalWords`；`suggestedTitle` 为 `sourceName` 去掉末尾
    一个受支持扩展名（`.markdown`/`.md`/`.txt`，大小写不敏感）后的 basename trim 值；若超过 100 个
    UTF-16 码元则截断到 100 且不拆开代理对、去除截断后尾空白，空时回退 `导入手稿`。解析完全确定，
    不读取任何外部状态。
- **手稿导入服务（`ManuscriptImportService`）**：
  - 来源读取与预览：`previewManuscript(sourcePath)` 与 `importManuscript` 都先调用同一解析路径：
    trim 后路径为空 → `INVALID_INPUT('请选择手稿文件或文件夹')`；trim 后路径超过 4096 字符 →
    `INVALID_INPUT('路径不能超过 4096 个字符')`；不存在 → `NOT_FOUND('手稿路径不存在')`；
    普通文件按小写扩展名仅接受 `.md`/`.markdown`/`.txt`（`kind` 为 `markdown` 或 `text`），否则
    `INVALID_INPUT('只支持 Markdown 或纯文本手稿')`；目录只读取**顶层文件**（不递归），保留受支持
    扩展名文件并按文件名 `localeCompare(..., 'zh-CN')` 排序（相等时按代码单元 `<`/`>` 决胜），
    忽略子目录与其它扩展名，无受支持文件同样以 `只支持 Markdown 或纯文本手稿` 拒绝。文件内容以
    Buffer 读取并用 `new TextDecoder('utf-8', { fatal: true }).decode(buffer)` 严格解码（文件与
    文件夹内每个受支持文件均如此），非法 UTF-8 字节（如 GBK/UTF-16）→
    `INVALID_INPUT('手稿文件不是有效的 UTF-8 编码')`；合法 UTF-8 开头 BOM 由解码/解析器去除，
    不计入正文与字数。合并解析后无章节 → `INVALID_INPUT('手稿内容为空')`。预览返回
    `{ suggestedTitle, chapters: [{ title, wordCount }], totalWords, sourceKind: 'file' | 'folder' }`
    （`suggestedTitle` 满足 schema `.max(100)`），其中文件夹的 `sourceKind='folder'` 且
    `sourceName` 为文件夹 basename。
  - 导入流程：先校验输入 `title`/`genre` 的 trim 后长度（`title` 超过 100 →
    `INVALID_INPUT('项目标题不能超过 100 字')`；`genre` 超过 50 → `INVALID_INPUT('类型不能超过 50 字')`），
    再解析来源（以上错误均在创建项目前抛出，不产生文件夹/书库行）；`title = input.title?.trim() || 建议标题`
    （空/全空白标题回退 `suggestedTitle`；最终标题超过 100 时同样以 `项目标题不能超过 100 字` 拒绝，
    仅当最终标题仍为空时才防御性抛出 `INVALID_INPUT('项目标题不能为空')`，正常解析下 `suggestedTitle`
    总会回退 `导入手稿`，不会触发）；`genre = input.genre?.trim() || null`；调用 `registry.create({
    title, genre, permissionMode: 'director', reviewPreset: 'standard' })`。随后直接打开项目库，保存并批准
    最小蓝图：
    - 前提 `导入的手稿《${title}》`；`storyContract = { genre: genre ?? '', tone: '', themes: [],
      audience: '', endingDirection: '' }`；`entities = []`、`bibleEntries = []`；
    - 锚点仅 1 条：`{ title: '导入手稿', description: '手稿已作为定稿章节导入', type: 'event',
      hardness: 'must', targetChapterStart: 1, targetChapterEnd: 章节数 }`；
    - 计划仅 1 卷：`{ key: 'import-volume-1', level: 'volume', title: '正文', summary:
      '导入的手稿正文', beats: [], children: 每章 { key: 'import-chapter-<index+1>', level:
      'chapter', title: <解析标题>, summary: '', beats: [], children: [] } }`。
    `BlueprintRepository.saveDraft` 后通过视图找到 `must` 锚点并 `approveAnchor(id)`，再
    `approve()`（全部计划项 `approved`）；`ChapterRepository.materializeFromPlan()` 后章节数必须
    与解析章节数一致（否则 `INTERNAL('章节导入数量不匹配')`）。
  - 定稿章节导入（`ChapterRepository.importCanonChapters`）在一个事务内完成全部章节，任一失败
    整批回滚；逐项校验：章节不存在 → `NOT_FOUND('章节不存在')`；章节 `status !== 'planned'` 或
    已有任何版本 → `INVALID_INPUT('只能导入到尚未写入正文的章节')`；`content.trim()` 为空 →
    `INVALID_INPUT('章节内容不能为空')`；`summary.trim()` 为空 → `INVALID_INPUT('章节摘要不能为空')`。
    每章写入：canon 版本（`revisionNo=1`、`parentRevisionId=NULL`、`rootRevisionId=自身 id`、
    `contentText = 解析章节正文`（逐字节保留解析结果，内部换行保留）、`contentJson=NULL`、
    `format='markdown'`、`source='human'`、`model=NULL`、`promptVersionId=NULL`、`contextJson=NULL`、
    `status='canon'`、`wordCount=countCharacters(content)`、`diffSummary=NULL`、
    `analysisStatus='none'`、`analysisError=NULL`、`createdAt=approvedAt=now`）；active 一级章节
    摘要（`scope='chapter'`、`targetId=chapterId`、`level=1`、`content` 为确定性摘要、
    `sourceRevisionIdsJson=[revisionId]`、`version=1`、`status='active'`、`model=NULL`）；章节行
    更新（`status='canon'`、`canonRevisionId=revisionId`、`wordCount`、`summaryId=summaryId`、
    `consistencyStatus='ok'`、`staleSince=NULL`、`verifiedLedgerVersion=0`）；`audit_log` 写入
    `entity_type='chapter'`、`entity_id=chapterId`、`action='create'`、`actor='user'`、
    `before_json=NULL`、`after_json=JSON.stringify({ revisionId, summaryId })`、
    `model/promptVersionId=NULL`、`reason='导入手稿'`。确定性摘要为：把正文中连续空白折叠为单个
    空格并 trim 后的 Unicode 字符数组前 200 个字符；正文无可见字符时回退为标题的同样截断，仍空
    时 `导入章节`。
  - 导入不调用任何 AI provider，不写 `facts`/`fact_reveals`/`events`/`knowledge`/`foreshadows`/
    `change_sets`/`impact_items`，不递增 `project.ledger_version`，不创建一致性账本数据。除上述
    新项目自身的写入——`registry.create` 的项目行与清单、已保存/批准的蓝图（`project` 的
    `premise`/`storyContract`、`anchors`、`plan_items`）、物化的 `volumes` 与 `chapters`、canon
    `chapter_revisions`、active `summaries`、审计行（`chapter`/`create` 与蓝图 `plan`/`approve`），
    以及 `registry.syncProjectSummary` 对书库 `projects` 计数/更新时间的同步——之外，不修改任何
    其它项目数据，也不修改任何源手稿文件或其它项目。
    导入成功后关闭项目库并调用 `registry.syncProjectSummary(summary.id)` 返回同步后的
    `ProjectSummary`（书库 `word_count = SUM(chapters.word_count)`、`chapter_count = COUNT(*)`）。
    创建项目后任一步失败：尽力关闭数据库、调用 `registry.discardNewProject(summary.id)`（删除
    文件夹与书库行，不覆盖原始错误）并原样抛出原异常。导入后的项目可由 `ProjectRegistry.open`
    打开，蓝图/章节/版本/摘要/上下文预览按普通项目使用。
  - 限制：仅 UTF-8 编码的 `.md`/`.markdown`/`.txt` 文件或单层文件夹；不转换 DOCX，不做 AI 抽取/
    实体/事实/摘要候选/Bible 生成，不递归目录；标题与类型仅来自输入或建议标题/空类型。
- **出版导出（ZIP/DOCX/ePub，`zipWriter.ts` / `publishingExport.ts` / `exportService.ts`）**：
  - ZIP 写入器 `buildZip(entries, { modifiedAt })`：条目严格按输入顺序写入；文件名以 UTF-8
    编码并设置通用标志位 11；计算 CRC32；`compress !== false` 用 `deflateRawSync`（method 8），
    `compress === false` 原样存储（method 0）；DOS 日期/时间由 `modifiedAt`（默认
    `1980-01-01T00:00:00Z`）确定性派生；生成 local file header、central directory 与 EOCD。
    重复路径或空/绝对/以 `/` 开头/含 `\`/含 `..` 段的路径以 typed `INVALID_INPUT` 拒绝；同一输入
    与 `modifiedAt` 输出确定。
  - 安全书名 `safeBookFileName(title, 'docx' | 'epub')`：把 `\ / : * ? " < > |` 与 C0 控制
    字符替换为 `_`，trim，去除末尾 `.` 与空格；超过 60 个 UTF-16 码元时截断且不拆开代理对，
    再次去尾点/空格；为空回退 `book`；Windows 保留设备名（`CON`/`PRN`/`AUX`/`NUL`/`COM1`–`COM9`/
    `LPT1`–`LPT9`，按完整词干或首个 `.` 前段大小写不敏感匹配）前加 `_`（加前缀后词干最长 61，如
    `CON` → `_CON.docx`、`nul.txt` → `_nul.txt.docx`）；追加 `.docx` 或 `.epub`。结果不含路径
    分隔符，不能穿越目录。
  - DOCX（最小 OOXML）：ZIP 条目顺序固定为 `[Content_Types].xml`、`_rels/.rels`、
    `word/document.xml`。`[Content_Types].xml` 声明 `rels`/`xml` 默认类型与
    `/word/document.xml` 的 `application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml`
    override；`_rels/.rels` 以 `Target="word/document.xml"` 建立主文档关系。`word/document.xml`
    使用 `w:document`/`w:body` 命名空间：首段为书名（加粗居中），每个 canon 章节一段标题
    `第 N 章 <标题>`（标题 trim 为空时为 `第 N 章`，加粗），正文按 `\r?\n` 拆行、跳过空白行逐段
    输出；所有文本与属性先替换 XML 1.0 非法码点（`U+0000`、除 `U+0009`/`U+000A`/`U+000D` 外的
    C0 控制字符、代理项 `U+D800`–`U+DFFF`、`U+FFFE`/`U+FFFF`，均替换为 `U+FFFD`），再按
    `& < > " '` 做 XML 转义（`&amp;` 等），需要保留首尾/连续空格时加 `xml:space="preserve"`；
    末尾为 `<w:sectPr/>`。
  - ePub 3：ZIP 条目顺序固定为 `mimetype`（method 0 不压缩，内容精确
    `application/epub+zip`，必须第一条）、`META-INF/container.xml`（rootfile
    `full-path="OEBPS/content.opf"`）、`OEBPS/content.opf`、`OEBPS/nav.xhtml`、
    `OEBPS/styles.css`、`OEBPS/chapter-001.xhtml`…。`content.opf` 为 EPUB 3.0
    `<package unique-identifier="book-id">`：`dc:identifier id="book-id"` 为
    `urn:novel-studio:<projectId>`（XML 转义）、`dc:title` 为项目标题（转义）、`dc:language`
    默认 `zh-CN`、`<meta property="dcterms:modified">` 为 `modifiedAt` 的 UTC
    `YYYY-MM-DDTHH:MM:SSZ`（默认 epoch）；`manifest` 含 `nav.xhtml`（`properties="nav"`）、
    `styles.css` 与按章序的 `chapter-<三位序号>.xhtml`；`spine` 以相同顺序 `itemref`。`nav.xhtml`
    为 XHTML 目录 `nav epub:type="toc"`，每章 `<a href="chapter-NNN.xhtml">标题</a>`
    （空标题回退 `第 N 章`）。章节 XHTML 含 `html xmlns`/`xml:lang`/`lang`、标题
    `第 N 章 · <标题>` 与转义后的正文段落 `<p>`，并链接 `styles.css`。标题、目录链接、OPF 元数据
    （含 `projectId` 标识符与书名）与正文均先替换 XML 1.0 非法码点为 `U+FFFD` 再按 XML 实体转义；
    合法制表符/换行/回车保留。
  - `ExportService` 集成：`format` 支持 `markdown`/`json`/`docx`/`epub`；DOCX/ePub 分别写出
    `safeBookFileName(project.title, format)` 与 `manifest.json`，`manifest.json` 以 2 空格缩进 +
    尾换行记录 `{ schemaVersion:1, projectId, title, format, exportedAt, files }`，其中 `files`
    为 `[bookFile, 'manifest.json'].sort()`。DOCX 的 `modifiedAt` 与 ePub 的 `modifiedAt` 均取
    本次 `exportedAt`。三种/四种格式共享同一 `collectSnapshot()` canon 快照（仅
    `chapters.status='canon'` 的 canon 版本正文与 active 摘要；drafting 章节即使仍保留
    `canon_revision_id` 也不进入；草稿/历史内容不进入）、pending `blocker` 门禁
    `存在未解决的高严重度一致性影响项，暂不能导出`、无 canon `没有可导出的已定稿章节` 以及
    `running`→`done`/`error` 账本生命周期：前置拒绝写 `error` 行且不建目录并抛出原
    `INVALID_INPUT`；收集/生成/写文件/终态账本失败删除导出目录、尽力写 `error` 行并抛出
    `INTERNAL('导出失败，请稍后重试')`。M8 时 `pdf` 以 `INVALID_INPUT('只支持导出 Markdown、
    JSON、DOCX 或 ePub 快照')` 拒绝（写 `error` 行、不建目录）；M10 起 PDF 已支持（§4.17），
    仅未知格式在账本启动前拒绝。成功的 DOCX/ePub 账本行 `status='done'`、`error=NULL`、
    `path` 指向存在的快照目录。
- **IPC 与界面**：通道 59→63：`app:pickPath`（输入 `{ kind: 'file' | 'folder' }`，返回
  `string | null`）、`projects:importFolder`（`{ sourcePath }` → `ProjectSummary`）、
  `projects:previewManuscript`（`{ path }` → `ManuscriptPreviewView`）、
  `projects:importManuscript`（`ImportManuscriptInput` → `ProjectSummary`），均为严格 schema。
  路径选择由主进程注入的 `pickPath` 回调完成（Electron `dialog.showOpenDialog`，取消返回 `null`），
  渲染进程不直接访问文件系统。`ManuscriptPreviewViewSchema` 要求 `suggestedTitle` 长度为 1–100；
  库首页“导入”进入导入页（“导入手稿”/“导入项目文件夹”两模式，手稿预览与路径选择器、标题/类型
  输入、`返回书库`）；项目标题/类型/两个路径输入设置 `maxLength` 100/50/4096，提交时本地校验
  trim 后超长输入并与服务端同文案（`项目标题不能超过 100 字`、`类型不能超过 50 字`、`路径不能
  超过 4096 个字符`）在字段下方 `role="alert"` 提示且不调用 API，预览返回的超长 `suggestedTitle`
  预填时截断到 ≤100；导入成功后自动打开新项目；一致性页导出区提供 Markdown/JSON/DOCX/ePub 四个
  按钮，存在待处理 blocker 时全部禁用并显示 `存在未处理的高严重度影响项，暂不能导出。`。
- **M8 明确未实现 / M9+ 推迟**：导入时的 AI 抽取（实体/事实/摘要候选与人工确认）、Bible 生成
  与 DOCX 手稿转换；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包；货币成本估算/
  预算/强制限额；批量收件箱动作与导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；
  评测 harness；规划/锚点编辑；多服务商管理；故事医生批量/取消 UI 与回滚 diff 查看器；userData
  路径迁移/清理。（备份/恢复与项目压缩包分享已在 M9 落地，见 §4.16；PDF 导出与字体嵌入已在
  M10 落地，见 §4.17。）

---

### 4.16 M9 备份、恢复与项目压缩包实现说明

M9 落地“项目备份/恢复/保留策略/自动快照 → 项目压缩包 `.zip` 导出/安全导入”，以及 7 个新
IPC 通道（63→70）与“备份与分享”/导入压缩包界面。无 schema 迁移、无新依赖（`project.db`
保持 v8、`library.db` 保持 v3，复用既有 `backups` 表与 `app_settings`），以下为已实现约定：

- **ZIP 读取器（`zipReader.ts`）**：无依赖、基于 `node:zlib` 的 `inflateRawSync` 与共享
  `crc32`。只信任中央目录（EOCD 向前扫描并严格匹配注释长度）；支持 stored（0）、deflate（8）
  与 data-descriptor 标志（bit 3，大小/CRC 取中央目录）；目录条目（名称以 `/` 结尾）校验路径后
  跳过；文件名以严格 UTF-8 解码。错误均为 `AppError('INVALID_INPUT', ...)`：
  `压缩包无效`（非 Buffer/过短/缺 EOCD、多盘、Zip64 标记 `0xFFFF`/`0xFFFFFFFF`、截断/越界、
  本地头或中央目录签名错误、CRC 或解压后长度不符、stored 大小不一致、非法 deflate、非 UTF-8
  名称）、`压缩包已加密，暂不支持`（flag bit 0 或 6）、`不支持的压缩方式`、
  `压缩包路径无效`（空段、`.`/`..`、绝对路径、`\`、`:` 与其他 `<>:"|?*`、控制字符、段尾
  `.`/空格、Windows 保留设备名）、`压缩包条目重复`、`压缩包条目过多`、`压缩包内容过大`。
  默认上限：`DEFAULT_ZIP_READ_LIMITS = { maxEntries: 10_000, maxEntryUncompressedBytes:
  256 MiB, maxTotalUncompressedBytes: 512 MiB }`（`readZip` 可传入覆盖）。
- **项目压缩包导出（`projectArchive.ts` / `ProjectRegistry.exportArchive`）**：要求非回收站
  项目（`项目不存在`）；`destinationDir.trim()` 空白 `请选择导出目录`、路径不存在
  `导出目录不存在`、非目录 `导出目录无效`；项目/数据库缺失 `项目文件已丢失`。数据库快照用
  `VACUUM INTO` 写到系统临时目录（活动项目复用当前连接，否则临时打开后关闭），包含已提交但
  仍在 WAL 的写入；临时目录在 `finally` 清理。`collectProjectArchiveFiles` 校验清单
  （缺 `project.json` → `项目文件夹缺少 project.json`；无效 → `项目清单无效`）并返回条目
  `[project.json（精确字节）, project.db（快照）, ...其余文件按路径代码单元序]`；根目录排除
  `project.lock`、`backups/`、`exports/`、`project.db`、`project.db-wal`、`project.db-shm`、
  `project.db-journal` 及 `.project.json.*`、`.restore-*` 前缀；跳过符号链接；把目录结构写成
  相对 POSIX 路径（`/`）。归档文件名 `<makeProjectFolderName(书名, 项目 id)>.zip`，冲突依次
  追加 `-1`、`-2`…；`buildZip` 的 `modifiedAt` 取注入时钟 `now()`；先写目标目录隐藏临时文件
  再 `renameSync` 原子落盘。非 `AppError` 失败统一 `INTERNAL('导出项目压缩包失败，请稍后重试')`
  并清理临时文件。返回 `{ path, sizeBytes }`。导出只读源项目，但读取 SQLite 时运行时
  `project.db-shm`/`project.db-wal` 辅助文件可能被更新。
- **项目压缩包导入（`ProjectRegistry.importArchive`）**：输入 trim 空白 `请选择项目压缩包`；
  不存在/非文件 `项目压缩包不存在`；扩展名（小写）非 `.zip` `只支持导入 .zip 项目压缩包`；
  文件 >512 MiB 或 `readZip` 任意失败统一 `INVALID_INPUT('项目压缩包无效')`（`readZip` 上限
  `maxEntries=10_000`、单条/累计 512 MiB）。解压到工作区隐藏目录
  `.archive-import-<uuid>`（`extractProjectArchive` 跳过根 `project.lock`；mkdir/write 失败含
  文件与目录路径冲突 → `项目压缩包无效`），随后与 M8 文件夹导入共享
  `cloneProjectFolder`：缺失 `project.json` → `项目压缩包缺少 project.json`；缺失
  `project.db` → `项目压缩包缺少 project.db`；清单 JSON/schema/空标题 → `项目清单无效`；
  SQLite 头/损坏库/无 `project` 行 → `项目数据库无效`；更高 schema → `SCHEMA_TOO_NEW`（消息含
  高版本号）。克隆为新 id/工作区文件夹、排除根锁、在副本上迁移并改写 `project.id`/
  `project.title`、重写 `project.json`（`projectId`/`title`）与 `manifest_hash`、统计章数/
  字数写书库行；源压缩包与源项目不被修改；同一压缩包可重复导入为不同项目；任何失败删除目标
  文件夹与书库行，暂存目录始终在 `finally` 清理。
- **备份列表、保留与删除**：`ProjectRegistry.listBackups(projectId)` 要求非回收站项目
  （`项目不存在`），按 `created_at DESC, rowid DESC` 返回 `BackupView { id, projectId, path,
  fileName, reason, schemaVersion, sizeBytes, createdAt, exists }`（`fileName = basename(path)`，
  `exists` 为文件存在性）；`getBackupListView` 返回 `{ backups, retention }`。保留数量常量
  `DEFAULT_BACKUP_RETENTION=5`、`MIN=1`、`MAX=50`，存取 `app_settings` 键
  `backup_retention`（`value_json` 为 JSON 数字；缺失/非整数/越界回退 5）；
  `setBackupRetention` 非法抛 `INVALID_INPUT('备份保留数量必须是 1 到 50 之间的整数')`，不
  立即清理。`backup(projectId, reason)` 用注入时钟生成文件名与行，成功后调用
  `pruneBackups(projectId)`：超出当前保留数量的最旧行被删除，文件仅当其路径位于所属项目
  `backups/` 目录内才删除（缺失/目录外文件忽略），按项目隔离。`deleteBackup(backupId)` 行不
  存在 `备份不存在`；同样仅删除 `backups/` 目录内文件后删除行。
- **自动快照**：`open()` 取得项目锁后先探测 `schema_migrations` 最高版本（`0` 表示无表）：
  1. `0 < version < 8`：严格创建 `pre_migration` 备份并清理保留——失败则中止打开（数据库保持
     旧 schema、释放锁、写 `last_error`、无 `daily`/`auto_open`）；成功则正常迁移且本次不创建
     其它自动备份。
  2. `version === 8`：尽力自动备份——当天（UTC 日期 `now().slice(0, 10)`）不存在 `daily` 行时
     创建 `daily`，否则创建 `auto_open`；创建后清理保留；任何失败被吞掉。
  3. `version > 8` 或无版本表：不创建自动备份，沿用既有打开/迁移行为（更新 schema 仍以
     `SCHEMA_TOO_NEW` 拒绝）。
  `close()` 在关闭数据库后尽力创建 `auto_close` 再释放锁（失败吞掉）；`delete()`、
  `discardNewProject()` 与恢复流程的内部关闭使用无自动备份路径；恢复后的重新打开也跳过自动
  备份。手动/自动备份完成后均执行保留清理。
- **备份恢复**：`restoreBackup(backupId)` 依次校验：备份行存在（`备份不存在`）、所属项目存在
  且非回收站（`项目不存在`）、备份文件存在（`备份文件不存在`）。复制到项目目录临时
  `.restore-<uuid>.db`：非合法 SQLite 头 → `备份数据库无效`；打开后置 `journal_mode=DELETE`
  并应用 `applyProjectMigrations`（旧备份升到 v8；更高版本以 `SCHEMA_TOO_NEW` 原样拒绝；其它
  SQLite/迁移错误 → `备份数据库无效` 或 `INTERNAL('恢复备份失败，请稍后重试')`）；要求
  `project` 行存在（`备份数据库无效`）且 `project.id === 目标项目 id`（否则 `备份与项目不
  匹配`）。校验失败清理临时文件，原项目与活动连接不受影响。通过后：活动项目内部关闭（不自动
  备份），非活动项目获取项目锁；将旧 `project.db` 及 `-wal`/`-shm`/`-journal` 重命名为
  `.restore-old-*`，将临时文件重命名为 `project.db`（重命名失败恢复旧文件并抛
  `INTERNAL('恢复备份失败，请稍后重试')`），成功后删除旧文件（确保旧 WAL 不会重放到恢复后的
  数据库）；把书库 `schema_version` 更新为 8 并调用 `syncProjectSummary` 同步计数与摘要；
  活动项目通过跳过自动备份的内部 `openProject` 重新打开并保持 active；非活动项目释放锁并返回
  同步后的摘要。恢复不修改 `project.json`、书库名称或备份历史行，也不自动创建预恢复快照。
- **核心契约与 IPC**：核心新增 `BACKUP_REASONS`/`BackupReason`（`librarySchema.ts` 复用并
  re-export）、`BackupView`、`BackupListView`、`ExportArchiveInput`、`ImportArchiveInput`、
  `ProjectArchiveView`、`SetBackupRetentionInput` 与严格 Zod schema；`PickPathKind` 增加
  `'archive'`。通道 63→70（均在 core `IpcChannels`/`IpcContract` 与 handlers 注册）：
  `projects:exportArchive`（`ExportArchiveInput` → `ProjectArchiveView`；要求活动项目）、
  `projects:importArchive`（`ImportArchiveInput` → `ProjectSummary`；无需活动项目）、
  `backups:list`（void → `BackupListView`；要求活动项目）、`backups:create`（void →
  `BackupListView`；要求活动项目；`backup(active.id,'manual')` 后返回刷新列表）、
  `backups:restore`（`{ backupId }` → `ProjectSummary`；要求活动项目、无本进程存活任务
  `JOB_RUNNING`，备份须属于活动项目列表否则 `NOT_FOUND('备份不存在')`，成功后丢弃缓存的
  项目 runtime）、`backups:delete`（`{ backupId }` → `BackupListView`；要求活动项目且备份属于
  活动项目否则 `备份不存在`）、`backups:setRetention`（`{ retention }` int 1–50 →
  `BackupListView`；要求活动项目）。无活动项目统一 `NO_ACTIVE_PROJECT('请先打开一个项目')`；
  输入经严格 Zod 校验（未知键/越界/空白路径/空 `backupId` → `INVALID_INPUT('输入参数无效')`）；
  `backups:restore` 保留既有输入 schema 外的任务门禁（防止活动任务期间替换数据库）。
  Electron 主进程 `pickPath` 对 `folder` 用 `openDirectory`、`archive` 用 `openFile` + `.zip`
  过滤器、`file` 用既有手稿过滤器；`ProjectRegistryLike` 增加 `exportArchive`、
  `importArchive`、`getBackupListView`、`backup`、`restoreBackup`、`deleteBackup`、
  `setBackupRetention`。
- **界面**：`BackupPage`（`BackupPage.tsx`）经 `StudioPage` 左侧“项目导航”的“备份”入口与
  `App` 的 `'backup'` 视图进入，顶部 `返回工作室`：载入 `backups:list`（loading/`备份载入失败`
  +重试）；保留数量输入（本地校验整数 1–50，错误 `请输入 1 到 50 之间的整数`）与
  `保存保留策略`（`保留策略已保存`/`保存失败`）；`立即备份`（`正在创建备份…`/`已创建备份`/
  `备份失败`）；备份列表（中文原因标签、`formatDateTime` 本地 `YYYY-MM-DD HH:mm`、
  `formatFileSize` B/一位小数 KB/MB、文件名、`文件缺失` 徽标、`恢复` 在缺文件时禁用）与
  内联二次确认（`确认恢复到此备份？当前项目数据会被覆盖。`/`确认恢复`、`确认删除这份备份？`/
  `确认删除`，取消不调用 API），恢复成功后重新拉取列表并显示 `已从备份恢复项目`，失败显示
  `操作失败`；项目压缩包区 `导出项目压缩包` 先 `pickPath({kind:'folder'})`（取消无调用与
  提示），成功 `已导出项目压缩包：<path>`，选择器失败 `无法选择导出目录`，导出失败 `导出失败`。
  `ImportPage` 增设第三个标签页“导入项目压缩包”：`项目压缩包路径` 输入（`maxLength` 4096）、
  `选择文件`（`pickPath({kind:'archive'})`）、`导入项目压缩包`；空白本地提示
  `请选择项目压缩包`、超长 `路径不能超过 4096 个字符` 且不调用 API；导入中禁用并显示
  `正在导入项目压缩包…`，成功调用 `onImported` 自动打开新项目，失败 `导入失败`+typed 文案并
  保留输入；三个标签页各自保留输入状态。`format.ts` 新增 `formatDateTime`/`formatFileSize`。
- **M9 明确未实现 / M10+ 推迟**：ZIP 加密/分卷/Zip64/其它压缩算法；备份锁定/置顶、自动备份
  开关、每 K 天保留策略、独立于项目打开的后台定时备份；预恢复自动快照与恢复审计；恢复
  `project.json`/书库元数据；导入 AI 抽取/Bible 生成/DOCX 手稿转换；
  系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；货币成本估算/预算/强制限额；
  批量收件箱动作与导出取消；自动 L2 触发；新实体抽取/实体合并/实体进展线；评测 harness；
  规划/锚点编辑；多服务商管理；故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/
  清理。（PDF 导出与字体嵌入已在 M10 落地，见 §4.17。）

---

### 4.17 M10 PDF 导出与字体嵌入实现说明

M10 落地“基于嵌入 TrueType 字体的 PDF 出版导出”，补齐 Markdown/JSON/DOCX/ePub/PDF 五种
导出格式；无 schema 迁移、无新依赖（`project.db` 保持 v8、`library.db` 保持 v3），IPC 保持
70 个通道（`exports:snapshot` 的 `ExportFormat` 本已包含 `pdf`），以下为已实现约定：

- **TrueType 解析（`truetypeFont.ts`）**：`parseTrueTypeFont(buffer)` 支持普通 sfnt
  （`0x00010000` 或 `'true'`）与 TTC 集合（`ttcf` v1/v2，取第一张 face）；`OTTO`/含 `CFF `/
  `CFF2` 表抛 `INVALID_INPUT('PDF 字体格式不受支持（仅支持 TrueType 轮廓字体）')`；其余损坏
  （过短、未知版本、表目录越界、缺失必需表 `head`/`hhea`/`maxp`/`hmtx`/`cmap`/`loca`/`glyf`、
  `head` magic 不符、`unitsPerEm` 不在 16–16384、bbox 反向、`locFormat` 非 0/1、零字形、
  `numberOfHMetrics` 非法、`hmtx`/`loca`/`glyf` 长度不足、无受支持 cmap 子表或子表越界）抛
  `INVALID_INPUT('PDF 字体无效')`。`cmap` 选择评分：format 12（platform 3/10 或 0/4/0/6）优先
  于 format 4（platform 3/1 或 0）；format 4 支持 `idDelta` 与 `idRangeOffset` 字形数组，
  format 12 二分查找分组；缺失码点返回 glyph 0。`hmtx` 对超过 `numberOfHMetrics` 的字形重复
  最后一个 advanceWidth；`glyphWidth` 对越界字形返回 0。`postScriptName` 取 `name` nameID 6
  （platform 3 UTF-16BE 或 platform 1 ASCII），字符净化到 `[A-Za-z0-9._-]` 并截断 63，缺失/
  空回退 `NovelStudioFont`。TTC 的 `data` 为重新打包的独立 sfnt：表按 tag 排序、16 字节目录、
  表数据 4 字节对齐填充、目录表校验和按对齐数据计算（`head` 的 `checkSumAdjustment` 置 0
  计算），最后写入 `head.checkSumAdjustment = (0xB1B0AFBA - 整字体校验和) >>> 0`，使提取字体
  整文件校验和为 `0xB1B0AFBA`；普通 TTF 的 `data` 为输入字节副本。
- **字体发现（`pdfFont.ts`）**：`pdfFontCandidatePaths(options?)` 返回去重保序候选：首先为
  trim 后非空的 `NOVEL_STUDIO_PDF_FONT`；平台为 `win32` 时依次为
  `join(SystemRoot || windir || 'C:\\Windows', 'Fonts', <name>)` 的 `simhei.ttf`、`Deng.ttf`、
  `Dengb.ttf`、`msyh.ttc`、`simsun.ttc`；`darwin` 为 `/System/Library/Fonts/STHeiti Medium.ttc`、
  `/System/Library/Fonts/Hiragino Sans GB.ttc`、`/System/Library/Fonts/Supplemental/Songti.ttc`、
  `/Library/Fonts/Arial Unicode.ttf`；`linux` 为 `/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc`、
  `/usr/share/fonts/truetype/arphic/uming.ttc`、`/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc`、
  `/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc`；其它平台仅 env 覆盖。
  `discoverPdfFont(options?)`（可注入 `env`/`platform`/`exists`/`readFile`，默认
  `process.env`/`process.platform`/`existsSync`/`readFileSync`）逐一跳过不存在、读取失败、
  解析失败或缺少探针码点 `第`/`章`/`的`/`一` 的字体，返回第一个合格字体；全部失败抛
  `INVALID_INPUT('未找到可嵌入的中文字体，无法导出 PDF（可设置环境变量 NOVEL_STUDIO_PDF_FONT 指向 TrueType 字体文件）')`。
- **PDF 生成（`pdfExport.ts`）**：`buildPdfBuffer({ title, chapters, font, modifiedAt? })`。
  版面为 A4 `595×842pt`、左右边距 64pt、上下 72pt；书名 20pt 居中（行高 28、后距 14）；
  章节标题 16pt（`第 N 章 <trim 标题>`，空标题 `第 N 章`；行高 24、前距 14、后距 8）；正文
  12pt（行高 19、段后 6）；正文按 `/\r?\n/` 切分并跳过 trim 为空的行；首行/后续行逐码点
  测量（宽度单位 = `Math.round(glyphWidth × 1000 / unitsPerEm)`，缺失字形 1000、缺失空格 250），
  超出内容宽度 `467pt` 时换行：CJK 任意断行，ASCII 单词字符（字母/数字/下划线）连续串在同一行
  有前缀时整体带到下一行；行放不下（`cursorY - spaceBefore - leading < 72`）时换页，页首跳过
  段前距，空文档也生成 1 页空内容流。所有绘制字符按页面/行/字符首次出现顺序分配 CID
  1..N（0 保留），超过 65535 种不同码点抛 `INVALID_INPUT('PDF 导出文本包含过多不同字符')`；
  `CIDToGIDMap` 为 `(N+1)×2` 字节大端流（CID 0 → 0，缺失字形 → 0）；`W` 为 `[1 [w1 ...]]`
  （1000 单位宽度；空时 `[ ]`）。对象布局固定：1 Catalog、2 Pages（`/Kids` 页对象引用、
  `/Count`）、3 Type0 字体（`/Subtype /Type0`、`/BaseFont /<postScriptName>`、
  `/Encoding /Identity-H`、`/DescendantFonts [4 0 R]`、`/ToUnicode 8 0 R`）、4 CIDFontType2
  （`/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>`、
  `/FontDescriptor 5 0 R`、`/DW 1000`、`/W`、`/CIDToGIDMap 7 0 R`）、5 FontDescriptor
  （`/Flags 4`、1000 单位 `/FontBBox`、`/ItalicAngle 0`、`/Ascent`、`/Descent`、`/CapHeight =
  Ascent`、`/StemV 80`、`/FontFile2 6 0 R`）、6 FontFile2 流（`deflateSync(font.data)`，
  `/Length1` 为未压缩长度、`/Filter /FlateDecode`）、7 CIDToGIDMap 流（Flate）、8 ToUnicode
  CMap（无压缩；`/Adobe-Identity-UCS`、`<0000> <FFFF>`、每块最多 100 条 `beginbfchar`，
  补充平面码点输出 UTF-16BE 代理对）、9 Info（`/Producer (Novel Studio)`、
  `/CreationDate (D:YYYYMMDDHHmmSSZ)` 取 `modifiedAt` UTC，缺失/非法回退 `D:19700101000000Z`、
  UTF-16BE BOM 十六进制 `/Title`）；第 10 起每页两个对象：Page（`/Parent 2 0 R`、
  `/MediaBox [0 0 595 842]`、`/Resources << /Font << /F1 3 0 R >> >>`、`/Contents`）与 Flate
  压缩内容流（每行 `BT /F1 <size> Tf 1 0 0 1 <x> <y> Tm <4 位大写十六进制 CID 串> Tj ET`，
  坐标四舍五入 2 位；空页为空流）。文件头 `%PDF-1.4\n%<E2 E3 CF D3>\n`，对象按编号顺序写出，
  xref 表 20 字节条目（10 位偏移 + ` 00000 n \n`，0 号自由项），`trailer` 含 `/Size`、`/Root
  1 0 R`、`/Info 9 0 R`，`startxref` 与 `%%EOF\n`；同输入 + 同 `modifiedAt` 输出逐字节一致。
- **导出集成**：`safeBookFileName(title, 'docx' | 'epub' | 'pdf')` 同样净化不安全字符/控制
  字符、去尾点空格、回退 `book`、60 UTF-16 单元截断、Windows 保留名前加 `_`。
  `ExportServiceDeps.loadPdfFont?: () => TrueTypeFont` 默认 `discoverPdfFont`；
  `buildPdfFiles` 写出 `safeBookFileName(title,'pdf')` 与 `manifest.json`
  （`{ schemaVersion: 1, projectId, title, format: 'pdf', exportedAt, files: [pdfFile,
  'manifest.json'].sort() }`，2 空格缩进 + 尾换行）。`exportSnapshot` 在写入账本行之前检查
  `SUPPORTED_FORMATS = markdown|json|docx|epub|pdf`：未知格式直接抛
  `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照')`，不写账本行、不建目录
  （`library.db.exports.format` CHECK 也仅允许这五种值）；其余五种格式继续按既有顺序写
  `running` 行 → 前置校验（pending `blocker` 门禁 `存在未解决的高严重度一致性影响项，暂不能
  导出`、无 canon `没有可导出的已定稿章节`，错误行写 `error` 且不建目录）→ 生成/写文件 →
  `done`。PDF 生成阶段 `loadPdfFont()`/`buildPdfBuffer`/写文件失败进入既有 `failInternal`：
  删除导出目录、尽力写 `error` 行（错误文本为原始字体/生成错误，如
  `未找到可嵌入的中文字体…`）并抛 `INTERNAL('导出失败，请稍后重试')`；canon-only 快照保证草稿/
  superseded/drafting 内容不进入 PDF。
- **IPC 与界面**：`IpcHandlerDeps.loadPdfFont?: () => TrueTypeFont` 可选并在构建项目 runtime
  时传入 `ExportService`（生产主进程不设置 → 默认系统字体发现；测试注入合成字体）；
  `exports:snapshot` 输入 schema 保持 `z.object({ format: z.enum(EXPORT_FORMATS) }).strict()`，
  未知格式（如 `txt`）在 IPC 层返回通用 `INVALID_INPUT('输入参数无效')`。一致性页导出区新增
  “导出 PDF”按钮（`ExportableFormat` 加入 `'pdf'`）：存在未处理 `blocker` 时五个按钮全部禁用
  并显示 `存在未处理的高严重度一致性影响项，暂不能导出。`，导出中全部禁用，成功显示
  `已导出：<path>` 与 `PDF` 标记，失败显示 `导出失败` + 文案并保持页面可用。
- **M10 明确未实现 / M11+ 推迟（货币成本估算/预算与多服务商管理已在 M11 落地，见 §4.18）**：
  字体子集化与内置/可配置字体（UI 字体选择、页边距/字号/纸张/竖排/PDF/A）、封面/插图/目录页/
  书签/页眉页脚/页码绘制、PDF 加密；导入时 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/置顶、
  独立后台定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/
  其它压缩算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱动作
  与导出取消；自动 L2 触发；新实体抽取/实体合并/实体进展线；评测 harness；规划/锚点编辑；故事
  医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。

### 4.18 M11 成本透明、预算控制与多服务商管理实现说明

M11 不新增表、不改变 `project.db`（保持 v8）或 `library.db`（保持 v3）结构：模型价格与全局预算
复用 `library.db.app_settings`，项目预算覆盖复用 `project.db.project.ai_settings_json.budget`，
AI 调用估算花费写入既有 `usage_ledger.cost_estimate`。IPC 从 70 增至 80 个通道。

- **模型价格档位（`pricing.models`）**：`app_settings` 键 `pricing.models` 存 JSON 数组，每项
  `{ model, inputPerMillion, outputPerMillion, cachedInputPerMillion }`（币种固定 CNY，单位为
  元 / 百万 tokens）。`PricingService`（`packages/server/src/ai/pricing.ts`）提供
  `list/save/delete/find/calculateCost`，时钟可注入（写入 `updated_at`）；`list` 按模型名
  code-unit 升序返回，存储 JSON 损坏/非数组/非法条目静默忽略或回退为空数组。`save` 与
  `delete` 校验：模型名 trim 后 1–100 字，非法抛
  `INVALID_INPUT('请输入模型名称（1–100 字）')`；价格必须为 0 到 1,000,000 的有限非负数，非法抛
  `INVALID_INPUT('模型价格无效，请输入 0 到 1000000 之间的非负数')`；模型名按 trim 后精确匹配
  更新/删除，`delete` 幂等。`cachedInputPerMillion` 为 `null`/省略时缓存输入按输入价格计费。
- **成本公式（`calculateModelCost`）**：`cached = min(max(0, cachedTokens), max(0, inputTokens))`；
  `billableInput = max(0, inputTokens) - cached`；
  `cost = (billableInput × inputPerMillion + cached × (cachedInputPerMillion ?? inputPerMillion) +
  max(0, outputTokens) × outputPerMillion) / 1_000_000`，负数/非有限 token 视为 0，结果四舍五入到
  6 位小数；没有价格档位的模型返回 `null`。
- **用量账本自动估算（`UsageRepository`）**：构造函数接受可注入时钟（默认 `nowIso`）；
  `record` 在 `entry.costEstimate === undefined` 时按 `entry.model` 查价格档位并写入
  `cost_estimate`（未定价写 `NULL`），显式传入的数字或 `null` 原样保留（测试/历史/导入行不受
  价格变更影响）。`summary(projectId)` 保持 token 字段并在总计与每条 `byFeature` 增加
  `costEstimate`（`COALESCE(SUM(cost_estimate),0)`，按 `USAGE_FEATURES` 顺序，四舍五入 6 位；
  未定价行计入 token 但贡献 0 花费）。核心契约 `UsageSummary`/`UsageFeatureSummary` 与
  `UsageSummarySchema`/`UsageFeatureSummarySchema` 增加非负 `costEstimate`。
- **全局预算与项目覆盖**：`BudgetService`（`packages/server/src/ai/budget.ts`，时钟可注入）读写
  `app_settings` 键 `budget.monthlyLimit`（`null` 或 0–1,000,000,000 的有限数）与
  `budget.enforcement`（`warn` 默认 / `block`）；存储值缺失/损坏/越界回退 `null`/`warn`。
  `setGlobal` 校验失败抛 `INVALID_INPUT('预算金额必须是 0 到 1000000000 之间的数字')` 或
  `INVALID_INPUT('超预算处理方式无效')`，两项在同一事务写入。项目覆盖存储在
  `project.ai_settings_json` 的 `budget.monthlyLimit`：`setProjectOverride` 合并保留其他键与
  `budget` 内其他键，`null` 删除 `monthlyLimit` 并在 `budget` 为空时删除 `budget` 对象，损坏 JSON
  按 `{}` 处理，同时更新 `project.updated_at`（不要求项目行存在）。
- **月度概览（`getOverview(projectDb, projectId)`）**：月份取注入时钟 `now().slice(0, 7)`（UTC
  `YYYY-MM`），按 `substr(created_at,1,7)` 过滤账本。`projectSpent` 为该项目本月 `cost_estimate`
  之和（`NULL` 视 0），`globalSpent` 为全库本月之和；`unpricedCalls` 为该项目本月
  `cost_estimate IS NULL AND (input_tokens > 0 OR output_tokens > 0)` 的行数；`byFeature` 仅列有
  用量行的功能（`USAGE_FEATURES` 顺序，含 `inputTokens/outputTokens/cachedTokens/costEstimate`）。
  返回 `BudgetOverviewView { currency: 'CNY', month, projectSpent, globalSpent,
  projectLimitOverride, globalMonthlyLimit, effectiveLimit, enforcement, overBudget,
  unpricedCalls, byFeature }`；`effectiveLimit = projectLimitOverride ?? globalMonthlyLimit`；
  `overBudget = effectiveLimit !== null && projectSpent >= effectiveLimit`（限额 0 立即超预算；
  未定价调用不增加花费也不触发超预算）。
- **调用前预算守卫（`assertCanCall` / `guardAiProvider`）**：`guardAiProvider(provider, budget,
  projectDb, projectId)` 包装 `AiProvider.generateObject`，在委托前调用 `assertCanCall`，后者仅在
  `enforcement === 'block'` 且 `overBudget` 时抛 `AppError('BUDGET_EXCEEDED', '本月 AI 预算已用尽
  （已用 ¥{spent} / 预算 ¥{limit}），本次调用已阻止')`（金额两位小数）；`warn` 模式永不阻断；
  `testConnection` 透传不检查预算。`createIpcHandlers` 的 `IpcHandlerDeps` 新增必填
  `pricing: PricingService` 与 `budget: BudgetService`，每个项目 runtime 构造统一 `resolveAi`：
  `deps.aiSettings.resolve()` 后用 `guardAiProvider(resolved.provider, deps.budget, active.db,
  active.summary.id)` 包装，全部 7 个 AI 任务服务（蓝图、生成、抽取、章级审阅、影响修复、L2/L3
  长线审阅、故事医生）共用；被阻断时任务进入 `error`，不调用 provider、不写用量行。
- **多服务商生命周期（`AiSettingsService`）**：新增 `deleteProvider(providerId)`
  （不存在抛 `NOT_FOUND('AI 服务商不存在')`；先删 SecretStore 密钥再事务删除行，密钥删除失败则
  行与默认保持不变；删除当前默认时默认顺延到 `created_at ASC, rowid ASC` 的第一家剩余服务商，
  无剩余则删除 `ai.defaultProviderId` 设置）、`setDefaultProvider(providerId)`（不存在
  NOT_FOUND；已停用抛 `INVALID_INPUT('已停用的服务商不能设为默认')`）、
  `setProviderEnabled(providerId, enabled)`（不存在 NOT_FOUND；停用当前默认抛
  `INVALID_INPUT('默认服务商不能停用，请先将其他服务商设为默认')`；更新 `enabled` 与
  `updated_at`）。`resolve` 遇到 `enabled !== 1` 的服务商在读取密钥前抛
  `AI_NOT_CONFIGURED('AI 服务商已停用，请启用或选择其它默认服务商')`。既有 `save` 行为不变：
  仍需重新输入 API Key、写入 SecretStore、upsert 行并把 `enabled` 置 1（保存可重新启用停用服务
  商）。视图仍只返回掩码，明文密钥不离开主进程。
- **IPC（70 → 80）**：新增 `ai:deleteProvider`、`ai:setDefaultProvider`（`{ providerId }` →
  `AiSettingsView`）、`ai:setProviderEnabled`（`{ providerId, enabled }` → `AiSettingsView`）、
  `cost:getPricing`（`void` → `ModelPriceView[]`）、`cost:savePrice`（`SaveModelPriceInput` →
  `ModelPriceView[]`）、`cost:deletePrice`（`{ model }` → `ModelPriceView[]`）、
  `budget:getGlobal`（`void` → `GlobalBudgetView`）、`budget:setGlobal`（`GlobalBudgetInput` →
  `GlobalBudgetView`）、`budget:getOverview`（`void` → `BudgetOverviewView`，需活动项目，否则
  `NO_ACTIVE_PROJECT`）、`budget:saveProject`（`{ monthlyLimit }` → 保存覆盖后刷新的
  `BudgetOverviewView`，需活动项目）。新增严格 Zod 输入/输出 schema（`ModelPriceViewSchema`、
  `SaveModelPriceInputSchema`（模型名 trim，价格 0–1e6）、`DeleteModelPriceInputSchema`、
  `AiProviderIdInputSchema`、`AiSetProviderEnabledInputSchema`、`GlobalBudgetViewSchema`、
  `GlobalBudgetInputSchema`（限额 null 或 0–1e9，enforcement 枚举）、
  `SaveProjectBudgetInputSchema`、`BudgetFeatureCostSchema`、`BudgetOverviewViewSchema`
  （`currency: 'CNY'`、`month` 匹配 `^\d{4}-(0[1-9]|1[0-2])$`））；格式非法在 IPC 层返回通用
  `INVALID_INPUT('输入参数无效')`。`apps/desktop/src/main/index.ts` 构造并传入 `PricingService`
  与 `BudgetService`。核心 `BUDGET_ENFORCEMENTS = ['warn','block']`、`APP_ERROR_CODES` 新增
  `BUDGET_EXCEEDED`。
- **界面**：`SettingsPage` 并行加载设置/价格/全局预算；新增“服务商列表”（名称、协议、
  Base URL、默认模型、`Key：<mask>`/`未保存 Key`、`默认`/`已停用` 徽标；编辑、设为默认、
  停用/启用、内联确认删除、新增服务商；默认/停用按钮按规则禁用；操作中禁用全部服务商按钮）、
  “价格档位”（列表、编辑回填、内联确认删除、新增/更新表单与本地校验，成功 `价格已保存`/
  `价格已删除`）与“全局预算”（月度限额、超预算处理 `提醒/阻断`、保存 `全局预算已保存`）
  区块，保留原服务商表单与测试连接/清除密钥流程。新增 `BudgetPage`（工作室左栏“成本”进入，
  App 视图 `budget`）：本月概览（项目/全局花费、有效预算、提醒/阻断模式、`预算内`/`已超出预算`/
  `已超出预算，新的 AI 调用将被阻止` 状态、未定价调用提示）、按功能花费列表与项目预算覆盖表单
  （留空跟随全局，成功 `项目预算已保存`）。`ChapterReviewPanel` 成本页显示 `估算花费 ¥x.xx` 与
  各功能行 CNY 金额；`formatCurrency` 统一 `¥` + 两位小数（无千分位，负数 `-¥x.xx`，非有限值
  `¥0.00`）；`lib/usageLabels.ts` 共享功能中文标签与 token 千分位格式。无新依赖、无 Tailwind。
- **M11 明确未实现 / M12+ 推迟**：自动模型路由（启发式/按复杂度）、按项目模型覆盖（全局按
  功能模型覆盖已在 M12 落地，见 §4.19；`project.ai_settings_json` 中 `budget` 之外仍为预留
  结构）；服务商故障切换/重试；调用前成本预估/Token 预算上限；多币种与汇率；超预算通知/图表/
  导出报表；价格档位预设或从服务商拉取价格；按服务商独立开关的预算；L1 审阅上下文 token 预算；
  字体子集化与版式设置；导入时 AI 抽取/Bible 生成（DOCX 手稿导入已在 M13 落地，见 §4.20）；
  备份锁定/置顶、独立后台
  定时备份、自动备份开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩
  算法；系列/多窗口；Bible/规划/锚点影响；LLM 语义影响与递归依赖传递闭包；批量收件箱动作与
  导出取消；自动 L2 触发；新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；
  故事医生批量/取消 UI 与回滚 diff 查看器；userData 路径迁移/清理。

### 4.19 M12 按功能模型路由实现说明

M12 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v3）：按功能模型覆盖存于
`library.db.app_settings` 键 `ai.featureModels`；AI 任务服务改为按每次调用的功能解析模型；
IPC 从 80 增至 82 个通道。

- **可路由功能**：核心枚举 `AI_ROUTING_FEATURES = ['blueprint', 'generation', 'extraction',
  'review_l1', 'review_l2', 'review_l3', 'impact', 'story_doctor'] as const`（顺序即展示/存储
  规范顺序）；类型 `AiRoutingFeature`。`plan`/`summary`/`import`/`other` 当前无 AI 任务，不在
  可路由列表。
- **存储与校验（`AiSettingsService`）**：`ai.featureModels` 为稀疏 JSON 对象，仅包含非空覆盖
  `{ feature: trimmedModel }`。`getFeatureModels()` 返回按枚举顺序的 8 行
  `AiFeatureModelView { feature, model: string | null }`；读取时忽略损坏 JSON、非对象、未知
  功能键、非字符串、trim 后为空或超过 100 字的条目，合法值 trim 后采用。`setFeatureModel(
  input: SetAiFeatureModelInput)`：非法功能抛 `INVALID_INPUT('AI 功能无效')`；`model === null`
  删除该功能覆盖，字符串 trim 后须 1–100 字否则抛
  `INVALID_INPUT('模型名称不能为空且不超过 100 字')`；以 `nowIso()` 写入 `updated_at` 并返回
  刷新后的 8 行列表（全空覆盖持久化为 `{}`）。`resolveForFeature(feature)` 取该功能覆盖作为
  `modelOverride` 调用既有 `resolve(undefined, override)`（无覆盖时回退服务商 `defaultModel`），
  保留服务商不存在/未配置 Key/已停用（`AI_NOT_CONFIGURED`）与默认服务商选择逻辑；显式
  `resolve(providerId?, modelOverride?)` 行为不变且不受覆盖影响。
- **任务调用映射**：`resolveAi` 依赖类型为 `(feature: AiRoutingFeature) => Promise<{ provider,
  model, providerId }>`。`BlueprintJobService` 的 `startIntake`/`startGenerate` → `blueprint`；
  `ChapterAnalysisJobService.startAnalyze` → `extraction`；`ChapterReviewJobService.startReview`
  → `review_l1`；`StoryDoctorJobService.startProposal` → `story_doctor`；
  `LongReviewJobService.startVolumeReview` → `review_l2`、`startBookReview` → `review_l3`。
  双用途任务分别解析：`ChapterJobService.startGenerate` 生成草稿前 `resolveAi('generation')`，
  草稿保存后在分析前 `resolveAi('extraction')`（分析与抽取用量行使用抽取模型/provider，草稿
  revision 的 `model` 元数据为生成模型）；`ImpactRepairJobService.startRepair` 修复前
  `resolveAi('impact')`，分析前 `resolveAi('extraction')`（修复草稿 `model` 为影响修复模型）。
  每次 `resolveAi` 返回值用于 provider 调用与 `usage_ledger` 的 `model`/`provider_id`，
  `cost_estimate` 按实际模型的价格档位由 `UsageRepository.record` 自动计算。IPC 运行时
  `resolveAi(feature)` = `deps.aiSettings.resolveForFeature(feature)` 后用 `guardAiProvider`
  包装 provider，预算守卫（§4.18）仍对每个功能调用先生效；被阻断时不调用 provider、不写用量行。
- **IPC 与界面**：新增 `ai:getFeatureModels`（`void` → `AiFeatureModelView[]`）与
  `ai:setFeatureModel`（`SetAiFeatureModelInput` → `AiFeatureModelView[]`）。核心 schema：
  `AiRoutingFeatureSchema = z.enum(AI_ROUTING_FEATURES)`、`AiFeatureModelViewSchema` 与
  `SetAiFeatureModelInputSchema`（`feature` 枚举、`model: z.string().trim().min(1).max(100)
  .nullable()`，`.strict()`）；非法输入在 IPC 层返回通用 `INVALID_INPUT('输入参数无效')`。
  `AiSettingsLike` 新增 `getFeatureModels`/`setFeatureModel`/`resolveForFeature`。`SettingsPage`
  并行加载设置、价格、全局预算、功能模型，新增“按功能模型覆盖”卡片：每行显示功能中文标签、
  `<功能>模型` 输入框（placeholder `留空使用默认模型`）、`生效模型：<row.model ?? 默认服务商
  defaultModel ?? 未配置>`、生效模型价格提示（找到价格档位时 `输入 ¥x / 百万 · 输出 ¥y / 百万`，
  有缓存输入价追加 ` · 缓存输入 ¥z / 百万`；未找到显示 `未配置价格档位`）；`保存` 本地校验
  `请输入模型名称` / `模型名称不能超过 100 字` 后调用 `ai:setFeatureModel`（成功 `功能模型已保存`）；
  `清除` 仅在存在覆盖时可用，调用 `model: null`（成功 `已恢复默认模型`）；API 失败在共享告警中
  显示 `操作失败` + `保存模型失败：<msg>` / `清除模型失败：<msg>`；请求进行中禁用整组功能行输入与
  按钮，该行保存按钮显示 `保存中…`。
- **M12 明确未实现 / M13+ 推迟**：自动模型路由（按复杂度/成本启发式）、服务商级故障切换/重试/
  降级、按功能选择不同服务商、按项目模型覆盖（已在 M15 落地，见 §4.22）、
  L1 审阅上下文 token 预算、调用前成本预估与 Token 上限、多币种/汇率、价格预设/自动拉取、成本
  告警/报表；导入时 AI 抽取/Bible 生成/DOCX 手稿转换；备份锁定/置顶、独立后台定时备份、自动备份
  开关与每 K 天保留策略；预恢复自动快照与恢复审计；ZIP 加密/分卷/其它压缩算法；系列/多窗口；
  Bible/规划/锚点影响；LLM 语义影响与递归依赖闭包；批量收件箱动作与导出取消；自动 L2 触发；
  新实体抽取、实体合并与实体进展线；评测 harness；规划/锚点编辑；故事医生批量/取消 UI 与回滚
  diff 查看器；userData 路径迁移/清理；字体子集化与版式设置；PDF 加密等。

### 4.20 M13 DOCX 手稿导入实现说明

M13 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v3）、不新增依赖，IPC 保持 82 个
通道（复用 `projects:previewManuscript`/`projects:importManuscript`）；仅扩展手稿导入来源格式。

- **转换器（`packages/server/src/services/docxManuscript.ts`）**：导出
  `DOCX_INVALID_MESSAGE = 'DOCX 手稿无效'`、`DOCX_ZIP_LIMITS`（`maxEntries: 1000`、
  `maxEntryUncompressedBytes: 32 MB`、`maxTotalUncompressedBytes: 64 MB`）与纯函数
  `convertDocxToManuscriptText(archive: Buffer): string`。使用严格 `readZip(archive, DOCX_ZIP_LIMITS)`
  读取 `.docx`；任何 ZIP 读取/校验错误（非 ZIP/损坏/加密/路径不安全/重复条目/超限等）统一抛
  `AppError('INVALID_INPUT', 'DOCX 手稿无效')`。只接受精确路径 `word/document.xml`；以
  `TextDecoder('utf-8', { fatal: true })` 解码（解码失败同文案），去除开头 BOM。XML 扫描要求
  合法配对与闭合标签、`<!--…-->`/`<?…?>`/`<!…>`/`<![CDATA[…]]>` 正确终止、`w:document` 与
  `w:body` 均出现，否则抛 `DOCX 手稿无效`；属性引号内的 `>` 不结束标签。文本提取只收集最外层
  `w:p` 中的 `w:t`（嵌套段落忽略），跳过 `w:del`、`w:instrText`、`w:txbxContent`、`mc:Fallback`
  容器；`w:tab` 追加 `\t`，`w:br`/`w:cr` 追加 `\n`；文本与属性值解码 XML 实体
  （`&amp;`/`&lt;`/`&gt;`/`&quot;`/`&apos;`、十进制 `&#N;`、十六进制 `&#xH;`，仅合法 Unicode 码点
  且非代理区；其余保留原文）；CDATA 按字面追加。段落文本 trim 后为空则忽略；标题判定优先取段落
  `w:outlineLvl` 0–2 → 1–3 级，否则 `w:pStyle` 匹配 `^(?:heading|标题)\s*([1-9])$`（大小写不敏感，
  仅 1–3 级有效）或纯数字样式 id `1`/`2`/`3`；标题段落把空白折叠为单空格并输出 `#`×级别 + 空格 +
  标题；正文段落保留内部换行/制表符；段落以空行（`\n\n`）连接。合法但无文本的 DOCX 返回 `''`。
- **解析器（`manuscriptParser.ts`）**：`ParseManuscriptFile['kind']` 为
  `'markdown' | 'text' | 'docx'`；`SUPPORTED_EXTENSIONS` 含 `.docx`，`baseNameWithoutExtension`
  同样剥离大小写不敏感的 `.docx` 建议标题后缀。`docx` 类型的标题行匹配为 Markdown ATX 标题
  （`#`–`###`）与中文文本章节标题（与 `text` 相同的 `TEXT_HEADING`）的并集；前言/无标题/空章节
  规则与既有解析器一致。
- **导入服务（`manuscriptImportService.ts`）**：`SUPPORTED_EXTENSIONS` 增加 `.docx`；
  `manuscriptKindFor` 将 `.docx` 映射为 `'docx'`；`readManuscriptContent` 对 `docx` 读取 Buffer 并
  调用 `convertDocxToManuscriptText`，对 Markdown/纯文本保持严格 UTF-8 解码与既有错误
  `手稿文件不是有效的 UTF-8 编码`。单文件与平铺文件夹（按文件名 zh-CN 排序，忽略子目录与其它
  扩展名，支持混合格式）均通过同一路径读取；无受支持文件/不支持的扩展名统一返回
  `INVALID_INPUT('只支持 Markdown、纯文本或 DOCX 手稿')`。转换与解析发生在创建项目之前；损坏
  DOCX 返回 `DOCX 手稿无效`，空 DOCX 交回 `手稿内容为空`；导入流程（最小批准蓝图、canon 章节、
  确定性 200 字摘要、失败清理、不调用 AI/不写事实与用量）不变。
- **选择器与界面**：Electron `app:pickPath` 的 `kind: 'file'` 手稿过滤器扩展为
  `['md', 'markdown', 'txt', 'docx']`；导入页手稿提示为 `支持 Markdown、纯文本或 DOCX 手稿；
  选择文件夹时会按文件名顺序解析其中的章节文件。`，路径占位符为
  `例如：D:/手稿/第一卷.md 或 D:/手稿/第一卷.docx`。无新 IPC 通道、无核心契约变更。
- **M13 明确未实现 / M14+ 推迟**：仅支持 `.docx`（OOXML WordprocessingML），不支持 `.doc`/
  `.rtf`/`.odt`/`.wps`/`.docm`；不保留富文本样式、图片、超链接、批注、修订历史、页眉页脚、
  脚注尾注、表格结构、自动编号/项目符号（编号文本不在 `w:t` 中会丢失）；DOCX 中每个标题样式/
  大纲级别段落与正文中恰以 `第N章` 开头的段落都会切章；不提取内嵌图片到项目资产；导入时 AI
  抽取（实体/事实/摘要候选）、Bible 生成仍推迟；以及 §4.19 中其余 M14+ 推迟项（自动模型路由、
  服务商故障切换、按项目模型覆盖、L1 token 预算、调用前成本预估、多币种、告警报表、字体子集化
  与版式设置、备份锁定/定时备份、ZIP 加密、系列/多窗口、Bible/规划/锚点影响、LLM 语义影响、
  批量收件箱动作、自动 L2、实体进展线、评测 harness、规划/锚点编辑、故事医生批量 UI、userData
  迁移清理等）。

### 4.21 M14 审阅收件箱批量驳回实现说明

M14 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v3）、不新增依赖，IPC 从 82 增至
83 个通道；批量驳回复用既有 `review_issues` 行的 `status`/`resolution_reason`/`updated_at`。

- **核心契约**：`DismissInboxManyInput { issueIds: string[]; reason: string }`；
  `DismissInboxManyInputSchema` 为严格对象：`issueIds: z.array(z.string().min(1)).min(1).max(500)`、
  `reason: z.string().max(1000)`（不 trim，以便服务层空理由文案透出）；IPC 通道
  `reviewsInboxDismissMany: 'reviews:inboxDismissMany'` → `IpcMethod<DismissInboxManyInput,
  ReviewInboxView>`。非法载荷（空数组、>500 个 ID、空 ID、超长理由、缺字段/多余字段、非数组等）
  在 IPC 层返回通用 `INVALID_INPUT('输入参数无效')`。
- **仓库（`ReviewInboxRepository.dismissIssues(issueIds, reason)`）**：在 `db.transaction` 内逐个
  更新 `review_issues`：`status='dismissed'`、`resolution_reason=reason`、`updated_at=nowIso()`；
  单条 `dismissIssue` 保持原有单行更新实现与行为。
- **服务（`LongReviewService.dismissIssues(issueIds, reason)`）**：`reason.trim()` 为空 →
  `INVALID_INPUT('驳回理由不能为空')`；对 `issueIds` 按首次出现顺序去重，结果为空 →
  `INVALID_INPUT('请选择要驳回的问题')`；对每个唯一 ID 在写入前依次校验：`getIssue` 为 null →
  `NOT_FOUND('问题不存在')`，`status !== 'open'` → `INVALID_INPUT('只能驳回未处理的问题')`，
  `layer === 'L0' && severity === 'blocker'` → `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为
  例外')`；任一校验失败均不写入任何行（全有或全无）。全部通过后调用仓库 `dismissIssues(uniqueIds,
  trimmed)` 并返回 `getInbox()`。既有单条 `dismissIssue` 行为与错误文案不变。
- **IPC handler**：`reviews:inboxDismissMany` 使用 `DismissInboxManyInputSchema` 与
  `ReviewInboxViewSchema`，调用当前项目 runtime 的 `longReviews.dismissIssues(input.issueIds,
  input.reason)`；无活动项目时由 runtime 构建抛 `NO_ACTIVE_PROJECT`（既有机制）。UI 客户端
  `UiApi.reviews.inboxDismissMany` 与 `mockApi` 默认实现同步。
- **界面（`ReviewInboxPage`）**：仅 `status === 'open'` 且非 L0 硬冲突的问题卡片头部渲染复选框
  （`aria-label="选择问题：<标题>"`）；当当前筛选结果包含可驳回问题或已选集合非空时在筛选区下方
  渲染 `role="group" aria-label="批量驳回"` 操作条：`全选可驳回问题` 复选框（仅勾选/取消当前
  `filteredIssues` 中的可驳回问题；无候选时禁用；仅当全部候选已选时为选中态）、`已选 N 项`
  计数、`批量驳回原因` 输入框、`批量驳回` 按钮（批量中显示 `批量驳回中…`）。空/全空白理由点击
  显示 `请填写批量驳回原因。`（role status）且不调用 API；成功（`api.reviews.inboxDismissMany`
  返回刷新后的 `ReviewInboxView`）采纳收件箱、清空选择与理由并显示 `已批量驳回 N 个问题`
  （N 为提交的选择数，role status）；失败显示 `role="alert"` 告警（`<strong>批量驳回失败</strong>`
  + 错误信息）并保留选择与理由。批量请求进行中禁用批量操作条控件、所有问题复选框与单条驳回控件；
  单条驳回进行中禁用批量操作条控件。切换层级/状态/严重度筛选清空选择与批量提示/错误/成功信息；
  单条驳回成功、任务完成刷新收件箱等采纳新收件箱的路径按新收件箱中仍可驳回的 ID 裁剪已选集合。
  新增 `.reviews-bulk*` 与 `.reviews-issue-select` 样式，复用既有设计 token。
- **M14 明确未实现 / M15+ 推迟**：仅支持批量“驳回”单一动作（批量标为例外/修复/转候选/批量撤销
  未实现）；共享同一驳回理由；单次最多 500 项；选择为页面本地状态（刷新/重进清空）；无并发乐观锁
  （单进程单写约束下后写覆盖）；以及 §4.20 中其余 M15+ 推迟项（导入时 AI 抽取/Bible 生成、DOCX
  富文本/图片与旧版 .doc 转换、自动模型路由、故障切换、按项目模型覆盖、L1 token 预算、调用前
  成本预估、多币种、告警报表、字体子集化与版式设置、备份锁定/定时备份、ZIP 加密、系列/多窗口、
  Bible/规划/锚点影响、LLM 语义影响、导出取消、自动 L2、实体进展线、评测 harness、规划/锚点编辑、
  故事医生批量 UI、userData 迁移清理等）。

### 4.22 M15 项目级按功能模型覆盖实现说明

M15 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v3）、不新增依赖，IPC 从 83 增至
85 个通道；项目级覆盖复用 `project.ai_settings_json` 中 M11 预留的 `modelOverrides` 键，与项目
`budget` 共存。

- **核心契约**：`ProjectFeatureModelView { feature: AiRoutingFeature; globalModel: string | null;
  projectModel: string | null }`；`ProjectFeatureModelViewSchema` 为严格对象（`feature` 使用
  `AiRoutingFeatureSchema`，`globalModel`/`projectModel` 为 `z.string().trim().min(1).max(100)
  .nullable()`）；输入复用 `SetAiFeatureModelInput`/`SetAiFeatureModelInputSchema`。IPC 新增
  `aiGetProjectFeatureModels: 'ai:getProjectFeatureModels'`（`void` → `ProjectFeatureModelView[]`）
  与 `aiSetProjectFeatureModel: 'ai:setProjectFeatureModel'`（`SetAiFeatureModelInput` →
  `ProjectFeatureModelView[]`）。
- **存储与解析（`AiSettingsService`）**：`project.ai_settings_json` 中 `modelOverrides` 为稀疏
  `{ feature: trimmedModel }` JSON 对象；读取时损坏 JSON/非对象/`modelOverrides` 非对象/未知功能
  键/空白或超长值均视为未设置，合法值 trim 后采用；`budget` 等其它键在写入时合并保留。
  `getProjectFeatureModels(projectDb)` 返回按 `AI_ROUTING_FEATURES` 顺序的 8 行，组合全局
  `ai.featureModels`（`globalModel`）与项目 `modelOverrides`（`projectModel`）；项目行缺失时
  `projectModel` 全为 null。`setProjectFeatureModel(projectDb, input)` 与全局 `setFeatureModel`
  使用同一校验：非法功能 → `INVALID_INPUT('AI 功能无效')`，`model` 为 `null` 清除，字符串 trim 后
  须 1–100 字否则 → `INVALID_INPUT('模型名称不能为空且不超过 100 字')`，失败不改动项目设置；成功
  时若覆盖非空写入 `modelOverrides`，全空删除 `modelOverrides` 键，执行
  `UPDATE project SET ai_settings_json = ?, updated_at = nowIso()` 并返回刷新后列表。项目行不存在
  时 UPDATE 无效果、返回的 `projectModel` 仍为 null。`resolveForFeature(feature, projectDb?)` 取
  `项目覆盖 ?? 全局覆盖 ?? undefined` 作为 `modelOverride` 调用既有 `resolve(undefined, override)`
  （最终回退服务商 `defaultModel`）；未传 `projectDb` 时保持 M12 全局行为；显式
  `resolve(providerId?, modelOverride?)` 不受影响；服务商不存在/无 Key/已停用错误路径不变。
- **IPC 与运行时**：`AiSettingsLike` 新增 `getProjectFeatureModels(projectDb)`、
  `setProjectFeatureModel(projectDb, input)` 与 `resolveForFeature(feature, projectDb?)`；IPC
  handler `ai:getProjectFeatureModels`/`ai:setProjectFeatureModel` 通过 `requireActiveProject()` 取得
  活动项目数据库（无活动项目返回 `NO_ACTIVE_PROJECT`），非法输入返回通用
  `INVALID_INPUT('输入参数无效')`。项目 runtime 的 `resolveAi(feature)` 调用
  `deps.aiSettings.resolveForFeature(feature, active.db)` 后用 `guardAiProvider` 包装，故路由与
  M11 预算守卫继续组合；全部 7 个 AI 任务服务保持按调用功能解析。
- **界面（`BudgetPage`）**：并行加载 `budget.getOverview`、`ai.getProjectFeatureModels`、
  `ai.getSettings` 与 `cost.getPricing`（任一失败沿用 `成本载入失败` 重试）；新增“项目模型覆盖”
  卡片（提示 `项目覆盖优先于全局按功能覆盖与服务商默认模型；清除后回退到全局/默认模型。`）：
  每行功能中文标签、输入框标签 `<功能>项目模型`（placeholder `留空跟随全局/默认模型`）、
  `全局模型：<globalModel ?? 未设置>`、`生效模型：<projectModel ?? globalModel ?? 默认服务商
  defaultModel ?? 未配置>`、生效模型的价格档位提示（`输入 ¥x / 百万 · 输出 ¥y / 百万`，有缓存
  输入价追加 ` · 缓存输入 ¥z / 百万`；无价格档位为 `未配置价格档位`；无生效模型时不显示价格行）、
  `保存`/`清除` 按钮（无项目覆盖时清除禁用；请求进行中所有行输入与按钮禁用，该行保存按钮显示
  `保存中…`）。本地校验 `请输入模型名称` / `模型名称不能超过 100 字`；保存调用
  `ai:setProjectFeatureModel`（成功 `项目模型已保存`），清除调用 `model: null`（成功
  `已恢复全局/默认模型`）；API 失败显示 `操作失败` 告警（`保存模型失败：<msg>` /
  `清除模型失败：<msg>`）。既有月度概览、按功能花费与项目预算覆盖卡片及其文案保持不变；UI
  `api.ts`/`mockApi` 新增项目方法、`makeProjectFeatureModelView`/`makeProjectFeatureModelList`
  工厂与默认实现。
- **M15 明确未实现 / M16+ 推迟**：按项目选择不同服务商、按功能选择不同服务商、自动模型路由
  （启发式/按复杂度）、服务商级故障切换/重试/降级、L1 审阅上下文 token 预算、调用前成本预估与
  Token 上限、多币种/汇率、价格档位预设/自动拉取、服务商级独立预算/多级预算与告警、成本报表/
  图表导出；以及 §4.21 中其余 M16+ 推迟项（批量收件箱例外/修复/转候选与撤销、导入时 AI 抽取/
  Bible 生成、DOCX 富文本/图片与旧版转换、字体子集化与版式设置、备份锁定/定时备份、ZIP 加密、
  系列/多窗口、Bible/规划/锚点影响、LLM 语义影响、导出取消、自动 L2、实体进展线、评测 harness、
  规划/锚点编辑、故事医生批量 UI、userData 迁移清理等）。

### 4.23 M16 蓝图内联编辑补全（界面层）

M16 为纯界面里程碑：不新增表、不改变 schema（`project.db` v8、`library.db` v3）、不新增依赖、
不修改 core/server/IPC（保持 85 个通道）；复用既有 `blueprint:updateEntity`（`{ id, patch: { name?,
summary? } }` → `BlueprintView`）、`blueprint:updateBibleEntry`（`{ id, patch: { title?, content? } }`）
与 `blueprint:updatePlanItem`（`{ id, patch: { title?, summary? } }`，章节已开始生成时服务端返回
`INVALID_INPUT('章节已开始生成，不能直接修改规划')`）。

- **组件（`packages/ui/src/components/`）**：`CharacterRow`、`BibleRow`、`PlanTree` 从只读卡片/占位
  按钮改为带内联编辑表单（沿用 `AnchorRow` 的编辑模式与 `.anchor-edit`/`.anchor-field` 样式类）：
  - `CharacterRow` 新增必填 props `disabled`、`busy`、`onSave(entityId, { name, summary }) =>
    Promise<boolean>`；表单标签 `名称`/`摘要`，空名称字段错误 `实体名称不能为空`，标题 `编辑实体`，
    按钮 `保存`/`取消`，Esc 取消，编辑按钮 `aria-label="编辑实体：<名称>"`。
  - `BibleRow` 新增 `disabled`、`busy`、`onSave(entryId, { title, content })`；表单标签 `标题`/`内容`，
    空标题错误 `设定标题不能为空`，标题 `编辑设定`，编辑按钮 `aria-label="编辑设定：<标题>"`。
  - `PlanTree` props 扩展为 `{ items, disabled?: boolean; busy?: boolean; onSave?(itemId,
    { title, summary }): Promise<boolean> }`，递归节点共享 props；表单标签 `标题`/`摘要`，空标题
    错误 `规划标题不能为空`，标题 `编辑规划`，编辑按钮 `aria-label="编辑规划：<标题>"`；`onSave`
    缺失时编辑按钮禁用。所有组件在 `disabled` 变为 true 时自动关闭已打开表单；保存提交 trim 后
    字段，`onSave` 返回 `true` 才关闭表单，`false` 保留表单与输入；保存中输入/按钮禁用。
- **页面（`BlueprintPage`）**：新增 `saveEntity`/`saveBibleEntry`/`savePlanItem`，在
  `view === null || view.approved || busy` 时直接返回 false；`pending` 使用 `entity-edit:<id>`/
  `bible-edit:<id>`/`plan-edit:<id>` 串行互斥；成功采纳返回的 `BlueprintView`，失败在既有操作告警
  中显示 `保存实体失败：<msg>` / `保存设定失败：<msg>` / `保存规划失败：<msg>`。渲染时将
  `disabled={view.approved}`、`busy` 与对应 `onSave` 传给三类行/树；分块“重新生成（M2）”占位按钮
  保持禁用；既有锚点批准/编辑行为不变。
- **锁定与限制**：批准后的编辑锁定仅在界面层（与锚点一致），服务端 update 通道未校验蓝图批准
  状态，直接 IPC 调用仍可修改；实体不可改类型/别名/状态，Bible 不可改 `kind`/关联实体，规划项不可
  增删/重排/编辑 beats 与状态；一句话核心与故事契约仍只读；编辑仅更新 `updated_at`，无编辑历史、
  无乐观并发（页面内 `busy` 互斥，后写覆盖）；无分块重新生成与规划/锚点/Bible 变更影响/提案流程；
  无批量编辑。
- **M17+ 推迟**：规划结构编辑（增删节点、重排、beats/状态）、规划/锚点/Bible 变更影响与提案、分块
  重新生成、实体类型/别名编辑与合并；以及 §4.22 中其余 M17+ 推迟项（自动模型路由、故障切换、
  按功能/按项目选择不同服务商、L1 token 预算、调用前成本预估、多币种、告警报表、字体子集化与
  版式设置、备份锁定/定时备份、ZIP 加密、系列/多窗口、Bible/规划/锚点影响、LLM 语义影响、批量
  收件箱例外、导出取消、自动 L2、实体进展线、评测 harness、故事医生批量 UI、userData 迁移清理等）。

### 4.24 M17 故事医生取消与版本差异查看（界面层）

M17 为纯界面里程碑：不新增表、不改变 schema（`project.db` v8、`library.db` v3）、不新增依赖、
不修改 core/server/IPC（保持 85 个通道），不新增持久化字段。

- **逐行差异工具（`packages/ui/src/lib/textDiff.ts`）**：导出 `DiffLineKind = 'same' | 'added' |
  'removed'`、`DiffLine { kind, text, oldLineNo: number | null, newLineNo: number | null }` 与
  `diffLines(oldText, newText): DiffLine[]`。输入先规范化 `\r\n`/`\r` 为 `\n`；空串拆为零行（`''`
  → `[]`），非空按 `\n` 拆分并保留空行；先裁剪公共前缀/后缀，再对中间段执行 Myers 最短编辑脚本；
  `same` 行同时带 `oldLineNo`/`newLineNo`，`removed`（旧侧）仅带 `oldLineNo`，`added`（新侧）仅带
  `newLineNo`；替换显示为 `removed` 后接 `added`；输出确定。
- **故事医生取消（`StoryDoctorPage`）**：新增 `cancelling`/`cancelError` 状态；当 `jobId !== null`
  且提案任务存活时在 `.doctor-form-actions` 显示 `取消生成` 按钮（请求中禁用并显示 `取消中…`）。
  点击调用既有 `jobs:cancel`（`{ jobId }` → `JobRecord`）：返回 `cancelled` 时标记该 job 已处理、
  清空 `jobId`、显示 `提案生成已取消。` 并重新启用表单；返回 `error` 时显示任务错误；返回 `done`
  时进入完成流程；其它状态刷新任务由轮询继续处理；调用抛错时设置 `cancelError`，在告警区显示
  `无法取消生成` + 原因并保留任务可再次取消。提交新提案时清空取消相关状态。
- **版本差异查看器（`ChapterPage`）**：新增 `diffRevisionId: string | null` 状态，在切换章节的
  重置副作用与 `loadRevisions` 开始处清空（回滚、定稿、版本指纹变化触发的重载都会收起差异）。
  版本历史中每个 `!isCurrent` 且当前版本正文可用的条目显示 `查看差异`/`收起差异` 切换按钮
  （`aria-expanded`，`rollbackBusy` 时禁用；当前版本无按钮）；展开后在该条目内渲染
  `<div className="editor-history-diff" role="region" aria-label="版本差异：第 N 版">`，包含
  `版本差异（当前版本 → 第 N 版）`、`+a 行 / -r 行` 汇总与 `aria-label="差异行"` 的 `<ul>`；每行
  `className="editor-history-diff-line editor-history-diff-<kind>"`，符号列 `-`（当前版本存在而被
  删除的行）/`+`（历史版本新增的行）/空格（未变行）加正文文本（空行渲染为空格占位）；
  `added === 0 && removed === 0` 时改显示 `两个版本内容相同。` 且不渲染行列表。差异按
  `diffLines(当前版本正文,
  历史版本正文)` 计算，即旧侧 = 当前保存版本、新侧 = 所选历史版本；打开另一条目的差异替换当前
  展开项，再次点击当前条目收起。
- **样式（`packages/ui/src/styles/app.css`）**：新增 `.editor-history-diff`、`-title`、`-summary`、
  `-empty`、`-lines`、`-line`、`-same`（透明/弱化）、`-added`（`--tone-ok-*`）、`-removed`
  （`--tone-danger-*`）、`-sign`、`-text`（等宽、保留空白、可换行）。
- **限制**：差异为逐行纯文本（无词内高亮、无相同区段折叠、不显示行号）；固定方向为当前版本 →
  历史版本，不支持任意两历史版本互比；故事医生批量动作（批量应用/拒绝/取消）仍推迟。
- **M18+ 推迟**：故事医生批量动作、评测 harness、规划结构编辑与影响、自动模型路由/故障切换/L1
  token 预算/调用前成本预估、字体子集化与版式设置、导入时 AI 抽取、独立后台定时备份与恢复审计、
  系列/多窗口、LLM 语义影响、批量收件箱其它动作、导出取消、自动 L2、userData 迁移清理等（同
  §4.23 M17+ 列表中未在 M17 落地者；备份锁定与预恢复自动快照已在 M18 落地，见 §4.25）。

### 4.25 M18 备份锁定与恢复前自动快照

M18 涉及 `library.db` v3 → v4 迁移，不改变 `project.db`（保持 v8）、不新增依赖，IPC 85 → 86。

- **迁移（`packages/server/src/db/migrations/library/004_backup_pin_pre_restore.sql`）**：原地重建
  `backups`（SQLite 无法修改 CHECK 约束）：列 `id`、`project_id`（NOT NULL，FK `projects(id)
  ON DELETE CASCADE`）、`path`、`reason`（NOT NULL，CHECK `auto_open`/`auto_close`/`daily`/
  `manual`/`pre_migration`/`pre_restore`）、`schema_version`、`size_bytes`、`created_at`、
  `pinned`（`INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))`）；既有行全部保留且
  `pinned = 0`；`backups` 无索引。Drizzle `librarySchema.backups` 同步新增 `pinned` 列。
- **枚举/契约（core）**：`BACKUP_REASONS` 追加 `'pre_restore'`；`BackupView` 新增 `pinned:
  boolean`；新增 `SetBackupPinnedInput { backupId: string; pinned: boolean }` 与严格 schema
  `SetBackupPinnedInputSchema`（`backupId: z.string().min(1)`、`pinned: z.boolean()`）；新增通道
  `backups:setPinned`（`SetBackupPinnedInput` → `BackupListView`）。`backupProjectDatabase` 新增
  备份时 `pinned` 使用列默认值 0。
- **仓储/注册表（`ProjectRegistry`）**：
  - `BackupDbRow`/`toBackupView` 映射 `pinned = row.pinned === 1`。
  - `setBackupPinned(backupId, pinned)`：未知 id → `NOT_FOUND('备份不存在')`；已存在则
    `UPDATE backups SET pinned = ? WHERE id = ?`（1/0）。
  - `pruneBackups(projectId)`：仅对 `pinned = 0` 的行按 `created_at DESC, rowid DESC` 应用保留数量
    并删除更旧行与文件；锁定行永不自动清理且不计入保留数量；返回删除的未锁定行数。
  - `deleteBackup` 不区分是否锁定（手动删除锁定备份会同时删除文件与行）。
  - `restoreBackup(backupId)`：在目标备份校验通过（临时副本打开、迁移、`project.id` 匹配）之后、
    关闭/替换活动数据库之前调用 `backupProjectDatabase(folderPath, 'pre_restore', { library,
    projectId, now })` 并 `pruneBackups(projectId)`；快照创建失败抛
    `AppError('INTERNAL', '恢复前自动备份失败，已取消恢复', error)`，不进入替换流程；校验阶段失败
    （损坏/版本过新/项目不匹配/文件缺失/项目不存在/备份不存在）不创建快照。恢复成功后可继续恢复
    新生成的 `pre_restore` 备份以撤销本次恢复。
- **IPC（`backups:setPinned`）**：要求活动项目（否则 `NO_ACTIVE_PROJECT`）；备份必须属于活动项目
  （否则 `NOT_FOUND('备份不存在')`）；非法载荷 → `INVALID_INPUT('输入参数无效')`；成功调用
  `registry.setBackupPinned` 后返回刷新后的 `BackupListView`。
- **界面（`BackupPage`）**：`REASON_LABELS.pre_restore = '恢复前备份'`；锁定行显示 `已锁定`
  Badge（tone ok）；每条备份提供 `锁定`/`解锁` 按钮（`aria-pressed={backup.pinned}`），在任一
  行操作进行中禁用，或在文件缺失且未锁定时禁用；点击调用
  `api.backups.setPinned({ backupId, pinned: !backup.pinned })` 并采纳返回列表，成功提示
  `已锁定备份` / `已取消锁定备份`，失败在列表操作告警区显示 `操作失败` + 错误信息。恢复确认
  文案为 `确认恢复到此备份？当前项目数据会被覆盖，恢复前会自动创建一份备份。`；保留策略与
  列表提示说明锁定备份不计入保留数量且不会被自动清理。`REASON_LABELS` 覆盖全部六种原因。
- **限制**：锁定仅防自动保留清理（不阻止手动删除/恢复、不额外复制文件，随项目文件夹移动）；
  `pre_restore` 快照与普通备份共用保留数量，保留数量过小时可能被后续创建清理；源 `project.db`
  缺失/损坏或磁盘不可写会导致恢复被中止；不提供恢复审计日志、后台定时备份、自动备份开关、K 天
  保留策略或备份备注/重命名。
- **M19+ 推迟**：独立后台定时备份、自动备份开关与每 K 天保留策略、恢复审计；其余同 §4.24 中
  未在 M18 落地者（服务商级 AI 自动重试已在 M19 落地，见 §4.26；跨服务商故障切换仍推迟）。

### 4.26 M19 AI 调用自动重试

M19 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v4）、不新增依赖，IPC 86 → 88。

- **策略存储（`library.db.app_settings`）**：键 `ai.retryPolicy`，值为 JSON `{"maxRetries":N}`（N 为
  0–5 的整数，默认 0 = 不重试）。`AiSettingsService.getRetryPolicy()` 读取并在缺失/损坏/越界时回退
  `{ maxRetries: 0 }`；`setRetryPolicy(input)` 校验整数 0–5（否则
  `INVALID_INPUT('重试次数必须是 0 到 5 之间的整数')`）并按标准 upsert 写入（更新 `updated_at`）；
  `getMaxRetries()` 返回当前次数的同步便捷方法（运行时每次调用读取）。
- **重试模块（`packages/server/src/ai/retry.ts`）**：常量 `RETRY_POLICY_SETTING_KEY='ai.retryPolicy'`、
  `MAX_AI_RETRIES=5`、`RETRY_MAX_RETRIES_INVALID_MESSAGE`、`DEFAULT_RETRY_BASE_DELAY_MS=500`。
  `isRetryableAiError(error)`：`AppError` 且 code 为 `AI_HTTP_TIMEOUT`，或 code 为 `INTERNAL` 且
  message 匹配 `/（HTTP (429|5\d\d)）/`。`retryAiProvider(provider, getMaxRetries, { sleep?,
  baseDelayMs? })`：每次 `generateObject` 读取 `getMaxRetries()` 并夹取为 0–5 整数；尝试前若
  `req.signal?.aborted` 抛 `AI_CANCELLED('AI 请求已取消')`；失败为可重试且仍有剩余次数时等待
  `baseDelayMs × 2^attempt`（默认 500/1000/2000/4000/8000ms；等待期间监听 abort 立即抛
  `AI_CANCELLED`）后重试；不可重试或耗尽时原样抛出最后一次错误；`testConnection` 直接透传。
- **运行时（`handlers.ts`）**：活动项目 runtime 的 `resolveAi(feature)` 解析 provider/model 后，
  先 `guardAiProvider`（每次尝试前重新检查月度预算），再 `retryAiProvider(..., () =>
  deps.aiSettings.getMaxRetries())`；7 个 AI 任务服务全部经过该包装；`structured.ts` 的无效输出
  修复重试不变。
- **IPC**：`ai:getRetryPolicy`（void → `AiRetryPolicyView { maxRetries }`）、`ai:setRetryPolicy`
  （`SetAiRetryPolicyInput { maxRetries }` → `AiRetryPolicyView`）；严格 schema
  `z.number().int().min(0).max(5)`；非法载荷返回 `INVALID_INPUT('输入参数无效')`。两个通道都不依赖
  活动项目。
- **界面（`SettingsPage`）**：与其他设置并行载入重试策略；新增“AI 调用重试”卡片，标签
  `失败重试次数`（初始值为当前策略、`inputMode="numeric"`）、按钮 `保存重试策略`（保存中
  `保存中…`）；本地校验 `^\d+$` 且 0–5，否则在共享告警区显示 `保存失败` +
  `请输入 0 到 5 之间的整数` 且不调用 API；成功采纳返回策略、同步输入并提示 `重试策略已保存`；
  API 失败显示 `保存失败` + 原因。
- **限制**：仅重试超时/HTTP 429/HTTP 5xx；不解析 `Retry-After`、无抖动；不跨服务商切换（同服务商
  同模型重试）；无按功能/按任务策略；无重试统计/审计；无活动项目也可配置；首次已被服务端计费的
  超时重试可能重复计费；取消不中断进行中的 HTTP 请求。
- **M20+ 推迟**：跨服务商故障切换/降级、按功能重试策略、`Retry-After`/抖动、重试指标；其余同
  §4.25 的 M19+ 列表中未在 M19 落地者（自动备份开关已在 M20 落地，见 §4.27）。

### 4.27 M20 自动备份开关

M20 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v4）、不新增依赖，IPC 88 → 90。

- **存储（`library.db.app_settings`）**：键 `backup.autoEnabled`，值为 JSON 布尔（默认开启）。
  `ProjectRegistry.getBackupAutoBackup()`：缺失、非布尔、损坏 JSON 均回退 `true`；
  `setBackupAutoBackup(enabled)`：`typeof enabled !== 'boolean'` 抛
  `INVALID_INPUT('自动备份设置无效')`，否则标准 upsert 写入 JSON 布尔并更新 `updated_at`，
  返回 `enabled`。
- **门禁**：`openProject(projectId, autoBackup=true)` 中仅当 `getBackupAutoBackup()` 为真才创建
  `daily`（当日首份且无当日 daily 时）或 `auto_open`；旧 schema 项目的 `pre_migration` 严格备份
  始终执行（开关关闭时迁移后也不创建当日 `daily`）；`closeActive(true)` 仅当开关为真才创建
  `auto_close`；`closeActive(false)`、`openProject(..., false)`（内部恢复流程）本就跳过；手动
  `backup()`、`restoreBackup()` 的 `pre_restore` 快照、`pruneBackups` 与锁定规则不受影响。
- **IPC**：`backups:getAutoBackup`（void → `BackupAutoBackupView { autoBackup: boolean }`）、
  `backups:setAutoBackup`（`SetBackupAutoBackupInput { autoBackup: boolean }` → 视图）；严格布尔
  schema，非法载荷 `INVALID_INPUT('输入参数无效')`；两个通道均要求活动项目
  （`NO_ACTIVE_PROJECT`）。
- **界面（`BackupPage`）**：初始载入与 `backups.list` 并行调用 `getAutoBackup`；“备份与恢复”卡片
  新增复选框 `启用自动备份`（`checked` 绑定本地状态，任一操作进行中禁用，变更时清除该区块的
  成功/错误提示）、说明文案（手动备份、迁移前备份与恢复前备份不受影响）、按钮
  `保存自动备份设置`/`保存中…`（保存中纳入 `anyBusy`，其余操作按钮随之禁用）、成功提示
  `自动备份设置已保存`、失败告警 `保存失败` + 原因（保留用户选择以便重试）。
- **限制**：库级全局开关、不按项目覆盖；不删除已存在的自动备份；不提供后台定时备份、K 天保留、
  恢复审计或时间窗口；开关在下一次打开/关闭时生效。
- **M21+ 推迟**：独立于打开的后台定时备份、按项目覆盖开关、每 K 天保留策略、恢复审计；其余同
  §4.26 的 M20+ 列表中未在 M20 落地者（L1 审阅上下文 token 预算已在 M21 落地，见 §4.28）。

### 4.28 M21 L1 审阅上下文 Token 预算

M21 为纯服务端提示词层改动：不新增表、不改变 schema 版本（`project.db` v8、`library.db` v4）、
不新增依赖，IPC 保持 90，无界面变化。

- **常量与类型（`packages/server/src/ai/prompts.ts`）**：`L1_REVIEW_CONTEXT_BUDGET_TOKENS = 16_000`；
  `L1ReviewDroppedContext { recentSummaries, foreshadows, claims, knowledge, worldFacts, anchors:
  number; styleProfile: boolean }`；`L1ReviewBudgetResult { prompt: string; estimatedTokens:
  number; budgetTokens: number; dropped: L1ReviewDroppedContext }`。估算使用
  `estimateTokens(text) = ceil(text.length / 2)`，对完整用户提示词计算。
- **`buildBudgetedL1ReviewPrompt(input, budgetTokens = L1_REVIEW_CONTEXT_BUDGET_TOKENS)`**：
  - 预算规范化：非有限数或 `< 0` → 默认 16000；否则 `Math.floor`。
  - 若 `estimateTokens(buildL1ReviewPrompt(input)) <= budget`，原样返回（与未带预算版本逐字节一致），
    `dropped` 全零/false。
  - 否则按固定顺序逐类裁剪：`recentSummaries` 从开头丢弃（保留最近摘要）→ `foreshadows` 末尾 →
    `claims` 末尾 → `knowledge` 末尾 → `styleProfile` 整节丢弃 → `worldFacts` 末尾 → `anchors`
    末尾；每类用二分查找确定恰好满足预算的最少丢弃数（丢弃后提示词不增长）；已满足预算即停止。
    正文、计划、rubric 与输出要求不裁剪。
  - 被裁剪至空的段落（原本非空）使用 `- （已省略）` 占位（锚点/摘要/世界事实/不确定信息/角色
    认知/伏笔）；原本为空的段落保持原 `- （无…。）` 占位。`styleProfile` 被丢弃时整节省略。
- **服务（`ChapterReviewService`）**：`ChapterReviewServiceDeps.l1ContextBudgetTokens?: number`；
  `run` 以 `buildBudgetedL1ReviewPrompt({...}, this.l1ContextBudgetTokens).prompt` 作为用户提示词；
  `L1_REVIEW_PROMPT_VERSION_ID` 保持 `chapter.reviewL1.v1`。
- **限制**：粗略字符估算；预算仅构造注入可覆盖（无项目/全局设置与 IPC）；无裁剪结果持久化或
  UI 展示；长正文仍可能超预算；不利用 prompt caching。
- **M22+ 推迟**：裁剪明细持久化与审阅面板展示（`droppedFor`）、预算配置项、精确 tokenizer；其余
  同 §4.27 的 M21+ 列表中未在 M21 落地者（恢复审计已在 M22 落地，见 §4.29）。

### 4.29 M22 恢复审计记录

M22 将 `library.db` 从 v4 迁移到 v5（`005_restore_audit.sql`，forward-only），不改变 `project.db`
（保持 v8），不新增依赖，IPC 90 → 91。

- **表 `restore_audit`**：`id` TEXT PRIMARY KEY、`project_id` TEXT NOT NULL REFERENCES `projects(id)
  ON DELETE CASCADE`、`backup_id` TEXT NOT NULL、`backup_reason` TEXT NOT NULL CHECK（六种
  `BACKUP_REASONS`）、`backup_file_name` TEXT NOT NULL、`backup_created_at` TEXT NOT NULL、
  `pre_restore_backup_id` TEXT（可空）、`restored_at` TEXT NOT NULL；索引
  `idx_restore_audit_project_id(project_id, restored_at)`。Drizzle `librarySchema.restoreAudit`
  镜像并导出。
- **记录（`ProjectRegistry.restoreBackup`）**：目标备份校验通过并创建 `pre_restore` 快照后记录快照
  行 id（按 `project_id + path` 查回，缺失为 `null`）；在数据库替换、`schema_version` 更新与
  `syncProjectSummary` 成功之后插入 `restore_audit` 行：`backup_id`/`backup_reason`/
  `backup_file_name = basename(backupRow.path)`/`backup_created_at` 取被恢复备份行，
  `pre_restore_backup_id` 为本次快照 id，`restored_at = now()`。校验失败、快照失败或替换失败的
  恢复不写审计；删除被恢复备份或恢复前快照不影响已有审计行；项目行删除时级联删除。
- **查询/契约**：`RestoreAuditView { id, projectId, backupId, backupReason, backupFileName,
  backupCreatedAt, preRestoreBackupId: string | null, restoredAt }`；`RestoreAuditViewSchema` 严格；
  `ProjectRegistry.listRestoreAudit(projectId)` 要求项目存在且非回收站（`NOT_FOUND('项目不存在')`），
  返回 `ORDER BY restored_at DESC, rowid DESC LIMIT 20`；通道 `backups:listRestoreAudit`
  （void → `RestoreAuditView[]`）要求活动项目，非法载荷 `INVALID_INPUT('输入参数无效')`。
- **界面（`BackupPage`）**：与列表/自动备份开关并行载入；“恢复记录”卡片在“备份记录”之后，
  `aria-label="恢复记录"`、标题 `恢复记录`、提示、空态 `还没有恢复记录。`、列表
  `aria-label="恢复记录列表"`；每行 `从${REASON_LABELS[backupReason]}恢复`、徽标
  `已创建恢复前快照`（ok）/`未记录恢复前快照`（neutral）、`恢复于 ${formatDateTime(restoredAt)}`、
  `backupFileName`。恢复成功后并行重新拉取 `list` 与 `listRestoreAudit`。
- **限制**：只记录成功恢复；最多 20 条、无分页/清理/导出；不记录失败尝试、操作者、迁移版本或
  旧库摘要；回收站项目不返回审计；无恢复后撤销按钮；无后台定时备份/K 天保留。
- **M23+ 推迟**：失败尝试/操作者/迁移版本审计、分页/清理/导出、恢复后撤销；其余同 §4.28 的
  M22+ 列表中未在 M22 落地者（PDF 正文字号与页边距版式选项已在 M23 落地，见 §4.30）。

### 4.30 M23 PDF 导出版式选项（正文字号与页边距）

M23 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 保持 91。

- **契约（core）**：`PdfLayoutOptions { bodyFontSize, marginX, marginY }`、`ExportSnapshotInput {
  format: ExportFormat; pdfLayout?: PdfLayoutOptions }`；`PdfLayoutOptionsSchema`（严格对象，三个
  整数范围：`bodyFontSize` 10–18、`marginX` 40–100、`marginY` 40–120）；`ExportSnapshotInputSchema`
  （严格对象 + `superRefine`：`pdfLayout` 仅在 `format === 'pdf'` 时允许，否则报错）；通道
  `exports:snapshot` 输入类型改为 `ExportSnapshotInput`（通道数不变）。
- **PDF 生成（`pdfExport.ts`）**：`DEFAULT_PDF_LAYOUT = { bodyFontSize: 12, marginX: 64, marginY:
  72 }`；`PdfExportOptions.layout?: PdfLayoutOptions`。`resolveLayout` 防御性取整夹取（非有限/缺失
  回退默认），`scale = bodyFontSize / 12`：`titleFontSize = round(20×scale)`、`titleLeading =
  round(titleFontSize×1.4)`、`titleSpaceAfter = round(14×scale)`；`headingFontSize =
  round(16×scale)`、`headingLeading = round(headingFontSize×1.5)`、`headingSpaceBefore =
  round(14×scale)`、`headingSpaceAfter = round(8×scale)`；`bodyLeading = round(bodyFontSize×19/12)`、
  `paragraphSpaceAfter = round(6×scale)`；`contentWidth = 595 − 2×marginX`；分页上下边界为
  `marginY`。默认值下各项与 M10 常量完全一致（输出逐字节相同）；页面尺寸仍为 A4（595×842）。
- **导出服务**：`ExportService.exportSnapshot(input: ExportSnapshotInput)` 在格式校验后、创建
  `exports` 账本行与目录之前校验：非 `pdf` 带 `pdfLayout` → `INVALID_INPUT('PDF 版式仅适用于 PDF
  导出')`；字段越界/非整数 → `INVALID_INPUT('PDF 版式参数无效')`。PDF 文件用生效版式
  （`pdfLayout ?? DEFAULT_PDF_LAYOUT`）生成；PDF `manifest.json` 新增 `pdfLayout: { bodyFontSize,
  marginX, marginY }`（始终写出生效值）。失败账本行/清理行为不变。
- **IPC 处理器**：`exports:snapshot` 改用 core `ExportSnapshotInputSchema`；畸形载荷（含非 PDF
  携带 `pdfLayout`、版式越界/缺字段/额外字段）返回 `INVALID_INPUT('输入参数无效')` 且不创建账本
  行；合法载荷透传 `pdfLayout`。
- **界面（`ConsistencyPage`）**：“导出”区新增 `正文字号（pt）`、`左右页边距（pt）`、
  `上下页边距（pt）` 三个文本输入（默认 `12`/`64`/`72`，导出进行中禁用，修改时清除导出错误）；
  “导出 PDF”先本地校验（`^\d+$` 且分别 10–18/40–100/40–120，允许首尾空白），失败时显示
  `导出失败` + `PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）`
  且不调用 API；成功时请求 `{ format: 'pdf', pdfLayout: { bodyFontSize, marginX, marginY } }`；
  其它格式仍发送 `{ format }`。
- **限制**：仅字号与页边距；无字体选择/子集化、纸张、竖排、PDF/A、独立行距、封面/目录/页码；
  版式不持久化为偏好；标题/章标题字号随正文字号推导。
- **M24+ 推迟**：字体选择/子集化、纸张/竖排/PDF-A、行距、封面/插图/目录/书签/页眉页脚/加密、
  版式偏好持久化；其余同 §4.29 的 M23+ 列表中未在 M23 落地者（每日备份间隔已在 M24 落地，
  见 §4.31）。

### 4.31 M24 每日备份间隔

M24 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 保持 91。

- **存储（`library.db.app_settings`）**：键 `backup.dailyIntervalDays`，值为 JSON 整数 1–30（默认
  1）。`ProjectRegistry.getBackupDailyIntervalDays()` 在缺失/非整数/越界/损坏时回退 1；
  `setBackupDailyIntervalDays(days)` 非整数或越界抛 `INVALID_INPUT('每日备份间隔必须是 1 到 30
  之间的整数')`，否则 upsert 并更新 `updated_at`，返回 `days`。
- **打开门禁**：`openProject` 在自动备份开启且 schema 已最新时调用 `hasRecentDailyBackup(
  projectId, now, K)`：`cutoff = UTC 日期(now) 的 00:00:00.000Z 往前 (K−1) 天`，存在
  `reason='daily' AND created_at >= cutoff` 的备份则创建 `auto_open`，否则创建 `daily`；K = 1 时
  与既有的当日比较等价；`now` 无法解析时回退按 `substr(created_at, 1, 10)` 当日比较。自动备份
  关闭时跳过全部自动备份；`auto_close`、手动备份、`pre_migration`、`pre_restore` 不受影响。
- **契约/IPC**：`BackupAutoBackupView` 与 `SetBackupAutoBackupInput` 新增 `dailyIntervalDays`
  （严格 schema 整数 1–30）；`backups:getAutoBackup` 返回 `{ autoBackup, dailyIntervalDays }`；
  `backups:setAutoBackup` 同时调用 `setBackupAutoBackup` 与 `setBackupDailyIntervalDays` 并返回
  组合视图；活动项目门禁与非法载荷 `INVALID_INPUT('输入参数无效')` 不变。
- **界面（`BackupPage`）**：自动备份区域新增 `每日备份间隔（天）` 输入（载入时取服务端值，`anyBusy`
  时禁用，修改清除提示）；保存前本地校验（`^\d+$` 且 1–30，允许首尾空白），失败以共享 `保存失败`
  告警显示 `请输入 1 到 30 之间的整数` 且不调用 API；成功发送 `{ autoBackup, dailyIntervalDays }`、
  回填返回视图、提示 `自动备份设置已保存`。
- **限制**：库级全局；UTC 自然日；只控制 `daily` 创建频率，不删除已有备份、不改变保留数量；
  `auto_open`/`auto_close` 仍随打开/关闭产生；不提供后台定时备份。
- **M25+ 推迟**：独立后台定时备份、按项目覆盖、按 K 天保留旧备份、失败恢复审计等；其余同
  §4.30 的 M24+ 列表中未在 M24 落地者（L0 评测基准已在 M25 落地，见 §4.32）。

### 4.32 M25 L0 评测基准（eval harness）

M25 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 保持 91；
不改动任何生产服务，仅新增纯函数评测模块与测试。

- **模块（`packages/server/src/eval/l0Benchmark.ts`）**：导出 `L0_BENCHMARK_RULES`（固定顺序
  `contradiction`、`ability`、`item`、`dead`、`timeline`、`foreshadow_payoff`、
  `foreshadow_overdue`）、类型 `L0BenchmarkRule`、`L0BenchmarkCase { id, rule, description,
  expectedKeys, input }`、`L0BenchmarkRuleMetrics`、`L0BenchmarkReport`、`buildL0BenchmarkCases()`、
  `runL0Benchmark(cases = buildL0BenchmarkCases())`。
- **用例**：每规则 6 个缺陷用例（期望命中的精确 dedupKey 列表，长度为 1）+ 4 个对照片例
  （`expectedKeys: []`），共 70 个；按索引变化实体 id、章节时间窗（`100 + index×20` 起 100 tick）、
  故事时间与标题，全部确定性；缺陷覆盖：同主体同谓词不同对象/存活值冲突（精确有界区间）、未习得
  能力使用、未持有物品使用、已死亡角色参与真实事件、事件超出章节范围、事实有效期倒置（起点晚于
  终点）、无埋设回收、到期未回收；对照覆盖同值、不重叠区间、claim/梦境/回忆叙述、低置信度、
  时间未知、截止未到/已回收/标题带空白差异等。
- **指标**：`runL0` 输出的 dedupKey 数组；缺陷用例全部期望 key 出现 → `detected`；对照片例输出
  任意问题 → `falsePositives`；所有用例实际问题总数 → `predictedPositives`；`recall =
  detected / defectCases`、`falsePositiveRate = falsePositives / controlCases`、`precision =
  predictedPositives === 0 ? 1 : detected / predictedPositives`、`exactRate = exactMatches /
  totalCases`（排序后 key 集合完全一致计入 exactMatches）；比率 `Math.round(v×10000)/10000`，
  零分母按 1；`rules` 始终按固定规则顺序输出。
- **回归门禁**：根 `package.json` 脚本 `"eval:l0": "vitest run packages/server/src/eval/l0Benchmark.test.ts"`；
  测试断言全部缺陷被检出（42/42）、0 误报、precision 1、70/70 完全匹配、分规则指标、确定性，以及
  两个反例（错误期望 key → recall 41/42 = 0.9762、精确率 41/42 = 0.9762、exact 69/70；对照片例
  注入缺陷输入 → falsePositives 1、precision 42/43 = 0.9767）。
- **限制**：只评测纯 L0 规则；模板化合成用例；无 LLM/L1/L2/L3 评测、无报告持久化（评测设计
  §13.7 的 L1 召回/误报与人工盲评部分仍推迟）。
- **M26+ 推迟**：L1/LLM 评测、评测报告持久化/导出与历史对比、真实手稿样本；其余同 §4.31 的
  M25+ 列表中未在 M25 落地者（项目级服务商选择已在 M26 落地，见 §4.33）。

### 4.33 M26 项目级 AI 服务商选择

M26 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 91 → 93。

- **契约（core）**：`ProjectProviderView { projectProviderId: string | null, effectiveProviderId:
  string | null }`；`SetProjectProviderInput { providerId: string | null }`；
  `ProjectProviderViewSchema` / `SetProjectProviderInputSchema`（严格，`providerId` 为 trim 后
  1–100 字或 `null`）；通道 `ai:getProjectProvider`（void → 视图）、`ai:setProjectProvider`（输入
  → 视图）。
- **存储（`AiSettingsService`）**：`project.ai_settings_json.providerId`；`setProjectProvider`
  校验：非 null 时 trim 后为空或超 100 字 → `INVALID_INPUT('AI 服务商无效')`，`findProvider` 不存在
  → `NOT_FOUND('AI 服务商不存在')`（允许已停用/无 Key 的服务商保存）；合并写入保留 `budget`、
  `modelOverrides` 等其它键并更新 `updated_at`，`null` 删除该键；`getProjectProvider` 返回
  `{ projectProviderId, effectiveProviderId: projectProviderId ?? getDefaultProviderId() }`。
- **路由**：`resolveForFeature(feature, projectDb?)` 以 `projectProviderId ?? undefined` 调用
  `resolve(providerId, projectOverride ?? globalOverride ?? undefined)`；显式 `resolve()` 不变；
  已停用/已删除项目服务商由 `resolve` 报既有 `AI_NOT_CONFIGURED` 文案；预算守卫与重试包装不变。
- **IPC 处理器**：两通道均要求活动项目；`ai:setProjectProvider` 畸形载荷 schema 拒绝为
  `INVALID_INPUT('输入参数无效')`；服务层错误按原 code/message 透传。
- **界面（`BudgetPage`）**：并行载入 `getProjectProvider`；新增“项目服务商”卡片，`项目 AI 服务商`
  下拉（`跟随全局默认（<name>）` 值为 `''`，其余选项 `${name}${enabled ? '' : '（已停用）'}${hasKey ?
  '' : '（未配置 Key）'}`）、`保存项目服务商`/`保存中…`、`当前生效服务商：<名称|未配置>`、成功
  `项目服务商已保存`、失败 `保存失败` + 原因。
- **限制**：仅项目级，不支持按功能/自动路由/故障切换；不校验模型存在性；服务商删除后残留
  `providerId` 在解析时暴露；不校验所选服务商可用性。
- **M27+ 推迟**：按功能选择服务商、自动模型路由、故障切换等；其余同 §4.32 的 M26+ 列表中未在
  M26 落地者（PDF 默认版式偏好持久化已在 M27 落地，见 §4.34）。

### 4.34 M27 PDF 默认版式偏好持久化

M27 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 93 → 95。

- **存储（`library.db.app_settings`，`ExportRecordRepository`）**：键 `export.pdfLayout`，值为
  JSON `{ bodyFontSize, marginX, marginY }`。`getPdfLayout()`：缺失、非对象、损坏 JSON、字段非
  整数或越界（10–18 / 40–100 / 40–120）均回退默认 `{ bodyFontSize: 12, marginX: 64, marginY: 72 }`；
  `savePdfLayout(layout)`：校验失败抛 `INVALID_INPUT('PDF 版式参数无效')` 且不改写已存值，否则
  upsert 规范化后的三个字段并更新 `updated_at`，返回保存值。
- **契约/IPC**：新增通道 `exports:getPdfLayout`（void → `PdfLayoutOptions`）与
  `exports:setPdfLayout`（`PdfLayoutOptions` → `PdfLayoutOptions`），输入输出均经严格
  `PdfLayoutOptionsSchema`；畸形载荷返回 `INVALID_INPUT('输入参数无效')`；为库级全局偏好，不需要
  活动项目；`exports:snapshot` 与 manifest 不变。
- **界面（`ConsistencyPage`）**：挂载时调用 `getPdfLayout` 回填三个版式输入（失败静默保留默认）；
  `保存默认版式` 按钮调用 `setPdfLayout`（本地校验失败 → `保存失败` + `PDF 版式无效：…`；成功 →
  `默认版式已保存` role=status 并回填；API 失败 → `保存失败` + 原因；保存中 `保存中…` 禁用，修改
  输入清除提示）。
- **限制**：库级全局（不按项目）；仅三项版式；无恢复默认按钮；加载失败静默使用默认。
- **M28+ 推迟**：按项目版式偏好、恢复默认按钮、竖排/PDF-A/字体等其余版式（纸张尺寸 A4/A5 已在
  M28 落地，见 §4.35）；其余同 §4.33 的 M27+ 列表中未在 M27 落地者。

### 4.35 M28 PDF 纸张尺寸（A4 / A5）

M28 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 保持 95。

- **契约（core）**：`PDF_PAPERS = ['A4', 'A5']`，`PdfPaper = 'A4' | 'A5'`；`PdfLayoutOptions` 为
  `{ paper?: PdfPaper; bodyFontSize: number; marginX: number; marginY: number }`；
  `PdfLayoutOptionsSchema` 为严格对象，`paper` 仅接受 `A4`/`A5` 或缺省，其余三项仍为整数范围校验。
- **导出 manifest（`ExportService` / `pdfExport`）**：PDF `manifest.json` 的 `pdfLayout` 始终为
  `{ paper, bodyFontSize, marginX, marginY }`，省略时 `paper: 'A4'`；非法纸张抛
  `INVALID_INPUT('PDF 版式参数无效')`（不创建导出账本行/目录）；页面尺寸：A4 595×842 pt、
  A5 420×595 pt，`/MediaBox [0 0 <pageWidth> <pageHeight>]`，内容宽度 `pageWidth - 2 * marginX`。
- **偏好存储（`library.db.app_settings` 键 `export.pdfLayout`，`ExportRecordRepository`）**：JSON 新增
  `paper` 字段；读取时缺失/非对象/损坏/越界/非法纸张均回退默认
  `{ paper: 'A4', bodyFontSize: 12, marginX: 64, marginY: 72 }`（旧版不含 `paper` 的已存值按 `A4`
  读取并保留其余三项）；保存时规范化 `paper`（缺省 `A4`），非法值抛 `INVALID_INPUT('PDF 版式参数无效')`
  且不改写已存值。
- **IPC 处理器**：`exports:getPdfLayout` / `exports:setPdfLayout` 经 core schema 校验，畸形纸张返回
  `INVALID_INPUT('输入参数无效')`；行为与通道数（95）不变。
- **界面（`ConsistencyPage`）**：版式区域新增 `纸张` 下拉（`A4` / `A5`，默认 `A4`），载入偏好回填、保存
  默认版式随请求提交并回填服务端值、导出 PDF 携带 `paper`；不改变其它格式导出载荷。
- **限制**：仅 `A4`/`A5` 竖版；库级全局偏好；无横向/自定义纸张、无恢复默认按钮。
- **M29+ 推迟**：横向/自定义纸张、按项目版式偏好、恢复默认按钮、竖排/PDF-A、字体选择/子集化与其余
  版式；其余同 §4.34 的 M28+ 列表中未在 M28 落地者（规划结构编辑已在 M29 落地，见 §4.36）。

### 4.36 M29 规划结构编辑（增删节点、排序、beats 与状态）

M29 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 95 → 98。

- **契约（core）**：新增通道 `blueprint:addPlanItem`（`{ parentId: string | null; level: PlanLevel; title: string; summary?: string; beats?: string[] }` → `BlueprintView`）、
  `blueprint:deletePlanItem`（`{ id: string }` → `BlueprintView`）、`blueprint:movePlanItem`
  （`{ id: string; direction: 'up' | 'down' }` → `BlueprintView`）；`blueprint:updatePlanItem` 补丁扩展为
  `{ title?: string; summary?: string; beats?: string[]; status?: PlanItemStatus }`。
- **数据规则（`BlueprintRepository`）**：结构编辑与 `updatePlanItem` 共用 `hasMaterializedPlan()` 守卫——
  已存在 `volumes` 或 `chapters` 行时抛 `INVALID_INPUT('章节已开始生成，不能直接修改规划')` 且不写库。
  新增：标题 trim 后不得为空（`INVALID_INPUT('规划标题不能为空')`）；`parentId` 非空时父节点须存在
  （`NOT_FOUND('父规划项不存在')`）；层级规则为根→`volume`、`volume`→`arc`/`chapter`、`arc`→`chapter`、
  `chapter` 无子节点，否则 `INVALID_INPUT('规划层级无效')`；写入 `plan_items`（`id = newId()`，`order = 同级
  最大 order + 1`，无同级为 0；`status = 'proposed'`、`version = 1`、`source = 'user'`、`approved_at = NULL`）。
  删除：未知 id 抛 `NOT_FOUND('规划项不存在')`；依赖 `parent_id`/`plan_revisions.plan_item_id` 的
  `ON DELETE CASCADE` 移除子树与规划修订；剩余同级按 `(order, created_at, rowid)` 重排为 `0..n-1`。
  移动：未知 id 抛 `NOT_FOUND('规划项不存在')`；与同父相邻兄弟（按 `order, created_at, rowid` 排序）交换后
  将整组重排为 `0..n-1`；位于首/末时无操作。
  更新：`beats` 写入 `beats_json`；提供 `status` 时写入 `status`，其中 `approved` 令 `approved_at = now`、其余
  状态清空 `approved_at`；未提供 `status` 时保持 `approved_at`。`BlueprintView.approved` 仍由“全部规划项
  `status = 'approved'` 且必选锚点全部批准”派生，因此新增/重新设定状态可能使蓝图回到未批准。
- **IPC 处理器**：严格 Zod；`beats` 逐项 trim 后 1–200 字、最多 20 条；新增 `title` trim 后 1–200 字、
  `summary` ≤ 2000 字；`status` ∈ `PLAN_ITEM_STATUSES`；`direction` ∈ `up`/`down`；畸形载荷返回
  `INVALID_INPUT('输入参数无效')`；项目级通道（无活动项目 → `NO_ACTIVE_PROJECT`）。
- **界面（`PlanTree` / `BlueprintPage`）**：统一表单编辑/添加（标题、摘要、节拍（每行一条）、编辑时状态
  select）；按层级的添加按钮（根 `添加卷`、卷 `添加弧`/`添加章节`、弧 `添加章节`）；同级 `上移`/`下移`
  （首/末禁用）；`删除` 经内联确认（`确认删除该规划及其子节点？`）；蓝图批准后全部操作禁用。
- **限制**：仅同级重排，不支持跨父节点移动或拖拽；批准锁定只在界面层（服务端仍允许直到物化）；
  不写入 `arc_id`/`volume_id`；无撤销、复制或批量操作。
- **M30+ 推迟**：跨父节点移动/拖拽排序、撤销/重做、复制与批量操作、规划修订历史可视化、规划/锚点/Bible
  变更影响与提案；其余同 §4.35 的 M29+ 列表中未在 M29 落地者（故事医生批量动作已在 M30 落地，见 §4.37）。

### 4.37 M30 故事医生批量应用 / 批量拒绝

M30 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 98 → 99。

- **契约（core）**：`STORY_DOCTOR_BATCH_ACTIONS = ['apply', 'reject']`、`StoryDoctorBatchAction`；
  `StoryDoctorBatchInput { runIds: string[]; action: StoryDoctorBatchAction }`；`StoryDoctorBatchInputSchema`（严格，
  `runIds` 1–50 个非空字符串，`action` 仅 `apply`/`reject`）；通道 `storyDoctor:batch` 输入 `StoryDoctorBatchInput`、
  输出 `StoryDoctorRunSummaryView[]`。
- **仓储（`StoryDoctorRepository`）**：`applyRun`/`rejectRun` 行为不变，分别委托 `applyRunInTx`/`rejectRunInTx`
  （接收事务句柄 `FactOverrideTx`，共用同一 `now`）；新增 `applyRuns(runIds)` 与 `rejectRuns(runIds)`，在单个事务内按
  给定顺序执行，批次内共享 `resolvedAt`；任一条缺失（`NOT_FOUND('提案不存在')`）、非待处理
  （`INVALID_INPUT('只能应用待处理的提案')`/`'只能拒绝待处理的提案'`）或修正校验失败时整批回滚，无部分写入；
  批量拒绝仅更新 `fact_corrections`/`story_doctor_runs` 状态与 `resolved_at`，不触碰事实账本。
- **服务（`StoryDoctorService.batch`）**：`runIds` 保序去重；空选择 → `INVALID_INPUT('请选择要处理的提案')`；
  写库前预校验每条存在且为 `proposed`（缺失 `NOT_FOUND('提案不存在')`、非待处理 `INVALID_INPUT('只能处理待处理的提案')`）；
  按 `action` 调用 `doctor.applyRuns`/`doctor.rejectRuns`，返回 `doctor.listRuns()` 刷新后的摘要列表（最新在前）。
- **IPC 处理器**：`storyDoctor:batch` 经 `StoryDoctorBatchInputSchema` 校验（畸形 → `INVALID_INPUT('输入参数无效')`），
  输出经 `StoryDoctorRunSummaryView[]` 校验；项目级通道（无活动项目 → `NO_ACTIVE_PROJECT`）。
- **界面（`StoryDoctorPage`）**：仅待处理提案显示复选框；批量工具条（`全选待处理提案`、`已选 N 项`、`批量应用`、
  `批量拒绝`）+ 内联确认（`确认应用选中的 N 条提案？将按顺序写入事实账本。` / `确认拒绝选中的 N 条提案？`）；
  提交中禁用相关控件并显示 `正在批量应用修正…`/`正在批量拒绝提案…`；成功清空选择、刷新列表并在选中详情属于
  批次时重取详情；失败显示 `批量应用失败`/`批量拒绝失败` 告警并保留选择；历史刷新后剔除失效选择。
- **限制**：单批最多 50 条、仅 `apply`/`reject`；批量应用串行 all-or-nothing，无逐条预校验或影响预览；
  无整批撤销/恢复；无筛选/分页。
- **M31+ 推迟**：批量故事医生筛选/分页与整批撤销；跨父节点移动/拖拽排序、撤销/重做；其余同 §4.36 的 M30+
  列表中未在 M30 落地者（月度 Token 上限已在 M31 落地，见 §4.38）。

### 4.38 M31 月度 Token 上限

M31 不新增表、不改变 schema 版本（`project.db` v8、`library.db` v5）、不新增依赖，IPC 保持 99。

- **存储**：全局上限存于 `library.db.app_settings` 键 `budget.monthlyTokenLimit`（JSON 整数或 `null`）；项目覆盖存于
  `project.ai_settings_json.budget.monthlyTokenLimit`（与 `budget.monthlyLimit` 同对象，合并写入并保留 `note` 等
  其它键；逐键清除，`budget` 为空时移除该键且保留 `modelOverrides`/`providerId` 等）。缺失、损坏、非整数或越界
  （< 0、> 1,000,000,000）的已存值读取为 `null`。
- **契约（core）**：`GlobalBudgetView` / `GlobalBudgetInput` / `SaveProjectBudgetInput` 新增必填
  `monthlyTokenLimit: number | null`（schema：`BudgetTokenLimitSchema = z.number().int().min(0).max(1_000_000_000)`）；
  `BudgetOverviewView` 新增 `tokensUsed: number`（非负整数）、`projectTokenLimitOverride`、`globalMonthlyTokenLimit`、
  `effectiveTokenLimit`（均 token limit 或 null）、`overTokenLimit: boolean`。
- **服务（`BudgetService`）**：`getGlobal` 返回 `monthlyTokenLimit`；`setGlobal` 校验金额（`BUDGET_INVALID_MESSAGE`）、
  Token 上限（`INVALID_INPUT('Token 上限必须是 0 到 1000000000 之间的整数')`）与处理方式后一次事务写入三个键；
  `getProjectTokenOverride` / `setProjectOverride(projectDb, monthlyLimit, monthlyTokenLimit)`；`getOverview` 中
  `tokensUsed = Σ(input_tokens + output_tokens)`（缓存 token 不重复计入），`effectiveTokenLimit = 项目覆盖 ?? 全局上限`，
  `overTokenLimit = effectiveTokenLimit !== null && tokensUsed >= effectiveTokenLimit`（上限 0 立即超出）；
  `assertCanCall` 仅在 `block` 模式下阻断：金额超限优先抛既有消息，其次 Token 超限抛
  `BUDGET_EXCEEDED('本月 AI Token 已用尽（已用 <tokensUsed> / 上限 <effectiveTokenLimit> tokens），本次调用已阻止')`；
  `warn` 模式永不阻断；未定价调用的 Token 仍计入 `tokensUsed`。
- **IPC 处理器**：`budget:setGlobal` / `budget:saveProject` 经 core 严格 schema 校验（缺 `monthlyTokenLimit`、非法值 →
  `INVALID_INPUT('输入参数无效')`），`budget:saveProject` 同时传入两个上限；`budget:getGlobal` / `budget:getOverview`
  输出新增字段。
- **界面**：设置页全局预算卡片新增 `全局月度 Token 上限（tokens）` 输入（留空不限制、整数校验、保存/回填）；
  成本与预算页新增 `本月 Token 使用` / `有效 Token 上限` 统计、合并状态文案与 `项目月度 Token 上限（tokens）` 输入
  （与预算金额一并保存、按字段本地校验并回填）。
- **限制**：仅按月（UTC）项目级汇总，与金额预算共用 `warn`/`block`；不支持按功能/服务商上限、调用前预估、多币种、
  告警或报表；不中断进行中的调用。
- **M32+ 推迟**：调用前成本预估、多币种/汇率、按功能或按服务商 Token 上限、成本告警/报表；其余同 §4.37 的 M31+
  列表中未在 M31 落地者（L1 裁剪明细持久化与展示已在 M32 落地，见 §4.39）。

### 4.39 M32 L1 裁剪明细持久化与展示（droppedFor）

M32 涉及 `project.db` v8 → v9 迁移（新增 `009_review_context_trim.sql`），不改变 `library.db`（保持 v5）、不新增依赖，IPC 保持 99。

- **迁移（forward-only）**：`ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT`；不新增表或索引；L0/L2/L3 运行与
  升级前旧行为 NULL。Drizzle 镜像 `projectSchema.reviewRuns` 新增 `contextTrimJson: text('context_trim_json')`。
- **契约（core）**：`L1ContextTrimDropped { recentSummaries, foreshadows, claims, knowledge, worldFacts, anchors: number;
  styleProfile: boolean }`；`L1ContextTrimView { budgetTokens: number; estimatedTokens: number; trimmed: boolean;
  dropped: L1ContextTrimDropped }`；`ReviewRunView.contextTrim: L1ContextTrimView | null`；严格 schema
  `L1ContextTrimDroppedSchema`、`L1ContextTrimViewSchema` 与 `ReviewRunViewSchema.contextTrim`（token 与计数为非负整数）。
- **仓储（`ConsistencyRepository`）**：`StartL1ReviewRunInput.contextTrim?: L1ContextTrimView`；`startL1Run` 写入
  `context_trim_json`（未提供为 NULL）；`listReviewRuns` 选出该列并防御性解析（JSON 损坏或 `L1ContextTrimViewSchema`
  校验失败 → `contextTrim: null`）。
- **服务（`ChapterReviewService`）**：保留 `buildBudgetedL1ReviewPrompt` 完整结果，计算
  `trimmed = dropped.styleProfile || 任一类丢弃数 > 0`，将 `{ budgetTokens, estimatedTokens, trimmed, dropped }` 传入
  `startL1Run`，无论评审成功、失败或取消均随运行记录保存。
- **界面（`ChapterReviewPanel`）**：审阅记录的运行项在 `contextTrim !== null` 时显示 `.review-run-trim` 摘要：
  未裁剪 `上下文未裁剪（估算 X / 预算 Y tokens）`；已裁剪 `上下文已裁剪（估算 X / 预算 Y tokens）：…`，按
  “摘要、伏笔、传闻、认知、事实、锚点”顺序仅列出被丢弃项，文风档案被省略时追加 `文风已省略`。
- **限制**：仅持久化计数（不保存被丢弃条目本身）；不展示 L1 请求的完整提示词或 `droppedFor` 列表；预算仍靠构造注入；
  L0/L2/L3 与旧运行无裁剪摘要。
- **M33+ 推迟**：L1 被丢弃条目明细展示、L1 上下文预算设置项、精确 tokenizer；其余同 §4.38 的 M32+ 列表中未在 M32 落地者
  （跨父节点移动已在 M33 落地，见 §4.40）。

### 4.40 M33 规划跨父节点移动

M33 不新增表、不改变 schema 版本（`project.db` v9、`library.db` v5）、不新增依赖，IPC 99 → 100。

- **契约（core）**：通道 `blueprint:reparentPlanItem`，输入 `{ id: string; parentId: string | null }`，输出 `BlueprintView`。
- **仓储（`BlueprintRepository.reparentPlanItem(id, parentId)`）**：先经物化守卫（`INVALID_INPUT('章节已开始生成，不能直接修改规划')`）；
  未知节点 `NOT_FOUND('规划项不存在')`；`parentId === node.parentId` 返回当前视图（无写入）；非空目标不存在
  `NOT_FOUND('父规划项不存在')`；`isValidPlanChild(parentLevel, node.level)` 不通过 → `INVALID_INPUT('规划层级无效')`；
  目标为自身或后代（沿 `parent_id` 链上溯检测）→ `INVALID_INPUT('不能移动到自身或子节点下')`；合法时单事务更新
  `parent_id`、`order = 目标同级最大 order + 1`（无同级为 0）、`updated_at`，并将剩余原同级重排为 `0..n-1`；节点自身字段与
  子树保持。
- **IPC 处理器**：严格 Zod `{ id: string().min(1), parentId: string().min(1).nullable() }`；畸形载荷
  `INVALID_INPUT('输入参数无效')`；项目级通道（无活动项目 → `NO_ACTIVE_PROJECT`）。
- **界面（`PlanTree` / `BlueprintPage`）**：对存在候选父节点的弧/章节显示 `移动`（`aria-label` `移动规划：<title>`）；候选按规划树
  DFS 顺序（弧→其它卷；章节→其它卷或弧；排除自身与当前父节点）；`移动规划` 表单含 `新的父节点` 下拉（占位 `请选择新的父节点`）、
  `保存`/`取消`；空选择本地报 `请选择新的父节点`；Esc 取消；失败保留表单并显示 `移动规划失败：…`；批准/忙碌时禁用。
- **限制**：无拖拽排序、无批量移动；卷不可移动；批准锁定仅界面层（物化后服务端拒绝）。
- **M34+ 推迟**：拖拽排序、撤销/重做、复制与批量操作；其余同 §4.39 的 M33+ 列表中未在 M33 落地者（横向纸张与
  恢复默认版式按钮已在 M34 落地，见 §4.41）。

### 4.41 M34 PDF 横向纸张与恢复默认版式

M34 不新增表、不改变 schema 版本（`project.db` v9、`library.db` v5）、不新增依赖，IPC 保持 100。

- **契约（core）**：`PDF_ORIENTATIONS = ['portrait', 'landscape']`、`PdfOrientation`；`PdfLayoutOptions` 新增
  `orientation?: PdfOrientation`（缺省为 `portrait`）；`PdfLayoutOptionsSchema` 增加 `orientation: z.enum(PDF_ORIENTATIONS).optional()`。
- **导出 manifest（`ExportService` / `pdfExport`）**：`DEFAULT_PDF_LAYOUT` 为
  `{ paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }`；横向交换纸张宽高（A4 842×595、
  A5 595×420 pt），省略或纵向输出与 M28 逐字节一致；非法方向抛 `INVALID_INPUT('PDF 版式参数无效')`（不创建账本行/目录）；
  manifest `pdfLayout` 始终包含 `orientation`。
- **偏好存储（`library.db.app_settings` 键 `export.pdfLayout`）**：JSON 新增 `orientation`；缺失、损坏或非法方向回退 `portrait`
  （旧值不含 `orientation` 按 `portrait` 读取并保留其它字段）；保存规范化 `orientation`（缺省 `portrait`），非法值不改写已存值。
- **IPC 处理器**：`exports:snapshot` / `exports:setPdfLayout` 经 core schema 校验，畸形方向返回 `INVALID_INPUT('输入参数无效')`。
- **界面（`ConsistencyPage`）**：版式区域新增 `方向` 下拉（`纵向`/`横向`，默认纵向），载入回填、保存并回填服务端值、导出 PDF
  携带 `orientation`；新增 `恢复默认版式` 按钮本地重置为 A4/纵向/12/64/72 并清除提示/告警（不调用 API，保存或导出中禁用）。
- **限制**：仅纵向/横向，无自定义纸张尺寸；库级全局偏好；恢复默认仅重置本地输入不自动保存。
- **M35+ 推迟**：自定义纸张尺寸、按项目保存版式偏好、竖排/PDF-A、字体选择/子集化与其余版式；其余同 §4.40 的 M34+
  列表中未在 M34 落地者（L1 上下文预算设置项已在 M35 落地，见 §4.42）。

### 4.42 M35 L1 审阅上下文预算设置项

M35 不新增表、不改变 schema 版本（`project.db` v9、`library.db` v5）、不新增依赖，IPC 100 → 102。

- **存储（`library.db.app_settings` 键 `ai.l1ContextBudgetTokens`）**：JSON `{ "budgetTokens": n }`，`n` 为 1000–100000 的整数；
  缺失、损坏或越界读取为默认 `16000`（`L1_REVIEW_CONTEXT_BUDGET_TOKENS`）。
- **契约（core）**：`L1ContextBudgetView { budgetTokens }`、`SetL1ContextBudgetInput { budgetTokens }`；严格 schema
  `L1ContextBudgetViewSchema` / `SetL1ContextBudgetInputSchema`（`z.number().int().min(1000).max(100000)`）；通道
  `ai:getL1ContextBudget`（void → view）与 `ai:setL1ContextBudget`（input → view）。
- **服务**：`AiSettingsService.getL1ContextBudget()` / `getL1ContextBudgetTokens()` / `setL1ContextBudget(input)`（非法值抛
  `INVALID_INPUT('L1 上下文预算必须是 1000 到 100000 之间的整数')` 且不写入）；`ChapterReviewServiceDeps` 新增可选
  `getL1ContextBudgetTokens?: () => number`，每次 `run` 以 `getter?.() ?? l1ContextBudgetTokens` 解析预算；运行时以
  `() => deps.aiSettings.getL1ContextBudgetTokens()` 接线，设置变更对已打开项目的后续 L1 审阅立即生效。
- **IPC 处理器**：两通道经 core 严格 schema 校验，畸形载荷 `INVALID_INPUT('输入参数无效')`；库级设置，无活动项目仍可用。
- **界面（`SettingsPage`）**：`L1 审阅上下文预算` 卡片与 `L1 上下文预算（tokens）` 输入，载入回填；本地校验失败显示
  `保存失败` + `L1 上下文预算必须是 1000 到 100000 之间的整数`；`保存上下文预算` 保存中 `保存中…` 并禁用；成功提示
  `L1 上下文预算已保存` 并回填服务端值；API 失败显示 `保存失败` + 原因并保留输入。
- **限制**：库级全局设置不按项目保存；范围固定 1000–100000；不中断进行中的任务；不展示被丢弃条目明细。
- **M36+ 推迟**：精确 tokenizer（L1 被丢弃条目明细展示已在 M36 落地，见 §4.43）；其余同 §4.41 的 M35+ 列表中未在 M35 落地者。

### 4.43 M36 L1 被丢弃上下文条目明细展示

M36 不新增表、不改变 schema 版本（`project.db` v9、`library.db` v5）、不新增依赖，IPC 保持 102。

- **契约（core）**：`L1ContextTrimDroppedItems { recentSummaries, foreshadows, claims, knowledge, worldFacts, anchors: string[] }`；
  `L1ContextTrimView` 新增可选 `droppedItems?: L1ContextTrimDroppedItems`（M32/M35 旧运行缺失该字段仍合法）；严格 schema
  `L1ContextTrimDroppedItemsSchema`（六类字符串数组、拒绝额外键）与 `L1ContextTrimViewSchema.droppedItems`（可选，`null` 与
  畸形值使整条裁剪摘要解析失败并回退 `contextTrim: null`）。
- **服务（`prompts.ts` / `ChapterReviewService`）**：`buildBudgetedL1ReviewPrompt` 返回 `droppedItems`，在原有裁剪过程中记录被丢弃
  条目标识：最近章摘要 `第 N 章《标题》`（按最旧在前）、伏笔与锚点标题、世界事实/传闻
  `主体：…；谓词：…；对象：…；值：…`、角色认知 `角色：…；目标：…；内容：…`（实体 id 按提示词同一 `名称（id）` 规则解析，
  空对象为 `无`）；从末尾丢弃的类别按原数组顺序记录；未裁剪时六类均为空数组；文风档案仍仅由 `dropped.styleProfile` 标记。
  `ChapterReviewService.run` 将 `droppedItems` 随 `contextTrim` 写入既有 `review_runs.context_trim_json`；提示词正文、裁剪顺序与
  `dropped` 计数不变。
- **界面（`ChapterReviewPanel`）**：已裁剪且 `droppedItems` 至少有一类非空的运行在 `.review-run-time` 后渲染
  `.review-run-trim-details`：`查看丢弃明细` / `收起明细` 切换按钮（`aria-expanded`、`aria-controls` 指向明细列表）与按
  “摘要、伏笔、传闻、认知、事实、锚点”顺序仅列出非空类别的列表项 `类别：条目、条目`；既有 `.review-run-trim` 摘要文案不变；
  无 `droppedItems` 的旧运行、仅省略文风档案的运行与未裁剪运行不显示按钮；章节/版本/刷新变化时收起明细。
- **限制**：仅保存简短标识（不保存完整提示词或被丢弃条目的全部字段）；仅 L1 运行；粗略 token 估算不变。
- **M37+ 推迟**：精确 tokenizer；其余同 §4.42 的 M36+ 列表中未在 M36 落地者。

---

## 5. 关键查询

### 5.1 第 N 章状态切片

分两步：先确定相关实体，再查事实，避免全表扫描。

**Step 1：相关实体集合**

- 本章 POV、规划节拍里的 `entityIds`、地点；
- 近 3 章出现的实体（`entity_mentions`）；
- 未回收伏笔的 `related_entity_ids_json`；
- 当前场景参与者。

**Step 2：事实查询（世界状态桶）**

```sql
-- :chapter_order = 目标章叙事顺序
-- :story_tick   = 目标章故事时间
-- :entity_ids   = 相关实体 id 集合
WITH latest_reveal AS (
  SELECT fr.*,
         ROW_NUMBER() OVER (PARTITION BY fr.fact_id ORDER BY fr."order" DESC) AS rn
  FROM fact_reveals fr
  WHERE fr."order" <= :chapter_order
)
SELECT f.*,
       COALESCE(r.truth_status, f.truth_status)       AS effective_truth,
       COALESCE(r.narrative_mode, f.narrative_mode)   AS effective_mode
FROM facts f
LEFT JOIN latest_reveal r ON r.fact_id = f.id AND r.rn = 1
WHERE f.status = 'active'
  AND COALESCE(r.truth_status, f.truth_status) = 'true'
  AND COALESCE(r.narrative_mode, f.narrative_mode) IN ('reality', 'flashback')
  AND f.revealed_in_order <= :chapter_order
  AND (f.valid_from_tick IS NULL OR f.valid_from_tick <= :story_tick)
  AND (f.valid_to_tick IS NULL OR f.valid_to_tick > :story_tick)
  AND (f.subject_id IN (:entity_ids) OR f.object_id IN (:entity_ids));
```

**Step 2b：声称/信念桶**

同一查询去掉 `truth_status='true'` 过滤，保留 `claim`/`belief`/`unknown`，单独输出并标注。用于：不可靠叙述、角色谎言、POV 误信、梦境/幻象。生成 prompt 必须把两桶分开标记，不能把 claim 当世界真相。

**Step 3：认知**

```sql
SELECT k.*
FROM knowledge k
WHERE k.character_id IN (:pov_and_participants)
  AND k.learned_in_order <= :chapter_order
  AND (k.learned_at_tick IS NULL OR k.learned_at_tick <= :story_tick)
  AND k.status IN ('knows', 'suspects', 'false_belief');
```

**Step 4：未回收伏笔/规划/摘要**

- `foreshadows.status='open' AND planted_chapter_id` 的 chapter order <= N；
- `plan_items` 本章 approved；
- 近 3 章 + 卷摘要。

### 5.2 影响分析（事实改动）

```sql
WITH RECURSIVE impacted(fact_id, depth, path) AS (
  SELECT f.id, 0, f.id
  FROM facts f
  WHERE f.id IN (:changed_fact_ids)
  UNION
  SELECT d.from_fact_id, i.depth + 1, i.path || '>' || d.from_fact_id
  FROM fact_dependencies d
  JOIN impacted i ON d.to_fact_id = i.fact_id
  WHERE i.depth < 20
)
SELECT DISTINCT imp.fact_id, f.subject_id, f.predicate,
       f.revealed_in_chapter_id, f.asserted_in_chapter_id
FROM impacted imp
JOIN facts f ON f.id = imp.fact_id;
```

- `UNION` 去重并防环；`depth < 20` 是安全上限。
- 结果映射回 `revealed_in_order > 改动章 order` 的章节，生成影响项。
- 对 Bible/规划/锚点改动：从 `bible_dependencies`/`plan_links`/`anchor_links` 找入口，再进入事实图。
- **M5 实现说明**：当前影响引擎只遍历与变更旧事实直接相连的 active/uncertain 依赖边
  （一跳，不做上面的递归传递闭包），依赖边只来自世界事实的确定性规则；Bible/规划/锚点
  链接表与递归遍历留待 M7+。详见 §4.12。

### 5.3 实体进展线（Progressions）

```sql
SELECT predicate, object_id, value_json,
       valid_from_tick, valid_to_tick, truth_status, source_revision_id
FROM facts
WHERE subject_id = :entity_id AND status = 'active'
ORDER BY COALESCE(valid_from_tick, 0), created_at;
```

UI 按谓词分组渲染时间轴；历史版本可查 `superseded`。

### 5.4 全文检索

```sql
SELECT doc_type, doc_id, title, snippet(search_index, 3, '…', '…', 20)
FROM search_index
WHERE search_index MATCH :query
ORDER BY rank
LIMIT 50;
```

### 5.5 章节/章节摘要/提及索引

- 章节列表：`chapters ORDER BY order`。
- 某实体出场章：`entity_mentions WHERE entity_id=? GROUP BY chapter_id`。
- 摘要树：`summaries WHERE status='active'` 按 scope/level。
- 待处理问题：`review_issues WHERE status='open' ORDER BY severity`。

---

## 6. 版本、迁移、备份与锁

### 6.1 版本化

| 对象 | 方式 |
|---|---|
| 正文 | `chapter_revisions` 树 + `canon_revision_id` 指针 |
| 规划 | `plan_revisions` + `plan_items.version` |
| Bible | `bible_entries.version` + `supersedes_id` |
| 事实 | append-only；旧事实 `superseded`/`retconned`；`superseded_by_id` |
| 锚点 | 审计日志 + 状态；如需可加 `anchor_revisions` |
| 项目设置 | `audit_log` |
| 摘要 | 章冻结；卷/弧 `version` + `superseded` |

### 6.2 Schema 迁移

- `library.db` 与每个 `project.db` 都有 `schema_migrations`。
- 应用启动：检查 library schema；打开项目：检查 project schema。
- `project.schema_version > 应用支持版本` → 拒绝打开（防止写坏）。
- 旧版本 → 先备份（`backups/pre_migration_*`）→ 事务迁移 → 失败回滚并保留备份。
- 迁移脚本只前进；不提供自动降级（回滚用备份）。
- M4 `project.db` 迁移（forward-only）：v4 增加 `chapter_revisions.context_json` 与
  `review_issues.resolution_reason`；v5 增加 `review_runs.prompt_version_id`。旧行保留，
  新列默认 NULL。

### 6.3 备份/恢复

- 自动（M9 已实现，§4.16）：迁移前（严格，失败中止打开）、每日首次打开（`daily`）、其余
  打开前（`auto_open`）、关闭时（`auto_close`，尽力而为）；保留最近 N 份（`app_settings`
  键 `backup_retention`，1–50，默认 5），每次创建备份后清理更旧的行与文件。
- 手动：项目内备份（`backups/`）或导出项目压缩包 `.zip`（`project.json` + WAL 一致
  `project.db` 快照 + `assets/` 等，不含锁/备份/导出快照）；导入压缩包克隆为新项目 id。
- 恢复（M9 已实现）：在临时副本上校验/迁移备份数据库并以原子方式替换 `project.db`（丢弃
  旧 WAL/SHM/journal、同步书库计数），详见 §4.16。
- 库索引丢失：扫描 Workspace 的 `project.json` 重建 `projects` 表（尚未实现）。

### 6.4 并发/锁

- 一个项目同一时间只允许一个写实例。
- `project.lock`：JSON `{pid, host, startedAt, appVersion}`；启动时检测；陈旧锁（进程不存在/超过阈值）允许接管。
- SQLite WAL 支持多读一写；同一进程内用单写队列。
- 多窗口后续：每个窗口打开不同项目；同一项目只读/只允许一个写窗口。

### 6.5 保留策略

- `chapter_revisions`：默认保留全部；超过阈值（如每章 50 个草稿）可归档旧草稿到压缩包。
- `job_events`：保留最近 N 天/最大条数。
- `review_issues`：保留已处理问题；可归档。
- `audit_log`：保留全部（体积小）；可导出。
- `backups`：循环保留；用户可锁定某份。

---

## 7. 容量与性能（目标，待压测验证）

### 7.1 规模假设

- 单书 500 万字 / 1000 章；每章约 5000 字。
- 事实 10 万条；依赖边 50 万条；事件 10 万条；实体提及 50 万条。
- 平均每章 5 个 revision（草稿+定稿）；极端 50 个。

### 7.2 容量估算

| 数据 | 估算 |
|---|---|
| Canon 正文 | 5M 字 × 3 字节 ≈ 15 MB |
| 全部 revision（5×） | ≈ 75 MB |
| 事实 100k × ~300B | ≈ 30 MB |
| 依赖边 500k × ~80B | ≈ 40 MB |
| 事件 100k × ~500B | ≈ 50 MB |
| 提及 500k × ~200B | ≈ 100 MB |
| 审阅问题 100k × ~1KB | ≈ 100 MB |
| 摘要/索引/FTS | ≈ 50–100 MB |
| **合计** | **约 0.4–0.6 GB/项目** |

SQLite 单库可轻松处理；主要成本是 AI，不是存储。

### 7.3 性能目标

| 操作 | 目标 |
|---|---|
| 状态切片（相关实体 ≤ 200） | < 50ms |
| 影响分析（单章，深度 ≤ 20） | < 2s |
| 上下文装配 | < 200ms（不含 AI） |
| 全文检索 | < 100ms |
| 打开 100 万字项目 | < 2s |
| 章节列表/滚动 | 60fps（虚拟化） |

需要的索引：facts 的 `(subject_id, status)`、`(revealed_in_order)`、`(valid_from_tick/to)`；dependencies 双向；mentions `(entity_id, chapter_id)`；chapters `order`；summaries `(scope,target_id,status)`；review_issues `(status,severity)`。

### 7.4 压测方案

- 合成数据生成器：1000 章、5M 字、100k 事实、500k 依赖、100k 事件、50 万提及。
- 场景：状态切片（不同实体规模）、影响分析（1/10/100 个改动事实）、FTS、项目打开、章节切换。
- 记录 p50/p95/p99、DB 大小、索引大小、WAL 增长。
- 失败阈值触发 schema/索引/摘要策略调整。

---

## 8. 数据生命周期

### 8.1 草稿 → 定稿

1. AI/人创建 `chapter_revisions(status='draft')`；
2. 抽取候选事实写 `fact_candidates`，L1 审阅写 `review_runs/issues`；
3. 人定稿：事务内
   - 新 revision `status='canon'`，旧 canon `superseded`；
   - `chapters.canon_revision_id` 更新；
   - 接受/拒绝候选事实 → `facts`；
   - 更新 `entity_mentions`、`summaries`、`search_index`；
   - 写 `audit_log`；
4. 旧草稿保留。

### 8.2 修订 → 影响 → 修复

1. 人改草稿/设定/规划 → 新 revision/候选；
2. 重抽取本章事实 → 与 canon 事实 diff；
3. 建 `change_sets` + `impact_items`；
4. 人确认 → 应用修复 → 新 canon；
5. 旧事实 `superseded`；新事实入账；
6. 增量重审改动章 + 影响章。

M5 已落地第 1–5 步的章节文本与事实纠正路径（`startRevision`/`previewImpact`/修订定稿/
修复草稿/`fact_overrides`），Bible/规划/锚点改动入口、自动增量重审与回滚 UI 留待 M7+；具体
规则见 §4.12。

### 8.2.1 一致性债与 stale 标记

- Canon 定稿是**按章原子提交**，不要求全书一次性一致。
- 每次 canon 定稿或事实修正：`project.ledger_version + 1`。
- 影响分析命中的下游章节：`chapters.consistency_status='stale'`、`stale_since=now`；其 `verified_ledger_version` 保持旧值。
- 修复并重新校验后：`consistency_status='ok'`、`verified_ledger_version=当前 ledger_version`。
- 有 stale 章节时：
  - 允许继续生成/写新章（新章用当前账本，不用 stale 章节的旧状态）；
  - 导出/发布默认阻断，直到无 blocker 级影响项（M6 已实现导出阻断与 Markdown/JSON 快照，
    见 §4.13）；
  - L2/L3 可运行，但结果标注“基于部分未修复内容”（M6 已实现 L2/L3 建议性审阅与待修复章节
    一致性提示，见 §4.13）。
- 回滚：创建新 revision（不删除旧版）→ 重抽取 → 旧事实 `superseded` → 摘要按 revision 重新生成（旧摘要保留）→ 重新跑影响分析 → 下游重新标 stale（M5 提供分支修订与重新定稿；专用回滚 UI 留待 M7+）。

### 8.2.2 人工覆盖与待确认

- 抽取 → 应用 `fact_overrides` → 校验 → 入账/候选（M5 已实现持久 override 与已定稿章节的
  即时事实修正，规则见 §4.12）。
- `pending` 的 `fact_candidates` 不进入状态切片，也不参与 L0 硬校验；UI 显示“待确认 N 条”。章节可以在有 pending 候选时定稿，避免流程卡死。
- 高严重度候选（如主要角色死亡、锚点相关）可按设置升级为“定稿前必须处理”（M7+ 设置项）。
- override 与文本冲突时：账本以 override 为准，M5 写本章高严重度“正文与作者修正不一致”影响项
  并标 stale；UI 让用户改正文、标 claim/不可靠叙述，或进行新的修正（撤销 override 的专用入口
  留待 M7+）。

### 8.3 删除/合并

- 实体：`status='merged'` + `merged_into_id`；不物理删除，保留引用。
- 章节：软删除（status）或移到回收站；不物理删除 Canon。
- 项目：移到回收站/归档；项目文件夹保留，库状态变更。
- 事实：不删除；`status='retconned'` 或 `superseded`。

### 8.4 导入

- 项目文件夹：M8 已实现为克隆导入（校验 manifest/schema/DB → 复制并排除根 `project.lock` →
  新 id/改写 manifest 与 `project.db` 的 `project.id` → 同步计数 → 打开；源不变、失败清理；见 §4.15）。
- Markdown/纯文本：M8 已实现确定性切章 → 建 project/chapters、已批准最小蓝图与定稿章节/摘要
  （导入阶段不调用 AI、不生成事实；见 §4.15）；可选 AI 抽取实体/事实/摘要候选（低置信度进候选）
  与人工确认、Bible 生成留待 M9+。
- DOCX：先转 Markdown（后续）。

---

## 9. 导出格式

### 9.1 人类可读快照

```
export/
├─ manuscript/
│  ├─ 001-第1章-标题.md
│  └─ ...
├─ bible.json
├─ plan.json
├─ facts.jsonl
├─ foreshadows.json
├─ summaries.json
└─ manifest.json
```

- 正文：Markdown（canon 版本）。
- 设定/规划/事实：JSON/YAML，便于 Git/第三方工具阅读。
- 导入时可重建索引；**快照不是主数据**，不保证双向同步。

### 9.2 发布格式

- Markdown / JSON / DOCX / ePub / PDF 全部已实现（DOCX 最小 OOXML、ePub 3 最小出版包见 §4.15；
  PDF 1.4 + 嵌入 TrueType 字体见 §4.17）。未知格式（仅直接调用）在账本启动前以
  `只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照` 拒绝。
- 导出前可选 L3 审计（尚未实现）；导出记录写 `library.db.exports`（`running`→`done`/`error`）。
- 项目压缩包 `.zip`（M9，§4.16）是整项目克隆/分享格式，不属于 Canon 快照，不写 `exports`
  账本，也不进入 `exports/` 目录。

---

## 10. 安全与隐私

- 项目 DB 不存 API key；`ai_providers.key_ref` 仅引用 OS keychain/加密配置。
- 可选 SQLCipher（后续）：整库加密；密钥来自用户口令/OS keychain。
- 日志不含正文/密钥；诊断包需用户显式导出。
- 发送给 AI 的上下文可在 Context Inspector 查看；按 provider 条款提示。
- 备份文件同样敏感；导出/分享前提示用户。

---

## 11. 未决问题

| # | 问题 | 影响 | 建议 |
|---|---|---|---|
| 1 | Markdown 还是 ProseMirror JSON 为正文真相 | 编辑器/导出/分析 | 🟡 Markdown 为真相，JSON 仅编辑器缓存 |
| 2 | 场景是否需要独立表 | 修订/审阅粒度 | 🟡 用 offset 区间表，不建第二份正文 |
| 3 | 事实抽取置信度阈值 | 误报/漏报 | 待标注集测试后定 |
| 4 | `revealed_in_order` 冗余维护 | 章序重排 | 事务内维护；可重建 |
| 5 | 系列共享实体 | 跨库引用 | MVP 不做；预留 series_id |
| 6 | 加密是否 MVP | 安全/复杂度 | 🟡 后续；先做本地/密钥隔离 |
| 7 | 是否把 prompt 全文存入项目 | 可复现/体积/隐私 | 存 hash + version；不存全文 |
| 8 | 审阅问题/事实保留策略 | 体积 | 默认全留；可归档 |
| 9 | SQLite FTS 分词器 | 中文检索质量 | trigram 起步；可换 jieba 扩展 |
| 10 | 多窗口同项目 | 并发 | 单写实例锁；后续再做 |
| 11 | Canon 修订的事务边界 | 一致性/UX | 已定：按章原子提交 + 项目级一致性债（见 01-design §24） |
| 12 | M5 影响分析范围 | 范围/成本 | 已定：章节文本 + 事实纠正；Bible/规划/锚点先粗粒度人工评审 |

---

## 12. 附录：枚举与约定

### 12.1 主要枚举

- 权限模式：`director` / `auto` / `chapter`
- 审阅预设：`fast` / `standard` / `deep`
- 审阅层级：`L0` / `L1` / `L2` / `L3`
- 严重度：`blocker` / `high` / `medium` / `low` / `info`
- 叙事模式：`reality` / `flashback` / `dream` / `vision` / `hypothetical` / `in_world_fiction` / `unreliable`
- 真值：`true` / `claim` / `belief` / `unknown` / `contradicted`
- 事实状态：`active` / `superseded` / `retconned`
- 认知状态：`knows` / `forgets` / `false_belief` / `suspects`
- 实体类型：`character` / `location` / `faction` / `item` / `ability` / `concept` / `organization` / `event` / `creature` / `deity` / `other`
- 规划层级：`book` / `arc` / `volume` / `chapter` / `scene` / `beat`
- 审阅类别：`consistency` / `knowledge` / `timeline` / `foreshadow` / `plan` / `pacing` / `character` / `prose` / `continuity` / `style` / `safety`

### 12.2 字符偏移

- `scenes.start_offset`/`end_offset`、`review_issues.anchor_start/end` 使用 **UTF-16 码元**偏移（JS string index），与 TipTap/ProseMirror 位置一致；跨语言后端如需码点/字节偏移，在边界转换。
- 文本变更后锚点可能失效；重审/重抽取时重新计算，失效标 `stale`（后续字段）。

### 12.3 时间

- `tick` 是作者定义的单调时间标尺（可为负/0）；不要求真实日历。
- 近似时间用 `time_precision='approx'`，区间可开；只报确定冲突。
- 叙事顺序 `order` 与故事时间 `tick` 分离；倒叙章 `order` 大但 `tick` 小是合法的。

---

## 13. 文档历史

| 版本 | 日期 | 变更 |
|---|---|---|
| 0.1 | 2026-12-13 | 初稿：两层 DB、核心表、查询、迁移、容量、枚举 |
