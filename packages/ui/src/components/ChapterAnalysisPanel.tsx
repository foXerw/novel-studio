import type {
  AnalysisStatus,
  ChapterAnalysisView,
  ChapterTime,
  L0Category,
  L0Issue,
  L0Severity
} from '@novel-studio/core'
import { useId, useState } from 'react'
import { Badge, type BadgeTone } from './Badge'
import { Button } from './Button'

export interface ChapterAnalysisPanelProps {
  analysis: ChapterAnalysisView | null
  /** Stored analysis failure text shown with the `失败` status. */
  analysisError?: string | null
  /** True while the analysis view is being loaded for the first time/retried. */
  loading: boolean
  /** Chinese message when the analysis view could not be read. */
  error: string | null
  /** Retries just the analysis read, leaving the editor untouched. */
  onRetry(): void
  /** Whether the draft can be re-analyzed right now. */
  showReanalyze: boolean
  reanalyzeDisabled?: boolean
  reanalyzeBusy?: boolean
  onReanalyze(): void
}

const STATUS_LABELS: Record<AnalysisStatus, string> = {
  none: '未分析',
  running: '分析中',
  ready: '就绪',
  stale: '已过期',
  error: '失败'
}

const STATUS_TONES: Record<AnalysisStatus, BadgeTone> = {
  none: 'neutral',
  running: 'info',
  ready: 'ok',
  stale: 'warn',
  error: 'danger'
}

const SEVERITY_LABELS: Record<L0Severity, string> = {
  blocker: '硬冲突',
  high: '高',
  medium: '中',
  low: '低',
  info: '提示'
}

const SEVERITY_TONES: Record<L0Severity, BadgeTone> = {
  blocker: 'danger',
  high: 'warn',
  medium: 'neutral',
  low: 'neutral',
  info: 'info'
}

const CATEGORY_LABELS: Record<L0Category, string> = {
  consistency: '一致性',
  knowledge: '认知',
  timeline: '时间线',
  foreshadow: '伏笔',
  plan: '规划',
  continuity: '连贯性'
}

/** Compact Chinese rendering of an extraction chapter-time span. */
function formatChapterTime(time: ChapterTime | null): string {
  if (time === null) return '未确定'
  const label = time.label !== null ? time.label.trim() : ''
  if (label.length > 0) return label
  if (time.startTick !== null && time.endTick !== null) {
    return time.startTick === time.endTick
      ? `第 ${time.startTick} 刻`
      : `第 ${time.startTick}–${time.endTick} 刻`
  }
  if (time.startTick !== null) return `第 ${time.startTick} 刻起`
  if (time.endTick !== null) return `至第 ${time.endTick} 刻`
  return '未确定'
}

function IssueRow({ issue }: { issue: L0Issue }) {
  const hasSuggestion = issue.suggestion.trim().length > 0
  const hasQuote = issue.anchorQuote !== null && issue.anchorQuote.trim().length > 0

  return (
    <li
      className={`analysis-issue analysis-issue-${issue.severity}`}
      data-severity={issue.severity}
    >
      <div className="analysis-issue-head">
        <Badge tone={SEVERITY_TONES[issue.severity]}>{SEVERITY_LABELS[issue.severity]}</Badge>
        {issue.severity === 'blocker' ? (
          <span className="analysis-blocker-flag">阻断定稿</span>
        ) : null}
        <span className="analysis-issue-category">{CATEGORY_LABELS[issue.category]}</span>
        <strong className="analysis-issue-title">{issue.title}</strong>
      </div>
      {issue.description.trim().length > 0 ? (
        <p className="analysis-issue-description">{issue.description}</p>
      ) : null}
      {hasSuggestion ? (
        <p className="analysis-issue-suggestion">
          <span className="analysis-issue-label">建议</span>
          <span>{issue.suggestion}</span>
        </p>
      ) : null}
      {hasQuote && issue.anchorQuote !== null ? (
        <div className="analysis-issue-quote">
          <span className="analysis-issue-label">原文引文</span>
          <blockquote>{issue.anchorQuote}</blockquote>
        </div>
      ) : null}
    </li>
  )
}

/**
 * Compact analysis status card beside the manuscript: status, candidate
 * counts, story time, and open L0 issues. It deliberately exposes no candidate
 * accept/reject actions (M4). The body collapses so the plan stays reachable.
 */
export function ChapterAnalysisPanel({
  analysis,
  analysisError = null,
  loading,
  error,
  onRetry,
  showReanalyze,
  reanalyzeDisabled = false,
  reanalyzeBusy = false,
  onReanalyze
}: ChapterAnalysisPanelProps) {
  const [expanded, setExpanded] = useState(true)
  const titleId = useId()
  const bodyId = useId()
  const issuesHeadingId = useId()

  const status = analysis !== null ? analysis.status : null
  const quality = analysis?.status === 'ready' ? analysis.quality : undefined
  const statusBadge = loading ? (
    <Badge tone="neutral">读取中</Badge>
  ) : error !== null ? (
    <Badge tone="danger">读取失败</Badge>
  ) : status === null ? (
    <Badge tone="neutral">未分析</Badge>
  ) : (
    <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge>
  )

  return (
    <section className="analysis-panel" aria-labelledby={titleId}>
      <div className="analysis-panel-head">
        <h2 id={titleId} className="editor-section-title">
          本章分析
        </h2>
        {statusBadge}
        <span className="analysis-panel-spacer" />
        {showReanalyze ? (
          <Button
            size="sm"
            onClick={onReanalyze}
            disabled={reanalyzeDisabled || reanalyzeBusy}
          >
            {reanalyzeBusy ? '正在开始…' : '重新分析'}
          </Button>
        ) : null}
        <button
          type="button"
          className="analysis-panel-toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起' : '展开'}
        </button>
      </div>

      {expanded ? (
        <div id={bodyId} className="analysis-panel-body">
          {loading ? (
            <p className="editor-hint" role="status">
              正在读取本章分析…
            </p>
          ) : null}

          {!loading && error !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>分析读取失败</strong>
                <p>{error}</p>
              </div>
              <Button size="sm" onClick={onRetry}>
                重试读取
              </Button>
            </div>
          ) : null}

          {!loading && error === null && analysis === null ? (
            <p className="editor-hint">
              本章还没有分析。生成草稿后会自动分析，也可以手动开始。
            </p>
          ) : null}

          {!loading && error === null && analysis !== null ? (
            <>
              {analysis.status === 'error' &&
              analysisError !== null &&
              analysisError.trim().length > 0 ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>本章分析失败</strong>
                    <p>{analysisError}</p>
                  </div>
                </div>
              ) : null}
              {quality ? (
                <div className="editor-hint">
                  <p>提取 {quality.extracted} 条，过滤 {quality.badQuote + quality.badReference + quality.badRole + (quality.unrelatedItem ?? 0)} 条，审阅列表 {analysis.candidates.total} 条</p>
                  {quality.badQuote > 0 ? <p>引文与正文不符 {quality.badQuote} 条</p> : null}
                  {quality.badReference > 0 ? <p>实体编号或引用无效 {quality.badReference} 条</p> : null}
                  {quality.unrelatedItem ? <p>引文缺少物件名或别名 {quality.unrelatedItem} 条</p> : null}
                  {quality.badRole > 0 ? <p>角色或物件类型不符 {quality.badRole} 条</p> : null}
                  {quality.applied !== undefined ? <p>定稿写入 {quality.applied} 条</p> : null}
                  {analysis.candidates.total === 0 ? (
                    <p role="status">没有可审阅的记录。请核对摘要中的关键动作和物件归属。</p>
                  ) : null}
                </div>
              ) : null}
              <div className="analysis-counts">
                <span className="analysis-count">待确认 {analysis.candidates.pending}</span>
                <span className="analysis-count">已接受 {analysis.candidates.accepted}</span>
                <span className="analysis-count">已拒绝 {analysis.candidates.rejected}</span>
              </div>
              <p className="analysis-meta">
                <span className="analysis-meta-label">故事时间</span>
                <span>{formatChapterTime(analysis.chapterTime)}</span>
              </p>

              <section className="analysis-issues" aria-labelledby={issuesHeadingId}>
                <h3 id={issuesHeadingId} className="analysis-issues-title">
                  L0 问题 {analysis.issues.length}
                </h3>
                {analysis.issues.length === 0 ? (
                  <p className="editor-hint">
                    {analysis.status === 'ready' && analysis.candidates.total > 0
                      ? 'L0 校验通过，没有发现问题。'
                      : '暂无未解决的 L0 问题。'}
                  </p>
                ) : (
                  <ul className="analysis-issue-list">
                    {analysis.issues.map((issue) => (
                      <IssueRow key={issue.dedupKey} issue={issue} />
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
