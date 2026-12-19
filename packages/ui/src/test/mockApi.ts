import { AI_ROUTING_FEATURES } from '@novel-studio/core'
import type {
  AiFeatureModelView,
  AiProviderView,
  AiSettingsInput,
  AiSettingsView,
  AnchorRow,
  BackupListView,
  BackupView,
  BibleEntryRow,
  BlueprintView,
  BudgetFeatureCost,
  BudgetOverviewView,
  CandidateView,
  ChangeSetView,
  ChapterAnalysisView,
  ChapterContextPreview,
  ChapterDetail,
  ChapterFactView,
  ChapterFactsView,
  ChapterListItem,
  ChapterPlan,
  ChapterReviewView,
  ChapterRevisionView,
  ChapterView,
  ConsistencyOverview,
  EntityRow,
  ExportResultView,
  ExtractionCandidate,
  FactOverrideView,
  GlobalBudgetView,
  ImpactItemView,
  ImpactPreview,
  ImpactPreviewItem,
  JobRecord,
  ManuscriptPreviewView,
  ModelPriceView,
  PlanItemRow,
  ProjectFeatureModelView,
  ProjectArchiveView,
  ProjectReviewIssueView,
  ProjectReviewRunView,
  ProjectSummary,
  ReviewInboxView,
  ReviewIssueView,
  ReviewRunView,
  StaleChapterView,
  StoryDoctorProposalView,
  StoryDoctorRunDetailView,
  StoryDoctorRunSummaryView,
  StyleProfileView,
  UsageSummary
} from '@novel-studio/core'
import type { UiApi } from '../lib/api'

export function makeProject(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: 'p1',
    name: '测试项目',
    genre: null,
    status: 'active',
    folderPath: 'C:/novel-studio/p1',
    wordCount: 0,
    chapterCount: 0,
    lastOpenedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    pinned: false,
    ...overrides
  }
}

/** Preview returned by the mocked manuscript preview call. */
export function makeManuscriptPreviewView(
  overrides: Partial<ManuscriptPreviewView> = {}
): ManuscriptPreviewView {
  return {
    suggestedTitle: '导入手稿',
    chapters: [{ title: '第一章', wordCount: 1200 }],
    totalWords: 1200,
    sourceKind: 'file',
    ...overrides
  }
}

/** Backup row returned by the mocked backup list/create/delete calls. */
export function makeBackupView(overrides: Partial<BackupView> = {}): BackupView {
  return {
    id: 'backup-1',
    projectId: 'p1',
    path: 'C:/workspace/p1/backups/manual-2026-01-02.db',
    fileName: 'manual-2026-01-02.db',
    reason: 'manual',
    schemaVersion: 8,
    sizeBytes: 4096,
    createdAt: '2026-01-02T12:00:00.000Z',
    exists: true,
    pinned: false,
    ...overrides
  }
}

/** Backup list plus retention returned by the mocked backup endpoints. */
export function makeBackupListView(overrides: Partial<BackupListView> = {}): BackupListView {
  return {
    backups: [makeBackupView()],
    retention: 5,
    ...overrides
  }
}

/** Result returned by the mocked project archive export. */
export function makeProjectArchiveView(
  overrides: Partial<ProjectArchiveView> = {}
): ProjectArchiveView {
  return {
    path: 'C:/workspace/星海.zip',
    sizeBytes: 8192,
    ...overrides
  }
}

/** ISO timestamp for `days` days before now, for relative-time assertions. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

/** A list promise that never settles, used to hold the loading state. */
export function pendingList(): Promise<ProjectSummary[]> {
  return new Promise<ProjectSummary[]>(() => {})
}

/** A provider view safe for the renderer: masked key only. */
export function makeProviderView(overrides: Partial<AiProviderView> = {}): AiProviderView {
  return {
    id: 'p1',
    name: '默认服务',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.example.com/v1',
    defaultModel: 'gpt-4o-mini',
    enabled: true,
    hasKey: false,
    keyMask: null,
    ...overrides
  }
}

export function makeSettingsView(overrides: Partial<AiSettingsView> = {}): AiSettingsView {
  return { providers: [], defaultProviderId: null, ...overrides }
}

export function makeFeatureModelView(
  overrides: Partial<AiFeatureModelView> = {}
): AiFeatureModelView {
  return { feature: 'blueprint', model: null, ...overrides }
}

/** One row per routing feature in canonical order; pass overrides as a feature map. */
export function makeFeatureModelList(
  models: Partial<Record<AiFeatureModelView['feature'], string | null>> = {}
): AiFeatureModelView[] {
  return AI_ROUTING_FEATURES.map((feature) => ({
    feature,
    model: models[feature] ?? null
  }))
}

export function makeProjectFeatureModelView(
  overrides: Partial<ProjectFeatureModelView> = {}
): ProjectFeatureModelView {
  return { feature: 'blueprint', globalModel: null, projectModel: null, ...overrides }
}

/** One row per routing feature with optional global/project model maps. */
export function makeProjectFeatureModelList(
  models: Partial<
    Record<
      ProjectFeatureModelView['feature'],
      { globalModel?: string | null; projectModel?: string | null }
    >
  > = {}
): ProjectFeatureModelView[] {
  return AI_ROUTING_FEATURES.map((feature) => ({
    feature,
    globalModel: models[feature]?.globalModel ?? null,
    projectModel: models[feature]?.projectModel ?? null
  }))
}

function viewFromInput(input: AiSettingsInput): AiSettingsView {
  const { provider } = input
  const apiKey = provider.apiKey
  return {
    providers: [
      makeProviderView({
        id: provider.id,
        name: provider.name,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        defaultModel: provider.defaultModel,
        hasKey: apiKey.length > 0,
        keyMask: apiKey.length > 0 ? `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}` : null
      })
    ],
    defaultProviderId: input.defaultProviderId ?? provider.id
  }
}

/** One model price tier (CNY per million tokens). */
export function makeModelPriceView(overrides: Partial<ModelPriceView> = {}): ModelPriceView {
  return {
    model: 'deepseek-chat',
    inputPerMillion: 2,
    outputPerMillion: 8,
    cachedInputPerMillion: 1,
    ...overrides
  }
}

/** Global monthly budget view; unlimited with warn enforcement by default. */
export function makeGlobalBudgetView(overrides: Partial<GlobalBudgetView> = {}): GlobalBudgetView {
  return { monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'warn', ...overrides }
}

/** One feature row inside a monthly budget overview. */
export function makeBudgetFeatureCost(
  overrides: Partial<BudgetFeatureCost> = {}
): BudgetFeatureCost {
  return {
    feature: 'generation',
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costEstimate: 0,
    ...overrides
  }
}

/** Monthly spend and budget status for the active project. */
export function makeBudgetOverviewView(
  overrides: Partial<BudgetOverviewView> = {}
): BudgetOverviewView {
  return {
    currency: 'CNY',
    month: '2026-12',
    projectSpent: 0,
    globalSpent: 0,
    projectLimitOverride: null,
    globalMonthlyLimit: null,
    effectiveLimit: null,
    tokensUsed: 0,
    projectTokenLimitOverride: null,
    globalMonthlyTokenLimit: null,
    effectiveTokenLimit: null,
    enforcement: 'warn',
    overBudget: false,
    overTokenLimit: false,
    unpricedCalls: 0,
    byFeature: [],
    ...overrides
  }
}

/** A queued blueprint job record for polling tests. */
export function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 'job-1',
    type: 'blueprint',
    status: 'queued',
    progress: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

const TIMESTAMP = '2026-01-01T00:00:00.000Z'

export function makeEntity(overrides: Partial<EntityRow> = {}): EntityRow {
  return {
    id: 'e1',
    type: 'character',
    name: '测试角色',
    aliases: [],
    summary: '',
    status: 'active',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

export function makeBibleEntry(overrides: Partial<BibleEntryRow> = {}): BibleEntryRow {
  return {
    id: 'b1',
    entityId: null,
    kind: 'rule',
    title: '测试设定',
    content: '',
    status: 'active',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

export function makeAnchor(overrides: Partial<AnchorRow> = {}): AnchorRow {
  return {
    id: 'a1',
    title: '测试锚点',
    description: '',
    type: 'event',
    hardness: 'must',
    status: 'planned',
    approvedAt: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

export function makePlanItem(overrides: Partial<PlanItemRow> = {}): PlanItemRow {
  return {
    id: 'plan-1',
    parentId: null,
    level: 'volume',
    title: '测试规划',
    summary: '',
    beats: [],
    status: 'proposed',
    order: 0,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

/**
 * Derived approval fields are intentionally excluded: like the server view
 * builder, the helper recomputes them so fixtures cannot drift.
 */
export type BlueprintViewOverrides = Partial<
  Omit<BlueprintView, 'mustAnchorCount' | 'approvedMustAnchorCount' | 'approved'>
>

export function makeBlueprintView(overrides: BlueprintViewOverrides = {}): BlueprintView {
  const anchors = overrides.anchors ?? []
  const planItems = overrides.planItems ?? []
  const mustAnchorCount = anchors.filter((anchor) => anchor.hardness === 'must').length
  const approvedMustAnchorCount = anchors.filter(
    (anchor) => anchor.hardness === 'must' && anchor.approvedAt !== null
  ).length
  const approved =
    planItems.length > 0 &&
    mustAnchorCount > 0 &&
    approvedMustAnchorCount === mustAnchorCount &&
    planItems.every((item) => item.status === 'approved')

  return {
    premise: '',
    storyContract: { genre: '', tone: '', themes: [], audience: '', endingDirection: '' },
    entities: [],
    bibleEntries: [],
    ...overrides,
    anchors,
    planItems,
    mustAnchorCount,
    approvedMustAnchorCount,
    approved
  }
}

/** Rebuilds a view after test-side edits while keeping derived counts consistent. */
export function reviseBlueprintView(
  view: BlueprintView,
  changes: BlueprintViewOverrides
): BlueprintView {
  return makeBlueprintView({
    seed: view.seed,
    premise: view.premise,
    storyContract: view.storyContract,
    entities: view.entities,
    bibleEntries: view.bibleEntries,
    anchors: view.anchors,
    planItems: view.planItems,
    ...changes
  })
}

export function makeChapter(overrides: Partial<ChapterListItem> = {}): ChapterListItem {
  return {
    id: 'chapter-1',
    volumeId: null,
    volumeTitle: null,
    order: 1,
    title: '第一章',
    status: 'planned',
    wordCount: 0,
    ...overrides
  }
}

export function makeChapterDetail(overrides: Partial<ChapterDetail> = {}): ChapterDetail {
  return {
    id: 'chapter-1',
    volumeId: null,
    volumeTitle: null,
    arcId: null,
    order: 1,
    title: '第一章',
    status: 'planned',
    canonRevisionId: null,
    consistencyStatus: 'ok',
    staleSince: null,
    verifiedLedgerVersion: null,
    povEntityId: null,
    narratorType: 'limited',
    storyTimeStartTick: null,
    storyTimeEndTick: null,
    storyTimeLabel: null,
    targetWordCount: null,
    wordCount: 0,
    summaryId: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

export function makeChapterRevision(
  overrides: Partial<ChapterRevisionView> = {}
): ChapterRevisionView {
  return {
    id: 'rev-1',
    chapterId: 'chapter-1',
    revisionNo: 1,
    parentRevisionId: null,
    rootRevisionId: null,
    content: '',
    format: 'markdown',
    source: 'ai',
    model: null,
    promptVersionId: null,
    status: 'draft',
    wordCount: 0,
    diffSummary: null,
    analysisStatus: 'none',
    analysisError: null,
    createdAt: TIMESTAMP,
    approvedAt: null,
    ...overrides
  }
}

export interface ChapterViewOverrides {
  chapter?: Partial<ChapterDetail>
  plan?: Partial<ChapterPlan>
  revision?: ChapterRevisionView | null
  summary?: string | null
}

export function makeChapterView(overrides: ChapterViewOverrides = {}): ChapterView {
  const chapter = makeChapterDetail(overrides.chapter)
  return {
    chapter,
    plan: {
      id: chapter.id,
      title: chapter.title,
      summary: '',
      beats: [],
      ...overrides.plan
    },
    revision: overrides.revision ?? null,
    summary: overrides.summary ?? null
  }
}

export function makeChapterContextPreview(
  overrides: Partial<ChapterContextPreview> = {}
): ChapterContextPreview {
  return {
    sections: [],
    totalEstimatedTokens: 0,
    budgetTokens: 12_000,
    droppedFor: [],
    ...overrides
  }
}

export function makeChapterAnalysisView(
  overrides: Partial<ChapterAnalysisView> = {}
): ChapterAnalysisView {
  return {
    chapterId: 'chapter-1',
    revisionId: 'rev-1',
    status: 'none',
    extractionRunId: null,
    candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
    issues: [],
    chapterTime: null,
    ...overrides
  }
}

/** Zeroed per-project usage; override the fields a test asserts on. */
export function makeUsageSummary(overrides: Partial<UsageSummary> = {}): UsageSummary {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    costEstimate: 0,
    byFeature: [],
    ...overrides
  }
}

export function makeReviewRunView(overrides: Partial<ReviewRunView> = {}): ReviewRunView {
  return {
    id: 'run-1',
    layer: 'L1',
    status: 'done',
    model: 'test-model',
    promptVersionId: 'chapter.reviewL1.v1',
    inputTokens: 0,
    outputTokens: 0,
    createdAt: TIMESTAMP,
    finishedAt: TIMESTAMP,
    contextTrim: null,
    ...overrides
  }
}

export function makeReviewIssueView(overrides: Partial<ReviewIssueView> = {}): ReviewIssueView {
  return {
    id: 'issue-1',
    runId: 'run-1',
    layer: 'L1',
    severity: 'medium',
    category: 'pacing',
    title: '测试问题',
    description: '',
    suggestion: '',
    anchorQuote: null,
    status: 'open',
    dedupKey: 'l1:chapter-1:pacing:测试问题',
    resolutionReason: null,
    exceptionId: null,
    exceptionScope: null,
    createdAt: TIMESTAMP,
    ...overrides
  }
}

/** A candidate with a schema-valid fact payload. */
export function makeCandidateView(overrides: Partial<CandidateView> = {}): CandidateView {
  const payload: ExtractionCandidate = {
    kind: 'fact',
    data: {
      subjectId: 'entity-1',
      predicate: 'has_ability',
      objectId: null,
      value: '听见影子说话',
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '他听见影子低语。',
      confidence: 0.9
    }
  }
  return {
    id: 'candidate-1',
    kind: 'fact',
    payload,
    confidence: 0.9,
    sourceQuote: '他听见影子低语。',
    status: 'pending',
    createdAt: TIMESTAMP,
    ...overrides
  }
}

/** Empty review view for a chapter with a current revision; reuse in Task 6. */
export function makeChapterReviewView(
  overrides: Partial<ChapterReviewView> = {}
): ChapterReviewView {
  return {
    chapterId: 'chapter-1',
    revisionId: 'rev-1',
    runs: [],
    issues: [],
    candidates: [],
    context: null,
    usage: makeUsageSummary(),
    ...overrides
  }
}

/** A saved project style profile. */
export function makeStyleProfileView(
  overrides: Partial<StyleProfileView> = {}
): StyleProfileView {
  return {
    id: 'style-1',
    scope: 'project',
    entityId: null,
    name: '冷峻叙事',
    pov: '第三人称',
    tense: '过去时',
    narrativeDistance: '限定视角',
    tone: '冷峻',
    sentenceRhythm: '短句为主',
    vocabulary: '朴素',
    dialogueStyle: '克制',
    bannedPhrases: [],
    sampleText: '',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

/** One project-wide review inbox issue joined with chapter/volume context. */
export function makeProjectReviewIssueView(
  overrides: Partial<ProjectReviewIssueView> = {}
): ProjectReviewIssueView {
  return {
    id: 'issue-1',
    runId: 'run-1',
    layer: 'L2',
    severity: 'medium',
    category: 'pacing',
    title: '测试问题',
    description: '',
    suggestion: '',
    anchorQuote: null,
    status: 'open',
    dedupKey: 'l2:volume-1:pacing:测试问题',
    resolutionReason: null,
    exceptionId: null,
    exceptionScope: null,
    createdAt: TIMESTAMP,
    chapterId: null,
    chapterTitle: null,
    volumeId: null,
    volumeTitle: null,
    ...overrides
  }
}

/** One volume (L2) or book (L3) review run shown in the inbox. */
export function makeProjectReviewRunView(
  overrides: Partial<ProjectReviewRunView> = {}
): ProjectReviewRunView {
  return {
    id: 'run-1',
    layer: 'L2',
    scope: 'volume',
    targetId: 'volume-1',
    targetTitle: null,
    status: 'done',
    model: null,
    promptVersionId: null,
    inputTokens: 0,
    outputTokens: 0,
    createdAt: TIMESTAMP,
    finishedAt: TIMESTAMP,
    ...overrides
  }
}

/** Empty project review inbox; override issues/runs/volumes per test. */
export function makeReviewInboxView(overrides: Partial<ReviewInboxView> = {}): ReviewInboxView {
  return {
    issues: [],
    runs: [],
    volumes: [],
    staleChapterCount: 0,
    ...overrides
  }
}

/** One successful canon snapshot export result. */
export function makeExportResultView(
  overrides: Partial<ExportResultView> = {}
): ExportResultView {
  return {
    id: 'export-1',
    format: 'markdown',
    path: 'C:/novel-studio/p1/exports/export-1',
    status: 'done',
    createdAt: TIMESTAMP,
    ...overrides
  }
}

/** One pending impact item targeting a downstream chapter. */
export function makeImpactItemView(
  overrides: Partial<ImpactItemView> = {}
): ImpactItemView {
  return {
    id: 'impact-1',
    changeSetId: 'change-set-1',
    targetType: 'chapter',
    targetId: 'chapter-2',
    targetChapterId: 'chapter-2',
    targetChapterTitle: '第二章',
    targetChapterStatus: 'canon',
    severity: 'high',
    reason: '上游章节修订影响本章。',
    suggestedFix: '修订本章以消除依赖。',
    autoFixable: true,
    status: 'pending',
    resolutionReason: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    evidence: [],
    ...overrides
  }
}

/** One revision or fact-correction change set with zeroed status counts. */
export function makeChangeSetView(overrides: Partial<ChangeSetView> = {}): ChangeSetView {
  return {
    id: 'change-set-1',
    scope: 'chapter',
    targetId: 'chapter-1',
    targetTitle: '第一章',
    baseRevisionId: 'rev-1',
    newRevisionId: 'rev-2',
    status: 'ready',
    summary: '第1章修订',
    createdAt: TIMESTAMP,
    appliedAt: null,
    counts: { total: 0, pending: 0, applied: 0, dismissed: 0, exception: 0 },
    ...overrides
  }
}

/** One downstream chapter marked stale by pending impacts. */
export function makeStaleChapterView(
  overrides: Partial<StaleChapterView> = {}
): StaleChapterView {
  return {
    chapterId: 'chapter-2',
    order: 2,
    title: '第二章',
    staleSince: TIMESTAMP,
    pendingImpacts: 1,
    maxSeverity: 'high',
    ...overrides
  }
}

/** Empty project-level consistency overview. */
export function makeConsistencyOverview(
  overrides: Partial<ConsistencyOverview> = {}
): ConsistencyOverview {
  return {
    ledgerVersion: 0,
    staleChapters: [],
    changeSets: [],
    impactItems: [],
    ...overrides
  }
}

/** Empty impact preview for a draft revision. */
export function makeImpactPreview(overrides: Partial<ImpactPreview> = {}): ImpactPreview {
  return {
    chapterId: 'chapter-1',
    revisionId: 'rev-2',
    summary: '未影响下游章节',
    items: [],
    ...overrides
  }
}

/** One projected downstream impact item with schema-valid fields. */
export function makeImpactPreviewItem(
  overrides: Partial<ImpactPreviewItem> = {}
): ImpactPreviewItem {
  return {
    targetChapterId: 'chapter-2',
    targetChapterTitle: '第二章',
    targetChapterOrder: 2,
    severity: 'high',
    reason: '上游章节修订影响本章。',
    suggestedFix: '修订本章以消除依赖。',
    evidence: [],
    ...overrides
  }
}

/** One active chapter fact with a schema-valid shape. */
export function makeChapterFactView(
  overrides: Partial<ChapterFactView> = {}
): ChapterFactView {
  return {
    id: 'fact-1',
    subjectId: 'entity-1',
    subjectName: '林昼',
    predicate: 'has_ability',
    objectId: null,
    objectName: null,
    value: '灵视',
    truthStatus: 'true',
    narrativeMode: 'reality',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    quote: null,
    createdAt: TIMESTAMP,
    ...overrides
  }
}

/** One persisted fact override. */
export function makeFactOverrideView(
  overrides: Partial<FactOverrideView> = {}
): FactOverrideView {
  return {
    id: 'override-1',
    chapterId: 'chapter-1',
    revisionId: null,
    targetFactId: 'fact-1',
    matchKey: 'entity-1|has_ability||灵视',
    action: 'suppress',
    payload: null,
    scope: 'chapter',
    reason: '重复事实',
    status: 'active',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

/** Empty chapter facts view; override facts/overrides/entities per test. */
export function makeChapterFactsView(
  overrides: Partial<ChapterFactsView> = {}
): ChapterFactsView {
  return {
    chapterId: 'chapter-1',
    canonRevisionId: null,
    editable: false,
    facts: [],
    overrides: [],
    entities: [],
    ...overrides
  }
}

/** One Story Doctor correction proposal with schema-valid defaults. */
export function makeStoryDoctorProposalView(
  overrides: Partial<StoryDoctorProposalView> = {}
): StoryDoctorProposalView {
  return {
    id: 'proposal-1',
    runId: 'run-1',
    chapterId: 'chapter-1',
    chapterTitle: '第一章',
    chapterOrder: 1,
    action: 'suppress',
    targetFactId: 'fact-1',
    targetFactLabel: '林昼 拥有能力：灵视',
    patch: null,
    assertion: null,
    reason: '修正理由',
    explanation: '说明',
    confidence: 0.9,
    status: 'proposed',
    overrideId: null,
    changeSetId: null,
    createdAt: TIMESTAMP,
    resolvedAt: null,
    ...overrides
  }
}

/** One Story Doctor run summary with zeroed tokens and one proposal. */
export function makeStoryDoctorRunSummaryView(
  overrides: Partial<StoryDoctorRunSummaryView> = {}
): StoryDoctorRunSummaryView {
  return {
    id: 'run-1',
    message: '移除灵视设定',
    interpretation: '移除灵视设定',
    status: 'proposed',
    model: null,
    promptVersionId: null,
    inputTokens: 0,
    outputTokens: 0,
    proposalCount: 1,
    createdAt: TIMESTAMP,
    resolvedAt: null,
    ...overrides
  }
}

/** Story Doctor run detail with one proposal and one valid impact preview item. */
export function makeStoryDoctorRunDetailView(
  overrides: Partial<StoryDoctorRunDetailView> = {}
): StoryDoctorRunDetailView {
  const { proposals, impacts, ...summaryOverrides } = overrides
  const id = overrides.id ?? 'run-1'
  return {
    ...makeStoryDoctorRunSummaryView(summaryOverrides),
    proposals: proposals ?? [makeStoryDoctorProposalView({ runId: id })],
    impacts: impacts ?? [makeImpactPreviewItem()]
  }
}

export interface MockAppOverrides {
  pickPath?: UiApi['app']['pickPath']
}

export interface MockProjectsOverrides {
  list?: UiApi['projects']['list']
  create?: UiApi['projects']['create']
  open?: UiApi['projects']['open']
  close?: UiApi['projects']['close']
  delete?: UiApi['projects']['delete']
  rename?: UiApi['projects']['rename']
  importFolder?: UiApi['projects']['importFolder']
  previewManuscript?: UiApi['projects']['previewManuscript']
  importManuscript?: UiApi['projects']['importManuscript']
  exportArchive?: UiApi['projects']['exportArchive']
  importArchive?: UiApi['projects']['importArchive']
}

export interface MockBackupsOverrides {
  list?: UiApi['backups']['list']
  create?: UiApi['backups']['create']
  restore?: UiApi['backups']['restore']
  delete?: UiApi['backups']['delete']
  setRetention?: UiApi['backups']['setRetention']
  setPinned?: UiApi['backups']['setPinned']
  getAutoBackup?: UiApi['backups']['getAutoBackup']
  setAutoBackup?: UiApi['backups']['setAutoBackup']
  listRestoreAudit?: UiApi['backups']['listRestoreAudit']
}

export interface MockAiOverrides {
  getSettings?: UiApi['ai']['getSettings']
  saveSettings?: UiApi['ai']['saveSettings']
  clearKey?: UiApi['ai']['clearKey']
  testConnection?: UiApi['ai']['testConnection']
  deleteProvider?: UiApi['ai']['deleteProvider']
  setDefaultProvider?: UiApi['ai']['setDefaultProvider']
  setProviderEnabled?: UiApi['ai']['setProviderEnabled']
  getFeatureModels?: UiApi['ai']['getFeatureModels']
  setFeatureModel?: UiApi['ai']['setFeatureModel']
  getProjectFeatureModels?: UiApi['ai']['getProjectFeatureModels']
  setProjectFeatureModel?: UiApi['ai']['setProjectFeatureModel']
  getRetryPolicy?: UiApi['ai']['getRetryPolicy']
  setRetryPolicy?: UiApi['ai']['setRetryPolicy']
  getL1ContextBudget?: UiApi['ai']['getL1ContextBudget']
  setL1ContextBudget?: UiApi['ai']['setL1ContextBudget']
  getProjectProvider?: UiApi['ai']['getProjectProvider']
  setProjectProvider?: UiApi['ai']['setProjectProvider']
}

export interface MockCostOverrides {
  getPricing?: UiApi['cost']['getPricing']
  savePrice?: UiApi['cost']['savePrice']
  deletePrice?: UiApi['cost']['deletePrice']
}

export interface MockBudgetOverrides {
  getGlobal?: UiApi['budget']['getGlobal']
  setGlobal?: UiApi['budget']['setGlobal']
  activity?: UiApi['budget']['activity']
  getOverview?: UiApi['budget']['getOverview']
  saveProject?: UiApi['budget']['saveProject']
}

export interface MockStyleOverrides {
  get?: UiApi['style']['get']
  save?: UiApi['style']['save']
}

export interface MockBlueprintOverrides {
  resume?: UiApi['blueprint']['resume']
  intake?: UiApi['blueprint']['intake']
  generate?: UiApi['blueprint']['generate']
  get?: UiApi['blueprint']['get']
  approveAnchor?: UiApi['blueprint']['approveAnchor']
  updateAnchor?: UiApi['blueprint']['updateAnchor']
  addEntity?: UiApi['blueprint']['addEntity']
  updateEntity?: UiApi['blueprint']['updateEntity']
  updateBibleEntry?: UiApi['blueprint']['updateBibleEntry']
  updatePlanItem?: UiApi['blueprint']['updatePlanItem']
  addPlanItem?: UiApi['blueprint']['addPlanItem']
  deletePlanItem?: UiApi['blueprint']['deletePlanItem']
  movePlanItem?: UiApi['blueprint']['movePlanItem']
  reparentPlanItem?: UiApi['blueprint']['reparentPlanItem']
  approve?: UiApi['blueprint']['approve']
}

export interface MockJobsOverrides {
  get?: UiApi['jobs']['get']
  cancel?: UiApi['jobs']['cancel']
}

export interface MockStoryDoctorOverrides {
  propose?: UiApi['storyDoctor']['propose']
  runs?: UiApi['storyDoctor']['runs']
  get?: UiApi['storyDoctor']['get']
  apply?: UiApi['storyDoctor']['apply']
  reject?: UiApi['storyDoctor']['reject']
  undo?: UiApi['storyDoctor']['undo']
  batch?: UiApi['storyDoctor']['batch']
}

export interface MockChaptersOverrides {
  append?: UiApi['chapters']['append']
  list?: UiApi['chapters']['list']
  get?: UiApi['chapters']['get']
  previewContext?: UiApi['chapters']['previewContext']
  generate?: UiApi['chapters']['generate']
  updateSummary?: UiApi['chapters']['updateSummary']
  updateDraft?: UiApi['chapters']['updateDraft']
  commit?: UiApi['chapters']['commit']
  analysis?: UiApi['chapters']['analysis']
  analyze?: UiApi['chapters']['analyze']
  review?: UiApi['chapters']['review']
  runReview?: UiApi['chapters']['runReview']
  startRevision?: UiApi['chapters']['startRevision']
  previewImpact?: UiApi['chapters']['previewImpact']
  facts?: UiApi['chapters']['facts']
  revisions?: UiApi['chapters']['revisions']
  rollback?: UiApi['chapters']['rollback']
}

export interface MockFactsOverrides {
  correct?: UiApi['facts']['correct']
}

export interface MockConsistencyOverrides {
  overview?: UiApi['consistency']['overview']
}

export interface MockImpactsOverrides {
  generateRepair?: UiApi['impacts']['generateRepair']
  resolve?: UiApi['impacts']['resolve']
}

export interface MockReviewsOverrides {
  dismiss?: UiApi['reviews']['dismiss']
  exception?: UiApi['reviews']['exception']
  revokeException?: UiApi['reviews']['revokeException']
  inbox?: UiApi['reviews']['inbox']
  runVolume?: UiApi['reviews']['runVolume']
  runBook?: UiApi['reviews']['runBook']
  inboxDismiss?: UiApi['reviews']['inboxDismiss']
  inboxDismissMany?: UiApi['reviews']['inboxDismissMany']
}

export interface MockCandidatesOverrides {
  accept?: UiApi['candidates']['accept']
  reject?: UiApi['candidates']['reject']
}

export interface MockExportsOverrides {
  snapshot?: UiApi['exports']['snapshot']
  getPdfLayout?: UiApi['exports']['getPdfLayout']
  setPdfLayout?: UiApi['exports']['setPdfLayout']
}

export interface MockApiOverrides {
  list?: UiApi['projects']['list']
  create?: UiApi['projects']['create']
  open?: UiApi['projects']['open']
  pickPath?: UiApi['app']['pickPath']
  importFolder?: UiApi['projects']['importFolder']
  previewManuscript?: UiApi['projects']['previewManuscript']
  importManuscript?: UiApi['projects']['importManuscript']
  exportArchive?: UiApi['projects']['exportArchive']
  importArchive?: UiApi['projects']['importArchive']
  app?: MockAppOverrides
  projects?: MockProjectsOverrides
  backups?: MockBackupsOverrides
  ai?: MockAiOverrides
  cost?: MockCostOverrides
  budget?: MockBudgetOverrides
  style?: MockStyleOverrides
  blueprint?: MockBlueprintOverrides
  chapters?: MockChaptersOverrides
  facts?: MockFactsOverrides
  consistency?: MockConsistencyOverrides
  impacts?: MockImpactsOverrides
  reviews?: MockReviewsOverrides
  candidates?: MockCandidatesOverrides
  exports?: MockExportsOverrides
  jobs?: MockJobsOverrides
  storyDoctor?: MockStoryDoctorOverrides
}

/**
 * Complete `UiApi` mock: tests provide only the methods they exercise and every
 * other method falls back to a typed default. Each namespace is annotated with
 * its `UiApi` slice so adding a client method without a mock default fails the
 * typecheck instead of being hidden by a cast.
 */
export function mockApi(overrides: MockApiOverrides = {}): UiApi {
  const appOverrides = overrides.app ?? {}
  const projectOverrides = overrides.projects ?? {}
  const backups = overrides.backups ?? {}
  const ai = overrides.ai ?? {}
  const costOverrides = overrides.cost ?? {}
  const budgetOverrides = overrides.budget ?? {}
  const style = overrides.style ?? {}
  const blueprint = overrides.blueprint ?? {}
  const chapters = overrides.chapters ?? {}
  const facts = overrides.facts ?? {}
  const consistency = overrides.consistency ?? {}
  const impacts = overrides.impacts ?? {}
  const reviews = overrides.reviews ?? {}
  const candidates = overrides.candidates ?? {}
  const exportsApi = overrides.exports ?? {}
  const jobs = overrides.jobs ?? {}
  const storyDoctor = overrides.storyDoctor ?? {}

  const app: UiApi['app'] = {
    getInfo: async () => ({
      version: '0.0.0',
      platform: 'test',
      workspaceDir: 'C:/novel-studio'
    }),
    pickPath: appOverrides.pickPath ?? overrides.pickPath ?? (async () => null)
  }

  const projects: UiApi['projects'] = {
    list: projectOverrides.list ?? overrides.list ?? (async () => []),
    create:
      projectOverrides.create ??
      overrides.create ??
      (async (input) => makeProject({ id: 'p-new', name: input.title })),
    open:
      projectOverrides.open ??
      overrides.open ??
      (async ({ projectId }) => makeProject({ id: projectId })),
    close: projectOverrides.close ?? (async () => undefined),
    delete: projectOverrides.delete ?? (async () => undefined),
    rename:
      projectOverrides.rename ??
      (async ({ projectId, name }) => makeProject({ id: projectId, name })),
    importFolder:
      projectOverrides.importFolder ?? overrides.importFolder ?? (async () => makeProject()),
    previewManuscript:
      projectOverrides.previewManuscript ??
      overrides.previewManuscript ??
      (async () => makeManuscriptPreviewView()),
    importManuscript:
      projectOverrides.importManuscript ?? overrides.importManuscript ?? (async () => makeProject()),
    exportArchive:
      projectOverrides.exportArchive ??
      overrides.exportArchive ??
      (async () => makeProjectArchiveView()),
    importArchive:
      projectOverrides.importArchive ?? overrides.importArchive ?? (async () => makeProject())
  }

  const backupsApi: UiApi['backups'] = {
    list: backups.list ?? (async () => makeBackupListView()),
    create: backups.create ?? (async () => makeBackupListView()),
    restore: backups.restore ?? (async () => makeProject()),
    delete: backups.delete ?? (async () => makeBackupListView({ backups: [] })),
    setRetention:
      backups.setRetention ??
      (async (input) => makeBackupListView({ retention: input.retention })),
    setPinned:
      backups.setPinned ??
      (async (input) =>
        makeBackupListView({
          backups: [makeBackupView({ id: input.backupId, pinned: input.pinned })]
        })),
    getAutoBackup:
      backups.getAutoBackup ?? (async () => ({ autoBackup: true, dailyIntervalDays: 1 })),
    setAutoBackup:
      backups.setAutoBackup ??
      (async (input) => ({
        autoBackup: input.autoBackup,
        dailyIntervalDays: input.dailyIntervalDays
      })),
    listRestoreAudit: backups.listRestoreAudit ?? (async () => [])
  }

  const aiApi: UiApi['ai'] = {
    getSettings: ai.getSettings ?? (async () => makeSettingsView()),
    saveSettings: ai.saveSettings ?? (async (input) => viewFromInput(input)),
    clearKey: ai.clearKey ?? (async () => makeSettingsView()),
    testConnection: ai.testConnection ?? (async () => ({ ok: true, message: '连接成功' })),
    deleteProvider: ai.deleteProvider ?? (async () => makeSettingsView()),
    setDefaultProvider: ai.setDefaultProvider ?? (async () => makeSettingsView()),
    setProviderEnabled: ai.setProviderEnabled ?? (async () => makeSettingsView()),
    getFeatureModels: ai.getFeatureModels ?? (async () => makeFeatureModelList()),
    setFeatureModel:
      ai.setFeatureModel ??
      (async (input) =>
        makeFeatureModelList({
          [input.feature]: input.model === null ? null : input.model.trim()
        })),
    getRetryPolicy: ai.getRetryPolicy ?? (async () => ({ maxRetries: 0 })),
    setRetryPolicy: ai.setRetryPolicy ?? (async (input) => ({ maxRetries: input.maxRetries })),
    getL1ContextBudget: ai.getL1ContextBudget ?? (async () => ({ budgetTokens: 16000 })),
    setL1ContextBudget:
      ai.setL1ContextBudget ?? (async (input) => ({ budgetTokens: input.budgetTokens })),
    getProjectProvider:
      ai.getProjectProvider ?? (async () => ({ projectProviderId: null, effectiveProviderId: null })),
    setProjectProvider:
      ai.setProjectProvider ??
      (async (input) => {
        const providerId = input.providerId === null ? null : input.providerId.trim()
        return { projectProviderId: providerId, effectiveProviderId: providerId }
      }),
    getProjectFeatureModels: ai.getProjectFeatureModels ?? (async () => makeProjectFeatureModelList()),
    setProjectFeatureModel:
      ai.setProjectFeatureModel ??
      (async (input) =>
        makeProjectFeatureModelList({
          [input.feature]: {
            projectModel: input.model === null ? null : input.model.trim()
          }
        }))
  }

  const costApi: UiApi['cost'] = {
    getPricing: costOverrides.getPricing ?? (async () => []),
    savePrice:
      costOverrides.savePrice ??
      (async (input) => [
        makeModelPriceView({
          model: input.model.trim(),
          inputPerMillion: input.inputPerMillion,
          outputPerMillion: input.outputPerMillion,
          cachedInputPerMillion: input.cachedInputPerMillion ?? null
        })
      ]),
    deletePrice: costOverrides.deletePrice ?? (async () => [])
  }

  const budgetApi: UiApi['budget'] = {
    getGlobal: budgetOverrides.getGlobal ?? (async () => makeGlobalBudgetView()),
    setGlobal:
      budgetOverrides.setGlobal ??
      (async (input) =>
        makeGlobalBudgetView({
          libraryMonthlyLimit: input.libraryMonthlyLimit,
          monthlyLimit: input.monthlyLimit,
          monthlyTokenLimit: input.monthlyTokenLimit,
          enforcement: input.enforcement
        })),
    activity: budgetOverrides.activity ?? (async () => ({
      month: '2026-12', limit: null, spent: 0, held: 0, unpriced: 0, attempts: []
    })),
    getOverview: budgetOverrides.getOverview ?? (async () => makeBudgetOverviewView()),
    saveProject:
      budgetOverrides.saveProject ??
      (async (input) =>
        makeBudgetOverviewView({
          projectLimitOverride: input.monthlyLimit,
          effectiveLimit: input.monthlyLimit,
          projectTokenLimitOverride: input.monthlyTokenLimit,
          effectiveTokenLimit: input.monthlyTokenLimit
        }))
  }

  const styleApi: UiApi['style'] = {
    get: style.get ?? (async () => null),
    save:
      style.save ??
      (async (input) =>
        makeStyleProfileView({
          name: input.name,
          pov: input.pov,
          tense: input.tense,
          narrativeDistance: input.narrativeDistance,
          tone: input.tone,
          sentenceRhythm: input.sentenceRhythm,
          vocabulary: input.vocabulary,
          dialogueStyle: input.dialogueStyle,
          bannedPhrases: [...input.bannedPhrases],
          sampleText: input.sampleText
        }))
  }

  const blueprintApi: UiApi['blueprint'] = {
    resume: blueprint.resume ?? (async () => ({
      seed: '', attemptId: null, intake: null, directionId: null
    })),
    intake: blueprint.intake ?? (async () => makeJob({ id: 'job-intake' })),
    generate: blueprint.generate ?? (async () => makeJob({ id: 'job-generate' })),
    get: blueprint.get ?? (async () => null),
    approveAnchor: blueprint.approveAnchor ?? (async () => makeBlueprintView()),
    updateAnchor: blueprint.updateAnchor ?? (async () => makeBlueprintView()),
    addEntity: blueprint.addEntity ?? (async () => makeBlueprintView()),
    updateEntity: blueprint.updateEntity ?? (async () => makeBlueprintView()),
    updateBibleEntry: blueprint.updateBibleEntry ?? (async () => makeBlueprintView()),
    updatePlanItem: blueprint.updatePlanItem ?? (async () => makeBlueprintView()),
    addPlanItem: blueprint.addPlanItem ?? (async () => makeBlueprintView()),
    deletePlanItem: blueprint.deletePlanItem ?? (async () => makeBlueprintView()),
    movePlanItem: blueprint.movePlanItem ?? (async () => makeBlueprintView()),
    reparentPlanItem: blueprint.reparentPlanItem ?? (async () => makeBlueprintView()),
    approve: blueprint.approve ?? (async () => makeBlueprintView())
  }

  const chaptersApi: UiApi['chapters'] = {
    append: chapters.append ?? (async () => []),
    list: chapters.list ?? (async () => []),
    // Defaults stay mutually consistent: this chapter has revision `rev-1`,
    // matching the default analysis view, so tests can exercise real paths.
    get:
      chapters.get ??
      (async () =>
        makeChapterView({
          chapter: makeChapterDetail({ status: 'drafting' }),
          revision: makeChapterRevision({ id: 'rev-1', analysisStatus: 'none' })
        })),
    previewContext: chapters.previewContext ?? (async () => makeChapterContextPreview()),
    generate:
      chapters.generate ??
      (async () => makeJob({ id: 'job-chapter', type: 'generation' })),
    updateSummary: chapters.updateSummary ?? (async (input) => makeChapterView({ summary: input.summary })),
    updateDraft:
      chapters.updateDraft ??
      (async (input) =>
        makeChapterView({
          chapter: makeChapterDetail({ status: 'drafting' }),
          revision: makeChapterRevision({
            id: input.revisionId,
            content: input.content,
            status: 'draft',
            analysisStatus: 'stale'
          })
        })),
    commit:
      chapters.commit ?? (async () => makeChapterView({ chapter: { status: 'canon' } })),
    analysis: chapters.analysis ?? (async () => makeChapterAnalysisView()),
    analyze: chapters.analyze ?? (async () => makeJob({ id: 'job-analysis', type: 'extraction' })),
    review: chapters.review ?? (async () => makeChapterReviewView()),
    runReview: chapters.runReview ?? (async () => makeJob({ id: 'job-review', type: 'review' })),
    startRevision:
      chapters.startRevision ??
      (async (input) =>
        makeChapterView({
          chapter: makeChapterDetail({
            id: input.chapterId,
            status: 'drafting',
            canonRevisionId: 'rev-1'
          }),
          revision: makeChapterRevision({
            id: 'rev-2',
            chapterId: input.chapterId,
            revisionNo: 2,
            parentRevisionId: 'rev-1',
            rootRevisionId: 'rev-1'
          })
        })),
    previewImpact:
      chapters.previewImpact ??
      (async (input) =>
        makeImpactPreview({ chapterId: input.chapterId, revisionId: input.revisionId })),
    facts:
      chapters.facts ??
      (async (input) => makeChapterFactsView({ chapterId: input.chapterId })),
    revisions: chapters.revisions ?? (async () => []),
    rollback:
      chapters.rollback ??
      (async (input) =>
        makeChapterView({
          chapter: makeChapterDetail({
            id: input.chapterId,
            status: 'drafting',
            canonRevisionId: 'rev-1'
          }),
          revision: makeChapterRevision({
            id: 'rev-rollback',
            chapterId: input.chapterId,
            revisionNo: 2,
            parentRevisionId: 'rev-1',
            rootRevisionId: 'rev-1',
            source: 'human',
            diffSummary: '回滚自第 1 版'
          })
        }))
  }

  const factsApi: UiApi['facts'] = {
    correct:
      facts.correct ??
      (async (input) => makeChapterFactsView({ chapterId: input.chapterId }))
  }

  const consistencyApi: UiApi['consistency'] = {
    overview: consistency.overview ?? (async () => makeConsistencyOverview())
  }

  const impactsApi: UiApi['impacts'] = {
    generateRepair:
      impacts.generateRepair ??
      (async () => makeJob({ id: 'job-repair', type: 'impact' })),
    resolve: impacts.resolve ?? (async () => makeConsistencyOverview())
  }

  const reviewsApi: UiApi['reviews'] = {
    dismiss: reviews.dismiss ?? (async () => makeChapterReviewView()),
    exception: reviews.exception ?? (async () => makeChapterReviewView()),
    revokeException: reviews.revokeException ?? (async () => makeChapterReviewView()),
    inbox: reviews.inbox ?? (async () => makeReviewInboxView()),
    runVolume:
      reviews.runVolume ??
      (async ({ volumeId }) =>
        makeJob({
          id: 'job-volume-review',
          type: 'review',
          inputJson: JSON.stringify({ volumeId })
        })),
    runBook:
      reviews.runBook ??
      (async () =>
        makeJob({ id: 'job-book-review', type: 'review', inputJson: JSON.stringify({}) })),
    inboxDismiss: reviews.inboxDismiss ?? (async () => makeReviewInboxView()),
    inboxDismissMany:
      reviews.inboxDismissMany ??
      (async (input) => {
        const base = makeReviewInboxView()
        const reason = input.reason.trim()
        return {
          ...base,
          issues: base.issues.map((issue) =>
            input.issueIds.includes(issue.id)
              ? { ...issue, status: 'dismissed' as const, resolutionReason: reason }
              : issue
          )
        }
      })
  }

  const candidatesApi: UiApi['candidates'] = {
    accept: candidates.accept ?? (async () => makeChapterReviewView()),
    reject: candidates.reject ?? (async () => makeChapterReviewView())
  }

  const exportsUiApi: UiApi['exports'] = {
    snapshot:
      exportsApi.snapshot ??
      (async (input) => makeExportResultView({ format: input.format })),
    getPdfLayout:
      exportsApi.getPdfLayout ??
      (async () => ({
        paper: 'A4',
        orientation: 'portrait',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })),
    setPdfLayout:
      exportsApi.setPdfLayout ??
      (async (input) => ({
        paper: input.paper === 'A5' ? 'A5' : 'A4',
        orientation: input.orientation === 'landscape' ? 'landscape' : 'portrait',
        bodyFontSize: input.bodyFontSize,
        marginX: input.marginX,
        marginY: input.marginY
      }))
  }

  const jobsApi: UiApi['jobs'] = {
    get: jobs.get ?? (async () => null),
    cancel:
      jobs.cancel ?? (async ({ jobId }) => makeJob({ id: jobId, status: 'cancelled' }))
  }

  const storyDoctorApi: UiApi['storyDoctor'] = {
    propose:
      storyDoctor.propose ??
      (async () => makeJob({ id: 'job-story-doctor', type: 'story_doctor' })),
    runs: storyDoctor.runs ?? (async () => []),
    get:
      storyDoctor.get ??
      (async () => makeStoryDoctorRunDetailView({ proposals: [], impacts: [] })),
    apply:
      storyDoctor.apply ??
      (async ({ runId }) =>
        makeStoryDoctorRunDetailView({
          id: runId,
          status: 'applied',
          proposals: [],
          impacts: []
        })),
    reject:
      storyDoctor.reject ??
      (async ({ runId }) =>
        makeStoryDoctorRunDetailView({
          id: runId,
          status: 'rejected',
          proposals: [],
          impacts: []
        })),
    batch: storyDoctor.batch ?? (async () => []),
    undo:
      storyDoctor.undo ??
      (async ({ runId }) =>
        makeStoryDoctorRunDetailView({
          id: runId,
          status: 'undone',
          proposals: [],
          impacts: []
        }))
  }

  return {
    app,
    projects,
    backups: backupsApi,
    ai: aiApi,
    cost: costApi,
    budget: budgetApi,
    style: styleApi,
    blueprint: blueprintApi,
    chapters: chaptersApi,
    storyDoctor: storyDoctorApi,
    facts: factsApi,
    consistency: consistencyApi,
    impacts: impactsApi,
    reviews: reviewsApi,
    candidates: candidatesApi,
    exports: exportsUiApi,
    jobs: jobsApi
  }
}

/** Alias kept for callers that refer to the mock factory as `makeUiApi`. */
export const makeUiApi = mockApi
