import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { usePool, useCurrentPrize, useEffectiveBatch, useUsedCounts } from '../hooks/useLottery'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { useBgm } from '../hooks/useBgm'
import { reloadFromSource, useStorage } from '../lib/persist'
import { activeFlowStep, adjacentFlowPosition, nativeDeckOf } from '../lib/flow'
import { controlPresentation } from '../lib/api'
import { backgroundStyle } from '../lib/theme'
import { playSfx, unlockAudio } from '../lib/audio'
import { sample } from '../lib/random'
import { EmptySeat, PersonCard } from '../components/PersonCard'
import { Confetti } from '../components/Confetti'
import { toast } from '../components/Toast'
import type { Person } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇']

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
  const activateFlowStep = useStore((s) => s.activateFlowStep)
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
  const slideId = flowStep?.kind === 'slides' ? flowStep.slideAssetIds[flow.slideIndex] ?? null : null
  const slideUrl = useAssetUrl(slideId)

  useEffect(() => init('stage'), [init])

  // 同机清空由会话广播即时送达；跨设备由 SSE 通知，轮询数据变化作为断线兜底。
  useEffect(() => {
    if (storageMode !== 'json' || typeof EventSource === 'undefined') return
    const source = new EventSource('/api/events')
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
  const bgm = useBgm(flowStep?.kind === 'slides')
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
      setRollingNames(snapshot.winners)
      return
    }
    // 待机：不预告待抽人员，席位交给「虚位以待」渲染
    setRollingNames([])
  }, [phase, pool, snapshot.batch, snapshot.winners, draw.rollInterval, effectiveBatch])

  /** 名字墙上的席位数：待机时等于本轮可抽人数，其余阶段等于已出现的人数 */
  const seats = phase === 'idle' ? effectiveBatch : rollingNames.length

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
  const [confettiKey, setConfettiKey] = useState(0)
  useEffect(() => {
    if (phase === 'done') setConfettiKey((k) => k + 1)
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

  const handleDraw = useCallback(() => {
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
    startDraw()
  }, [phase, stopReady, canDraw, blockReason, startDraw, stopDraw])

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

  const advanceFlow = useCallback((delta: -1 | 1) => {
    if (phase === 'rolling') return
    const next = adjacentFlowPosition(flow, delta)
    if (!next) return
    if (phase === 'done' && next.id !== flow.activeStepId) resetLive()
    activateFlowStep(next.id, next.slideIndex)
  }, [phase, flow, resetLive, activateFlowStep])

  const returnToLottery = useCallback(() => {
    if (phase === 'rolling') return
    const current = activeFlowStep(useStore.getState().flow)
    activateFlowStep(null)
    if (current?.kind === 'slides' && current.nativePlayback && storageMode === 'json') {
      const deck = nativeDeckOf(current)
      if (deck) void controlPresentation('stop', deck).catch(() => {})
    }
  }, [phase, activateFlowStep, storageMode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.matches('input,textarea,select') || target.isContentEditable)) return
      if (flowStep?.kind === 'slides' || flowStep?.kind === 'interlude') {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (!e.repeat) returnToLottery()
          return
        }
        // 聚焦按钮时让 Space 按原生按钮语义触发一次，避免翻两页。
        if (target?.matches('button') && e.code === 'Space') return
        if (e.code === 'Space' || e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault()
          if (!e.repeat) advanceFlow(1)
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault()
          if (!e.repeat) advanceFlow(-1)
        }
        if (e.key.toLowerCase() === 'f' && !e.repeat) void toggleFullscreen()
        return
      }
      if (target?.matches('button')) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) handleDraw()
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (!e.repeat) stepPrize(e.key === 'ArrowUp' ? -1 : 1)
      }
      if (flowStep?.kind === 'lottery' && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
        e.preventDefault()
        if (!e.repeat) advanceFlow(1)
      }
      if (e.key.toLowerCase() === 'f' && !e.repeat) void toggleFullscreen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleDraw, stepPrize, toggleFullscreen, flowStep?.kind, advanceFlow, returnToLottery])

  /* ---------------- 派生展示值 ---------------- */
  const displayPrize = useMemo(() => {
    if (phase !== 'idle' && snapshot.prizeId) return prizes.find((p) => p.id === snapshot.prizeId) ?? prize
    return prize
  }, [phase, snapshot.prizeId, prizes, prize])

  const remaining = Math.max(0, prizeLimit(displayPrize) - (usedCounts[displayPrize.id] ?? 0))

  const roundLabel = useMemo(() => {
    const n = phase === 'done' && snapshot.roundIndex > 0 ? snapshot.roundIndex : roundCount(records) + 1
    return `第 ${String(n).padStart(2, '0')} 轮`
  }, [phase, snapshot.roundIndex, records])

  const stageStatus =
    phase === 'rolling' ? '幸运正在流转' : phase === 'done' ? '恭喜以下幸运得主' : '好运，即将揭晓'

  const drawHint =
    phase === 'rolling'
      ? draw.autoStopSeconds > 0
        ? `幸运流转中 · ${autoStopLeft || 1} 秒后自动揭晓`
        : stopReady
          ? '按空格键或点击停止，揭晓幸运名单'
          : '幸运正在汇聚，请稍候…'
      : !canDraw
        ? `${blockReason} · 可在管理端调大名额或切换奖项`
        : phase === 'done'
          ? '这一刻，幸运属于你'
          : '虚位以待，准备好迎接属于你的高光时刻'

  const needGesture = bgm.blocked

  const wallClass = `name-wall${phase === 'rolling' ? ' rolling' : ''}${phase === 'done' ? ' winners' : ''}`
  const grandRolling = phase === 'rolling' && displayPrize.name.trim() === '特等奖'

  const stageOnstage = peers.some((p) => p.role === 'admin')

  if (flowStep?.kind === 'slides' || flowStep?.kind === 'interlude') {
    const slideCount = flowStep.slideAssetIds.length
    return (
      <div className={`presentation-stage${flowStep.kind === 'interlude' ? ' interlude' : ''}`} ref={pageRef}>
        {flowStep.kind === 'slides' ? (
          slideUrl ? <img className="presentation-image" src={slideUrl} alt={`${flowStep.title} · 第 ${flow.slideIndex + 1} 页`} />
            : <div className="presentation-loading">幻灯片加载中…</div>
        ) : (
          <div className="presentation-interlude">
            <span>✦ LUCKY NIGHT ✦</span>
            <h1>{flowStep.title}</h1>
          </div>
        )}
        <div className="presentation-controls">
          <span>{flowStep.title}{flowStep.kind === 'slides' ? ` · ${flow.slideIndex + 1} / ${slideCount}` : ''}</span>
          <div>
            <button type="button" className="presentation-exit" onClick={returnToLottery}>返回抽奖 <span>Esc</span></button>
            <button type="button" onClick={() => advanceFlow(-1)} aria-label="上一页或上一环节">←</button>
            <button type="button" onClick={() => advanceFlow(1)} aria-label="下一页或下一环节">→</button>
            <button type="button" onClick={toggleFullscreen} aria-label="切换全屏">⛶</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`stage-page phase-${phase}${bgUrl ? ' has-bg' : ''}`}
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

            <div className={`arena${grandRolling ? ' grand-rolling' : ''}`} aria-live={phase === 'done' ? 'polite' : 'off'}>
              <div className="arena-top">
                <span>{stageStatus}</span>
                <span>{roundLabel}</span>
              </div>

              {grandRolling && (
                <>
                  <div className="grand-draw-effects" aria-hidden="true">
                    <span className="grand-halo grand-halo-outer" />
                    <span className="grand-halo grand-halo-inner" />
                    <span className="grand-sweep" />
                  </div>
                  <div className="grand-intro" aria-hidden="true">
                    <div className="grand-comet-field">
                      {Array.from({ length: 8 }, (_, i) => <i key={i} />)}
                    </div>
                    <div className="grand-gate"><span>✦</span></div>
                    <div className="grand-intro-label">
                      <strong>特等奖</strong>
                      <small>幸运正在降临</small>
                    </div>
                  </div>
                </>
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

                <div className={wallClass} data-density={densityOf(seats)} data-count={seats}>
                  {phase === 'idle'
                    ? Array.from({ length: seats }, (_, i) => (
                        <EmptySeat key={`seat-${i}`} delay={i * 70} />
                      ))
                    : rollingNames.map((person, i) => (
                        /*
                          用下标而不是 person.id 做 key。
                          key 里带 id 时，每换一次名字 React 就卸载重建这个节点，
                          于是 .person 上那条 0.5s 的入场淡入动画每 90ms 重启一次，
                          整面墙会一直停在半透明状态闪 —— 这就是「花眼」的来源。
                          用下标则节点被复用，动画只在首次挂载时跑一遍。
                        */
                        <PersonCard
                          key={i}
                          person={person}
                          delay={phase === 'done' ? i * draw.revealDelay : 0}
                          animate={phase !== 'rolling'}
                        />
                      ))}
                </div>

                <p className="draw-hint">{drawHint}</p>
              </div>

              <Confetti fireKey={confettiKey} enabled={draw.confetti} />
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
