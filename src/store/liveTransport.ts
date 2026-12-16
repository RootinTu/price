import { eventsUrl, isApiReady, postLiveMessage } from '../lib/api'

/**
 * 实时会话传输层：同机 BroadcastChannel（或 storage 退路）+ 跨设备服务端 SSE/POST 混合通道，
 * 通过消息 ID 自动去重，避免同机双通道导致指令重复执行。
 */

export type LiveTransport<T> = {
  post: (msg: Record<string, unknown>) => void
  onMessage: (cb: (msg: T) => void) => () => void
  close: () => void
}

function createLocalTransport<T>(channelName: string): LiveTransport<T> {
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
        const handler = (e: MessageEvent) => cb(e.data as T)
        bc.addEventListener('message', handler)
        return () => bc.removeEventListener('message', handler)
      },
      close: () => bc.close(),
    }
  }

  // 退路：用 localStorage 的 storage 事件在标签页之间传话
  const key = `__${channelName}__bus`
  const listeners = new Set<(msg: T) => void>()
  const storageHandler = (e: StorageEvent) => {
    if (e.key !== key || !e.newValue) return
    try {
      const parsed = JSON.parse(e.newValue) as { m: T }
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

export function createLiveTransport<T>(channelName: string, clientId: string): LiveTransport<T> {
  const local = createLocalTransport<T>(channelName)
  const listeners = new Set<(msg: T) => void>()
  const seen = new Set<string>()
  let midSeq = 0
  let source: EventSource | null = null

  const remember = (mid: string): boolean => {
    if (seen.has(mid)) return false
    seen.add(mid)
    if (seen.size > 400) {
      const first = seen.values().next().value
      if (first) seen.delete(first)
    }
    return true
  }

  const dispatch = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return
    const msg = raw as T & { _mid?: string }
    if (msg._mid && !remember(msg._mid)) return
    listeners.forEach((cb) => cb(msg))
  }

  const unsubLocal = local.onMessage(dispatch)

  if (isApiReady() && typeof EventSource !== 'undefined') {
    source = new EventSource(eventsUrl())
    source.addEventListener('live', (e: MessageEvent) => {
      try {
        dispatch(JSON.parse(String(e.data || '')))
      } catch {
        /* 忽略坏消息 */
      }
    })
    source.addEventListener('remote-revoked', (e: MessageEvent) => {
      try {
        const detail = JSON.parse(String(e.data || '{}'))
        window.dispatchEvent(new CustomEvent('lucky-night:remote-revoked', { detail }))
      } catch {
        window.dispatchEvent(new CustomEvent('lucky-night:remote-revoked', { detail: {} }))
      }
    })
    source.addEventListener('updater', (e: MessageEvent) => {
      try {
        const detail = JSON.parse(String(e.data || '{}'))
        window.dispatchEvent(new CustomEvent('lucky-night:updater', { detail }))
      } catch {
        /* 忽略坏消息 */
      }
    })
  }

  return {
    post: (msg) => {
      const wrapped = { ...msg, _mid: `${clientId}:${++midSeq}` }
      local.post(wrapped)
      if (isApiReady()) void postLiveMessage(wrapped)
    },
    onMessage: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    close: () => {
      unsubLocal()
      local.close()
      source?.close()
      source = null
      listeners.clear()
      seen.clear()
    },
  }
}
