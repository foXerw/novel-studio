import type {
  BlueprintDirection,
  BlueprintIntake,
  ChapterContextPreview
} from '@novel-studio/core'

/**
 * Prompt versions recorded with generated artifacts. Bump a version whenever
 * the corresponding system/user prompt changes so old outputs can be traced.
 */
export const PROMPT_VERSIONS = { intake: 1, blueprint: 1 } as const

/** Prompt version recorded on every AI-generated chapter draft. */
export const CHAPTER_PROMPT_VERSION_ID = 'chapter.generate.v1'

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
- anchors 的 hardness 同时包含 must 与 should；targetChapterStart、targetChapterEnd 为可选章节序号。
- plan 为 1–3 卷；每卷的 children 中放 3–8 章；每章 children 为空数组，beats 为 1–4 条。
- 计划项使用稳定 key：卷为 v1、v2…，章为 v1c1、v1c2…（父级 key + c + 序号）；使用嵌套 children 表达层级。
- 语言要求：叙事内容使用中文；但枚举与结构字段的值必须使用上面列出的英文原值（例如 must、should、event、character、trait、volume、chapter），不要翻译这些值。`

/** System prompt for chapter draft generation (`ChapterDraft`). */
export const CHAPTER_SYSTEM = `你是资深中文小说作者。你会收到本章已批准的规划、故事核心、Bible 设定、实体、锚点与近章上下文，请据此写出本章正文并给出本章摘要。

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

/** User prompt for seed intake. The seed is included verbatim. */
export function buildIntakePrompt(seed: string): string {
  return `故事种子：
${seed}

请基于以上故事种子生成故事种子大纲：premise（核心设定）、3–8 个 anchors（故事锚点）、3–6 个 gaps（待补全问题）和 2–3 个 directions（创作方向，id 为 d1、d2…）。只输出 JSON，不要 Markdown 围栏。`
}

/** User prompt for blueprint generation, including the chosen direction. */
export function buildBlueprintPrompt(
  intake: BlueprintIntake,
  direction: BlueprintDirection
): string {
  return `故事种子大纲：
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
 * Repair prompt used for the single retry after invalid output. It repeats the
 * original request, quotes the validation error, and demands corrected JSON.
 */
export function buildRepairPrompt(originalPrompt: string, validationError: string): string {
  return `${originalPrompt}

上一次输出未通过结构校验：
${validationError}

请修正以上问题，重新输出完整且严格符合结构的 JSON。只输出 JSON，不要 Markdown 围栏，不要解释文字。`
}
