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
