import type {
  AiSettingsInput,
  BlueprintDirection,
  BlueprintIntake,
  FactCorrectionRequest,
  IpcChannel,
  IpcResult,
  ProjectCreateInput,
  ProjectSummary,
  StyleProfileInput
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { createUiApi, UiError, type UiApi, type UiInvoke } from './api'

const summary: ProjectSummary = {
  id: 'p1',
  name: '测试项目',
  genre: null,
  status: 'active',
  folderPath: 'C:/workspace/p1',
  wordCount: 0,
  chapterCount: 0,
  lastOpenedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  pinned: false
}

const projectInput: ProjectCreateInput = {
  title: '新故事',
  permissionMode: 'director',
  reviewPreset: 'standard'
}

const intake: BlueprintIntake = {
  premise: '失忆少年与影子结盟。',
  anchors: [],
  gaps: [],
  directions: [
    {
      id: 'd1',
      title: '光与影',
      tone: '温暖',
      summary: '少年学会与影子共存。'
    }
  ]
}

const direction: BlueprintDirection = intake.directions[0]!
const settingsInput: AiSettingsInput = {
  provider: {
    id: 'provider-1',
    name: 'DeepSeek',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-ui-test-key',
    defaultModel: 'deepseek-chat'
  }
}
const factCorrection: FactCorrectionRequest = {
  chapterId: 'c1',
  action: 'suppress',
  factId: 'f1',
  reason: '重复事实'
}
const styleProfileInput: StyleProfileInput = {
  name: '冷峻叙事',
  pov: '第三人称',
  tense: '过去时',
  narrativeDistance: '限定视角',
  tone: '冷峻',
  sentenceRhythm: '短句为主',
  vocabulary: '朴素',
  dialogueStyle: '克制',
  bannedPhrases: ['仿佛'],
  sampleText: '雨夜，钟楼传来回声。'
}

interface Invocation {
  name: string
  run(api: UiApi): Promise<unknown>
  channel: IpcChannel
  payload: unknown
}

const INVOCATIONS: Invocation[] = [
  { name: 'app.getInfo', run: (api) => api.app.getInfo(), channel: 'app:getInfo', payload: undefined },
  {
    name: 'app.pickPath',
    run: (api) => api.app.pickPath({ kind: 'file' }),
    channel: 'app:pickPath',
    payload: { kind: 'file' }
  },
  { name: 'projects.list', run: (api) => api.projects.list(), channel: 'projects:list', payload: undefined },
  {
    name: 'projects.create',
    run: (api) => api.projects.create(projectInput),
    channel: 'projects:create',
    payload: projectInput
  },
  {
    name: 'projects.open',
    run: (api) => api.projects.open({ projectId: 'p1' }),
    channel: 'projects:open',
    payload: { projectId: 'p1' }
  },
  {
    name: 'projects.close',
    run: (api) => api.projects.close(),
    channel: 'projects:close',
    payload: undefined
  },
  {
    name: 'projects.delete',
    run: (api) => api.projects.delete({ projectId: 'p1' }),
    channel: 'projects:delete',
    payload: { projectId: 'p1' }
  },
  {
    name: 'projects.rename',
    run: (api) => api.projects.rename({ projectId: 'p1', name: '新名字' }),
    channel: 'projects:rename',
    payload: { projectId: 'p1', name: '新名字' }
  },
  {
    name: 'projects.importFolder',
    run: (api) => api.projects.importFolder({ sourcePath: '/tmp/projects/rain' }),
    channel: 'projects:importFolder',
    payload: { sourcePath: '/tmp/projects/rain' }
  },
  {
    name: 'projects.previewManuscript',
    run: (api) => api.projects.previewManuscript({ path: '/tmp/manuscripts/draft.md' }),
    channel: 'projects:previewManuscript',
    payload: { path: '/tmp/manuscripts/draft.md' }
  },
  {
    name: 'projects.importManuscript',
    run: (api) =>
      api.projects.importManuscript({
        path: '/tmp/manuscripts/draft.md',
        title: '雨夜手稿',
        genre: '悬疑'
      }),
    channel: 'projects:importManuscript',
    payload: { path: '/tmp/manuscripts/draft.md', title: '雨夜手稿', genre: '悬疑' }
  },
  {
    name: 'projects.exportArchive',
    run: (api) => api.projects.exportArchive({ destinationDir: '/tmp/exports' }),
    channel: 'projects:exportArchive',
    payload: { destinationDir: '/tmp/exports' }
  },
  {
    name: 'projects.importArchive',
    run: (api) => api.projects.importArchive({ path: '/tmp/exports/star.zip' }),
    channel: 'projects:importArchive',
    payload: { path: '/tmp/exports/star.zip' }
  },
  {
    name: 'backups.list',
    run: (api) => api.backups.list(),
    channel: 'backups:list',
    payload: undefined
  },
  {
    name: 'backups.create',
    run: (api) => api.backups.create(),
    channel: 'backups:create',
    payload: undefined
  },
  {
    name: 'backups.restore',
    run: (api) => api.backups.restore({ backupId: 'backup-1' }),
    channel: 'backups:restore',
    payload: { backupId: 'backup-1' }
  },
  {
    name: 'backups.delete',
    run: (api) => api.backups.delete({ backupId: 'backup-1' }),
    channel: 'backups:delete',
    payload: { backupId: 'backup-1' }
  },
  {
    name: 'backups.setRetention',
    run: (api) => api.backups.setRetention({ retention: 3 }),
    channel: 'backups:setRetention',
    payload: { retention: 3 }
  },
  {
    name: 'backups.setPinned',
    run: (api) => api.backups.setPinned({ backupId: 'backup-1', pinned: true }),
    channel: 'backups:setPinned',
    payload: { backupId: 'backup-1', pinned: true }
  },
  {
    name: 'backups.getAutoBackup',
    run: (api) => api.backups.getAutoBackup(),
    channel: 'backups:getAutoBackup',
    payload: undefined
  },
  {
    name: 'backups.setAutoBackup',
    run: (api) => api.backups.setAutoBackup({ autoBackup: false, dailyIntervalDays: 3 }),
    channel: 'backups:setAutoBackup',
    payload: { autoBackup: false, dailyIntervalDays: 3 }
  },
  {
    name: 'backups.listRestoreAudit',
    run: (api) => api.backups.listRestoreAudit(),
    channel: 'backups:listRestoreAudit',
    payload: undefined
  },
  {
    name: 'ai.getSettings',
    run: (api) => api.ai.getSettings(),
    channel: 'ai:getSettings',
    payload: undefined
  },
  {
    name: 'ai.saveSettings',
    run: (api) => api.ai.saveSettings(settingsInput),
    channel: 'ai:saveSettings',
    payload: settingsInput
  },
  {
    name: 'ai.clearKey',
    run: (api) => api.ai.clearKey({ providerId: 'provider-1' }),
    channel: 'ai:clearKey',
    payload: { providerId: 'provider-1' }
  },
  {
    name: 'ai.testConnection',
    run: (api) => api.ai.testConnection({ providerId: 'provider-1' }),
    channel: 'ai:testConnection',
    payload: { providerId: 'provider-1' }
  },
  {
    name: 'style.get',
    run: (api) => api.style.get(),
    channel: 'style:get',
    payload: undefined
  },
  {
    name: 'style.save',
    run: (api) => api.style.save(styleProfileInput),
    channel: 'style:save',
    payload: styleProfileInput
  },
  {
    name: 'blueprint.intake',
    run: (api) => api.blueprint.intake({ seed: '雨夜' }),
    channel: 'blueprint:intake',
    payload: { seed: '雨夜' }
  },
  {
    name: 'blueprint.generate',
    run: (api) => api.blueprint.generate({ intake, direction }),
    channel: 'blueprint:generate',
    payload: { intake, direction }
  },
  {
    name: 'blueprint.resume',
    run: (api) => api.blueprint.resume(),
    channel: 'blueprint:resume',
    payload: undefined
  },
  {
    name: 'blueprint.get',
    run: (api) => api.blueprint.get(),
    channel: 'blueprint:get',
    payload: undefined
  },
  {
    name: 'blueprint.approveAnchor',
    run: (api) => api.blueprint.approveAnchor({ anchorId: 'a1' }),
    channel: 'blueprint:approveAnchor',
    payload: { anchorId: 'a1' }
  },
  {
    name: 'blueprint.updateAnchor',
    run: (api) => api.blueprint.updateAnchor({ id: 'a1', patch: { title: '新标题', hardness: 'must' } }),
    channel: 'blueprint:updateAnchor',
    payload: { id: 'a1', patch: { title: '新标题', hardness: 'must' } }
  },
  {
    name: 'blueprint.updateEntity',
    run: (api) => api.blueprint.updateEntity({ id: 'e1', patch: { name: '林昼', summary: '影语者' } }),
    channel: 'blueprint:updateEntity',
    payload: { id: 'e1', patch: { name: '林昼', summary: '影语者' } }
  },
  {
    name: 'blueprint.updateBibleEntry',
    run: (api) =>
      api.blueprint.updateBibleEntry({ id: 'b1', patch: { title: '新设定', content: '内容' } }),
    channel: 'blueprint:updateBibleEntry',
    payload: { id: 'b1', patch: { title: '新设定', content: '内容' } }
  },
  {
    name: 'blueprint.updatePlanItem',
    run: (api) =>
      api.blueprint.updatePlanItem({ id: 'v1', patch: { title: '第一卷', summary: '概述' } }),
    channel: 'blueprint:updatePlanItem',
    payload: { id: 'v1', patch: { title: '第一卷', summary: '概述' } }
  },
  {
    name: 'blueprint.addPlanItem',
    run: (api) =>
      api.blueprint.addPlanItem({ parentId: 'v1', level: 'chapter', title: '新章', beats: ['节拍'] }),
    channel: 'blueprint:addPlanItem',
    payload: { parentId: 'v1', level: 'chapter', title: '新章', beats: ['节拍'] }
  },
  {
    name: 'blueprint.reparentPlanItem',
    run: (api) => api.blueprint.reparentPlanItem({ id: 'c1', parentId: 'v2' }),
    channel: 'blueprint:reparentPlanItem',
    payload: { id: 'c1', parentId: 'v2' }
  },
  {
    name: 'blueprint.deletePlanItem',
    run: (api) => api.blueprint.deletePlanItem({ id: 'v1' }),
    channel: 'blueprint:deletePlanItem',
    payload: { id: 'v1' }
  },
  {
    name: 'blueprint.movePlanItem',
    run: (api) => api.blueprint.movePlanItem({ id: 'v1', direction: 'down' }),
    channel: 'blueprint:movePlanItem',
    payload: { id: 'v1', direction: 'down' }
  },
  {
    name: 'blueprint.approve',
    run: (api) => api.blueprint.approve(),
    channel: 'blueprint:approve',
    payload: undefined
  },
  {
    name: 'chapters.list',
    run: (api) => api.chapters.list(),
    channel: 'chapters:list',
    payload: undefined
  },
  {
    name: 'chapters.append',
    run: (api) => api.chapters.append({ title: '归来', summary: '' }),
    channel: 'chapters:append',
    payload: { title: '归来', summary: '' }
  },
  {
    name: 'chapters.get',
    run: (api) => api.chapters.get({ chapterId: 'c1' }),
    channel: 'chapters:get',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.previewContext',
    run: (api) =>
      api.chapters.previewContext({ chapterId: 'c1', instruction: '节奏快一点' }),
    channel: 'chapters:previewContext',
    payload: { chapterId: 'c1', instruction: '节奏快一点' }
  },
  {
    name: 'chapters.generate',
    run: (api) => api.chapters.generate({ chapterId: 'c1', instruction: '节奏快一点' }),
    channel: 'chapters:generate',
    payload: { chapterId: 'c1', instruction: '节奏快一点' }
  },
  {
    name: 'chapters.updateDraft',
    run: (api) =>
      api.chapters.updateDraft({ chapterId: 'c1', revisionId: 'r1', content: '正文' }),
    channel: 'chapters:updateDraft',
    payload: { chapterId: 'c1', revisionId: 'r1', content: '正文' }
  },
  {
    name: 'chapters.commit',
    run: (api) => api.chapters.commit({ chapterId: 'c1', revisionId: 'r1' }),
    channel: 'chapters:commit',
    payload: { chapterId: 'c1', revisionId: 'r1' }
  },
  {
    name: 'chapters.analysis',
    run: (api) => api.chapters.analysis({ chapterId: 'c1' }),
    channel: 'chapters:analysis',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.analyze',
    run: (api) => api.chapters.analyze({ chapterId: 'c1', revisionId: 'r1' }),
    channel: 'chapters:analyze',
    payload: { chapterId: 'c1', revisionId: 'r1' }
  },
  {
    name: 'chapters.review',
    run: (api) => api.chapters.review({ chapterId: 'c1' }),
    channel: 'chapters:review',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.runReview',
    run: (api) => api.chapters.runReview({ chapterId: 'c1', revisionId: 'r1' }),
    channel: 'chapters:runReview',
    payload: { chapterId: 'c1', revisionId: 'r1' }
  },
  {
    name: 'chapters.startRevision',
    run: (api) => api.chapters.startRevision({ chapterId: 'c1' }),
    channel: 'chapters:startRevision',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.previewImpact',
    run: (api) => api.chapters.previewImpact({ chapterId: 'c1', revisionId: 'r1' }),
    channel: 'chapters:previewImpact',
    payload: { chapterId: 'c1', revisionId: 'r1' }
  },
  {
    name: 'chapters.facts',
    run: (api) => api.chapters.facts({ chapterId: 'c1' }),
    channel: 'chapters:facts',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.revisions',
    run: (api) => api.chapters.revisions({ chapterId: 'c1' }),
    channel: 'chapters:revisions',
    payload: { chapterId: 'c1' }
  },
  {
    name: 'chapters.rollback',
    run: (api) => api.chapters.rollback({ chapterId: 'c1', revisionId: 'rev-1' }),
    channel: 'chapters:rollback',
    payload: { chapterId: 'c1', revisionId: 'rev-1' }
  },
  {
    name: 'facts.correct',
    run: (api) => api.facts.correct(factCorrection),
    channel: 'facts:correct',
    payload: factCorrection
  },
  {
    name: 'consistency.overview',
    run: (api) => api.consistency.overview(),
    channel: 'consistency:overview',
    payload: undefined
  },
  {
    name: 'impacts.generateRepair',
    run: (api) => api.impacts.generateRepair({ impactItemId: 'item-1' }),
    channel: 'impacts:generateRepair',
    payload: { impactItemId: 'item-1' }
  },
  {
    name: 'impacts.resolve',
    run: (api) =>
      api.impacts.resolve({ impactItemId: 'item-1', action: 'dismiss', reason: '误报' }),
    channel: 'impacts:resolve',
    payload: { impactItemId: 'item-1', action: 'dismiss', reason: '误报' }
  },
  {
    name: 'reviews.dismiss',
    run: (api) => api.reviews.dismiss({ issueId: 'i1', reason: '误报，已确认无冲突' }),
    channel: 'reviews:dismiss',
    payload: { issueId: 'i1', reason: '误报，已确认无冲突' }
  },
  {
    name: 'reviews.exception',
    run: (api) => api.reviews.exception({ issueId: 'i1', reason: '作者确认', scope: 'chapter' }),
    channel: 'reviews:exception',
    payload: { issueId: 'i1', reason: '作者确认', scope: 'chapter' }
  },
  {
    name: 'reviews.revokeException',
    run: (api) => api.reviews.revokeException({ exceptionId: 'ex-1' }),
    channel: 'reviews:revokeException',
    payload: { exceptionId: 'ex-1' }
  },
  {
    name: 'reviews.inbox',
    run: (api) => api.reviews.inbox(),
    channel: 'reviews:inbox',
    payload: undefined
  },
  {
    name: 'reviews.runVolume',
    run: (api) => api.reviews.runVolume({ volumeId: 'v1' }),
    channel: 'reviews:runVolume',
    payload: { volumeId: 'v1' }
  },
  {
    name: 'reviews.runBook',
    run: (api) => api.reviews.runBook(),
    channel: 'reviews:runBook',
    payload: undefined
  },
  {
    name: 'reviews.inboxDismiss',
    run: (api) => api.reviews.inboxDismiss({ issueId: 'i1', reason: '已确认误报' }),
    channel: 'reviews:inboxDismiss',
    payload: { issueId: 'i1', reason: '已确认误报' }
  },
  {
    name: 'reviews.inboxDismissMany',
    run: (api) =>
      api.reviews.inboxDismissMany({ issueIds: ['i1', 'i2'], reason: '批量误报' }),
    channel: 'reviews:inboxDismissMany',
    payload: { issueIds: ['i1', 'i2'], reason: '批量误报' }
  },
  {
    name: 'candidates.accept',
    run: (api) => api.candidates.accept({ candidateId: 'cand1' }),
    channel: 'candidates:accept',
    payload: { candidateId: 'cand1' }
  },
  {
    name: 'candidates.reject',
    run: (api) => api.candidates.reject({ candidateId: 'cand1' }),
    channel: 'candidates:reject',
    payload: { candidateId: 'cand1' }
  },
  {
    name: 'exports.snapshot',
    run: (api) => api.exports.snapshot({ format: 'markdown' }),
    channel: 'exports:snapshot',
    payload: { format: 'markdown' }
  },
  {
    name: 'exports.getPdfLayout',
    run: (api) => api.exports.getPdfLayout(),
    channel: 'exports:getPdfLayout',
    payload: undefined
  },
  {
    name: 'exports.setPdfLayout',
    run: (api) =>
      api.exports.setPdfLayout({
        paper: 'A5',
        orientation: 'landscape',
        bodyFontSize: 16,
        marginX: 40,
        marginY: 40
      }),
    channel: 'exports:setPdfLayout',
    payload: {
      paper: 'A5',
      orientation: 'landscape',
      bodyFontSize: 16,
      marginX: 40,
      marginY: 40
    }
  },
  {
    name: 'jobs.get',
    run: (api) => api.jobs.get({ jobId: 'j1' }),
    channel: 'jobs:get',
    payload: { jobId: 'j1' }
  },
  {
    name: 'jobs.cancel',
    run: (api) => api.jobs.cancel({ jobId: 'j1' }),
    channel: 'jobs:cancel',
    payload: { jobId: 'j1' }
  },
  {
    name: 'storyDoctor.propose',
    run: (api) => api.storyDoctor.propose({ message: '移除灵视设定' }),
    channel: 'storyDoctor:propose',
    payload: { message: '移除灵视设定' }
  },
  {
    name: 'storyDoctor.runs',
    run: (api) => api.storyDoctor.runs(),
    channel: 'storyDoctor:runs',
    payload: undefined
  },
  {
    name: 'storyDoctor.get',
    run: (api) => api.storyDoctor.get({ runId: 'run-1' }),
    channel: 'storyDoctor:get',
    payload: { runId: 'run-1' }
  },
  {
    name: 'storyDoctor.apply',
    run: (api) => api.storyDoctor.apply({ runId: 'run-1' }),
    channel: 'storyDoctor:apply',
    payload: { runId: 'run-1' }
  },
  {
    name: 'storyDoctor.reject',
    run: (api) => api.storyDoctor.reject({ runId: 'run-1' }),
    channel: 'storyDoctor:reject',
    payload: { runId: 'run-1' }
  },
  {
    name: 'storyDoctor.undo',
    run: (api) => api.storyDoctor.undo({ runId: 'run-1' }),
    channel: 'storyDoctor:undo',
    payload: { runId: 'run-1' }
  },
  {
    name: 'storyDoctor.batch',
    run: (api) => api.storyDoctor.batch({ runIds: ['run-1', 'run-2'], action: 'apply' }),
    channel: 'storyDoctor:batch',
    payload: { runIds: ['run-1', 'run-2'], action: 'apply' }
  },
  {
    name: 'ai.deleteProvider',
    run: (api) => api.ai.deleteProvider({ providerId: 'p1' }),
    channel: 'ai:deleteProvider',
    payload: { providerId: 'p1' }
  },
  {
    name: 'ai.setDefaultProvider',
    run: (api) => api.ai.setDefaultProvider({ providerId: 'p1' }),
    channel: 'ai:setDefaultProvider',
    payload: { providerId: 'p1' }
  },
  {
    name: 'ai.setProviderEnabled',
    run: (api) => api.ai.setProviderEnabled({ providerId: 'p1', enabled: false }),
    channel: 'ai:setProviderEnabled',
    payload: { providerId: 'p1', enabled: false }
  },
  {
    name: 'ai.getFeatureModels',
    run: (api) => api.ai.getFeatureModels(),
    channel: 'ai:getFeatureModels',
    payload: undefined
  },
  {
    name: 'ai.setFeatureModel',
    run: (api) => api.ai.setFeatureModel({ feature: 'generation', model: 'gen-model' }),
    channel: 'ai:setFeatureModel',
    payload: { feature: 'generation', model: 'gen-model' }
  },
  {
    name: 'ai.getRetryPolicy',
    run: (api) => api.ai.getRetryPolicy(),
    channel: 'ai:getRetryPolicy',
    payload: undefined
  },
  {
    name: 'ai.setRetryPolicy',
    run: (api) => api.ai.setRetryPolicy({ maxRetries: 3 }),
    channel: 'ai:setRetryPolicy',
    payload: { maxRetries: 3 }
  },
  {
    name: 'ai.getL1ContextBudget',
    run: (api) => api.ai.getL1ContextBudget(),
    channel: 'ai:getL1ContextBudget',
    payload: undefined
  },
  {
    name: 'ai.setL1ContextBudget',
    run: (api) => api.ai.setL1ContextBudget({ budgetTokens: 24000 }),
    channel: 'ai:setL1ContextBudget',
    payload: { budgetTokens: 24000 }
  },
  {
    name: 'ai.getProjectProvider',
    run: (api) => api.ai.getProjectProvider(),
    channel: 'ai:getProjectProvider',
    payload: undefined
  },
  {
    name: 'ai.setProjectProvider',
    run: (api) => api.ai.setProjectProvider({ providerId: 'p2' }),
    channel: 'ai:setProjectProvider',
    payload: { providerId: 'p2' }
  },
  {
    name: 'ai.getProjectFeatureModels',
    run: (api) => api.ai.getProjectFeatureModels(),
    channel: 'ai:getProjectFeatureModels',
    payload: undefined
  },
  {
    name: 'ai.setProjectFeatureModel',
    run: (api) =>
      api.ai.setProjectFeatureModel({ feature: 'blueprint', model: 'project-bp' }),
    channel: 'ai:setProjectFeatureModel',
    payload: { feature: 'blueprint', model: 'project-bp' }
  },
  {
    name: 'cost.getPricing',
    run: (api) => api.cost.getPricing(),
    channel: 'cost:getPricing',
    payload: undefined
  },
  {
    name: 'cost.savePrice',
    run: (api) =>
      api.cost.savePrice({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      }),
    channel: 'cost:savePrice',
    payload: {
      model: 'deepseek-chat',
      inputPerMillion: 2,
      outputPerMillion: 8,
      cachedInputPerMillion: 1
    }
  },
  {
    name: 'cost.deletePrice',
    run: (api) => api.cost.deletePrice({ model: 'deepseek-chat' }),
    channel: 'cost:deletePrice',
    payload: { model: 'deepseek-chat' }
  },
  {
    name: 'budget.getGlobal',
    run: (api) => api.budget.getGlobal(),
    channel: 'budget:getGlobal',
    payload: undefined
  },
  {
    name: 'budget.setGlobal',
    run: (api) =>
      api.budget.setGlobal({ monthlyLimit: 50, monthlyTokenLimit: 250_000, enforcement: 'block' }),
    channel: 'budget:setGlobal',
    payload: { monthlyLimit: 50, monthlyTokenLimit: 250_000, enforcement: 'block' }
  },
  {
    name: 'budget.activity',
    run: (api) => api.budget.activity({ scope: 'project' }),
    channel: 'budget:activity',
    payload: { scope: 'project' }
  },
  {
    name: 'budget.getOverview',
    run: (api) => api.budget.getOverview(),
    channel: 'budget:getOverview',
    payload: undefined
  },
  {
    name: 'budget.saveProject',
    run: (api) => api.budget.saveProject({ monthlyLimit: 20, monthlyTokenLimit: 100_000 }),
    channel: 'budget:saveProject',
    payload: { monthlyLimit: 20, monthlyTokenLimit: 100_000 }
  }
]

interface RecordedCall {
  channel: IpcChannel
  payload: unknown
}

function recorder(data: unknown = null): { api: UiApi; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const invoke: UiInvoke = async (channel, payload) => {
    calls.push({ channel, payload })
    return { ok: true, data }
  }
  return { api: createUiApi(invoke), calls }
}

describe('createUiApi', () => {
  it('unwraps an ok result', async () => {
    const invoke: UiInvoke = async () => ({ ok: true, data: [summary] })
    const api = createUiApi(invoke)
    await expect(api.projects.list()).resolves.toEqual([summary])
  })

  it('throws a UiError with code and message for an error result', async () => {
    const invoke: UiInvoke = async () => ({
      ok: false,
      error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
    })
    const api = createUiApi(invoke)

    const error: unknown = await api.blueprint.get().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(UiError)
    expect(error).toMatchObject({
      name: 'UiError',
      code: 'NO_ACTIVE_PROJECT',
      message: '请先打开一个项目'
    })
  })

  it('returns null data unchanged for nullable responses', async () => {
    const invoke: UiInvoke = async (): Promise<IpcResult<unknown>> => ({ ok: true, data: null })
    const api = createUiApi(invoke)
    await expect(api.blueprint.get()).resolves.toBeNull()
    await expect(api.jobs.get({ jobId: 'missing' })).resolves.toBeNull()
    await expect(api.chapters.analysis({ chapterId: 'missing' })).resolves.toBeNull()
    await expect(api.style.get()).resolves.toBeNull()
    await expect(api.app.pickPath({ kind: 'file' })).resolves.toBeNull()
  })

  for (const invocation of INVOCATIONS) {
    it(`${invocation.name} invokes ${invocation.channel} with the expected payload`, async () => {
      const { api, calls } = recorder()
      await invocation.run(api)
      expect(calls).toEqual([{ channel: invocation.channel, payload: invocation.payload }])
    })
  }
})
