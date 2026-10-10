import { useMemo, useRef, useState } from 'react'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { nativeDeckOf, reorderSelection, sourcePagesOf } from '../lib/flow'
import type { FlowDeck, FlowSlidePage, FlowStep } from '../store/types'

function Thumb({ id, alt }: { id: string; alt: string }) {
  const url = useAssetUrl(id)
  return url
    ? <img src={url} alt={alt} loading="lazy" />
    : <span className="slide-thumb-empty" aria-hidden />
}

type Props = {
  step: FlowStep
  decks: FlowDeck[]
  onPatch: (patch: Partial<FlowStep>) => void
  onImportPptx: (file: File) => void
  onImportImages: (files: File[]) => void
  onClose: () => void
}

/**
 * 环节的选页面板。
 *
 * 三件事：
 * 1. 本环节的页可以勾选 / 取消（取消只是不上屏，页仍留在来源清单里，随时勾回来）
 * 2. 可以从素材库里挑同一份 PPT 的另外几页加进来 —— 第二轮不用再导入一次
 * 3. 可以继续追加导入新的 PPTX 或图片到本环节
 */
export function FlowPageEditor({ step, decks, onPatch, onImportPptx, onImportImages, onClose }: Props) {
  const library = useMemo(() => sourcePagesOf(step), [step])
  const selected = useMemo(() => new Set(step.slideAssetIds), [step])
  const [tab, setTab] = useState<'current' | 'library'>('current')
  const [deckId, setDeckId] = useState(() => decks[0]?.id ?? '')
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(1)
  const [deckFrom, setDeckFrom] = useState(1)
  const [deckTo, setDeckTo] = useState(1)
  const pptInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)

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
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>收起</button>
      </div>

      {tab === 'current' ? (
        <>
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
              {library.map((page, index) => (
                <div key={page.assetId} className={`slide-thumb${selected.has(page.assetId) ? ' on' : ''}`}>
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
                </div>
              ))}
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
