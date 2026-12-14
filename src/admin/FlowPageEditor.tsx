import { useEffect, useMemo, useRef, useState } from 'react'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { nativeDeckOf, reorderSelection, sourcePagesOf } from '../lib/flow'
import type { FlowDeck, FlowSlidePage, FlowStep, Prize } from '../store/types'

function Thumb({ id, alt }: { id: string; alt: string }) {
  const url = useAssetUrl(id)
  return url
    ? <img src={url} alt={alt} loading="lazy" />
    : <span className="slide-thumb-empty" aria-hidden />
}

export type InsertFlowDraft =
  | { kind: 'lottery'; title: string; prizeId: string | null }
  | { kind: 'interlude'; title: string }
  | { kind: 'slides'; title: string }
  | { kind: 'pptx'; file: File }

type InsertKind = InsertFlowDraft['kind']

type Props = {
  step: FlowStep
  decks: FlowDeck[]
  prizes: Prize[]
  busy?: boolean
  initialInsertOpen?: boolean
  onPatch: (patch: Partial<FlowStep>) => void
  onInsertFlow: (splitAtSelectedIndex: number, draft: InsertFlowDraft) => void | Promise<void>
  onImportPptx: (file: File) => void
  onImportImages: (files: File[]) => void
  onClose: () => void
}

/**
 * 环节的选页与插流程面板。
 *
 * 四件事：
 * 1. 本环节的页可以勾选 / 取消（取消只是不上屏，页仍留在来源清单里，随时勾回来）
 * 2. 可在任意已上屏页的前/后直接插入抽奖、幕间或新 PPT，系统自动将当前 PPT 拆分为前后两段
 * 3. 可以从素材库里挑同一份 PPT 的另外几页加进来 —— 第二轮不用再导入一次
 * 4. 可以继续追加导入新的 PPTX 或图片到本环节
 */
export function FlowPageEditor({
  step,
  decks,
  prizes,
  busy = false,
  initialInsertOpen = false,
  onPatch,
  onInsertFlow,
  onImportPptx,
  onImportImages,
  onClose,
}: Props) {
  const library = useMemo(() => sourcePagesOf(step), [step])
  const selected = useMemo(() => new Set(step.slideAssetIds), [step])
  const selectedIndexByAsset = useMemo(
    () => new Map(step.slideAssetIds.map((assetId, idx) => [assetId, idx])),
    [step.slideAssetIds],
  )
  const pageByAsset = useMemo(
    () => new Map(library.map((page, idx) => [page.assetId, { page, sourceIndex: idx }])),
    [library],
  )

  const [tab, setTab] = useState<'current' | 'library'>('current')
  const [deckId, setDeckId] = useState(() => decks[0]?.id ?? '')
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(1)
  const [deckFrom, setDeckFrom] = useState(1)
  const [deckTo, setDeckTo] = useState(1)

  const [insertOpen, setInsertOpen] = useState(initialInsertOpen)
  const [insertPos, setInsertPos] = useState(() => (step.slideAssetIds.length > 0 ? 1 : 0))
  const [insertKind, setInsertKind] = useState<InsertKind>('lottery')
  const [insertPrizeId, setInsertPrizeId] = useState(() => prizes[0]?.id ?? '')
  const [insertTitle, setInsertTitle] = useState(() => prizes[0]?.name ? `抽奖 · ${prizes[0].name}` : '抽奖环节')

  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const insertPptInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (initialInsertOpen) {
      setTab('current')
      setInsertOpen(true)
    }
  }, [initialInsertOpen, step.id])

  useEffect(() => {
    setInsertPos((prev) => Math.max(0, Math.min(step.slideAssetIds.length, prev)))
  }, [step.slideAssetIds.length])

  useEffect(() => {
    if (!insertPrizeId && prizes[0]?.id) {
      setInsertPrizeId(prizes[0].id)
    }
  }, [insertPrizeId, prizes])

  const activeDeck = decks.find((deck) => deck.id === deckId) ?? decks[0] ?? null
  const nativeDeck = nativeDeckOf(step)

  const commit = (pages: FlowSlidePage[], selection: readonly string[]) => {
    onPatch({
      sourcePages: pages,
      slideAssetIds: reorderSelection({ ...step, sourcePages: pages }, selection),
    })
  }

  const toggle = (assetId: string) => {
    const next = new Set(step.slideAssetIds)
    if (next.has(assetId)) next.delete(assetId)
    else next.add(assetId)
    commit(library, [...next])
  }

  const keepRange = () => {
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    commit(library, library.slice(lo - 1, hi).map((page) => page.assetId))
  }

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= library.length) return
    const pages = [...library]
    ;[pages[index], pages[target]] = [pages[target], pages[index]]
    commit(pages, step.slideAssetIds)
  }

  const drop = (assetId: string) => {
    commit(
      library.filter((page) => page.assetId !== assetId),
      step.slideAssetIds.filter((id) => id !== assetId),
    )
  }

  const addFromDeck = () => {
    if (!activeDeck) return
    const known = new Set(library.map((page) => page.assetId))
    const fresh = activeDeck.pages.filter((page) => picked.has(page.assetId) && !known.has(page.assetId))
    if (!fresh.length) return
    commit([...library, ...fresh], [...step.slideAssetIds, ...fresh.map((page) => page.assetId)])
    setPicked(new Set())
    setTab('current')
  }

  const pickDeckRange = () => {
    if (!activeDeck) return
    const lo = Math.min(deckFrom, deckTo)
    const hi = Math.max(deckFrom, deckTo)
    setPicked(new Set(activeDeck.pages.slice(lo - 1, hi).map((page) => page.assetId)))
  }

  const switchInsertKind = (kind: InsertKind) => {
    setInsertKind(kind)
    if (kind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? prizes[0]
      setInsertPrizeId(chosen?.id ?? '')
      setInsertTitle(chosen ? `抽奖 · ${chosen.name}` : '抽奖环节')
    } else if (kind === 'interlude') {
      setInsertTitle('接下来更精彩')
    } else if (kind === 'slides') {
      setInsertTitle('PPT 环节')
    }
  }

  const openInsertAfterSlide = (selectedIdx: number) => {
    setTab('current')
    setInsertPos(selectedIdx + 1)
    setInsertOpen(true)
  }

  const clampedPos = Math.max(0, Math.min(step.slideAssetIds.length, insertPos))
  const willSplit = clampedPos > 0 && clampedPos < step.slideAssetIds.length

  const formatPositionOption = (pos: number) => {
    if (pos === 0) return '本环节之前（第 1 页前）'
    const assetId = step.slideAssetIds[pos - 1]
    const info = assetId ? pageByAsset.get(assetId) : undefined
    const orig = info?.page.pptxPage ? ` · 原 P${info.page.pptxPage}` : ''
    const suffix = pos === step.slideAssetIds.length ? '（本环节末尾）' : ''
    return `第 ${pos} 页后${orig}${suffix}`
  }

  const submitInsert = () => {
    if (insertKind === 'pptx') {
      insertPptInput.current?.click()
      return
    }
    const cleanTitle = insertTitle.trim()
    if (insertKind === 'lottery') {
      const chosen = prizes.find((p) => p.id === insertPrizeId) ?? null
      void onInsertFlow(clampedPos, {
        kind: 'lottery',
        title: cleanTitle || (chosen ? `抽奖 · ${chosen.name}` : '抽奖环节'),
        prizeId: chosen?.id ?? null,
      })
    } else if (insertKind === 'interlude') {
      void onInsertFlow(clampedPos, {
        kind: 'interlude',
        title: cleanTitle || '接下来更精彩',
      })
    } else {
      void onInsertFlow(clampedPos, {
        kind: 'slides',
        title: cleanTitle || 'PPT 环节',
      })
    }
  }

  return (
    <div className="flow-pages">
      <div className="flow-pages-head">
        <div className="flow-pages-tabs">
          <button type="button" className={`chip${tab === 'current' ? ' on' : ''}`} onClick={() => setTab('current')}>
            本环节选页
          </button>
          <button type="button" className={`chip${tab === 'library' ? ' on' : ''}`} onClick={() => setTab('library')}>
            从素材库添加
          </button>
        </div>
        <span className="flow-pages-count">
          上屏 {step.slideAssetIds.length} / 来源 {library.length} 页
        </span>
        <button
          type="button"
          className={`btn btn-sm ${insertOpen ? 'btn-primary' : 'btn-outline'}`}
          disabled={busy}
          onClick={() => { setTab('current'); setInsertOpen((open) => !open) }}
        >
          {insertOpen ? '收起插入栏' : '＋ 在任意页插入流程'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>收起</button>
      </div>

      {tab === 'current' ? (
        <>
          {insertOpen && (
            <form
              className="flow-insert-bar"
              onSubmit={(e) => {
                e.preventDefault()
                submitInsert()
              }}
            >
              <input
                ref={insertPptInput}
                type="file"
                accept=".pptx"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void onInsertFlow(clampedPos, { kind: 'pptx', file })
                  e.target.value = ''
                }}
              />
              <label>插入位置
                <select
                  aria-label="选择在 PPT 的哪一页插入流程"
                  value={clampedPos}
                  disabled={busy}
                  onChange={(e) => setInsertPos(Number(e.target.value))}
                >
                  {Array.from({ length: step.slideAssetIds.length + 1 }, (_, pos) => (
                    <option key={pos} value={pos}>{formatPositionOption(pos)}</option>
                  ))}
                </select>
              </label>
              <div className="flow-reuse-modes" role="group" aria-label="插入的流程类型">
                <button type="button" className={`chip${insertKind === 'lottery' ? ' on' : ''}`} aria-pressed={insertKind === 'lottery'} onClick={() => switchInsertKind('lottery')}>抽奖环节</button>
                <button type="button" className={`chip${insertKind === 'interlude' ? ' on' : ''}`} aria-pressed={insertKind === 'interlude'} onClick={() => switchInsertKind('interlude')}>幕间页</button>
                <button type="button" className={`chip${insertKind === 'pptx' ? ' on' : ''}`} aria-pressed={insertKind === 'pptx'} onClick={() => switchInsertKind('pptx')}>导入新 PPT</button>
                <button type="button" className={`chip${insertKind === 'slides' ? ' on' : ''}`} aria-pressed={insertKind === 'slides'} onClick={() => switchInsertKind('slides')}>空白 PPT</button>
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
              {insertKind !== 'pptx' && (
                <label>标题
                  <input
                    className="flow-insert-title"
                    aria-label="插入环节的标题"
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
              <p className="flow-reuse-hint">
                {willSplit
                  ? `将在${formatPositionOption(clampedPos)}把本 PPT 自动拆分为前后两段并插入新流程，原生 PowerPoint 放映继续共用同一窗口。也可直接点下方任意缩略图的「＋ 此页后插流程」。`
                  : '将在本 PPT 环节的边界处直接插入新流程（不拆分当前页码段）。也可以点击下方任意缩略图的「＋ 此页后插流程」快速定位。'}
              </p>
            </form>
          )}

          <div className="flow-pages-bar">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => commit(library, library.map((p) => p.assetId))}>全选</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => commit(library, [])}>全不选</button>
            <label className="range-picker">只保留第
              <input type="number" min={1} max={library.length} value={from} aria-label="区间起始页" onChange={(e) => setFrom(Number(e.target.value) || 1)} />
              –<input type="number" min={1} max={library.length} value={to} aria-label="区间结束页" onChange={(e) => setTo(Number(e.target.value) || 1)} />
              页
              <button type="button" className="btn btn-outline btn-sm" onClick={keepRange}>应用</button>
            </label>
          </div>
          {library.length === 0 ? (
            <p className="hint">这一环节还没有页。切到「从素材库添加」挑页，或直接追加导入。</p>
          ) : (
            <div className="slide-thumbs">
              {library.map((page, index) => {
                const selectedIdx = selectedIndexByAsset.get(page.assetId)
                const isInsertAnchor = insertOpen && selectedIdx !== undefined && clampedPos === selectedIdx + 1
                return (
                  <div
                    key={page.assetId}
                    className={`slide-thumb${selected.has(page.assetId) ? ' on' : ''}${isInsertAnchor ? ' insert-anchor' : ''}`}
                  >
                    <label className="slide-thumb-pick">
                      <input type="checkbox" checked={selected.has(page.assetId)} onChange={() => toggle(page.assetId)} />
                      <Thumb id={page.assetId} alt={`第 ${index + 1} 页`} />
                    </label>
                    <div className="slide-thumb-meta">
                      <span>第 {index + 1} 页{page.pptxPage ? ` · 原 ${page.pptxPage}` : ''}</span>
                      <span className="slide-thumb-ops">
                        <button type="button" aria-label={`上移第 ${index + 1} 页`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                        <button type="button" aria-label={`下移第 ${index + 1} 页`} disabled={index === library.length - 1} onClick={() => move(index, 1)}>↓</button>
                        <button type="button" aria-label={`从本环节移除第 ${index + 1} 页`} onClick={() => drop(page.assetId)}>✕</button>
                      </span>
                    </div>
                    {selectedIdx !== undefined && (
                      <button
                        type="button"
                        className={`slide-thumb-insert${isInsertAnchor ? ' active' : ''}`}
                        disabled={busy}
                        onClick={() => openInsertAfterSlide(selectedIdx)}
                      >
                        {isInsertAnchor ? '▼ 将在此页后插入' : '＋ 此页后插流程'}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flow-pages-bar">
            {decks.length === 0 ? (
              <span className="hint">还没有 PPT 素材。先导入一份 PPTX，之后每个环节都能从里面挑页。</span>
            ) : (
              <>
                <select aria-label="选择素材" value={activeDeck?.id ?? ''} onChange={(e) => {
                  setDeckId(e.target.value)
                  setPicked(new Set())
                }}>
                  {decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}（{deck.pages.length} 页）</option>)}
                </select>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPicked(new Set(activeDeck?.pages.map((p) => p.assetId) ?? []))}>全选</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setPicked(new Set())}>清空</button>
                <label className="range-picker">第
                  <input type="number" min={1} max={activeDeck?.pages.length ?? 1} value={deckFrom} aria-label="素材起始页" onChange={(e) => setDeckFrom(Number(e.target.value) || 1)} />
                  –<input type="number" min={1} max={activeDeck?.pages.length ?? 1} value={deckTo} aria-label="素材结束页" onChange={(e) => setDeckTo(Number(e.target.value) || 1)} />
                  页
                  <button type="button" className="btn btn-outline btn-sm" onClick={pickDeckRange}>选中</button>
                </label>
                <button type="button" className="btn btn-primary btn-sm" disabled={!picked.size} onClick={addFromDeck}>
                  添加 {picked.size} 页到本环节
                </button>
              </>
            )}
          </div>
          {activeDeck && (
            <div className="slide-thumbs">
              {activeDeck.pages.map((page, index) => {
                const already = library.some((item) => item.assetId === page.assetId)
                return (
                  <div key={page.assetId} className={`slide-thumb${picked.has(page.assetId) ? ' on' : ''}${already ? ' dup' : ''}`}>
                    <label className="slide-thumb-pick">
                      <input type="checkbox" checked={picked.has(page.assetId)} onChange={() => setPicked((set) => {
                        const next = new Set(set)
                        if (next.has(page.assetId)) next.delete(page.assetId)
                        else next.add(page.assetId)
                        return next
                      })} />
                      <Thumb id={page.assetId} alt={`素材第 ${index + 1} 页`} />
                    </label>
                    <div className="slide-thumb-meta">
                      <span>第 {index + 1} 页{already ? ' · 已在本环节' : ''}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      <div className="flow-pages-bar">
        <input ref={pptInput} type="file" accept=".pptx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportPptx(f); e.target.value = '' }} />
        <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) onImportImages(files); e.target.value = '' }} />
        <button type="button" className="btn btn-outline btn-sm" onClick={() => pptInput.current?.click()}>＋ 追加导入 PPTX</button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => imageInput.current?.click()}>＋ 追加导入图片</button>
        <span className="hint">
          {step.pptxAssetId && !nativeDeck
            ? '本环节含多来源页，原生放映会自动退回静态图片播放。'
            : '取消勾选只是不上屏，页仍留在来源清单里，随时能勾回来。'}
        </span>
      </div>
    </div>
  )
}
