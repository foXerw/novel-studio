import { AppError, type UsageFeature } from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'
import type { BudgetService } from './budget'
import { mergeUsage, usageFromError } from './providers/http'
import type { AiGenerationUsage, AiProvider } from './types'

function failure(error: unknown) {
  if (error instanceof AppError) {
    switch (error.code) {
      case 'AI_CANCELLED': return 'cancelled'
      case 'AI_HTTP_TIMEOUT': return 'timeout'
      case 'AI_INVALID_OUTPUT': return 'invalid'
      case 'AI_HTTP_401': return 'rejected'
    }
  }
  return 'failed'
}

/** Wrap inside retryAiProvider so every outgoing request must reserve separately. */
export function guardAiProvider(
  provider: AiProvider,
  budget: BudgetService,
  projectDb: SqliteDatabase | null,
  projectId: string | null,
  feature: UsageFeature = 'other',
  providerId: string | null = null
): AiProvider {
  return {
    recordsUsage: true,
    async generateObject(req) {
      const base = req.probe === 'generation' ? '生成测试' : req.probe === 'structured' ? '结构测试'
        : req.repair ? '修复' : '首次请求'
      const kind = req.retry ? `${base} · 重试 ${req.retry}` : base
      const start = (label: string) => {
        if (req.signal?.aborted) throw new AppError('AI_CANCELLED', 'AI 请求已取消')
        if (projectDb && projectId) budget.assertCanCall(projectDb, projectId)
        return budget.attempts.start({
          projectId, feature, providerId, model: req.model, kind: label,
          // UTF-8 byte estimate plus framing/schema allowance, not provider billing.
          inputEstimate: Buffer.byteLength(req.system) + Buffer.byteLength(req.prompt) + 1024,
          maxTokens: req.maxTokens ?? 8192
        })
      }
      let primary: AiGenerationUsage | undefined
      let active: ReturnType<typeof start> | undefined = start(kind)
      try {
        const result = await provider.generateObject({
          ...req,
          maxTokens: req.maxTokens ?? (active.capped ? 8192 : undefined),
          onFallback(usage) {
            primary = usage
            const previous = active
            active = undefined
            previous?.settle('invalid', usage)
            active = start(kind + ' · 文本回退')
          }
        })
        const invalid = req.schema.safeParse?.(result.object).success === false
        const completed = active
        active = undefined
        completed.settle(req.signal?.aborted ? 'cancelled' : invalid ? 'invalid' : 'success', result.usage)
        return { ...result, usage: mergeUsage(primary, result.usage) ?? result.usage }
      } catch (error) {
        active?.settle(failure(error), usageFromError(error))
        throw error
      }
    },
    testConnection: () => provider.testConnection()
  }
}
