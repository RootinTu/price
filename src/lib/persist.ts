import { create } from 'zustand'
import { CLIENT_ID, STORAGE_KEY, useStore } from '../store/useStore'
import type { LotteryData } from '../store/types'
import * as api from './api'
import type { RemoteState } from './api'

/**
 * 持久化与同步
 *
 * 数据源优先级：
 *   1. 后端 JSON 文件（data/people.json 等）—— 有后端时以它为准
 *   2. 浏览器 localStorage —— 没有后端时的离线兜底
 *
 * 同步策略：
 *   - 本地变更 → 增量 PATCH（只写真正改动的 section，避免每抽一次奖重写整份名单）
 *   - 同机多窗口 → BroadcastChannel 立即通知对方刷新
 *   - 跨机器 → 轮询 /api/state 的 rev，变化了才拉全量
 */

export type StorageMode = 'json' | 'local'

type StorageStatus = {
  mode: StorageMode
  saving: boolean
  lastSavedAt: number
  error: string | null
}

type StorageStore = StorageStatus & { patch: (p: Partial<StorageStatus>) => void }

export const useStorage = create<StorageStore>((set) => ({
  mode: 'local',
  saving: false,
  lastSavedAt: 0,
  error: null,
  patch: (p) => set(p),
}))

/* ------------------------------------------------------------------ */
/* 内部状态                                                            */
/* ------------------------------------------------------------------ */

/** 上一次已同步到远端的各字段引用，用于做 O(1) 的变更比对 */
let refs = snapshotRefs()
let applyingRemote = false
let lastRev = 0
let chain: Promise<void> = Promise.resolve()

type Refs = ReturnType<typeof snapshotRefs>

function snapshotRefs() {
  const s = useStore.getState()
  return {
    people: s.people,
    prizes: s.prizes,
    records: s.records,
    copy: s.copy,
    audio: s.audio,
    background: s.background,
    draw: s.draw,
    selectedPrizeId: s.selectedPrizeId,
    batch: s.batch,
    flow: s.flow,
  }
}

/** 比对引用差异，拼出需要提交的 patch。没有任何改动时返回 null */
function buildPatch(cur: Refs): RemoteState | null {
  const patch: RemoteState = {}
  let dirty = false

  if (cur.people !== refs.people) {
    patch.people = cur.people
    dirty = true
  }
  if (cur.prizes !== refs.prizes) {
    patch.prizes = cur.prizes
    dirty = true
  }
  if (cur.records !== refs.records) {
    patch.records = cur.records
    dirty = true
  }

  const settings: Partial<LotteryData> = {}
  let settingsDirty = false
  if (cur.copy !== refs.copy) {
    settings.copy = cur.copy
    settingsDirty = true
  }
  if (cur.audio !== refs.audio) {
    settings.audio = cur.audio
    settingsDirty = true
  }
  if (cur.background !== refs.background) {
    settings.background = cur.background
    settingsDirty = true
  }
  if (cur.draw !== refs.draw) {
    settings.draw = cur.draw
    settingsDirty = true
  }
  if (cur.selectedPrizeId !== refs.selectedPrizeId) {
    settings.selectedPrizeId = cur.selectedPrizeId
    settingsDirty = true
  }
  if (cur.batch !== refs.batch) {
    settings.batch = cur.batch
    settingsDirty = true
  }
  if (cur.flow !== refs.flow) {
    settings.flow = cur.flow
    settingsDirty = true
  }
  if (settingsDirty) {
    patch.settings = settings
    dirty = true
  }

  return dirty ? patch : null
}

/** 把外部数据合并进 store，并刷新引用基线（避免被当成新的本地变更再推一次） */
function applyRemote(remote: Partial<LotteryData>) {
  applyingRemote = true
  useStore.getState().applyRemote(remote)
  refs = snapshotRefs()
  // 让本次变更引发的 subscribe 回调先被标记为「来自远端」再解除
  setTimeout(() => {
    applyingRemote = false
  }, 50)
}

/* ------------------------------------------------------------------ */
/* 本地 localStorage 读写（离线兜底）                                    */
/* ------------------------------------------------------------------ */

function readLocal(): Partial<LotteryData> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { state?: Partial<LotteryData> } | Partial<LotteryData>
    // 兼容旧版本 zustand persist 的 { state, version } 信封格式
    return ('state' in parsed && parsed.state ? parsed.state : parsed) as Partial<LotteryData>
  } catch {
    return null
  }
}

function writeLocal() {
  try {
    const s = useStore.getState()
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: s.exportData(), version: 1 }))
    useStorage.getState().patch({ lastSavedAt: Date.now(), error: null })
  } catch (err) {
    useStorage.getState().patch({ error: err instanceof Error ? err.message : '本地保存失败' })
  }
}

/* ------------------------------------------------------------------ */
/* 对外接口                                                            */
/* ------------------------------------------------------------------ */

/**
 * 首屏渲染前调用：确定数据源并把数据装进 store。
 * 放在 createRoot().render() 之前 await，可以避免先闪一下演示数据再被覆盖。
 */
export async function hydrate(): Promise<StorageMode> {
  const urlToken = api.extractUrlToken()
  if (urlToken) {
    await api.authenticateRemote(urlToken)
  }

  const health = await api.fetchHealth()
  const hasApi = health?.storage === 'json'

  if (hasApi) {
    if (health?.authorized === false) {
      useStorage.getState().patch({ mode: 'json' })
      return 'json'
    }
    const remote = await api.fetchState()
    if (remote) {
      applyRemote({
        people: remote.people,
        prizes: remote.prizes,
        records: remote.records,
        ...(remote.settings ?? {}),
      })
      lastRev = remote.rev ?? 0
      useStorage.getState().patch({ mode: 'json' })
      // 数据就绪后把「本轮抽取」对齐到当前奖项，并将校正写回后端。
      // 否则页面显示 30、设置文件仍是 1，下次记录同步又会把 1 覆盖回来。
      const savedBatch = useStore.getState().batch
      useStore.getState().syncBatchToPrize()
      const alignedBatch = useStore.getState().batch
      if (alignedBatch !== savedBatch) {
        const saved = await api.patchState({ settings: { batch: alignedBatch } })
        if (saved) {
          lastRev = saved.rev
          refs = snapshotRefs()
        }
      }
      return 'json'
    }
  }

  const local = readLocal()
  if (local) applyRemote(local)
  useStorage.getState().patch({ mode: 'local' })
  const savedBatch = useStore.getState().batch
  useStore.getState().syncBatchToPrize()
  if (useStore.getState().batch !== savedBatch) {
    writeLocal()
    refs = snapshotRefs()
  }
  return 'local'
}

/** 从当前数据源重新拉一次全量（被别的窗口通知时调用） */
export async function reloadFromSource(): Promise<void> {
  if (useStorage.getState().mode === 'json') {
    const remote = await api.fetchState()
    if (!remote) return
    lastRev = Math.max(lastRev, remote.rev ?? 0)
    applyRemote({
      people: remote.people,
      prizes: remote.prizes,
      records: remote.records,
      ...(remote.settings ?? {}),
    })
    return
  }
  const local = readLocal()
  if (local) applyRemote(local)
}

/* ---------------- 同机多窗口即时通知 ---------------- */

let dataChannel: BroadcastChannel | null = null
let activeFlush: (() => Promise<void>) | null = null

function notifyPeers(rev?: number) {
  dataChannel?.postMessage({ t: 'invalidate', from: CLIENT_ID })
  if (useStorage.getState().mode === 'json') {
    void api.postLiveMessage({ t: 'dataInvalidate', from: CLIENT_ID, rev })
  }
}

/** 立即把尚未防抖落盘的改动推送到服务端，供手机切奖/改人数即时生效 */
export async function flushPersistenceNow(): Promise<void> {
  if (!activeFlush) return
  chain = chain.then(activeFlush)
  await chain
}

/**
 * 挂载持久化：订阅 store 变更并落盘/上报，同时开启跨窗口与跨机器同步。
 * 返回清理函数。
 */
export function startPersistence(): () => void {
  const POLL_MS = 2500
  let disposed = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  if (typeof BroadcastChannel !== 'undefined') {
    dataChannel = new BroadcastChannel('lucky-night-data')
    dataChannel.onmessage = (e: MessageEvent) => {
      const msg = e.data as { t?: string; from?: string } | null
      if (!msg || msg.t !== 'invalidate' || msg.from === CLIENT_ID) return
      void reloadFromSource()
    }
  }

  const onRemoteInvalidate = () => {
    if (!disposed) void reloadFromSource()
  }
  window.addEventListener('lucky-night:data-invalidate', onRemoteInvalidate)

  const flush = async () => {
    if (disposed) return

    const cur = snapshotRefs()
    const patch = buildPatch(cur)
    if (!patch) return

    // 先把基线推到最新，避免提交期间产生的变更丢失
    refs = cur

    let savedRev: number | undefined
    if (useStorage.getState().mode === 'json') {
      useStorage.getState().patch({ saving: true })
      const res = await api.patchState(patch)
      if (res) {
        lastRev = res.rev
        savedRev = res.rev
        useStorage.getState().patch({ saving: false, lastSavedAt: Date.now(), error: null })
      } else {
        useStorage.getState().patch({ saving: false, error: '写入 JSON 文件失败，请检查本地服务是否在运行' })
      }
    } else {
      writeLocal()
    }

    notifyPeers(savedRev)
  }

  activeFlush = flush

  const unsubscribe = useStore.subscribe(() => {
    if (applyingRemote || disposed) return
    if (saveTimer) clearTimeout(saveTimer)
    // 抽奖时记录会连续变化，做个轻微防抖合并写入
    saveTimer = setTimeout(() => {
      chain = chain.then(flush)
    }, 400)
  })

  pollTimer = setInterval(() => {
    if (disposed || document.hidden) return
    if (useStorage.getState().mode !== 'json') return
    void (async () => {
      const remote = await api.fetchState()
      if (disposed || !remote) return
      const rev = remote.rev ?? 0
      if (rev <= lastRev) return
      lastRev = rev
      applyRemote({
        people: remote.people,
        prizes: remote.prizes,
        records: remote.records,
        ...(remote.settings ?? {}),
      })
    })()
  }, POLL_MS)

  return () => {
    disposed = true
    if (activeFlush === flush) activeFlush = null
    if (saveTimer) clearTimeout(saveTimer)
    if (pollTimer) clearInterval(pollTimer)
    window.removeEventListener('lucky-night:data-invalidate', onRemoteInvalidate)
    unsubscribe()
    dataChannel?.close()
    dataChannel = null
  }
}
