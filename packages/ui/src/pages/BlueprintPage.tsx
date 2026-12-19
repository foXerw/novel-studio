import type { BlueprintView } from '@novel-studio/core'
import { useEffect, useState } from 'react'
import { AnchorRow, type AnchorPatch } from '../components/AnchorRow'
import { AppShell } from '../components/AppShell'
import { BibleRow, type BibleEntryPatch } from '../components/BibleRow'
import { BlueprintSection } from '../components/BlueprintSection'
import { Button } from '../components/Button'
import { CharacterRow, type EntityPatch } from '../components/CharacterRow'
import { DirectorPanel } from '../components/DirectorPanel'
import { EmptyState } from '../components/EmptyState'
import {
  PlanTree,
  type PlanItemAddInput,
  type PlanItemPatch,
  type PlanMoveDirection
} from '../components/PlanTree'
import { Rail, type RailItem } from '../components/Rail'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface BlueprintPageProps {
  api: UiApi
  onApproved: () => void
  onBack: () => void
}

type BlueprintState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; view: BlueprintView }

const RAIL_ITEMS: RailItem[] = [{ id: 'blueprint', label: '蓝图纸', active: true }]

/** Block-level regeneration is an M2 feature; keep it visible but inert. */
function RegenerateButton({ block }: { block: string }) {
  return (
    <Button size="sm" disabled aria-label={`重新生成${block}（M2）`}>
      重新生成（M2）
    </Button>
  )
}

function textOrFallback(value: string): string {
  return value.length > 0 ? value : '未设定'
}

/** P04: review the generated blueprint, edit anchors/entities/Bible/plan, and approve explicitly. */
export function BlueprintPage({ api, onApproved, onBack }: BlueprintPageProps) {
  const [state, setState] = useState<BlueprintState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<string | null>(null)
  const [extra, setExtra] = useState<{ type: 'character' | 'item'; name: string; summary: string } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })

    api.blueprint
      .get()
      .then((view) => {
        if (!active) return
        setState(view === null ? { status: 'empty' } : { status: 'ready', view })
      })
      .catch((error: unknown) => {
        if (!active) return
        setState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, attempt])

  const busy = pending !== null
  const view = state.status === 'ready' ? state.view : null
  const readyToApprove =
    view !== null &&
    !view.approved &&
    view.planItems.length > 0 &&
    view.mustAnchorCount > 0 &&
    view.approvedMustAnchorCount === view.mustAnchorCount

  async function approveAnchor(anchorId: string) {
    if (view === null || view.approved || busy) return

    setActionError(null)
    setPending(`anchor:${anchorId}`)
    try {
      const next = await api.blueprint.approveAnchor({ anchorId })
      setState({ status: 'ready', view: next })
    } catch (error) {
      setActionError(`批准锚点失败：${errorMessage(error)}`)
    } finally {
      setPending(null)
    }
  }

  async function saveAnchor(anchorId: string, patch: AnchorPatch): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`anchor-edit:${anchorId}`)
    try {
      const next = await api.blueprint.updateAnchor({ id: anchorId, patch })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`保存锚点失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function addEntity() {
    if (!view || view.approved || busy || !extra?.name.trim()) return
    setActionError(null)
    setPending('add-entity')
    try {
      const next = await api.blueprint.addEntity({ ...extra, name: extra.name.trim() })
      setState({ status: 'ready', view: next })
      setExtra(null)
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setPending(null)
    }
  }

  async function saveEntity(entityId: string, patch: EntityPatch): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`entity-edit:${entityId}`)
    try {
      const next = await api.blueprint.updateEntity({ id: entityId, patch })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`保存实体失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function saveBibleEntry(entryId: string, patch: BibleEntryPatch): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`bible-edit:${entryId}`)
    try {
      const next = await api.blueprint.updateBibleEntry({ id: entryId, patch })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`保存设定失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function savePlanItem(itemId: string, patch: PlanItemPatch): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`plan-edit:${itemId}`)
    try {
      const next = await api.blueprint.updatePlanItem({ id: itemId, patch })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`保存规划失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function addPlanItem(input: PlanItemAddInput): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending('plan-add')
    try {
      const next = await api.blueprint.addPlanItem(input)
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`添加规划失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function deletePlanItem(itemId: string): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`plan-delete:${itemId}`)
    try {
      const next = await api.blueprint.deletePlanItem({ id: itemId })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`删除规划失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function movePlanItem(itemId: string, direction: PlanMoveDirection): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`plan-move:${itemId}`)
    try {
      const next = await api.blueprint.movePlanItem({ id: itemId, direction })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`移动规划失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function reparentPlanItem(itemId: string, parentId: string | null): Promise<boolean> {
    if (view === null || view.approved || busy) return false

    setActionError(null)
    setPending(`plan-reparent:${itemId}`)
    try {
      const next = await api.blueprint.reparentPlanItem({ id: itemId, parentId })
      setState({ status: 'ready', view: next })
      return true
    } catch (error) {
      setActionError(`移动规划失败：${errorMessage(error)}`)
      return false
    } finally {
      setPending(null)
    }
  }

  async function approveBlueprint() {
    if (!readyToApprove || busy || extra) return

    setActionError(null)
    setPending('approve')
    try {
      const next = await api.blueprint.approve()
      setState({ status: 'ready', view: next })
      onApproved()
    } catch (error) {
      setActionError(`批准蓝图失败：${errorMessage(error)}`)
    } finally {
      setPending(null)
    }
  }

  function retry() {
    setActionError(null)
    setAttempt((value) => value + 1)
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="蓝图纸"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回书库
            </Button>
          }
        />
      }
      rail={
        <Rail
          title="项目导航"
          items={RAIL_ITEMS}
          footer="先核对关键剧情和每章动作，再批准蓝图。"
        />
      }
      inspector={
        view !== null ? (
          <DirectorPanel
            view={view}
            busy={busy || extra !== null}
            onApprove={() => {
              void approveBlueprint()
            }}
          />
        ) : undefined
      }
      statusbar={<Statusbar>本地工作区 · 蓝图审阅 · 数据在本机</Statusbar>}
    >
      {state.status === 'loading' ? (
        <section className="blueprint-loading" aria-busy="true" data-testid="blueprint-loading">
          <p className="visually-hidden" role="status">
            正在载入蓝图…
          </p>
          {[0, 1, 2].map((index) => (
            <div className="blueprint-loading-line" key={index} aria-hidden="true" />
          ))}
        </section>
      ) : null}

      {state.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>蓝图载入失败</strong>
            <p>{state.message}</p>
          </div>
          <Button onClick={retry}>重试</Button>
        </div>
      ) : null}

      {state.status === 'empty' ? (
        <EmptyState
          title="还没有蓝图"
          description="回到书库打开一个已有蓝图的项目，或新建故事让 AI 为你铺一张蓝图。"
          action={<Button onClick={onBack}>回到书库</Button>}
        />
      ) : null}

      {state.status === 'ready' ? (
        <div className="blueprint-page">
          <header className="blueprint-head">
            <div>
              <p className="eyebrow">蓝图审阅</p>
              <h1 className="blueprint-title">蓝图审阅</h1>
              <p className="blueprint-subtitle">
                先逐条批准关键剧情；通过后，锚点将锁定，成为后续创作的依据。
              </p>
            </div>
          </header>

          {state.view.approved ? (
            <div className="blueprint-approved-banner" role="status">
              <strong>蓝图已批准</strong>
              <span>锚点已锁定；如需调整，请走规划变更。</span>
            </div>
          ) : null}

          {actionError ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>操作没有完成</strong>
                <p>{actionError}</p>
              </div>
              <Button size="sm" onClick={() => setActionError(null)}>
                知道了
              </Button>
            </div>
          ) : null}

          <div className="blueprint-sections">
            <BlueprintSection
              title="一句话核心"
              subtitle="故事的起点，也是所有后续提案的锚。"
              actions={<RegenerateButton block="一句话核心" />}
            >
              {state.view.seed && (
                <details>
                  <summary>核对作者原始种子与必留约束</summary>
                  <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{state.view.seed}</p>
                </details>
              )}
              <p className="blueprint-premise">
                {state.view.premise.length > 0
                  ? state.view.premise
                  : '还没有写下一句话核心。'}
              </p>
            </BlueprintSection>

            <BlueprintSection
              title="故事契约"
              subtitle="这一版故事的气质、读者与结局方向。"
              actions={<RegenerateButton block="故事契约" />}
            >
              <dl className="blueprint-contract">
                <div className="blueprint-contract-item">
                  <dt className="blueprint-contract-term">类型</dt>
                  <dd className="blueprint-contract-value">
                    {textOrFallback(state.view.storyContract.genre)}
                  </dd>
                </div>
                <div className="blueprint-contract-item">
                  <dt className="blueprint-contract-term">基调</dt>
                  <dd className="blueprint-contract-value">
                    {textOrFallback(state.view.storyContract.tone)}
                  </dd>
                </div>
                <div className="blueprint-contract-item">
                  <dt className="blueprint-contract-term">主题</dt>
                  <dd className="blueprint-contract-value">
                    {state.view.storyContract.themes.length > 0
                      ? state.view.storyContract.themes.join('、')
                      : '未设定'}
                  </dd>
                </div>
                <div className="blueprint-contract-item">
                  <dt className="blueprint-contract-term">读者</dt>
                  <dd className="blueprint-contract-value">
                    {textOrFallback(state.view.storyContract.audience)}
                  </dd>
                </div>
                <div className="blueprint-contract-item">
                  <dt className="blueprint-contract-term">结局方向</dt>
                  <dd className="blueprint-contract-value">
                    {textOrFallback(state.view.storyContract.endingDirection)}
                  </dd>
                </div>
              </dl>
            </BlueprintSection>

            <BlueprintSection
              title="角色与实体"
              subtitle="蓝图中的角色、地点、势力与关键物品。"
              actions={<RegenerateButton block="角色与实体" />}
            >
              {!state.view.approved && (extra ? (
                <form className="blueprint-extra" onSubmit={(event) => {
                  event.preventDefault()
                  void addEntity()
                }}>
                  <select aria-label="新增类型" value={extra.type} disabled={busy}
                    onChange={(event) => setExtra({ ...extra, type: event.target.value === 'item' ? 'item' : 'character' })}>
                    <option value="character">角色</option>
                    <option value="item">物件</option>
                  </select>
                  <input aria-label="新增名称" required maxLength={100} placeholder="名称" value={extra.name}
                    disabled={busy} onChange={(event) => setExtra({ ...extra, name: event.target.value })} />
                  <textarea aria-label="新增简介" maxLength={2000} value={extra.summary}
                    placeholder="写入每章可见的设定，秘密请放进锚点" disabled={busy}
                    onChange={(event) => setExtra({ ...extra, summary: event.target.value })} />
                  <Button type="submit" disabled={busy || !extra.name.trim()}>确认添加</Button>
                  <Button type="button" disabled={busy} onClick={() => setExtra(null)}>取消</Button>
                </form>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => setExtra({ type: 'character', name: '', summary: '' })}>
                  补充角色或物件
                </Button>
              ))}
              {state.view.entities.length === 0 ? (
                <p className="blueprint-empty">蓝图里还没有角色与实体。</p>
              ) : (
                <div className="blueprint-rows">
                  {state.view.entities.map((entity) => (
                    <CharacterRow
                      key={entity.id}
                      entity={entity}
                      disabled={state.view.approved}
                      busy={busy}
                      onSave={saveEntity}
                    />
                  ))}
                </div>
              )}
            </BlueprintSection>

            <BlueprintSection
              title="世界观与设定"
              subtitle="Bible 中的规则、公理、背景与语气。"
              actions={<RegenerateButton block="世界观与设定" />}
            >
              {state.view.bibleEntries.length === 0 ? (
                <p className="blueprint-empty">蓝图里还没有世界观设定。</p>
              ) : (
                <div className="blueprint-rows">
                  {state.view.bibleEntries.map((entry) => (
                    <BibleRow
                      key={entry.id}
                      entry={entry}
                      disabled={state.view.approved}
                      busy={busy}
                      onSave={saveBibleEntry}
                    />
                  ))}
                </div>
              )}
            </BlueprintSection>

            <BlueprintSection
              title="关键剧情锚点"
              subtitle="必须发生的剧情需要你逐条批准；未批准不能开写。"
              actions={<RegenerateButton block="关键剧情锚点" />}
            >
              {state.view.anchors.length === 0 ? (
                <p className="blueprint-empty">蓝图里还没有关键剧情锚点。</p>
              ) : (
                <div className="anchor-list">
                  {state.view.anchors.map((anchor) => (
                    <AnchorRow
                      key={anchor.id}
                      anchor={anchor}
                      disabled={state.view.approved}
                      busy={busy}
                      onApprove={(anchorId) => {
                        void approveAnchor(anchorId)
                      }}
                      onSave={saveAnchor}
                    />
                  ))}
                </div>
              )}
            </BlueprintSection>

            <BlueprintSection
              title="卷/弧/章规划"
              subtitle="批准后，AI 会按这份规划继续写。"
              actions={<RegenerateButton block="卷/弧/章规划" />}
            >
              <PlanTree
                items={state.view.planItems}
                disabled={state.view.approved}
                busy={busy}
                onSave={savePlanItem}
                onAdd={addPlanItem}
                onDelete={deletePlanItem}
                onMove={movePlanItem}
                onReparent={reparentPlanItem}
              />
            </BlueprintSection>
          </div>
        </div>
      ) : null}
    </AppShell>
  )
}
