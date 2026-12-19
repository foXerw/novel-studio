import type { BudgetActivity } from '@novel-studio/core'
import { useEffect, useState } from 'react'
import { Button } from './Button'
import type { UiApi } from '../lib/api'
import { USAGE_FEATURE_LABELS } from '../lib/usageLabels'

const outcomes: Record<string, string> = {
  success: '成功', invalid: '结构不符', cancelled: '已取消', timeout: '超时',
  pending: '待结算', failed: '失败', rejected: '服务商拒绝'
}

function amount(value: number) {
  return '¥' + Number(value.toFixed(6))
}

interface Props {
  api: UiApi
  scope: 'project' | 'library'
  refresh?: number
}

export function BudgetActivityPanel({ api, scope, refresh }: Props) {
  const [activity, setActivity] = useState<BudgetActivity | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    setFailed(false)
    api.budget.activity({ scope }).then(data => {
      if (active) setActivity(data)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [api, scope, refresh, reload])

  return (
    <section className={scope === 'library' ? 'settings-card' : 'import-card'}>
      <div className="backup-section-head">
        <h2 className="import-section-title">本月请求明细</h2>
        <Button size="sm" onClick={() => setReload(n => n + 1)}>
          刷新明细
        </Button>
      </div>
      {failed ? <p>无法读取明细，请刷新重试。</p> : activity ? (
        <>
          <p className="import-hint-text">
            {activity.month} UTC · 全书库 {activity.spent ? '已计价 ' + amount(activity.spent) : '暂无已计价支出'} · 预留 {amount(activity.held)}
            {' · '}上限 {activity.limit === null ? '未设置' : amount(activity.limit)}
            {' · '}未定价 {activity.unpriced} 次
          </p>
          <p className="import-hint-text">
            Token 来自服务商，金额按请求时的本地单价估算。未定价的用量不计入金额。
            取消、超时或没有完整用量时，预留可能保留到月底。实际费用以服务商账单为准。
          </p>
          <details>
            <summary>{scope === 'library' ? '全书库' : '当前项目'}最近 50 次请求</summary>
            {activity.attempts.length === 0 ? <p>本月还没有请求明细。</p> : null}
            <ul className="budget-feature-list">
              {activity.attempts.map(row => (
                <li key={row.id} className="budget-feature-row">
                  <span>{scope === 'library' && row.projectName ? row.projectName + ' · ' : ''}{row.createdAt.slice(5, 19).replace('T', ' ')} · {USAGE_FEATURE_LABELS[row.feature]}
                    {' · '}{row.kind} · {outcomes[row.outcome] ?? row.outcome}</span>
                  <span className="budget-feature-tokens" style={{ overflowWrap: 'anywhere' }}>
                    {row.providerId} / {row.model} · {row.inputTokens === null ? '用量未知'
                      : `输入 ${row.inputTokens} · 输出 ${row.outputTokens} · 缓存 ${row.cachedTokens} tokens`}
                    {row.quote !== null && row.cost !== null ? ' · 发送前预估 ' + amount(row.quote) : null}
                  </span>
                  <span>{row.cost !== null ? '按用量估算 ' + amount(row.cost)
                    : row.held !== null ? '预留 ' + amount(row.held) : '无法估价'}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      ) : <p>正在读取明细…</p>}
    </section>
  )
}
