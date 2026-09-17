/**
 * 版本哨兵。
 *
 * 为什么需要：这是个 SPA，打开后**不会自己重新加载**。代码改完重新构建之后，
 * 已经开着的标签页仍然跑着旧 JS —— 用户看到的是旧行为，很容易被当成
 * 「功能没生效」「点了没反应」。这个项目里已经因此误判过好几次，
 * 所以让页面自己发现「服务端发布的 bundle 已经不是我正在跑的那个」。
 *
 * 做法：页面记下自己加载的 bundle 文件名，定期问服务端现在发布的是哪个，
 * 不一致就回调通知（由 App 弹出刷新提示）。
 */

/** 当前页面实际加载的 bundle 文件名，如 `index-DfhuQL-O.js` */
function loadedBundle(): string {
  const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'))
  for (const s of scripts) {
    const m = (s.getAttribute('src') || '').match(/(index-[A-Za-z0-9_-]+\.js)/)
    if (m) return m[1]
  }
  return ''
}

export type BuildWatchOptions = {
  /** 检查间隔，默认 20 秒 */
  intervalMs?: number
  /** 发现服务端已发布新版本时调用（可能多次触发，调用方自行去重） */
  onOutdated: () => void
}

/**
 * 开始监视构建版本，返回停止函数。
 *
 * 安全兜底：拿不到自己的 bundle 名（开发模式 / 非构建产物）时直接不做事，
 * 服务端不返回 build（dev 下 dist 不存在）时也静默。
 */
export function watchBuild({ intervalMs = 20000, onOutdated }: BuildWatchOptions): () => void {
  const mine = loadedBundle()
  if (!mine) return () => {}

  let stopped = false

  const check = async () => {
    if (stopped) return
    try {
      const res = await fetch('/api/health', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { build?: string }
      if (stopped) return
      if (data.build && data.build !== mine) onOutdated()
    } catch {
      /* 网络抖动忽略，下次再查 */
    }
  }

  void check()
  const timer = setInterval(check, intervalMs)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

/**
 * 重新加载到最新版本。
 *
 * 不直接用 `location.reload()`：那只会重发当前地址，个别浏览器/代理可能仍拿
 * 缓存的 index.html。带一个一次性查询参数可以确保拿到刚构建的产物
 * （hash 路由不受影响，因为 hash 部分会原样保留）。
 */
export function reloadToLatest(): void {
  const url = new URL(window.location.href)
  url.searchParams.set('v', String(Date.now()))
  window.location.replace(url.toString())
}
