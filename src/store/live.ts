import { create } from 'zustand'
import type { Person, Phase, SfxKey } from './types'
import { CLIENT_ID, useStore, drawPool, prizeLimit } from './useStore'
import { playSfx } from '../lib/audio'
import { uid } from '../lib/random'
import { sampleWithDeptCoverage } from '../lib/draw'

/* ------------------------------------------------------------------ */
/* 传输层：优先 BroadcastChannel，老浏览器退回 storage 事件              */
/* ------------------------------------------------------------------ */

type Transport = {
  post: (msg: unknown) => void
  onMessage: (cb: (msg: LiveMsg) => void) => () => void
  close: () => void
}

function createTransport(channelName: string): Transport {
  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel(channelName)
    return {
      post: (msg) => {
        try {
          bc.postMessage(msg)
        } catch {
          /* 通道被关闭时忽略 */
        }
      },
      onMessage: (cb) => {
        const handler = (e: MessageEvent) => cb(e.data as LiveMsg)
        bc.addEventListener('message', handler)
        return () => bc.removeEventListener('message', handler)
      },
      close: () => bc.close(),
    }
  }

  // 退路：用 localStorage 的 storage 事件在标签页之间传话
  const key = `__${channelName}__bus`
  const listeners = new Set<(msg: LiveMsg) => void>()
  const storageHandler = (e: StorageEvent) => {
    if (e.key !== key || !e.newValue) return
    try {
      const parsed = JSON.parse(e.newValue) as { m: LiveMsg }
      listeners.forEach((cb) => cb(parsed.m))
    } catch {
      /* 忽略坏消息 */
    }
  }
  window.addEventListener('storage', storageHandler)
  return {
    post: (msg) => {
      try {
        localStorage.setItem(key, JSON.stringify({ m: msg, nonce: Math.random() }))
      } catch {
        /* 忽略 */
      }
    },
    onMessage: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    close: () => window.removeEventListener('storage', storageHandler),
  }
}

/* ------------------------------------------------------------------ */
/* 消息协议                                                            */
/* ------------------------------------------------------------------ */

export type Role = 'stage' | 'admin'

export type CmdKind =
  | { kind: 'fullscreen' }
  | { kind: 'sfx'; sfx: SfxKey }
  | { kind: 'bgm'; action: 'play' | 'pause' | 'toggle' }

/**
 * 这份快照的「来意」，决定接收方有没有资格拿它覆盖本地状态。
 *
 * - `commit` 有人主动改了会话状态（开始 / 揭晓）→ 按逻辑时钟判新旧
 * - `reply`  回应 hello / syncRequest 的「报平安」，附带自己手里那份状态
 * - `reset`  明确要求所有人回到待机
 *
 * 为什么必须区分：空闲窗口每 3 秒就会回应一次 hello。如果 `reply` 被无条件接受，
 * 它手里那份 **idle** 快照就会把别人正在进行的抽奖踩回待机 ——
 * 这就是「抽奖刚开始就被打断」的成因。
 */
export type PhaseIntent = 'commit' | 'reply' | 'reset'

export type LiveMsg =
  | { t: 'hello'; from: string; role: Role }
  | { t: 'bye'; from: string; role: Role }
  | { t: 'syncRequest'; from: string }
  | { t: 'phase'; from: string; intent: PhaseIntent; snapshot: LiveSnapshot }
  | { t: 'stopRequest'; from: string; seq: number }
  | { t: 'cmd'; from: string; seq: number; cmd: CmdKind }

export type LiveSnapshot = {
  phase: Phase
  ownerId: string
  prizeId: string
  batch: number
  winners: Person[]
  roundId: string
  roundIndex: number
  /**
   * Lamport 逻辑时钟。**不要用各窗口独立递增的计数器来判断新旧** ——
   * 页面刷新后计数器归零，对方会把新产生的状态整批当过期消息丢掉，
   * 而它自己手里的旧状态还会一遍遍广播回来。
   * 逻辑时钟在收到消息时取两者最大值，所以刷新过的窗口很快就能追上。
   */
  clock: number
  /** 最后写入这份快照的窗口，用于在时钟相同时打破平局 */
  by: string
}

export type Peer = { id: string; role: Role; lastSeen: number }

const CHANNEL = 'lucky-night-live'
const PEER_TTL = 9000

const emptySnapshot = (): LiveSnapshot => ({
  phase: 'idle',
  ownerId: '',
  prizeId: '',
  batch: 1,
  winners: [],
  roundId: '',
  roundIndex: 0,
  clock: 0,
  by: '',
})

/* ------------------------------------------------------------------ */
/* Live Store                                                          */
/* ------------------------------------------------------------------ */

type LiveStore = {
  role: Role | null
  ready: boolean
  peers: Peer[]
  snapshot: LiveSnapshot
  /** 大屏回传的背景音乐播放状态 */
  bgmPlaying: boolean
  /** 最后一次下发/收到的指令，用于管理端回显 */
  lastCmd: CmdKind | null

  init: (role: Role) => () => void
  startDraw: () => void
  stopDraw: () => void
  resetLive: () => void
  sendCmd: (cmd: CmdKind) => void
  setBgmPlaying: (v: boolean) => void
}

export const useLive = create<LiveStore>((set, get) => {
  let transport: Transport | null = null
  let liveUnsub: (() => void) | null = null
  let heartbeat: ReturnType<typeof setInterval> | null = null
  let peerSweep: ReturnType<typeof setInterval> | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let autoStopTimer: ReturnType<typeof setTimeout> | null = null
  /** stopRequest / cmd 的计数，这两类消息不需要按新旧过滤 */
  let seq = 0
  /** Lamport 逻辑时钟，跨窗口可比（见 LiveSnapshot.clock 的说明） */
  let clock = 0
  const peerMap = new Map<string, Peer>()

  const nextSeq = () => ++seq

  const clearFallback = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
  }

  const clearAutoStop = () => {
    if (autoStopTimer) {
      clearTimeout(autoStopTimer)
      autoStopTimer = null
    }
  }

  /** 广播一份新的实时状态。本地时钟 +1，所以新状态一定比收到的旧状态「新」。 */
  const publish = (patch: Partial<LiveSnapshot>, intent: PhaseIntent = 'commit') => {
    clock += 1
    const snapshot = { ...get().snapshot, ...patch, clock, by: CLIENT_ID }
    set({ snapshot })
    transport?.post({ t: 'phase', from: CLIENT_ID, intent, snapshot })
  }

  /**
   * 把手里这份状态报给对方（回应 hello / syncRequest）。
   *
   * **不推进时钟、也不改 `by`** —— 报平安不是产生新状态。
   * 早先这里用了 `nextSeq()`，等于把旧状态包装成「最新」推给别人，
   * 正是它让空闲窗口得以打断进行中的抽奖。
   */
  const replySnapshot = () => {
    transport?.post({ t: 'phase', from: CLIENT_ID, intent: 'reply', snapshot: get().snapshot })
  }

  /** 这份远程快照有没有资格覆盖本地状态 */
  const accepts = (incoming: LiveSnapshot, intent: PhaseIntent) => {
    const mine = get().snapshot
    // 明确要求重置：无条件接受（用户点了重置就该重置）
    if (intent === 'reset') return true
    // 报平安只在本地闲着的时候算数。本地有进行中的会话时，谁都别想把它抹掉。
    if (intent === 'reply') return mine.phase === 'idle'
    // 主动变更：比逻辑时钟；时钟相同时用窗口 ID 打破平局，保证两端最终收敛到同一份
    if (incoming.clock !== mine.clock) return incoming.clock > mine.clock
    return incoming.by !== mine.by && incoming.by > mine.by
  }

  const flushPeers = () => {
    const now = Date.now()
    let dirty = false
    peerMap.forEach((peer, id) => {
      if (now - peer.lastSeen > PEER_TTL) {
        peerMap.delete(id)
        dirty = true
      }
    })
    if (dirty) set({ peers: [...peerMap.values()] })
  }

  const touchPeer = (id: string, role: Role) => {
    peerMap.set(id, { id, role, lastSeen: Date.now() })
    set({ peers: [...peerMap.values()] })
  }

  /** 真正执行开奖：抽人 → 落库 → 广播结果 */
  const finishDraw = () => {
    clearFallback()
    clearAutoStop()
    const snap = get().snapshot
    if (snap.phase !== 'rolling') return

    const data = useStore.getState()
    const prize = data.prizes.find((p) => p.id === snap.prizeId) ?? data.prizes[0]
    if (!prize) {
      publish({ phase: 'idle', winners: [] })
      return
    }

    const remaining = Math.max(0, prizeLimit(prize) - data.records.filter((r) => r.prizeId === prize.id).length)
    const pool = drawPool(data)
    const n = Math.max(0, Math.min(snap.batch, remaining, pool.length))
    if (n <= 0) {
      publish({ phase: 'idle', winners: [] })
      return
    }

    // 部门保底：名额够覆盖所有部门时，保证每个部门至少 1 人中奖
    const winners = sampleWithDeptCoverage(pool, n, data.draw.deptCoverage !== false)
    const roundId = uid()
    const time = new Date().toISOString()

    useStore.getState().pushRecords(
      winners.map((person) => ({
        id: uid(),
        person: { ...person },
        prizeId: prize.id,
        prizeName: prize.name,
        gift: prize.gift,
        round: roundId,
        time,
      })),
    )

    const roundIndex = new Set(useStore.getState().records.map((r) => r.round)).size

    const { audio, draw } = useStore.getState()
    if (draw.soundOnDraw && audio.sfxEnabled) playSfx(audio.winSfx, audio.sfxVolume)

    publish({ phase: 'done', winners, roundId, roundIndex, ownerId: CLIENT_ID })
  }

  /** 大屏侧响应管理端下发的指令 */
  const applyRemoteCmd = (cmd: CmdKind) => {
    const { audio } = useStore.getState()
    switch (cmd.kind) {
      case 'sfx':
        if (audio.sfxEnabled) playSfx(cmd.sfx, audio.sfxVolume)
        break
      case 'bgm':
        window.dispatchEvent(new CustomEvent('lucky-night:bgm', { detail: cmd.action }))
        break
      case 'fullscreen':
        window.dispatchEvent(new CustomEvent('lucky-night:fullscreen'))
        break
    }
  }

  const handleMessage = (msg: LiveMsg) => {
    if (!msg || typeof msg !== 'object') return
    if ('from' in msg && msg.from === CLIENT_ID) return

    switch (msg.t) {
      case 'hello':
        touchPeer(msg.from, msg.role)
        // 新窗口加入，回送当前实时状态
        replySnapshot()
        break

      case 'bye':
        peerMap.delete(msg.from)
        set({ peers: [...peerMap.values()] })
        break

      case 'syncRequest':
        replySnapshot()
        break

      case 'phase': {
        if (!accepts(msg.snapshot, msg.intent)) return
        // 对齐逻辑时钟：保证本地此后发出的状态一定比刚收到的这份更新
        clock = Math.max(clock, msg.snapshot.clock)
        set({ snapshot: msg.snapshot })
        if (msg.snapshot.phase !== 'rolling') clearFallback()
        if (msg.snapshot.phase !== 'rolling') clearAutoStop()
        break
      }

      case 'stopRequest':
        // 只有 owner 有权收尾
        if (get().snapshot.ownerId === CLIENT_ID && get().snapshot.phase === 'rolling') finishDraw()
        break

      case 'cmd':
        set({ lastCmd: msg.cmd })
        if (get().role === 'stage') applyRemoteCmd(msg.cmd)
        break
    }
  }

  return {
    role: null,
    ready: false,
    peers: [],
    snapshot: emptySnapshot(),
    bgmPlaying: false,
    lastCmd: null,

    init: (role) => {
      if (liveUnsub) return () => {}
      transport = createTransport(CHANNEL)
      set({ role })

      liveUnsub = transport.onMessage(handleMessage)
      transport.post({ t: 'hello', from: CLIENT_ID, role })
      transport.post({ t: 'syncRequest', from: CLIENT_ID })

      heartbeat = setInterval(() => transport?.post({ t: 'hello', from: CLIENT_ID, role }), 3000)
      peerSweep = setInterval(flushPeers, 3000)

      const onUnload = () => transport?.post({ t: 'bye', from: CLIENT_ID, role })
      window.addEventListener('beforeunload', onUnload)
      set({ ready: true })

      return () => {
        onUnload()
        window.removeEventListener('beforeunload', onUnload)
        if (heartbeat) clearInterval(heartbeat)
        if (peerSweep) clearInterval(peerSweep)
        clearFallback()
        clearAutoStop()
        heartbeat = null
        peerSweep = null
        liveUnsub?.()
        liveUnsub = null
        transport?.close()
        transport = null
        peerMap.clear()
        set({ ready: false, peers: [], role: null, snapshot: emptySnapshot() })
      }
    },

    startDraw: () => {
      const snap = get().snapshot
      if (snap.phase === 'rolling') return

      const data = useStore.getState()
      const prize = data.prizes.find((p) => p.id === data.selectedPrizeId) ?? data.prizes[0]
      if (!prize) return

      const remaining = Math.max(0, prizeLimit(prize) - data.records.filter((r) => r.prizeId === prize.id).length)
      const n = Math.min(data.batch, remaining, drawPool(data).length)
      if (n <= 0) return

      // 由发起方作为 owner 执行开奖，避免多端重复落库
      publish({ phase: 'rolling', ownerId: CLIENT_ID, prizeId: prize.id, batch: n, winners: [], roundIndex: 0 })
      clearAutoStop()
      if (data.draw.autoStopSeconds > 0) {
        autoStopTimer = setTimeout(() => {
          autoStopTimer = null
          if (get().snapshot.phase === 'rolling' && get().snapshot.ownerId === CLIENT_ID) finishDraw()
        }, Math.max(1, data.draw.autoStopSeconds) * 1000)
      }
    },

    stopDraw: () => {
      const snap = get().snapshot
      if (snap.phase !== 'rolling') return
      if (snap.ownerId === CLIENT_ID) {
        finishDraw()
        return
      }
      // 不是自己发起的滚动：请 owner 收尾，超时则自己接管
      transport?.post({ t: 'stopRequest', from: CLIENT_ID, seq: nextSeq() })
      clearFallback()
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null
        if (get().snapshot.phase === 'rolling') finishDraw()
      }, 1200)
    },

    resetLive: () => {
      clearFallback()
      clearAutoStop()
      publish({ phase: 'idle', winners: [], ownerId: '', roundId: '', roundIndex: 0 }, 'reset')
    },

    sendCmd: (cmd) => {
      set({ lastCmd: cmd })
      transport?.post({ t: 'cmd', from: CLIENT_ID, seq: nextSeq(), cmd })
      if (get().role === 'stage') applyRemoteCmd(cmd)
    },

    setBgmPlaying: (v) => set({ bgmPlaying: v }),
  }
})

/* ------------------------------------------------------------------ */
/* 说明：数据（名单/奖项/记录/设置）的跨窗口与跨机器同步               */
/* 由 src/lib/persist.ts 统一负责，这里只管「抽奖会话」这一层实时状态。   */
/* ------------------------------------------------------------------ */
