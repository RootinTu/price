/**
 * 服务端通用 HTTP 工具：JSON 响应、请求体限长读取、CORS 与前端构建版本探测。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')

/**
 * 当前 dist 里发布的是哪个 bundle（如 `index-DfhuQL-O.js`）。
 *
 * 前端拿它做「版本哨兵」：SPA 打开后不会自己重新加载，标签页可能一直跑着
 * 几十分钟前构建的旧 JS，表现成「功能没生效 / 点了没反应」。
 * 页面定期对比这个值，发现自己跑的 bundle 已过时就提示刷新。
 * 开发模式（dist 不存在）返回空串，前端不提示。
 */
export function currentBuild() {
  try {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
    const m = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/)
    return m ? m[1] : ''
  } catch {
    return ''
  }
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

export function readBody(req, limit) {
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

export function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Remote-Token')
}

/** 支持 HTTP Range（206 Partial Content），确保 MP4/WebM 视频可无缝 seek 与循环播放 */
export function sendBufferWithRange(req, res, data, contentType, cacheControl) {
  const total = data.length
  const rangeHeader = typeof req.headers?.range === 'string' ? req.headers.range : ''
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/)
  if (match && total > 0) {
    let start = match[1] ? Number(match[1]) : 0
    let end = match[2] ? Number(match[2]) : total - 1
    if (!match[1] && match[2]) {
      const suffix = Number(match[2])
      start = Math.max(0, total - suffix)
      end = total - 1
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0 || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` })
      res.end()
      return
    }
    end = Math.min(end, total - 1)
    const chunk = data.subarray(start, end + 1)
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Length': chunk.length,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    })
    res.end(chunk)
    return
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
  })
  res.end(data)
}
