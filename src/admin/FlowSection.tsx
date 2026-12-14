import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { removeAsset, saveAsset } from '../lib/assets'
import { controlPresentation, setDisplayTarget, uploadPresentation } from '../lib/api'
import { uid } from '../lib/random'
import {
  buildSingleSlideSteps,
  expandStepToSingleSlides,
  insertStepInSlideStep,
  insertStepsAt,
  nativeDeckOf,
  nativePageOf,
  reorderSelection,
  sourcePagesOf,
  startIndexOf,
} from '../lib/flow'
import { useFlowController } from '../hooks/useFlowController'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'
import { FlowPageEditor, type InsertFlowDraft } from './FlowPageEditor'
import type { FlowSlidePage, FlowStep, Prize } from '../store/types'

function pptxPages(assetIds: string[], pptxAssetId: string | null): FlowSlidePage[] {
  return assetIds.map((assetId, index) => ({
    assetId,
    pptxAssetId,
    pptxPage: pptxAssetId ? index + 1 : null,
  }))
}

function newStep(
  kind: FlowStep['kind'],
  title: string,
  slideAssetIds: string[] = [],
  prizeId: string | null = null,
  pptxAssetId: string | null = null,
  sourcePages?: FlowSlidePage[],
): FlowStep {
  return {
    id: uid(),
    kind,
    title,
    slideAssetIds,
    prizeId,
    pptxAssetId,
    nativePlayback: !!pptxAssetId,
    startSlideIndex: 0,
    sourcePages: sourcePages ?? pptxPages(slideAssetIds, pptxAssetId),
  }
}

/** 流程列表里的单页幻灯片迷你缩略图 */
function StepThumb({ assetId, alt }: { assetId: string; alt: string }) {
  const url = useAssetUrl(assetId)
  return url
    ? <img className="flow-step-thumb" src={url} alt={alt} loading="lazy" />
    : <span className="flow-step-thumb flow-step-thumb-empty" aria-hidden />
}

/** 优先挑选尚未安排进流程的奖项（从三等奖往特等奖逆序，贴合年会开奖顺序） */
function pickNextSuggestedPrize(prizes: readonly Prize[], steps: readonly FlowStep[]): Prize | null {
  if (!prizes.length) return null
  const used = new Set(steps.filter((s) => s.kind === 'lottery' && s.prizeId).map((s) => s.prizeId))
  for (let i = prizes.length - 1; i >= 0; i -= 1) {
    if (!used.has(prizes[i].id)) return prizes[i]
  }
  return prizes[prizes.length - 1] ?? prizes[0]
}

type InlineInsertKind = 'lottery' | 'interlude' | 'pptx' | 'reuse'

export function FlowSection() {
  const prizes = useStore((s) => s.prizes)
  const setFlow = useStore((s) => s.setFlow)
  const activateFlowStep = useStore((s) => s.activateFlowStep)
  const storageMode = useStorage((s) => s.mode)
  const phase = useLive((s) => s.snapshot.phase)
  const {
    flow,
    active,
    activeIndex,
    reusableDecks,
    nativeDeck,
    cueBusy,
    nativeRunning,
    nativeClick,
    setNativeRunning,
    setNativeClick,
    activate,
    changeStep,
    turnSlide,
    playDeckPage,
  } = useFlowController()

  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const inlinePptInput = useRef<HTMLInputElement>(null)

  const [busy, setBusy] = useState(false)
  const [openPages, setOpenPages] = useState<string | null>(null)
  const [showReuse, setShowReuse] = useState(false)
  const [reuseDeckId, setReuseDeckId] = useState('')
  const [reuseMode, setReuseMode] = useState<'single' | 'range'>('single')
  const [reuseFrom, setReuseFrom] = useState(1)
  const [reuseTo, setReuseTo] = useState(1)
  const [reuseFinished, setReuseFinished] = useState(false)
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)

  // 任意步骤行下方/上方的快捷插入状态
  const [insertAnchorId, setInsertAnchorId] = useState<string | null>(null)
  const [insertPlacement, setInsertPlacement] = useState<'after' | 'before'>('after')
  const [insertKind, setInsertKind] = useState<InlineInsertKind>('lottery')
  const [insertPrizeId, setInsertPrizeId] = useState('')
  const [insertTitle, setInsertTitle] = useState('抽奖环节')
  const [insertDeckId, setInsertDeckId] = useState('')
  const [insertDeckPage, setInsertDeckPage] = useState(1)

  const reuseDeck = reusableDecks.find((deck) => deck.id === reuseDeckId) ?? reusableDecks[0] ?? null
  const playerDeck = reusableDecks.find((deck) => deck.id === playerDeckId) ?? reusableDecks[0] ?? null
  const insertDeck = reusableDecks.find((deck) => deck.id === insertDeckId) ?? reusableDecks[0] ?? null
  const playerPageValue = playerDeck?.pages.some((page, index) => (page.pptxPage ?? index + 1) === playerPage)
    ? playerPage : playerDeck?.pages[0]?.pptxPage ?? 1

  const append = (step: FlowStep) => {
    const current = useStore.getState().flow
    setFlow({ ...current, steps: [...current.steps, step] })
    toast(`已加入「${step.title}」`)
  }

  /** 用最新的 store 数据改某一环节，避免连续操作时读到上一次渲染的旧 flow */
  const patchStepState = (id: string, patch: Partial<FlowStep>) => {
    const current = useStore.getState().flow
    setFlow({ ...current, steps: current.steps.map((step) => step.id === id ? { ...step, ...patch } : step) })
  }

  /** 记入素材库：同一份 deck 只留一份，之后再导入同名文件会覆盖旧的记录 */
  const addDeck = (name: string, pptxAssetId: string, pages: FlowSlidePage[]) => {
    const current = useStore.getState().flow
    const decks = [...(current.decks ?? []).filter((deck) => deck.pptxAssetId !== pptxAssetId), { id: uid(), name, pptxAssetId, pages }]
    setFlow({ ...current, decks })
  }

  /** 往已有环节里追加页（不新建环节）：来源清单与已选页同时加 */
  const appendPagesToStep = (stepId: string, pages: FlowSlidePage[], pptxAssetId?: string | null) => {
    const current = useStore.getState().flow
    setFlow({
      ...current,
      steps: current.steps.map((step) => {
        if (step.id !== stepId) return step
        const merged: FlowStep = {
          ...step,
          sourcePages: [...sourcePagesOf(step), ...pages],
          pptxAssetId: pptxAssetId ?? step.pptxAssetId,
        }
        return { ...merged, slideAssetIds: reorderSelection(merged, [...step.slideAssetIds, ...pages.map((page) => page.assetId)]) }
      }),
    })
  }

  const patchStep = (id: string, patch: Partial<FlowStep>) => {
    patchStepState(id, patch)
    if (id === flow.activeStepId && patch.prizeId) activateFlowStep(id, 0)
  }

  const moveStep = (index: number, delta: -1 | 1) => {
    const next = index + delta
    if (next < 0 || next >= flow.steps.length) return
    const steps = [...flow.steps]
    ;[steps[index], steps[next]] = [steps[next], steps[index]]
    setFlow({ ...flow, steps })
  }

  const openInlineInsert = (stepId: string) => {
    if (insertAnchorId === stepId) {
      setInsertAnchorId(null)
      return
    }
    const suggested = pickNextSuggestedPrize(prizes, useStore.getState().flow.steps)
    setInsertAnchorId(stepId)
    setInsertPlacement('after')
    setInsertKind('lottery')
    setInsertPrizeId(suggested?.id ?? '')
    setInsertTitle(suggested ? `抽奖 · ${suggested.name}` : '抽奖环节')
    setInsertDeckId(reusableDecks[0]?.id ?? '')
    setInsertDeckPage(1)
  }

  const switchInlineKind = (kind: InlineInsertKind) => {
    setInsertKind(kind)
    if (kind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? pickNextSuggestedPrize(prizes, useStore.getState().flow.steps)
      setInsertPrizeId(chosen?.id ?? '')
      setInsertTitle(chosen ? `抽奖 · ${chosen.name}` : '抽奖环节')
    } else if (kind === 'interlude') {
      setInsertTitle('接下来更精彩')
    } else if (kind === 'reuse') {
      setInsertDeckId((prev) => prev || reusableDecks[0]?.id || '')
    }
  }

  const submitInlineInsert = async (anchorIndex: number) => {
    const insertAt = insertPlacement === 'before' ? anchorIndex : anchorIndex + 1
    if (insertKind === 'pptx') {
      inlinePptInput.current?.click()
      return
    }
    if (insertKind === 'reuse') {
      if (!insertDeck) return
      const pageIdx = Math.max(0, Math.min(insertDeck.pages.length - 1, Math.floor(insertDeckPage) - 1))
      const page = insertDeck.pages[pageIdx]
      const [single] = buildSingleSlideSteps(insertDeck.name, [page], insertDeck.pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, insertAt, [single]))
      setInsertAnchorId(null)
      toast(`已插入「${single.title}」（复用同一份 PPT）`)
      return
    }

    const cleanTitle = insertTitle.trim()
    let step: FlowStep
    if (insertKind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? null
      step = newStep('lottery', cleanTitle || (chosen ? `抽奖 · ${chosen.name}` : '抽奖环节'), [], chosen?.id ?? null)
    } else {
      step = newStep('interlude', cleanTitle || '接下来更精彩')
    }
    const current = useStore.getState().flow
    setFlow(insertStepsAt(current, insertAt, [step]))
    setInsertAnchorId(null)
    toast(`已插入「${step.title}」`)
  }

  const handleInlinePptxInsert = async (anchorIndex: number, file: File | undefined) => {
    if (!file) return
    if (storageMode !== 'json') {
      toastError('PPTX 导入需要使用带本地服务的 Windows 应用；当前模式可导入幻灯片图片')
      return
    }
    const insertAt = insertPlacement === 'before' ? anchorIndex : anchorIndex + 1
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      const name = file.name.replace(/\.pptx$/i, '')
      addDeck(name, pptxAssetId, pages)
      const singleSteps = buildSingleSlideSteps(name, pages, pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, insertAt, singleSteps))
      setInsertAnchorId(null)
      toast(`已在指定位置插入「${name}」（共 ${singleSteps.length} 张单页）`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
    } finally {
      setBusy(false)
    }
  }

  const reusePresentation = () => {
    if (!reuseDeck || (reuseMode === 'single' && reuseFinished)) return
    const last = reuseDeck.pages.length
    const from = Math.max(1, Math.min(last, Math.floor(reuseFrom) || 1))
    const to = reuseMode === 'single' ? from : Math.max(1, Math.min(last, Math.floor(reuseTo) || last))
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const pickedPages = reuseDeck.pages.slice(lo - 1, hi)
    const stepsToAdd = buildSingleSlideSteps(reuseDeck.name, pickedPages, reuseDeck.pptxAssetId, uid, true)
    const current = useStore.getState().flow
    setFlow(insertStepsAt(current, current.steps.length, stepsToAdd))
    toast(
      stepsToAdd.length === 1
        ? `已加入「${stepsToAdd[0].title}」`
        : `已按单页加入「${reuseDeck.name}」第 ${lo}–${hi} 页（共 ${stepsToAdd.length} 张）`,
    )
    if (reuseMode === 'single') {
      setReuseFrom(Math.min(last, from + 1))
      setReuseFinished(from === last)
    } else {
      setShowReuse(false)
    }
  }

  useEffect(() => {
    if (!active || !nativeDeck) return
    const deck = flow.decks?.find((item) => item.pptxAssetId === nativeDeck)
    if (deck) {
      setPlayerDeckId(deck.id)
      setPlayerPage(nativePageOf(active, flow.slideIndex))
    }
  }, [active?.id, nativeDeck, flow.slideIndex, flow.decks])

  /** 直接导入完整 PPT 流程：自动切成一张一张的独立流程页，所有页共享同一份 PPT 原文件 */
  const handlePptx = async (file: File | undefined) => {
    if (!file) return
    if (storageMode !== 'json') {
      toastError('PPTX 导入需要使用带本地服务的 Windows 应用；当前模式可导入幻灯片图片')
      return
    }
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      const name = file.name.replace(/\.pptx$/i, '')
      addDeck(name, pptxAssetId, pages)
      const singleSteps = buildSingleSlideSteps(name, pages, pptxAssetId, uid, true)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, current.steps.length, singleSteps))
      setOpenPages(null)
      setInsertAnchorId(null)
      toast(`已导入完整 PPT「${name}」并切分为 ${singleSteps.length} 张单页，可在任意页下方直接插入抽奖或幕间`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
    } finally {
      setBusy(false)
    }
  }

  /** 兼容历史多页 PPT 环节内的拆分插入 */
  const handleInsertFlowInStep = async (targetStepId: string, splitAtSelectedIndex: number, draft: InsertFlowDraft) => {
    let inserted: FlowStep
    if (draft.kind === 'pptx') {
      if (storageMode !== 'json') {
        toastError('PPTX 导入需要使用带本地服务的 Windows 应用；当前模式可导入幻灯片图片')
        return
      }
      setBusy(true)
      try {
        const { slideAssetIds, pptxAssetId } = await uploadPresentation(draft.file)
        const pages = pptxPages(slideAssetIds, pptxAssetId)
        const name = draft.file.name.replace(/\.pptx$/i, '')
        inserted = newStep('slides', name, slideAssetIds, null, pptxAssetId, pages)
        addDeck(name, pptxAssetId, pages)
      } catch (error) {
        toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
        return
      } finally {
        setBusy(false)
      }
    } else if (draft.kind === 'lottery') {
      inserted = newStep('lottery', draft.title, [], draft.prizeId)
    } else if (draft.kind === 'interlude') {
      inserted = newStep('interlude', draft.title)
    } else {
      inserted = newStep('slides', draft.title, [], null, null, [])
    }

    const current = useStore.getState().flow
    const { flow: nextFlow, focusStepId } = insertStepInSlideStep(current, targetStepId, splitAtSelectedIndex, inserted, uid)
    setFlow(nextFlow)
    setOpenPages(focusStepId)
    toast(`已插入「${inserted.title}」`)
  }

  /** 第二轮想用同一份 PPT 的另外几页：往已有环节里追加，不再新建环节 */
  const handleAppendPptx = async (stepId: string, file: File) => {
    if (storageMode !== 'json') {
      toastError('PPTX 导入需要使用带本地服务的 Windows 应用；当前模式可导入幻灯片图片')
      return
    }
    setBusy(true)
    try {
      const { slideAssetIds, pptxAssetId } = await uploadPresentation(file)
      const pages = pptxPages(slideAssetIds, pptxAssetId)
      appendPagesToStep(stepId, pages, pptxAssetId)
      addDeck(file.name.replace(/\.pptx$/i, ''), pptxAssetId, pages)
      toast(`已追加 ${pages.length} 页到本环节`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
    } finally {
      setBusy(false)
    }
  }

  const handleAppendImages = async (stepId: string, files: File[]) => {
    if (!files.length) return
    setBusy(true)
    const saved: FlowSlidePage[] = []
    try {
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const file of sorted) {
        if (!file.type.startsWith('image/')) throw new Error(`${file.name} 不是图片`)
        const asset = await saveAsset(file)
        if (!asset) throw new Error(`${file.name} 保存失败`)
        saved.push({ assetId: asset.id, pptxAssetId: null, pptxPage: null })
      }
      appendPagesToStep(stepId, saved, null)
      toast(`已追加 ${saved.length} 页到本环节`)
    } catch (error) {
      await Promise.all(saved.map((page) => removeAsset(page.assetId)))
      toastError(error instanceof Error ? error.message : '图片导入失败')
    } finally {
      setBusy(false)
    }
  }

  /** 导入幻灯片图片同样按单张切分，方便在任意两张图片间插入抽奖 */
  const handleImages = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    const ids: string[] = []
    try {
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const file of sorted) {
        if (!file.type.startsWith('image/')) throw new Error(`${file.name} 不是图片`)
        const saved = await saveAsset(file)
        if (!saved) throw new Error(`${file.name} 保存失败`)
        ids.push(saved.id)
      }
      const pages = pptxPages(ids, null)
      const baseTitle = sorted[0].name.replace(/\.[^.]+$/, '')
      const singleSteps = buildSingleSlideSteps(baseTitle, pages, null, uid, false)
      const current = useStore.getState().flow
      setFlow(insertStepsAt(current, current.steps.length, singleSteps))
      toast(`已导入 ${singleSteps.length} 张单页幻灯片图片`)
    } catch (error) {
      await Promise.all(ids.map((id) => removeAsset(id)))
      toastError(error instanceof Error ? error.message : '图片导入失败')
    } finally {
      setBusy(false)
    }
  }

  const flowEditor = (
    <Section title="现场流程" sub="RUN OF SHOW">
      <p className="flow-help">
        点击「＋ 导入完整 PPT 流程」会自动把整份文稿切分成一张一张的独立流程页（带缩略图），
        点任意一行右侧的「＋ 插入」即可在两张 PPT 之间直接穿插抽奖、幕间或另一份 PPT。
        来自同一份 PPTX 的所有单页始终共用同一个 PowerPoint 放映窗口：相邻单页自动连播并保留原文件动画与转场，
        进入中间抽奖时放映暂停留在后台、抽完切回下一页直接续播，绝不重复打开 PPT。
      </p>
      <div className="flow-toolbar">
        <input ref={pptInput} type="file" accept=".pptx" hidden onChange={(e) => { void handlePptx(e.target.files?.[0]); e.target.value = '' }} />
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { void handleImages(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => pptInput.current?.click()}>
          {busy ? '导入中…' : '＋ 导入完整 PPT 流程'}
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => imageInput.current?.click()}>
          ＋ 导入幻灯片图片
        </button>
        <button type="button" className="btn btn-outline" disabled={busy || reusableDecks.length === 0} onClick={() => setShowReuse((open) => !open)}>
          ＋ 复用已导入 PPT
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => {
          const suggested = pickNextSuggestedPrize(prizes, useStore.getState().flow.steps)
          append(newStep('lottery', suggested ? `抽奖 · ${suggested.name}` : '抽奖环节', [], suggested?.id ?? null))
        }}>
          ＋ 抽奖环节
        </button>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => append(newStep('interlude', '接下来更精彩'))}>
          ＋ 幕间页
        </button>
      </div>

      {showReuse && reuseDeck && (
        <form className="flow-reuse" onSubmit={(e) => { e.preventDefault(); reusePresentation() }}>
          <label>已有 PPT
            <select aria-label="选择要复用的 PPT" value={reuseDeck.id} onChange={(e) => {
              setReuseDeckId(e.target.value)
              setReuseFrom(1)
              setReuseTo(reusableDecks.find((deck) => deck.id === e.target.value)?.pages.length ?? 1)
              setReuseFinished(false)
            }}>
              {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 页）</option>)}
            </select>
          </label>
          <div className="flow-reuse-modes" role="group" aria-label="PPT 复用方式">
            <button type="button" className={`chip${reuseMode === 'single' ? ' on' : ''}`} aria-pressed={reuseMode === 'single'} onClick={() => { setReuseMode('single'); setReuseFinished(false) }}>单页连续添加</button>
            <button type="button" className={`chip${reuseMode === 'range' ? ' on' : ''}`} aria-pressed={reuseMode === 'range'} onClick={() => { setReuseMode('range'); setReuseTo(reuseDeck.pages.length); setReuseFinished(false) }}>多页范围（切单页）</button>
          </div>
          <label>{reuseMode === 'single' ? '播放第' : '从第'}
            <input type="number" min={1} max={reuseDeck.pages.length} step={1} value={reuseFrom} aria-label={reuseMode === 'single' ? '复用页码' : '复用起始页'} onChange={(e) => { setReuseFrom(Number(e.target.value) || 1); setReuseFinished(false) }} />
            {reuseMode === 'single' && '页'}
          </label>
          {reuseMode === 'range' && <label>到第
            <input type="number" min={1} max={reuseDeck.pages.length} value={reuseTo} aria-label="复用结束页" onChange={(e) => setReuseTo(Number(e.target.value) || 1)} />页
          </label>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={reuseMode === 'single' && reuseFinished}>
            {reuseMode === 'range' ? '按单页加入流程' : reuseFinished ? '已添加到最后一页' : `＋ 添加第 ${reuseFrom} 页`}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowReuse(false)}>收起</button>
          <p className="flow-reuse-hint" role="status">
            {reuseMode === 'range'
              ? '所选范围内的每一页都会作为独立单页加入流程，且复用同一份源 PPT 文件。'
              : reuseFinished ? '最后一页已加入流程。修改页码可再次添加指定页。' : '每次只添加一页，添加后自动选中下一页；可用回车连续添加。'}
          </p>
        </form>
      )}

      {flow.steps.length === 0 ? (
        <div className="flow-empty">还没有安排流程。先点击「＋ 导入完整 PPT 流程」，或添加抽奖环节。</div>
      ) : (
        <ol className="flow-list">
          {flow.steps.map((step, index) => {
            const isSingleSlide = step.kind === 'slides' && step.slideAssetIds.length === 1
            const isMultiSlide = step.kind === 'slides' && step.slideAssetIds.length > 1
            const origPage = isSingleSlide && step.pptxAssetId ? nativePageOf(step, 0) : null
            const isInsertOpen = insertAnchorId === step.id
            return (
              <li
                key={step.id}
                className={`flow-item${step.id === flow.activeStepId ? ' active' : ''}${step.kind === 'lottery' ? ' kind-lottery' : ''}${step.kind === 'interlude' ? ' kind-interlude' : ''}`}
              >
                <span className="flow-number">{String(index + 1).padStart(2, '0')}</span>
                <span className={`flow-kind kind-${step.kind}`}>
                  {step.kind === 'slides' ? (origPage ? `P${origPage}` : 'PPT') : step.kind === 'lottery' ? '抽奖' : '幕间'}
                </span>
                <div className="flow-fields">
                  {isSingleSlide && (
                    <StepThumb assetId={step.slideAssetIds[0]} alt={step.title || `第 ${index + 1} 步`} />
                  )}
                  <input
                    aria-label={`第 ${index + 1} 步标题`}
                    value={step.title}
                    maxLength={40}
                    onChange={(e) => patchStep(step.id, { title: e.target.value })}
                  />
                  {step.kind === 'slides' && !isSingleSlide && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenPages(openPages === step.id ? null : step.id)}>
                      选页 {step.slideAssetIds.length}/{sourcePagesOf(step).length}
                    </button>
                  )}
                  {isMultiSlide && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      title="把这一多页 PPT 环节展开为一张一张的独立流程页"
                      onClick={() => {
                        const current = useStore.getState().flow
                        setFlow(expandStepToSingleSlides(current, step.id, uid))
                        if (openPages === step.id) setOpenPages(null)
                        toast(`已拆分为 ${step.slideAssetIds.length} 张单页流程`)
                      }}
                    >
                      拆成单页
                    </button>
                  )}
                  {isMultiSlide && (
                    <label className="flow-start-page">上屏从第
                      <select aria-label={`${step.title}上屏页码`} value={startIndexOf(step) + 1} onChange={(e) => patchStepState(step.id, { startSlideIndex: Number(e.target.value) - 1 })}>
                        {step.slideAssetIds.map((_, page) => <option key={page} value={page + 1}>{page + 1}</option>)}
                      </select>页
                    </label>
                  )}
                  {step.kind === 'slides' && step.pptxAssetId && (
                    nativeDeckOf(step)
                      ? (
                        <label className="flow-mode">
                          <input type="checkbox" checked={!!step.nativePlayback} onChange={(e) => {
                            const enabled = e.target.checked
                            const deck = nativeDeckOf(step)
                            if (!deck) return
                            patchStep(step.id, { nativePlayback: enabled })
                            if (step.id === flow.activeStepId && storageMode === 'json') {
                              void (async () => {
                                try {
                                  if (enabled) {
                                    await controlPresentation('start', deck, nativePageOf(step, flow.slideIndex))
                                    setNativeRunning(true)
                                  } else {
                                    await controlPresentation('pause', deck)
                                    await setDisplayTarget('slides')
                                    setNativeRunning(false)
                                    setNativeClick(null)
                                  }
                                } catch (error) { toastError(error instanceof Error ? error.message : '放映模式切换失败') }
                              })()
                            }
                          }} /> 保留动画
                        </label>
                      )
                      : <small title="本环节混了多份来源或图片页，原生放映无法定位页码">多来源 · 静态播放</small>
                  )}
                  {step.kind === 'lottery' && (
                    <select value={step.prizeId ?? ''} onChange={(e) => patchStep(step.id, { prizeId: e.target.value })} aria-label={`${step.title}的奖项`}>
                      <option value="">选择奖项</option>
                      {prizes.map((prize) => <option key={prize.id} value={prize.id}>{prize.name}</option>)}
                    </select>
                  )}
                </div>
                <div className="flow-item-actions">
                  <button
                    type="button"
                    className={`btn btn-sm ${isInsertOpen ? 'btn-primary' : 'btn-outline'}`}
                    disabled={busy}
                    onClick={() => openInlineInsert(step.id)}
                  >
                    {isInsertOpen ? '收起' : '＋ 插入'}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={phase === 'rolling' || cueBusy || (step.kind === 'slides' && !step.slideAssetIds.length)} onClick={() => void activate(step.id, startIndexOf(step))}>上屏</button>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`上移${step.title}`} disabled={index === 0} onClick={() => moveStep(index, -1)}>↑</button>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`下移${step.title}`} disabled={index === flow.steps.length - 1} onClick={() => moveStep(index, 1)}>↓</button>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`删除${step.title}`} disabled={cueBusy || (phase === 'rolling' && step.id === flow.activeStepId)} onClick={() => {
                    const deck = nativeDeckOf(step) ?? step.pptxAssetId
                    if (step.id === flow.activeStepId && deck && step.nativePlayback) {
                      void controlPresentation('pause', deck).catch(() => {})
                    }
                    if (step.id === flow.activeStepId && storageMode === 'json') void setDisplayTarget('stage').catch(() => {})
                    if (step.id === openPages) setOpenPages(null)
                    if (step.id === insertAnchorId) setInsertAnchorId(null)
                    setFlow({ ...flow, steps: flow.steps.filter((item) => item.id !== step.id), activeStepId: flow.activeStepId === step.id ? null : flow.activeStepId })
                  }}>✕</button>
                </div>

                {isInsertOpen && (
                  <form
                    className="flow-insert-bar flow-inline-insert"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void submitInlineInsert(index)
                    }}
                  >
                    <input
                      ref={inlinePptInput}
                      type="file"
                      accept=".pptx"
                      hidden
                      onChange={(e) => {
                        void handleInlinePptxInsert(index, e.target.files?.[0])
                        e.target.value = ''
                      }}
                    />
                    <div className="flow-reuse-modes" role="group" aria-label="插入位置">
                      <button type="button" className={`chip${insertPlacement === 'after' ? ' on' : ''}`} aria-pressed={insertPlacement === 'after'} onClick={() => setInsertPlacement('after')}>
                        插在第 {index + 1} 步下方
                      </button>
                      <button type="button" className={`chip${insertPlacement === 'before' ? ' on' : ''}`} aria-pressed={insertPlacement === 'before'} onClick={() => setInsertPlacement('before')}>
                        插在第 {index + 1} 步上方
                      </button>
                    </div>
                    <div className="flow-reuse-modes" role="group" aria-label="插入流程类型">
                      <button type="button" className={`chip${insertKind === 'lottery' ? ' on' : ''}`} aria-pressed={insertKind === 'lottery'} onClick={() => switchInlineKind('lottery')}>抽奖环节</button>
                      <button type="button" className={`chip${insertKind === 'interlude' ? ' on' : ''}`} aria-pressed={insertKind === 'interlude'} onClick={() => switchInlineKind('interlude')}>幕间页</button>
                      <button type="button" className={`chip${insertKind === 'pptx' ? ' on' : ''}`} aria-pressed={insertKind === 'pptx'} onClick={() => switchInlineKind('pptx')}>导入新 PPT</button>
                      {reusableDecks.length > 0 && (
                        <button type="button" className={`chip${insertKind === 'reuse' ? ' on' : ''}`} aria-pressed={insertKind === 'reuse'} onClick={() => switchInlineKind('reuse')}>复用 PPT 单页</button>
                      )}
                    </div>
                    {insertKind === 'lottery' && (
                      <label>奖项
                        <select
                          aria-label="插入抽奖的奖项"
                          value={insertPrizeId}
                          disabled={busy}
                          onChange={(e) => {
                            const nextId = e.target.value
                            setInsertPrizeId(nextId)
                            const prize = prizes.find((p) => p.id === nextId)
                            if (prize) setInsertTitle(`抽奖 · ${prize.name}`)
                          }}
                        >
                          <option value="">暂不指定</option>
                          {prizes.map((prize) => <option key={prize.id} value={prize.id}>{prize.name}（{prize.maxDraw} 名）</option>)}
                        </select>
                      </label>
                    )}
                    {insertKind === 'reuse' && insertDeck && (
                      <>
                        <label>PPT
                          <select
                            aria-label="复用已有 PPT"
                            value={insertDeck.id}
                            onChange={(e) => {
                              setInsertDeckId(e.target.value)
                              setInsertDeckPage(1)
                            }}
                          >
                            {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 页）</option>)}
                          </select>
                        </label>
                        <label>第
                          <input
                            type="number"
                            className="flow-insert-page-num"
                            min={1}
                            max={insertDeck.pages.length}
                            value={insertDeckPage}
                            aria-label="复用 PPT 页码"
                            onChange={(e) => setInsertDeckPage(Number(e.target.value) || 1)}
                          />页
                        </label>
                      </>
                    )}
                    {(insertKind === 'lottery' || insertKind === 'interlude') && (
                      <label>标题
                        <input
                          className="flow-insert-title"
                          aria-label="插入环节标题"
                          value={insertTitle}
                          maxLength={40}
                          disabled={busy}
                          onChange={(e) => setInsertTitle(e.target.value)}
                        />
                      </label>
                    )}
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                      {busy ? '处理中…' : insertKind === 'pptx' ? '选择 PPTX 并插入' : '确认插入'}
                    </button>
                  </form>
                )}

                {step.kind === 'slides' && !isSingleSlide && openPages === step.id && (
                  <FlowPageEditor
                    step={step}
                    decks={flow.decks ?? []}
                    prizes={prizes}
                    busy={busy}
                    onPatch={(patch) => patchStepState(step.id, patch)}
                    onInsertFlow={(pos, draft) => handleInsertFlowInStep(step.id, pos, draft)}
                    onImportPptx={(file) => void handleAppendPptx(step.id, file)}
                    onImportImages={(files) => void handleAppendImages(step.id, files)}
                    onClose={() => setOpenPages(null)}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )

  return (
    <>
      <Section title="播控台" sub="LIVE CUE">
        {playerDeck && (
          <form className="flow-reuse flow-direct-player" onSubmit={(e) => {
            e.preventDefault()
            playDeckPage(playerDeck, playerPageValue)
          }}>
            <label>直接播放 PPT
              <select aria-label="直接播放的 PPT" value={playerDeck.id} disabled={cueBusy} onChange={(e) => { setPlayerDeckId(e.target.value); setPlayerPage(1) }}>
                {reusableDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 页）</option>)}
              </select>
            </label>
            <label>原始第
              <select className="flow-direct-page" aria-label="直接播放原始页码" value={playerPageValue} disabled={cueBusy} onChange={(e) => setPlayerPage(Number(e.target.value))}>
                {playerDeck.pages.map((page, index) => <option key={page.assetId} value={page.pptxPage ?? index + 1}>{page.pptxPage ?? index + 1}</option>)}
              </select>页
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={phase === 'rolling' || cueBusy}>播放 / 跳到此页</button>
            <p className="flow-reuse-hint">直接控制整份已导入 PPT，不新增流程环节。打开一次后，可在同一窗口自由跳页，动画继续由 PowerPoint 播放。</p>
          </form>
        )}
        <div className="flow-live">
          <div>
            <small>当前大屏</small>
            <strong>{active ? active.title : '原抽奖大屏'}</strong>
            <span>
              {active?.kind === 'slides'
                ? `${active.nativePlayback ? `原 PPT 第 ${nativePageOf(active, flow.slideIndex)} 页` : ''}${active.slideAssetIds.length > 1 ? `${active.nativePlayback ? ' · ' : ''}${activeIndex < 0 ? '整份 PPT' : '本环节'} ${flow.slideIndex + 1} / ${active.slideAssetIds.length} 页` : (active.nativePlayback ? '' : '单页图片')}${nativeRunning && nativeClick?.count ? ` · 动画 ${nativeClick.index}/${nativeClick.count}` : ''}`
                : active?.kind === 'lottery'
                  ? `抽奖 · ${prizes.find((p) => p.id === active.prizeId)?.name ?? '未选择奖项'}`
                  : active?.kind === 'interlude' ? '幕间画面' : '尚未开始流程'}
            </span>
          </div>
          <div className="flow-live-actions">
            <button type="button" className="btn btn-outline" disabled={phase === 'rolling' || cueBusy || activeIndex <= 0} onClick={() => changeStep(-1)}>← 上一环节</button>
            {active?.kind === 'slides' && (
              <>
                {active.slideAssetIds.length > 1 && (
                  <label className="flow-page-picker">{active.nativePlayback ? '跳到原始第' : '跳到第'}
                    <select aria-label="选择幻灯片页码" value={flow.slideIndex + 1} disabled={cueBusy} onChange={(e) => {
                      const page = Number(e.target.value)
                      if (activeIndex >= 0) patchStepState(active.id, { startSlideIndex: page - 1 })
                      void activate(active.id, page - 1)
                    }}>
                      {active.slideAssetIds.map((_, index) => <option key={index} value={index + 1}>{active.nativePlayback ? nativePageOf(active, index) : index + 1}</option>)}
                    </select>页
                  </label>
                )}
                <button type="button" className="btn btn-outline" disabled={cueBusy || (!active.nativePlayback && flow.slideIndex <= 0 && activeIndex <= 0)} onClick={() => void turnSlide(-1)}>上一动画 / 页</button>
                <button type="button" className="btn btn-primary" disabled={cueBusy} onClick={() => void turnSlide(1)}>下一动画 / 页 →</button>
              </>
            )}
            <button type="button" className="btn btn-primary" disabled={phase === 'rolling' || cueBusy || (active ? activeIndex < 0 || !flow.steps[activeIndex + 1] : !flow.steps.length)} onClick={() => changeStep(1)}>{active ? '下一环节 →' : '开始流程 →'}</button>
            <button type="button" className="btn btn-ghost" disabled={phase === 'rolling' || cueBusy || !active} onClick={() => void activate(null)}>返回抽奖</button>
          </div>
        </div>
        <p className="hint">{active?.kind === 'slides' && active.nativePlayback ? (nativeRunning ? 'PowerPoint 正在原生放映：可用遥控器或方向键逐步播放动画，同源单页间连续翻页不会重开窗口。' : '原生放映已收起，当前显示静态预览；点击“播放 / 跳到此页”或环节的“上屏”恢复。') : '图片播放可在大屏用 ← / → 翻页。'} 切换抽奖环节会自动选中奖项。</p>
      </Section>
      {flowEditor}
    </>
  )
}
