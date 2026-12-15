/**
 * 生产模式服务
 * 一条命令同时提供：JSON 文件读写 API + 打包后的静态页面。
 *   npm run build && npm run serve   →  http://localhost:5273
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleApi } from './api.js'
import { sendBufferWithRange } from './http.js'
import { ensureData, clearActiveFlowCue, DATA_DIR } from './store.js'
import { buildRemoteInfo, setServerBinding } from './remote.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')
const DEFAULT_PORT = Number(process.env.PORT) || 5273

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

function serveStatic(req, res) {
  const url = new URL(req.url || '/', 'http://localhost')
  let rel = decodeURIComponent(url.pathname)
  if (rel === '/') rel = '/index.html'

  const full = path.join(DIST, rel)
  // 防止 ../ 逃出 dist
  if (!full.startsWith(DIST) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    // SPA 兜底：任何未命中的路径都回到 index.html
    const fallback = path.join(DIST, 'index.html')
    if (!fs.existsSync(fallback)) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('尚未构建前端，请先执行 npm run build')
      return
    }
    const html = fs.readFileSync(fallback)
    res.writeHead(200, {
      'Content-Type': MIME['.html'],
      'Content-Length': html.length,
      // 入口 HTML 必须不缓存：它一旦被缓存住，页面会一直引用旧的 bundle，
      // 表现为「改了代码但没生效」。
      'Cache-Control': 'no-cache',
    })
    res.end(html)
    return
  }

  const ext = path.extname(full).toLowerCase()
  const isHashed = /-[A-Za-z0-9_]{8,}\.(js|css)$/.test(full)
  const data = fs.readFileSync(full)
  const cache = isHashed || ext === '.webm' || ext === '.mp4'
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  sendBufferWithRange(req, res, data, MIME[ext] || 'application/octet-stream', cache)
}

export function startServer({ port = DEFAULT_PORT, host } = {}) {
  ensureData()
  clearActiveFlowCue()

  const server = http.createServer((req, res) => {
    void (async () => {
      const handled = await handleApi(req, res)
      if (!handled) serveStatic(req, res)
    })()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      const address = server.address()
      const actualPort = typeof address === 'object' && address ? address.port : port
      const actualHost = typeof address === 'object' && address ? address.address : (host || '0.0.0.0')
      setServerBinding({ host: host || actualHost, port: actualPort })
      resolve({ server, port: actualPort, host: host || actualHost })
    })
  })
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  startServer({ port: DEFAULT_PORT }).then(({ port }) => {
    const remote = buildRemoteInfo({ socket: { localPort: port } })
    console.log('')
    console.log('  ✦ 星耀之夜 · 年会抽奖系统')
    console.log(`  抽奖大屏   http://localhost:${port}/#/stage`)
    console.log(`  管理后台   http://localhost:${port}/#/admin`)
    if (remote.primaryUrl) console.log(`  手机遥控   ${remote.primaryUrl}`)
    console.log(`  配对码     ${remote.token}`)
    console.log(`  数据目录   ${DATA_DIR}`)
    console.log('')
  }).catch((error) => {
    console.error('启动失败：', error)
    process.exitCode = 1
  })
}
