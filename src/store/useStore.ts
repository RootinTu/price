import { create } from 'zustand'
import type {
  AudioSettings,
  BackgroundSettings,
  DrawSettings,
  EventFlow,
  FlowDeck,
  LotteryData,
  Person,
  Prize,
  FlowSlidePage,
  FlowStep,
  StageCopy,
  WinRecord,
} from './types'
import { activeFlowStep, normalizePages, sourcePagesOf } from '../lib/flow'
import { resolvePrizeEffect } from '../lib/prizeEffect'
import { demoPeople } from '../lib/csv'
import { uid } from '../lib/random'
import { DEFAULT_COPY } from '../lib/theme'

/** 离线兜底用的 localStorage key（同时也是旧版本的存储位置，做了兼容读取） */
export const STORAGE_KEY = 'lucky-night-v1'

/** 客户端标识：区分「大屏」和「管理端」两个窗口 */
export const CLIENT_ID = uid()

export const DEFAULT_PRIZES: Prize[] = [
  { id: 'p1', name: '特等奖', gift: '年度惊喜大奖', total: 1, maxDraw: 1 },
  { id: 'p2', name: '一等奖', gift: '高端平板电脑', total: 3, maxDraw: 3 },
  { id: 'p3', name: '二等奖', gift: '无线降噪耳机', total: 10, maxDraw: 10 },
  { id: 'p4', name: '三等奖', gift: '新年心意礼盒', total: 30, maxDraw: 30 },
]

const DEFAULT_FLOW: EventFlow = { steps: [], activeStepId: null, slideIndex: 0 }

const DEFAULT_AUDIO: AudioSettings = {
  bgmEnabled: false,
  bgmVolume: 0.45,
  bgmLoop: true,
  bgmAssetId: null,
  bgmName: '',
  bgmAutoplay: true,
  sfxEnabled: true,
  sfxVolume: 0.7,
  rollSfx: 'tick',
  winSfx: 'fanfare',
}

const DEFAULT_BACKGROUND: BackgroundSettings = {
  presetId: 'violet',
  imageAssetId: null,
  imageName: '',
  imageOpacity: 100,
  imageBlur: 0,
  dim: 0,
  spotlight: true,
}

const DEFAULT_DRAW: DrawSettings = {
  batchMax: 30,
  rollInterval: 90,
  autoStopSeconds: 0,
  maxWinsPerPerson: 1,
  revealDelay: 90,
  confetti: true,
  soundOnDraw: true,
  deptCoverage: true,
}

/** 无后端时的兜底初始数据（有后端时以 data/*.json 为准） */
export function initialData(): LotteryData {
  return {
    copy: { ...DEFAULT_COPY },
    people: demoPeople(300),
    prizes: DEFAULT_PRIZES.map((p) => ({ ...p })),
    records: [],
    audio: { ...DEFAULT_AUDIO },
    background: { ...DEFAULT_BACKGROUND },
    draw: { ...DEFAULT_DRAW },
    selectedPrizeId: 'p4',
    batch: 30,
    flow: { ...DEFAULT_FLOW, steps: [] },
  }
}

function clampBatch(n: number, draw: DrawSettings): number {
  const max = Math.max(1, Math.floor(draw.batchMax))
  return Math.max(1, Math.min(max, Math.floor(Number(n) || 1)))
}

/* ------------------------------------------------------------------ */
/* 派生计算（大屏与管理端共用同一套口径）                                 */
/* ------------------------------------------------------------------ */

/**
 * 抽奖口径计算所需的最小数据切片。`LotteryData`（乃至整个 store）天然满足它，
 * 所以这些函数既能被页面直接调用，也能被只拿到局部数据的场景复用。
 */
export type BatchScope = Pick<LotteryData, 'prizes' | 'records' | 'people' | 'draw'>

export function prizeById(data: BatchScope, id: string): Prize | undefined {
  return data.prizes.find((p) => p.id === id)
}

export function currentPrize(data: LotteryData): Prize {
  return prizeById(data, data.selectedPrizeId) ?? data.prizes[0]
}

export function usedCount(data: BatchScope, prizeId: string): number {
  return data.records.filter((r) => r.prizeId === prizeId).length
}

/**
 * 补齐奖项缺失的 maxDraw（老版本 data/prizes.json 里没有这个字段）。
 * 没有值或值非法时退回 total，保证「默认与奖品数量一致」。
 */
export function normalizePrizes(prizes: readonly Prize[]): Prize[] {
  return prizes.map((p) => {
    const total = Number.isFinite(p.total) ? Math.max(1, Math.floor(p.total)) : 1
    const maxDraw = Number.isFinite(p.maxDraw) ? Math.max(1, Math.floor(p.maxDraw)) : total
    return p.effect ? { ...p, total, maxDraw, effect: resolvePrizeEffect(p) } : { ...p, total, maxDraw }
  })
}

/**
 * 该奖项实际可抽出的名额上限 = min(奖品总数, 最大抽出量)。
 *
 * 两个字段的职责不同：total 是「准备了多少奖品」，maxDraw 是「今晚最多抽多少个」。
 * 取 min 而不是直接用 maxDraw，是为了防止把 maxDraw 设得比库存还大。
 * 这里对 maxDraw 缺失做了兜底，即使数据没经过 normalizePrizes 也不会算出 NaN。
 */
export function prizeLimit(prize: Prize): number {
  const total = Math.max(1, Math.floor(prize.total) || 1)
  const cap = Number.isFinite(prize.maxDraw) ? Math.floor(prize.maxDraw) : total
  return Math.max(0, Math.min(total, cap))
}

export function remainingOf(data: BatchScope, prizeId: string): number {
  const prize = prizeById(data, prizeId)
  if (!prize) return 0
  return Math.max(0, prizeLimit(prize) - usedCount(data, prizeId))
}

/**
 * 「本轮抽取」人数该自动取多少 —— 等于该奖项还能抽几个。
 *
 * 这个数字天然跟着奖项走：切到三等奖就该是 30、切到特等奖就该是 1，
 * 否则每换一个奖项都要在大屏上连点几十下「＋」。结果还会受
 * 「每轮人数上限」与抽奖池剩余人数约束，最后由 clampBatch 收进 [1, batchMax]。
 */
export function autoBatchFor(data: BatchScope, prizeId: string): number {
  return clampBatch(Math.min(remainingOf(data, prizeId), drawPool(data).length), data.draw)
}

export function winCountMap(records: readonly WinRecord[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of records) map.set(r.person.id, (map.get(r.person.id) ?? 0) + 1)
  return map
}

/**
 * 抽奖池 = 中奖次数未达上限的人。
 * maxWinsPerPerson 默认为 1，等价于原版「中过就不再参与」；
 * 调大即为 hi现场 那种允许重复中奖的模式。
 */
export function drawPool(data: BatchScope): Person[] {
  const counts = winCountMap(data.records)
  const limit = Math.max(1, data.draw.maxWinsPerPerson)
  return data.people.filter((p) => (counts.get(p.id) ?? 0) < limit)
}

export function winnerIds(records: readonly WinRecord[]): Set<string> {
  return new Set(records.map((r) => r.person.id))
}

export function roundCount(records: readonly WinRecord[]): number {
  return new Set(records.map((r) => r.round)).size
}

/**
 * 来源页清单：已存在的照抄，缺漏的按「整份 deck 顺序页」补上。
 * 保证 slideAssetIds 里的每一页都能在选页面板里被勾到 / 取消。
 */
function normalizeStepPages(step: FlowStep, slideAssetIds: string[]): FlowSlidePage[] {
  const pages = normalizePages(step.sourcePages)
  const known = new Set(pages.map((page) => page.assetId))
  const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
  slideAssetIds.forEach((assetId, index) => {
    if (known.has(assetId)) return
    pages.splice(index, 0, { assetId, pptxAssetId: deck, pptxPage: deck ? index + 1 : null })
  })
  return pages
}

/** 素材库：老数据里环节自带的 deck 也补进来，后续环节才能直接复用同一份 PPT 的其它页 */
function normalizeDecks(flow: EventFlow, steps: FlowStep[]): FlowDeck[] {
  const decks: FlowDeck[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(flow.decks) ? flow.decks : []) {
    if (!raw || typeof raw.id !== 'string' || !raw.id) continue
    const pages = normalizePages(raw.pages)
    if (!pages.length) continue
    const pptxAssetId = typeof raw.pptxAssetId === 'string' && raw.pptxAssetId ? raw.pptxAssetId : null
    decks.push({
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'PPT 素材',
      pptxAssetId,
      pages,
    })
    if (pptxAssetId) seen.add(pptxAssetId)
  }
  for (const step of steps) {
    if (step.kind !== 'slides') continue
    const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
    if (!deck || seen.has(deck)) continue
    const pages = sourcePagesOf(step).filter((page) => page.pptxAssetId === deck && page.pptxPage)
    if (!pages.length) continue
    decks.push({ id: `deck-${deck}`, name: step.title || 'PPT 素材', pptxAssetId: deck, pages })
    seen.add(deck)
  }
  return decks
}

function normalizeFlow(flow: EventFlow | undefined, prizes: readonly Prize[]): EventFlow {
  if (!flow || !Array.isArray(flow.steps)) return { ...DEFAULT_FLOW, steps: [] }
  const steps: FlowStep[] = flow.steps
    .filter((step): step is FlowStep => !!step && typeof step.id === 'string')
    .map((step) => {
      const slideAssetIds = Array.isArray(step.slideAssetIds)
        ? step.slideAssetIds.filter((id): id is string => typeof id === 'string')
        : []
      return {
        id: step.id,
        title: typeof step.title === 'string' ? step.title : '',
        kind: step.kind === 'slides' || step.kind === 'lottery' ? step.kind : 'interlude',
        slideAssetIds,
        sourcePages: normalizeStepPages(step, slideAssetIds),
        pptxAssetId: typeof step.pptxAssetId === 'string' ? step.pptxAssetId : null,
        nativePlayback: typeof step.pptxAssetId === 'string' && step.nativePlayback !== false,
        startSlideIndex: Math.max(0, Math.min(
          Math.max(0, slideAssetIds.length - 1),
          Math.floor(Number(step.startSlideIndex) || 0),
        )),
        prizeId: typeof step.prizeId === 'string' && prizes.some((p) => p.id === step.prizeId)
          ? step.prizeId
          : null,
      }
    })
  const decks = normalizeDecks(flow, steps)
  const active = activeFlowStep({ ...flow, steps, decks })
  const maxSlide = active?.kind === 'slides' ? Math.max(0, active.slideAssetIds.length - 1) : 0
  return {
    steps,
    activeStepId: active?.id ?? null,
    slideIndex: Math.max(0, Math.min(maxSlide, Math.floor(Number(flow.slideIndex) || 0))),
    decks,
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                              */
/* ------------------------------------------------------------------ */

type Actions = {
  setCopy: (patch: Partial<StageCopy>) => void
  addPeople: (people: Person[]) => number
  removePerson: (id: string) => { ok: boolean; reason?: string }
  clearPending: () => number
  loadDemo: (replace: boolean) => void
  savePrizes: (prizes: Prize[]) => { ok: boolean; reason?: string }
  addPrize: () => Prize
  removePrize: (id: string) => { ok: boolean; reason?: string }
  pushRecords: (records: WinRecord[]) => void
  clearRecords: () => void
  updateAudio: (patch: Partial<AudioSettings>) => void
  updateBackground: (patch: Partial<BackgroundSettings>) => void
  updateDraw: (patch: Partial<DrawSettings>) => void
  setSelectedPrize: (id: string) => void
  /** 把「本轮抽取」对齐到当前奖项的可用名额（大屏加载完数据后调用一次） */
  syncBatchToPrize: () => void
  setBatch: (n: number) => void
  setFlow: (flow: EventFlow) => void
  activateFlowStep: (id: string | null, slideIndex?: number) => void
  /**
   * 在当前值上增减。走 store 里的最新值而不是渲染时的闭包，
   * 避免同一个任务里连续点「＋」时每次都用同一个旧值算（结果只加 1）。
   */
  stepBatch: (delta: number) => void
  resetAll: () => void
  /** 外部数据（后端 JSON / 备份文件 / 另一个窗口）合并进 store */
  applyRemote: (patch: Partial<LotteryData>) => void
  exportData: () => LotteryData
}

export type LotteryStore = LotteryData & Actions

export const useStore = create<LotteryStore>()((set, get) => ({
  ...initialData(),

  setCopy: (patch) => set((s) => ({ copy: { ...s.copy, ...patch } })),

  addPeople: (people) => {
    if (!people.length) return 0
    const taken = new Set(get().people.map((p) => p.id))
    const fresh = people.filter((p) => !taken.has(p.id))
    if (fresh.length) set((s) => ({ people: [...s.people, ...fresh] }))
    return fresh.length
  },

  removePerson: (id) => {
    const s = get()
    if (s.records.some((r) => r.person.id === id)) {
      return { ok: false, reason: '该成员已有中奖记录，请先清空中奖记录' }
    }
    set({ people: s.people.filter((p) => p.id !== id) })
    return { ok: true }
  },

  clearPending: () => {
    const s = get()
    const kept = new Set(s.records.map((r) => r.person.id))
    const removed = s.people.length - kept.size
    set({ people: s.people.filter((p) => kept.has(p.id)) })
    return Math.max(0, removed)
  },

  loadDemo: (replace) => {
    const demo = demoPeople(300)
    set((s) => ({ people: replace ? demo : dedupeAppend(s.people, demo) }))
  },

  savePrizes: (prizes) => {
    const s = get()
    if (!prizes.length) return { ok: false, reason: '至少保留一个奖项' }
    for (const p of prizes) {
      if (!p.name.trim()) return { ok: false, reason: '奖项名称不能为空' }
      if (!p.gift.trim()) return { ok: false, reason: '奖品说明不能为空' }
      if (!Number.isInteger(p.total) || p.total < 1) {
        return { ok: false, reason: '奖品数量必须是大于 0 的整数' }
      }
      if (!Number.isInteger(p.maxDraw) || p.maxDraw < 1) {
        return { ok: false, reason: '最大抽出量必须是大于 0 的整数' }
      }
      const used = usedCount(s, p.id)
      if (p.total < used) return { ok: false, reason: `「${p.name}」奖品数量不能少于已中奖的 ${used} 人` }
      if (p.maxDraw < used) return { ok: false, reason: `「${p.name}」最大抽出量不能少于已中奖的 ${used} 人` }
    }
    // 抽出量超过奖品数量没有意义，保存时直接收敛，避免大屏算出矛盾的名额
    const normalized = prizes.map((p) => ({ ...p, maxDraw: Math.min(p.maxDraw, p.total) }))
    const nextSelected = normalized.some((p) => p.id === s.selectedPrizeId) ? s.selectedPrizeId : normalized[0].id
    set({ prizes: normalized, selectedPrizeId: nextSelected, flow: normalizeFlow(s.flow, normalized) })
    return { ok: true }
  },

  addPrize: () => {
    const prize: Prize = { id: uid(), name: '新奖项', gift: '幸运好礼', total: 5, maxDraw: 5 }
    set((s) => ({ prizes: [...s.prizes, prize] }))
    return prize
  },

  removePrize: (id) => {
    const s = get()
    if (s.prizes.length <= 1) return { ok: false, reason: '至少保留一个奖项' }
    if (usedCount(s, id)) return { ok: false, reason: '该奖项已产生中奖记录，无法删除' }
    const prizes = s.prizes.filter((p) => p.id !== id)
    set({ prizes, selectedPrizeId: s.selectedPrizeId === id ? prizes[0].id : s.selectedPrizeId, flow: normalizeFlow(s.flow, prizes) })
    return { ok: true }
  },

  pushRecords: (records) => set((s) => ({ records: [...s.records, ...records] })),

  clearRecords: () => set((s) => {
    const records: WinRecord[] = []
    return {
      records,
      // 清空中奖历史后，当前奖项重新拥有完整名额；本轮人数同步回该奖项的可抽人数。
      batch: autoBatchFor({ ...s, records }, s.selectedPrizeId),
    }
  }),

  updateAudio: (patch) => set((s) => ({ audio: { ...s.audio, ...patch } })),
  updateBackground: (patch) => set((s) => ({ background: { ...s.background, ...patch } })),
  updateDraw: (patch) =>
    set((s) => {
      const draw = { ...s.draw, ...patch }
      return { draw, batch: clampBatch(s.batch, draw) }
    }),

  // 换奖项时「本轮抽取」跟着走：切到三等奖就是 30、切到特等奖就是 1
  setSelectedPrize: (id) => set((s) => ({
    selectedPrizeId: id,
    batch: autoBatchFor(s, id),
    flow: s.flow.steps.some((step) => step.id === s.flow.activeStepId && step.kind === 'lottery')
      ? { ...s.flow, steps: s.flow.steps.map((step) => step.id === s.flow.activeStepId ? { ...step, prizeId: id } : step) }
      : s.flow,
  })),

  syncBatchToPrize: () => {
    const s = get()
    const next = autoBatchFor(s, s.selectedPrizeId)
    if (next !== s.batch) set({ batch: next })
  },

  setBatch: (n) => set((s) => ({ batch: clampBatch(n, s.draw) })),
  stepBatch: (delta) => set((s) => ({ batch: clampBatch(s.batch + delta, s.draw) })),
  setFlow: (flow) => set((s) => ({ flow: normalizeFlow(flow, s.prizes) })),
  activateFlowStep: (id, slideIndex = 0) => set((s) => {
    const flow = normalizeFlow({ ...s.flow, activeStepId: id, slideIndex }, s.prizes)
    const step = flow.steps.find((item) => item.id === flow.activeStepId)
    if (step?.kind === 'lottery' && step.prizeId) {
      return {
        flow,
        selectedPrizeId: step.prizeId,
        batch: autoBatchFor(s, step.prizeId),
      }
    }
    return { flow }
  }),

  resetAll: () => set(initialData()),

  /**
   * 局部合并外部数据。
   * 只覆盖传进来的字段，未提供的保持原样；同时对奖项选中项做一次存在性校验。
   */
  applyRemote: (patch) =>
    set((s) => {
      const people = Array.isArray(patch.people) ? patch.people : s.people
      // 归一化：老版本的 prizes.json 没有 maxDraw 字段，在这里一次性补齐
      const prizes =
        Array.isArray(patch.prizes) && patch.prizes.length ? normalizePrizes(patch.prizes) : s.prizes
      const records = Array.isArray(patch.records) ? patch.records : s.records
      const mergedDraw = patch.draw ? { ...s.draw, ...patch.draw } : s.draw
      // 老版本的 settings.json 里没有 deptCoverage。undefined 是假值，会静默关掉
      // 部门保底，所以这里显式归一化：只有用户明确关掉（false）才不生效。
      const draw: DrawSettings = { ...mergedDraw, deptCoverage: mergedDraw.deptCoverage !== false }
      const flow = normalizeFlow(patch.flow ?? s.flow, prizes)

      let selectedPrizeId = patch.selectedPrizeId ?? s.selectedPrizeId
      if (!prizes.some((p) => p.id === selectedPrizeId)) selectedPrizeId = prizes[0].id

      return {
        copy: patch.copy ? { ...s.copy, ...patch.copy } : s.copy,
        people,
        prizes,
        records,
        audio: patch.audio ? { ...s.audio, ...patch.audio } : s.audio,
        background: patch.background ? { ...s.background, ...patch.background } : s.background,
        draw,
        selectedPrizeId,
        flow,
        /*
          选中奖项变了（例如管理端切了奖项），「本轮抽取」要跟着走，
          否则大屏还停在旧奖项的人数上。
          纯数据同步（奖项没变）时保持原值，别覆盖用户在大屏上手动调过的数字。
        */
        batch:
          selectedPrizeId !== s.selectedPrizeId
            ? autoBatchFor({ prizes, records, people, draw }, selectedPrizeId)
            : patch.batch !== undefined
              ? clampBatch(patch.batch, draw)
              : clampBatch(s.batch, draw),
      }
    }),

  exportData: () => {
    const s = get()
    return {
      copy: s.copy,
      people: s.people,
      prizes: s.prizes,
      records: s.records,
      audio: s.audio,
      background: s.background,
      draw: s.draw,
      selectedPrizeId: s.selectedPrizeId,
      batch: s.batch,
      flow: s.flow,
    }
  },
}))

function dedupeAppend(base: readonly Person[], extra: readonly Person[]): Person[] {
  const taken = new Set(base.map((p) => p.id))
  const out = [...base]
  for (const p of extra) {
    if (taken.has(p.id)) continue
    taken.add(p.id)
    out.push(p)
  }
  return out
}
