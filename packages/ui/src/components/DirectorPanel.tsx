import type { BlueprintView } from '@novel-studio/core'
import { useState } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface DirectorPanelProps {
  view: BlueprintView
  busy: boolean
  onApprove: () => void
}

function numberOf(text: string): number {
  if (/^[0-9]+$/.test(text)) return Number(text)
  const digit = (value: string) => '零一二三四五六七八九'.indexOf(value.replace('两', '二'))
  const [tens, units] = text.split('十')
  if (units === undefined) return digit(text)
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0)
}

// Recognize explicit paired counts, not positions such as “第二卷第三章”.
function scopeWarning(view: BlueprintView, volumes: number, chapters: number): string | null {
  const count = '([1-9][0-9]{0,3}|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])'
  const pair = new RegExp('(?<![第0-9一二三四五六七八九十])' + count +
    '\\s*卷[\\s，、,]*(?:共|合计)?\\s*' + count + '\\s*章')
  const match = pair.exec(view.seed ?? '')
  if (!match) return null
  const targetVolumes = numberOf(match[1]!)
  const targetChapters = numberOf(match[2]!)
  if (targetVolumes === volumes && targetChapters === chapters) return null
  return '种子目标 ' + targetVolumes + ' 卷 ' + targetChapters + ' 章，与当前规划不符。'
}

/** Right-hand "待你拍板" panel: approval gate and M1 scope notes. */
export function DirectorPanel({ view, busy, onApprove }: DirectorPanelProps) {
  const pendingMustCount = Math.max(
    0,
    view.mustAnchorCount - view.approvedMustAnchorCount
  )
  const hasPlan = view.planItems.length > 0
  const hasMustAnchor = view.mustAnchorCount > 0
  const volumes = view.planItems.filter((item) => item.level === 'volume').length
  const chapters = view.planItems.filter((item) => item.level === 'chapter').length
  const warning = scopeWarning(view, volumes, chapters)
  const [reviewed, setReviewed] = useState<BlueprintView | null>(null)
  const outOfRange = view.anchors.filter((row) =>
    (row.targetChapterStart ?? 0) > chapters || (row.targetChapterEnd ?? 0) > chapters)
  const ready = (!warning || reviewed === view) && !view.approved && hasPlan && hasMustAnchor && pendingMustCount === 0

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

        <p className="director-count">当前规划 {volumes} 卷 {chapters} 章</p>
        {warning && !view.approved ? (
          <div className="director-pending">
            <p>{warning}</p>
            <label>
              <input type="checkbox" checked={reviewed === view} disabled={busy}
                onChange={(event) => setReviewed(event.target.checked ? view : null)} />
              我已核对篇幅，采用当前规划
            </label>
          </div>
        ) : null}
        {outOfRange.length > 0 && !view.approved ? (
          <p className="director-pending">以下剧情的生效范围超出当前章数，请核对揭晓时机。{outOfRange.map((row) => row.title).join('、')}</p>
        ) : null}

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
        <p className="director-hint">对照原始种子，核对角色、关键物件、每章节拍和揭晓章。</p>
      </div>
    </div>
  )
}
