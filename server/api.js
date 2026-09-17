/**
 * API 路由
 * 同时被 Vite 开发服务器中间件（server/vite-plugin.js）
 * 和独立 Node 服务（server/index.js）复用，保证开发与生产行为一致。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, ensureData, readAll, writeSections, saveAsset, readAsset, deleteAssetFile, mimeOf } from './store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')

const JSON_LIMIT = 32 * 1024 * 1024
const ASSET_LIMIT = 64 * 1024 * 1024
const eventClients = new Set()

function broadcastRecordsCleared(rev) {
  const message = `event: records-cleared\ndata: ${JSON.stringify({ rev })}\n\n`
  for (const res of eventClients) {
    try {
      res.write(message)
    } catch {
      eventClients.delete(res)
    }
  }
}

/**
 * 当前 dist 里发布的是哪个 bundle（如 `index-DfhuQL-O.js`）。
 *
 * 前端拿它做「版本哨兵」：SPA 打开后不会自己重新加载，标签页可能一直跑着
 * 几十分钟前构建的旧 JS，表现成「功能没生效 / 点了没反应」。
 * 页面定期对比这个值，发现自己跑的 bundle 已过时就提示刷新。
 * 开发模式（dist 不存在）返回空串，前端不提示。
 */
function currentBuild() {
  try {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    const m = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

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
    /* ---------------- 健康检查 ---------------- */
    if (pathname === '/api/health' && req.method === 'GET') {
      ensureData()
      sendJson(res, 200, { ok: true, storage: 'json', dataDir: DATA_DIR, build: currentBuild() })
      return true
    }

    /* ---------------- 跨设备会话事件 ---------------- */
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: 1000\n: connected\n\n')
      eventClients.add(res)
      const heartbeat = setInterval(() => {
        if (!res.destroyed) res.write(': ping\n\n')
      }, 25000)
      res.on('close', () => {
        clearInterval(heartbeat)
        eventClients.delete(res)
      })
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
        if (recordsCleared) broadcastRecordsCleared(result.rev)
        return true
      }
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
        res.writeHead(200, {
          'Content-Type': mimeOf(id),
          'Content-Length': data.length,
          // 资源 id 是 uuid，内容不会变，可以放心长缓存
          'Cache-Control': 'public, max-age=31536000, immutable',
        })
        res.end(data)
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
