/**
 * JSON 文件存储
 *
 * 数据目录结构与职责：
 *   data/people.json    参与抽奖的成员名单
 *   data/prizes.json    奖项配置
 *   data/records.json   中奖记录（每开一轮追加）
 *   data/settings.json  大屏文案 / 背景 / 音频 / 抽奖规则
 *   data/assets/        上传的背景图与背景音乐原文件
 *   data/_meta.json     版本号与更新时间，用于多端同步比对
 *
 * 这些文件都是给人看的：格式化缩进、UTF-8、可直接用编辑器改。
 * 服务只在文件缺失时写入默认值，绝不覆盖已有内容。
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { defaultPeople, defaultPrizes, defaultRecords, defaultSettings } from './defaults.js'

const ROOT = process.cwd()
// 桌面版把数据放到 Windows 用户目录，避免安装目录无写入权限；
// Web / 开发模式仍沿用项目根目录下的 data/。
export const DATA_DIR = process.env.LUCKY_NIGHT_DATA_DIR
  ? path.resolve(process.env.LUCKY_NIGHT_DATA_DIR)
  : path.join(ROOT, 'data')
export const ASSETS_DIR = path.join(DATA_DIR, 'assets')

const SECTION_FILES = {
  people: 'people.json',
  prizes: 'prizes.json',
  records: 'records.json',
  settings: 'settings.json',
}

const META_FILE = path.join(DATA_DIR, '_meta.json')

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.mkdirSync(ASSETS_DIR, { recursive: true })
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  ensureDirs()
  // 先写临时文件再改名，避免写到一半被读到半截 JSON
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

/** 首次运行时补齐缺失的数据文件 */
export function ensureData() {
  ensureDirs()

  const defaults = {
    people: defaultPeople,
    prizes: defaultPrizes,
    records: defaultRecords,
    settings: defaultSettings,
  }

  for (const [key, file] of Object.entries(SECTION_FILES)) {
    const full = path.join(DATA_DIR, file)
    if (!fs.existsSync(full)) writeJson(full, defaults[key]())
  }

  if (!fs.existsSync(META_FILE)) {
    writeJson(META_FILE, { rev: 1, updatedAt: Date.now() })
  }
}

export function readMeta() {
  const meta = readJson(META_FILE, { rev: 1, updatedAt: Date.now() })
  return { rev: Number(meta.rev) || 1, updatedAt: Number(meta.updatedAt) || Date.now() }
}

function bumpMeta() {
  const meta = readMeta()
  const next = { rev: meta.rev + 1, updatedAt: Date.now() }
  writeJson(META_FILE, next)
  return next
}

export function readAll() {
  ensureData()
  const meta = readMeta()
  return {
    people: readJson(path.join(DATA_DIR, SECTION_FILES.people), defaultPeople()),
    prizes: readJson(path.join(DATA_DIR, SECTION_FILES.prizes), defaultPrizes()),
    records: readJson(path.join(DATA_DIR, SECTION_FILES.records), defaultRecords()),
    settings: readJson(path.join(DATA_DIR, SECTION_FILES.settings), defaultSettings()),
    rev: meta.rev,
    updatedAt: meta.updatedAt,
  }
}

/** 放映位置只属于当前演出会话，重新启动服务时从抽奖大屏开始。 */
export function clearActiveFlowCue() {
  const file = path.join(DATA_DIR, SECTION_FILES.settings)
  const settings = readJson(file, defaultSettings())
  const flow = settings.flow
  if (!flow || !flow.activeStepId) return false
  writeSections({ settings: { flow: { ...flow, activeStepId: null, slideIndex: 0 } } })
  return true
}

/**
 * 增量写入：只落盘客户端真正传上来的那几个 section，
 * 避免每抽一次奖就把整份名单重写一遍。
 */
export function writeSections(patch) {
  ensureData()
  const written = []

  for (const key of ['people', 'prizes', 'records']) {
    if (patch[key] === undefined) continue
    if (!Array.isArray(patch[key])) throw new Error(`${key} 必须是数组`)
    writeJson(path.join(DATA_DIR, SECTION_FILES[key]), patch[key])
    written.push(key)
  }

  if (patch.settings && typeof patch.settings === 'object') {
    const file = path.join(DATA_DIR, SECTION_FILES.settings)
    const current = readJson(file, defaultSettings())
    // 顶层浅合并：只覆盖传上来的子项（copy / audio / background / draw / ...）
    const merged = { ...current, ...patch.settings }
    writeJson(file, merged)
    written.push('settings')
  }

  const meta = written.length ? bumpMeta() : readMeta()
  return { ok: true, written, rev: meta.rev, updatedAt: meta.updatedAt }
}

/* ------------------------------------------------------------------ */
/* 资源文件（背景图 / 背景音乐）                                        */
/* ------------------------------------------------------------------ */

const EXT_BY_TYPE = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogv',
  'video/quicktime': '.mov',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
}

/** 只允许字母数字、下划线、短横线、点，防止目录穿越 */
function safeAssetId(id) {
  return /^[A-Za-z0-9._-]+$/.test(id) ? id : null
}

export function saveAsset(buffer, mimeType, originalName = '') {
  ensureDirs()
  const fromName = path.extname(originalName).toLowerCase()
  const ext = EXT_BY_TYPE[mimeType] || (fromName && fromName.length <= 6 ? fromName : '.bin')
  const id = `${randomUUID()}${ext}`
  fs.writeFileSync(path.join(ASSETS_DIR, id), buffer)
  return { id, size: buffer.length, mimeType }
}

export function readAsset(id) {
  const safe = safeAssetId(id)
  if (!safe) return null
  const full = path.join(ASSETS_DIR, safe)
  // 再确认一次解析后的路径仍在 assets 目录内
  if (!full.startsWith(ASSETS_DIR)) return null
  try {
    return fs.readFileSync(full)
  } catch {
    return null
  }
}

export function assetPath(id) {
  const safe = safeAssetId(id)
  if (!safe || !/^[0-9a-f-]{36}\.pptx$/i.test(safe)) return null
  const full = path.join(ASSETS_DIR, safe)
  return fs.existsSync(full) ? full : null
}

export function deleteAssetFile(id) {
  const safe = safeAssetId(id)
  if (!safe) return false
  const full = path.join(ASSETS_DIR, safe)
  if (!full.startsWith(ASSETS_DIR)) return false
  try {
    fs.unlinkSync(full)
    return true
  } catch {
    return false
  }
}

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function mimeOf(id) {
  return MIME_BY_EXT[path.extname(id).toLowerCase()] || 'application/octet-stream'
}
