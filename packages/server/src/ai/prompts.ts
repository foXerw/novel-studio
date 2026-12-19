import {
  FACT_PREDICATES,
  FORESHADOW_ACTIONS,
  KNOWLEDGE_STATUSES,
  L1_CATEGORIES,
  L1_SEVERITIES,
  NARRATIVE_MODES,
  TRUTH_STATUSES,
  type AnchorRow,
  type BlueprintDirection,
  type BlueprintIntake,
  type ChapterContextPreview,
  type ChapterPlan,
  type EntityRow,
  type L1ContextTrimDroppedItems,
  type StyleProfileView
} from '@novel-studio/core'
import type { RecentChapterSummary } from '../repositories/chapterRepository'
import { estimateTokens } from './tokens'
import type { LongReviewContext } from '../services/longReviewContext'
import type { StateSlice } from '../services/stateSlice'
import type { StoryDoctorContext } from '../services/storyDoctorContext'

/**
 * Prompt versions recorded with generated artifacts. Bump a version whenever
 * the corresponding system/user prompt changes so old outputs can be traced.
 */
export const PROMPT_VERSIONS = { intake: 1, blueprint: 3 } as const

/** Prompt version recorded on every AI-generated chapter draft. */
export const CHAPTER_PROMPT_VERSION_ID = 'chapter.generate.v2'

/** Prompt version recorded on every AI-generated impact repair draft. */
export const REPAIR_PROMPT_VERSION_ID = 'chapter.repair.v2'

/** Prompt version recorded on every chapter extraction run. */
export const EXTRACTION_PROMPT_VERSION_ID = 'chapter.extract.v4'

/** Prompt version recorded on every chapter-level (L1) review run. */
export const L1_REVIEW_PROMPT_VERSION_ID = 'chapter.reviewL1.v2'

/** Prompt version recorded on every volume-level (L2) review run. */
export const L2_REVIEW_PROMPT_VERSION_ID = 'volume.reviewL2.v1'

/** Prompt version recorded on every book-level (L3) review run. */
export const L3_REVIEW_PROMPT_VERSION_ID = 'book.reviewL3.v1'

/** Prompt version recorded on every Story Doctor proposal run. */
export const STORY_DOCTOR_PROMPT_VERSION_ID = 'story.doctor.v1'

const JSON_ONLY_RULE = '只输出 JSON，不要 Markdown 围栏，不要任何解释文字。'

/** System prompt for seed intake (`BlueprintIntake`). */
export const INTAKE_SYSTEM = `你是资深中文小说策划编辑。用户会给出一个故事种子，你需要把它提炼为故事种子大纲。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "premise": "核心设定（字符串，不能为空）",
  "anchors": [
    {
      "title": "锚点标题（字符串，不能为空）",
      "description": "锚点说明（字符串）",
      "type": "event | relationship | ending | state | scene",
      "hardness": "must | should"
    }
  ],
  "gaps": ["尚未确定、需要在后续创作中补齐的问题（字符串）"],
  "directions": [
    {
      "id": "d1",
      "title": "方向标题（字符串，不能为空）",
      "tone": "基调（字符串）",
      "summary": "方向简介（字符串）"
    }
  ]
}

要求：
- premise 简洁、有画面感，不要复述种子原文。
- anchors 数量为 3–8 个，优先给出 must 级关键锚点，type 与 hardness 只能取上面列出的值。
- gaps 数量为 3–6 个。
- directions 数量为 2–3 个，id 依次为 d1、d2、d3，保持简短稳定；每个方向都必须有 title、tone、summary。
- 语言要求：叙事内容使用中文；但枚举与结构字段的值必须使用上面列出的英文原值（例如 must、should、event、character、trait、volume、chapter），不要翻译这些值。`

/** System prompt for full blueprint generation (`BlueprintDraft`). */
export const BLUEPRINT_SYSTEM = `你是资深中文小说策划编辑。你会收到故事种子大纲和用户选定的创作方向，请输出完整的故事蓝图。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "premise": "故事核心设定（字符串，不能为空）",
  "storyContract": {
    "genre": "类型",
    "tone": "基调",
    "themes": ["主题"],
    "audience": "目标读者",
    "endingDirection": "结局走向"
  },
  "entities": [
    {
      "key": "稳定实体键，如 e1、e2",
      "type": "character | location | faction | item | ability | concept | organization | event | creature | deity | other",
      "name": "名称（字符串，不能为空）",
      "aliases": ["别名"],
      "summary": "简介"
    }
  ],
  "bibleEntries": [
    {
      "entityKey": "关联实体键或 null",
      "kind": "trait | rule | axiom | constraint | background | voice | other",
      "title": "条目标题（字符串，不能为空）",
      "content": "条目内容"
    }
  ],
  "anchors": [
    {
      "title": "锚点标题（字符串，不能为空）",
      "description": "锚点说明",
      "type": "event | relationship | ending | state | scene",
      "hardness": "must | should",
      "targetChapterStart": 1,
      "targetChapterEnd": 3
    }
  ],
  "plan": [
    {
      "key": "v1",
      "level": "volume | arc | chapter",
      "title": "标题（字符串，不能为空）",
      "summary": "摘要",
      "beats": ["情节节拍"],
      "children": [
        {
          "key": "v1c1",
          "level": "chapter",
          "title": "章标题（字符串，不能为空）",
          "summary": "章摘要",
          "beats": ["情节节拍 1", "情节节拍 2"],
          "children": []
        }
      ]
    }
  ]
}

要求：
- storyContract 必须完整包含 genre、tone、themes、audience、endingDirection。
- entities 数量为 4–12 个，key 稳定且唯一（e1、e2…）。
- bibleEntries 数量为 5–15 条；entityKey 必须引用已存在的 entities.key，或为 null。
- anchors 的 hardness 同时包含 must 与 should。延迟揭晓的剧情必须填写 targetChapterStart 与 targetChapterEnd，使用全书从 1 开始的章序，起止章都包含在内。
- 严格保留原始种子中的“必留”条目，写进 constraint 类型的设定。秘密只写在对应锚点中，故事核心、人物简介、通用设定和前期计划中仅写可见线索。
- 优先遵守作者原始种子中明确的卷数与章数。未指定篇幅时建议 1–3 卷、每卷 3–8 章。卷内章节必须放进 children，每章 children 为空数组。
- 每章用 1–4 条 beats 列出必须发生的动作，核对谁做了什么、物件名称、主要角色和秘密的首次揭晓章。所有参与关键动作的人物与物件都要列入 entities。
- 计划项使用稳定 key：卷为 v1、v2…，章为 v1c1、v1c2…（父级 key + c + 序号）；使用嵌套 children 表达层级。
- 语言要求：叙事内容使用中文；但枚举与结构字段的值必须使用上面列出的英文原值（例如 must、should、event、character、trait、volume、chapter），不要翻译这些值。`

const DISCLOSURE_RULES = `以本章可见信息为限。锚点在指定范围内只兑现一次，先核对前文。铺垫只能描写线索，不得提前揭晓。
只有明确标为“知道”或亲历并理解的角色才可使用该信息。世界事实、他人所知、怀疑、误信、未知均不得当作该角色已知的事实。遵守作者必留约束。`

/** System prompt for chapter draft generation (`ChapterDraft`). */
export const CHAPTER_SYSTEM = `你是资深中文小说作者。你会收到本章已批准的规划、故事核心、Bible 设定、实体、锚点与近章上下文，请据此写出本章正文并给出本章摘要。

${DISCLOSURE_RULES}

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "content": "本章正文（中文字符串，不能为空）",
  "summary": "本章摘要（中文字符串，不能为空）"
}

要求：
- content 为本章正文，长度为 2500–3500 个中文字符。
- summary 为本章摘要，长度为 150–250 个中文字符。
- 正文与摘要必须使用中文叙事，不要输出 Markdown 标题、列表或任何解释文字。
- 必须严格服从已批准的本章计划（标题、摘要与节拍）、锚点与 Bible 设定：不得偏离节拍，不得违背设定，不得提前写出后续章节才会发生的事。`

/** System prompt for minimal impact-driven chapter repair drafts (`ChapterDraft`). */
export const REPAIR_SYSTEM = `你是资深中文小说作者与连续性修订编辑。你会收到上游修订造成的章节一致性影响说明（位于“作者指令”一节），以及本章已批准的规划、故事核心、Bible 设定、实体、锚点、状态切片、近章摘要与“本章现有正文”一节中的当前定稿正文。请以“本章现有正文”为基础做最小幅度修订，消除所指出的一致性问题。

${DISCLOSURE_RULES}

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "content": "修订后的本章正文（中文字符串，不能为空）",
  "summary": "修订后的本章摘要（中文字符串，不能为空）"
}

要求：
- content 为修订后的完整本章正文，长度为 2500–3500 个中文字符。
- summary 为修订后的本章摘要，长度为 150–250 个中文字符。
- 只做解决该一致性影响所需的最小修改：保留本章计划（标题、摘要与节拍）、已批准锚点、Bible 设定与上下文事实，并保留“本章现有正文”中与影响无关的段落、作者文风与既有情节，不重写无关段落，不新增未计划的重大情节。
- 必须直接回应“作者指令”中的修复目标、建议与证据，消除与上游事实或伏笔的矛盾；不得提前写出后续章节才会发生的事。
- 正文与摘要必须使用中文叙事，不要输出 Markdown 标题、列表或任何解释文字。`

/** Enum values the model may emit, rendered from the core enums. */
const EXTRACTION_ENUM_LINES = [
  `- predicate 只能取：${FACT_PREDICATES.join('、')}。`,
  `- narrativeMode 只能取：${NARRATIVE_MODES.join('、')}。`,
  `- truthStatus 只能取：${TRUTH_STATUSES.join('、')}。`,
  `- knowledge.status 只能取：${KNOWLEDGE_STATUSES.join('、')}。`,
  `- foreshadow.action 只能取：${FORESHADOW_ACTIONS.join('、')}。`
].join('\n')

/** System prompt for chapter extraction (`ChapterExtraction`). */
export const EXTRACTION_SYSTEM = `你是资深中文小说编辑与连续性审校。你会收到一章正文、已知实体清单（id、名称、别名）、已批准的故事锚点与章节序号，请从正文中抽取本章的事实、事件、认知（谁得知、误解或忘记什么）与伏笔，并给出本章的故事时间。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "facts": [
    {
      "subjectId": "已知实体 id",
      "predicate": "${FACT_PREDICATES.join(' | ')}",
      "objectId": "已知实体 id 或 null",
      "value": "字符串或 null",
      "validFromTick": 整数或 null,
      "validToTick": 整数或 null,
      "timePrecision": "exact | approx | unknown",
      "narrativeMode": "${NARRATIVE_MODES.join(' | ')}",
      "truthStatus": "${TRUTH_STATUSES.join(' | ')}",
      "quote": "证据行编号，如 L1",
      "confidence": 0.0
    }
  ],
  "events": [
    {
      "title": "事件标题（不能为空）",
      "description": "事件说明",
      "participantIds": ["已知实体 id"],
      "locationId": "已知实体 id 或 null",
      "storyTick": 整数或 null,
      "narrativeMode": "同上枚举",
      "truthStatus": "同上枚举",
      "quote": "证据行编号，如 L1",
      "confidence": 0.0
    }
  ],
  "knowledge": [
    {
      "characterId": "已知实体 id",
      "targetType": "entity | secret | other",
      "targetId": "已知实体 id 或 null",
      "propositionText": "字符串或 null",
      "learnedAtTick": 整数或 null,
      "status": "${KNOWLEDGE_STATUSES.join(' | ')}",
      "quote": "证据行编号，如 L1",
      "confidence": 0.0
    }
  ],
  "foreshadows": [
    {
      "action": "${FORESHADOW_ACTIONS.join(' | ')}",
      "title": "伏笔标题（不能为空）",
      "description": "伏笔说明",
      "relatedEntityIds": ["已知实体 id"],
      "dueByChapterOrder": 整数或 null,
      "quote": "证据行编号，如 L1",
      "confidence": 0.0
    }
  ],
  "chapterTime": {
    "label": "本章故事时间标签或 null",
    "startTick": 整数或 null,
    "endTick": 整数或 null
  }
}

要求：
- 只输出上面的 JSON；不要输出 Markdown 围栏、注释或解释文字。
- 实体使用本次清单的短编号，例如 E1。不要输出名称或其他编号作为 id。
- 有物件交接时，先核对接收人和交接结果。用 owns 表示本章结尾明确持有的物件，subjectId 填持有人编号，objectId 填物件编号，value 填 null。选择明确写出交接动作的一行。只提到、想要或使用不等于持有。不要推断法律所有权。
- 只能引用“已知实体”清单里出现过的 id；不得创建新实体，不得发明、改写或猜测 id。subjectId、objectId、participantIds、locationId、characterId、targetId（targetType 为 entity 时）与 relatedEntityIds 都必须来自清单，可空字段可以为 null。
- 正文每段开头的 [L数字] 是证据行号。每条记录的 quote 只填最能支持该记录的一个行号，例如 "L3"，系统会逐字取回该行原文给作者确认。不要改写原文或虚构行号。
${EXTRACTION_ENUM_LINES}
- confidence 为 0 到 1 之间的小数；不确定时降低 confidence，不要编造。
- 只报告本章正文明确支持的内容；不要推断后续章节，不要补充正文没有写出的因果、动机或未来计划。
- 叙事模式：现实发生用 reality；回忆/插叙用 flashback；梦境用 dream；幻象/预知用 vision；假设/想象用 hypothetical；书中书/故事内虚构用 in_world_fiction；不可靠叙述用 unreliable。
- 真值：叙述明确属实且在世界内为真用 true；转述、传闻、猜测用 claim；人物相信但未必为真用 belief；无法判断用 unknown；被文本否定用 contradicted。不要把一切都当作 reality/true。
- storyTick 是故事内时间，不是章节序号；无法确定故事时间时用 null，timePrecision 用 unknown。
- fact 的 predicate 语义：has_ability 拥有能力；owns 持有物品；located_at 位于某地；alive 存活状态（value 用 “true”/“false”）；status 身份或状态；relation 关系（objectId 指向关系对象，或 value 描述关系）；knows 知晓（objectId 指向被知晓实体）；member_of 属于组织；goal 目标；condition 身体或精神状况；uses_ability 使用能力；uses_item 使用物品。
- knowledge 的 targetType 只能是 entity/secret/other：targetType 为 entity 时 targetId 必须是已知实体 id；targetType 为 secret/other 时 targetId 用 null，并用 propositionText 描述角色所知、所信或误解的内容。
- foreshadow 的 action：plant 为新埋、mention 为提及、payoff 为回收；dueByChapterOrder 是计划回收的章节序号（整数）或 null。
- event 的 participantIds 可以为空数组；locationId 未知时用 null。
- 语言要求：叙事内容使用中文；但枚举与结构字段的值必须使用上面列出的英文原值，不要翻译。`

export const SUMMARY_EXTRACTION_VERSION_ID = 'chapter.extract.with-summary.v4'
export const SUMMARY_EXTRACTION_SYSTEM = EXTRACTION_SYSTEM.replace(
  '  "facts": [',
  '  "summary": "按正文先后顺序写 150–250 字中文摘要。逐项写清谁做了什么、关键物件从谁转给谁、结尾谁持有、哪些秘密已揭晓。只写正文明确发生的事",\n  "facts": ['
)

/** User prompt for seed intake. The seed is included verbatim. */
export function buildIntakePrompt(seed: string): string {
  return `故事种子：
${seed}

请基于以上故事种子生成故事种子大纲：premise（核心设定）、3–8 个 anchors（故事锚点）、3–6 个 gaps（待补全问题）和 2–3 个 directions（创作方向，id 为 d1、d2…）。只输出 JSON，不要 Markdown 围栏。`
}

/** User prompt for blueprint generation, including the chosen direction. */
export function buildBlueprintPrompt(
  intake: BlueprintIntake,
  direction: BlueprintDirection,
  seed?: string
): string {
  const original = seed?.trim() ? `作者原始种子（优先保留“必留”约束）：\n${seed}\n\n` : ''
  return `${original}故事种子大纲：
${JSON.stringify(intake, null, 2)}

选定的创作方向：
${JSON.stringify(direction, null, 2)}

请基于以上故事种子大纲与创作方向生成完整故事蓝图：storyContract、4–12 个 entities、5–15 条 bibleEntries、must/should 锚点，以及 1–3 卷、每卷 3–8 章、每章 1–4 个 beats 的嵌套 plan。保留并落实大纲中的锚点。只输出 JSON，不要 Markdown 围栏。`
}

/**
 * User prompt for chapter generation: every included context section, in
 * order, rendered under a `## <label>` header. Sections the context budget
 * marked as not included are omitted entirely.
 */
export function buildChapterPrompt(preview: ChapterContextPreview): string {
  return preview.sections
    .filter((section) => section.included)
    .map((section) => `## ${section.label}\n${section.content}`)
    .join('\n\n')
}

/**
 * Anchor fields the extraction prompt renders. A `BlueprintView` `AnchorRow`
 * is structurally assignable; target chapters are optional so callers that do
 * not expose them still satisfy the type.
 */
export interface ExtractionPromptAnchor {
  title: string
  description: string
  targetChapterStart?: number | null
  targetChapterEnd?: number | null
}

/** Story-time baseline of the nearest earlier canon chapter. */
export interface ExtractionPromptPriorStoryTime {
  label: string | null
  endTick: number | null
}

export interface ExtractionPromptInput {
  chapterTitle: string
  content: string
  entities: readonly EntityRow[]
  /** Already filtered to approved anchors by the caller. */
  anchors: readonly ExtractionPromptAnchor[]
  chapterOrder: number
  /** Anchors the chapter's tick scale to prior canon when present. */
  priorStoryTime?: ExtractionPromptPriorStoryTime | null
}

function formatEntityLine(entity: EntityRow): string {
  const aliases = entity.aliases.length === 0 ? '无' : entity.aliases.join('、')
  return `- id：${entity.id}；类型：${entity.type}；名称：${entity.name}；别名：${aliases}`
}

function formatTargetRange(anchor: ExtractionPromptAnchor): string | null {
  const start = anchor.targetChapterStart ?? null
  const end = anchor.targetChapterEnd ?? null
  if (start !== null && end !== null) {
    return start === end ? `第 ${start} 章` : `第 ${start} 章至第 ${end} 章`
  }
  if (start !== null) {
    return `第 ${start} 章`
  }
  if (end !== null) {
    return `至第 ${end} 章`
  }
  return null
}

function formatAnchorLine(anchor: ExtractionPromptAnchor): string {
  const description = anchor.description.trim() === '' ? '无' : anchor.description.trim()
  const target = formatTargetRange(anchor)
  // Anchors without target ranges omit the clause instead of printing 未指定.
  return target === null
    ? `- 标题：${anchor.title}；说明：${description}`
    : `- 标题：${anchor.title}；说明：${description}；目标章节：${target}`
}

function formatPriorStoryTime(prior: ExtractionPromptPriorStoryTime): string {
  const label = prior.label !== null && prior.label.trim() !== '' ? prior.label.trim() : '未标注'
  const end = prior.endTick !== null ? String(prior.endTick) : '未知'
  return `- 时间标签：${label}；结束刻：${end}`
}

/**
 * User prompt for chapter extraction: the known entity roster (ids, names,
 * aliases), the approved anchors with their target chapter ranges, the prior
 * canon chapter's story time, the chapter story-time slot to fill, and the
 * verbatim chapter text.
 */
export function buildExtractionPrompt(input: ExtractionPromptInput): string {
  const entities =
    input.entities.length === 0
      ? '- （无已知实体；不得创建新实体，无法引用实体 id 的条目应省略。）'
      : input.entities.map(formatEntityLine).join('\n')
  const anchors =
    input.anchors.length === 0
      ? '- （无已批准锚点。）'
      : input.anchors.map(formatAnchorLine).join('\n')
  const priorStoryTime = input.priorStoryTime ?? null
  const priorSection =
    priorStoryTime === null
      ? '- （没有更早的已定稿章节，本章可从任意整数 tick 开始。）'
      : formatPriorStoryTime(priorStoryTime)
  const monotonicRule =
    priorStoryTime !== null && priorStoryTime.endTick !== null
      ? `- 故事时间 tick 是全书的全局刻度，必须单调递增：本章 chapterTime.startTick 必须大于或等于上一已定稿章节的结束刻 ${priorStoryTime.endTick}；startTick 不得晚于 endTick。若本章故事时间无法确定，三项均可为 null。`
      : '- 故事时间 tick 是全书的全局刻度，必须单调递增：没有上一已定稿章节的结束刻时，本章可从任意整数开始；startTick 不得晚于 endTick。若本章故事时间无法确定，三项均可为 null。'

  return `请从本章正文中抽取事实、事件、认知与伏笔。

## 本章
第 ${input.chapterOrder} 章：${input.chapterTitle}

## 上一已定稿章节的故事时间
${priorSection}

## 已知实体（id / 名称 / 别名）
${entities}

## 已批准锚点
${anchors}

## 正文
${input.content}

## 输出要求
${JSON_ONLY_RULE}
- 只能使用已知实体清单中的 id；不得创建新实体，不得发明或猜测 id。
- 优先记录物件交接和人物认知变化。没有证据的类别返回空数组。
- 每条记录的 quote 只填 L 开头的证据行号，不要抄写原文。应用会按编号逐字提取正文，行号不要写进摘要。
${EXTRACTION_ENUM_LINES}
- chapterTime 填写本章故事时间（label、startTick、endTick）；无法确定时用 null。
${monotonicRule}
- 只报告正文明确支持的内容；不要推断后续章节。梦境、回忆、幻觉、传闻、谎言与不可靠叙述必须如实标注 narrativeMode 与 truthStatus（claim/belief 等），不要把一切当作现实。`
}

// ---------------------------------------------------------------------------
// Chapter-level (L1) review
// ---------------------------------------------------------------------------

/**
 * Review rubric handed to the L1 model. Hard dimensions carry the most weight
 * but L1 issues are advisory: every finding is a suggestion, never a gate.
 */
export const L1_REVIEW_RUBRIC = `硬性维度（优先检查，仍需给出原文依据；只作为建议，不阻断定稿）：
- 一致性（consistency）：人物状态、物品归属、地点与关系是否与状态切片、本章计划和已批准设定一致。
- 因果（causality）：动机、选择与结果之间是否有可信的因果链，是否存在无铺垫的转折。
- 时间线（timeline）：事件先后、时间跨度与已建立的故事时间是否自洽。
- 认知（knowledge）：角色是否知道了不该知道的信息，或表现出与已知认知状态矛盾的行为。
- 伏笔（foreshadow）：已埋设伏笔的提及与回收是否自然，是否出现缺少埋设的回收或明显遗忘。
- 锚点（anchors）：本章是否偏离已批准锚点与本章计划的标题、摘要、节拍。

软性维度（只给改进建议，绝不阻断定稿）：
- 节奏（pacing）：场景张弛、信息密度，是否存在拖沓或仓促。
- 钩子（hooks）：章末是否留下有效的悬念、反转、情绪或新信息。
- 人物弧（character arc）：主要人物的欲望、恐惧、缺陷或关系是否在本章有可感的变化。
- 对话（dialogue）：对话是否符合人物声音，是否出现“谁都能说”的台词。
- 文风（style）：叙述视角、时态、句长与用词是否稳定统一。
- 情感（emotion）：情绪转折是否可信、有层次，而非直接宣告。
- 原创性（originality）：桥段与意象是否落入陈词滥调。
- AI 味（AI-flavor）：是否出现重复句式、空泛总结、过度比喻或明显的模型腔。`

/** System prompt for chapter-level L1 review (`L1Review`). */
export const L1_REVIEW_SYSTEM = `你是资深中文小说编辑，负责章级（L1）语义审阅。你会收到本章正文、本章计划、已批准锚点、审阅时的状态切片（世界事实、不确定信息、角色认知、伏笔）、近章摘要、审阅标准，以及在作者已保存文风档案时提供的“文风档案与禁用表达”一节。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
{
  "issues": [
    {
      "severity": "${L1_SEVERITIES.join(' | ')}",
      "category": "${L1_CATEGORIES.join(' | ')}",
      "title": "问题标题（字符串，不能为空）",
      "description": "问题说明（字符串）",
      "suggestion": "修改建议（字符串）",
      "anchorQuote": "本章正文中逐字出现的原文（≤300 字）或 null",
      "confidence": 0.0
    }
  ]
}

要求：
- 只报告问题，不写赞美、通过评语或总结；没有问题时输出 {"issues": []}。
- 审阅是建议性质，不阻断定稿：不要输出“必须修复”“不能定稿”之类的阻断指令。
- severity 只能取 ${L1_SEVERITIES.join('、')}；category 只能取 ${L1_CATEGORIES.join('、')}。枚举值必须使用上面的英文原值，不要翻译。
- 每条问题都必须有非空 title、description 与可执行的 suggestion。
- anchorQuote 必须是从本章正文逐字复制的连续文字（1–300 字），不得改写、拼接、省略或使用省略号；无法引用具体原文时必须为 null。正文中找不到的引文会被系统丢弃。
- confidence 为 0 到 1 之间的小数；证据不足时降低 confidence，不要编造。
- 若提示中包含“文风档案与禁用表达”一节，请对照其中的视角、时态、叙述距离、语气、句长节奏、用词偏好、对话风格、禁用表达与风格样章，检查本章是否保持文风一致；使用禁用表达或偏离文风时，以 style 类问题提出建议。
- 只依据本章正文、本章计划、已批准锚点、状态切片与近章摘要判断；不要推断后续章节。
- 语言要求：标题、说明与建议使用中文；severity 与 category 必须使用上面列出的英文原值，不要翻译。`

/** Inputs for the L1 user prompt. `entities` resolves state-slice ids to names. */
export interface L1ReviewPromptInput {
  chapter: { order: number; title: string; content: string }
  plan: ChapterPlan
  anchors: readonly AnchorRow[]
  entities: readonly EntityRow[]
  stateSlice: StateSlice
  recentSummaries: readonly RecentChapterSummary[]
  rubric: string
  /** Saved project style profile; renders the style section when present. */
  styleProfile?: StyleProfileView | null
}

function entityLabel(entities: ReadonlyMap<string, EntityRow>, id: string | null): string {
  if (id === null) {
    return '无'
  }
  const entity = entities.get(id)
  return entity === undefined ? `未知实体（${id}）` : `${entity.name}（${id}）`
}

function formatTickRange(fact: StateSlice['worldFacts'][number]): string {
  if (fact.validFromTick === null && fact.validToTick === null) {
    return '不限'
  }
  const from = fact.validFromTick === null ? '不限' : String(fact.validFromTick)
  const to = fact.validToTick === null ? '不限' : String(fact.validToTick)
  return `${from} 至 ${to}`
}

function formatStateFactLine(
  fact: StateSlice['worldFacts'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  return `- 主体：${entityLabel(entities, fact.subjectId)}；谓词：${fact.predicate}；对象：${entityLabel(entities, fact.objectId)}；值：${fact.value ?? '无'}；真值：${fact.truthStatus}；叙事模式：${fact.narrativeMode}；有效时间：${formatTickRange(fact)}`
}

function formatKnowledgeLine(
  item: StateSlice['knowledge'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  const learned =
    item.learnedInOrder === null ? '未知' : `第 ${item.learnedInOrder} 章`
  return `- 角色：${entityLabel(entities, item.characterId)}；状态：${item.status}；目标：${entityLabel(entities, item.targetId)}；内容：${item.propositionText ?? '无'}；得知于：${learned}`
}

function formatForeshadowLine(item: StateSlice['foreshadows'][number]): string {
  const planted = item.plantedInOrder === null ? '未知' : `第 ${item.plantedInOrder} 章`
  const due = item.dueByOrder === null ? '未指定' : `第 ${item.dueByOrder} 章`
  return `- 标题：${item.title}；状态：${item.status}；重要度：${item.importance}；埋设于：${planted}；计划回收：${due}；说明：${item.description ?? '无'}`
}

function droppedFactLabel(
  fact: StateSlice['worldFacts'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  return `主体：${entityLabel(entities, fact.subjectId)}；谓词：${fact.predicate}；对象：${entityLabel(entities, fact.objectId)}；值：${fact.value ?? '无'}`
}

function droppedKnowledgeLabel(
  item: StateSlice['knowledge'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  return `角色：${entityLabel(entities, item.characterId)}；目标：${entityLabel(entities, item.targetId)}；内容：${item.propositionText ?? '无'}`
}

function l1DroppedItemLabels(
  key: L1CountedContextKey,
  items: readonly unknown[],
  dropCount: number,
  fromStart: boolean,
  entities: ReadonlyMap<string, EntityRow>
): string[] {
  if (dropCount === 0) return []
  const dropped = fromStart ? items.slice(0, dropCount) : items.slice(items.length - dropCount)
  switch (key) {
    case 'recentSummaries':
      return (dropped as RecentChapterSummary[]).map(
        (summary) => `第 ${summary.chapterOrder} 章《${summary.chapterTitle}》`
      )
    case 'foreshadows':
      return (dropped as StateSlice['foreshadows']).map((item) => item.title)
    case 'claims':
      return (dropped as StateSlice['claims']).map((fact) => droppedFactLabel(fact, entities))
    case 'worldFacts':
      return (dropped as StateSlice['worldFacts']).map((fact) => droppedFactLabel(fact, entities))
    case 'knowledge':
      return (dropped as StateSlice['knowledge']).map((item) =>
        droppedKnowledgeLabel(item, entities)
      )
    case 'anchors':
      return (dropped as AnchorRow[]).map((anchor) => anchor.title)
  }
}

function renderLines<T>(
  items: readonly T[],
  format: (item: T) => string,
  empty: string
): string {
  return items.length === 0 ? empty : items.map(format).join('\n')
}

/**
 * Renders non-empty style profile fields as labeled lines. Shared by the
 * generation context `style` section and the L1 review prompt section.
 */
export function formatStyleProfileLines(profile: StyleProfileView): string {
  const lines: string[] = []
  const addLine = (label: string, value: string): void => {
    const trimmed = value.trim()
    if (trimmed !== '') {
      lines.push(`${label}：${trimmed}`)
    }
  }
  addLine('视角', profile.pov)
  addLine('时态', profile.tense)
  addLine('叙述距离', profile.narrativeDistance)
  addLine('语气', profile.tone)
  addLine('句长节奏', profile.sentenceRhythm)
  addLine('用词偏好', profile.vocabulary)
  addLine('对话风格', profile.dialogueStyle)
  const bannedPhrases = profile.bannedPhrases
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase !== '')
  if (bannedPhrases.length > 0) {
    lines.push(`禁用表达：${bannedPhrases.join('、')}`)
  }
  addLine('风格样章', profile.sampleText)
  return lines.join('\n')
}

function renderStyleProfileSection(profile: StyleProfileView | null): string {
  if (profile === null) {
    return ''
  }
  const lines = formatStyleProfileLines(profile)
  return lines === ''
    ? '## 文风档案与禁用表达\n\n'
    : `## 文风档案与禁用表达\n${lines}\n\n`
}

interface L1EmptyMarkers {
  anchors: string
  summaries: string
  worldFacts: string
  claims: string
  knowledge: string
  foreshadows: string
}

const L1_EMPTY_MARKERS: L1EmptyMarkers = {
  anchors: '- （无已批准锚点。）',
  summaries: '- （无近章摘要。）',
  worldFacts: '- （无已确认的世界事实。）',
  claims: '- （无传闻或不确定信息。）',
  knowledge: '- （无角色认知记录。）',
  foreshadows: '- （无伏笔记录。）'
}

/** Placeholder for a section whose rows were all dropped to fit the token budget. */
const L1_DROPPED_MARKER = '- （已省略）'

function renderL1ReviewPrompt(input: L1ReviewPromptInput, markers: L1EmptyMarkers): string {
  const entities = new Map(input.entities.map((entity) => [entity.id, entity]))
  const anchors =
    input.anchors.length === 0
      ? markers.anchors
      : input.anchors
          .map(
            (anchor) =>
              `- 标题：${anchor.title}；类型：${anchor.type}；硬度：${anchor.hardness}；说明：${anchor.description.trim() === '' ? '无' : anchor.description.trim()}`
          )
          .join('\n')
  const summaries =
    input.recentSummaries.length === 0
      ? markers.summaries
      : input.recentSummaries
          .map(
            (summary) =>
              `- 第 ${summary.chapterOrder} 章《${summary.chapterTitle}》：${summary.content}`
          )
          .join('\n')
  const beats =
    input.plan.beats.length === 0
      ? '- （无结构化节拍。）'
      : input.plan.beats.map((beat) => `- ${beat}`).join('\n')
  const worldFacts = renderLines(
    input.stateSlice.worldFacts,
    (fact) => formatStateFactLine(fact, entities),
    markers.worldFacts
  )
  const claims = renderLines(
    input.stateSlice.claims,
    (claim) => formatStateFactLine(claim, entities),
    markers.claims
  )
  const knowledge = renderLines(
    input.stateSlice.knowledge,
    (item) => formatKnowledgeLine(item, entities),
    markers.knowledge
  )
  const foreshadows = renderLines(
    input.stateSlice.foreshadows,
    formatForeshadowLine,
    markers.foreshadows
  )
  const styleSection = renderStyleProfileSection(input.styleProfile ?? null)

  return `请对本章进行章级（L1）语义审阅。

## 本章
第 ${input.chapter.order} 章：${input.chapter.title}

## 本章计划
标题：${input.plan.title}
摘要：${input.plan.summary}
节拍：
${beats}

## 已批准锚点
${anchors}

## 状态切片（第 ${input.chapter.order} 章之前）
### 世界事实
${worldFacts}
### 不确定信息
${claims}
### 角色认知
${knowledge}
### 伏笔
${foreshadows}

## 近章摘要
${summaries}

${styleSection}## 审阅标准
${input.rubric}

## 正文
${input.chapter.content}

## 输出要求
${JSON_ONLY_RULE}
- 只输出 {"issues": [...]}；没有问题时输出 {"issues": []}。
- severity 只能取 ${L1_SEVERITIES.join('、')}；category 只能取 ${L1_CATEGORIES.join('、')}。
- anchorQuote 必须逐字出现在正文中（≤300 字）或为 null；confidence 为 0 到 1 之间的小数。
- 只报告问题，不写赞美；所有建议都不阻断定稿。`
}

/**
 * User prompt for chapter-level L1 review: the chapter plan, approved anchors,
 * the prior state slice with entity names resolved, recent canon summaries,
 * the optional style profile section, the rubric, the verbatim chapter body,
 * and strict JSON output rules.
 */
export function buildL1ReviewPrompt(input: L1ReviewPromptInput): string {
  return renderL1ReviewPrompt(input, L1_EMPTY_MARKERS)
}

/** Default estimated-token budget for the whole L1 review user prompt (~1.6 万 token/章). */
export const L1_REVIEW_CONTEXT_BUDGET_TOKENS = 16_000

/** How many context items were omitted (or, for style, whether the section was dropped). */
export interface L1ReviewDroppedContext {
  recentSummaries: number
  foreshadows: number
  claims: number
  knowledge: number
  worldFacts: number
  anchors: number
  styleProfile: boolean
}

/** Budgeted L1 prompt plus the deterministic trimming outcome. */
export interface L1ReviewBudgetResult {
  prompt: string
  estimatedTokens: number
  budgetTokens: number
  dropped: L1ReviewDroppedContext
  /** Labels of the dropped items, grouped like `dropped`. */
  droppedItems: L1ContextTrimDroppedItems
}

interface L1WorkingContext {
  recentSummaries: RecentChapterSummary[]
  foreshadows: StateSlice['foreshadows']
  claims: StateSlice['claims']
  knowledge: StateSlice['knowledge']
  worldFacts: StateSlice['worldFacts']
  anchors: AnchorRow[]
  styleProfile: StyleProfileView | null
}

type L1CountedContextKey =
  | 'recentSummaries'
  | 'foreshadows'
  | 'claims'
  | 'knowledge'
  | 'worldFacts'
  | 'anchors'

function normalizeL1Budget(budgetTokens: number): number {
  if (!Number.isFinite(budgetTokens) || budgetTokens < 0) {
    return L1_REVIEW_CONTEXT_BUDGET_TOKENS
  }
  return Math.floor(budgetTokens)
}

/**
 * Builds the L1 review prompt within an estimated-token budget.
 *
 * When the full prompt already fits, it is returned byte-identical to
 * `buildL1ReviewPrompt`. Otherwise trimmable context is dropped greedily in a
 * fixed priority order — recent summaries oldest-first, foreshadows, claims,
 * knowledge, the style profile section, world facts, then approved anchors,
 * each from the tail — removing only the minimal number of items per category
 * needed to fit. The chapter body, plan, rubric, and output rules are never
 * trimmed. Sections emptied by trimming render `- （已省略）`.
 */
export function buildBudgetedL1ReviewPrompt(
  input: L1ReviewPromptInput,
  budgetTokens: number = L1_REVIEW_CONTEXT_BUDGET_TOKENS
): L1ReviewBudgetResult {
  const budget = normalizeL1Budget(budgetTokens)
  const initial: L1WorkingContext = {
    recentSummaries: [...input.recentSummaries],
    foreshadows: [...input.stateSlice.foreshadows],
    claims: [...input.stateSlice.claims],
    knowledge: [...input.stateSlice.knowledge],
    worldFacts: [...input.stateSlice.worldFacts],
    anchors: [...input.anchors],
    styleProfile: input.styleProfile ?? null
  }
  const markerFor = (hadItems: boolean, keptCount: number, fallback: string): string =>
    hadItems && keptCount === 0 ? L1_DROPPED_MARKER : fallback
  const render = (state: L1WorkingContext): string =>
    renderL1ReviewPrompt(
      {
        ...input,
        recentSummaries: state.recentSummaries,
        anchors: state.anchors,
        stateSlice: {
          ...input.stateSlice,
          worldFacts: state.worldFacts,
          claims: state.claims,
          knowledge: state.knowledge,
          foreshadows: state.foreshadows
        },
        styleProfile: state.styleProfile
      },
      {
        anchors: markerFor(
          initial.anchors.length > 0,
          state.anchors.length,
          L1_EMPTY_MARKERS.anchors
        ),
        summaries: markerFor(
          initial.recentSummaries.length > 0,
          state.recentSummaries.length,
          L1_EMPTY_MARKERS.summaries
        ),
        worldFacts: markerFor(
          initial.worldFacts.length > 0,
          state.worldFacts.length,
          L1_EMPTY_MARKERS.worldFacts
        ),
        claims: markerFor(
          initial.claims.length > 0,
          state.claims.length,
          L1_EMPTY_MARKERS.claims
        ),
        knowledge: markerFor(
          initial.knowledge.length > 0,
          state.knowledge.length,
          L1_EMPTY_MARKERS.knowledge
        ),
        foreshadows: markerFor(
          initial.foreshadows.length > 0,
          state.foreshadows.length,
          L1_EMPTY_MARKERS.foreshadows
        )
      }
    )
  const fits = (state: L1WorkingContext): boolean => estimateTokens(render(state)) <= budget

  let state = initial
  const entityMap = new Map(input.entities.map((entity) => [entity.id, entity]))
  const dropped: L1ReviewDroppedContext = {
    recentSummaries: 0,
    foreshadows: 0,
    claims: 0,
    knowledge: 0,
    worldFacts: 0,
    anchors: 0,
    styleProfile: false
  }
  const droppedItems: L1ContextTrimDroppedItems = {
    recentSummaries: [],
    foreshadows: [],
    claims: [],
    knowledge: [],
    worldFacts: [],
    anchors: []
  }

  const dropCategory = (key: L1CountedContextKey, fromStart: boolean): void => {
    const items: readonly unknown[] = state[key]
    const count = items.length
    if (count === 0 || fits(state)) {
      return
    }
    const recordDropped = (dropCount: number): void => {
      dropped[key] = dropCount
      droppedItems[key] = l1DroppedItemLabels(key, items, dropCount, fromStart, entityMap)
    }
    const withDrop = (dropCount: number): L1WorkingContext =>
      ({
        ...state,
        [key]: fromStart ? items.slice(dropCount) : items.slice(0, count - dropCount)
      }) as L1WorkingContext
    const allDropped = withDrop(count)
    if (!fits(allDropped)) {
      state = allDropped
      recordDropped(count)
      return
    }
    let lo = 1
    let hi = count
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (fits(withDrop(mid))) {
        hi = mid
      } else {
        lo = mid + 1
      }
    }
    state = withDrop(lo)
    recordDropped(lo)
  }

  if (!fits(state)) {
    dropCategory('recentSummaries', true)
    dropCategory('foreshadows', false)
    dropCategory('claims', false)
    dropCategory('knowledge', false)
    if (!fits(state) && state.styleProfile !== null) {
      state = { ...state, styleProfile: null }
      dropped.styleProfile = true
    }
    dropCategory('worldFacts', false)
    dropCategory('anchors', false)
  }

  const prompt = render(state)
  return {
    prompt,
    estimatedTokens: estimateTokens(prompt),
    budgetTokens: budget,
    dropped,
    droppedItems
  }
}

// ---------------------------------------------------------------------------
// Long-form volume (L2) and book (L3) review
// ---------------------------------------------------------------------------

/**
 * Shared strict JSON shape for L2/L3 review output, mirroring
 * `LongReviewIssuePayloadSchema`: advisory severities only, no anchor quote.
 */
const LONG_REVIEW_JSON_SHAPE = `{
  "issues": [
    {
      "severity": "${L1_SEVERITIES.join(' | ')}",
      "category": "${L1_CATEGORIES.join(' | ')}",
      "title": "问题标题（字符串，不能为空）",
      "description": "问题说明（字符串）",
      "suggestion": "修改建议（字符串）",
      "chapterOrder": 整数或 null,
      "confidence": 0.0
    }
  ]
}`

const LONG_REVIEW_OUTPUT_RULES = `- 只报告问题，不写赞美、通过评语或总结；没有问题时输出 {"issues": []}。
- 审阅是建议性质，不阻断定稿、提交或导出：severity 只能取 ${L1_SEVERITIES.join('、')}；绝不使用阻断级别，也不要输出“必须修复”“不能定稿”之类的阻断指令。
- category 只能取 ${L1_CATEGORIES.join('、')}。severity 与 category 必须使用上面列出的英文原值，不要翻译。
- 每条问题都必须包含非空 title、description 与可执行的 suggestion，且只包含上面列出的字段，不要添加额外字段。
- confidence 为 0 到 1 之间的小数；证据不足时降低 confidence，不要编造。
- 只依据给定上下文判断；上下文缺失或存在待修复章节时，降低置信度并在说明中注明，不要臆测未提供的正文细节。
- 语言要求：标题、说明与建议使用中文；severity 与 category 必须使用上面列出的英文原值，不要翻译。`

/** System prompt for volume-level L2 review (`LongReviewIssuePayload`). */
export const L2_REVIEW_SYSTEM = `你是资深中文小说编辑，负责卷级（L2）语义审阅。你会收到本卷规划、章节摘要、主要角色、未回收伏笔、卷末状态切片与一致性提示等上下文；不会收到任何章节正文，也不会读取草稿正文。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
${LONG_REVIEW_JSON_SHAPE}

要求：
${LONG_REVIEW_OUTPUT_RULES}
- chapterOrder 必须为 null，或为本卷范围内已定稿（canon）章节的章节序号（整数）；不得引用本卷之外或尚未定稿的章节。
- 审阅重点（均只作为改进建议）：
  - 节奏：本卷整体张弛、高潮分布与信息释放是否拖沓或仓促。
  - 人物弧：主要角色在本卷是否有可信的成长、变化或关系推进。
  - 支线：支线是否服务主线，是否失衡、喧宾夺主或被遗忘。
  - 伏笔：伏笔的埋设与回收是否完整自然，是否存在遗忘或突兀回收。
  - 卷规划与锚点：本卷是否覆盖卷规划与已批准锚点，是否偏离计划节拍。
  - 跨章连续性：跨章的事实、时间线、角色认知与状态是否连续一致。`

/** System prompt for book-level L3 review (`LongReviewIssuePayload`). */
export const L3_REVIEW_SYSTEM = `你是资深中文小说编辑，负责全书（L3）语义审阅。你会收到全书概要、分卷规划、章节摘要、伏笔总览、事实账本概览与一致性提示等上下文；不会收到任何章节正文，也不会读取草稿正文。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构：
${LONG_REVIEW_JSON_SHAPE}

要求：
${LONG_REVIEW_OUTPUT_RULES}
- chapterOrder 必须为 null，或为全书范围内已定稿（canon）章节的章节序号（整数）；不得引用尚未定稿的章节。
- 审阅重点（均只作为改进建议）：
  - 全局逻辑：全书因果链、设定与规则是否自洽，是否存在逻辑漏洞。
  - 主题：主题是否贯穿全书并得到展开，而非停留在口号。
  - 长线弧：主角与主要角色的长期成长弧是否完整可信。
  - 跨卷矛盾：不同卷之间的事实、时间线、设定与角色状态是否矛盾。
  - 线索：伏笔、支线与设定线索是否被遗漏、重复或悬空。
  - 结局走向：结局是否回应故事契约、主题与先前铺垫。
  - 原创性：整体设定与桥段是否落入陈词滥调。`

export interface L2ReviewPromptInput {
  volumeTitle: string
  volumeOrder: number
  context: LongReviewContext
}

export interface L3ReviewPromptInput {
  bookTitle: string
  context: LongReviewContext
}

/**
 * User prompt for volume-level L2 review: header plus every included context
 * section rendered as `## <label>\n<content>`, followed by strict JSON rules.
 * Dropped sections are omitted; no full chapter prose is ever accepted.
 */
export function buildL2ReviewPrompt(input: L2ReviewPromptInput): string {
  const sections = buildChapterPrompt(input.context)
  return `请对第 ${input.volumeOrder} 卷《${input.volumeTitle}》进行卷级（L2）语义审阅。

${sections}

## 输出要求
${JSON_ONLY_RULE}
- 只输出 {"issues": [...]}；没有问题时输出 {"issues": []}。
- severity 只能取 ${L1_SEVERITIES.join('、')}；category 只能取 ${L1_CATEGORIES.join('、')}。
- 每条问题必须包含 severity、category、title、description、suggestion、chapterOrder 与 confidence，不要输出其他字段。
- chapterOrder 必须为 null 或本卷范围内已定稿章节的章节序号（整数）；无法对应具体章节时用 null。
- confidence 为 0 到 1 之间的小数；证据不足时降低 confidence，不要编造。
- 只报告问题，不写赞美；所有建议都不阻断定稿、提交或导出。`
}

/**
 * User prompt for book-level L3 review: header plus every included context
 * section rendered as `## <label>\n<content>`, followed by strict JSON rules.
 * Dropped sections are omitted; no full chapter prose is ever accepted.
 */
export function buildL3ReviewPrompt(input: L3ReviewPromptInput): string {
  const sections = buildChapterPrompt(input.context)
  return `请对《${input.bookTitle}》进行全书（L3）语义审阅。

${sections}

## 输出要求
${JSON_ONLY_RULE}
- 只输出 {"issues": [...]}；没有问题时输出 {"issues": []}。
- severity 只能取 ${L1_SEVERITIES.join('、')}；category 只能取 ${L1_CATEGORIES.join('、')}。
- 每条问题必须包含 severity、category、title、description、suggestion、chapterOrder 与 confidence，不要输出其他字段。
- chapterOrder 必须为 null 或全书范围内已定稿章节的章节序号（整数）；无法对应具体章节时用 null。
- confidence 为 0 到 1 之间的小数；证据不足时降低 confidence，不要编造。
- 只报告问题，不写赞美；所有建议都不阻断定稿、提交或导出。`
}

// ---------------------------------------------------------------------------
// Story Doctor (M7): fact-ledger correction proposals
// ---------------------------------------------------------------------------

/** System prompt for one Story Doctor fact-ledger correction call. */
export const STORY_DOCTOR_SYSTEM = `你是故事医生（Story Doctor），只负责根据作者的话修正故事的事实账本。你会收到作者的话、实体列表、已定稿章节与当前有效事实等上下文。你只能提出事实账本修正提案，绝不能改写、续写或润色任何章节正文，也不能修改章节摘要、章节计划、实体或伏笔。

${JSON_ONLY_RULE}

JSON 必须严格符合以下结构（未使用的可选字段必须省略，不要输出空对象或无意义的字段）：
{
  "interpretation": "你对作者意图的理解（中文字符串，不能为空，最多 2000 字）",
  "corrections": [
    {
      "action": "suppress | replace | assert",
      "chapterId": "已定稿章节 id",
      "factId": "当前有效事实 id（仅 suppress/replace）",
      "patch": {
        "objectId": "实体 id 或 null",
        "value": "字符串或 null",
        "truthStatus": "${TRUTH_STATUSES.join(' | ')}",
        "narrativeMode": "${NARRATIVE_MODES.join(' | ')}"
      },
      "assertion": {
        "subjectId": "实体 id",
        "predicate": "${FACT_PREDICATES.join(' | ')}",
        "objectId": "实体 id 或 null",
        "value": "字符串或 null",
        "validFromTick": 整数或 null,
        "validToTick": 整数或 null,
        "timePrecision": "exact | approx | unknown",
        "truthStatus": "${TRUTH_STATUSES.join(' | ')}",
        "narrativeMode": "${NARRATIVE_MODES.join(' | ')}"
      },
      "reason": "给作者看的简短中文理由（不能为空，最多 1000 字）",
      "explanation": "你如何理解作者意图以及为何提出该修正（不能为空，最多 1000 字）",
      "confidence": 0.9
    }
  ]
}

要求：
- 只修正事实账本：绝不改写章节正文、章节摘要、章节计划、实体或伏笔；不要提出对正文或摘要的修改。
- 只能引用上下文中列出的 id：chapterId 必须来自“已定稿章节”列表；factId 必须来自“当前有效事实”列表；patch 与 assertion 中的实体 id 必须来自“实体列表”。不得发明、猜测或改写任何 id。若事实列表标注了已省略事实，只能引用上方列出的事实 id。
- action 语义：
  - suppress：移除当前账本中错误或不应存在的事实；必须提供 factId，不得提供 patch 或 assertion。
  - replace：纠正当前账本中已有事实的对象、值、真值或叙事模式；必须提供 factId 与 patch，不得提供 assertion。patch 只能包含 objectId、value、truthStatus、narrativeMode 中至少一个字段（只放需要修改的字段），不得包含 subjectId、predicate、validFromTick、validToTick 或 timePrecision。
  - assert：补充当前账本中缺失的事实；必须提供 assertion，不得提供 factId 或 patch。assertion 必须包含 subjectId 与 predicate，可选包含 objectId、value、validFromTick、validToTick、timePrecision、truthStatus、narrativeMode。
- chapterId 必须是“已定稿章节”列表中列出的已定稿章节 id：“当前有效事实”中的每条事实都断言于某个已列出的已定稿章节；suppress 与 replace 必须使用该事实行“第 N 章《标题》”对应的已定稿章节 id；assert 选择适合断言该新事实的已定稿章节 id。不得使用未列出的章节 id。
- assertion.subjectId 必须是“实体列表”中的实体 id；predicate 取 ${FACT_PREDICATES.join('、')}；objectId 可以是“实体列表”中的实体 id 或 null；validFromTick 与 validToTick 为整数或 null；timePrecision 取 exact、approx、unknown。
- patch 与 assertion 的字段分工：patch 只能包含 objectId、value、truthStatus、narrativeMode；assertion 必须包含 subjectId 与 predicate，并可选包含 objectId、value、truthStatus、narrativeMode、validFromTick、validToTick、timePrecision。predicate、subjectId、validFromTick、validToTick 与 timePrecision 只能出现在 assertion 中，不能出现在 patch 中。
- patch 与 assertion 中的枚举字段必须使用上面列出的英文原值，不要翻译：truthStatus 取 ${TRUTH_STATUSES.join('、')}；narrativeMode 取 ${NARRATIVE_MODES.join('、')}；predicate 取 ${FACT_PREDICATES.join('、')}；timePrecision 取 exact、approx、unknown。
- 长度与数量上限：interpretation 最多 2000 字；每条修正的 reason 与 explanation 各最多 1000 字；corrections 最多 8 条。
- reason 是给作者看的简短中文修正理由；explanation 说明你如何理解作者意图以及为何提出该修正；confidence 为 0 到 1 之间的小数，不确定时降低 confidence，不要编造。
- 每条修正都应有明确的上下文依据。若无法从当前账本中定位任何需要修正的事实，返回空的 corrections（"corrections": []），并在 interpretation 中说明原因。
- 只依据提供的上下文判断，不要臆测未提供的正文细节。
- 不写赞美、寒暄或评语；不要输出 Markdown 围栏、标题或列表，只输出严格 JSON。`

export interface StoryDoctorPromptInput {
  context: StoryDoctorContext
}

/**
 * User prompt for the Story Doctor: the rendered context sections followed by
 * strict JSON output rules mirroring the system prompt.
 */
export function buildStoryDoctorPrompt(input: StoryDoctorPromptInput): string {
  return `${input.context.text}

## 输出要求
${JSON_ONLY_RULE}
- 只输出 {"interpretation": "...", "corrections": [...]}；需要修正时提供 1–8 条 corrections；无法修正时输出 {"interpretation": "...", "corrections": []} 并说明原因。
- 只能使用上下文中列出的 id：chapterId 必须来自“已定稿章节”，factId 必须来自“当前有效事实”，实体 id 必须来自“实体列表”；不得发明或改写 id。
- suppress 只提供 factId；replace 只提供 factId 与 patch；assert 只提供 assertion；未使用的可选字段必须省略。patch 只能包含 objectId、value、truthStatus、narrativeMode；assertion 必须包含 subjectId 与 predicate，可选 objectId、value、truthStatus、narrativeMode、validFromTick、validToTick、timePrecision。
- “当前有效事实”中的每条事实都断言于“已定稿章节”中列出的某章：suppress/replace 的 chapterId 必须使用该事实行“第 N 章《标题》”对应的章节 id；assert 选择列出的合适章节 id。
- 输出上限：interpretation 最多 2000 字；每条修正的 reason 与 explanation 各最多 1000 字；corrections 最多 8 条。
- 只修正事实账本，不改写章节正文或摘要；不要写赞美或解释性散文，不要输出 Markdown 围栏，只输出严格 JSON。
- reason 与 explanation 使用中文；predicate、truthStatus、narrativeMode、timePrecision 使用英文原值；confidence 为 0 到 1 之间的小数。`
}

/**
 * Repair prompt used for the single retry after invalid output. It repeats the
 * original request, quotes the validation error, and demands corrected JSON.
 */
export function buildRepairPrompt(originalPrompt: string, validationError: string): string {
  return `${originalPrompt}

上一次输出未通过结构校验：
${validationError}

请修正以上问题，重新输出完整且严格符合结构的 JSON。只输出 JSON，不要 Markdown 围栏，不要解释文字。`
}
