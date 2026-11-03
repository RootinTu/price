/**
 * API 路由
 * 同时被 Vite 开发服务器中间件（server/vite-plugin.js）
 * 和独立 Node 服务（server/index.js）复用，保证开发与生产行为一致。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, ensureData, readAll, writeSections, saveAsset, readAsset, deleteAssetFile, mimeOf, assetPath } from './store.js'
import { createPresentationQueue } from './presentation-queue.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')

const JSON_LIMIT = 32 * 1024 * 1024
const ASSET_LIMIT = 64 * 1024 * 1024
const PRESENTATION_LIMIT = 150 * 1024 * 1024
const execFileAsync = promisify(execFile)
const eventClients = new Set()
let focusStage = null
const runningPresentations = new Set()
const managedPresentations = new Set()
const enqueuePresentation = createPresentationQueue()

export function setPresentationFocusHandler(handler) {
  focusStage = handler
}

function runPresentationCommand(...args) {
  return enqueuePresentation(() => executePresentationCommand(...args))
}

export async function stopPresentations() {
  await Promise.allSettled([...managedPresentations].map(async (source) => {
    await runPresentationCommand('stop', source, 1)
    managedPresentations.delete(source)
    runningPresentations.delete(source)
  }))
}

async function executePresentationCommand(action, source, page, rangeStart = 0, rangeEnd = 0) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-show-'))
  const script = path.join(workDir, 'control-pptx.ps1')
  try {
    // 与 COM 指令排在同一队列，不能被别的窗口/轮询提前改变显示层级。
    if (action === 'pause') focusStage?.('stage')
    // PowerShell 无法直接运行 ASAR 内的脚本。
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'control-pptx.ps1')))
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass',
      '-File', script, action, source, String(page || 1), String(rangeStart), String(rangeEnd),
    ], { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 })
    const line = stdout.trim().split(/\r?\n/).at(-1)
    if (!line) throw new Error('PowerPoint 没有返回放映状态')
    const status = JSON.parse(line)
    // 目标页准备好后才释放抽奖大屏层级，避免先露出 PPT 上次停留的旧页。
    if (status.running && action !== 'status') focusStage?.('presentation')
    return status
  } catch (error) {
    if (action !== 'status') focusStage?.('stage')
    // 脚本失败时会在 stdout 最后一行输出带 error 字段的 JSON。
    // PowerShell 5.1 的 stderr 按 GBK 编码，直接透出 execFile 的 message
    // 会是一屏乱码，所以优先提炼脚本自己给的那句干净错误。
    const out = error && typeof error.stdout === 'string' ? error.stdout : ''
    const last = out.trim().split(/\r?\n/).at(-1) || ''
    let friendly = ''
    if (last.startsWith('{')) {
      try { friendly = String(JSON.parse(last).error || '') } catch { friendly = '' }
    }
    throw friendly ? new Error(friendly) : error
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* 脚本还被系统占用时留给临时目录清理 */ }
  }
}

function broadcastEvent(event, rev) {
  const message = `event: ${event}\ndata: ${JSON.stringify({ rev })}\n\n`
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
        if (recordsCleared) broadcastEvent('records-cleared', result.rev)
        if (patch.settings?.flow) broadcastEvent('flow-changed', result.rev)
        return true
      }
    }

    /* 抽奖与图片放映分别使用独立窗口，由流程播控选择哪一个在前台。 */
    if (pathname === '/api/display-target' && req.method === 'POST') {
      const { target } = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      if (!['stage', 'slides'].includes(target)) {
        sendJson(res, 400, { error: '无效的投屏目标' })
        return true
      }
      await enqueuePresentation(async () => {
        if (target === 'stage') {
          // 抽奖控制台也能直接开始抽奖，窗口切换不依赖操作员先去 PPT 播控页。
          for (const source of [...runningPresentations]) {
            await executePresentationCommand('pause', source, 1)
            runningPresentations.delete(source)
          }
          const flow = readAll().settings.flow
          const active = flow?.steps?.find((step) => step.id === flow.activeStepId)
          if (flow?.activeStepId && active?.kind !== 'lottery') {
            const saved = writeSections({ settings: { flow: { ...flow, activeStepId: null, slideIndex: 0 } } })
            broadcastEvent('flow-changed', saved.rev)
          }
        }
        focusStage?.(target)
      })
      sendJson(res, 200, { ok: true, target })
      return true
    }

    /* ---------------- 资源文件 ---------------- */
    if (pathname === '/api/presentation-control' && req.method === 'POST') {
      if (process.platform !== 'win32') {
        sendJson(res, 400, { error: '原生放映只支持安装了 PowerPoint 的 Windows 电脑。' })
        return true
      }
      const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
      const action = String(input.action || '')
      if (!['start', 'goto', 'next', 'previous', 'pause', 'stop', 'status'].includes(action)) {
        sendJson(res, 400, { error: '无效的放映操作' })
        return true
      }
      const source = assetPath(String(input.assetId || ''))
      if (!source) {
        sendJson(res, 404, { error: 'PPTX 原文件不存在，请重新导入。' })
        return true
      }
      const page = Math.floor(Number(input.page) || 1)
      if (page < 1 || page > 200) {
        sendJson(res, 400, { error: '页码需在 1 到 200 之间' })
        return true
      }
      const rangeStart = Math.floor(Number(input.rangeStart) || 0)
      const rangeEnd = Math.floor(Number(input.rangeEnd) || 0)
      if (action === 'start' && (rangeStart < 0 || rangeEnd < 0 || rangeStart > 200 || rangeEnd > 200 || (rangeStart && rangeEnd && rangeStart > rangeEnd))) {
        sendJson(res, 400, { error: '无效的放映页码范围' })
        return true
      }
      try {
        if (action === 'start') managedPresentations.add(source)
        const status = await runPresentationCommand(action, source, page, rangeStart, rangeEnd)
        if (action === 'stop') managedPresentations.delete(source)
        sendJson(res, 200, status)
        if (status.running) {
          runningPresentations.add(source)
        } else {
          const wasRunning = runningPresentations.delete(source)
          if (action !== 'pause' && (wasRunning || action === 'stop' || action === 'next')) focusStage?.('stage')
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        sendJson(res, 500, { error: `PowerPoint 操作失败：${detail}` })
      }
      return true
    }

    if (pathname === '/api/presentations' && req.method === 'POST') {
      if (process.platform !== 'win32') {
        sendJson(res, 400, { error: 'PPTX 导入需要在安装了 PowerPoint 的 Windows 电脑上操作。可改用图片导入。' })
        return true
      }
      const name = url.searchParams.get('name') || ''
      if (!/\.pptx$/i.test(name)) {
        sendJson(res, 400, { error: '请上传 .pptx 文件；含宏的 .pptm 不支持。' })
        return true
      }
      const buffer = await readBody(req, PRESENTATION_LIMIT)
      if (buffer.length < 4 || buffer.toString('ascii', 0, 2) !== 'PK') {
        sendJson(res, 400, { error: '这不是有效的 PPTX 文件。' })
        return true
      }

      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-pptx-'))
      const source = path.join(workDir, 'source.pptx')
      const output = path.join(workDir, 'slides')
      const script = path.join(workDir, 'export-pptx.ps1')
      const savedIds = []
      try {
        fs.writeFileSync(source, buffer)
        // electron-builder 会把 server/ 放进 app.asar。PowerShell 只能执行物理文件，
        // 所以先从 ASAR 读出脚本，写到本次导入的临时目录。
        fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'export-pptx.ps1')))
        await execFileAsync('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass',
          '-File', script, source, output,
        ], { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 })
        const files = fs.readdirSync(output)
          .filter((file) => /^slide-\d{4}\.png$/i.test(file))
          .sort()
        if (!files.length || files.length > 200) throw new Error('PPTX 没有可用幻灯片，或超过 200 页上限。')
        for (const file of files) {
          const asset = saveAsset(fs.readFileSync(path.join(output, file)), 'image/png', file)
          savedIds.push(asset.id)
        }
        const original = saveAsset(buffer, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', name)
        savedIds.push(original.id)
        sendJson(res, 200, { slideAssetIds: savedIds.slice(0, -1), pptxAssetId: original.id, count: files.length })
      } catch (error) {
        for (const id of savedIds) deleteAssetFile(id)
        const detail = error instanceof Error ? error.message : String(error)
        sendJson(res, 500, { error: `PPTX 转换失败。请确认本机已安装并激活 PowerPoint，或改用图片导入。${detail}` })
      } finally {
        try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* PowerPoint 暂时占用文件时由系统清理临时目录 */ }
      }
      return true
    }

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
