import { prizeLimit } from '../store/useStore'
import type { DeptDrawStrategyInfo } from '../lib/draw'
import type { CmdKind } from '../store/live'
import type { DrawSettings, FlowStep, Person, Phase, Prize } from '../store/types'

export function RemoteLotteryTab({
  prizes,
  prize,
  selectedPrizeId,
  usedCounts,
  remaining,
  poolCount,
  batch,
  effective,
  draw,
  deptStrategy,
  phase,
  rolling,
  stopReady,
  winners,
  prizeWinners,
  stageOnline,
  active,
  cueBusy,
  onDraw,
  onStepBatch,
  onSelectPrize,
  onSendCmd,
  onAskReset,
  onReturnToStage,
}: {
  prizes: Prize[]
  prize: Prize
  selectedPrizeId: string
  usedCounts: Record<string, number>
  remaining: number
  poolCount: number
  batch: number
  effective: number
  draw: DrawSettings
  deptStrategy: DeptDrawStrategyInfo
  phase: Phase
  rolling: boolean
  stopReady: boolean
  winners: Person[]
  prizeWinners: Person[]
  stageOnline: boolean
  active: FlowStep | null
  cueBusy: boolean
  onDraw: () => Promise<void>
  onStepBatch: (delta: -1 | 1) => void
  onSelectPrize: (id: string) => void
  onSendCmd: (cmd: CmdKind) => void
  onAskReset: () => void
  onReturnToStage: () => Promise<void>
}) {
  return (
    <>
      <section className="remote-card highlight">
        <div className="remote-card-head">
          <h2>当前抽奖</h2>
          <small>剩余 {remaining} / {prizeLimit(prize)} 名</small>
        </div>
        <div className="remote-now-title">{prize.name}</div>
        <div className="remote-now-sub">{prize.gift} · 可抽 {poolCount} 人</div>

        <button
          type="button"
          className={`remote-cta ${rolling ? 'remote-cta-stop' : 'remote-cta-start'}`}
          disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
          onClick={() => void onDraw()}
        >
          {rolling ? (stopReady ? '■ 停止 · 揭晓' : '幸运汇聚中…') : `▶ 开始抽奖（抽 ${effective} 人）`}
        </button>

        <div className="remote-stepper">
          <span style={{ fontSize: 14, color: 'var(--muted)' }}>本轮抽取人数</span>
          <div className="remote-stepper-controls">
            <button
              type="button"
              aria-label="减少本轮人数"
              disabled={rolling || batch <= 1}
              onClick={() => onStepBatch(-1)}
            >
              −
            </button>
            <strong>{batch}</strong>
            <button
              type="button"
              aria-label="增加本轮人数"
              disabled={rolling || batch >= draw.batchMax}
              onClick={() => onStepBatch(1)}
            >
              ＋
            </button>
          </div>
        </div>

        {deptStrategy.mode !== 'off' && (
          <p className="remote-hint">
            {deptStrategy.mode === 'coverage'
              ? `部门保底已生效（${effective} 名额 ≥ ${deptStrategy.groupCount} 分组）`
              : deptStrategy.mode === 'top4-boost'
                ? `一至四等奖自适应倾斜：${deptStrategy.boostedGroups.map((g) => `${g.label}(${g.multiplier.toFixed(1)}×)`).join('、')}${deptStrategy.uniqueDept ? ' · 不重复部门' : ''}`
                : `当前名额小于保底分组数（${deptStrategy.groupCount}），将全随机抽取${deptStrategy.uniqueDept ? ' · 不重复部门' : ''}`}
          </p>
        )}

        {(phase === 'done' && winners.length > 0) || (phase === 'idle' && prizeWinners.length > 0) ? (
          <>
            <div className="remote-now-label">
              {phase === 'done' && winners.length > 0
                ? `本轮中奖名单（${winners.length} 人）`
                : `本奖项已中奖名单（${prizeWinners.length} 人）`}
            </div>
            <div className="remote-winners">
              {(phase === 'done' && winners.length > 0 ? winners : prizeWinners).map((w, i) => (
                <span className="remote-winner-chip" key={`${w.id}-${i}`}>
                  {w.name}
                  {w.dept ? ` · ${w.dept}` : ''}
                </span>
              ))}
            </div>
          </>
        ) : null}
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>奖项切换</h2>
          <small>点击同步到大屏</small>
        </div>
        <div className="remote-prize-grid">
          {prizes.map((p) => {
            const used = usedCounts[p.id] ?? 0
            const limit = prizeLimit(p)
            const activePrize = p.id === selectedPrizeId
            return (
              <button
                key={p.id}
                type="button"
                className={`remote-prize-btn${activePrize ? ' active' : ''}`}
                disabled={rolling}
                onClick={() => onSelectPrize(p.id)}
              >
                <strong>{p.name}</strong>
                <span>{used >= limit ? '已抽满' : `已抽 ${used}/${limit}`}</span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>大屏快捷控制</h2>
          <small>即时下发到投屏电脑</small>
        </div>
        <div className="remote-grid-3">
          <button
            type="button"
            className="remote-big-btn"
            disabled={!stageOnline}
            onClick={() => onSendCmd({ kind: 'bgm', action: 'toggle' })}
          >
            <span>♫ 音乐</span>
            <small>播放/暂停</small>
          </button>
          <button
            type="button"
            className="remote-big-btn"
            disabled={!stageOnline}
            onClick={() => onSendCmd({ kind: 'fullscreen' })}
          >
            <span>⛶ 全屏</span>
            <small>切换大屏</small>
          </button>
          <button
            type="button"
            className="remote-big-btn"
            disabled={rolling}
            onClick={onAskReset}
          >
            <span>↺ 待机</span>
            <small>清空揭晓</small>
          </button>
        </div>
        {active && (
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            disabled={rolling || cueBusy}
            onClick={() => void onReturnToStage()}
          >
            切回抽奖大屏（收起当前 PPT / 幕间）
          </button>
        )}
      </section>
    </>
  )
}
