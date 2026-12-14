import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { controlPresentation, patchState, setDisplayTarget } from '../lib/api'
import {
  activeFlowStep,
  adjacentFlowPosition,
  deckPlaybackId,
  findAdjacentSameDeckStep,
  nativeDeckOf,
  nativePageOf,
  selectionIndexOfDeckPage,
  startIndexOf,
} from '../lib/flow'
import { toastError } from '../components/Toast'
import type { FlowDeck } from '../store/types'

/**
 * 现场流程播控 Hook：供电脑端「流程编排」与手机端「遥控器」共用同一套
 * 环节切换、PowerPoint 原生动画翻页、图片幻灯片/幕间切屏与状态同步逻辑。
 */
export function useFlowController() {
  const flow = useStore((s) => s.flow)
  const activateFlowStep = useStore((s) => s.activateFlowStep)
  const storageMode = useStorage((s) => s.mode)
  const phase = useLive((s) => s.snapshot.phase)
  const resetLive = useLive((s) => s.resetLive)

  const [cueBusy, setCueBusy] = useState(false)
  const [nativeRunning, setNativeRunning] = useState(false)
  const [nativeClick, setNativeClick] = useState<{ index: number; count: number } | null>(null)
  const commandBusy = useRef(false)

  const active = activeFlowStep(flow)
  const activeIndex = flow.steps.findIndex((step) => step.id === flow.activeStepId)
  const reusableDecks = (flow.decks ?? []).filter((deck) => deck.pages.length > 0)
  const nativeDeck = active ? nativeDeckOf(active) : null

  const syncCue = async () => {
    if (storageMode !== 'json') return
    const state = useStore.getState()
    const saved = await patchState({
      settings: { flow: state.flow, selectedPrizeId: state.selectedPrizeId, batch: state.batch },
    })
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
              const targetSlideIndex = delta < 0 && next.kind === 'slides'
                ? Math.max(0, next.slideAssetIds.length - 1)
                : startIndexOf(next)
              const nextDeck = next.kind === 'slides' && next.nativePlayback ? nativeDeckOf(next) : null
              if (nextDeck && nextDeck === deck) {
                // 相邻环节来自同一份 PPT：直接在已有放映窗口内跳到目标页，不重开文稿、不吞键且保留原生动画。
                const targetPage = nativePageOf(next, targetSlideIndex)
                status = await controlPresentation('goto', deck, targetPage)
                activateFlowStep(next.id, targetSlideIndex)
                await syncCue()
                if (status.running) {
                  setNativeRunning(true)
                  setNativeClick({ index: status.clickIndex ?? 0, count: status.clickCount ?? 0 })
                } else {
                  setNativeRunning(false)
                  setNativeClick(null)
                }
                return
              }
              commandBusy.current = false
              await activate(next.id, targetSlideIndex)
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
            const mapped = selectionIndexOfDeckPage(step, status.slide)
            if (mapped >= 0 && mapped !== flow.slideIndex) {
              activateFlowStep(step.id, mapped)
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

  const playDeckPage = (deck: FlowDeck, originalPage: number) => {
    const index = deck.pages.findIndex((page, position) => (page.pptxPage ?? position + 1) === originalPage)
    if (index >= 0) void activate(deckPlaybackId(deck), index)
  }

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
          if (index >= 0 && index !== current.slideIndex) {
            activateFlowStep(stepId, index)
          } else if (index < 0 && step) {
            const curStepIdx = current.steps.findIndex((item) => item.id === stepId)
            const matched = findAdjacentSameDeckStep(current.steps, curStepIdx, deck, status.slide)
            if (matched) activateFlowStep(matched.step.id, matched.slideIndex)
          }
        }
      } catch {
        if (!cancelled) {
          setNativeRunning(false)
          setNativeClick(null)
        }
      }
    }
    void check()
    const timer = setInterval(() => void check(), 1800)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [active?.id, active?.nativePlayback, nativeDeck, storageMode, activateFlowStep])

  return {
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
    syncCue,
  }
}
