import { useState } from 'react'
import { nativePageOf, startIndexOf } from '../lib/flow'
import type { EventFlow, FlowDeck, FlowStep, Person, Phase, Prize } from '../store/types'

export function RemoteFlowTab({
  flow,
  active,
  activeIndex,
  reusableDecks,
  prizes,
  prize,
  remaining,
  effective,
  phase,
  rolling,
  stopReady,
  winners,
  cueBusy,
  nativeRunning,
  nativeClick,
  onActivate,
  onChangeStep,
  onTurnSlide,
  onPlayDeckPage,
  onDraw,
  onOpenLotteryTab,
}: {
  flow: EventFlow
  active: FlowStep | null
  activeIndex: number
  reusableDecks: FlowDeck[]
  prizes: Prize[]
  prize: Prize
  remaining: number
  effective: number
  phase: Phase
  rolling: boolean
  stopReady: boolean
  winners: Person[]
  cueBusy: boolean
  nativeRunning: boolean
  nativeClick: { index: number; count: number } | null
  onActivate: (id: string | null, slideIndex?: number) => Promise<void>
  onChangeStep: (delta: -1 | 1) => void
  onTurnSlide: (delta: -1 | 1) => Promise<void>
  onPlayDeckPage: (deck: FlowDeck, originalPage: number) => void
  onDraw: () => Promise<void>
  onOpenLotteryTab: () => void
}) {
  const [playerDeckId, setPlayerDeckId] = useState('')
  const [playerPage, setPlayerPage] = useState(1)

  const playerDeck = reusableDecks.find((deck) => deck.id === playerDeckId) ?? reusableDecks[0] ?? null
  const playerPageValue = playerDeck?.pages.some((page, index) => (page.pptxPage ?? index + 1) === playerPage)
    ? playerPage
    : playerDeck?.pages[0]?.pptxPage ?? 1

  return (
    <>
      <section className="remote-card highlight">
        <div className="remote-card-head">
          <h2>当前大屏画面</h2>
          <small>
            {activeIndex >= 0
              ? `第 ${activeIndex + 1} / ${flow.steps.length} 环节`
              : active
                ? '直接播放 PPT'
                : '自由抽奖'}
          </small>
        </div>
        <div className="remote-now-title">{active ? active.title : '抽奖大屏'}</div>
        <div className="remote-now-sub">
          {active?.kind === 'slides'
            ? `${active.nativePlayback ? `原 PPT 第 ${nativePageOf(active, flow.slideIndex)} 页` : ''}${active.slideAssetIds.length > 1 ? `${active.nativePlayback ? ' · ' : ''}${activeIndex < 0 ? '整份 PPT' : '本环节'} ${flow.slideIndex + 1} / ${active.slideAssetIds.length} 页` : (active.nativePlayback ? '' : '单页图片')}${nativeRunning && nativeClick?.count ? ` · 动画 ${nativeClick.index}/${nativeClick.count}` : ''}`
            : active?.kind === 'lottery'
              ? `抽奖环节 · ${prizes.find((p) => p.id === active.prizeId)?.name ?? prize.name}（剩余 ${remaining} 名）`
              : active?.kind === 'interlude'
                ? '幕间过渡画面'
                : `${prize.name} · ${prize.gift} · 剩余 ${remaining} 名`}
        </div>

        {active?.kind === 'slides' && (
          <>
            <div className="remote-grid-2">
              <button
                type="button"
                className="remote-big-btn"
                disabled={cueBusy || (!active.nativePlayback && flow.slideIndex <= 0 && activeIndex <= 0)}
                onClick={() => void onTurnSlide(-1)}
              >
                <span>← 上一动画 / 页</span>
                <small>回退一步</small>
              </button>
              <button
                type="button"
                className="remote-big-btn primary"
                disabled={cueBusy}
                onClick={() => void onTurnSlide(1)}
              >
                <span>下一动画 / 页 →</span>
                <small>末页自动进下一环节</small>
              </button>
            </div>

            {active.slideAssetIds.length > 1 && (
              <div className="remote-select-row">
                <span className="remote-now-label">{active.nativePlayback ? '跳到原 PPT' : '跳到页码'}</span>
                <select
                  aria-label="跳到指定幻灯片页码"
                  value={flow.slideIndex + 1}
                  disabled={cueBusy}
                  onChange={(e) => {
                    const page = Number(e.target.value)
                    void onActivate(active.id, page - 1)
                  }}
                >
                  {active.slideAssetIds.map((_, index) => (
                    <option key={index} value={index + 1}>
                      第 {active.nativePlayback ? nativePageOf(active, index) : index + 1} 页
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        {(active?.kind === 'lottery' || !active) && (
          <button
            type="button"
            className={`remote-cta ${rolling ? 'remote-cta-stop' : 'remote-cta-start'}`}
            disabled={(rolling && !stopReady) || (!rolling && effective === 0)}
            onClick={() => void onDraw()}
          >
            {rolling
              ? stopReady
                ? '■ 停止 · 揭晓中奖'
                : '幸运汇聚中…'
              : `▶ 开始抽「${prize.name}」(${effective}人)`}
          </button>
        )}

        {phase === 'done' && winners.length > 0 && (!active || active.kind === 'lottery') && (
          <div className="remote-winners">
            {winners.map((w) => (
              <span className="remote-winner-chip" key={w.id}>
                {w.name}
                {w.dept ? ` · ${w.dept}` : ''}
              </span>
            ))}
          </div>
        )}

        <div className="remote-grid-2">
          <button
            type="button"
            className="remote-big-btn"
            disabled={rolling || cueBusy || activeIndex <= 0}
            onClick={() => onChangeStep(-1)}
          >
            <span>← 上一环节</span>
          </button>
          <button
            type="button"
            className="remote-big-btn primary"
            disabled={
              rolling ||
              cueBusy ||
              (active ? activeIndex < 0 || !flow.steps[activeIndex + 1] : !flow.steps.length)
            }
            onClick={() => onChangeStep(1)}
          >
            <span>{active ? '下一环节 →' : '开始流程 →'}</span>
          </button>
        </div>

        <div className="remote-grid-2">
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            disabled={rolling || cueBusy || !active}
            onClick={() => void onActivate(null)}
          >
            返回抽奖大屏
          </button>
          <button
            type="button"
            className="btn btn-outline"
            style={{ minHeight: 42 }}
            onClick={onOpenLotteryTab}
          >
            切奖 / 调人数 →
          </button>
        </div>
      </section>

      <section className="remote-card">
        <div className="remote-card-head">
          <h2>演出流程清单</h2>
          <small>{flow.steps.length} 个环节 · 点「上屏」直达</small>
        </div>

        {flow.steps.length === 0 ? (
          <p className="remote-hint">
            尚未编排流程。可先在电脑端「流程编排」导入 PPT 与添加环节，或直接切到上方「抽奖 / 切奖」页控制抽奖。
          </p>
        ) : (
          <ol className="remote-step-list">
            {flow.steps.map((step, index) => {
              const isCurrent = step.id === flow.activeStepId
              const prizeName = step.kind === 'lottery'
                ? prizes.find((p) => p.id === step.prizeId)?.name ?? '未指定奖项'
                : ''
              return (
                <li key={step.id} className={`remote-step-item${isCurrent ? ' active' : ''}`}>
                  <span className="remote-step-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="remote-step-kind">
                    {step.kind === 'slides' ? 'PPT' : step.kind === 'lottery' ? '抽奖' : '幕间'}
                  </span>
                  <div className="remote-step-main">
                    <strong>{step.title}</strong>
                    <small>
                      {step.kind === 'slides'
                        ? (step.slideAssetIds.length === 1 && step.pptxAssetId
                          ? `原 PPT 第 ${nativePageOf(step, 0)} 页`
                          : `共 ${step.slideAssetIds.length} 页`)
                        : step.kind === 'lottery'
                          ? prizeName
                          : '幕间过渡页'}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${isCurrent ? 'btn-primary' : 'btn-outline'}`}
                    style={{ minHeight: 36 }}
                    disabled={rolling || cueBusy || (step.kind === 'slides' && !step.slideAssetIds.length)}
                    onClick={() => void onActivate(step.id, startIndexOf(step))}
                  >
                    {isCurrent ? '重播' : '上屏'}
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {playerDeck && (
        <section className="remote-card">
          <div className="remote-card-head">
            <h2>直接播放已导入 PPT</h2>
            <small>任意页直跳</small>
          </div>
          <div className="remote-select-row">
            <select
              aria-label="选择直接播放的 PPT"
              value={playerDeck.id}
              disabled={cueBusy}
              onChange={(e) => {
                setPlayerDeckId(e.target.value)
                setPlayerPage(1)
              }}
            >
              {reusableDecks.map((deck) => (
                <option key={deck.id} value={deck.id}>
                  {deck.name}（{deck.pages.length} 页）
                </option>
              ))}
            </select>
            <select
              aria-label="选择原始页码"
              style={{ maxWidth: 112 }}
              value={playerPageValue}
              disabled={cueBusy}
              onChange={(e) => setPlayerPage(Number(e.target.value))}
            >
              {playerDeck.pages.map((page, index) => (
                <option key={page.assetId} value={page.pptxPage ?? index + 1}>
                  第 {page.pptxPage ?? index + 1} 页
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ minHeight: 44 }}
            disabled={rolling || cueBusy}
            onClick={() => onPlayDeckPage(playerDeck, playerPageValue)}
          >
            播放 / 跳到此页
          </button>
        </section>
      )}
    </>
  )
}
