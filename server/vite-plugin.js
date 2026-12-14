/**
 * Vite 开发服务器插件
 * 把 /api/* 挂到 Vite 自带的 dev server 上，
 * 这样 `npm run dev` 一条命令就能同时拥有热更新和 JSON 文件读写，不用另起端口或配代理。
 */

import { handleApi } from './api.js'
import { ensureData, clearActiveFlowCue } from './store.js'
import { setServerBinding } from './remote.js'

export function lotteryApiPlugin() {
  return {
    name: 'lucky-night-api',
    configureServer(server) {
      ensureData()
      clearActiveFlowCue()
      server.httpServer?.once('listening', () => {
        const addr = server.httpServer?.address()
        if (addr && typeof addr === 'object') {
          setServerBinding({ host: server.config.server.host ? '0.0.0.0' : addr.address, port: addr.port })
        }
      })
      // 直接 use 会排在 Vite 内部中间件之前，/api 不会被 SPA fallback 吃掉
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next()
        void handleApi(req, res)
      })
    },
  }
}
