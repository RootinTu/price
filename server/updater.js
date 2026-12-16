/**
 * 自动更新服务端桥接层：
 * - 桌面端打包运行时由 electron/main.js 注入完整控制器（驱动 electron-updater）。
 * - 网页服务 / 开发态运行时自动降级为只读 GitHub Releases 版本检测，并提供下载页入口。
 * - 所有状态变更通过 /api/events SSE 实时广播给管理后台，不打扰大屏端。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sendJson } from './http.js'
import { broadcastRaw } from './sse.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PKG_PATH = path.join(__dirname, '..', 'package.json')

export const REPO_OWNER = 'RootinTu'
export const REPO_NAME = 'price'
export const OFFICIAL_SITE_URL = 'https://price.likeasuka.icu'
export const OFFICIAL_UPDATES_URL = `${OFFICIAL_SITE_URL}/updates`
export const OFFICIAL_RELEASE_JSON_URL = `${OFFICIAL_SITE_URL}/release.json`
export const GITHUB_RELEASES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`
export const DEFAULT_RELEASES_URL = OFFICIAL_SITE_URL
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`

export function readPackageVersion(pkgPath = PKG_PATH) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '')
}

/** 比较三段语义化版本号：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const clean = normalizeVersion(v).split('-')[0]
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10))
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1
    if (pa[i] < pb[i]) return -1
  }
  return 0
}

export function buildReleaseTagUrl(version) {
  const clean = normalizeVersion(version)
  return clean ? `${OFFICIAL_SITE_URL}/#release-notes` : OFFICIAL_SITE_URL
}

/** 将 Release Notes（可能为字符串、HTML 或数组）归一化为适合后台展示的纯文本摘要 */
export function formatReleaseNotes(notes) {
  if (!notes) return null
  let text = ''
  if (typeof notes === 'string') {
    text = notes
  } else if (Array.isArray(notes)) {
    text = notes
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const head = item.version ? `v${normalizeVersion(item.version)}` : ''
          const body = typeof item.note === 'string' ? item.note : ''
          return [head, body].filter(Boolean).join('\n')
        }
        return ''
      })
      .filter(Boolean)
      .join('\n\n')
  }
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!text) return null
  return text.length > 1600 ? `${text.slice(0, 1600).trimEnd()}…` : text
}

export function createInitialUpdaterState({
  currentVersion = readPackageVersion(),
  supported = false,
  canCheck = true,
  mode = 'web',
  status = 'idle',
} = {}) {
  return {
    status,
    supported,
    canCheck,
    mode,
    currentVersion: normalizeVersion(currentVersion),
    latestVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseDate: null,
    releaseUrl: DEFAULT_RELEASES_URL,
    progress: null,
    checkedAt: null,
    error: null,
    willInstallOnQuit: false,
  }
}

export function formatUpdaterError(err) {
  const raw = err instanceof Error ? err.message : String(err || '')
  if (!raw) return '检查更新失败，请稍后重试'
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|fetch failed/i.test(raw)) {
    return '无法连接更新服务器（price.likeasuka.icu），请检查网络连接，或打开官网下载页手动获取'
  }
  if (/403|rate limit/i.test(raw)) {
    return '更新接口请求受限，请稍后再试或打开官网下载页手动获取'
  }
  if (/404|Cannot find latest\.yml|latest\.yml/i.test(raw)) {
    return '暂未找到可用的自动更新清单（latest.yml），请打开官网下载页手动下载'
  }
  if (/ERR_UPDATER_INVALID_SIGNATURE|not signed/i.test(raw)) {
    return '安装包签名校验未通过，已自动中止更新'
  }
  if (/sha512|checksum/i.test(raw)) {
    return '安装包完整性校验失败，请重新下载更新'
  }
  return raw.length > 180 ? `${raw.slice(0, 180)}…` : raw
}

/** 从官网 release.json 拉取版本元数据（包含更新日志），失败返回 null */
export async function fetchOfficialReleaseMeta({
  fetchImpl = globalThis.fetch,
  currentVersion = '0.0.0',
  timeoutMs = 8000,
} = {}) {
  if (typeof fetchImpl !== 'function') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${OFFICIAL_RELEASE_JSON_URL}?t=${Date.now()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': `LuckyNight/${normalizeVersion(currentVersion)}`,
      },
      signal: controller.signal,
    })
    if (!res.ok) return null
    const data = await res.json()
    const version = normalizeVersion(data?.version || data?.tag || '')
    if (!version) return null
    return {
      version,
      releaseName: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `v${version}`,
      releaseNotes: formatReleaseNotes(data.notes || data.body),
      releaseDate: data.releaseDate || data.publishedAt || null,
      releaseUrl: data.siteUrl || OFFICIAL_SITE_URL,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** 创建非 Electron（网页/开发态）下的只读更新检查控制器（优先官网 release.json，失败回退 GitHub Releases） */
export function createWebUpdaterController({
  currentVersion = readPackageVersion(),
  mode = 'web',
  fetchImpl = globalThis.fetch,
  onStateChange = () => {},
} = {}) {
  let state = createInitialUpdaterState({
    currentVersion,
    supported: false,
    canCheck: true,
    mode,
    status: 'idle',
  })
  let pendingCheck = null

  const update = (patch) => {
    state = { ...state, ...patch }
    onStateChange(state)
    return state
  }

  return {
    getState: () => state,
    async checkForUpdates({ silent = false } = {}) {
      if (pendingCheck) return pendingCheck
      pendingCheck = (async () => {
        update({ status: 'checking', error: null })
        try {
          let meta = await fetchOfficialReleaseMeta({ fetchImpl, currentVersion: state.currentVersion })
          if (!meta) {
            const controller = new AbortController()
            const timer = setTimeout(() => controller.abort(), 12000)
            let res
            try {
              res = await fetchImpl(LATEST_RELEASE_API, {
                headers: {
                  Accept: 'application/vnd.github+json',
                  'User-Agent': `LuckyNight/${state.currentVersion}`,
                },
                signal: controller.signal,
              })
            } finally {
              clearTimeout(timer)
            }
            if (!res.ok) {
              throw new Error(`HTTP ${res.status}`)
            }
            const data = await res.json()
            const latestVersion = normalizeVersion(data.tag_name || data.name || '')
            meta = {
              version: latestVersion,
              releaseName: data.name || (latestVersion ? `v${latestVersion}` : null),
              releaseNotes: formatReleaseNotes(data.body),
              releaseDate: data.published_at || null,
              releaseUrl: data.html_url || GITHUB_RELEASES_URL,
            }
          }

          const latestVersion = meta.version
          const checkedAt = Date.now()
          if (latestVersion && compareVersions(latestVersion, state.currentVersion) > 0) {
            return update({
              status: 'available',
              latestVersion,
              releaseName: meta.releaseName || `v${latestVersion}`,
              releaseNotes: meta.releaseNotes,
              releaseDate: meta.releaseDate,
              releaseUrl: meta.releaseUrl || OFFICIAL_SITE_URL,
              checkedAt,
              error: null,
            })
          }
          return update({
            status: 'not-available',
            latestVersion: latestVersion || state.currentVersion,
            releaseName: meta.releaseName || null,
            releaseNotes: null,
            releaseDate: meta.releaseDate || null,
            releaseUrl: meta.releaseUrl || OFFICIAL_SITE_URL,
            checkedAt,
            error: null,
          })
        } catch (err) {
          if (silent) {
            return update({ status: 'idle', error: null })
          }
          return update({
            status: 'error',
            checkedAt: Date.now(),
            error: formatUpdaterError(err),
          })
        } finally {
          pendingCheck = null
        }
      })()
      return pendingCheck
    },
    async downloadUpdate() {
      throw new Error('当前运行在非安装包模式下，请点击「官网下载页」获取最新安装包')
    },
    async installUpdate() {
      throw new Error('当前运行在非安装包模式下，请手动运行下载的安装包完成升级')
    },
    async openReleases() {
      return { opened: false, url: state.releaseUrl || DEFAULT_RELEASES_URL }
    },
  }
}

let lastProgressBroadcastAt = 0
let lastProgressBroadcastPercent = -1

function emitUpdaterState(state) {
  if (state.status === 'downloading' && state.progress) {
    const now = Date.now()
    const pct = Math.floor(state.progress.percent || 0)
    if (pct < 100 && pct === lastProgressBroadcastPercent && now - lastProgressBroadcastAt < 250) {
      return
    }
    lastProgressBroadcastAt = now
    lastProgressBroadcastPercent = pct
  } else {
    lastProgressBroadcastAt = 0
    lastProgressBroadcastPercent = -1
  }
  broadcastRaw('updater', state)
}

let activeController = createWebUpdaterController({
  onStateChange: emitUpdaterState,
})

/** 供 Electron 主进程注册桌面端自动更新控制器；传 null 可恢复默认网页只读模式（便于测试） */
export function setUpdaterController(controller) {
  if (controller) {
    activeController = controller
    emitUpdaterState(controller.getState())
  } else {
    activeController = createWebUpdaterController({
      onStateChange: emitUpdaterState,
    })
  }
}

export function getUpdaterState() {
  return activeController.getState()
}

export function notifyUpdaterState(state) {
  emitUpdaterState(state)
}

/** 处理 /api/updater/* 路由 */
export async function handleUpdaterApi(req, res, pathname, auth) {
  if (pathname === '/api/updater/status' && req.method === 'GET') {
    sendJson(res, 200, activeController.getState())
    return true
  }

  if (pathname === '/api/updater/check' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '仅本机电脑可以检查软件更新' })
      return true
    }
    const next = await activeController.checkForUpdates({ silent: false })
    sendJson(res, 200, next)
    return true
  }

  if (pathname === '/api/updater/download' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '仅本机电脑可以下载软件更新' })
      return true
    }
    try {
      const next = await activeController.downloadUpdate()
      sendJson(res, 200, next)
    } catch (err) {
      sendJson(res, 400, { error: formatUpdaterError(err), state: activeController.getState() })
    }
    return true
  }

  if (pathname === '/api/updater/install' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '仅本机电脑可以重启安装更新' })
      return true
    }
    try {
      const result = await activeController.installUpdate()
      sendJson(res, 200, result || { ok: true })
    } catch (err) {
      sendJson(res, 400, { error: formatUpdaterError(err), state: activeController.getState() })
    }
    return true
  }

  if (pathname === '/api/updater/open-releases' && req.method === 'POST') {
    if (!auth.local) {
      sendJson(res, 403, { error: '仅本机电脑可以打开发布页' })
      return true
    }
    const result = await activeController.openReleases()
    sendJson(res, 200, result)
    return true
  }

  return false
}
