/**
 * 手机局域网遥控：网卡地址发现、配对码鉴权与运行态开关。
 *
 * 安全边界：
 *   - 本机回环请求（127.0.0.1 / ::1）默认完全放行，不影响桌面端窗口与本地浏览器使用。
 *   - 局域网其它设备必须持有当前会话配对码（Cookie / Header / Query），且受遥控总开关控制。
 */

import crypto from 'node:crypto'
import os from 'node:os'

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TOKEN_LENGTH = 8
const COOKIE_NAME = 'ln_remote_token'
const VIRTUAL_IFACE_RE = /virtual|vmware|vbox|vethernet|wsl|docker|hyper-v|tailscale|zerotier|tun|tap|utun|wg\d|hamachi|loopback/i

let remoteEnabled = true
let remoteToken = generateToken()
let boundHost = '0.0.0.0'
let boundPort = 0

export function generateToken() {
  const bytes = crypto.randomBytes(TOKEN_LENGTH)
  let out = ''
  for (let i = 0; i < TOKEN_LENGTH; i += 1) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length]
  }
  return out
}

export function normalizeToken(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function setServerBinding({ host, port } = {}) {
  if (host !== undefined) boundHost = host || '0.0.0.0'
  if (typeof port === 'number' && port > 0) boundPort = port
}

export function getRemoteState() {
  return { enabled: remoteEnabled, token: remoteToken, host: boundHost, port: boundPort }
}

export function setRemoteEnabled(enabled) {
  remoteEnabled = Boolean(enabled)
  return remoteEnabled
}

export function rotateRemoteToken() {
  remoteToken = generateToken()
  return remoteToken
}

export function isLoopbackAddress(address) {
  if (!address) return true
  const raw = String(address).trim().toLowerCase()
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1' || raw.startsWith('127.')
}

export function isLoopbackRequest(req) {
  return isLoopbackAddress(req?.socket?.remoteAddress)
}

function parseCookies(header) {
  const map = new Map()
  if (!header) return map
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key) {
      try {
        map.set(key, decodeURIComponent(val))
      } catch {
        map.set(key, val)
      }
    }
  }
  return map
}

export function extractToken(req, url) {
  const headerToken = req?.headers?.['x-remote-token']
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken

  const auth = req?.headers?.authorization
  if (typeof auth === 'string' && /^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, '').trim()
  }

  const queryToken = url?.searchParams?.get('token')
  if (queryToken) return queryToken

  const cookies = parseCookies(req?.headers?.cookie)
  return cookies.get(COOKIE_NAME) || ''
}

export function verifyToken(candidate) {
  const a = Buffer.from(normalizeToken(candidate), 'utf8')
  const b = Buffer.from(normalizeToken(remoteToken), 'utf8')
  if (a.length === 0 || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function authorizeRemoteRequest(req, url) {
  if (isLoopbackRequest(req)) return { ok: true, local: true }
  if (!remoteEnabled) {
    return { ok: false, local: false, status: 403, error: '电脑端已暂停手机遥控，请在管理后台重新开启' }
  }
  const token = extractToken(req, url)
  if (!verifyToken(token)) {
    return { ok: false, local: false, status: 401, error: '配对码无效或已更新，请重新扫码或输入配对码' }
  }
  return { ok: true, local: false }
}

export function setAuthCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(normalizeToken(token))}; Path=/; SameSite=Lax; HttpOnly`,
  )
}

function subnetScore(ip, ifaceName) {
  let score = 0
  if (ip.startsWith('192.168.')) score += 100
  else if (ip.startsWith('10.')) score += 80
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 70
  else if (ip.startsWith('169.254.')) score -= 100
  else score += 20

  if (VIRTUAL_IFACE_RE.test(ifaceName)) score -= 60
  if (/wi-?fi|wlan|en0|eth|以太网|无线/i.test(ifaceName)) score += 25
  return score
}

export function listLanAddresses() {
  const ifaces = os.networkInterfaces()
  const found = []
  const seen = new Set()

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (!entry || entry.internal) continue
      const family = typeof entry.family === 'string' ? entry.family : entry.family === 4 ? 'IPv4' : 'IPv6'
      if (family !== 'IPv4') continue
      if (seen.has(entry.address)) continue
      seen.add(entry.address)
      found.push({
        address: entry.address,
        name,
        score: subnetScore(entry.address, name),
      })
    }
  }

  found.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address))
  const nonLinkLocal = found.filter((item) => !item.address.startsWith('169.254.'))
  const list = nonLinkLocal.length ? nonLinkLocal : found
  return list.map(({ address, name }, index) => ({ address, name, preferred: index === 0 }))
}

function resolvePort(req) {
  if (boundPort > 0) return boundPort
  const hostHeader = String(req?.headers?.host || '')
  const match = hostHeader.match(/:(\d+)$/)
  if (match) return Number(match[1])
  const localPort = req?.socket?.localPort
  if (typeof localPort === 'number' && localPort > 0) return localPort
  return Number(process.env.PORT) || 5273
}

export function isLanListening() {
  const h = String(boundHost || '').trim().toLowerCase()
  return h !== '127.0.0.1' && h !== 'localhost' && h !== '::1'
}

export function buildRemoteInfo(req) {
  const port = resolvePort(req)
  const addresses = listLanAddresses()
  const lanListening = isLanListening()
  const urls = addresses.map((item) => ({
    ...item,
    url: `http://${item.address}:${port}/#/remote?token=${encodeURIComponent(remoteToken)}`,
    plainUrl: `http://${item.address}:${port}/#/remote`,
  }))
  return {
    enabled: remoteEnabled,
    lanListening,
    host: boundHost,
    port,
    token: remoteToken,
    addresses: urls,
    primaryUrl: urls[0]?.url || '',
    primaryPlainUrl: urls[0]?.plainUrl || '',
  }
}
