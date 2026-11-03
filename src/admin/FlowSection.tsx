import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { removeAsset, saveAsset } from '../lib/assets'
import { controlPresentation, patchState, setDisplayTarget, uploadPresentation } from '../lib/api'
import { uid } from '../lib/random'
import { activeFlowStep, adjacentFlowPosition, deckPlaybackId, nativeDeckOf, nativePageOf, reorderSelection, selectionIndexOfDeckPage, sourcePagesOf, startIndexOf } from '../lib/flow'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'
import { FlowPageEditor } from './FlowPageEditor'
import type { FlowSlidePage, FlowStep } from '../store/types'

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

export function FlowSection() {
  const flow = useStore((s) => s.flow)
  const prizes = useStore((s) => s.prizes)
  const setFlow = useStore((s) => s.setFlow)
  const activateFlowStep = useStore((s) => s.activateFlowStep)
  const storageMode = useStorage((s) => s.mode)
  const phase = useLive((s) => s.snapshot.phase)
  const resetLive = useLive((s) => s.resetLive)
  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [cueBusy, setCueBusy] = useState(false)
  const [nativeRunning, setNativeRunning] = useState(false)
  const [nativeClick, setNativeClick] = useState<{ index: number; count: number } | null>(null)
  const [openPages, setOpenPages] = useState<string | null>(null)
  const [showReuse, setShowReuse] = useState(false)
  const [reuseDeckId, setReuseDeckId] = useState('')
  const [reuseMode, setReuseMode] = useState<'single' | 'range'>('single')
  const [reuseFrom, setReuseFrom] = useState(1)
  const [reuseTo, setReuseTo] = useState(1)
  const [reuseFinished, setReuseFinished] = useState(false)
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)
  const commandBusy = useRef(false)
  const active = activeFlowStep(flow)
  const activeIndex = flow.steps.findIndex((step) => step.id === flow.activeStepId)
  const reusableDecks = (flow.decks ?? []).filter((deck) => deck.pages.length > 0)
  const reuseDeck = reusableDecks.find((deck) => deck.id === reuseDeckId) ?? reusableDecks[0] ?? null
  const playerDeck = reusableDecks.find((deck) => deck.id === playerDeckId) ?? reusableDecks[0] ?? null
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

  const reusePresentation = () => {
    if (!reuseDeck || (reuseMode === 'single' && reuseFinished)) return
    const last = reuseDeck.pages.length
    const from = Math.max(1, Math.min(last, Math.floor(reuseFrom) || 1))
    const to = reuseMode === 'single' ? from : Math.max(1, Math.min(last, Math.floor(reuseTo) || last))
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const selected = reuseDeck.pages.slice(lo - 1, hi).map((page) => page.assetId)
    const title = lo === hi
      ? `${reuseDeck.name} · 第 ${lo} 页`
      : lo === 1 && hi === last ? `${reuseDeck.name} · 再次播放` : `${reuseDeck.name} · 第 ${lo}–${hi} 页`
    const step = newStep('slides', title, selected, null, reuseDeck.pptxAssetId, reuseDeck.pages)
    append(step)
    if (reuseMode === 'single') {
      // 连续排流程时保留面板和 PPT，只把页码推进一页；末页停住，避免误加重复环节。
      setReuseFrom(Math.min(last, from + 1))
      setReuseFinished(from === last)
    } else {
      setOpenPages(step.id)
      setShowReuse(false)
    }
  }

  const syncCue = async () => {
    if (storageMode !== 'json') return
    const state = useStore.getState()
    const saved = await patchState({ settings: { flow: state.flow, selectedPrizeId: state.selectedPrizeId, batch: state.batch } })
    if (!saved) throw new Error('大屏同步失败，请检查本地服务')
  }

  const activate = async (id: string | null, slideIndex = 0) => {
    if (phase === 'rolling') {
      toastError('请先停止当前抽奖，再切换流程')
      return
    }
    if (commandBusy.current) return
    commandBusy.current = true
    setCueBusy(true)
    try {
      const currentFlow = useStore.getState().flow
      const before = activeFlowStep(currentFlow)
      const next = activeFlowStep({ ...currentFlow, activeStepId: id })
      // 环节可能只取了 deck 里的几页，原生放映要按「原始页码」跳，不能按本环节的第几屏
      const beforeDeck = before?.nativePlayback ? nativeDeckOf(before) : null
      const nextDeck = next?.nativePlayback ? nativeDeckOf(next) : null
      if (phase === 'done') resetLive()
      activateFlowStep(id, slideIndex)
      await syncCue()
      if (beforeDeck && beforeDeck !== nextDeck && storageMode === 'json') {
        // 抽奖/幕间只收起放映，保留已打开的 PPT，回来时复用原窗口。
        await controlPresentation('pause', beforeDeck)
        setNativeRunning(false)
        setNativeClick(null)
      }
      if (next && nextDeck && storageMode === 'json') {
        // start 在已有放映上仅跳页；判断文件来源，不再按环节 ID 关闭重开。
        const status = await controlPresentation('start', nextDeck, nativePageOf(next, slideIndex))
        setNativeRunning(status.running)
        setNativeClick({ index: status.clickIndex ?? 0, count: status.clickCount ?? 0 })
      } else if (storageMode === 'json') {
        await setDisplayTarget(next?.kind === 'slides' || next?.kind === 'interlude' ? 'slides' : 'stage')
      }
    } catch (error) {
      setNativeRunning(false)
      setNativeClick(null)
      const fallback = activeFlowStep(useStore.getState().flow)
      if (storageMode === 'json' && (fallback?.kind === 'slides' || fallback?.kind === 'interlude')) {
        await setDisplayTarget('slides').catch(() => {})
      }
      toastError(error instanceof Error ? error.message : 'PPT 放映操作失败，请在流程编排检查放映状态')
    } finally {
      commandBusy.current = false
      setCueBusy(false)
    }
  }

  const changeStep = (delta: -1 | 1) => {
    const next = flow.steps[activeIndex + delta]
    if (next) void activate(next.id, startIndexOf(next))
  }

  const turnSlide = async (delta: -1 | 1) => {
    if (commandBusy.current) return
    const step = active
    const deck = step ? nativeDeckOf(step) : null
    if (step?.kind === 'slides' && deck && step.nativePlayback && storageMode === 'json') {
      commandBusy.current = true
      setCueBusy(true)
      try {
        const before = await controlPresentation('status', deck)
        if (!before.running) {
          setNativeRunning(false)
          setNativeClick(null)
          commandBusy.current = false
          await activate(step.id, flow.slideIndex)
          return
        }
        const selectedIndex = selectionIndexOfDeckPage(step, before.slide)
        const index = selectedIndex >= 0 ? selectedIndex : flow.slideIndex
        let status
        if (delta > 0 && (before.clickIndex ?? 0) < (before.clickCount ?? 0)) {
          status = await controlPresentation('next', deck)
        } else if (delta < 0 && (before.clickIndex ?? 0) > 0) {
          status = await controlPresentation('previous', deck)
        } else {
          const nextIndex = index + delta
          if (nextIndex < 0 || nextIndex >= step.slideAssetIds.length) {
            const next = activeIndex >= 0 ? flow.steps[activeIndex + delta] : null
            if (next) {
              commandBusy.current = false
              await activate(next.id, delta < 0 && next.kind === 'slides' ? Math.max(0, next.slideAssetIds.length - 1) : startIndexOf(next))
            } else if (delta > 0) {
              commandBusy.current = false
              await activate(null)
            }
            return
          }
          const sourcePage = nativePageOf(step, nextIndex)
          const adjacent = sourcePage === before.slide + delta
          status = await controlPresentation(adjacent ? (delta > 0 ? 'next' : 'previous') : 'goto', deck, sourcePage)
        }
        if (status.running) {
          setNativeRunning(true)
          setNativeClick({ index: status.clickIndex ?? 0, count: status.clickCount ?? 0 })
          // PowerPoint 报的是原始 deck 页码，翻译回本环节第几屏。
          if (status.slide > 0) {
            const index = selectionIndexOfDeckPage(step, status.slide)
            if (index >= 0 && index !== flow.slideIndex) {
              activateFlowStep(step.id, index)
              await syncCue()
            }
          }
        } else {
          setNativeRunning(false)
          setNativeClick(null)
          if (delta > 0) {
            const next = activeIndex >= 0 ? flow.steps[activeIndex + 1] : null
            if (next) {
              commandBusy.current = false
              await activate(next.id, startIndexOf(next))
            }
          }
        }
      } catch (error) {
        toastError(error instanceof Error ? error.message : 'PowerPoint 翻页失败')
      } finally {
        commandBusy.current = false
        setCueBusy(false)
      }
      return
    }
    const next = adjacentFlowPosition(flow, delta)
    if (next) await activate(next.id, next.slideIndex)
  }

  const nativeDeck = active ? nativeDeckOf(active) : null
  useEffect(() => {
    if (!active || !nativeDeck) return
    const deck = flow.decks?.find((item) => item.pptxAssetId === nativeDeck)
    if (deck) {
      setPlayerDeckId(deck.id)
      setPlayerPage(nativePageOf(active, flow.slideIndex))
    }
  }, [active?.id, nativeDeck, flow.slideIndex, flow.decks])

  useEffect(() => {
    const stepId = active?.id ?? null
    if (!stepId || !nativeDeck || !active?.nativePlayback || storageMode !== 'json') {
      setNativeRunning(false)
      setNativeClick(null)
      return
    }
    let cancelled = false
    const deck = nativeDeck
    const check = async () => {
      if (commandBusy.current) return
      try {
        const status = await controlPresentation('status', deck)
        if (cancelled) return
        setNativeRunning(status.running)
        setNativeClick(status.running ? { index: status.clickIndex ?? 0, count: status.clickCount ?? 0 } : null)
        const current = useStore.getState().flow
        if (status.running && status.slide > 0 && current.activeStepId === stepId) {
          const step = activeFlowStep(current)
          const index = step ? selectionIndexOfDeckPage(step, status.slide) : -1
          if (index >= 0 && index !== current.slideIndex) activateFlowStep(stepId, index)
        }
      } catch { if (!cancelled) { setNativeRunning(false); setNativeClick(null) } }
    }
    void check()
    const timer = setInterval(() => void check(), 1800)
    return () => { cancelled = true; clearInterval(timer) }
  }, [active?.id, active?.nativePlayback, nativeDeck, storageMode, activateFlowStep])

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
      append(newStep('slides', name, slideAssetIds, null, pptxAssetId, pages))
      addDeck(name, pptxAssetId, pages)
      toast(`已导入 ${slideAssetIds.length} 页幻灯片`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
    } finally {
      setBusy(false)
    }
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
      append(newStep('slides', sorted[0].name.replace(/\.[^.]+$/, ''), ids, null, null, pptxPages(ids, null)))
      toast(`已导入 ${ids.length} 页幻灯片`)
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
          按顺序放入 PPT、抽奖和幕间页。PPTX 默认使用本机 PowerPoint 原生放映，保留原文件动画和转场；
          大屏窗口会在放映后返回抽奖画面。投影屏幕请先在 PowerPoint 的“幻灯片放映”设置中选好。
          同一份 PPT 只打开一次，切换环节直接跳到对应页；抽奖时暂时收起放映，返回 PPT 时复用原窗口。
          抽奖大屏只显示抽奖，PPT 在 PowerPoint 中独立放映；切换环节会自动切换前后台。
          无需逐页排流程时，可在下方播控台直接选 PPT 和页码播放。
          每个 PPT 环节点「选页」可只留要用的那几页，使用播控台翻页到边界时进入相邻环节。
          需要逐页排流程时，点「复用已导入 PPT」：每次加入一页，页码自动递增，中间可随时插入抽奖环节。
        </p>
        <div className="flow-toolbar">
          <input ref={pptInput} type="file" accept=".pptx" hidden onChange={(e) => { void handlePptx(e.target.files?.[0]); e.target.value = '' }} />
          <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { void handleImages(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => pptInput.current?.click()}>
            {busy ? '导入中…' : '＋ 导入 PPTX'}
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => imageInput.current?.click()}>
            ＋ 导入幻灯片图片
          </button>
          <button type="button" className="btn btn-outline" disabled={busy || reusableDecks.length === 0} onClick={() => setShowReuse((open) => !open)}>
            ＋ 复用已导入 PPT
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => append(newStep('slides', 'PPT 环节', [], null, null, []))}>
            ＋ 空白 PPT 环节
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => append(newStep('lottery', '抽奖环节', [], prizes[0]?.id ?? null))}>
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
              <button type="button" className={`chip${reuseMode === 'range' ? ' on' : ''}`} aria-pressed={reuseMode === 'range'} onClick={() => { setReuseMode('range'); setReuseTo(reuseDeck.pages.length); setReuseFinished(false) }}>多页范围</button>
            </div>
            <label>{reuseMode === 'single' ? '播放第' : '从第'}
              <input type="number" min={1} max={reuseDeck.pages.length} step={1} value={reuseFrom} aria-label={reuseMode === 'single' ? '复用页码' : '复用起始页'} onChange={(e) => { setReuseFrom(Number(e.target.value) || 1); setReuseFinished(false) }} />
              {reuseMode === 'single' && '页'}
            </label>
            {reuseMode === 'range' && <label>到第
              <input type="number" min={1} max={reuseDeck.pages.length} value={reuseTo} aria-label="复用结束页" onChange={(e) => setReuseTo(Number(e.target.value) || 1)} />页
            </label>}
            <button type="submit" className="btn btn-primary btn-sm" disabled={reuseMode === 'single' && reuseFinished}>
              {reuseMode === 'range' ? '加入流程' : reuseFinished ? '已添加到最后一页' : `＋ 添加第 ${reuseFrom} 页`}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowReuse(false)}>收起</button>
            <p className="flow-reuse-hint" role="status">
              {reuseMode === 'range'
                ? '所选范围作为一个 PPT 环节，按顺序播放。'
                : reuseFinished ? '最后一页已加入流程。修改页码可再次添加指定页。' : '每次只添加一页，添加后自动选中下一页；可用回车连续添加。穿插抽奖后，继续从当前页添加。'}
            </p>
          </form>
        )}

        {flow.steps.length === 0 ? (
          <div className="flow-empty">还没有安排流程。先导入一份 PPT，或添加抽奖环节。</div>
        ) : (
          <ol className="flow-list">
            {flow.steps.map((step, index) => (
              <li key={step.id} className={`flow-item${step.id === flow.activeStepId ? ' active' : ''}`}>
                <span className="flow-number">{String(index + 1).padStart(2, '0')}</span>
                <span className="flow-kind">{step.kind === 'slides' ? 'PPT' : step.kind === 'lottery' ? '抽奖' : '幕间'}</span>
                <div className="flow-fields">
                  <input
                    aria-label={`第 ${index + 1} 步标题`}
                    value={step.title}
                    maxLength={40}
                    onChange={(e) => patchStep(step.id, { title: e.target.value })}
                  />
                  {step.kind === 'slides' && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenPages(openPages === step.id ? null : step.id)}>
                      选页 {step.slideAssetIds.length}/{sourcePagesOf(step).length}
                    </button>
                  )}
                  {step.kind === 'slides' && (
                    <small>上屏 {step.slideAssetIds.length} 页 · {step.pptxAssetId ? (step.nativePlayback && nativeDeckOf(step) ? 'PowerPoint 动画放映' : '静态图片播放') : '图片播放'}</small>
                  )}
                  {step.kind === 'slides' && (
                    <label className="flow-start-page">上屏从第
                      <select aria-label={`${step.title}上屏页码`} value={step.slideAssetIds.length ? startIndexOf(step) + 1 : ''} disabled={!step.slideAssetIds.length} onChange={(e) => patchStepState(step.id, { startSlideIndex: Number(e.target.value) - 1 })}>
                        {!step.slideAssetIds.length && <option value="">无页面</option>}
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
                    setFlow({ ...flow, steps: flow.steps.filter((item) => item.id !== step.id), activeStepId: flow.activeStepId === step.id ? null : flow.activeStepId })
                  }}>✕</button>
                </div>
                {step.kind === 'slides' && openPages === step.id && (
                  <FlowPageEditor
                    step={step}
                    decks={flow.decks ?? []}
                    onPatch={(patch) => patchStepState(step.id, patch)}
                    onImportPptx={(file) => void handleAppendPptx(step.id, file)}
                    onImportImages={(files) => void handleAppendImages(step.id, files)}
                    onClose={() => setOpenPages(null)}
                  />
                )}
              </li>
            ))}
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
            const index = playerDeck.pages.findIndex((page, position) => (page.pptxPage ?? position + 1) === playerPageValue)
            if (index >= 0) void activate(deckPlaybackId(playerDeck), index)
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
                ? `${active.nativePlayback ? `原 PPT 第 ${nativePageOf(active, flow.slideIndex)} 页 · ` : ''}${activeIndex < 0 ? '整份 PPT' : '本环节'} ${flow.slideIndex + 1} / ${active.slideAssetIds.length} 页${nativeRunning && nativeClick?.count ? ` · 动画 ${nativeClick.index}/${nativeClick.count}` : ''}`
                : active?.kind === 'lottery'
                  ? `抽奖 · ${prizes.find((p) => p.id === active.prizeId)?.name ?? '未选择奖项'}`
                  : active?.kind === 'interlude' ? '幕间画面' : '尚未开始流程'}
            </span>
          </div>
          <div className="flow-live-actions">
            <button type="button" className="btn btn-outline" disabled={phase === 'rolling' || cueBusy || activeIndex <= 0} onClick={() => changeStep(-1)}>← 上一环节</button>
            {active?.kind === 'slides' && (
              <>
                <label className="flow-page-picker">{active.nativePlayback ? '跳到原始第' : '跳到第'}
                  <select aria-label="选择幻灯片页码" value={flow.slideIndex + 1} disabled={cueBusy} onChange={(e) => {
                    const page = Number(e.target.value)
                    if (activeIndex >= 0) patchStepState(active.id, { startSlideIndex: page - 1 })
                    void activate(active.id, page - 1)
                  }}>
                    {active.slideAssetIds.map((_, index) => <option key={index} value={index + 1}>{active.nativePlayback ? nativePageOf(active, index) : index + 1}</option>)}
                  </select>页
                </label>
                <button type="button" className="btn btn-outline" disabled={cueBusy || (!active.nativePlayback && flow.slideIndex <= 0)} onClick={() => void turnSlide(-1)}>上一动画 / 页</button>
                <button type="button" className="btn btn-primary" disabled={cueBusy} onClick={() => void turnSlide(1)}>下一动画 / 页 →</button>
              </>
            )}
            <button type="button" className="btn btn-primary" disabled={phase === 'rolling' || cueBusy || (active ? activeIndex < 0 || !flow.steps[activeIndex + 1] : !flow.steps.length)} onClick={() => changeStep(1)}>{active ? '下一环节 →' : '开始流程 →'}</button>
            <button type="button" className="btn btn-ghost" disabled={phase === 'rolling' || cueBusy || !active} onClick={() => void activate(null)}>返回抽奖</button>
          </div>
        </div>
        <p className="hint">{active?.kind === 'slides' && active.nativePlayback ? (nativeRunning ? 'PowerPoint 正在原生放映：可用遥控器或方向键逐步播放动画，也可在此选页。' : '原生放映已收起，当前显示静态预览；点击“播放 / 跳到此页”或环节的“上屏”恢复。') : '图片播放可在大屏用 ← / → 翻页。'} 切换抽奖环节会自动选中奖项。</p>
      </Section>
      {flowEditor}
    </>
  )
}
