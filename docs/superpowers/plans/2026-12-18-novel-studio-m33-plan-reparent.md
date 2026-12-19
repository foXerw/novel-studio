# Novel Studio M33 — Move Plan Nodes Across Parents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors move an arc or chapter node under a different valid parent (another volume, or a volume/arc for chapters) before chapters are materialized, renumbering the old siblings densely and appending the moved node to the end of its new sibling group.

**Architecture:** No schema migration (`project.db` v9, `library.db` v5), no new dependencies; IPC 99 → 100. Core adds channel `blueprint:reparentPlanItem` (`{ id: string; parentId: string | null }` → `BlueprintView`). `BlueprintRepository.reparentPlanItem(id, parentId)` first runs the materialization lock guard; missing node → `NOT_FOUND('规划项不存在')`; moving to the current parent is a no-op; missing target parent → `NOT_FOUND('父规划项不存在')`; the existing hierarchy rule (`isValidPlanChild(parentLevel, node.level)` — root→volume, volume→arc|chapter, arc→chapter, chapter→none) is enforced → `INVALID_INPUT('规划层级无效')`; moving a node under itself or one of its descendants → `INVALID_INPUT('不能移动到自身或子节点下')`; otherwise one transaction moves the row to `(parentId, max target sibling order + 1, updatedAt = now)` and renumbers the remaining old siblings densely `0..n-1`. Handler uses a strict Zod schema (`id` non-empty, `parentId` non-empty or null). UI `PlanTree` shows a `移动` button (`aria-label` `移动规划：<title>`) only for arc/chapter nodes with at least one valid alternative parent (volumes other than the current parent for arcs; volumes/arcs other than the current parent for chapters, listed in plan-tree order), opening an inline `移动规划` form with a `新的父节点` select (placeholder `请选择新的父节点`); empty selection shows local error `请选择新的父节点` without calling the API; `保存` calls `onReparent(item.id, parentId)`; Escape cancels; failures keep the form open and `BlueprintPage` shows `移动规划失败：…`; approved blueprints keep every action disabled.

**Spec:** README M32 deferral “跨父节点移动/拖拽排序”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v9 / `library.db` v5 unchanged; IPC 99 → 100.
- Core: `IpcChannels.blueprintReparentPlanItem = 'blueprint:reparentPlanItem'`; contract `[{ id: string; parentId: string | null }, BlueprintView]`; channel counts in `core/src/ipc.test.ts` and `server/src/ipc/handlers.test.ts` 99 → 100.
- Repository: rules/errors above; no-op when `parentId === node.parentId` (returns current view without writes); cycle check walks ancestor chain defensively (tested via a deliberately malformed cycle in fixture data); moved node keeps level/status/beats/title; old siblings renumbered dense; new order = max target sibling order + 1 (0 when none).
- Handler: strict schema (malformed → `INVALID_INPUT('输入参数无效')`), project-scoped (`NO_ACTIVE_PROJECT`).
- UI: `PlanTree` `onReparent?(itemId, parentId): Promise<boolean>`; candidate computation in tree DFS order excluding self and current parent, only valid levels (arc → volume; chapter → volume|arc); form heading `移动规划`, select label `新的父节点`, placeholder option `请选择新的父节点`, local error `请选择新的父节点`, buttons `保存`/`取消`, Escape cancels; `BlueprintPage.reparentPlanItem` with pending key `plan-reparent:<id>` and error `移动规划失败：…`.
- Tests: core channel count; repository (+8: chapter to other volume, arc to other volume / chapter under arc, hierarchy invalid root/volume/chapter cases, missing node/parent, same-parent no-op, self/descendant cycle, lock guard, dense renumbering & target append order); handler (+1 happy/invalid/errors/no active project + channel count); UI `api.test.ts` +1, `BlueprintPage.test.tsx` (+3: reparent chapter flow with validation & DOM move, candidate options for chapter vs arc, failure alert + Escape cancel); `mockApi.ts` default & overrides type.
- Docs: README stage M33, intro, smoke step 59 (quit renumbered 60), `## M33 范围与限制`, M32 deferral annotation, 设计与技术栈 M1–M33; data-model §4.40 and §4.39 annotation; closeout.

## Tasks
1. Core channel/contract + tests; commit.
2. Repository + handler + tests; commit.
3. UI api/mock/PlanTree/BlueprintPage/tests; commit.
4. Docs/closeout, full gates, merge, push.
