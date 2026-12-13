import type { AnchorHardness, AnchorType, BlueprintIntake } from '@novel-studio/core'
import { useId } from 'react'
import { Badge } from './Badge'

export interface IntakeSummaryProps {
  intake: BlueprintIntake
}

const HARDNESS_LABELS: Record<AnchorHardness, string> = {
  must: '必须发生',
  should: '建议发生'
}

const ANCHOR_TYPE_LABELS: Record<AnchorType, string> = {
  event: '事件',
  relationship: '关系',
  ending: '结局',
  state: '状态',
  scene: '场景'
}

/** P03's upper half: what the AI believes the author meant. */
export function IntakeSummary({ intake }: IntakeSummaryProps) {
  const headingId = useId()

  return (
    <section className="intake-summary" aria-labelledby={headingId}>
      <div className="wizard-section-head">
        <h2 id={headingId} className="wizard-section-title">
          AI 的理解
        </h2>
        <p className="wizard-section-subtitle">先确认它有没有听懂你的故事。</p>
      </div>

      <div className="intake-card intake-premise">
        <h3 className="intake-card-title">一句话核心</h3>
        <p className="intake-premise-text">{intake.premise}</p>
      </div>

      <div className="intake-columns">
        <div className="intake-card">
          <h3 className="intake-card-title">你已给的锚点</h3>
          {intake.anchors.length === 0 ? (
            <p className="wizard-hint-text">还没有识别出锚点。</p>
          ) : (
            <ul className="intake-anchor-list">
              {intake.anchors.map((anchor, index) => (
                <li key={`${anchor.title}-${index}`} className="intake-anchor">
                  <div className="intake-anchor-head">
                    <strong>{anchor.title}</strong>
                    <Badge tone={anchor.hardness === 'must' ? 'danger' : 'neutral'}>
                      {HARDNESS_LABELS[anchor.hardness]}
                    </Badge>
                    <Badge tone="info">{ANCHOR_TYPE_LABELS[anchor.type]}</Badge>
                  </div>
                  {anchor.description.length > 0 ? (
                    <p className="intake-anchor-description">{anchor.description}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="wizard-hint-text">
            「必须发生」的锚点需要你逐条批准；「建议发生」的可以按需调整。
          </p>
        </div>

        <div className="intake-card">
          <h3 className="intake-card-title">还缺的空白</h3>
          {intake.gaps.length === 0 ? (
            <p className="wizard-hint-text">没有明显的空白，AI 会按现有信息继续。</p>
          ) : (
            <ul className="intake-gap-list">
              {intake.gaps.map((gap, index) => (
                <li key={`${gap}-${index}`} className="intake-gap">
                  {gap}
                </li>
              ))}
            </ul>
          )}
          <p className="wizard-hint-text">
            可以先跳过，AI 会在蓝图里给建议并标“待确认”。
          </p>
        </div>
      </div>
    </section>
  )
}
