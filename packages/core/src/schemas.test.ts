import { describe, expect, it } from 'vitest'
import type {
  AiFeatureModelView,
  AiProviderIdInput,
  AiSetProviderEnabledInput,
  AiSettingsInput,
  BudgetFeatureCost,
  BudgetOverviewView,
  BackupListView,
  BackupView,
  BibleEntryRow,
  BlueprintDraft,
  BlueprintIntake,
  CandidateView,
  ChangeSetView,
  ChapterAnalysisView,
  ChapterContextPreview,
  ChapterDraft,
  ChapterExtraction,
  ChapterFactView,
  ChapterFactsView,
  ChapterReviewView,
  ChapterRevisionView,
  ChapterView,
  ConsistencyOverview,
  DismissInboxManyInput,
  ExtractionCandidate,
  ExportRecordView,
  ExportResultView,
  FactCorrectionRequest,
  FactOverridePayload,
  GlobalBudgetInput,
  GlobalBudgetView,
  FactOverrideView,
  ImpactEvidenceView,
  ImpactItemView,
  ImpactPreview,
  ImpactPreviewItem,
  ExportArchiveInput,
  ImportArchiveInput,
  ImportFolderInput,
  ImportManuscriptInput,
  L0Issue,
  L1IssuePayload,
  L1Review,
  L2Review,
  L3Review,
  LongReviewIssuePayload,
  ManuscriptChapterPreview,
  ModelPriceView,
  ManuscriptPreviewView,
  ProjectFeatureModelView,
  ProjectProviderView,
  SetProjectProviderInput,
  PickPathInput,
  PickPathKind,
  ProjectArchiveView,
  ProjectCreateInput,
  ProjectReviewIssueView,
  ProjectReviewRunView,
  ReviewInboxView,
  ReviewInboxVolumeView,
  ReviewIssueView,
  ExportSnapshotInput,
  PdfLayoutOptions,
  RestoreAuditView,
  L1ContextTrimDroppedItems,
  L1ContextTrimView,
  ReviewRunView,
  SaveModelPriceInput,
  SaveProjectBudgetInput,
  AiRetryPolicyView,
  L1ContextBudgetView,
  SetAiFeatureModelInput,
  SetAiRetryPolicyInput,
  SetL1ContextBudgetInput,
  BackupAutoBackupView,
  SetBackupAutoBackupInput,
  SetBackupPinnedInput,
  SetBackupRetentionInput,
  StaleChapterView,
  StoryDoctorAiCorrection,
  StoryDoctorAiResult,
  StoryDoctorBatchInput,
  StoryDoctorProposalView,
  StoryDoctorRunDetailView,
  StoryDoctorRunSummaryView,
  StyleProfileInput,
  StyleProfileView,
  UsageFeatureSummary,
  UsageSummary
} from './types'
import {
  AiFeatureModelViewSchema,
  AiProviderIdInputSchema,
  AiRoutingFeatureSchema,
  AiSetProviderEnabledInputSchema,
  AiRetryPolicyViewSchema,
  L1ContextBudgetViewSchema,
  SetAiFeatureModelInputSchema,
  SetAiRetryPolicyInputSchema,
  SetL1ContextBudgetInputSchema,
  AiSettingsInputSchema,
  BackupListViewSchema,
  BackupViewSchema,
  BibleEntryRowSchema,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  BudgetFeatureCostSchema,
  BudgetOverviewViewSchema,
  CandidateViewSchema,
  ChangeSetViewSchema,
  ChapterAnalysisViewSchema,
  ChapterContextPreviewSchema,
  ChapterDraftSchema,
  ChapterExtractionSchema,
  ChapterFactViewSchema,
  ChapterFactsViewSchema,
  ChapterReviewViewSchema,
  ChapterViewSchema,
  ConsistencyOverviewSchema,
  DeleteModelPriceInputSchema,
  DismissInboxManyInputSchema,
  DraftPlanItemSchema,
  ExportArchiveInputSchema,
  ExportRecordViewSchema,
  ExportResultViewSchema,
  ExtractionCandidateSchema,
  FactCorrectionRequestSchema,
  FactOverridePayloadSchema,
  FactOverrideViewSchema,
  GlobalBudgetInputSchema,
  GlobalBudgetViewSchema,
  ImpactEvidenceViewSchema,
  ImpactItemViewSchema,
  ImpactPreviewSchema,
  ImportArchiveInputSchema,
  ImportFolderInputSchema,
  ImportManuscriptInputSchema,
  L0IssueSchema,
  L1IssuePayloadSchema,
  L1ReviewSchema,
  L2ReviewSchema,
  L3ReviewSchema,
  LongReviewIssuePayloadSchema,
  ManuscriptChapterPreviewSchema,
  ManuscriptPreviewViewSchema,
  ModelPriceViewSchema,
  PickPathInputSchema,
  ProjectFeatureModelViewSchema,
  ProjectProviderViewSchema,
  SetProjectProviderInputSchema,
  ProjectArchiveViewSchema,
  ProjectCreateInputSchema,
  ProjectReviewIssueViewSchema,
  ProjectReviewRunViewSchema,
  ReviewInboxViewSchema,
  ReviewInboxVolumeViewSchema,
  ReviewIssueViewSchema,
  ExportSnapshotInputSchema,
  PdfLayoutOptionsSchema,
  RestoreAuditViewSchema,
  L1ContextTrimDroppedSchema,
  L1ContextTrimDroppedItemsSchema,
  L1ContextTrimViewSchema,
  ReviewRunViewSchema,
  SaveModelPriceInputSchema,
  SaveProjectBudgetInputSchema,
  BackupAutoBackupViewSchema,
  SetBackupAutoBackupInputSchema,
  SetBackupPinnedInputSchema,
  SetBackupRetentionInputSchema,
  StaleChapterViewSchema,
  StoryDoctorAiCorrectionSchema,
  StoryDoctorAiResultSchema,
  StoryDoctorBatchInputSchema,
  StoryDoctorProposalViewSchema,
  StoryDoctorRunDetailViewSchema,
  StoryDoctorRunSummaryViewSchema,
  StyleProfileInputSchema,
  StyleProfileViewSchema,
  UsageFeatureSummarySchema,
  UsageSummarySchema
} from './schemas'
import {
  AI_ROUTING_FEATURES,
  BACKUP_REASONS,
  BUDGET_ENFORCEMENTS,
  EXPORT_FORMATS,
  PDF_ORIENTATIONS,
  PDF_PAPERS,
  EXPORT_RECORD_STATUSES,
  REVIEW_ISSUE_LAYERS,
  REVIEW_SCOPES,
  STORY_DOCTOR_BATCH_ACTIONS,
  STORY_DOCTOR_CORRECTION_STATUSES,
  STORY_DOCTOR_RUN_STATUSES,
  STYLE_PROFILE_SCOPES,
  USAGE_FEATURES
} from './enums'

const validProject: ProjectCreateInput = {
  title: '星海拾荒者',
  genre: '科幻',
  targetLength: 200000,
  permissionMode: 'director',
  reviewPreset: 'standard'
}

const validIntake: BlueprintIntake = {
  premise: '在废弃星港长大的少年，捡到一艘会说话的旧船。',
  anchors: [
    {
      title: '第一次跃迁',
      description: '林澈第一次亲手启动跃迁引擎。',
      type: 'event',
      hardness: 'must'
    }
  ],
  gaps: ['回声为何拥有意识', '星港之外的世界'],
  directions: [
    {
      id: 'warm',
      title: '温暖公路片',
      tone: '温暖、克制',
      summary: '一人一船在星海中相遇与告别。'
    }
  ]
}

const validDraft = {
  premise: '在废弃星港长大的少年，捡到一艘会说话的旧船。',
  storyContract: {
    genre: '科幻',
    tone: '温暖而克制',
    themes: ['成长', '告别'],
    audience: '青年读者',
    endingDirection: '主角驶向深空，与旧船告别'
  },
  entities: [
    {
      key: 'hero',
      type: 'character',
      name: '林澈',
      aliases: ['阿澈'],
      summary: '在星港长大的拾荒少年'
    },
    {
      key: 'ship',
      type: 'item',
      name: '旧船「回声」',
      aliases: [],
      summary: '拥有自我意识的旧式货船'
    }
  ],
  bibleEntries: [
    {
      entityKey: 'ship',
      kind: 'rule',
      title: '回声的燃料',
      content: '回声以恒星风为食，每次跃迁后需要静默三日。'
    },
    {
      entityKey: null,
      kind: 'axiom',
      title: '星港法则',
      content: '任何船只不得在星港内启动跃迁引擎。'
    }
  ],
  anchors: [
    {
      title: '第一次跃迁',
      description: '林澈第一次亲手启动跃迁引擎。',
      type: 'event',
      hardness: 'must',
      targetChapterStart: 1,
      targetChapterEnd: 3
    },
    {
      title: '与回声告别',
      description: '主角选择让回声独自驶向深空。',
      type: 'ending',
      hardness: 'must'
    }
  ],
  plan: [
    {
      key: 'volume-1',
      level: 'volume',
      title: '第一卷 星港',
      summary: '林澈在星港发现回声。',
      beats: [],
      children: [
        {
          key: 'chapter-1',
          level: 'chapter',
          title: '第一章 拾荒日',
          summary: '林澈在废船坞捡到回声的核心。',
          beats: ['发现核心', '第一次对话', '星港巡逻队出现'],
          children: []
        }
      ]
    }
  ]
} satisfies BlueprintDraft

const validChapterDraft: ChapterDraft = {
  content: '雨落在城墙上。',
  summary: '守夜人发现钟声停了。'
}

const validChapterView: ChapterView = {
  chapter: {
    id: 'chapter-1',
    volumeId: 'volume-1',
    volumeTitle: '第一卷 星港',
    arcId: null,
    order: 1,
    title: '第一章 雨夜',
    status: 'drafting',
    canonRevisionId: null,
    consistencyStatus: 'ok',
    staleSince: null,
    verifiedLedgerVersion: 0,
    povEntityId: null,
    narratorType: 'limited',
    storyTimeStartTick: null,
    storyTimeEndTick: null,
    storyTimeLabel: '雨夜',
    targetWordCount: 3000,
    wordCount: 8,
    summaryId: 'summary-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  plan: {
    id: 'plan-1',
    title: '第一章 雨夜',
    summary: '少年第一次听见影子说话。',
    beats: ['雨夜相遇', '影子开口']
  },
  revision: {
    id: 'revision-1',
    chapterId: 'chapter-1',
    revisionNo: 1,
    parentRevisionId: null,
    rootRevisionId: 'revision-1',
    content: '雨落在城墙上。',
    format: 'markdown',
    source: 'ai',
    model: 'test-model',
    promptVersionId: 'chapter.generate.v1',
    status: 'draft',
    wordCount: 8,
    diffSummary: null,
    analysisStatus: 'none',
    analysisError: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    approvedAt: null
  },
  summary: '守夜人发现钟声停了。'
}

const validExtraction: ChapterExtraction = {
  facts: [
    {
      subjectId: 'entity-1',
      predicate: 'has_ability',
      objectId: 'entity-2',
      value: null,
      validFromTick: 10,
      validToTick: null,
      timePrecision: 'exact',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '林澈觉醒了灵视。',
      confidence: 0.95
    },
    {
      subjectId: 'entity-1',
      predicate: 'located_at',
      objectId: 'entity-3',
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '他站在雨里。',
      confidence: 0.8
    }
  ],
  events: [
    {
      title: '雨夜相遇',
      description: '林澈在城墙上听见影子开口。',
      participantIds: ['entity-1', 'entity-2'],
      locationId: 'entity-3',
      storyTick: 12,
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '影子第一次开口。',
      confidence: 0.9
    }
  ],
  knowledge: [
    {
      characterId: 'entity-1',
      targetType: 'entity',
      targetId: 'entity-2',
      propositionText: null,
      learnedAtTick: 12,
      status: 'knows',
      quote: '他知道了影子的名字。',
      confidence: 0.85
    }
  ],
  foreshadows: [
    {
      action: 'plant',
      title: '停摆的钟声',
      description: '钟楼在雨夜停摆。',
      relatedEntityIds: ['entity-1'],
      dueByChapterOrder: 5,
      quote: '钟声在第十一下之后停了。',
      confidence: 0.7
    }
  ],
  chapterTime: { label: '第一年·秋', startTick: 10, endTick: 14 }
}

const validL0Issue: L0Issue = {
  severity: 'blocker',
  category: 'consistency',
  title: '使用未习得的能力',
  description: '林澈尚未习得灵视，却在正文中使用。',
  suggestion: '补充习得事件，或将描写改为梦境。',
  anchorQuote: '林澈睁开灵视。',
  dedupKey: 'l0:ability:entity-1',
  targetType: 'fact',
  targetId: 'entity-1'
}

const validAnalysisView: ChapterAnalysisView = {
  chapterId: 'chapter-1',
  revisionId: 'revision-1',
  status: 'ready',
  extractionRunId: 'run-1',
  candidates: { total: 4, pending: 1, accepted: 3, rejected: 0 },
  issues: [validL0Issue],
  chapterTime: { label: '第一年·秋', startTick: 10, endTick: 14 }
}

const validContextPreview: ChapterContextPreview = {
  sections: [
    {
      id: 'story',
      label: '故事核心',
      content: '在雨夜守城的少年听见了影子开口。',
      estimatedTokens: 18,
      included: true
    },
    {
      id: 'chapter-plan',
      label: '本章计划',
      content: '雨夜相遇；影子开口',
      estimatedTokens: 10,
      included: true
    },
    {
      id: 'entities',
      label: '实体',
      content: '',
      estimatedTokens: 0,
      included: false
    }
  ],
  totalEstimatedTokens: 28,
  budgetTokens: 12000,
  droppedFor: ['实体']
}

const validL1Issue: L1IssuePayload = {
  severity: 'medium',
  category: 'pacing',
  title: '开篇节奏偏慢',
  description: '前两段环境描写过长，冲突出现得太晚。',
  suggestion: '压缩环境描写，提前引入冲突。',
  anchorQuote: '雨水顺着屋檐滴落，一滴，两滴，三滴。',
  confidence: 0.72
}

const validL1Review: L1Review = { issues: [validL1Issue] }

const validReviewIssueView: ReviewIssueView = {
  id: 'issue-1',
  runId: 'review-run-1',
  layer: 'L1',
  severity: 'medium',
  category: 'pacing',
  title: '开篇节奏偏慢',
  description: '前两段环境描写过长，冲突出现得太晚。',
  suggestion: '压缩环境描写，提前引入冲突。',
  anchorQuote: '雨水顺着屋檐滴落，一滴，两滴，三滴。',
  status: 'open',
  dedupKey: 'l1:chapter-1:pacing:雨水顺着屋檐滴落',
  resolutionReason: null,
  exceptionId: null,
  exceptionScope: null,
  createdAt: '2026-01-01T00:00:00.000Z'
}

const validImpactEvidenceView: ImpactEvidenceView = {
  id: 'evidence-1',
  evidenceType: 'fact',
  evidenceId: 'fact-1',
  quote: '林澈觉醒了灵视。'
}

const validImpactItemView: ImpactItemView = {
  id: 'impact-1',
  changeSetId: 'change-set-1',
  targetType: 'chapter',
  targetId: 'chapter-2',
  targetChapterId: 'chapter-2',
  targetChapterTitle: '第二章 灵视',
  targetChapterStatus: 'canon',
  severity: 'blocker',
  reason: '第一章修订移除了灵视能力。',
  suggestedFix: '修订第二章以移除灵视使用。',
  autoFixable: true,
  status: 'pending',
  resolutionReason: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  evidence: [validImpactEvidenceView]
}

const validChangeSetView: ChangeSetView = {
  id: 'change-set-1',
  scope: 'chapter',
  targetId: 'chapter-1',
  targetTitle: '第一章 雨夜',
  baseRevisionId: 'revision-1',
  newRevisionId: 'revision-2',
  status: 'ready',
  summary: '第一章修订影响 1 个下游章节',
  createdAt: '2026-01-01T00:00:00.000Z',
  appliedAt: null,
  counts: { total: 1, pending: 1, applied: 0, dismissed: 0, exception: 0 }
}

const validStaleChapterView: StaleChapterView = {
  chapterId: 'chapter-2',
  order: 2,
  title: '第二章 灵视',
  staleSince: '2026-01-01T00:00:00.000Z',
  pendingImpacts: 1,
  maxSeverity: 'blocker'
}

const validConsistencyOverview: ConsistencyOverview = {
  ledgerVersion: 4,
  staleChapters: [validStaleChapterView],
  changeSets: [validChangeSetView],
  impactItems: [validImpactItemView]
}

const validImpactPreview: ImpactPreview = {
  chapterId: 'chapter-1',
  revisionId: 'revision-2',
  summary: '第1章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节',
  items: [
    {
      targetChapterId: 'chapter-2',
      targetChapterTitle: '第二章 灵视',
      targetChapterOrder: 2,
      severity: 'blocker',
      reason: '第一章修订移除了灵视能力。',
      suggestedFix: '修订第二章以移除灵视使用。',
      evidence: [{ evidenceType: 'fact', evidenceId: 'fact-1', quote: '林澈觉醒了灵视。' }]
    }
  ]
}

const validFactOverridePayload: FactOverridePayload = {
  subjectId: 'entity-1',
  predicate: 'has_ability',
  objectId: 'entity-2',
  value: '灵视',
  validFromTick: 10,
  validToTick: null,
  timePrecision: 'exact',
  truthStatus: 'true',
  narrativeMode: 'reality'
}

const validFactOverrideView: FactOverrideView = {
  id: 'override-1',
  chapterId: 'chapter-1',
  revisionId: null,
  targetFactId: 'fact-1',
  matchKey: 'entity-1|has_ability|entity-2|灵视',
  action: 'replace',
  payload: { value: '新视' },
  scope: 'chapter',
  reason: '统一能力名称',
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const validChapterFactView: ChapterFactView = {
  id: 'fact-1',
  subjectId: 'entity-1',
  subjectName: '林澈',
  predicate: 'has_ability',
  objectId: 'entity-2',
  objectName: '灵视',
  value: null,
  truthStatus: 'true',
  narrativeMode: 'reality',
  validFromTick: 10,
  validToTick: null,
  timePrecision: 'exact',
  quote: '林澈觉醒了灵视。',
  createdAt: '2026-01-01T00:00:00.000Z'
}

const validChapterFactsView: ChapterFactsView = {
  chapterId: 'chapter-1',
  canonRevisionId: 'revision-1',
  editable: true,
  facts: [validChapterFactView],
  overrides: [validFactOverrideView],
  entities: [
    { id: 'entity-1', name: '林澈', type: 'character' },
    { id: 'entity-2', name: '灵视', type: 'ability' }
  ]
}

const validL1ContextTrim: L1ContextTrimView = {
  budgetTokens: 16_000,
  estimatedTokens: 12_000,
  trimmed: true,
  dropped: {
    recentSummaries: 2,
    foreshadows: 1,
    claims: 0,
    knowledge: 3,
    worldFacts: 4,
    anchors: 1,
    styleProfile: true
  }
}

const validDroppedItems: L1ContextTrimDroppedItems = {
  recentSummaries: ['第 1 章《第一章 雨夜》', '第 2 章《第二章 无光之城》'],
  foreshadows: ['青铜钥匙的秘密'],
  claims: [],
  knowledge: [
    '角色：林昼（entity-1）；目标：无；内容：影拥有王国记忆',
    '角色：林昼（entity-1）；目标：无；内容：进入无光之城',
    '角色：林昼（entity-1）；目标：无；内容：钥匙发光'
  ],
  worldFacts: [
    '主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视',
    '主体：林昼（entity-1）；谓词：located_at；对象：无；值：钟楼',
    '主体：影（entity-2）；谓词：knows；对象：无；值：王国真相',
    '主体：林昼（entity-1）；谓词：has_item；对象：无；值：青铜钥匙'
  ],
  anchors: ['雨夜初遇']
}

const validReviewRunView: ReviewRunView = {
  id: 'review-run-1',
  layer: 'L1',
  status: 'done',
  model: 'test-model',
  promptVersionId: 'chapter.reviewL1.v1',
  inputTokens: 16000,
  outputTokens: 2000,
  createdAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T00:00:05.000Z',
  contextTrim: null
}

const validCandidateView: CandidateView = {
  id: 'candidate-1',
  kind: 'fact',
  payload: { kind: 'fact', data: validExtraction.facts[0]! },
  confidence: 0.95,
  sourceQuote: '林澈觉醒了灵视。',
  status: 'pending',
  createdAt: '2026-01-01T00:00:00.000Z'
}

const validUsageFeatureSummary: UsageFeatureSummary = {
  feature: 'review_l1',
  inputTokens: 16000,
  outputTokens: 2000,
  costEstimate: 0.048
}

const validUsageSummary: UsageSummary = {
  inputTokens: 16000,
  outputTokens: 2000,
  cachedTokens: 3000,
  costEstimate: 0.08,
  byFeature: [
    validUsageFeatureSummary,
    { feature: 'generation', inputTokens: 8000, outputTokens: 4000, costEstimate: 0.032 }
  ]
}

const validChapterReviewView: ChapterReviewView = {
  chapterId: 'chapter-1',
  revisionId: 'revision-1',
  runs: [validReviewRunView],
  issues: [validReviewIssueView],
  candidates: [validCandidateView],
  context: validContextPreview,
  usage: validUsageSummary
}

const validAiSettings: AiSettingsInput = {
  provider: {
    id: 'provider-1',
    name: '本地模型',
    protocol: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: 'sk-test-1234',
    defaultModel: 'qwen2.5:14b'
  },
  defaultProviderId: 'provider-1'
}

describe('ProjectCreateInputSchema', () => {
  it('accepts a valid input', () => {
    expect(ProjectCreateInputSchema.parse(validProject)).toEqual(validProject)
  })

  it('rejects an empty title', () => {
    expect(ProjectCreateInputSchema.safeParse({ ...validProject, title: '' }).success).toBe(false)
  })

  it('rejects an invalid permission mode', () => {
    expect(
      ProjectCreateInputSchema.safeParse({ ...validProject, permissionMode: 'admin' }).success
    ).toBe(false)
  })
})

describe('BlueprintIntakeSchema', () => {
  it('accepts a valid intake', () => {
    expect(BlueprintIntakeSchema.parse(validIntake)).toEqual(validIntake)
  })

  it('rejects an empty premise', () => {
    expect(BlueprintIntakeSchema.safeParse({ ...validIntake, premise: '' }).success).toBe(false)
  })
})

describe('BlueprintDraftSchema', () => {
  function cloneDraft(): BlueprintDraft {
    return JSON.parse(JSON.stringify(validDraft)) as BlueprintDraft
  }

  function issuesOf(draft: BlueprintDraft): string {
    const result = BlueprintDraftSchema.safeParse(draft)
    expect(result.success).toBe(false)
    return result.success ? '' : result.error.issues.map((issue) => issue.message).join('；')
  }

  it('accepts a valid draft', () => {
    expect(BlueprintDraftSchema.parse(validDraft)).toEqual(validDraft)
  })

  it('normalizes only omitted chapter children without mutating the model response', () => {
    const volume = validDraft.plan[0]!
    const leaf: Partial<(typeof volume.children)[number]> = { ...volume.children[0] }
    delete leaf.children
    const response = { ...validDraft, plan: [{ ...volume, children: [leaf] }] }
    expect(BlueprintDraftSchema.parse(response)).toEqual(validDraft)
    expect(leaf).not.toHaveProperty('children')
    for (const level of ['volume', 'arc', 'invalid']) {
      expect(DraftPlanItemSchema.safeParse({ ...leaf, level }).success).toBe(false)
    }
    for (const children of [null, {}, false, '[]', [null]]) {
      expect(DraftPlanItemSchema.safeParse({ ...leaf, children }).success).toBe(false)
    }
    expect(BlueprintDraftSchema.safeParse({
      ...response, plan: [{ ...volume, children: [leaf, leaf] }]
    }).success).toBe(false)
  })

  it('rejects a plan item with an unknown level', () => {
    const chapter = validDraft.plan[0].children[0]
    expect(DraftPlanItemSchema.safeParse({ ...chapter, level: 'scene' }).success).toBe(false)
  })

  it('rejects duplicate entity keys', () => {
    const draft = cloneDraft()
    draft.entities[1]!.key = draft.entities[0]!.key
    expect(issuesOf(draft)).toContain('实体 key 重复')
  })

  it('rejects duplicate aliases within one entity', () => {
    const draft = cloneDraft()
    draft.entities[0]!.aliases.push(draft.entities[0]!.aliases[0]!)
    expect(issuesOf(draft)).toContain('别名重复')
  })

  it('rejects duplicate aliases across entities', () => {
    const draft = cloneDraft()
    draft.entities[1]!.aliases.push(draft.entities[0]!.aliases[0]!)
    expect(issuesOf(draft)).toContain('之间重复')
  })

  it('rejects duplicate plan keys anywhere in the tree', () => {
    const draft = cloneDraft()
    draft.plan[0]!.children[0]!.key = draft.plan[0]!.key
    expect(issuesOf(draft)).toContain('规划 key 重复')
  })

  it('rejects a Bible entry referencing an unknown entity key', () => {
    const draft = cloneDraft()
    draft.bibleEntries[0]!.entityKey = 'missing'
    expect(issuesOf(draft)).toContain('未知实体')
  })
})

describe('BibleEntryRowSchema', () => {
  it('accepts an empty persisted title', () => {
    const row: BibleEntryRow = {
      id: 'b1',
      entityId: null,
      kind: 'rule',
      title: '',
      content: '',
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }

    expect(BibleEntryRowSchema.parse(row)).toEqual(row)
  })
})

describe('ChapterDraftSchema', () => {
  it('accepts generated chapter content and summary', () => {
    expect(ChapterDraftSchema.parse(validChapterDraft)).toEqual(validChapterDraft)
  })

  it('rejects empty content', () => {
    expect(ChapterDraftSchema.safeParse({ content: '', summary: 'x' }).success).toBe(false)
  })

  it('rejects an empty summary', () => {
    expect(ChapterDraftSchema.safeParse({ content: '正文', summary: '' }).success).toBe(false)
  })
})

describe('ChapterViewSchema', () => {
  it('accepts a hydrated chapter view', () => {
    expect(ChapterViewSchema.parse(validChapterView)).toEqual(validChapterView)
  })

  it('requires revision analysis status fields', () => {
    const revision = validChapterView.revision!
    const withoutStatus: Partial<ChapterRevisionView> = { ...revision }
    delete withoutStatus.analysisStatus
    const withoutError: Partial<ChapterRevisionView> = { ...revision }
    delete withoutError.analysisError
    expect(
      ChapterViewSchema.safeParse({ ...validChapterView, revision: withoutStatus }).success
    ).toBe(false)
    expect(
      ChapterViewSchema.safeParse({ ...validChapterView, revision: withoutError }).success
    ).toBe(false)
  })
})

describe('ChapterExtractionSchema', () => {
  function cloneExtraction(): ChapterExtraction {
    return JSON.parse(JSON.stringify(validExtraction)) as ChapterExtraction
  }

  it('accepts a valid extraction', () => {
    expect(ChapterExtractionSchema.parse(validExtraction)).toEqual(validExtraction)
  })

  it('rejects a 301-character quote', () => {
    const extraction = cloneExtraction()
    extraction.facts[0]!.quote = '长'.repeat(301)
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects an empty quote', () => {
    const extraction = cloneExtraction()
    extraction.knowledge[0]!.quote = ''
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects an unknown predicate and out-of-range confidence', () => {
    const badPredicate = cloneExtraction()
    badPredicate.facts[0]!.predicate = 'teleports' as never
    expect(ChapterExtractionSchema.safeParse(badPredicate).success).toBe(false)

    const badConfidence = cloneExtraction()
    badConfidence.events[0]!.confidence = 1.5
    expect(ChapterExtractionSchema.safeParse(badConfidence).success).toBe(false)
  })

  it('rejects unknown item fields', () => {
    const extraction = cloneExtraction() as ChapterExtraction & {
      facts: Array<ChapterExtraction['facts'][number] & { extra: string }>
    }
    extraction.facts[0]!.extra = 'not allowed'
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects a chapter time whose start tick is after its end tick', () => {
    const extraction = cloneExtraction()
    extraction.chapterTime = { label: '倒流', startTick: 20, endTick: 10 }
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })
})

describe('ExtractionCandidateSchema', () => {
  it('accepts the four candidate kinds', () => {
    const candidates: ExtractionCandidate[] = [
      { kind: 'fact', data: validExtraction.facts[0]! },
      { kind: 'event', data: validExtraction.events[0]! },
      { kind: 'knowledge', data: validExtraction.knowledge[0]! },
      { kind: 'foreshadow', data: validExtraction.foreshadows[0]! }
    ]
    for (const candidate of candidates) {
      expect(ExtractionCandidateSchema.parse(candidate)).toEqual(candidate)
    }
  })

  it('rejects an unknown kind', () => {
    expect(
      ExtractionCandidateSchema.safeParse({ kind: 'chapter', data: validExtraction.events[0] })
        .success
    ).toBe(false)
  })
})

describe('L0IssueSchema', () => {
  it('accepts a valid issue', () => {
    expect(L0IssueSchema.parse(validL0Issue)).toEqual(validL0Issue)
  })

  it('rejects an unknown severity or category', () => {
    expect(
      L0IssueSchema.safeParse({ ...validL0Issue, severity: 'fatal' }).success
    ).toBe(false)
    expect(
      L0IssueSchema.safeParse({ ...validL0Issue, category: 'nonsense' }).success
    ).toBe(false)
  })

  it('rejects a missing dedup key', () => {
    const withoutKey: Partial<L0Issue> = { ...validL0Issue }
    delete withoutKey.dedupKey
    expect(L0IssueSchema.safeParse(withoutKey).success).toBe(false)
  })
})

describe('ChapterAnalysisViewSchema', () => {
  it('accepts a ready analysis view', () => {
    expect(ChapterAnalysisViewSchema.parse(validAnalysisView)).toEqual(validAnalysisView)
  })

  it('accepts a null chapter time before analysis', () => {
    expect(
      ChapterAnalysisViewSchema.safeParse({
        ...validAnalysisView,
        status: 'none',
        extractionRunId: null,
        chapterTime: null
      }).success
    ).toBe(true)
  })

  it('rejects negative candidate counts', () => {
    expect(
      ChapterAnalysisViewSchema.safeParse({
        ...validAnalysisView,
        candidates: { total: -1, pending: 0, accepted: 0, rejected: 0 }
      }).success
    ).toBe(false)
  })
})

describe('ChapterContextPreviewSchema', () => {
  it('accepts a budgeted context preview', () => {
    expect(ChapterContextPreviewSchema.parse(validContextPreview)).toEqual(validContextPreview)
  })
})

describe('L1IssuePayloadSchema', () => {
  it('accepts a valid L1 issue', () => {
    expect(L1IssuePayloadSchema.parse(validL1Issue)).toEqual(validL1Issue)
  })

  it('accepts a null anchor quote', () => {
    expect(L1IssuePayloadSchema.parse({ ...validL1Issue, anchorQuote: null })).toMatchObject({
      anchorQuote: null
    })
  })

  it('rejects blocker severity and the safety category', () => {
    expect(
      L1IssuePayloadSchema.safeParse({ ...validL1Issue, severity: 'blocker' }).success
    ).toBe(false)
    expect(
      L1IssuePayloadSchema.safeParse({ ...validL1Issue, category: 'safety' }).success
    ).toBe(false)
  })

  it('rejects a quote longer than 300 characters and out-of-range confidence', () => {
    expect(
      L1IssuePayloadSchema.safeParse({ ...validL1Issue, anchorQuote: '长'.repeat(301) }).success
    ).toBe(false)
    expect(L1IssuePayloadSchema.safeParse({ ...validL1Issue, confidence: 1.5 }).success).toBe(
      false
    )
    expect(L1IssuePayloadSchema.safeParse({ ...validL1Issue, confidence: -0.1 }).success).toBe(
      false
    )
  })

  it('rejects unknown fields', () => {
    expect(
      L1IssuePayloadSchema.safeParse({ ...validL1Issue, dedupKey: 'not-part-of-payload' }).success
    ).toBe(false)
  })
})

describe('L1ReviewSchema', () => {
  it('accepts a review with issues', () => {
    expect(L1ReviewSchema.parse(validL1Review)).toEqual(validL1Review)
  })

  it('rejects an unknown top-level field', () => {
    expect(L1ReviewSchema.safeParse({ ...validL1Review, model: 'extra' }).success).toBe(false)
  })

  it('rejects an invalid nested issue', () => {
    expect(
      L1ReviewSchema.safeParse({
        issues: [{ ...validL1Issue, severity: 'blocker' }]
      }).success
    ).toBe(false)
  })
})

describe('ReviewIssueViewSchema', () => {
  it('accepts both L0 blockers and L1 issues', () => {
    const l0Blocker: ReviewIssueView = {
      ...validReviewIssueView,
      id: 'issue-l0',
      layer: 'L0',
      severity: 'blocker',
      category: 'consistency',
      dedupKey: 'l0:ability:entity-1',
      resolutionReason: null
    }
    expect(ReviewIssueViewSchema.parse(validReviewIssueView)).toEqual(validReviewIssueView)
    expect(ReviewIssueViewSchema.parse(l0Blocker)).toEqual(l0Blocker)
  })

  it('accepts L2 and L3 issue layers after M6 widening', () => {
    for (const layer of ['L2', 'L3'] as const) {
      expect(
        ReviewIssueViewSchema.parse({ ...validReviewIssueView, layer }).layer
      ).toBe(layer)
    }
    expect(
      ReviewIssueViewSchema.safeParse({ ...validReviewIssueView, layer: 'L4' }).success
    ).toBe(false)
  })

  it('accepts a dismissal reason', () => {
    const dismissed: ReviewIssueView = {
      ...validReviewIssueView,
      status: 'dismissed',
      resolutionReason: '作者有意为之'
    }
    expect(ReviewIssueViewSchema.parse(dismissed)).toEqual(dismissed)
  })

  it('requires and validates exception linkage fields', () => {
    const withException: ReviewIssueView = {
      ...validReviewIssueView,
      id: 'issue-l0-exception',
      layer: 'L0',
      severity: 'blocker',
      category: 'consistency',
      status: 'exception',
      resolutionReason: '作者声明例外',
      exceptionId: 'exception-1',
      exceptionScope: 'chapter'
    }
    expect(ReviewIssueViewSchema.parse(withException)).toEqual(withException)
    expect(
      ReviewIssueViewSchema.safeParse({ ...validReviewIssueView, exceptionScope: 'book' }).success
    ).toBe(true)

    const withoutExceptionId: Partial<ReviewIssueView> = { ...validReviewIssueView }
    delete withoutExceptionId.exceptionId
    const withoutExceptionScope: Partial<ReviewIssueView> = { ...validReviewIssueView }
    delete withoutExceptionScope.exceptionScope
    expect(ReviewIssueViewSchema.safeParse(withoutExceptionId).success).toBe(false)
    expect(ReviewIssueViewSchema.safeParse(withoutExceptionScope).success).toBe(false)
    expect(
      ReviewIssueViewSchema.safeParse({ ...validReviewIssueView, exceptionScope: 'project' }).success
    ).toBe(false)
  })
})

describe('ReviewRunViewSchema', () => {
  it('accepts a completed L1 run', () => {
    expect(ReviewRunViewSchema.parse(validReviewRunView)).toEqual(validReviewRunView)
  })

  it('accepts an L1 run with a context trim summary', () => {
    const trimmedRun: ReviewRunView = { ...validReviewRunView, contextTrim: validL1ContextTrim }
    expect(ReviewRunViewSchema.parse(trimmedRun)).toEqual(trimmedRun)
    expect(L1ContextTrimViewSchema.parse(validL1ContextTrim)).toEqual(validL1ContextTrim)
    expect(
      L1ContextTrimViewSchema.parse({
        ...validL1ContextTrim,
        trimmed: false,
        dropped: {
          recentSummaries: 0,
          foreshadows: 0,
          claims: 0,
          knowledge: 0,
          worldFacts: 0,
          anchors: 0,
          styleProfile: false
        }
      })
    ).toMatchObject({ trimmed: false })
  })

  it('accepts dropped item details on a trim summary and keeps legacy trims valid', () => {
    const withItems: L1ContextTrimView = { ...validL1ContextTrim, droppedItems: validDroppedItems }
    expect(L1ContextTrimViewSchema.parse(withItems)).toEqual(withItems)
    expect(L1ContextTrimDroppedItemsSchema.parse(validDroppedItems)).toEqual(validDroppedItems)

    const legacy = { ...validL1ContextTrim }
    const parsedLegacy = L1ContextTrimViewSchema.parse(legacy)
    expect(parsedLegacy).toEqual(legacy)
    expect('droppedItems' in parsedLegacy).toBe(false)
  })

  it('rejects negative tokens, unknown statuses, and malformed context trims', () => {
    expect(ReviewRunViewSchema.safeParse({ ...validReviewRunView, inputTokens: -1 }).success).toBe(
      false
    )
    expect(ReviewRunViewSchema.safeParse({ ...validReviewRunView, status: 'ok' }).success).toBe(
      false
    )
    expect(ReviewRunViewSchema.safeParse({ ...validReviewRunView, contextTrim: undefined }).success).toBe(
      false
    )
    const invalidTrims: unknown[] = [
      { ...validL1ContextTrim, budgetTokens: -1 },
      { ...validL1ContextTrim, estimatedTokens: 1.5 },
      { ...validL1ContextTrim, trimmed: 'yes' },
      { ...validL1ContextTrim, dropped: { ...validL1ContextTrim.dropped, recentSummaries: -1 } },
      { ...validL1ContextTrim, dropped: { ...validL1ContextTrim.dropped, claims: 0.5 } },
      { ...validL1ContextTrim, dropped: { ...validL1ContextTrim.dropped, styleProfile: 1 } },
      { ...validL1ContextTrim, dropped: { recentSummaries: 0 } },
      { ...validL1ContextTrim, extra: true },
      { ...validL1ContextTrim, dropped: null },
      { ...validL1ContextTrim, droppedItems: null },
      { ...validL1ContextTrim, droppedItems: { ...validDroppedItems, anchors: '雨夜初遇' } },
      { ...validL1ContextTrim, droppedItems: { ...validDroppedItems, foreshadows: [1] } },
      {
        ...validL1ContextTrim,
        droppedItems: {
          recentSummaries: [],
          foreshadows: [],
          claims: [],
          knowledge: [],
          worldFacts: []
        }
      },
      { ...validL1ContextTrim, droppedItems: { ...validDroppedItems, extra: [] } },
      'none'
    ]
    for (const trim of invalidTrims) {
      expect(
        ReviewRunViewSchema.safeParse({ ...validReviewRunView, contextTrim: trim }).success
      ).toBe(false)
    }
    expect(
      ReviewRunViewSchema.safeParse({ ...validReviewRunView, contextTrim: { ...validL1ContextTrim, extra: true } }).success
    ).toBe(false)
    expect(
      L1ContextTrimDroppedSchema.safeParse({ ...validL1ContextTrim.dropped, knowledge: -2 }).success
    ).toBe(false)
    expect(
      L1ContextTrimDroppedItemsSchema.safeParse({ ...validDroppedItems, claims: [null] }).success
    ).toBe(false)
  })
})

describe('CandidateViewSchema', () => {
  it('accepts every candidate kind', () => {
    const views: CandidateView[] = [
      validCandidateView,
      {
        ...validCandidateView,
        id: 'candidate-event',
        kind: 'event',
        payload: { kind: 'event', data: validExtraction.events[0]! },
        sourceQuote: validExtraction.events[0]!.quote
      },
      {
        ...validCandidateView,
        id: 'candidate-knowledge',
        kind: 'knowledge',
        payload: { kind: 'knowledge', data: validExtraction.knowledge[0]! },
        sourceQuote: validExtraction.knowledge[0]!.quote
      },
      {
        ...validCandidateView,
        id: 'candidate-foreshadow',
        kind: 'foreshadow',
        payload: { kind: 'foreshadow', data: validExtraction.foreshadows[0]! },
        sourceQuote: validExtraction.foreshadows[0]!.quote
      }
    ]
    for (const view of views) {
      expect(CandidateViewSchema.parse(view)).toEqual(view)
    }
  })

  it('accepts a null source quote and rejects an unknown status', () => {
    expect(
      CandidateViewSchema.safeParse({ ...validCandidateView, sourceQuote: null }).success
    ).toBe(true)
    expect(
      CandidateViewSchema.safeParse({ ...validCandidateView, status: 'applied' }).success
    ).toBe(false)
  })
})

describe('UsageSummarySchema', () => {
  it('accepts token totals with per-feature rows', () => {
    expect(UsageSummarySchema.parse(validUsageSummary)).toEqual(validUsageSummary)
  })

  it('rejects negative totals and unknown features', () => {
    expect(UsageSummarySchema.safeParse({ ...validUsageSummary, cachedTokens: -1 }).success).toBe(
      false
    )
    expect(
      UsageSummarySchema.safeParse({
        ...validUsageSummary,
        byFeature: [{ feature: 'billing', inputTokens: 1, outputTokens: 2 }]
      }).success
    ).toBe(false)
  })
})

describe('ChapterReviewViewSchema', () => {
  it('accepts a full chapter review view', () => {
    expect(ChapterReviewViewSchema.parse(validChapterReviewView)).toEqual(validChapterReviewView)
  })

  it('accepts a null context snapshot', () => {
    expect(
      ChapterReviewViewSchema.safeParse({ ...validChapterReviewView, context: null }).success
    ).toBe(true)
  })

  it('rejects a view without usage', () => {
    const withoutUsage: Partial<ChapterReviewView> = { ...validChapterReviewView }
    delete withoutUsage.usage
    expect(ChapterReviewViewSchema.safeParse(withoutUsage).success).toBe(false)
  })
})

describe('ImpactEvidenceViewSchema', () => {
  it('accepts a valid evidence view', () => {
    expect(ImpactEvidenceViewSchema.parse(validImpactEvidenceView)).toEqual(validImpactEvidenceView)
  })

  it('accepts null evidence ids and quotes', () => {
    const chapterEvidence: ImpactEvidenceView = {
      id: 'evidence-2',
      evidenceType: 'chapter',
      evidenceId: null,
      quote: null
    }
    expect(ImpactEvidenceViewSchema.parse(chapterEvidence)).toEqual(chapterEvidence)
  })

  it('rejects unknown evidence types and fields', () => {
    expect(
      ImpactEvidenceViewSchema.safeParse({ ...validImpactEvidenceView, evidenceType: 'entity' })
        .success
    ).toBe(false)
    expect(
      ImpactEvidenceViewSchema.safeParse({ ...validImpactEvidenceView, extra: 'nope' }).success
    ).toBe(false)
  })
})

describe('ImpactItemViewSchema', () => {
  it('accepts a full impact item view', () => {
    expect(ImpactItemViewSchema.parse(validImpactItemView)).toEqual(validImpactItemView)
  })

  it('accepts null target chapter fields and resolution reason', () => {
    const factTarget: ImpactItemView = {
      ...validImpactItemView,
      targetType: 'fact',
      targetId: 'fact-1',
      targetChapterId: null,
      targetChapterTitle: null,
      targetChapterStatus: null,
      status: 'dismissed',
      resolutionReason: '作者已确认',
      evidence: []
    }
    expect(ImpactItemViewSchema.parse(factTarget)).toEqual(factTarget)
  })

  it('rejects invalid enums, non-boolean autoFixable, and unknown fields', () => {
    expect(
      ImpactItemViewSchema.safeParse({ ...validImpactItemView, severity: 'info' }).success
    ).toBe(false)
    expect(
      ImpactItemViewSchema.safeParse({ ...validImpactItemView, status: 'open' }).success
    ).toBe(false)
    expect(
      ImpactItemViewSchema.safeParse({ ...validImpactItemView, targetType: 'scene' }).success
    ).toBe(false)
    expect(
      ImpactItemViewSchema.safeParse({ ...validImpactItemView, autoFixable: 1 }).success
    ).toBe(false)
    expect(
      ImpactItemViewSchema.safeParse({ ...validImpactItemView, extra: 'nope' }).success
    ).toBe(false)
  })
})

describe('ChangeSetViewSchema', () => {
  it('accepts a change set with counts', () => {
    expect(ChangeSetViewSchema.parse(validChangeSetView)).toEqual(validChangeSetView)
  })

  it('rejects missing or negative counts and bad enums', () => {
    expect(
      ChangeSetViewSchema.safeParse({ ...validChangeSetView, counts: undefined }).success
    ).toBe(false)
    expect(
      ChangeSetViewSchema.safeParse({
        ...validChangeSetView,
        counts: { total: 1, pending: -1, applied: 0, dismissed: 0, exception: 0 }
      }).success
    ).toBe(false)
    expect(
      ChangeSetViewSchema.safeParse({ ...validChangeSetView, scope: 'scene' }).success
    ).toBe(false)
    expect(
      ChangeSetViewSchema.safeParse({ ...validChangeSetView, status: 'pending' }).success
    ).toBe(false)
  })
})

describe('StaleChapterViewSchema', () => {
  it('accepts a stale chapter and a null max severity', () => {
    expect(StaleChapterViewSchema.parse(validStaleChapterView)).toEqual(validStaleChapterView)
    expect(
      StaleChapterViewSchema.parse({ ...validStaleChapterView, maxSeverity: null })
    ).toMatchObject({ maxSeverity: null })
  })

  it('rejects negative counts and invalid severities', () => {
    expect(
      StaleChapterViewSchema.safeParse({ ...validStaleChapterView, pendingImpacts: -1 }).success
    ).toBe(false)
    expect(
      StaleChapterViewSchema.safeParse({ ...validStaleChapterView, maxSeverity: 'info' }).success
    ).toBe(false)
  })
})

describe('ConsistencyOverviewSchema', () => {
  it('accepts a full overview', () => {
    expect(ConsistencyOverviewSchema.parse(validConsistencyOverview)).toEqual(
      validConsistencyOverview
    )
  })

  it('rejects a missing ledger version', () => {
    const withoutLedger: Partial<ConsistencyOverview> = { ...validConsistencyOverview }
    delete withoutLedger.ledgerVersion
    expect(ConsistencyOverviewSchema.safeParse(withoutLedger).success).toBe(false)
  })
})

describe('ImpactPreviewSchema', () => {
  it('accepts a preview with items', () => {
    expect(ImpactPreviewSchema.parse(validImpactPreview)).toEqual(validImpactPreview)
  })

  it('rejects invalid severities and unknown fields', () => {
    const invalidItem = {
      ...validImpactPreview.items[0]!,
      severity: 'info'
    }
    expect(
      ImpactPreviewSchema.safeParse({ ...validImpactPreview, items: [invalidItem] }).success
    ).toBe(false)
    expect(ImpactPreviewSchema.safeParse({ ...validImpactPreview, extra: 'nope' }).success).toBe(
      false
    )
  })
})

describe('FactOverridePayloadSchema', () => {
  it('accepts a full payload and an empty overlay', () => {
    expect(FactOverridePayloadSchema.parse(validFactOverridePayload)).toEqual(
      validFactOverridePayload
    )
    expect(FactOverridePayloadSchema.parse({})).toEqual({})
  })

  it('accepts null object, value, and ticks fields', () => {
    const cleared: FactOverridePayload = {
      objectId: null,
      value: null,
      validFromTick: null,
      validToTick: null
    }
    expect(FactOverridePayloadSchema.parse(cleared)).toEqual(cleared)
  })

  it('rejects unknown fields and invalid enum values', () => {
    expect(
      FactOverridePayloadSchema.safeParse({ ...validFactOverridePayload, quote: 'nope' }).success
    ).toBe(false)
    expect(
      FactOverridePayloadSchema.safeParse({ ...validFactOverridePayload, predicate: 'teleports' })
        .success
    ).toBe(false)
    expect(
      FactOverridePayloadSchema.safeParse({ ...validFactOverridePayload, timePrecision: 'day' })
        .success
    ).toBe(false)
  })
})

describe('FactOverrideViewSchema', () => {
  it('accepts an override view with payload and null payload', () => {
    expect(FactOverrideViewSchema.parse(validFactOverrideView)).toEqual(validFactOverrideView)
    const suppressed: FactOverrideView = {
      ...validFactOverrideView,
      action: 'suppress',
      payload: null
    }
    expect(FactOverrideViewSchema.parse(suppressed)).toEqual(suppressed)
  })

  it('rejects invalid action/scope/status and unknown payload fields', () => {
    expect(
      FactOverrideViewSchema.safeParse({ ...validFactOverrideView, action: 'delete' }).success
    ).toBe(false)
    expect(
      FactOverrideViewSchema.safeParse({ ...validFactOverrideView, scope: 'book' }).success
    ).toBe(false)
    expect(
      FactOverrideViewSchema.safeParse({ ...validFactOverrideView, status: 'deleted' }).success
    ).toBe(false)
    expect(
      FactOverrideViewSchema.safeParse({
        ...validFactOverrideView,
        payload: { unknown: true }
      }).success
    ).toBe(false)
  })
})

describe('ChapterFactViewSchema', () => {
  it('accepts a chapter fact view', () => {
    expect(ChapterFactViewSchema.parse(validChapterFactView)).toEqual(validChapterFactView)
  })

  it('accepts a world fact with an empty subjectId', () => {
    const worldFact = {
      ...validChapterFactView,
      subjectId: '',
      subjectName: '世界'
    }
    expect(ChapterFactViewSchema.parse(worldFact)).toEqual(worldFact)
  })

  it('rejects invalid predicate, truth, narrative mode, precision, and unknown fields', () => {
    expect(
      ChapterFactViewSchema.safeParse({ ...validChapterFactView, predicate: 'teleports' }).success
    ).toBe(false)
    expect(
      ChapterFactViewSchema.safeParse({ ...validChapterFactView, truthStatus: 'false' }).success
    ).toBe(false)
    expect(
      ChapterFactViewSchema.safeParse({ ...validChapterFactView, narrativeMode: 'legend' }).success
    ).toBe(false)
    expect(
      ChapterFactViewSchema.safeParse({ ...validChapterFactView, timePrecision: 'day' }).success
    ).toBe(false)
    expect(
      ChapterFactViewSchema.safeParse({ ...validChapterFactView, extra: 'nope' }).success
    ).toBe(false)
  })
})

describe('ChapterFactsViewSchema', () => {
  it('accepts a chapter facts view', () => {
    expect(ChapterFactsViewSchema.parse(validChapterFactsView)).toEqual(validChapterFactsView)
  })

  it('rejects an unknown entity type and non-boolean editable', () => {
    const badEntity = {
      ...validChapterFactsView,
      entities: [{ id: 'entity-1', name: '林澈', type: 'dragon' }]
    }
    expect(ChapterFactsViewSchema.safeParse(badEntity).success).toBe(false)
    expect(
      ChapterFactsViewSchema.safeParse({ ...validChapterFactsView, editable: 'yes' }).success
    ).toBe(false)
  })
})

describe('FactCorrectionRequestSchema', () => {
  const suppress: FactCorrectionRequest = {
    chapterId: 'chapter-1',
    action: 'suppress',
    factId: 'fact-1',
    reason: '重复事实'
  }
  const replace: FactCorrectionRequest = {
    chapterId: 'chapter-1',
    action: 'replace',
    factId: 'fact-1',
    patch: { value: '新视' },
    reason: '统一名称'
  }
  const assert: FactCorrectionRequest = {
    chapterId: 'chapter-1',
    action: 'assert',
    assertion: { subjectId: 'entity-1', predicate: 'has_ability', objectId: 'entity-2' },
    reason: '补充事实'
  }

  it('accepts suppress, replace, and assert shapes', () => {
    expect(FactCorrectionRequestSchema.parse(suppress)).toEqual(suppress)
    expect(FactCorrectionRequestSchema.parse(replace)).toEqual(replace)
    expect(FactCorrectionRequestSchema.parse(assert)).toEqual(assert)
  })

  it('requires factId for suppress and replace, and patch/assertion per action', () => {
    expect(
      FactCorrectionRequestSchema.safeParse({
        chapterId: 'chapter-1',
        action: 'suppress',
        reason: '重复'
      }).success
    ).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({
        chapterId: 'chapter-1',
        action: 'replace',
        patch: { value: '新视' },
        reason: '统一名称'
      }).success
    ).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({
        chapterId: 'chapter-1',
        action: 'replace',
        factId: 'fact-1',
        reason: '统一名称'
      }).success
    ).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({
        chapterId: 'chapter-1',
        action: 'assert',
        reason: '补充事实'
      }).success
    ).toBe(false)
  })

  it('rejects irrelevant fields for each action and unknown fields', () => {
    expect(FactCorrectionRequestSchema.safeParse({ ...suppress, patch: { value: '新视' } }).success).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({
        ...suppress,
        assertion: { subjectId: 'entity-1', predicate: 'has_ability' }
      }).success
    ).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({
        ...replace,
        assertion: { subjectId: 'entity-1', predicate: 'has_ability' }
      }).success
    ).toBe(false)
    expect(
      FactCorrectionRequestSchema.safeParse({ ...assert, factId: 'fact-1' }).success
    ).toBe(false)
    expect(FactCorrectionRequestSchema.safeParse({ ...assert, patch: { value: '新视' } }).success).toBe(
      false
    )
    expect(FactCorrectionRequestSchema.safeParse({ ...suppress, extra: true }).success).toBe(false)
    expect(FactCorrectionRequestSchema.safeParse({ ...suppress, action: 'delete' }).success).toBe(
      false
    )
  })
})

describe('AiSettingsInputSchema', () => {
  it('accepts a valid input', () => {
    expect(AiSettingsInputSchema.parse(validAiSettings)).toEqual(validAiSettings)
  })

  it('rejects an empty baseUrl', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, baseUrl: '' }
      }).success
    ).toBe(false)
  })

  it('rejects an invalid baseUrl', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, baseUrl: 'not-a-url' }
      }).success
    ).toBe(false)
  })

  it('accepts http and https base URLs and rejects other protocols', () => {
    const withBaseUrl = (baseUrl: string) => ({
      ...validAiSettings,
      provider: { ...validAiSettings.provider, baseUrl }
    })

    for (const baseUrl of ['http://localhost:11434/v1', 'https://api.example.com/v1']) {
      expect(AiSettingsInputSchema.safeParse(withBaseUrl(baseUrl)).success).toBe(true)
    }
    expect(AiSettingsInputSchema.safeParse(withBaseUrl('ftp://example.com/v1')).success).toBe(
      false
    )
  })

  it('rejects an empty apiKey', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, apiKey: '' }
      }).success
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Long-form review, style profile, inbox, and export contracts (M6)
// ---------------------------------------------------------------------------

const validLongIssue: LongReviewIssuePayload = {
  severity: 'medium',
  category: 'pacing',
  title: '第二卷中段节奏松散',
  description: '中段连续三章缺少推进主线的事件。',
  suggestion: '合并日常章节，提前引入反派线索。',
  chapterOrder: 12,
  confidence: 0.68
}

const validStyleProfileInput: StyleProfileInput = {
  name: '冷峻克制',
  pov: '第三人称限知',
  tense: '过去时',
  narrativeDistance: '中距',
  tone: '冷峻克制',
  sentenceRhythm: '短句为主，段末留白',
  vocabulary: '口语与书面语平衡',
  dialogueStyle: '少用副词，对话推进剧情',
  bannedPhrases: ['仿佛', '不禁'],
  sampleText: '雨停在半空。'
}

const validStyleProfileView: StyleProfileView = {
  id: 'style-1',
  scope: 'project',
  entityId: null,
  name: validStyleProfileInput.name,
  pov: validStyleProfileInput.pov,
  tense: validStyleProfileInput.tense,
  narrativeDistance: validStyleProfileInput.narrativeDistance,
  tone: validStyleProfileInput.tone,
  sentenceRhythm: validStyleProfileInput.sentenceRhythm,
  vocabulary: validStyleProfileInput.vocabulary,
  dialogueStyle: validStyleProfileInput.dialogueStyle,
  bannedPhrases: validStyleProfileInput.bannedPhrases,
  sampleText: validStyleProfileInput.sampleText,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const validProjectReviewIssue: ProjectReviewIssueView = {
  id: 'issue-1',
  runId: 'run-l2',
  layer: 'L2',
  severity: 'medium',
  category: 'pacing',
  title: '第二卷中段节奏松散',
  description: '中段连续三章缺少推进主线的事件。',
  suggestion: '合并日常章节，提前引入反派线索。',
  anchorQuote: null,
  status: 'open',
  dedupKey: 'l2:volume-2:pacing:第二卷中段节奏松散',
  resolutionReason: null,
  exceptionId: null,
  exceptionScope: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  chapterId: 'chapter-12',
  chapterTitle: '第十二章 雪线',
  volumeId: 'volume-2',
  volumeTitle: '第二卷 归途'
}

const validProjectReviewRun: ProjectReviewRunView = {
  id: 'run-l2',
  layer: 'L2',
  scope: 'volume',
  targetId: 'volume-2',
  targetTitle: '第二卷 归途',
  status: 'done',
  model: 'test-model',
  promptVersionId: 'volume.reviewL2.v1',
  inputTokens: 12000,
  outputTokens: 800,
  createdAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T00:00:05.000Z'
}

const validInboxVolume: ReviewInboxVolumeView = {
  id: 'volume-2',
  title: '第二卷 归途',
  order: 2,
  canonChapterCount: 3
}

const validReviewInbox: ReviewInboxView = {
  issues: [validProjectReviewIssue],
  runs: [validProjectReviewRun],
  volumes: [validInboxVolume],
  staleChapterCount: 1
}

const validExportResult: ExportResultView = {
  id: 'export-1',
  format: 'markdown',
  path: '/tmp/project/exports/export-1',
  status: 'done',
  createdAt: '2026-01-01T00:00:00.000Z'
}

const validExportRecord: ExportRecordView = {
  id: 'export-1',
  projectId: 'project-1',
  format: 'json',
  path: '/tmp/project/exports/export-1',
  status: 'running',
  error: null,
  createdAt: '2026-01-01T00:00:00.000Z'
}

describe('M6 enums', () => {
  it('widens issue layers to L0-L3 and defines review, style, and export enums', () => {
    expect(REVIEW_ISSUE_LAYERS).toEqual(['L0', 'L1', 'L2', 'L3'])
    expect(REVIEW_SCOPES).toEqual(['chapter', 'volume', 'arc', 'book'])
    expect(STYLE_PROFILE_SCOPES).toEqual(['project', 'character'])
    expect(EXPORT_FORMATS).toEqual(['markdown', 'json', 'docx', 'epub', 'pdf'])
    expect(EXPORT_RECORD_STATUSES).toEqual(['running', 'done', 'error'])
  })
})

describe('LongReviewIssuePayloadSchema', () => {
  it('accepts a valid issue and a null chapter order', () => {
    expect(LongReviewIssuePayloadSchema.parse(validLongIssue)).toEqual(validLongIssue)
    expect(
      LongReviewIssuePayloadSchema.parse({ ...validLongIssue, chapterOrder: null })
    ).toEqual({ ...validLongIssue, chapterOrder: null })
  })

  it('rejects blocker severity, safety category, and empty titles', () => {
    expect(
      LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, severity: 'blocker' }).success
    ).toBe(false)
    expect(
      LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, category: 'safety' }).success
    ).toBe(false)
    expect(
      LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, title: '' }).success
    ).toBe(false)
  })

  it('requires a positive integer chapter order or null and a 0..1 confidence', () => {
    for (const chapterOrder of [0, -1, 1.5, '12']) {
      expect(
        LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, chapterOrder }).success
      ).toBe(false)
    }
    for (const confidence of [-0.1, 1.1]) {
      expect(
        LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, confidence }).success
      ).toBe(false)
    }
    expect(
      LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, confidence: 1 }).success
    ).toBe(true)
  })

  it('rejects unknown fields', () => {
    expect(
      LongReviewIssuePayloadSchema.safeParse({ ...validLongIssue, anchorQuote: '引文' }).success
    ).toBe(false)
  })
})

describe('L2ReviewSchema and L3ReviewSchema', () => {
  it('accept an issues array and reject unknown top-level fields', () => {
    const validL2: L2Review = { issues: [validLongIssue] }
    const validL3: L3Review = { issues: [validLongIssue] }
    expect(L2ReviewSchema.parse(validL2)).toEqual(validL2)
    expect(L3ReviewSchema.parse(validL3)).toEqual(validL3)
    expect(L2ReviewSchema.safeParse({ ...validL2, model: 'extra' }).success).toBe(false)
    expect(L3ReviewSchema.safeParse({ ...validL3, summary: 'extra' }).success).toBe(false)
  })

  it('reject invalid nested issues', () => {
    expect(
      L2ReviewSchema.safeParse({ issues: [{ ...validLongIssue, severity: 'blocker' }] }).success
    ).toBe(false)
    expect(
      L3ReviewSchema.safeParse({ issues: [{ ...validLongIssue, chapterOrder: 0 }] }).success
    ).toBe(false)
  })
})

describe('StyleProfileInputSchema', () => {
  it('accepts a valid input and trims the name', () => {
    expect(StyleProfileInputSchema.parse(validStyleProfileInput)).toEqual(validStyleProfileInput)
    expect(
      StyleProfileInputSchema.parse({ ...validStyleProfileInput, name: '  冷峻克制  ' }).name
    ).toBe('冷峻克制')
  })

  it('requires a non-blank name of at most 100 characters', () => {
    for (const name of ['', '   ', '长'.repeat(101)]) {
      expect(
        StyleProfileInputSchema.safeParse({ ...validStyleProfileInput, name }).success
      ).toBe(false)
    }
    expect(
      StyleProfileInputSchema.safeParse({ ...validStyleProfileInput, name: '长'.repeat(100) })
        .success
    ).toBe(true)
  })

  it('caps every text field at 500 characters', () => {
    const textFields = [
      'pov',
      'tense',
      'narrativeDistance',
      'tone',
      'sentenceRhythm',
      'vocabulary',
      'dialogueStyle'
    ] as const
    for (const field of textFields) {
      expect(
        StyleProfileInputSchema.safeParse({
          ...validStyleProfileInput,
          [field]: '长'.repeat(500)
        }).success
      ).toBe(true)
      expect(
        StyleProfileInputSchema.safeParse({
          ...validStyleProfileInput,
          [field]: '长'.repeat(501)
        }).success
      ).toBe(false)
    }
  })

  it('caps banned phrases at 50 items of 100 characters each', () => {
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        bannedPhrases: Array.from({ length: 50 }, (_, index) => `短语${index}`)
      }).success
    ).toBe(true)
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        bannedPhrases: Array.from({ length: 51 }, (_, index) => `短语${index}`)
      }).success
    ).toBe(false)
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        bannedPhrases: ['长'.repeat(100)]
      }).success
    ).toBe(true)
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        bannedPhrases: ['长'.repeat(101)]
      }).success
    ).toBe(false)
  })

  it('caps sampleText at 4000 characters and rejects unknown fields', () => {
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        sampleText: '长'.repeat(4000)
      }).success
    ).toBe(true)
    expect(
      StyleProfileInputSchema.safeParse({
        ...validStyleProfileInput,
        sampleText: '长'.repeat(4001)
      }).success
    ).toBe(false)
    expect(
      StyleProfileInputSchema.safeParse({ ...validStyleProfileInput, scope: 'project' }).success
    ).toBe(false)
  })
})

describe('StyleProfileViewSchema', () => {
  it('accepts project and character scoped views', () => {
    expect(StyleProfileViewSchema.parse(validStyleProfileView)).toEqual(validStyleProfileView)
    const characterView: StyleProfileView = {
      ...validStyleProfileView,
      id: 'style-2',
      scope: 'character',
      entityId: 'entity-1',
      name: '林澈口吻'
    }
    expect(StyleProfileViewSchema.parse(characterView)).toEqual(characterView)
  })

  it('rejects invalid scope, bannedPhrases, and unknown fields', () => {
    expect(
      StyleProfileViewSchema.safeParse({ ...validStyleProfileView, scope: 'book' }).success
    ).toBe(false)
    expect(
      StyleProfileViewSchema.safeParse({ ...validStyleProfileView, bannedPhrases: '仿佛' }).success
    ).toBe(false)
    expect(
      StyleProfileViewSchema.safeParse({ ...validStyleProfileView, extra: true }).success
    ).toBe(false)
  })
})

describe('ProjectReviewIssueViewSchema', () => {
  it('accepts an L2 issue and an L0 blocker with exception linkage', () => {
    expect(ProjectReviewIssueViewSchema.parse(validProjectReviewIssue)).toEqual(
      validProjectReviewIssue
    )
    const exceptionIssue: ProjectReviewIssueView = {
      ...validProjectReviewIssue,
      id: 'issue-l0',
      layer: 'L0',
      severity: 'blocker',
      category: 'consistency',
      status: 'exception',
      resolutionReason: '作者声明例外',
      exceptionId: 'exception-1',
      exceptionScope: 'chapter',
      chapterId: null,
      chapterTitle: null,
      volumeId: null,
      volumeTitle: null
    }
    expect(ProjectReviewIssueViewSchema.parse(exceptionIssue)).toEqual(exceptionIssue)
  })

  it('rejects invalid enums, non-string fields, and unknown fields', () => {
    const invalidFields: Array<Record<string, unknown>> = [
      { layer: 'L4' },
      { severity: 'fatal' },
      { category: 'nonsense' },
      { status: 'pending' },
      { exceptionScope: 'project' },
      { chapterId: 12 },
      { title: '' },
      { extra: true }
    ]
    for (const patch of invalidFields) {
      expect(
        ProjectReviewIssueViewSchema.safeParse({ ...validProjectReviewIssue, ...patch }).success
      ).toBe(false)
    }
  })
})

describe('ProjectReviewRunViewSchema', () => {
  it('accepts L2 volume and L3 book runs with nullable fields', () => {
    expect(ProjectReviewRunViewSchema.parse(validProjectReviewRun)).toEqual(
      validProjectReviewRun
    )
    const queuedBookRun: ProjectReviewRunView = {
      ...validProjectReviewRun,
      id: 'run-l3',
      layer: 'L3',
      scope: 'book',
      targetId: 'project-1',
      targetTitle: '星海拾荒者',
      status: 'queued',
      model: null,
      promptVersionId: null,
      inputTokens: 0,
      outputTokens: 0,
      finishedAt: null
    }
    expect(ProjectReviewRunViewSchema.parse(queuedBookRun)).toEqual(queuedBookRun)
  })

  it('rejects bad enums, negative or non-integer tokens, and unknown fields', () => {
    const invalidFields: Array<Record<string, unknown>> = [
      { layer: 'L4' },
      { scope: 'project' },
      { status: 'ok' },
      { inputTokens: -1 },
      { outputTokens: 1.5 },
      { targetId: '' },
      { extra: true }
    ]
    for (const patch of invalidFields) {
      expect(
        ProjectReviewRunViewSchema.safeParse({ ...validProjectReviewRun, ...patch }).success
      ).toBe(false)
    }
  })
})

describe('ReviewInboxViewSchema', () => {
  it('accepts empty and populated inboxes', () => {
    expect(ReviewInboxViewSchema.parse(validReviewInbox)).toEqual(validReviewInbox)
    const empty: ReviewInboxView = {
      issues: [],
      runs: [],
      volumes: [],
      staleChapterCount: 0
    }
    expect(ReviewInboxViewSchema.parse(empty)).toEqual(empty)
  })

  it('rejects negative counts, missing fields, and bad nested rows', () => {
    expect(
      ReviewInboxViewSchema.safeParse({ ...validReviewInbox, staleChapterCount: -1 }).success
    ).toBe(false)
    expect(
      ReviewInboxViewSchema.safeParse({ ...validReviewInbox, staleChapterCount: 1.5 }).success
    ).toBe(false)
    const missingVolumes: Partial<ReviewInboxView> = { ...validReviewInbox }
    delete missingVolumes.volumes
    expect(ReviewInboxViewSchema.safeParse(missingVolumes).success).toBe(false)
    expect(
      ReviewInboxViewSchema.safeParse({
        ...validReviewInbox,
        volumes: [{ ...validInboxVolume, canonChapterCount: -1 }]
      }).success
    ).toBe(false)
    expect(
      ReviewInboxViewSchema.safeParse({
        ...validReviewInbox,
        issues: [{ ...validProjectReviewIssue, layer: 'L4' }]
      }).success
    ).toBe(false)
    expect(ReviewInboxViewSchema.safeParse({ ...validReviewInbox, extra: true }).success).toBe(
      false
    )
  })

  it('validates volume rows independently', () => {
    expect(ReviewInboxVolumeViewSchema.parse(validInboxVolume)).toEqual(validInboxVolume)
    expect(
      ReviewInboxVolumeViewSchema.safeParse({ ...validInboxVolume, order: 0 }).success
    ).toBe(true)
    expect(
      ReviewInboxVolumeViewSchema.safeParse({ ...validInboxVolume, order: -1 }).success
    ).toBe(false)
    expect(
      ReviewInboxVolumeViewSchema.safeParse({ ...validInboxVolume, title: '' }).success
    ).toBe(false)
  })
})

describe('ExportResultViewSchema', () => {
  it('accepts a completed snapshot result', () => {
    expect(ExportResultViewSchema.parse(validExportResult)).toEqual(validExportResult)
  })

  it('rejects non-done statuses, unsupported formats, and unknown fields', () => {
    const invalidFields: Array<Record<string, unknown>> = [
      { status: 'running' },
      { status: 'error' },
      { format: 'html' },
      { path: '' },
      { id: '' },
      { extra: true }
    ]
    for (const patch of invalidFields) {
      expect(
        ExportResultViewSchema.safeParse({ ...validExportResult, ...patch }).success
      ).toBe(false)
    }
  })
})

describe('ExportRecordViewSchema', () => {
  it('accepts running, done, and error records', () => {
    expect(ExportRecordViewSchema.parse(validExportRecord)).toEqual(validExportRecord)
    for (const status of ['done', 'error'] as const) {
      const record: ExportRecordView = {
        ...validExportRecord,
        status,
        error: status === 'error' ? '磁盘已满' : null
      }
      expect(ExportRecordViewSchema.parse(record)).toEqual(record)
    }
  })

  it('rejects invalid enums, missing error, and unknown fields', () => {
    const invalidFields: Array<Record<string, unknown>> = [
      { status: 'pending' },
      { format: 'html' },
      { projectId: '' },
      { extra: true }
    ]
    for (const patch of invalidFields) {
      expect(
        ExportRecordViewSchema.safeParse({ ...validExportRecord, ...patch }).success
      ).toBe(false)
    }
    const missingError: Partial<ExportRecordView> = { ...validExportRecord }
    delete missingError.error
    expect(ExportRecordViewSchema.safeParse(missingError).success).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Story Doctor contracts (M7)
// ---------------------------------------------------------------------------

describe('M7 enums', () => {
  it('exports the story doctor statuses and usage feature', () => {
    expect(STORY_DOCTOR_RUN_STATUSES).toEqual(['proposed', 'applied', 'rejected', 'undone'])
    expect(STORY_DOCTOR_CORRECTION_STATUSES).toEqual([
      'proposed',
      'applied',
      'rejected',
      'undone'
    ])
    expect(USAGE_FEATURES).toContain('story_doctor')
  })
})

const validStoryDoctorSuppress: StoryDoctorAiCorrection = {
  action: 'suppress',
  chapterId: 'chapter-1',
  factId: 'fact-1',
  reason: '重复事实',
  explanation: '同一事实在账本中存在两条记录',
  confidence: 0.9
}

const validStoryDoctorReplace: StoryDoctorAiCorrection = {
  action: 'replace',
  chapterId: 'chapter-1',
  factId: 'fact-1',
  patch: { value: '新视' },
  reason: '统一名称',
  explanation: '前文使用新视，账本仍记录灵视',
  confidence: 0.85
}

const validStoryDoctorAssert: StoryDoctorAiCorrection = {
  action: 'assert',
  chapterId: 'chapter-2',
  assertion: { subjectId: 'entity-1', predicate: 'has_ability', objectId: 'entity-2' },
  reason: '补充事实',
  explanation: '第二章明确写到他获得新能力',
  confidence: 0.8
}

const validStoryDoctorAiResult: StoryDoctorAiResult = {
  interpretation: '作者希望把灵视统一为新视。',
  corrections: [validStoryDoctorReplace]
}

const validStoryDoctorProposal: StoryDoctorProposalView = {
  id: 'corr-1',
  runId: 'run-1',
  chapterId: 'chapter-1',
  chapterTitle: '第一章 雨夜',
  chapterOrder: 1,
  action: 'replace',
  targetFactId: 'fact-1',
  targetFactLabel: '林昼 拥有能力：灵视',
  patch: { value: '新视' },
  assertion: null,
  reason: '统一名称',
  explanation: '前文使用新视',
  confidence: 0.85,
  status: 'proposed',
  overrideId: null,
  changeSetId: null,
  createdAt: '2026-12-16T00:00:00.000Z',
  resolvedAt: null
}

const validStoryDoctorRunSummary: StoryDoctorRunSummaryView = {
  id: 'run-1',
  message: '把灵视统一为新视',
  interpretation: '作者希望统一能力名称。',
  status: 'proposed',
  model: 'model-a',
  promptVersionId: 'story.doctor.v1',
  inputTokens: 320,
  outputTokens: 140,
  proposalCount: 1,
  createdAt: '2026-12-16T00:00:00.000Z',
  resolvedAt: null
}

const validStoryDoctorImpact: ImpactPreviewItem = {
  targetChapterId: 'chapter-2',
  targetChapterTitle: '第二章 无光之城',
  targetChapterOrder: 2,
  severity: 'high',
  reason: '下游章节仍引用旧事实',
  suggestedFix: '修订第二章',
  evidence: [{ evidenceType: 'fact', evidenceId: 'fact-2', quote: '他仍在使用灵视。' }]
}

const validStoryDoctorRunDetail: StoryDoctorRunDetailView = {
  ...validStoryDoctorRunSummary,
  proposals: [validStoryDoctorProposal],
  impacts: [validStoryDoctorImpact]
}

describe('StoryDoctorAiCorrectionSchema', () => {
  it('accepts suppress, replace, and assert shapes and trims reason/explanation', () => {
    expect(StoryDoctorAiCorrectionSchema.parse(validStoryDoctorSuppress)).toEqual(
      validStoryDoctorSuppress
    )
    expect(StoryDoctorAiCorrectionSchema.parse(validStoryDoctorReplace)).toEqual(
      validStoryDoctorReplace
    )
    expect(StoryDoctorAiCorrectionSchema.parse(validStoryDoctorAssert)).toEqual(
      validStoryDoctorAssert
    )
    expect(
      StoryDoctorAiCorrectionSchema.parse({
        ...validStoryDoctorSuppress,
        reason: '  重复事实  ',
        explanation: '  解释  '
      })
    ).toMatchObject({ reason: '重复事实', explanation: '解释' })
  })

  it('enforces action-specific factId, patch, and assertion requirements', () => {
    const invalidCases: unknown[] = [
      { ...validStoryDoctorSuppress, factId: undefined },
      { ...validStoryDoctorSuppress, patch: { value: '新视' } },
      { ...validStoryDoctorSuppress, assertion: { predicate: 'owns' } },
      { ...validStoryDoctorReplace, factId: undefined },
      { ...validStoryDoctorReplace, patch: undefined },
      { ...validStoryDoctorReplace, assertion: { predicate: 'owns' } },
      { ...validStoryDoctorAssert, assertion: undefined },
      { ...validStoryDoctorAssert, factId: 'fact-1' },
      { ...validStoryDoctorAssert, patch: { value: '新视' } },
      { ...validStoryDoctorSuppress, action: 'delete' },
      { ...validStoryDoctorSuppress, chapterId: '' },
      { ...validStoryDoctorSuppress, factId: '' },
      { ...validStoryDoctorReplace, patch: { predicate: 'bogus' } },
      { ...validStoryDoctorSuppress, extra: true }
    ]
    for (const candidate of invalidCases) {
      expect(StoryDoctorAiCorrectionSchema.safeParse(candidate).success).toBe(false)
    }
  })

  it('bounds reason, explanation, confidence, and strict fields', () => {
    for (const invalid of [
      { reason: '' },
      { reason: '   ' },
      { reason: '理'.repeat(1001) },
      { explanation: '' },
      { explanation: '  ' },
      { explanation: '解'.repeat(1001) },
      { confidence: -0.01 },
      { confidence: 1.01 },
      { confidence: '0.5' }
    ]) {
      expect(
        StoryDoctorAiCorrectionSchema.safeParse({ ...validStoryDoctorSuppress, ...invalid })
          .success
      ).toBe(false)
    }
    expect(
      StoryDoctorAiCorrectionSchema.safeParse({
        ...validStoryDoctorSuppress,
        reason: '理'.repeat(1000),
        explanation: '解'.repeat(1000),
        confidence: 0
      }).success
    ).toBe(true)
    expect(
      StoryDoctorAiCorrectionSchema.safeParse({ ...validStoryDoctorSuppress, confidence: 1 }).success
    ).toBe(true)
  })
})

describe('StoryDoctorAiResultSchema', () => {
  it('accepts a result and an empty corrections array', () => {
    expect(StoryDoctorAiResultSchema.parse(validStoryDoctorAiResult)).toEqual(
      validStoryDoctorAiResult
    )
    expect(
      StoryDoctorAiResultSchema.parse({ interpretation: '无需修正', corrections: [] })
    ).toEqual({ interpretation: '无需修正', corrections: [] })
    expect(
      StoryDoctorAiResultSchema.parse({
        interpretation: '  统一名称  ',
        corrections: [validStoryDoctorReplace]
      })
    ).toMatchObject({ interpretation: '统一名称' })
  })

  it('rejects invalid interpretation, too many corrections, invalid corrections, and extra keys', () => {
    for (const interpretation of ['', '   ', '解'.repeat(2001)]) {
      expect(
        StoryDoctorAiResultSchema.safeParse({ interpretation, corrections: [] }).success
      ).toBe(false)
    }
    expect(
      StoryDoctorAiResultSchema.safeParse({
        interpretation: '解'.repeat(2000),
        corrections: []
      }).success
    ).toBe(true)
    const eight = Array.from({ length: 8 }, () => validStoryDoctorReplace)
    expect(
      StoryDoctorAiResultSchema.safeParse({ interpretation: '八条', corrections: eight }).success
    ).toBe(true)
    expect(
      StoryDoctorAiResultSchema.safeParse({
        interpretation: '九条',
        corrections: [...eight, validStoryDoctorReplace]
      }).success
    ).toBe(false)
    expect(
      StoryDoctorAiResultSchema.safeParse({
        interpretation: '坏提案',
        corrections: [{ ...validStoryDoctorSuppress, factId: undefined }]
      }).success
    ).toBe(false)
    expect(StoryDoctorAiResultSchema.safeParse({ ...validStoryDoctorAiResult, extra: true }).success).toBe(
      false
    )
  })
})

describe('StoryDoctorProposalViewSchema', () => {
  it('accepts action-specific proposal views with nullable fields', () => {
    expect(StoryDoctorProposalViewSchema.parse(validStoryDoctorProposal)).toEqual(
      validStoryDoctorProposal
    )
    const assertProposal: StoryDoctorProposalView = {
      ...validStoryDoctorProposal,
      id: 'corr-2',
      chapterId: 'chapter-2',
      chapterTitle: null,
      chapterOrder: null,
      action: 'assert',
      targetFactId: null,
      targetFactLabel: null,
      patch: null,
      assertion: { subjectId: 'entity-1', predicate: 'has_ability', objectId: 'entity-2' },
      status: 'applied',
      overrideId: 'override-1',
      changeSetId: 'change-set-1',
      resolvedAt: '2026-12-16T01:00:00.000Z'
    }
    expect(StoryDoctorProposalViewSchema.parse(assertProposal)).toEqual(assertProposal)
  })

  it('rejects invalid enums, bounds, missing fields, and unknown keys', () => {
    const invalidCases: Array<Record<string, unknown>> = [
      { status: 'pending' },
      { action: 'delete' },
      { confidence: -0.1 },
      { confidence: 1.1 },
      { chapterOrder: 0 },
      { chapterOrder: -1 },
      { chapterOrder: 1.5 },
      { id: '' },
      { runId: '' },
      { chapterId: '' },
      { targetFactId: '' },
      { overrideId: '' },
      { changeSetId: '' },
      { patch: { predicate: 'bogus' } },
      { assertion: { predicate: 'bogus' } },
      { extra: true }
    ]
    for (const patch of invalidCases) {
      expect(
        StoryDoctorProposalViewSchema.safeParse({ ...validStoryDoctorProposal, ...patch }).success
      ).toBe(false)
    }
    const missingResolvedAt: Partial<StoryDoctorProposalView> = { ...validStoryDoctorProposal }
    delete missingResolvedAt.resolvedAt
    expect(StoryDoctorProposalViewSchema.safeParse(missingResolvedAt).success).toBe(false)
  })
})

describe('StoryDoctorRunSummaryViewSchema', () => {
  it('accepts proposed and resolved summaries', () => {
    expect(StoryDoctorRunSummaryViewSchema.parse(validStoryDoctorRunSummary)).toEqual(
      validStoryDoctorRunSummary
    )
    const resolved: StoryDoctorRunSummaryView = {
      ...validStoryDoctorRunSummary,
      status: 'undone',
      model: null,
      promptVersionId: null,
      inputTokens: 0,
      outputTokens: 0,
      proposalCount: 0,
      resolvedAt: '2026-12-16T01:00:00.000Z'
    }
    expect(StoryDoctorRunSummaryViewSchema.parse(resolved)).toEqual(resolved)
  })

  it('rejects invalid enums, counts, missing fields, and unknown keys', () => {
    const invalidCases: Array<Record<string, unknown>> = [
      { status: 'done' },
      { inputTokens: -1 },
      { inputTokens: 1.5 },
      { outputTokens: -1 },
      { proposalCount: -1 },
      { proposalCount: 0.5 },
      { message: 123 },
      { extra: true }
    ]
    for (const patch of invalidCases) {
      expect(
        StoryDoctorRunSummaryViewSchema.safeParse({ ...validStoryDoctorRunSummary, ...patch })
          .success
      ).toBe(false)
    }
    const missingResolvedAt: Partial<StoryDoctorRunSummaryView> = {
      ...validStoryDoctorRunSummary
    }
    delete missingResolvedAt.resolvedAt
    expect(StoryDoctorRunSummaryViewSchema.safeParse(missingResolvedAt).success).toBe(false)
  })
})

describe('StoryDoctorRunDetailViewSchema', () => {
  it('accepts details with proposals and impacts, including empty arrays', () => {
    expect(StoryDoctorRunDetailViewSchema.parse(validStoryDoctorRunDetail)).toEqual(
      validStoryDoctorRunDetail
    )
    expect(
      StoryDoctorRunDetailViewSchema.parse({
        ...validStoryDoctorRunSummary,
        proposals: [],
        impacts: []
      })
    ).toEqual({ ...validStoryDoctorRunSummary, proposals: [], impacts: [] })
  })

  it('rejects invalid nested proposals and impacts, missing arrays, and unknown keys', () => {
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({
        ...validStoryDoctorRunDetail,
        proposals: [{ ...validStoryDoctorProposal, status: 'pending' }]
      }).success
    ).toBe(false)
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({
        ...validStoryDoctorRunDetail,
        impacts: [{ ...validStoryDoctorImpact, severity: 'info' }]
      }).success
    ).toBe(false)
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({
        ...validStoryDoctorRunDetail,
        impacts: [{ ...validStoryDoctorImpact, targetChapterOrder: 0 }]
      }).success
    ).toBe(false)
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({
        ...validStoryDoctorRunDetail,
        impacts: [{ ...validStoryDoctorImpact, extra: true }]
      }).success
    ).toBe(false)
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({
        ...validStoryDoctorRunDetail,
        impacts: [
          {
            ...validStoryDoctorImpact,
            evidence: [{ ...validStoryDoctorImpact.evidence[0]!, evidenceId: null }]
          }
        ]
      }).success
    ).toBe(true)
    expect(
      StoryDoctorRunDetailViewSchema.safeParse({ ...validStoryDoctorRunDetail, extra: true }).success
    ).toBe(false)
    const missingImpacts: Partial<StoryDoctorRunDetailView> = { ...validStoryDoctorRunDetail }
    delete missingImpacts.impacts
    expect(StoryDoctorRunDetailViewSchema.safeParse(missingImpacts).success).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Import and path-picker contracts (M8)
// ---------------------------------------------------------------------------

const validChapterPreview: ManuscriptChapterPreview = {
  title: '第一章 雨夜',
  wordCount: 1200
}

const validManuscriptPreview: ManuscriptPreviewView = {
  suggestedTitle: '雨夜手稿',
  chapters: [validChapterPreview],
  totalWords: 1200,
  sourceKind: 'file'
}

const validImportManuscript: ImportManuscriptInput = {
  path: '/tmp/manuscripts/draft.md',
  title: '雨夜手稿',
  genre: '悬疑'
}

const validImportFolder: ImportFolderInput = {
  sourcePath: '/tmp/projects/rain'
}

const pickPathKinds: PickPathKind[] = ['folder', 'file', 'archive']
const validPickPath: PickPathInput = { kind: pickPathKinds[0]! }

describe('ManuscriptChapterPreviewSchema', () => {
  it('accepts a valid chapter preview', () => {
    expect(ManuscriptChapterPreviewSchema.parse(validChapterPreview)).toEqual(validChapterPreview)
  })

  it('rejects missing, blank, mistyped, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      {},
      { title: '第一章' },
      { wordCount: 1200 },
      { title: '', wordCount: 1200 },
      { title: '第一章', wordCount: -1 },
      { title: '第一章', wordCount: 1.5 },
      { title: 123, wordCount: 1200 },
      { ...validChapterPreview, extra: true },
      null,
      'chapter',
      []
    ]
    for (const shape of invalidShapes) {
      expect(ManuscriptChapterPreviewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ManuscriptPreviewViewSchema', () => {
  it('accepts file and folder previews, including an empty chapter list', () => {
    expect(ManuscriptPreviewViewSchema.parse(validManuscriptPreview)).toEqual(
      validManuscriptPreview
    )
    const folderPreview: ManuscriptPreviewView = {
      ...validManuscriptPreview,
      sourceKind: 'folder'
    }
    expect(ManuscriptPreviewViewSchema.parse(folderPreview)).toEqual(folderPreview)
    const emptyPreview: ManuscriptPreviewView = {
      suggestedTitle: '空手稿',
      chapters: [],
      totalWords: 0,
      sourceKind: 'file'
    }
    expect(ManuscriptPreviewViewSchema.parse(emptyPreview)).toEqual(emptyPreview)
    const maxTitlePreview: ManuscriptPreviewView = {
      ...validManuscriptPreview,
      suggestedTitle: '题'.repeat(100)
    }
    expect(ManuscriptPreviewViewSchema.parse(maxTitlePreview)).toEqual(
      maxTitlePreview
    )
  })

  it('rejects an invalid sourceKind, bad counts, missing fields, and unknown keys', () => {
    const invalidPreviews: unknown[] = [
      { ...validManuscriptPreview, sourceKind: 'directory' },
      { ...validManuscriptPreview, totalWords: -1 },
      { ...validManuscriptPreview, totalWords: 1.5 },
      { ...validManuscriptPreview, suggestedTitle: '' },
      { ...validManuscriptPreview, suggestedTitle: '题'.repeat(101) },
      { ...validManuscriptPreview, extra: true },
      { ...validManuscriptPreview, chapters: [{ ...validChapterPreview, extra: true }] },
      { ...validManuscriptPreview, chapters: [{ title: '', wordCount: 1 }] },
      { suggestedTitle: '雨夜手稿', chapters: [], sourceKind: 'file' },
      { ...validManuscriptPreview, chapters: undefined },
      { ...validManuscriptPreview, sourceKind: undefined },
      null,
      42,
      []
    ]
    for (const shape of invalidPreviews) {
      expect(ManuscriptPreviewViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ImportManuscriptInputSchema', () => {
  it('accepts full, minimal, undefined, and null-genre inputs', () => {
    expect(ImportManuscriptInputSchema.parse(validImportManuscript)).toEqual(
      validImportManuscript
    )
    expect(ImportManuscriptInputSchema.parse({ path: validImportManuscript.path })).toEqual({
      path: validImportManuscript.path
    })
    expect(
      ImportManuscriptInputSchema.parse({ path: validImportManuscript.path, genre: null })
    ).toEqual({ path: validImportManuscript.path, genre: null })
    expect(
      ImportManuscriptInputSchema.safeParse({
        path: validImportManuscript.path,
        title: '',
        genre: undefined
      }).success
    ).toBe(true)
    expect(
      ImportManuscriptInputSchema.safeParse({
        path: validImportManuscript.path,
        title: undefined
      }).success
    ).toBe(true)
  })

  it('trims the path but leaves title and genre untrimmed for the service', () => {
    const parsed = ImportManuscriptInputSchema.parse({
      path: '  /tmp/manuscripts/draft.md  ',
      title: '  雨夜手稿  ',
      genre: '  悬疑  '
    })
    expect(parsed).toEqual({
      path: '/tmp/manuscripts/draft.md',
      title: '  雨夜手稿  ',
      genre: '  悬疑  '
    })
  })

  it('accepts fields at their bounds and rejects values beyond them', () => {
    const maxPath = '/a'.repeat(2048)
    expect(
      ImportManuscriptInputSchema.safeParse({
        path: maxPath,
        title: '题'.repeat(100),
        genre: '类'.repeat(50)
      }).success
    ).toBe(true)

    const invalidShapes: unknown[] = [
      {},
      { title: '雨夜手稿' },
      { path: '' },
      { path: '   ' },
      { path: 123 },
      { path: 'a'.repeat(4097) },
      { path: validImportManuscript.path, title: '题'.repeat(101) },
      { path: validImportManuscript.path, title: null },
      { path: validImportManuscript.path, genre: '类'.repeat(51) },
      { ...validImportManuscript, extra: true },
      null,
      'path',
      []
    ]
    for (const shape of invalidShapes) {
      expect(ImportManuscriptInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ImportFolderInputSchema', () => {
  it('accepts and trims a folder path within bounds', () => {
    expect(ImportFolderInputSchema.parse(validImportFolder)).toEqual(validImportFolder)
    expect(
      ImportFolderInputSchema.parse({ sourcePath: '  /tmp/projects/rain  ' })
    ).toEqual({ sourcePath: '/tmp/projects/rain' })
    expect(
      ImportFolderInputSchema.safeParse({ sourcePath: 'a'.repeat(4096) }).success
    ).toBe(true)
  })

  it('rejects missing, blank, mistyped, too-long, and unknown field shapes', () => {
    const invalidShapes: unknown[] = [
      {},
      { sourcePath: '' },
      { sourcePath: '   ' },
      { sourcePath: 'a'.repeat(4097) },
      { sourcePath: 123 },
      { ...validImportFolder, extra: true },
      null,
      'folder',
      []
    ]
    for (const shape of invalidShapes) {
      expect(ImportFolderInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('PickPathInputSchema', () => {
  it('accepts folder, file, and archive kinds', () => {
    expect(PickPathInputSchema.parse(validPickPath)).toEqual(validPickPath)
    for (const kind of pickPathKinds) {
      expect(PickPathInputSchema.parse({ kind })).toEqual({ kind })
    }
  })

  it('rejects invalid kinds, missing fields, non-objects, and unknown keys', () => {
    const invalidShapes: unknown[] = [
      {},
      { kind: 'directory' },
      { kind: 'both' },
      { kind: 1 },
      { kind: null },
      { ...validPickPath, extra: true },
      null,
      'folder',
      []
    ]
    for (const shape of invalidShapes) {
      expect(PickPathInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

const validBackup: BackupView = {
  id: 'backup-1',
  projectId: 'p1',
  path: 'C:/workspace/star/backups/manual-2026-01-02.db',
  fileName: 'manual-2026-01-02.db',
  reason: 'manual',
  schemaVersion: 8,
  sizeBytes: 4096,
  createdAt: '2026-01-02T12:00:00.000Z',
  exists: true,
  pinned: false
}

const validBackupList: BackupListView = {
  backups: [validBackup],
  retention: 5
}

const validExportArchive: ExportArchiveInput = { destinationDir: 'C:/exports' }
const validImportArchive: ImportArchiveInput = { path: 'C:/exports/star.zip' }
const validProjectArchive: ProjectArchiveView = { path: 'C:/exports/star.zip', sizeBytes: 8192 }
const validSetRetention: SetBackupRetentionInput = { retention: 5 }
const validSetBackupPinned: SetBackupPinnedInput = { backupId: 'backup-1', pinned: true }

describe('BACKUP_REASONS', () => {
  it('lists the six supported backup reasons', () => {
    expect(BACKUP_REASONS).toEqual([
      'auto_open',
      'auto_close',
      'daily',
      'manual',
      'pre_migration',
      'pre_restore'
    ])
  })
})

describe('BackupViewSchema', () => {
  it('accepts valid backups for every reason and a missing file', () => {
    expect(BackupViewSchema.parse(validBackup)).toEqual(validBackup)
    for (const reason of BACKUP_REASONS) {
      expect(BackupViewSchema.parse({ ...validBackup, reason })).toEqual({
        ...validBackup,
        reason
      })
    }
    expect(BackupViewSchema.parse({ ...validBackup, exists: false, sizeBytes: 0 })).toEqual({
      ...validBackup,
      exists: false,
      sizeBytes: 0
    })
  })

  it('rejects invalid reasons, counts, types, missing fields, and unknown keys', () => {
    const invalidShapes: unknown[] = [
      {},
      { ...validBackup, id: '' },
      { ...validBackup, projectId: '' },
      { ...validBackup, path: '' },
      { ...validBackup, fileName: '' },
      { ...validBackup, reason: 'hourly' },
      { ...validBackup, schemaVersion: -1 },
      { ...validBackup, schemaVersion: 1.5 },
      { ...validBackup, sizeBytes: -1 },
      { ...validBackup, sizeBytes: 1.5 },
      { ...validBackup, createdAt: 123 },
      { ...validBackup, exists: 'yes' },
      { ...validBackup, pinned: 'yes' },
      { ...validBackup, pinned: 1 },
      (() => {
        const withoutPinned: Partial<BackupView> = { ...validBackup }
        delete withoutPinned.pinned
        return withoutPinned
      })(),
      { ...validBackup, extra: true },
      null,
      [],
      'backup'
    ]
    for (const shape of invalidShapes) {
      expect(BackupViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('BackupListViewSchema', () => {
  it('accepts empty and populated lists within retention bounds', () => {
    expect(BackupListViewSchema.parse(validBackupList)).toEqual(validBackupList)
    expect(BackupListViewSchema.parse({ backups: [], retention: 1 })).toEqual({
      backups: [],
      retention: 1
    })
    expect(
      BackupListViewSchema.parse({ backups: [validBackup], retention: 50 }).retention
    ).toBe(50)
  })

  it('rejects invalid retention counts, entries, missing fields, and unknown keys', () => {
    const invalidShapes: unknown[] = [
      {},
      { backups: [] },
      { backups: [], retention: 0 },
      { backups: [], retention: 51 },
      { backups: [], retention: 2.5 },
      { backups: [], retention: '5' },
      { backups: [{ ...validBackup, reason: 'nope' }], retention: 5 },
      { backups: [{}], retention: 5 },
      { ...validBackupList, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(BackupListViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ExportArchiveInputSchema', () => {
  it('accepts and trims a destination directory within bounds', () => {
    expect(ExportArchiveInputSchema.parse(validExportArchive)).toEqual(validExportArchive)
    expect(ExportArchiveInputSchema.parse({ destinationDir: '  C:/exports  ' })).toEqual({
      destinationDir: 'C:/exports'
    })
    expect(
      ExportArchiveInputSchema.safeParse({ destinationDir: 'a'.repeat(4096) }).success
    ).toBe(true)
  })

  it('rejects missing, blank, mistyped, long, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      {},
      { destinationDir: '' },
      { destinationDir: '   ' },
      { destinationDir: 'a'.repeat(4097) },
      { destinationDir: 42 },
      { ...validExportArchive, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(ExportArchiveInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ImportArchiveInputSchema', () => {
  it('accepts and trims an archive path within bounds', () => {
    expect(ImportArchiveInputSchema.parse(validImportArchive)).toEqual(validImportArchive)
    expect(ImportArchiveInputSchema.parse({ path: '  C:/exports/star.zip  ' })).toEqual({
      path: 'C:/exports/star.zip'
    })
    expect(ImportArchiveInputSchema.safeParse({ path: 'a'.repeat(4096) }).success).toBe(true)
  })

  it('rejects missing, blank, mistyped, long, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      {},
      { path: '' },
      { path: '   ' },
      { path: 'a'.repeat(4097) },
      { path: 42 },
      { ...validImportArchive, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(ImportArchiveInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ProjectArchiveViewSchema', () => {
  it('accepts a valid archive result', () => {
    expect(ProjectArchiveViewSchema.parse(validProjectArchive)).toEqual(validProjectArchive)
    expect(ProjectArchiveViewSchema.parse({ path: 'x', sizeBytes: 0 }).sizeBytes).toBe(0)
  })

  it('rejects invalid paths, sizes, missing fields, and unknown keys', () => {
    const invalidShapes: unknown[] = [
      {},
      { path: '' },
      { path: 'x' },
      { path: 'x', sizeBytes: -1 },
      { path: 'x', sizeBytes: 1.5 },
      { path: 'x', sizeBytes: '8' },
      { ...validProjectArchive, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(ProjectArchiveViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('SetBackupPinnedInputSchema', () => {
  it('accepts pinning and unpinning a backup id', () => {
    expect(SetBackupPinnedInputSchema.parse(validSetBackupPinned)).toEqual(validSetBackupPinned)
    expect(SetBackupPinnedInputSchema.parse({ backupId: 'backup-2', pinned: false })).toEqual({
      backupId: 'backup-2',
      pinned: false
    })
  })

  it('rejects missing, blank, mistyped, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      {},
      { backupId: 'backup-1' },
      { pinned: true },
      { backupId: '', pinned: true },
      { backupId: 42, pinned: true },
      { backupId: 'backup-1', pinned: 'yes' },
      { backupId: 'backup-1', pinned: 1 },
      { backupId: 'backup-1', pinned: null },
      { ...validSetBackupPinned, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(SetBackupPinnedInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('SetBackupRetentionInputSchema', () => {
  it('accepts integer retention bounds', () => {
    expect(SetBackupRetentionInputSchema.parse(validSetRetention)).toEqual(validSetRetention)
    for (const retention of [1, 50]) {
      expect(SetBackupRetentionInputSchema.parse({ retention })).toEqual({ retention })
    }
  })

  it('rejects out-of-range, fractional, mistyped, missing, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      {},
      { retention: 0 },
      { retention: 51 },
      { retention: -1 },
      { retention: 2.5 },
      { retention: '5' },
      { retention: null },
      { ...validSetRetention, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(SetBackupRetentionInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// M11 pricing, budgets, and provider lifecycle
// ---------------------------------------------------------------------------

const validModelPrice: ModelPriceView = {
  model: 'deepseek-chat',
  inputPerMillion: 2,
  outputPerMillion: 8,
  cachedInputPerMillion: 1
}

const validGlobalBudget: GlobalBudgetView = {
  monthlyLimit: 50,
  monthlyTokenLimit: 500_000,
  enforcement: 'block'
}

const validBudgetFeatureCost: BudgetFeatureCost = {
  feature: 'generation',
  inputTokens: 1000,
  outputTokens: 2000,
  cachedTokens: 300,
  costEstimate: 0.02
}

const validBudgetOverview: BudgetOverviewView = {
  currency: 'CNY',
  month: '2026-12',
  projectSpent: 12.5,
  globalSpent: 30,
  projectLimitOverride: 20,
  globalMonthlyLimit: 50,
  effectiveLimit: 20,
  tokensUsed: 30_000,
  projectTokenLimitOverride: 100_000,
  globalMonthlyTokenLimit: 500_000,
  effectiveTokenLimit: 100_000,
  enforcement: 'warn',
  overBudget: false,
  overTokenLimit: false,
  unpricedCalls: 1,
  byFeature: [validBudgetFeatureCost]
}

describe('ModelPriceViewSchema', () => {
  it('accepts a valid price row with cached price', () => {
    expect(ModelPriceViewSchema.parse(validModelPrice)).toEqual(validModelPrice)
  })

  it('accepts null cached price and zero prices', () => {
    const free = {
      model: 'local-model',
      inputPerMillion: 0,
      outputPerMillion: 0,
      cachedInputPerMillion: null
    }
    expect(ModelPriceViewSchema.parse(free)).toEqual(free)
  })

  it('rejects invalid rows', () => {
    const invalidShapes: unknown[] = [
      { ...validModelPrice, model: '' },
      { ...validModelPrice, model: 'x'.repeat(101) },
      { ...validModelPrice, inputPerMillion: -1 },
      { ...validModelPrice, outputPerMillion: 1_000_001 },
      { ...validModelPrice, cachedInputPerMillion: -0.1 },
      { ...validModelPrice, inputPerMillion: '2' },
      { ...validModelPrice, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(ModelPriceViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('SaveModelPriceInputSchema', () => {
  it('trims the model name and accepts omitted or null cached price', () => {
    expect(
      SaveModelPriceInputSchema.parse({
        model: '  deepseek-chat  ',
        inputPerMillion: 2,
        outputPerMillion: 8
      })
    ).toEqual({ model: 'deepseek-chat', inputPerMillion: 2, outputPerMillion: 8 })
    expect(
      SaveModelPriceInputSchema.parse({
        model: 'm',
        inputPerMillion: 1_000_000,
        outputPerMillion: 0,
        cachedInputPerMillion: null
      })
    ).toEqual({
      model: 'm',
      inputPerMillion: 1_000_000,
      outputPerMillion: 0,
      cachedInputPerMillion: null
    })
  })

  it('rejects blank names, out-of-range prices, and unknown fields', () => {
    const base: SaveModelPriceInput = { model: 'm', inputPerMillion: 1, outputPerMillion: 2 }
    const invalidShapes: unknown[] = [
      { ...base, model: '   ' },
      { ...base, model: 'x'.repeat(101) },
      { ...base, inputPerMillion: -0.01 },
      { ...base, outputPerMillion: 1_000_000.01 },
      { ...base, cachedInputPerMillion: -1 },
      { ...base, cachedInputPerMillion: 1_000_001 },
      { ...base, inputPerMillion: Number.POSITIVE_INFINITY },
      { ...base, outputPerMillion: Number.NaN },
      { ...base, extra: 1 },
      null
    ]
    for (const shape of invalidShapes) {
      expect(SaveModelPriceInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('DeleteModelPriceInputSchema', () => {
  it('trims the model name and rejects blank or oversized names', () => {
    expect(DeleteModelPriceInputSchema.parse({ model: '  m  ' })).toEqual({ model: 'm' })
    for (const shape of [{ model: '' }, { model: '   ' }, { model: 'x'.repeat(101) }, { model: 1 }, {}, { model: 'm', extra: true }]) {
      expect(DeleteModelPriceInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('provider lifecycle input schemas', () => {
  it('accepts provider ids and enable flags', () => {
    const idInput: AiProviderIdInput = { providerId: 'p1' }
    const enabledInput: AiSetProviderEnabledInput = { providerId: 'p1', enabled: false }
    expect(AiProviderIdInputSchema.parse(idInput)).toEqual(idInput)
    expect(AiSetProviderEnabledInputSchema.parse(enabledInput)).toEqual(enabledInput)
  })

  it('rejects empty ids, non-boolean flags, and unknown fields', () => {
    for (const shape of [{ providerId: '' }, { providerId: 1 }, {}, { providerId: 'p', extra: true }]) {
      expect(AiProviderIdInputSchema.safeParse(shape).success).toBe(false)
    }
    for (const shape of [
      { providerId: '', enabled: true },
      { providerId: 'p' },
      { providerId: 'p', enabled: 'yes' },
      { providerId: 'p', enabled: true, extra: true }
    ]) {
      expect(AiSetProviderEnabledInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('GlobalBudgetViewSchema / GlobalBudgetInputSchema', () => {
  it('accepts limits and enforcement modes', () => {
    expect(GlobalBudgetViewSchema.parse(validGlobalBudget)).toEqual(validGlobalBudget)
    const unlimited: GlobalBudgetInput = {
      monthlyLimit: null,
      monthlyTokenLimit: null,
      enforcement: 'warn'
    }
    expect(GlobalBudgetInputSchema.parse(unlimited)).toEqual(unlimited)
    expect(
      GlobalBudgetInputSchema.parse({
        monthlyLimit: 0,
        monthlyTokenLimit: 1_000_000_000,
        enforcement: 'block'
      })
    ).toEqual({
      monthlyLimit: 0,
      monthlyTokenLimit: 1_000_000_000,
      enforcement: 'block'
    })
    expect(BUDGET_ENFORCEMENTS).toEqual(['warn', 'block'])
  })

  it('rejects bad limits, enforcement modes, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      { monthlyLimit: -1, monthlyTokenLimit: null, enforcement: 'warn' },
      { monthlyLimit: 1_000_000_000.01, monthlyTokenLimit: null, enforcement: 'warn' },
      { monthlyLimit: Number.POSITIVE_INFINITY, monthlyTokenLimit: null, enforcement: 'warn' },
      { monthlyLimit: '10', monthlyTokenLimit: null, enforcement: 'warn' },
      { monthlyLimit: 10, monthlyTokenLimit: null, enforcement: 'ignore' },
      { monthlyLimit: 10, monthlyTokenLimit: null, enforcement: 'warn', extra: true },
      { monthlyLimit: 10, monthlyTokenLimit: -1, enforcement: 'warn' },
      { monthlyLimit: 10, monthlyTokenLimit: 1_000_000_001, enforcement: 'warn' },
      { monthlyLimit: 10, monthlyTokenLimit: 1.5, enforcement: 'warn' },
      { monthlyLimit: 10, monthlyTokenLimit: Number.NaN, enforcement: 'warn' },
      { monthlyLimit: 10, monthlyTokenLimit: '500', enforcement: 'warn' },
      { monthlyLimit: 10, enforcement: 'warn' },
      { enforcement: 'warn' },
      null
    ]
    for (const shape of invalidShapes) {
      expect(GlobalBudgetInputSchema.safeParse(shape).success).toBe(false)
    }
    for (const shape of [
      { monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'ignore' },
      { monthlyLimit: 'x', monthlyTokenLimit: null, enforcement: 'warn' },
      { monthlyLimit: 1, monthlyTokenLimit: null, enforcement: 'warn', extra: true },
      { monthlyLimit: 1, monthlyTokenLimit: -1, enforcement: 'warn' },
      { monthlyLimit: 1, monthlyTokenLimit: 2.5, enforcement: 'warn' },
      { monthlyLimit: 1, monthlyTokenLimit: null, enforcement: 'warn', extra: 'x' },
      { monthlyLimit: 1, enforcement: 'warn' },
      null
    ]) {
      expect(GlobalBudgetViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('SaveProjectBudgetInputSchema', () => {
  it('accepts null and bounded numbers, and rejects invalid values', () => {
    const inherit: SaveProjectBudgetInput = { monthlyLimit: null, monthlyTokenLimit: null }
    expect(SaveProjectBudgetInputSchema.parse(inherit)).toEqual(inherit)
    expect(SaveProjectBudgetInputSchema.parse({ monthlyLimit: 0, monthlyTokenLimit: 0 })).toEqual({
      monthlyLimit: 0,
      monthlyTokenLimit: 0
    })
    expect(
      SaveProjectBudgetInputSchema.parse({
        monthlyLimit: 1_000_000_000,
        monthlyTokenLimit: 1_000_000_000
      })
    ).toEqual({ monthlyLimit: 1_000_000_000, monthlyTokenLimit: 1_000_000_000 })
    for (const shape of [
      { monthlyLimit: -1, monthlyTokenLimit: null },
      { monthlyLimit: 1_000_000_001, monthlyTokenLimit: null },
      { monthlyLimit: Number.NaN, monthlyTokenLimit: null },
      { monthlyLimit: '10', monthlyTokenLimit: null },
      { monthlyLimit: null },
      { monthlyLimit: 10, extra: true },
      { monthlyLimit: null, monthlyTokenLimit: -1 },
      { monthlyLimit: null, monthlyTokenLimit: 1_000_000_001 },
      { monthlyLimit: null, monthlyTokenLimit: 1.5 },
      { monthlyLimit: null, monthlyTokenLimit: '10' },
      {},
      null
    ]) {
      expect(SaveProjectBudgetInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('BudgetFeatureCostSchema / BudgetOverviewViewSchema', () => {
  it('accepts a valid feature cost and overview', () => {
    expect(BudgetFeatureCostSchema.parse(validBudgetFeatureCost)).toEqual(validBudgetFeatureCost)
    expect(BudgetOverviewViewSchema.parse(validBudgetOverview)).toEqual(validBudgetOverview)
  })

  it('rejects invalid feature costs', () => {
    for (const shape of [
      { ...validBudgetFeatureCost, feature: 'billing' },
      { ...validBudgetFeatureCost, inputTokens: -1 },
      { ...validBudgetFeatureCost, outputTokens: 1.5 },
      { ...validBudgetFeatureCost, cachedTokens: -1 },
      { ...validBudgetFeatureCost, costEstimate: -0.001 },
      { ...validBudgetFeatureCost, costEstimate: Number.NaN },
      { ...validBudgetFeatureCost, extra: true },
      null
    ]) {
      expect(BudgetFeatureCostSchema.safeParse(shape).success).toBe(false)
    }
  })

  it('rejects invalid overview values', () => {
    for (const shape of [
      { ...validBudgetOverview, currency: 'USD' },
      { ...validBudgetOverview, month: '2026-1' },
      { ...validBudgetOverview, month: '2026-13' },
      { ...validBudgetOverview, projectSpent: -1 },
      { ...validBudgetOverview, globalSpent: -0.01 },
      { ...validBudgetOverview, projectLimitOverride: -1 },
      { ...validBudgetOverview, globalMonthlyLimit: -1 },
      { ...validBudgetOverview, effectiveLimit: -1 },
      { ...validBudgetOverview, enforcement: 'ignore' },
      { ...validBudgetOverview, overBudget: 'yes' },
      { ...validBudgetOverview, tokensUsed: -1 },
      { ...validBudgetOverview, tokensUsed: 1.5 },
      { ...validBudgetOverview, projectTokenLimitOverride: -1 },
      { ...validBudgetOverview, globalMonthlyTokenLimit: 1.5 },
      { ...validBudgetOverview, effectiveTokenLimit: 1_000_000_001 },
      { ...validBudgetOverview, overTokenLimit: 'no' },
      { ...validBudgetOverview, unpricedCalls: -1 },
      { ...validBudgetOverview, unpricedCalls: 1.5 },
      { ...validBudgetOverview, byFeature: [{ ...validBudgetFeatureCost, costEstimate: -1 }] },
      { ...validBudgetOverview, extra: true },
      null
    ]) {
      expect(BudgetOverviewViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('UsageSummarySchema cost fields (M11)', () => {
  it('accepts cost estimates on feature rows and totals', () => {
    expect(UsageFeatureSummarySchema.parse(validUsageFeatureSummary)).toEqual(
      validUsageFeatureSummary
    )
    expect(UsageSummarySchema.parse(validUsageSummary)).toEqual(validUsageSummary)
  })

  it('rejects negative or missing cost estimates and unknown fields', () => {
    expect(
      UsageSummarySchema.safeParse({ ...validUsageSummary, costEstimate: -0.01 }).success
    ).toBe(false)
    const withoutTotalCost: Partial<UsageSummary> = { ...validUsageSummary }
    delete withoutTotalCost.costEstimate
    expect(UsageSummarySchema.safeParse(withoutTotalCost).success).toBe(false)
    expect(
      UsageSummarySchema.safeParse({
        ...validUsageSummary,
        byFeature: [{ feature: 'review_l1', inputTokens: 1, outputTokens: 2 }]
      }).success
    ).toBe(false)
    expect(
      UsageFeatureSummarySchema.safeParse({ ...validUsageFeatureSummary, extra: true }).success
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// M12 per-feature model routing
// ---------------------------------------------------------------------------

describe('AI_ROUTING_FEATURES', () => {
  it('lists the eight routable AI features in canonical order', () => {
    expect(AI_ROUTING_FEATURES).toEqual([
      'blueprint',
      'generation',
      'extraction',
      'review_l1',
      'review_l2',
      'review_l3',
      'impact',
      'story_doctor'
    ])
  })
})

describe('AiFeatureModelViewSchema', () => {
  const validRow: AiFeatureModelView = { feature: 'blueprint', model: 'deepseek-chat' }

  it('accepts a model override and a null default row', () => {
    expect(AiFeatureModelViewSchema.parse(validRow)).toEqual(validRow)
    expect(AiFeatureModelViewSchema.parse({ feature: 'review_l1', model: null })).toEqual({
      feature: 'review_l1',
      model: null
    })
  })

  it('trims model names and rejects unknown features, blank names, and extra keys', () => {
    expect(AiFeatureModelViewSchema.parse({ feature: 'impact', model: '  m1  ' })).toEqual({
      feature: 'impact',
      model: 'm1'
    })
    for (const shape of [
      { feature: 'plan', model: 'm' },
      { feature: 'other', model: 'm' },
      { feature: 'blueprint', model: '' },
      { feature: 'blueprint', model: '   ' },
      { feature: 'blueprint', model: 'x'.repeat(101) },
      { feature: 'blueprint', model: 1 },
      { feature: 'blueprint', model: 'm', extra: true },
      { model: 'm' },
      null,
      []
    ]) {
      expect(AiFeatureModelViewSchema.safeParse(shape).success).toBe(false)
    }
    expect(AiRoutingFeatureSchema.safeParse('story_doctor').success).toBe(true)
    expect(AiRoutingFeatureSchema.safeParse('summary').success).toBe(false)
  })
})

describe('SetAiFeatureModelInputSchema', () => {
  const validInput: SetAiFeatureModelInput = { feature: 'generation', model: 'gen-model' }

  it('accepts a model override or null to clear', () => {
    expect(SetAiFeatureModelInputSchema.parse(validInput)).toEqual(validInput)
    expect(SetAiFeatureModelInputSchema.parse({ feature: 'generation', model: '  gen-model  ' })).toEqual(
      validInput
    )
    expect(SetAiFeatureModelInputSchema.parse({ feature: 'generation', model: null })).toEqual({
      feature: 'generation',
      model: null
    })
  })

  it('rejects unknown features, blank or oversized models, missing fields, and extra keys', () => {
    for (const shape of [
      { feature: 'plan', model: 'm' },
      { feature: 'other', model: null },
      { ...validInput, model: '' },
      { ...validInput, model: '   ' },
      { ...validInput, model: 'x'.repeat(101) },
      { ...validInput, extra: true },
      { feature: 'generation' },
      { model: 'gen-model' },
      null,
      []
    ]) {
      expect(SetAiFeatureModelInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('AiRetryPolicyViewSchema / SetAiRetryPolicyInputSchema (M19)', () => {
  it('accepts integer retry counts from 0 to 5', () => {
    const view: AiRetryPolicyView = { maxRetries: 0 }
    expect(AiRetryPolicyViewSchema.parse(view)).toEqual(view)
    expect(SetAiRetryPolicyInputSchema.parse({ maxRetries: 5 })).toEqual({ maxRetries: 5 })
    const input: SetAiRetryPolicyInput = { maxRetries: 2 }
    expect(SetAiRetryPolicyInputSchema.parse(input)).toEqual(input)
  })

  it('rejects negative, fractional, out-of-range, mistyped, missing, and extra fields', () => {
    for (const value of [-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null]) {
      expect(AiRetryPolicyViewSchema.safeParse({ maxRetries: value }).success).toBe(false)
      expect(SetAiRetryPolicyInputSchema.safeParse({ maxRetries: value }).success).toBe(false)
    }
    for (const shape of [{}, { maxRetries: 1, extra: true }, null, []]) {
      expect(AiRetryPolicyViewSchema.safeParse(shape).success).toBe(false)
      expect(SetAiRetryPolicyInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('L1ContextBudgetViewSchema / SetL1ContextBudgetInputSchema (M35)', () => {
  it('accepts integer budgets from 1000 to 100000', () => {
    const view: L1ContextBudgetView = { budgetTokens: 16000 }
    expect(L1ContextBudgetViewSchema.parse(view)).toEqual(view)
    const input: SetL1ContextBudgetInput = { budgetTokens: 24000 }
    expect(SetL1ContextBudgetInputSchema.parse(input)).toEqual(input)
    for (const budgetTokens of [1000, 100000]) {
      expect(SetL1ContextBudgetInputSchema.parse({ budgetTokens })).toEqual({ budgetTokens })
    }
  })

  it('rejects out-of-range, fractional, mistyped, missing, and extra fields', () => {
    for (const value of [
      999,
      100001,
      0,
      -1,
      1500.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '2000',
      null
    ]) {
      expect(L1ContextBudgetViewSchema.safeParse({ budgetTokens: value }).success).toBe(false)
      expect(SetL1ContextBudgetInputSchema.safeParse({ budgetTokens: value }).success).toBe(false)
    }
    for (const shape of [{}, { budgetTokens: 2000, extra: true }, null, []]) {
      expect(L1ContextBudgetViewSchema.safeParse(shape).success).toBe(false)
      expect(SetL1ContextBudgetInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('RestoreAuditViewSchema (M22)', () => {
  const validAudit: RestoreAuditView = {
    id: 'audit-1',
    projectId: 'p1',
    backupId: 'backup-1',
    backupReason: 'manual',
    backupFileName: 'manual-2026-01-02.db',
    backupCreatedAt: '2026-01-02T12:00:00.000Z',
    preRestoreBackupId: 'backup-2',
    restoredAt: '2026-01-03T12:00:00.000Z'
  }

  it('accepts every backup reason and a null pre-restore snapshot id', () => {
    expect(RestoreAuditViewSchema.parse(validAudit)).toEqual(validAudit)
    for (const reason of BACKUP_REASONS) {
      expect(RestoreAuditViewSchema.parse({ ...validAudit, backupReason: reason })).toEqual({
        ...validAudit,
        backupReason: reason
      })
    }
    expect(
      RestoreAuditViewSchema.parse({ ...validAudit, preRestoreBackupId: null })
    ).toEqual({ ...validAudit, preRestoreBackupId: null })
  })

  it('rejects invalid reasons, blank fields, mistyped values, missing fields, and unknown keys', () => {
    const withoutPreRestore: Partial<RestoreAuditView> = { ...validAudit }
    delete withoutPreRestore.preRestoreBackupId
    const invalidShapes: unknown[] = [
      {},
      { ...validAudit, id: '' },
      { ...validAudit, projectId: '' },
      { ...validAudit, backupId: '' },
      { ...validAudit, backupReason: 'hourly' },
      { ...validAudit, backupFileName: '' },
      { ...validAudit, backupCreatedAt: 1 },
      { ...validAudit, preRestoreBackupId: '' },
      { ...validAudit, restoredAt: null },
      withoutPreRestore,
      { ...validAudit, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(RestoreAuditViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('BackupAutoBackupViewSchema / SetBackupAutoBackupInputSchema (M20/M24)', () => {
  it('accepts the boolean switch and integer daily intervals', () => {
    const view: BackupAutoBackupView = { autoBackup: true, dailyIntervalDays: 1 }
    const input: SetBackupAutoBackupInput = { autoBackup: false, dailyIntervalDays: 3 }
    expect(BackupAutoBackupViewSchema.parse(view)).toEqual(view)
    expect(SetBackupAutoBackupInputSchema.parse(input)).toEqual(input)
    expect(BackupAutoBackupViewSchema.parse({ autoBackup: false, dailyIntervalDays: 30 })).toEqual({
      autoBackup: false,
      dailyIntervalDays: 30
    })
  })

  it('rejects missing, mistyped, out-of-range, and unknown fields', () => {
    for (const shape of [
      {},
      { autoBackup: 'yes', dailyIntervalDays: 1 },
      { autoBackup: 1, dailyIntervalDays: 1 },
      { autoBackup: null, dailyIntervalDays: 1 },
      { autoBackup: true },
      { autoBackup: true, dailyIntervalDays: 0 },
      { autoBackup: true, dailyIntervalDays: 31 },
      { autoBackup: true, dailyIntervalDays: 1.5 },
      { autoBackup: true, dailyIntervalDays: '1' },
      { autoBackup: true, dailyIntervalDays: null },
      { autoBackup: true, dailyIntervalDays: 7, extra: true },
      null,
      []
    ]) {
      expect(BackupAutoBackupViewSchema.safeParse(shape).success).toBe(false)
      expect(SetBackupAutoBackupInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('PdfLayoutOptionsSchema / ExportSnapshotInputSchema (M23)', () => {
  it('accepts in-range integer layout values and snapshot inputs', () => {
    const layout: PdfLayoutOptions = { bodyFontSize: 12, marginX: 64, marginY: 72 }
    expect(PdfLayoutOptionsSchema.parse(layout)).toEqual(layout)
    expect(PdfLayoutOptionsSchema.parse({ bodyFontSize: 10, marginX: 40, marginY: 40 })).toEqual({
      bodyFontSize: 10,
      marginX: 40,
      marginY: 40
    })
    expect(
      PdfLayoutOptionsSchema.parse({ bodyFontSize: 18, marginX: 100, marginY: 120 })
    ).toEqual({ bodyFontSize: 18, marginX: 100, marginY: 120 })
    expect(PDF_PAPERS).toEqual(['A4', 'A5'])
    expect(PDF_ORIENTATIONS).toEqual(['portrait', 'landscape'])
    expect(
      PdfLayoutOptionsSchema.parse({
        paper: 'A5',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
    ).toEqual({ paper: 'A5', bodyFontSize: 12, marginX: 64, marginY: 72 })
    expect(
      PdfLayoutOptionsSchema.parse({
        paper: 'A5',
        orientation: 'landscape',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
    ).toEqual({
      paper: 'A5',
      orientation: 'landscape',
      bodyFontSize: 12,
      marginX: 64,
      marginY: 72
    })
    expect(
      PdfLayoutOptionsSchema.parse({
        orientation: 'portrait',
        bodyFontSize: 10,
        marginX: 40,
        marginY: 40
      })
    ).toEqual({ orientation: 'portrait', bodyFontSize: 10, marginX: 40, marginY: 40 })
    const input: ExportSnapshotInput = { format: 'pdf', pdfLayout: layout }
    expect(ExportSnapshotInputSchema.parse(input)).toEqual(input)
    expect(ExportSnapshotInputSchema.parse({ format: 'pdf' })).toEqual({ format: 'pdf' })
    for (const format of ['markdown', 'json', 'docx', 'epub'] as const) {
      expect(ExportSnapshotInputSchema.parse({ format })).toEqual({ format })
    }
  })

  it('rejects out-of-range, fractional, mistyped, partial, and extra layout fields', () => {
    for (const shape of [
      { bodyFontSize: 9, marginX: 64, marginY: 72 },
      { bodyFontSize: 19, marginX: 64, marginY: 72 },
      { bodyFontSize: 12.5, marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 39, marginY: 72 },
      { bodyFontSize: 12, marginX: 101, marginY: 72 },
      { bodyFontSize: 12, marginX: 64, marginY: 39 },
      { bodyFontSize: 12, marginX: 64, marginY: 121 },
      { bodyFontSize: '12', marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 64 },
      { bodyFontSize: 12, marginX: 64, marginY: 72, extra: true },
      { paper: 'A3', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { paper: 'a4', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { paper: null, bodyFontSize: 12, marginX: 64, marginY: 72 },
      { paper: 'A5', bodyFontSize: 12, marginX: 64 },
      { orientation: 'horizontal', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: 'Portrait', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: null, bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: 'landscape', bodyFontSize: 12, marginX: 64 },
      { orientation: 'landscape', bodyFontSize: 12, marginX: 64, marginY: 72, extra: true },
      null,
      []
    ]) {
      expect(PdfLayoutOptionsSchema.safeParse(shape).success).toBe(false)
    }
  })

  it('rejects pdfLayout for non-pdf formats, invalid formats, and unknown snapshot fields', () => {
    const layout = { bodyFontSize: 12, marginX: 64, marginY: 72 }
    for (const shape of [
      { format: 'markdown', pdfLayout: layout },
      { format: 'json', pdfLayout: layout },
      { format: 'docx', pdfLayout: layout },
      { format: 'epub', pdfLayout: layout },
      { format: 'pdf', pdfLayout: null },
      { format: 'pdf', pdfLayout: { bodyFontSize: 99, marginX: 64, marginY: 72 } },
      { format: 'html' },
      { format: 'pdf', extra: true },
      {},
      null,
      []
    ]) {
      expect(ExportSnapshotInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('ProjectProviderViewSchema / SetProjectProviderInputSchema (M26)', () => {
  it('accepts project provider views and inputs', () => {
    const view: ProjectProviderView = { projectProviderId: 'p1', effectiveProviderId: 'p1' }
    expect(ProjectProviderViewSchema.parse(view)).toEqual(view)
    expect(
      ProjectProviderViewSchema.parse({ projectProviderId: null, effectiveProviderId: 'p1' })
    ).toEqual({ projectProviderId: null, effectiveProviderId: 'p1' })
    expect(
      ProjectProviderViewSchema.parse({ projectProviderId: null, effectiveProviderId: null })
    ).toEqual({ projectProviderId: null, effectiveProviderId: null })
    const input: SetProjectProviderInput = { providerId: 'p1' }
    expect(SetProjectProviderInputSchema.parse(input)).toEqual(input)
    expect(SetProjectProviderInputSchema.parse({ providerId: '  p1  ' })).toEqual({ providerId: 'p1' })
    expect(SetProjectProviderInputSchema.parse({ providerId: null })).toEqual({ providerId: null })
  })

  it('rejects blank or overlong ids, missing fields, mistyped values, and unknown keys', () => {
    for (const shape of [
      {},
      { projectProviderId: 'p1' },
      { projectProviderId: 1, effectiveProviderId: null },
      { projectProviderId: 'p1', effectiveProviderId: '' },
      { projectProviderId: null, effectiveProviderId: null, extra: true },
      null,
      []
    ]) {
      expect(ProjectProviderViewSchema.safeParse(shape).success).toBe(false)
    }
    for (const shape of [
      {},
      { providerId: '' },
      { providerId: '   ' },
      { providerId: 'x'.repeat(101) },
      { providerId: 42 },
      { providerId: null, extra: true },
      null,
      []
    ]) {
      expect(SetProjectProviderInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// M14 bulk inbox dismissal
// ---------------------------------------------------------------------------

describe('DismissInboxManyInputSchema', () => {
  const validInput: DismissInboxManyInput = { issueIds: ['issue-1', 'issue-2'], reason: '误报' }

  it('accepts one to 500 issue ids and a reason string (including empty for service copy)', () => {
    expect(DismissInboxManyInputSchema.parse(validInput)).toEqual(validInput)
    expect(DismissInboxManyInputSchema.parse({ issueIds: ['issue-1'], reason: '' })).toEqual({
      issueIds: ['issue-1'],
      reason: ''
    })
    const maxIds = Array.from({ length: 500 }, (_, index) => `issue-${index}`)
    expect(DismissInboxManyInputSchema.safeParse({ issueIds: maxIds, reason: 'x'.repeat(1000) }).success).toBe(true)
  })

  it('rejects empty/oversized id lists, blank ids, long reasons, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      { issueIds: [], reason: '误报' },
      { issueIds: Array.from({ length: 501 }, (_, index) => `issue-${index}`), reason: '误报' },
      { issueIds: [''], reason: '误报' },
      { issueIds: ['ok', ''], reason: '误报' },
      { issueIds: ['ok', 1], reason: '误报' },
      { issueIds: 'issue-1', reason: '误报' },
      { issueIds: ['issue-1'], reason: 'x'.repeat(1001) },
      { issueIds: ['issue-1'], reason: 5 },
      { issueIds: ['issue-1'] },
      { reason: '误报' },
      { ...validInput, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(DismissInboxManyInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// M15 project-level feature model overrides
// ---------------------------------------------------------------------------

describe('ProjectFeatureModelViewSchema', () => {
  const validRow: ProjectFeatureModelView = {
    feature: 'blueprint',
    globalModel: 'global-model',
    projectModel: 'project-model'
  }

  it('accepts rows with global and project models or nulls', () => {
    expect(ProjectFeatureModelViewSchema.parse(validRow)).toEqual(validRow)
    expect(
      ProjectFeatureModelViewSchema.parse({
        feature: 'review_l1',
        globalModel: null,
        projectModel: null
      })
    ).toEqual({ feature: 'review_l1', globalModel: null, projectModel: null })
    expect(
      ProjectFeatureModelViewSchema.parse({
        feature: 'generation',
        globalModel: '  g  ',
        projectModel: '  p  '
      })
    ).toEqual({ feature: 'generation', globalModel: 'g', projectModel: 'p' })
  })

  it('rejects unknown features, blank or oversized models, and unknown fields', () => {
    const invalidShapes: unknown[] = [
      { ...validRow, feature: 'plan' },
      { ...validRow, globalModel: '' },
      { ...validRow, projectModel: '   ' },
      { ...validRow, globalModel: 'x'.repeat(101) },
      { ...validRow, projectModel: 1 },
      { feature: 'blueprint', globalModel: null },
      { ...validRow, extra: true },
      null,
      []
    ]
    for (const shape of invalidShapes) {
      expect(ProjectFeatureModelViewSchema.safeParse(shape).success).toBe(false)
    }
  })
})

describe('StoryDoctorBatchInputSchema (M30)', () => {
  it('accepts apply/reject with one or more run ids and exposes the action enum', () => {
    expect([...STORY_DOCTOR_BATCH_ACTIONS]).toEqual(['apply', 'reject'])
    const applyInput: StoryDoctorBatchInput = { runIds: ['run-1', 'run-2'], action: 'apply' }
    expect(StoryDoctorBatchInputSchema.parse(applyInput)).toEqual(applyInput)
    const rejectInput: StoryDoctorBatchInput = { runIds: ['run-1'], action: 'reject' }
    expect(StoryDoctorBatchInputSchema.parse(rejectInput)).toEqual(rejectInput)
    const fiftyIds = Array.from({ length: 50 }, (_, index) => `run-${index}`)
    expect(
      StoryDoctorBatchInputSchema.safeParse({ runIds: fiftyIds, action: 'apply' }).success
    ).toBe(true)
  })

  it('rejects empty or oversized run lists, blank ids, unknown actions, and extra fields', () => {
    const fiftyOneIds = Array.from({ length: 51 }, (_, index) => `run-${index}`)
    const invalid: unknown[] = [
      { runIds: [], action: 'apply' },
      { runIds: [''], action: 'apply' },
      { runIds: ['run-1'], action: 'undo' },
      { runIds: ['run-1'] },
      { action: 'apply' },
      { runIds: fiftyOneIds, action: 'reject' },
      { runIds: ['run-1'], action: 'apply', extra: true },
      { runIds: 'run-1', action: 'apply' },
      null,
      []
    ]
    for (const shape of invalid) {
      expect(StoryDoctorBatchInputSchema.safeParse(shape).success).toBe(false)
    }
  })
})
