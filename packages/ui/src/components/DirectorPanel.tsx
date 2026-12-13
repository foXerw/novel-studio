import type { BlueprintView } from '@novel-studio/core'
import { Badge } from './Badge'
import { Button } from './Button'

export interface DirectorPanelProps {
  view: BlueprintView
  busy: boolean
  onApprove: () => void
}

/** Right-hand "待你拍板" panel: approval gate and M1 scope notes. */
export function DirectorPanel({ view, busy, onApprove }: DirectorPanelProps) {
  const pendingMustCount = Math.max(
    0,
    view.mustAnchorCount - view.approvedMustAnchorCount
  )
  const hasPlan = view.planItems.length > 0
  const hasMustAnchor = view.mustAnchorCount > 0
  const ready = !view.approved && hasPlan && hasMustAnchor && pendingMustCount === 0

  return (
    <div className="director-panel">
      <p className="eyebrow">导演面板</p>
      <h2 className="director-title">待你拍板</h2>

      <div className="director-card">
        <div className="director-card-head">
          <strong>蓝图提案</strong>
          <Badge tone={view.approved ? 'ok' : 'warn'}>
            {view.approved ? '已批准' : '待批准'}
          </Badge>
        </div>

        <p className="director-count">
          关键剧情 {view.approvedMustAnchorCount}/{view.mustAnchorCount} 已批准
        </p>

        {pendingMustCount > 0 ? (
          <p className="director-pending">还有 {pendingMustCount} 条关键剧情待批准</p>
        ) : null}

        {!hasMustAnchor ? (
          <p className="director-hint">蓝图里还没有必须发生的关键剧情。</p>
        ) : null}

        {!hasPlan ? (
          <p className="director-hint">规划还没有生成，暂时不能批准蓝图。</p>
        ) : null}

        {ready ? <p className="director-ready">关键剧情已全部批准，可以拍板了。</p> : null}

        <Button
          variant="primary"
          onClick={onApprove}
          disabled={!ready || busy}
        >
          批准蓝图
        </Button>
      </div>

      <p className="director-note">批准后锚点锁定；再改会走规划变更</p>

      <div className="director-m2">
        <p className="director-hint">重新生成、规划审阅在 M2 开放。</p>
      </div>
    </div>
  )
}
