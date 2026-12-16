import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { usePool, useCurrentPrize, useEffectiveBatch, useUsedCounts } from '../hooks/useLottery'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { useBgm } from '../hooks/useBgm'
import { reloadFromSource, useStorage } from '../lib/persist'
import { activeFlowStep } from '../lib/flow'
import { eventsUrl, setDisplayTarget } from '../lib/api'
import { backgroundStyle } from '../lib/theme'
import { playSfx, unlockAudio } from '../lib/audio'
import { sample } from '../lib/random'
import { EmptySeat, PersonCard } from '../components/PersonCard'
import { Confetti, type ConfettiTier } from '../components/Confetti'
import { BUILTIN_EFFECT_VIDEOS, effectivePrizeTier, resolvePrizeEffect } from '../lib/prizeEffect'
import { computeStageWallLayout, type StageWallLayout } from '../lib/stageLayout'
import { toast } from '../components/Toast'
import type { Person } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇']

function wallStyleFromLayout(layout: StageWallLayout | null): CSSProperties | undefined {
  if (!layout) return undefined
  return {
    '--avatar-size': `${layout.avatarSize}px`,
    '--card-width': `${layout.cardWidth}px`,
    '--wall-gap-x': `${layout.gapX}px`,
    '--wall-gap-y': `${layout.gapY}px`,
    '--dept-font-size': `${layout.deptFontSize}px`,
    '--id-font-size': `${layout.idFontSize}px`,
    '--dept-margin-top': `${layout.deptMarginTop}px`,
    maxWidth: `${layout.wallMaxWidth}px`,
  } as CSSProperties
}

/**
 * 席位密度分档。阈值与 stage.css 里的 `--avatar-size` 档位是同一套，改一边必须改另一边。
 * 目标：30 人（三等奖满额）排成 3 行 × 每行 10 个。
 */
function densityOf(n: number): 'l' | 'm' | 's' | 'xs' | 'xxs' {
  if (n <= 6) return 'l'
  if (n <= 12) return 'm'
  if (n <= 20) return 's'
  if (n <= 36) return 'xs'
  return 'xxs'
}

export default function StagePage() {
  /* ---------------- 数据 ---------------- */
  const copy = useStore((s) => s.copy)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const people = useStore((s) => s.people)
  const background = useStore((s) => s.background)
  const draw = useStore((s) => s.draw)
  const audio = useStore((s) => s.audio)
  const batch = useStore((s) => s.batch)
  const flow = useStore((s) => s.flow)
  const selectedPrizeId = useStore((s) => s.selectedPrizeId)
  const setSelectedPrize = useStore((s) => s.setSelectedPrize)
  const stepBatch = useStore((s) => s.stepBatch)
  const updateDraw = useStore((s) => s.updateDraw)
  const syncBatchToPrize = useStore((s) => s.syncBatchToPrize)

  const pool = usePool()
  const usedCounts = useUsedCounts()
  const prize = useCurrentPrize()
  const effectiveBatch = useEffectiveBatch()

  /* ---------------- 实时会话 ---------------- */
  const init = useLive((s) => s.init)
  const phase = useLive((s) => s.snapshot.phase)
  const snapshot = useLive((s) => s.snapshot)
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const storageMode = useStorage((s) => s.mode)
  const flowStep = activeFlowStep(flow)

  useEffect(() => init('stage'), [init])

  // 同机清空由会话广播即时送达；跨设备由 SSE 通知，轮询数据变化作为断线兜底。
  useEffect(() => {
    if (storageMode !== 'json' || typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl())
    const onClear = () => resetLive()
    const onFlow = () => { void reloadFromSource() }
    source.addEventListener('records-cleared', onClear)
    source.addEventListener('flow-changed', onFlow)
    return () => {
      source.removeEventListener('records-cleared', onClear)
      source.removeEventListener('flow-changed', onFlow)
      source.close()
    }
  }, [storageMode, resetLive])

  const previousRecordCount = useRef(records.length)
  useEffect(() => {
    if (previousRecordCount.current > 0 && records.length === 0 && phase !== 'idle') resetLive()
    previousRecordCount.current = records.length
  }, [records.length, phase, resetLive])

  // 遗漏 SSE / 刚打开旧页面时，揭晓态必须能在记录里找到对应轮次。
  // 留出同步窗口，避免远端开奖消息比 JSON 记录先到时误判。
  useEffect(() => {
    if (phase !== 'done' || records.some((r) => r.round === snapshot.roundId)) return
    const timer = setTimeout(() => {
      const live = useLive.getState().snapshot
      const savedRecords = useStore.getState().records
      if (live.phase === 'done' && !savedRecords.some((r) => r.round === live.roundId)) resetLive()
    }, 3000)
    return () => clearTimeout(timer)
  }, [phase, records, snapshot.roundId, resetLive])

  /* ---------------- 背景音乐 ---------------- */
  const bgm = useBgm(flowStep?.kind === 'slides' || flowStep?.kind === 'interlude')
  const bgUrl = useAssetUrl(background.imageAssetId)

  /* ---------------- 滚动名单 ---------------- */
  const [rollingNames, setRollingNames] = useState<Person[]>([])

  useEffect(() => {
    if (phase === 'rolling') {
      const n = Math.min(snapshot.batch, pool.length)
      if (n <= 0) {
        setRollingNames([])
        return
      }

      /*
        每个间隔换一批全新的、互不重复的人名。
        曾经为了「不让整面墙集体闪」改成每 tick 只翻 1/3，结果每张卡要三个间隔
        才换一次，观感明显变慢 —— 那个折中撤掉了。
        「花眼」的真根因是入场动画被反复重启（见下面 key={i} 的注释），与换人节奏无关。
      */
      const tick = () => setRollingNames(sample(pool, n))
      tick()
      const id = setInterval(tick, Math.max(40, draw.rollInterval))

      return () => clearInterval(id)
    }
    if (phase === 'done') {
      // 揭晓态直接从 snapshot.winners 派生展示名单，不再触发额外一次 setState 重渲染
      return
    }
    // 待机：不预告待抽人员，席位交给「虚位以待」或已抽完奖项的回看名单渲染
    setRollingNames([])
  }, [phase, pool, snapshot.batch, draw.rollInterval, effectiveBatch])

  /* ---------------- 滚动音效 ---------------- */
  const sfxTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (sfxTimer.current) {
      clearInterval(sfxTimer.current)
      sfxTimer.current = null
    }
    if (phase !== 'rolling') return
    if (!audio.sfxEnabled || !draw.soundOnDraw || audio.rollSfx === 'none') return
    // 抽奖过程太密集会刺耳，限速到 ~150ms 一次
    sfxTimer.current = setInterval(() => playSfx(audio.rollSfx, audio.sfxVolume * 0.55), 150)
    return () => {
      if (sfxTimer.current) clearInterval(sfxTimer.current)
      sfxTimer.current = null
    }
  }, [phase, audio.sfxEnabled, audio.rollSfx, audio.sfxVolume, draw.soundOnDraw])

  /* ---------------- 中奖撒金 ---------------- */
  const [confetti, setConfetti] = useState<{ key: number; tier: ConfettiTier }>({ key: 0, tier: 'normal' })
  const latestTierRef = useRef<ConfettiTier>('normal')
  const activePrizeObj = (phase !== 'idle' && snapshot.prizeId
    ? prizes.find((p) => p.id === snapshot.prizeId)
    : prize) ?? prize
  latestTierRef.current = effectivePrizeTier(activePrizeObj)

  useEffect(() => {
    if (phase === 'done') {
      setConfetti((prev) => ({ key: prev.key + 1, tier: latestTierRef.current }))
    }
  }, [phase, snapshot.roundId])

  /* ---------------- 全屏 ---------------- */
  const pageRef = useRef<HTMLDivElement>(null)

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await pageRef.current?.requestFullscreen()
    } catch {
      toast('当前窗口不支持全屏，请在独立浏览器窗口打开')
    }
  }, [])

  useEffect(() => {
    const onRemote = () => void toggleFullscreen()
    window.addEventListener('lucky-night:fullscreen', onRemote)
    return () => window.removeEventListener('lucky-night:fullscreen', onRemote)
  }, [toggleFullscreen])

  /* ---------------- 快捷键 ---------------- */
  const canDraw = effectiveBatch > 0
  const [stopReady, setStopReady] = useState(false)
  const [autoStopLeft, setAutoStopLeft] = useState(0)

  useEffect(() => {
    if (phase !== 'rolling') {
      setStopReady(false)
      setAutoStopLeft(0)
      return
    }
    const startedAt = Date.now()
    const unlock = setTimeout(() => setStopReady(true), 900)
    if (draw.autoStopSeconds <= 0) return () => clearTimeout(unlock)
    const update = () => setAutoStopLeft(Math.max(0, Math.ceil(draw.autoStopSeconds - (Date.now() - startedAt) / 1000)))
    update()
    const countdown = setInterval(update, 200)
    return () => {
      clearTimeout(unlock)
      clearInterval(countdown)
    }
  }, [phase, snapshot.roundId, draw.autoStopSeconds])

  /**
   * 抽不了的**具体原因**。
   *
   * 之前抽不了时按钮只是变灰、文字仍写着「继续抽奖」，在大屏上看起来就像
   * 「抽奖被中断了」—— 投影现场没人会去翻管理端，原因必须直接写在按钮上。
   */
  const blockReason = useMemo(() => {
    if (canDraw) return ''
    if ((usedCounts[prize.id] ?? 0) >= prizeLimit(prize)) return '本奖项已抽完'
    if (pool.length === 0) return '所有人都已中过奖'
    return '本轮名额已用尽'
  }, [canDraw, usedCounts, prize, pool.length])

  const preparingDraw = useRef(false)
  const handleDraw = useCallback(async () => {
    unlockAudio()
    if (phase === 'rolling') {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (!canDraw) {
      toast(`${blockReason} · 可在管理端调大名额或切换奖项`)
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
    } catch (error) {
      toast(error instanceof Error ? error.message : '无法切换到抽奖大屏')
    } finally { preparingDraw.current = false }
  }, [phase, stopReady, canDraw, blockReason, startDraw, stopDraw, storageMode])

  const selectPrize = useCallback((id: string) => {
    if (phase === 'rolling') return
    // 揭晓态切奖时先回到待机，避免中央奖项仍停留在上一轮。
    if (phase === 'done') resetLive()
    setSelectedPrize(id)
  }, [phase, resetLive, setSelectedPrize])

  const stepPrize = useCallback((delta: -1 | 1) => {
    if (phase === 'rolling' || prizes.length < 2) return
    const current = Math.max(0, prizes.findIndex((item) => item.id === selectedPrizeId))
    const next = (current + delta + prizes.length) % prizes.length
    selectPrize(prizes[next].id)
  }, [phase, prizes, selectedPrizeId, selectPrize])

  /* ---------------- 抽中后全屏名单状态（同步派生，杜绝 rolling -> done 闪断 1 帧卸载视频） ---------------- */
  const [dismissedRoundId, setDismissedRoundId] = useState<string | null>(null)
  const [manualShowcaseOpen, setManualShowcaseOpen] = useState(false)
  const [showcasePage, setShowcasePage] = useState(0)

  const closeShowcase = useCallback(() => {
    setManualShowcaseOpen(false)
    if (phase === 'done' && snapshot.roundId) {
      setDismissedRoundId(snapshot.roundId)
    }
  }, [phase, snapshot.roundId])

  const openShowcase = useCallback(() => {
    setShowcasePage(0)
    setDismissedRoundId(null)
    setManualShowcaseOpen(true)
  }, [])

  // 切回待机或开始新一轮滚动时重置手动打开态与分页，不影响本轮滚动 -> 揭晓的无缝衔接
  useEffect(() => {
    if (phase === 'idle') {
      setManualShowcaseOpen(false)
      setDismissedRoundId(null)
      setShowcasePage(0)
    } else if (phase === 'rolling') {
      setManualShowcaseOpen(false)
      setShowcasePage(0)
    } else if (phase === 'done') {
      setShowcasePage(0)
    }
  }, [phase, snapshot.roundId])

  useEffect(() => {
    setManualShowcaseOpen(false)
    setShowcasePage(0)
  }, [selectedPrizeId])

  const autoShowcaseForDone =
    phase === 'done'
    && snapshot.winners.length > 0
    && dismissedRoundId !== snapshot.roundId
  const showcaseOpen = autoShowcaseForDone || manualShowcaseOpen

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.matches('input,textarea,select') || target.isContentEditable)) return
      if (target?.matches('button')) return
      if (e.key === 'Escape' && showcaseOpen && phase !== 'rolling') {
        e.preventDefault()
        closeShowcase()
        return
      }
      if (e.key === 'Enter' && !showcaseOpen && !e.repeat) {
        const hasStageWinners =
          (phase === 'done' && snapshot.winners.length > 0)
          || (phase === 'idle' && (usedCounts[prize.id] ?? 0) >= prizeLimit(prize) && records.some((r) => r.prizeId === prize.id))
        if (hasStageWinners) {
          e.preventDefault()
          openShowcase()
          return
        }
      }
      if (e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) {
          if (showcaseOpen && !canDraw) {
            closeShowcase()
          } else {
            void handleDraw()
          }
        }
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (!e.repeat) stepPrize(e.key === 'ArrowUp' ? -1 : 1)
      }
      if (e.key.toLowerCase() === 'f' && !e.repeat) void toggleFullscreen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleDraw, stepPrize, toggleFullscreen, showcaseOpen, closeShowcase, openShowcase, canDraw, phase, snapshot.winners.length, usedCounts, prize, records])

  /* ---------------- 派生展示值 ---------------- */
  const displayPrize = useMemo(() => {
    if (phase !== 'idle' && snapshot.prizeId) return prizes.find((p) => p.id === snapshot.prizeId) ?? prize
    return prize
  }, [phase, snapshot.prizeId, prizes, prize])

  const remaining = Math.max(0, prizeLimit(displayPrize) - (usedCounts[displayPrize.id] ?? 0))

  /** 当前展示奖项的历史中奖名单（点回已抽完奖项时自动回显，不再空白） */
  const prizeWinners = useMemo(
    () => records.filter((r) => r.prizeId === displayPrize.id).map((r) => r.person),
    [records, displayPrize.id],
  )
  const reviewingWinners = phase === 'idle' && remaining === 0 && prizeWinners.length > 0

  const activeNames = phase === 'done' ? snapshot.winners : rollingNames

  /** 名字墙上的席位数：待机回看时展示已中奖人数，否则等于本轮可抽人数 / 揭晓人数 */
  const seats =
    phase === 'idle'
      ? reviewingWinners
        ? prizeWinners.length
        : effectiveBatch
      : activeNames.length

  const roundLabel = useMemo(() => {
    if (reviewingWinners) return `已揭晓 ${prizeWinners.length} 人`
    const n = phase === 'done' && snapshot.roundIndex > 0 ? snapshot.roundIndex : roundCount(records) + 1
    return `第 ${String(n).padStart(2, '0')} 轮`
  }, [reviewingWinners, prizeWinners.length, phase, snapshot.roundIndex, records])

  const stageStatus =
    phase === 'rolling'
      ? '幸运正在流转'
      : phase === 'done'
        ? '恭喜以下幸运得主'
        : reviewingWinners
          ? '本奖项已全部揭晓'
          : '好运，即将揭晓'

  const drawHint =
    phase === 'rolling'
      ? draw.autoStopSeconds > 0
        ? `幸运流转中 · ${autoStopLeft || 1} 秒后自动揭晓`
        : stopReady
          ? '按空格键或点击停止，揭晓幸运名单'
          : '幸运正在汇聚，请稍候…'
      : reviewingWinners
        ? `已揭晓全部 ${prizeWinners.length} 位幸运得主 · 可切换其他奖项继续抽奖`
        : !canDraw
          ? `${blockReason} · 可在管理端调大名额或切换奖项`
          : phase === 'done'
            ? '这一刻，幸运属于你'
            : '虚位以待，准备好迎接属于你的高光时刻'

  const needGesture = bgm.blocked

  const wallClass = `name-wall${phase === 'rolling' ? ' rolling' : ''}${phase === 'done' || reviewingWinners ? ' winners' : ''}`
  const prizeEffect = useMemo(() => resolvePrizeEffect(displayPrize), [displayPrize])
  const prizeTier = effectivePrizeTier(displayPrize)
  const customIntroUrl = useAssetUrl(
    prizeEffect.videoEnabled && prizeEffect.introMode === 'custom' ? prizeEffect.introAssetId : null,
  )
  const customBgUrl = useAssetUrl(
    prizeEffect.videoEnabled && prizeEffect.bgMode === 'custom' ? prizeEffect.bgAssetId : null,
  )
  const introVideoSrc = !prizeEffect.videoEnabled
    ? null
    : prizeEffect.introMode === 'builtin'
      ? BUILTIN_EFFECT_VIDEOS[prizeEffect.theme].intro
      : prizeEffect.introMode === 'custom'
        ? customIntroUrl
        : null
  const bgVideoSrc = !prizeEffect.videoEnabled
    ? null
    : prizeEffect.bgMode === 'builtin'
      ? BUILTIN_EFFECT_VIDEOS[prizeEffect.theme].bg
      : prizeEffect.bgMode === 'custom'
        ? customBgUrl
        : null

  const [introPlaying, setIntroPlaying] = useState(false)
  const introVideoRef = useRef<HTMLVideoElement>(null)
  const bgVideoRef = useRef<HTMLVideoElement>(null)
  const showcaseBgVideoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (phase === 'rolling' && introVideoSrc) {
      setIntroPlaying(true)
    } else {
      setIntroPlaying(false)
    }
  }, [phase, snapshot.roundId, introVideoSrc])

  // 自动播放兜底：若浏览器阻止有声视频自动播放，自动降级为静音重播避免黑屏卡住
  useEffect(() => {
    const v = introVideoRef.current
    if (!introPlaying || !v) return
    v.currentTime = 0
    v.muted = prizeEffect.muted
    const p = v.play()
    if (p) {
      p.catch(() => {
        v.muted = true
        void v.play().catch(() => setIntroPlaying(false))
      })
    }
  }, [introPlaying, introVideoSrc, prizeEffect.muted, snapshot.roundId])

  /* ---------------- 抽中后全屏名单 & 特/一等奖全流程全屏动效（独占 100% 视口，无多余按钮） ---------------- */
  const grandRolling = phase === 'rolling' && prizeTier === 'grand'
  const firstRolling = phase === 'rolling' && prizeTier === 'first'
  const grandDone = (phase === 'done' || reviewingWinners) && prizeTier === 'grand'
  const firstDone = (phase === 'done' || reviewingWinners) && prizeTier === 'first'
  const isTierFullscreenRolling = grandRolling || firstRolling

  // 揭晓光环动效仅持续 1.5s，播完后立即卸载 DOM 释放 GPU 合成层，避免常驻在背景视频上方
  const [revealBurstActive, setRevealBurstActive] = useState(false)
  useEffect(() => {
    if (phase === 'done' && (prizeTier === 'grand' || prizeTier === 'first')) {
      setRevealBurstActive(true)
      const timer = setTimeout(() => setRevealBurstActive(false), 1500)
      return () => clearTimeout(timer)
    }
    setRevealBurstActive(false)
  }, [phase, snapshot.roundId, prizeTier])
  const showRevealBurst = revealBurstActive && phase === 'done' && (prizeTier === 'grand' || prizeTier === 'first')

  const showcasePeople = useMemo(() => {
    if (reviewingWinners) return prizeWinners
    if (phase === 'done') return snapshot.winners
    return rollingNames
  }, [reviewingWinners, prizeWinners, phase, snapshot.winners, rollingNames])

  const showcaseActive =
    isTierFullscreenRolling
    || (showcaseOpen && showcasePeople.length > 0 && (phase === 'done' || reviewingWinners))

  const showBgVideo = !!bgVideoSrc && (phase === 'rolling' || phase === 'done' || reviewingWinners)
  const showArenaBgVideo = showBgVideo && !showcaseActive && !introPlaying
  const showShowcaseBgVideo = showBgVideo && showcaseActive && !introPlaying
  useEffect(() => {
    const activeVideo = showShowcaseBgVideo
      ? showcaseBgVideoRef.current
      : showArenaBgVideo
        ? bgVideoRef.current
        : null
    if (!activeVideo) return
    activeVideo.muted = prizeEffect.muted
    const p = activeVideo.play()
    if (p) {
      p.catch(() => {
        activeVideo.muted = true
        void activeVideo.play().catch(() => {})
      })
    }
  }, [showArenaBgVideo, showShowcaseBgVideo, bgVideoSrc, prizeEffect.muted])

  /* ---------------- 席位墙 2D 自适应尺寸（同时适配宽/高、窗口/全屏、任意中奖人数） ---------------- */
  const wallViewportRef = useRef<HTMLDivElement>(null)
  const [wallViewport, setWallViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const el = wallViewportRef.current
    if (!el) return
    const sync = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      setWallViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync)
      return () => window.removeEventListener('resize', sync)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const isWinnerWall = phase === 'done' || reviewingWinners
  const wallLayout = useMemo(
    () =>
      computeStageWallLayout({
        count: seats,
        width: wallViewport.width,
        height: wallViewport.height,
        isWinners: isWinnerWall,
        isGrandDone: grandDone,
      }),
    [seats, wallViewport.width, wallViewport.height, isWinnerWall, grandDone],
  )

  const wallStyle = useMemo(() => wallStyleFromLayout(wallLayout), [wallLayout])

  const showcaseViewportRef = useRef<HTMLDivElement>(null)
  const [showcaseViewport, setShowcaseViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 })

  useLayoutEffect(() => {
    if (!showcaseActive) return
    const el = showcaseViewportRef.current
    if (!el) return
    const sync = () => {
      const w = Math.floor(el.clientWidth)
      const h = Math.floor(el.clientHeight)
      setShowcaseViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', sync)
      return () => window.removeEventListener('resize', sync)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [showcaseActive])

  const showcaseLayout = useMemo(
    () =>
      showcaseActive
        ? computeStageWallLayout({
            count: Math.max(1, showcasePeople.length),
            width: showcaseViewport.width,
            height: showcaseViewport.height,
            isWinners: !isTierFullscreenRolling,
            isGrandDone: grandDone,
            mode: 'showcase',
          })
        : null,
    [showcaseActive, showcasePeople.length, showcaseViewport.width, showcaseViewport.height, isTierFullscreenRolling, grandDone],
  )
  const totalShowcasePages = isTierFullscreenRolling ? 1 : (showcaseLayout?.pageCount ?? 1)
  const safeShowcasePage = Math.min(showcasePage, Math.max(0, totalShowcasePages - 1))
  const visibleShowcasePeople = useMemo(() => {
    if (isTierFullscreenRolling || !showcaseLayout || showcaseLayout.pageCount <= 1) return showcasePeople
    const start = safeShowcasePage * showcaseLayout.perPage
    return showcasePeople.slice(start, start + showcaseLayout.perPage)
  }, [isTierFullscreenRolling, showcaseLayout, showcasePeople, safeShowcasePage])

  const showcaseWallStyle = useMemo(() => wallStyleFromLayout(showcaseLayout), [showcaseLayout])
  const showcaseRevealStep = useMemo(() => {
    if (visibleShowcasePeople.length <= 1) return draw.revealDelay
    return Math.min(draw.revealDelay, Math.floor(1500 / visibleShowcasePeople.length))
  }, [draw.revealDelay, visibleShowcasePeople.length])
  const canOpenShowcase = (phase === 'done' && activeNames.length > 0) || reviewingWinners

  useEffect(() => {
    if (!showcaseActive || totalShowcasePages <= 1) return
    const onPageKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.matches('input,textarea,select') || target.isContentEditable)) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setShowcasePage((p) => (p - 1 + totalShowcasePages) % totalShowcasePages)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setShowcasePage((p) => (p + 1) % totalShowcasePages)
      }
    }
    window.addEventListener('keydown', onPageKey)
    return () => window.removeEventListener('keydown', onPageKey)
  }, [showcaseActive, totalShowcasePages])
  const arenaClass = [
    'arena',
    grandRolling && 'grand-rolling',
    firstRolling && 'first-rolling',
    grandDone && 'grand-done',
    firstDone && 'first-done',
    showBgVideo && 'has-effect-video',
  ].filter(Boolean).join(' ')

  const stageOnstage = peers.some((p) => p.role === 'admin')

  return (
    <div
      className={`stage-page phase-${phase}${bgUrl ? ' has-bg' : ''}${showcaseActive ? ' showcase-active' : ''}`}
      ref={pageRef}
      style={backgroundStyle(background)}
    >
      {bgUrl && (
        <div
          className="stage-bg-image"
          style={{
            backgroundImage: `url("${bgUrl}")`,
            opacity: background.imageOpacity / 100,
            filter: background.imageBlur ? `blur(${background.imageBlur}px)` : undefined,
            transform: background.imageBlur ? 'scale(1.06)' : undefined,
          }}
        />
      )}
      {background.dim > 0 && <div className="stage-bg-dim" style={{ opacity: background.dim / 100 }} />}
      {/* 自定义背景图通常是高饱和的实景海报，直接铺会让中部与底部的浅色文字失去对比。
          这一层不压暗整张图，只把上下两端渐深、中心轻微收暗，给文字一个可读的台阶。 */}
      {bgUrl && <div className="stage-scrim" />}

      <div className="stage-inner">
        <header className="stage-header">
          <div className="brand">
            <span className="brand-icon">✦</span>
            <span>
              LUCKY NIGHT
              <small>年会抽奖系统</small>
            </span>
          </div>

          <div className="stage-header-actions">
            <span className="link-status" title="管理端是否已连接">
              <i className={`link-dot${stageOnstage ? ' online' : ''}`} />
              {stageOnstage ? '管理端已连接' : '管理端未连接'}
            </span>
            {bgm.ready && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                aria-pressed={bgm.playing}
                title="开启或关闭抽奖前的待机音乐"
                onClick={bgm.toggle}
              >
                {bgm.playing ? '♫ 待机音乐：开' : '♫ 待机音乐：关'}
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={toggleFullscreen}>
              ⛶ 全屏
            </button>
            <Link className="btn btn-outline btn-sm" to="/admin" target="_blank" rel="noreferrer">
              管理后台 ↗
            </Link>
          </div>
        </header>

        <main className="stage-main">
          <div className="event-kicker">
            {copy.kicker} <span>{copy.year}</span>
          </div>
          <h1 className="stage-title">{copy.title}</h1>
          <p className="stage-subtitle">{copy.subtitle}</p>

          <section className="draw-layout">
            <aside className="prize-panel">
              <div className="panel-label">
                今晚的幸运 <span>PRIZES</span>
              </div>
              <div className="prize-list">
                {prizes.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`prize-option${p.id === displayPrize.id ? ' selected' : ''}`}
                    aria-pressed={p.id === displayPrize.id}
                    disabled={phase === 'rolling'}
                    onClick={() => selectPrize(p.id)}
                  >
                    <span className="medal">{MEDALS[i % MEDALS.length]}</span>
                    <span className="prize-meta">
                      <strong>{p.name}</strong>
                      <small>{p.gift}</small>
                    </span>
                    <span className="quota" title={`奖品 ${p.total} 份 · 本轮最多抽 ${prizeLimit(p)} 份`}>
                      {usedCounts[p.id] ?? 0}/{prizeLimit(p)}
                    </span>
                  </button>
                ))}
              </div>
              <div className="pool-summary">
                <span>参与抽奖</span>
                <strong>{pool.length} 人</strong>
                <small>
                  {draw.maxWinsPerPerson > 1
                    ? `每人最多中奖 ${draw.maxWinsPerPerson} 次`
                    : '未中奖人员自动进入下一轮'}
                </small>
              </div>
            </aside>

            <div className={arenaClass} aria-live={phase === 'done' ? 'polite' : 'off'}>
              <div className="arena-top">
                <span>{stageStatus}</span>
                <span className="arena-round-pill">{roundLabel}</span>
              </div>

              {showArenaBgVideo && bgVideoSrc && (
                <div className={`effect-video-bg-wrap theme-${prizeEffect.theme}`} aria-hidden="true">
                  <video
                    ref={bgVideoRef}
                    className="effect-video-bg"
                    src={bgVideoSrc}
                    autoPlay
                    loop
                    playsInline
                    muted={prizeEffect.muted}
                  />
                  <span className="effect-video-scrim" />
                </div>
              )}

              {grandRolling && !showBgVideo && !showcaseActive && (
                <div className="grand-draw-effects" aria-hidden="true">
                  <span className="grand-beam beam-left" />
                  <span className="grand-beam beam-right" />
                  <span className="grand-halo grand-halo-outer" />
                  <span className="grand-halo grand-halo-inner" />
                  <span className="grand-halo grand-halo-core" />
                  <span className="grand-sweep" />
                  <div className="tier-sparks">
                    {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
                  </div>
                </div>
              )}

              {firstRolling && !showBgVideo && !showcaseActive && (
                <div className="first-draw-effects" aria-hidden="true">
                  <span className="first-beam" />
                  <span className="first-halo first-halo-outer" />
                  <span className="first-halo first-halo-inner" />
                  <span className="first-sweep" />
                  <div className="tier-sparks">
                    {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
                  </div>
                </div>
              )}

              {introPlaying && introVideoSrc && !showcaseActive && (
                <div
                  className={`effect-video-intro-wrap theme-${prizeEffect.theme}`}
                  onClick={() => setIntroPlaying(false)}
                  title="点击可立即跳过片头"
                >
                  <video
                    ref={introVideoRef}
                    className="effect-video-intro"
                    src={introVideoSrc}
                    autoPlay
                    playsInline
                    muted={prizeEffect.muted}
                    onEnded={() => setIntroPlaying(false)}
                    onError={() => setIntroPlaying(false)}
                  />
                  {prizeEffect.introMode === 'builtin' && (
                    <div className="effect-video-intro-label" aria-hidden="true">
                      <strong>{displayPrize.name}</strong>
                      <small>{prizeEffect.theme === 'crimson' ? '鸿运当头 · 终极幸运降临' : '荣耀时刻即将揭晓'}</small>
                    </div>
                  )}
                </div>
              )}

              {!introPlaying && grandRolling && !introVideoSrc && !prizeEffect.videoEnabled && !showcaseActive && (
                <div className="grand-intro" aria-hidden="true">
                  <div className="grand-comet-field">
                    {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
                  </div>
                  <div className="grand-gate"><span>✦</span></div>
                  <div className="grand-intro-label">
                    <strong>{displayPrize.name}</strong>
                    <small>鸿运当头 · 终极幸运降临</small>
                  </div>
                </div>
              )}

              {!introPlaying && firstRolling && !introVideoSrc && !prizeEffect.videoEnabled && !showcaseActive && (
                <div className="first-intro" aria-hidden="true">
                  <div className="first-ray-field">
                    {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
                  </div>
                  <div className="first-crest"><span>♛</span></div>
                  <div className="first-intro-label">
                    <strong>{displayPrize.name}</strong>
                    <small>荣耀时刻即将揭晓</small>
                  </div>
                </div>
              )}

              {showRevealBurst && !showcaseActive && (
                <div
                  key={`reveal-${confetti.key}-${prizeTier}`}
                  className={`reveal-effects ${grandDone ? 'reveal-grand' : 'reveal-first'}`}
                  aria-hidden="true"
                >
                  <span className="reveal-flash" />
                  <span className="reveal-ring ring-1" />
                  <span className="reveal-ring ring-2" />
                  {grandDone && <span className="reveal-ring ring-3" />}
                  {grandDone && <span className="reveal-crown-orbit" />}
                </div>
              )}

              <div className="orbital ring-one" />
              <div className="orbital ring-two" />
              <div className="orbital ring-three" />

              <div className="center-stage">
                <div className="prize-caption">
                  {displayPrize.name}
                  <small>
                    {displayPrize.gift} · 剩余 {remaining} 名
                  </small>
                </div>

                <div
                  className="name-wall-viewport"
                  ref={wallViewportRef}
                  onClick={canOpenShowcase ? openShowcase : undefined}
                >
                  <div
                    className={wallClass}
                    style={wallStyle}
                    data-density={densityOf(seats)}
                    data-count={seats}
                    data-adaptive={wallLayout ? 'true' : undefined}
                    data-hide-id={wallLayout?.hideId ? 'true' : undefined}
                    data-scrollable={wallLayout?.scrollable ? 'true' : undefined}
                  >
                    {showcaseActive
                      ? null
                      : phase === 'idle' && !reviewingWinners
                        ? Array.from({ length: seats }, (_, i) => (
                            <EmptySeat key={`seat-${i}`} delay={i * 70} />
                          ))
                        : (reviewingWinners ? prizeWinners : activeNames).map((person, i) => (
                            /*
                              滚动/揭晓态用下标做 key 避免节点频繁卸载闪烁；
                              切回已抽完奖项回看时带 prizeId 与 person.id，立即展示不重播入场延迟。
                            */
                            <PersonCard
                              key={reviewingWinners ? `${displayPrize.id}-${person.id}-${i}` : i}
                              person={person}
                              delay={phase === 'done' ? i * draw.revealDelay : 0}
                              animate={phase === 'done'}
                            />
                          ))}
                  </div>
                </div>

                <p className="draw-hint">{drawHint}</p>
              </div>

              <div className="arena-bottom">
                <span>{copy.arenaBottom}</span>
              </div>
            </div>
          </section>

          <div className="draw-controls">
            <div className="batch">
              本轮抽取
              <button
                type="button"
                onClick={() => stepBatch(-1)}
                disabled={phase === 'rolling' || batch <= 1}
                aria-label="减少本轮人数"
              >
                −
              </button>
              <strong>{batch}</strong>
              <button
                type="button"
                onClick={() => stepBatch(1)}
                disabled={phase === 'rolling' || batch >= draw.batchMax}
                aria-label="增加本轮人数"
              >
                ＋
              </button>
              人
              {draw.batchMax < prizeLimit(prize) ? (
                <button
                  type="button"
                  className="cap cap-action"
                  disabled={phase === 'rolling'}
                  onClick={() => {
                    updateDraw({ batchMax: prizeLimit(prize) })
                    syncBatchToPrize()
                  }}
                  title={`将每轮人数上限调至${prizeLimit(prize)}人`}
                >
                  上限 {draw.batchMax} 人 · 调至 {prizeLimit(prize)} 人
                </button>
              ) : (
                <span className="cap">上限 {draw.batchMax} 人</span>
              )}
            </div>

            <button
              type="button"
              className={`draw-button${phase === 'rolling' ? ' is-rolling' : ''}`}
              onClick={handleDraw}
              disabled={(phase === 'rolling' && !stopReady) || (phase !== 'rolling' && !canDraw)}
            >
              {phase === 'rolling'
                ? stopReady
                  ? draw.autoStopSeconds > 0
                    ? `停止 · ${autoStopLeft || 1} 秒后自动揭晓`
                    : '停止 · 揭晓幸运'
                  : '幸运汇聚中…'
                : !canDraw
                  ? blockReason
                  : phase === 'done'
                    ? '✦ 继续抽奖'
                    : '✦ 开始抽奖'}
            </button>

            <div className="shortcut">
              <kbd>↑</kbd><kbd>↓</kbd> 切换奖项 <span>·</span> <kbd>Space</kbd> 开始 / 停止 <span>·</span> <kbd>F</kbd> 全屏
            </div>
          </div>

          <footer className="stage-footer">
            <span>
              {people.length} 位参与者 · {records.length} 位幸运得主
            </span>
            <span>{copy.footerNote}</span>
            <span>{copy.footerBrand}</span>
          </footer>
        </main>
      </div>

      {showcaseActive && (
        <div
          className={[
            'winner-showcase',
            (grandDone || grandRolling) && 'is-grand',
            (firstDone || firstRolling) && 'is-first',
            isTierFullscreenRolling && 'is-rolling',
            showShowcaseBgVideo && 'has-effect-video',
          ].filter(Boolean).join(' ')}
          role="dialog"
          aria-modal="true"
          aria-label={`${displayPrize.name}${isTierFullscreenRolling ? '抽奖中' : '中奖名单'}`}
          onClick={(e) => {
            if (!isTierFullscreenRolling && e.target === e.currentTarget) closeShowcase()
          }}
        >
          {showShowcaseBgVideo && bgVideoSrc && (
            <div className={`effect-video-bg-wrap theme-${prizeEffect.theme}`} aria-hidden="true">
              <video
                ref={showcaseBgVideoRef}
                className="effect-video-bg"
                src={bgVideoSrc}
                autoPlay
                loop
                playsInline
                preload="auto"
                muted={prizeEffect.muted}
              />
              <span className="effect-video-scrim" />
            </div>
          )}

          {grandRolling && !showBgVideo && !introPlaying && (
            <div className="grand-draw-effects" aria-hidden="true">
              <span className="grand-beam beam-left" />
              <span className="grand-beam beam-right" />
              <span className="grand-halo grand-halo-outer" />
              <span className="grand-halo grand-halo-inner" />
              <span className="grand-halo grand-halo-core" />
              <span className="grand-sweep" />
              <div className="tier-sparks">
                {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
              </div>
            </div>
          )}

          {firstRolling && !showBgVideo && !introPlaying && (
            <div className="first-draw-effects" aria-hidden="true">
              <span className="first-beam" />
              <span className="first-halo first-halo-outer" />
              <span className="first-halo first-halo-inner" />
              <span className="first-sweep" />
              <div className="tier-sparks">
                {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
              </div>
            </div>
          )}

          {introPlaying && introVideoSrc && (
            <div
              className={`effect-video-intro-wrap theme-${prizeEffect.theme}`}
              onClick={() => setIntroPlaying(false)}
              title="点击可立即跳过片头"
            >
              <video
                ref={introVideoRef}
                className="effect-video-intro"
                src={introVideoSrc}
                autoPlay
                playsInline
                muted={prizeEffect.muted}
                onEnded={() => setIntroPlaying(false)}
                onError={() => setIntroPlaying(false)}
              />
              {prizeEffect.introMode === 'builtin' && (
                <div className="effect-video-intro-label" aria-hidden="true">
                  <strong>{displayPrize.name}</strong>
                  <small>{prizeEffect.theme === 'crimson' ? '鸿运当头 · 终极幸运降临' : '荣耀时刻即将揭晓'}</small>
                </div>
              )}
            </div>
          )}

          {!introPlaying && grandRolling && !introVideoSrc && !prizeEffect.videoEnabled && (
            <div className="grand-intro" aria-hidden="true">
              <div className="grand-comet-field">
                {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
              </div>
              <div className="grand-gate"><span>✦</span></div>
              <div className="grand-intro-label">
                <strong>{displayPrize.name}</strong>
                <small>鸿运当头 · 终极幸运降临</small>
              </div>
            </div>
          )}

          {!introPlaying && firstRolling && !introVideoSrc && !prizeEffect.videoEnabled && (
            <div className="first-intro" aria-hidden="true">
              <div className="first-ray-field">
                {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
              </div>
              <div className="first-crest"><span>♛</span></div>
              <div className="first-intro-label">
                <strong>{displayPrize.name}</strong>
                <small>荣耀时刻即将揭晓</small>
              </div>
            </div>
          )}

          {showRevealBurst && (
            <div
              key={`showcase-reveal-${confetti.key}-${prizeTier}`}
              className={`reveal-effects ${grandDone ? 'reveal-grand' : 'reveal-first'}${showShowcaseBgVideo ? ' reveal-lite' : ''}`}
              aria-hidden="true"
            >
              <span className="reveal-flash" />
              <span className="reveal-ring ring-1" />
              {!showShowcaseBgVideo && <span className="reveal-ring ring-2" />}
              {grandDone && !showShowcaseBgVideo && <span className="reveal-ring ring-3" />}
              {grandDone && !showShowcaseBgVideo && <span className="reveal-crown-orbit" />}
            </div>
          )}

          <header className="winner-showcase-head">
            <h2>
              {displayPrize.name}
              {displayPrize.gift && <small>{displayPrize.gift}</small>}
              <span className="winner-showcase-sub">
                {isTierFullscreenRolling
                  ? draw.autoStopSeconds > 0
                    ? `幸运流转中 · ${autoStopLeft || 1} 秒后揭晓`
                    : '幸运正在流转'
                  : `共 ${showcasePeople.length} 人${totalShowcasePages > 1 ? ` · 第 ${safeShowcasePage + 1} / ${totalShowcasePages} 页` : ''}`}
              </span>
            </h2>
          </header>

          <div
            className="winner-showcase-viewport"
            ref={showcaseViewportRef}
            onClick={(e) => {
              if (!isTierFullscreenRolling && e.target === e.currentTarget) closeShowcase()
            }}
          >
            <div
              className={`name-wall winner-showcase-wall ${isTierFullscreenRolling ? 'rolling' : 'winners'}`}
              style={showcaseWallStyle}
              data-density={densityOf(visibleShowcasePeople.length)}
              data-count={visibleShowcasePeople.length}
              data-adaptive={showcaseLayout ? 'true' : undefined}
              data-hide-id={showcaseLayout?.hideId ? 'true' : undefined}
              data-scrollable={showcaseLayout?.scrollable ? 'true' : undefined}
            >
              {visibleShowcasePeople.map((person, i) => (
                <PersonCard
                  key={
                    isTierFullscreenRolling || (phase === 'done' && safeShowcasePage === 0)
                      ? i
                      : `sc-${displayPrize.id}-${snapshot.roundId}-p${safeShowcasePage}-${person.id}-${i}`
                  }
                  person={person}
                  delay={!isTierFullscreenRolling && phase === 'done' && safeShowcasePage === 0 ? i * showcaseRevealStep : 0}
                  animate={!isTierFullscreenRolling && phase === 'done' && safeShowcasePage === 0}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      <Confetti fireKey={confetti.key} enabled={draw.confetti} tier={confetti.tier} videoActive={showBgVideo} />

      {needGesture && (
        <div className="audio-gate">
          <h2>点击任意处开启声音</h2>
          <p>浏览器阻止了自动播放，点一下即可播放背景音乐与抽奖音效</p>
          <button type="button" className="btn btn-primary" onClick={bgm.play}>
            ▶ 开启声音
          </button>
        </div>
      )}
    </div>
  )
}
