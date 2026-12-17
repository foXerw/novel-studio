import type { SqliteDatabase } from '../db/sqlite'
import type { BudgetService } from './budget'
import type { AiProvider } from './types'

/**
 * Wraps a provider so every structured generation checks the project's
 * monthly budget first. In `block` mode a project at or over its effective
 * limit fails with `BUDGET_EXCEEDED` before the provider is contacted.
 * `testConnection` bypasses the check because it spends no tokens.
 */
export function guardAiProvider(
  provider: AiProvider,
  budget: BudgetService,
  projectDb: SqliteDatabase,
  projectId: string
): AiProvider {
  return {
    generateObject: async (req) => {
      budget.assertCanCall(projectDb, projectId)
      return provider.generateObject(req)
    },
    testConnection: () => provider.testConnection()
  }
}
