import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { setDisplayTarget } from '../lib/api'
import { usePool, useEffectiveBatch, useUsedCounts, useCurrentPrize } from '../hooks/useLottery'
import { analyzeDeptDrawStrategy, isBoostEligiblePrize, isUniqueDeptPrize } from '../lib/draw'
import { SFX_LABELS, playSfx } from '../lib/audio'
import { toast } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Field, Section } from './ui'
import type { SfxKey } from '../store/types'

const SFX_ORDER: SfxKey[] = ['chime', 'bell', 'fanfare', 'drumroll']

export function ConsoleSection() {
  const prizes = useStore((s) => s.prizes)
  const people = useStore((s) => s.people)
  const batch = useStore((s) => s.batch)
  const stepBatch = useStore((s) => s.stepBatch)
  const updateDraw = useStore((s) => s.updateDraw)
  const syncBatchToPrize = useStore((s) => s.syncBatchToPrize)
  const draw = useStore((s) => s.draw)
  const records = useStore((s) => s.records)
  const selectedPrizeId = useStore((s) => s.selectedPrizeId)
  const setSelectedPrize = useStore((s) => s.setSelectedPrize)

  const pool = usePool()
  const prize = useCurrentPrize()
  const effective = useEffectiveBatch()
  const usedCounts = useUsedCounts()
  /** 当前这一轮的部门保底 / 一至四等奖提权 / 二至四等奖不重复部门策略（特等奖纯随机） */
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
  /** 当前选中奖项的历史已中奖人员（切回已抽过的奖项时可直接查看） */
  const prizeWinners = useMemo(
    () => records.filter((r) => r.prizeId === prize.id).map((r) => r.person),
    [records, prize.id],
  )
  const previewWinners = phase === 'done' && winners.length > 0 ? winners : phase === 'idle' ? prizeWinners : []
  const previewLabel = phase === 'done' && winners.length > 0 ? '本轮中奖名单' : '本奖项已中奖名单'
  const peers = useLive((s) => s.peers)
  const startDraw = useLive((s) => s.startDraw)
  const stopDraw = useLive((s) => s.stopDraw)
  const resetLive = useLive((s) => s.resetLive)
  const sendCmd = useLive((s) => s.sendCmd)

  const [askReset, setAskReset] = useState(false)
  const [stopReady, setStopReady] = useState(false)
  const preparingDraw = useRef(false)
  const storageMode = useStorage((s) => s.mode)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const rolling = phase === 'rolling'

  useEffect(() => {
    if (!rolling) {
      setStopReady(false)
      return
    }
    const timer = setTimeout(() => setStopReady(true), 900)
    return () => clearTimeout(timer)
  }, [rolling])

  const handleDraw = async () => {
    if (rolling) {
      if (!stopReady) return
      stopDraw()
      return
    }
    if (effective <= 0) {
      toast('当前奖项已抽完，或没有可参与人员')
      return
    }
    if (preparingDraw.current) return
    preparingDraw.current = true
    try {
      if (storageMode === 'json') await setDisplayTarget('stage')
      startDraw()
      if (!stageOnline) toast('大屏未连接，本轮结果会在打开大屏后同步显示')
    } catch (error) {
      toast(error instanceof Error ? error.message : '无法切换到抽奖大屏')
    } finally { preparingDraw.current = false }
  }

  // 该奖项本轮最多能抽几个
  const capReason =
    effective === 0
      ? (usedCounts[prize.id] ?? 0) >= prizeLimit(prize)
        ? '该奖项已抽满'
        : '没有可参与抽奖的人员'
      : effective < batch
        ? `受抽出量 / 抽奖池限制，本轮实际抽 ${effective} 人`
        : ''

  return (
    <>
      <div className={`console-stage${rolling ? ' is-rolling' : ''}`}>
        <div className="live-badge">
          <i className="pulse" />
          {rolling ? '抽奖进行中' : phase === 'done' ? '本轮已揭晓' : '待机中'}
          <span style={{ color: 'var(--muted-dim)', letterSpacing: 0 }}>
            · 大屏{stageOnline ? '已连接' : '未连接'}
          </span>
        </div>

        <h2 style={{ fontSize: 22, marginBottom: 6 }}>
          {prize.name}
          <span style={{ fontSize: 13, color: 'var(--muted)', marginLeft: 10, letterSpacing: 0 }}>
            {prize.gift} · 剩余 {Math.max(0, prizeLimit(prize) - (usedCounts[prize.id] ?? 0))} 名
          </span>
        </h2>

        <div className="console-actions">
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>本轮抽取</span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => stepBatch(-1)}
            disabled={rolling || batch <= 1}
          >
            −
          </button>
          <strong style={{ fontSize: 18, minWidth: 26, textAlign: 'center' }}>{batch}</strong>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => stepBatch(1)}
            disabled={rolling || batch >= draw.batchMax}
          >
            ＋
          </button>
          <span style={{ fontSize: 12, color: 'var(--muted-dim)' }}>上限 {draw.batchMax} 人</span>
          {draw.batchMax < prizeLimit(prize) && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={rolling}
              onClick={() => {
                updateDraw({ batchMax: prizeLimit(prize) })
                syncBatchToPrize()
              }}
            >
              调至 {prizeLimit(prize)} 人
            </button>
          )}

          <button
            type="button"
            className={rolling ? 'btn btn-danger' : 'btn btn-primary'}
            style={{ marginLeft: 'auto' }}
            onClick={handleDraw}
            disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
          >
            {rolling ? (stopReady ? '■ 停止 · 揭晓' : '幸运汇聚中…') : '▶ 开始抽奖'}
          </button>
        </div>

        {capReason && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 12 }}>{capReason}</p>
        )}

        {deptStrategy.mode !== 'off' && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: capReason ? 6 : 12 }}>
            {deptStrategy.mode === 'coverage'
              ? deptStrategy.smallDeptNames.length > 0
                ? `部门保底已生效：本轮 ${effective} 名额 ≥ ${deptStrategy.groupCount} 个分组（含 ${deptStrategy.smallDeptNames.length} 个不满 ${deptStrategy.smallDeptThreshold} 人小部门合并为 1 组），每组至少 1 人中奖`
                : `部门保底已生效：本轮 ${effective} 个名额 ≥ ${deptStrategy.groupCount} 个部门，每个部门至少 1 人中奖`
              : deptStrategy.mode === 'top4-boost'
                ? `一至四等奖自适应倾斜已生效：${deptStrategy.boostedGroups.map((g) => `${g.label}(${g.multiplier.toFixed(1)}×)`).join('、')}${deptStrategy.uniqueDept ? '（本奖不重复部门）' : ''}`
                : `本轮 ${effective} 个名额 < ${deptStrategy.groupCount} 个保底分组，将全随机抽取${deptStrategy.uniqueDept ? '（本奖不重复部门）' : ''}`}
          </p>
        )}

        {previewWinners.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--muted-dim)', marginBottom: 6 }}>
              {previewLabel}（{previewWinners.length} 人）
            </div>
            <div className="winner-preview" style={{ marginTop: 0 }}>
              {previewWinners.map((w, i) => (
                <span className="chip" key={`${w.id}-${i}`}>
                  {w.name}
                  {w.dept ? ` · ${w.dept}` : ''}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <Section title="奖项切换" sub="本轮抽哪个奖，大屏会同步高亮">
        <div className="row">
          {prizes.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`btn ${p.id === selectedPrizeId ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => {
                /*
                  揭晓态下大屏的高亮与中央显示跟的是「上一轮抽的奖项」，
                  只改 selectedPrizeId 大屏看不出变化（人数会变、奖项名不动）。
                  所以揭晓后切奖项都先让会话回到待机。
                */
                if (phase === 'done') resetLive()
                setSelectedPrize(p.id)
              }}
              disabled={rolling}
            >
              {p.name}
              <span style={{ opacity: 0.65, fontSize: 12, fontWeight: 400 }}>
                {usedCounts[p.id] ?? 0}/{prizeLimit(p)}
              </span>
            </button>
          ))}
        </div>
        <p className="hint" style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 12 }}>
          抽奖池当前有 <b style={{ color: 'var(--gold)' }}>{pool.length}</b> 人可参与；已产生{' '}
          {records.length} 条中奖记录。
        </p>
      </Section>

      <Section
        title="远程控制大屏"
        sub="REMOTE"
        actions={
          <>
            <Link className="btn btn-ghost btn-sm" to="/admin/remote">◉ 手机扫码遥控</Link>
            <Link className="btn btn-ghost btn-sm" to="/stage" target="_blank" rel="noreferrer">打开大屏 ↗</Link>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => sendCmd({ kind: 'fullscreen' })}
            disabled={!stageOnline}
          >
            ⛶ 大屏全屏
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => sendCmd({ kind: 'bgm', action: 'toggle' })}
            disabled={!stageOnline}
          >
            ♫ 背景音乐 播放 / 暂停
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setAskReset(true)}>
            ↺ 大屏回到待机
          </button>
        </div>

        <Field label="在大屏上试听音效" hint="音效会同时在本机播放，用于确认效果">
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className="sfx-chip"
                onClick={() => {
                  playSfx(key, useStore.getState().audio.sfxVolume)
                  sendCmd({ kind: 'sfx', sfx: key })
                }}
                disabled={!stageOnline}
              >
                ▶ {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </Field>

        {!stageOnline && (
          <p style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            尚未检测到已打开的大屏页面。新开一个窗口访问 <span className="code-line">#/stage</span>{' '}
            后，这里的远程按钮会自动可用。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={askReset}
        title="让大屏回到待机？"
        message="这只影响大屏当前的显示状态（回到「好运，即将揭晓」），不会删除任何中奖记录或名单数据。"
        confirmText="回到待机"
        onConfirm={() => {
          resetLive()
          setAskReset(false)
          toast('大屏已回到待机状态')
        }}
        onCancel={() => setAskReset(false)}
      />
    </>
  )
}
