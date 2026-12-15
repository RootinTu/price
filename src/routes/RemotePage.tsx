import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { flushPersistenceNow, hydrate, reloadFromSource, useStorage } from '../lib/persist'
import { authenticateRemote, extractUrlToken, fetchHealth, setDisplayTarget, setStoredRemoteToken } from '../lib/api'
import { useCurrentPrize, useEffectiveBatch, usePool, useUsedCounts } from '../hooks/useLottery'
import { useFlowController } from '../hooks/useFlowController'
import { analyzeDeptDrawStrategy, isBoostEligiblePrize, isUniqueDeptPrize } from '../lib/draw'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { toast, toastError } from '../components/Toast'
import { RemoteAuthGate, type RemoteAuthState } from '../remote/RemoteAuthGate'
import { RemoteFlowTab } from '../remote/RemoteFlowTab'
import { RemoteLotteryTab } from '../remote/RemoteLotteryTab'

type RemoteTab = 'flow' | 'lottery'

export default function RemotePage() {
  const [authState, setAuthState] = useState<RemoteAuthState>('checking')
  const [authError, setAuthError] = useState('')
  const [tokenInput, setTokenInput] = useState(() => extractUrlToken())
  const [submitting, setSubmitting] = useState(false)

  const checkAccess = useCallback(async () => {
    setAuthState('checking')
    setAuthError('')
    const health = await fetchHealth()
    if (!health || health.storage !== 'json') {
      setAuthState('offline')
      return
    }
    if (health.authorized) {
      await reloadFromSource()
      setAuthState('authorized')
      return
    }
    if (health.remoteEnabled === false) {
      setAuthState('disabled')
      return
    }
    setAuthState('need-token')
  }, [])

  useEffect(() => {
    void checkAccess()
  }, [checkAccess])

  useEffect(() => {
    const onRevoked = (event: Event) => {
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason
      setStoredRemoteToken('')
      if (reason === 'disabled') {
        setAuthError('电脑端已暂停手机遥控，请在电脑管理后台重新开启')
        setAuthState('disabled')
      } else {
        setAuthError('电脑端已更新配对码，请重新扫码或输入新配对码')
        setAuthState('need-token')
      }
    }
    window.addEventListener('lucky-night:remote-revoked', onRevoked)
    return () => window.removeEventListener('lucky-night:remote-revoked', onRevoked)
  }, [])

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = tokenInput.trim()
    if (!clean) {
      setAuthError('请输入电脑管理后台显示的 8 位配对码')
      return
    }
    setSubmitting(true)
    setAuthError('')
    const res = await authenticateRemote(clean)
    if (!res.ok) {
      setAuthError(res.error || '配对失败')
      if (res.status === 403) setAuthState('disabled')
      setSubmitting(false)
      return
    }
    await hydrate()
    setSubmitting(false)
    setAuthState('authorized')
    toast('已连接大屏')
  }

  if (authState === 'authorized') {
    return <RemoteController />
  }

  return (
    <RemoteAuthGate
      authState={authState}
      authError={authError}
      tokenInput={tokenInput}
      submitting={submitting}
      onTokenChange={setTokenInput}
      onPair={(e) => void handlePair(e)}
      onRetry={() => void checkAccess()}
    />
  )
}

function RemoteController() {
  const init = useLive((s) => s.init)
  useEffect(() => init('remote'), [init])

  const prizes = useStore((s) => s.prizes)
  const batch = useStore((s) => s.batch)
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const draw = useStore((s) => s.draw)
  const selectedPrizeId = useStore((s) => s.selectedPrizeId)
  const setSelectedPrize = useStore((s) => s.setSelectedPrize)
  const stepBatch = useStore((s) => s.stepBatch)
  const storageMode = useStorage((s) => s.mode)

  const pool = usePool()
  const prize = useCurrentPrize()
  const effective = useEffectiveBatch()
  const usedCounts = useUsedCounts()
  const isBoostPrize = useMemo(() => isBoostEligiblePrize(prizes, prize.id), [prizes, prize.id])
  const uniqueDept = useMemo(() => isUniqueDeptPrize(prizes, prize.id), [prizes, prize.id])
  const deptStrategy = useMemo(
    () =>
      analyzeDeptDrawStrategy({
        pool,
        allPeople: people,
        records,
        effective,
        enabled: draw.deptCoverage,
        isBoostPrize,
        uniqueDept,
      }),
    [pool, people, records, effective, draw.deptCoverage, isBoostPrize, uniqueDept],
  )

  const phase = useLive((s) => s.snapshot.phase)
  const winners = useLive((s) => s.snapshot.winners)
  const prizeWinners = useMemo(
    () => records.filter((r) => r.prizeId === prize.id).map((r) => r.person),
    [records, prize.id],
  )
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const sendCmd = useLive((s) => s.sendCmd)

  const {
    flow,
    active,
    activeIndex,
    reusableDecks,
    cueBusy,
    nativeRunning,
    nativeClick,
    activate,
    changeStep,
    turnSlide,
    playDeckPage,
  } = useFlowController()

  const [tab, setTab] = useState<RemoteTab>(() => (flow.steps.length > 0 || reusableDecks.length > 0 ? 'flow' : 'lottery'))
  const [stopReady, setStopReady] = useState(false)
  const [askReset, setAskReset] = useState(false)
  const preparingDraw = useRef(false)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const rolling = phase === 'rolling'
  const remaining = Math.max(0, prizeLimit(prize) - (usedCounts[prize.id] ?? 0))

  useEffect(() => {
    if (!rolling) {
      setStopReady(false)
      return
    }
    const timer = setTimeout(() => setStopReady(true), 900)
    return () => clearTimeout(timer)
  }, [rolling])

  // 手机切回前台时主动刷新一次状态，避免息屏期间错过的变更。
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void reloadFromSource()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const handleDraw = async () => {
    if (rolling) {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (effective <= 0) {
      toastError('当前奖项已抽完，或没有可参与人员')
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      await flushPersistenceNow()
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
      if (!stageOnline) toast('未检测到已打开的大屏窗口，打开后会同步显示')
    } catch (error) {
      toastError(error instanceof Error ? error.message : '无法切换到抽奖大屏')
    } finally {
      preparingDraw.current = false
    }
  }

  const handleSelectPrize = (id: string) => {
    if (rolling) return
    if (phase === 'done') resetLive()
    setSelectedPrize(id)
    void flushPersistenceNow()
  }

  const handleStepBatch = (delta: -1 | 1) => {
    if (rolling) return
    stepBatch(delta)
    void flushPersistenceNow()
  }

  const statusText = rolling
    ? '抽奖中'
    : active?.kind === 'slides'
      ? 'PPT 放映'
      : active?.kind === 'interlude'
        ? '幕间画面'
        : phase === 'done'
          ? '已揭晓'
          : stageOnline
            ? '大屏在线'
            : '大屏未连接'

  return (
    <div className="remote-page">
      <header className="remote-header">
        <div className="remote-brand">
          <span className="remote-brand-icon" aria-hidden="true">✦</span>
          <div>
            <strong>手机遥控器</strong>
            <small>可抽 {pool.length} 人 · {prize.name}</small>
          </div>
        </div>
        <div className="remote-status-row">
          <span className={`remote-pill${rolling ? ' rolling' : stageOnline ? ' online' : ''}`}>
            <i className="remote-dot" />
            {statusText}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="刷新状态"
            onClick={() => {
              void reloadFromSource()
              toast('已刷新同步')
            }}
          >
            ↻
          </button>
        </div>
      </header>

      <nav className="remote-tabs" role="tablist" aria-label="遥控模式">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'flow'}
          className={`remote-tab${tab === 'flow' ? ' active' : ''}`}
          onClick={() => setTab('flow')}
        >
          ▦ 流程 / PPT
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'lottery'}
          className={`remote-tab${tab === 'lottery' ? ' active' : ''}`}
          onClick={() => setTab('lottery')}
        >
          ▶ 抽奖 / 切奖
        </button>
      </nav>

      <main className="remote-body">
        {tab === 'flow' ? (
          <RemoteFlowTab
            flow={flow}
            active={active}
            activeIndex={activeIndex}
            reusableDecks={reusableDecks}
            prizes={prizes}
            prize={prize}
            remaining={remaining}
            effective={effective}
            phase={phase}
            rolling={rolling}
            stopReady={stopReady}
            winners={winners}
            cueBusy={cueBusy}
            nativeRunning={nativeRunning}
            nativeClick={nativeClick}
            onActivate={activate}
            onChangeStep={changeStep}
            onTurnSlide={turnSlide}
            onPlayDeckPage={playDeckPage}
            onDraw={handleDraw}
            onOpenLotteryTab={() => setTab('lottery')}
          />
        ) : (
          <RemoteLotteryTab
            prizes={prizes}
            prize={prize}
            selectedPrizeId={selectedPrizeId}
            usedCounts={usedCounts}
            remaining={remaining}
            poolCount={pool.length}
            batch={batch}
            effective={effective}
            draw={draw}
            deptStrategy={deptStrategy}
            phase={phase}
            rolling={rolling}
            stopReady={stopReady}
            winners={winners}
            prizeWinners={prizeWinners}
            stageOnline={stageOnline}
            active={active}
            cueBusy={cueBusy}
            onDraw={handleDraw}
            onStepBatch={handleStepBatch}
            onSelectPrize={handleSelectPrize}
            onSendCmd={sendCmd}
            onAskReset={() => setAskReset(true)}
            onReturnToStage={() => activate(null)}
          />
        )}
      </main>

      <ConfirmDialog
        open={askReset}
        title="让大屏回到待机？"
        message="仅重置大屏画面到待机状态，不会删除任何中奖记录。"
        confirmText="回到待机"
        onConfirm={() => {
          resetLive()
          setAskReset(false)
          toast('大屏已回到待机状态')
        }}
        onCancel={() => setAskReset(false)}
      />
    </div>
  )
}
