import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { removeAsset, saveAsset } from '../lib/assets'
import { controlPresentation, setDisplayTarget, uploadPresentation } from '../lib/api'
import { uid } from '../lib/random'
import {
  canMergeWithNextSlideStep,
  insertStepInSlideStep,
  mergeAdjacentSlideSteps,
  nativeDeckOf,
  nativePageOf,
  reorderSelection,
  sourcePagesOf,
  startIndexOf,
} from '../lib/flow'
import { useFlowController } from '../hooks/useFlowController'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'
import { FlowPageEditor, type InsertFlowDraft } from './FlowPageEditor'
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
  const [busy, setBusy] = useState(false)
  const [openPages, setOpenPages] = useState<string | null>(null)
  const [insertTargetStepId, setInsertTargetStepId] = useState<string | null>(null)
  const [showReuse, setShowReuse] = useState(false)
  const [reuseDeckId, setReuseDeckId] = useState('')
  const [reuseMode, setReuseMode] = useState<'single' | 'range'>('single')
  const [reuseFrom, setReuseFrom] = useState(1)
  const [reuseTo, setReuseTo] = useState(1)
  const [reuseFinished, setReuseFinished] = useState(false)
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)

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

  useEffect(() => {
    if (!active || !nativeDeck) return
    const deck = flow.decks?.find((item) => item.pptxAssetId === nativeDeck)
    if (deck) {
      setPlayerDeckId(deck.id)
      setPlayerPage(nativePageOf(active, flow.slideIndex))
    }
  }, [active?.id, nativeDeck, flow.slideIndex, flow.decks])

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
      const step = newStep('slides', name, slideAssetIds, null, pptxAssetId, pages)
      append(step)
      addDeck(name, pptxAssetId, pages)
      setOpenPages(step.id)
      setInsertTargetStepId(null)
      toast(`已导入完整 PPT（${slideAssetIds.length} 页），可点击任意页插入抽奖或幕间流程`)
    } catch (error) {
      toastError(error instanceof Error ? error.message : 'PPTX 导入失败')
    } finally {
      setBusy(false)
    }
  }

  /** 在指定 PPT 环节的任意页处插入流程：位于中间页时自动拆分为前后两段 PPT */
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
    const target = current.steps.find((item) => item.id === targetStepId)
    const didSplit = !!target && target.kind === 'slides' && splitAtSelectedIndex > 0 && splitAtSelectedIndex < target.slideAssetIds.length
    const { flow: nextFlow, focusStepId } = insertStepInSlideStep(current, targetStepId, splitAtSelectedIndex, inserted, uid)
    setFlow(nextFlow)
    setOpenPages(focusStepId)
    setInsertTargetStepId(null)
    toast(
      didSplit
        ? `已在第 ${splitAtSelectedIndex} 页后插入「${inserted.title}」，原 PPT 已自动拆分为两段`
        : `已插入「${inserted.title}」`,
    )
  }

  const handleMergeNext = (index: number) => {
    const current = useStore.getState().flow
    const merged = mergeAdjacentSlideSteps(current, index)
    if (merged === current) return
    setFlow(merged)
    const mergedStep = merged.steps[index]
    if (mergedStep && openPages === current.steps[index + 1]?.id) {
      setOpenPages(mergedStep.id)
    }
    toast('已合并相邻的两段同源 PPT')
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
          直接点击「＋ 导入完整 PPT 流程」导入整份年会文稿，再在任意幻灯片缩略图上点「＋ 此页后插流程」，
          即可自动把 PPT 拆成前后两段并插入抽奖、幕间或另一份 PPT。
          PPTX 默认使用本机 PowerPoint 原生放映，保留原文件动画和转场；同一份 PPT 拆分后的所有段落仍共用同一个放映窗口，
          翻到前段末页自动切入中间抽奖，抽完奖无缝续播后段下一页。
          投影屏幕请先在 PowerPoint 的“幻灯片放映”设置中选好；无需排流程时，也可在上方播控台直接选页播放。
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
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        const nextOpen = openPages === step.id ? null : step.id
                        setOpenPages(nextOpen)
                        if (nextOpen !== step.id) setInsertTargetStepId(null)
                      }}
                    >
                      选页 {step.slideAssetIds.length}/{sourcePagesOf(step).length}
                    </button>
                  )}
                  {step.kind === 'slides' && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy}
                      onClick={() => {
                        setOpenPages(step.id)
                        setInsertTargetStepId(step.id)
                      }}
                    >
                      ＋ 插流程
                    </button>
                  )}
                  {canMergeWithNextSlideStep(flow.steps, index) && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="与下一段同源 PPT 合并为一个连续环节"
                      onClick={() => handleMergeNext(index)}
                    >
                      合并下段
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
                    prizes={prizes}
                    busy={busy}
                    initialInsertOpen={insertTargetStepId === step.id}
                    onPatch={(patch) => patchStepState(step.id, patch)}
                    onInsertFlow={(pos, draft) => handleInsertFlowInStep(step.id, pos, draft)}
                    onImportPptx={(file) => void handleAppendPptx(step.id, file)}
                    onImportImages={(files) => void handleAppendImages(step.id, files)}
                    onClose={() => { setOpenPages(null); setInsertTargetStepId(null) }}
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
