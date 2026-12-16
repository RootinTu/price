/**
 * API 路由分发层
 * 同时被 Vite 开发服务器中间件（server/vite-plugin.js）
 * 和独立 Node 服务（server/index.js）复用，保证开发与生产行为一致。
 */

import { DATA_DIR, ensureData, readAll, writeSections, saveAsset, readAsset, deleteAssetFile, mimeOf } from './store.js'
import { currentBuild, readBody, sendBufferWithRange, sendJson, setCors } from './http.js'
import { attachEventStream, broadcastEvent, broadcastRaw, revokeRemoteEventClients } from './sse.js'
import {
  handleDisplayTarget,
  handlePresentationControl,
  handlePresentationUpload,
  setPresentationFocusHandler,
  stopPresentations,
} from './presentation.js'
import {
  authorizeRemoteRequest,
  buildRemoteInfo,
  getRemoteState,
  isLoopbackRequest,
  rotateRemoteToken,
  setAuthCookie,
  setRemoteEnabled,
  verifyToken,
} from './remote.js'
import {
  handleUpdaterApi,
  notifyUpdaterState,
  setUpdaterController,
} from './updater.js'

export { notifyUpdaterState, setPresentationFocusHandler, setUpdaterController, stopPresentations }

const JSON_LIMIT = 32 * 1024 * 1024
const ASSET_LIMIT = 200 * 1024 * 1024
const LIVE_MSG_LIMIT = 512 * 1024
const LIVE_TYPES = new Set(['hello', 'bye', 'syncRequest', 'phase', 'stopRequest', 'cmd', 'dataInvalidate'])

/**
 * 处理 /api/* 请求。
 * @returns {Promise<boolean>} 是否已处理（false 表示交给后续中间件）
 */
export async function handleApi(req, res) {
  const url = new URL(req.url || '/', 'http://localhost')
  const pathname = url.pathname
  if (!pathname.startsWith('/api/')) return false

  setCors(res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return true
  }

  try {
    const auth = authorizeRemoteRequest(req, url)

    /* ---------------- 健康检查 ---------------- */
    if (pathname === '/api/health' && req.method === 'GET') {
      ensureData()
      const remote = getRemoteState()
      sendJson(res, 200, {
        ok: true,
        storage: 'json',
        dataDir: auth.ok ? DATA_DIR : undefined,
        build: currentBuild(),
        isLocal: auth.local,
        authorized: auth.ok,
        remoteEnabled: remote.enabled,
      })
      return true
    }

    /* ---------------- 手机配对校验 ---------------- */
    if (pathname === '/api/remote/auth' && req.method === 'POST') {
      if (isLoopbackRequest(req)) {
        sendJson(res, 200, { ok: true, authorized: true, isLocal: true })
        return true
      }
      const remote = getRemoteState()
      if (!remote.enabled) {
        sendJson(res, 403, { error: '电脑端已暂停手机遥控，请在管理后台重新开启' })
        return true
      }
      const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      const candidate = String(input.token || '')
      if (!verifyToken(candidate)) {
        sendJson(res, 401, { error: '配对码错误，请核对电脑管理端显示的配对码' })
        return true
      }
      setAuthCookie(res, candidate)
      sendJson(res, 200, { ok: true, authorized: true, isLocal: false })
      return true
    }

    /* ---------------- 局域网遥控鉴权门槛 ---------------- */
    if (!auth.ok) {
      sendJson(res, auth.status || 401, { error: auth.error || '未授权的远程访问' })
      return true
    }

    /* ---------------- 手机遥控连接信息与开关 ---------------- */
    if (pathname === '/api/remote/info' && req.method === 'GET') {
      sendJson(res, 200, buildRemoteInfo(req))
      return true
    }

    if (pathname === '/api/remote/config' && req.method === 'POST') {
      if (!auth.local) {
        sendJson(res, 403, { error: '仅本机电脑可以修改遥控开关或重置配对码' })
        return true
      }
      const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      if (typeof input.enabled === 'boolean') {
        setRemoteEnabled(input.enabled)
        if (!input.enabled) revokeRemoteEventClients('disabled')
      }
      if (input.resetToken) {
        rotateRemoteToken()
        revokeRemoteEventClients('token-rotated')
      }
      sendJson(res, 200, buildRemoteInfo(req))
      return true
    }

    /* ---------------- 自动更新 ---------------- */
    if (pathname.startsWith('/api/updater/')) {
      if (await handleUpdaterApi(req, res, pathname, auth)) return true
    }

    /* ---------------- 跨设备实时抽奖/控制消息转发 ---------------- */
    if (pathname === '/api/live' && req.method === 'POST') {
      const raw = await readBody(req, LIVE_MSG_LIMIT)
      const msg = JSON.parse(raw.toString('utf8') || '{}')
      if (!msg || typeof msg !== 'object' || !LIVE_TYPES.has(msg.t) || typeof msg.from !== 'string' || !msg.from) {
        sendJson(res, 400, { error: '无效的实时控制消息' })
        return true
      }
      broadcastRaw('live', msg)
      sendJson(res, 200, { ok: true })
      return true
    }

    /* ---------------- 跨设备会话事件 ---------------- */
    if (pathname === '/api/events' && req.method === 'GET') {
      attachEventStream(res, { local: auth.local })
      return true
    }

    /* ---------------- 全量读取 / 增量写入 ---------------- */
    if (pathname === '/api/state') {
      if (req.method === 'GET') {
        sendJson(res, 200, readAll())
        return true
      }
      if (req.method === 'PATCH' || req.method === 'PUT') {
        const raw = await readBody(req, JSON_LIMIT)
        const patch = JSON.parse(raw.toString('utf8') || '{}')
        const recordsCleared = Array.isArray(patch.records) && patch.records.length === 0 && readAll().records.length > 0
        const result = writeSections(patch)
        sendJson(res, 200, result)
        if (recordsCleared) broadcastEvent('records-cleared', result.rev)
        if (patch.settings?.flow) broadcastEvent('flow-changed', result.rev)
        return true
      }
    }

    /* ---------------- 投屏与 PPT 演示 ---------------- */
    if (pathname === '/api/display-target' && req.method === 'POST') {
      await handleDisplayTarget(req, res)
      return true
    }

    if (pathname === '/api/presentation-control' && req.method === 'POST') {
      await handlePresentationControl(req, res)
      return true
    }

    if (pathname === '/api/presentations' && req.method === 'POST') {
      await handlePresentationUpload(req, res, url)
      return true
    }

    /* ---------------- 资源文件 ---------------- */
    if (pathname === '/api/assets' && req.method === 'POST') {
      const buffer = await readBody(req, ASSET_LIMIT)
      if (!buffer.length) {
        sendJson(res, 400, { error: '空文件' })
        return true
      }
      const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim()
      const originalName = url.searchParams.get('name') || ''
      const saved = saveAsset(buffer, mimeType, originalName)
      sendJson(res, 200, { ...saved, url: `/api/assets/${saved.id}` })
      return true
    }

    if (pathname.startsWith('/api/assets/')) {
      const id = decodeURIComponent(pathname.slice('/api/assets/'.length))

      if (req.method === 'GET') {
        const data = readAsset(id)
        if (!data) {
          sendJson(res, 404, { error: '资源不存在' })
          return true
        }
        // 资源 id 是 uuid，内容不会变，可以放心长缓存；支持 Range 便于视频无缝循环播放
        sendBufferWithRange(req, res, data, mimeOf(id), 'public, max-age=31536000, immutable')
        return true
      }

      if (req.method === 'DELETE') {
        const ok = deleteAssetFile(id)
        sendJson(res, ok ? 200 : 404, { ok })
        return true
      }
    }

    sendJson(res, 404, { error: `未知接口 ${req.method} ${pathname}` })
    return true
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    return true
  }
}
