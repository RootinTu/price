import type { EventFlow, FlowDeck, FlowSlidePage, FlowStep } from '../store/types'

export function deckPlaybackId(deck: FlowDeck): string {
  return `deck:${deck.id}`
}

export function activeFlowStep(flow: EventFlow): FlowStep | null {
  const step = flow.steps.find((item) => item.id === flow.activeStepId)
  if (step) return step
  // 直接播放素材库 PPT 是一个临时播放位置，不向编排列表追加环节。
  const deck = flow.decks?.find((item) => deckPlaybackId(item) === flow.activeStepId)
  if (!deck) return null
  return {
    id: deckPlaybackId(deck), title: deck.name, kind: 'slides',
    slideAssetIds: deck.pages.map((page) => page.assetId), sourcePages: deck.pages,
    pptxAssetId: deck.pptxAssetId, nativePlayback: !!deck.pptxAssetId, prizeId: null,
  }
}

export function startIndexOf(step: FlowStep): number {
  return Math.max(0, Math.min(step.slideAssetIds.length - 1, step.startSlideIndex ?? 0))
}

/* ------------------------------------------------------------------ */
/* 选页：一个环节只放自己要用的那几页                                    */
/* ------------------------------------------------------------------ */

/** 把任意输入整理成来源页列表：去掉无效项、按 assetId 去重 */
export function normalizePages(input: unknown): FlowSlidePage[] {
  if (!Array.isArray(input)) return []
  const pages: FlowSlidePage[] = []
  const seen = new Set<string>()
  for (const raw of input as Array<Partial<FlowSlidePage> | null>) {
    if (!raw || typeof raw.assetId !== 'string' || !raw.assetId) continue
    if (seen.has(raw.assetId)) continue
    seen.add(raw.assetId)
    const deck = typeof raw.pptxAssetId === 'string' && raw.pptxAssetId ? raw.pptxAssetId : null
    const page = Number(raw.pptxPage)
    pages.push({
      assetId: raw.assetId,
      pptxAssetId: deck,
      pptxPage: Number.isFinite(page) && page >= 1 ? Math.floor(page) : null,
    })
  }
  return pages
}

/**
 * 环节的来源页清单。老数据没有 `sourcePages`，那时 `slideAssetIds` 就是整份 deck
 * 的顺序页，所以页码 = 下标 + 1 —— 与旧行为一致。
 */
export function sourcePagesOf(step: FlowStep): FlowSlidePage[] {
  if (Array.isArray(step.sourcePages) && step.sourcePages.length > 0) return step.sourcePages
  const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
  return step.slideAssetIds.map((assetId, index) => ({
    assetId,
    pptxAssetId: deck,
    pptxPage: deck ? index + 1 : null,
  }))
}

/**
 * 本环节唯一的原始 deck。
 * 混入多份 deck、或夹了图片页（没有 deck 页码）时返回 null —— 这时原生放映没法用，
 * 调用方应当退回静态图片播放。
 */
export function nativeDeckOf(step: FlowStep): string | null {
  const pages = sourcePagesOf(step)
  if (!pages.length) return null
  const decks = new Set<string>()
  for (const page of pages) {
    if (!page.pptxAssetId || !page.pptxPage) return null
    decks.add(page.pptxAssetId)
  }
  return decks.size === 1 ? [...decks][0] : null
}

/** 本环节第 slideIndex 屏 → 它在原始 deck 里的页码（原生放映 goto 用） */
export function nativePageOf(step: FlowStep, slideIndex: number): number {
  const assetId = step.slideAssetIds[slideIndex]
  if (!assetId) return slideIndex + 1
  return sourcePagesOf(step).find((page) => page.assetId === assetId)?.pptxPage ?? slideIndex + 1
}

/** 本环节选中的来源 PPTX 最小/最大页码，作为原生放映的可见范围。 */
export function nativeRangeOf(step: FlowStep): { start: number; end: number } {
  const pages = step.slideAssetIds.map((_, index) => nativePageOf(step, index))
  return { start: Math.min(...pages), end: Math.max(...pages) }
}

/** PowerPoint 报回来的 deck 页码 → 本环节第几屏；不在本次选页范围内返回 -1 */
export function selectionIndexOfDeckPage(step: FlowStep, deckPage: number): number {
  if (!Number.isFinite(deckPage) || deckPage < 1) return -1
  const sources = sourcePagesOf(step)
  return step.slideAssetIds.findIndex(
    (assetId) => sources.find((page) => page.assetId === assetId)?.pptxPage === deckPage,
  )
}

/** 已选页始终按来源清单的顺序排，勾选、追加之后顺序不会乱 */
export function reorderSelection(step: FlowStep, slideAssetIds: readonly string[]): string[] {
  const order = new Map(sourcePagesOf(step).map((page, index) => [page.assetId, index]))
  return [...slideAssetIds].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER),
  )
}

/** 翻页走到边界时自然进入相邻环节；不循环，避免误操作回到开场。 */
export function adjacentFlowPosition(flow: EventFlow, delta: -1 | 1): { id: string; slideIndex: number } | null {
  const current = activeFlowStep(flow)
  if (!current) return flow.steps.length ? { id: flow.steps[0].id, slideIndex: startIndexOf(flow.steps[0]) } : null
  if (current.kind === 'slides') {
    const nextSlide = flow.slideIndex + delta
    if (nextSlide >= 0 && nextSlide < current.slideAssetIds.length) {
      return { id: current.id, slideIndex: nextSlide }
    }
  }
  const currentIndex = flow.steps.findIndex((step) => step.id === current.id)
  if (currentIndex < 0) return null
  const index = currentIndex + delta
  const next = flow.steps[index]
  if (!next) return null
  return {
    id: next.id,
    slideIndex: delta < 0 && next.kind === 'slides' ? Math.max(0, next.slideAssetIds.length - 1) : startIndexOf(next),
  }
}

/* ------------------------------------------------------------------ */
/* 完整 PPT 任意页插入流程（自动拆分前后两段）与相邻同源段合并               */
/* ------------------------------------------------------------------ */

/** 去掉自动生成的页码区间后缀，避免多次拆分产生「第 1–12 页 · 第 1–5 页」套娃 */
export function baseSlideTitle(title: string): string {
  const cleaned = title.replace(/\s*·\s*(?:第\s*\d+(?:\s*[–-]\s*\d+)?\s*页|再次播放)\s*$/, '').trim()
  return cleaned || title.trim() || 'PPT 环节'
}

/** 按本段实际选中的页码区间生成清晰的环节标题 */
export function formatSlideRangeTitle(
  baseTitle: string,
  pages: readonly FlowSlidePage[],
  selectedIds: readonly string[],
): string {
  if (!selectedIds.length) return baseTitle
  const byId = new Map(pages.map((page, index) => [page.assetId, page.pptxPage ?? index + 1]))
  const nums = selectedIds.map((id, index) => byId.get(id) ?? index + 1)
  const first = nums[0]
  const last = nums[nums.length - 1]
  return nums.length === 1 || first === last
    ? `${baseTitle} · 第 ${first} 页`
    : `${baseTitle} · 第 ${first}–${last} 页`
}

/**
 * 在指定 PPT 环节的任意页位置插入一个新流程环节：
 * - `splitAtSelectedIndex <= 0`：插在该 PPT 环节之前，不拆分
 * - `splitAtSelectedIndex >= slideAssetIds.length`：插在该 PPT 环节之后，不拆分
 * - 中间位置：自动拆分为「前半段 PPT → 新插入流程 → 后半段 PPT」，
 *   前后两段共享同一份源 PPTX，原生 PowerPoint 放映继续复用原窗口。
 */
export function insertStepInSlideStep(
  flow: EventFlow,
  targetStepId: string,
  splitAtSelectedIndex: number,
  insertedStep: FlowStep,
  createId: () => string,
): { flow: EventFlow; focusStepId: string | null } {
  const targetIndex = flow.steps.findIndex((step) => step.id === targetStepId)
  if (targetIndex < 0) {
    return {
      flow: { ...flow, steps: [...flow.steps, insertedStep] },
      focusStepId: insertedStep.kind === 'slides' ? insertedStep.id : null,
    }
  }

  const target = flow.steps[targetIndex]
  const selected = target.slideAssetIds
  const pos = Math.max(0, Math.min(selected.length, Math.floor(splitAtSelectedIndex)))

  if (target.kind !== 'slides' || selected.length === 0 || pos === 0 || pos === selected.length) {
    const insertIndex = pos === 0 ? targetIndex : targetIndex + 1
    const steps = [...flow.steps]
    steps.splice(insertIndex, 0, insertedStep)
    return {
      flow: { ...flow, steps },
      focusStepId: pos === 0 ? target.id : (insertedStep.kind === 'slides' ? insertedStep.id : null),
    }
  }

  const beforeIds = selected.slice(0, pos)
  const afterIds = selected.slice(pos)
  const allSources = sourcePagesOf(target)
  const beforeIdSet = new Set(beforeIds)
  const afterIdSet = new Set(afterIds)
  const afterStartSourceIndex = allSources.findIndex((page) => page.assetId === afterIds[0])

  let beforeSources: FlowSlidePage[]
  let afterSources: FlowSlidePage[]
  if (
    afterStartSourceIndex > 0
    && beforeIds.every((id) => allSources.slice(0, afterStartSourceIndex).some((page) => page.assetId === id))
    && afterIds.every((id) => allSources.slice(afterStartSourceIndex).some((page) => page.assetId === id))
  ) {
    beforeSources = allSources.slice(0, afterStartSourceIndex)
    afterSources = allSources.slice(afterStartSourceIndex)
  } else {
    beforeSources = allSources.filter((page) => beforeIdSet.has(page.assetId))
    afterSources = allSources.filter((page) => afterIdSet.has(page.assetId))
  }

  const baseTitle = baseSlideTitle(target.title)
  const beforeStep: FlowStep = {
    ...target,
    title: formatSlideRangeTitle(baseTitle, beforeSources, beforeIds),
    slideAssetIds: beforeIds,
    sourcePages: beforeSources,
    startSlideIndex: Math.min(beforeIds.length - 1, Math.max(0, target.startSlideIndex ?? 0)),
  }
  const afterStep: FlowStep = {
    ...target,
    id: createId(),
    title: formatSlideRangeTitle(baseTitle, afterSources, afterIds),
    slideAssetIds: afterIds,
    sourcePages: afterSources,
    startSlideIndex: 0,
  }

  const steps = [...flow.steps]
  steps.splice(targetIndex, 1, beforeStep, insertedStep, afterStep)

  let activeStepId = flow.activeStepId
  let slideIndex = flow.slideIndex
  if (flow.activeStepId === target.id && flow.slideIndex >= pos) {
    activeStepId = afterStep.id
    slideIndex = flow.slideIndex - pos
  }

  return {
    flow: { ...flow, steps, activeStepId, slideIndex },
    focusStepId: afterStep.id,
  }
}

/** 在任意流程条目之前或之后直接插入一个新环节 */
export function insertStepAt(flow: EventFlow, index: number, insertedStep: FlowStep): EventFlow {
  const pos = Math.max(0, Math.min(flow.steps.length, Math.floor(index)))
  const steps = [...flow.steps]
  steps.splice(pos, 0, insertedStep)
  return { ...flow, steps }
}

/** 判断第 index 步与下一步是否来自同一份 PPT 且可无冲突合并 */
export function canMergeWithNextSlideStep(steps: readonly FlowStep[], index: number): boolean {
  const current = steps[index]
  const next = steps[index + 1]
  if (!current || !next || current.kind !== 'slides' || next.kind !== 'slides') return false
  const currentDeck = nativeDeckOf(current)
  const nextDeck = nativeDeckOf(next)
  if (!currentDeck || currentDeck !== nextDeck) return false
  const currentIds = new Set(current.slideAssetIds)
  return next.slideAssetIds.every((id) => !currentIds.has(id))
}

/** 把相邻的两段同源 PPT 环节重新合并为一个连续环节 */
export function mergeAdjacentSlideSteps(flow: EventFlow, index: number): EventFlow {
  if (!canMergeWithNextSlideStep(flow.steps, index)) return flow
  const current = flow.steps[index]
  const next = flow.steps[index + 1]

  const mergedSources = normalizePages([...sourcePagesOf(current), ...sourcePagesOf(next)])
  const mergedSelected = [...current.slideAssetIds, ...next.slideAssetIds]
  const baseTitle = baseSlideTitle(current.title)
  const mergedStep: FlowStep = {
    ...current,
    title: formatSlideRangeTitle(baseTitle, mergedSources, mergedSelected),
    slideAssetIds: mergedSelected,
    sourcePages: mergedSources,
    nativePlayback: current.nativePlayback || next.nativePlayback,
    startSlideIndex: Math.min(mergedSelected.length - 1, Math.max(0, current.startSlideIndex ?? 0)),
  }

  const steps = [...flow.steps]
  steps.splice(index, 2, mergedStep)

  let activeStepId = flow.activeStepId
  let slideIndex = flow.slideIndex
  if (flow.activeStepId === next.id) {
    activeStepId = current.id
    slideIndex = current.slideAssetIds.length + flow.slideIndex
  }

  return { ...flow, steps, activeStepId, slideIndex }
}
