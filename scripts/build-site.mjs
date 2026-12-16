/**
 * 官网引导站静态构建脚本（输出至 site-dist/）：
 * - 结合当前版本号、安装包大小、SHA256、发布日期与更新日志，预渲染静态首页并生成 release.json；
 * - 供本地预览（npm run site:build）与 GitHub Actions 自动发布流水线推送至 /www/wwwroot/price.likeasuka.icu。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashFile, parseLatestYml } from './prepare-release-assets.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

const SITE_ORIGIN = 'https://price.likeasuka.icu'
const GITHUB_REPO_URL = 'https://github.com/RootinTu/price'
const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch])
}

function formatDateText(iso) {
  if (!iso) return new Date().toISOString().slice(0, 10)
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  return d.toISOString().slice(0, 10)
}

function formatSizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Windows x64'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function readLocalSha256(filePath) {
  if (!fs.existsSync(filePath)) return ''
  const text = fs.readFileSync(filePath, 'utf8').trim()
  const m = text.match(/^[a-fA-F0-9]{64}/)
  return m ? m[0].toLowerCase() : ''
}

export function buildSite({
  projectRoot = PROJECT_ROOT,
  outDir = path.join(projectRoot, 'site-dist'),
  version = '',
  name = '',
  notes = '',
  notesFile = '',
  sha256 = '',
  size = 0,
  releaseDate = '',
  installerName = '',
  releaseDir = path.join(projectRoot, 'release'),
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const resolvedVersion = String(version || pkg.version || '0.0.0').trim().replace(/^v/i, '')
  const resolvedInstaller = installerName || `LuckyNight-Setup-${resolvedVersion}.exe`
  const installerPath = path.join(releaseDir, resolvedInstaller)
  const sha256Path = path.join(releaseDir, `${resolvedInstaller}.sha256`)
  const latestYmlPath = path.join(releaseDir, 'latest.yml')

  let resolvedSize = Number(size) || 0
  if (!resolvedSize && fs.existsSync(installerPath)) {
    resolvedSize = fs.statSync(installerPath).size
  }

  let resolvedSha256 = String(sha256 || '').trim().toLowerCase()
  if (!resolvedSha256) {
    resolvedSha256 = readLocalSha256(sha256Path)
  }
  if (!resolvedSha256 && fs.existsSync(installerPath)) {
    resolvedSha256 = hashFile(installerPath, 'sha256', 'hex')
  }

  let resolvedDate = String(releaseDate || '').trim()
  if (!resolvedDate && fs.existsSync(latestYmlPath)) {
    const parsed = parseLatestYml(fs.readFileSync(latestYmlPath, 'utf8'))
    if (parsed.releaseDate) resolvedDate = parsed.releaseDate
  }
  if (!resolvedDate) {
    resolvedDate = new Date().toISOString()
  }

  let resolvedNotes = String(notes || '').trim()
  if (!resolvedNotes && notesFile && fs.existsSync(notesFile)) {
    resolvedNotes = fs.readFileSync(notesFile, 'utf8').trim()
  }
  if (!resolvedNotes) {
    resolvedNotes = `## ✨ v${resolvedVersion}\n- 全屏 2D 自适应中奖名单、特/一等奖 1080p60 全屏动效\n- 规模自适应公平抽奖算法与 PPT 原生放映流程编排\n- 支持通过 price.likeasuka.icu 国内高速直连增量自动更新`
  }

  const resolvedName = String(name || '').trim() || `v${resolvedVersion} 正式版`
  const tag = `v${resolvedVersion}`
  const downloadUrl = `./updates/${resolvedInstaller}`
  const sha256Url = `./updates/${resolvedInstaller}.sha256`
  const githubReleaseUrl = `${GITHUB_RELEASES_URL}/tag/${tag}`

  const metadata = {
    version: resolvedVersion,
    tag,
    name: resolvedName,
    releaseDate: resolvedDate,
    installerName: resolvedInstaller,
    size: resolvedSize,
    sha256: resolvedSha256,
    downloadUrl: `${SITE_ORIGIN}/updates/${resolvedInstaller}`,
    sha256Url: `${SITE_ORIGIN}/updates/${resolvedInstaller}.sha256`,
    latestYmlUrl: `${SITE_ORIGIN}/updates/latest.yml`,
    siteUrl: SITE_ORIGIN,
    githubReleaseUrl,
    notes: resolvedNotes,
  }

  const templatePath = path.join(projectRoot, 'site', 'template.html')
  const cssPath = path.join(projectRoot, 'site', 'site.css')
  const jsPath = path.join(projectRoot, 'site', 'site.js')
  const template = fs.readFileSync(templatePath, 'utf8')

  const sha256Short = resolvedSha256.length > 20
    ? `${resolvedSha256.slice(0, 12)}…${resolvedSha256.slice(-8)}`
    : (resolvedSha256 || '发布后自动生成')

  const replacements = {
    '{{VERSION}}': escapeHtml(resolvedVersion),
    '{{INSTALLER_NAME}}': escapeHtml(resolvedInstaller),
    '{{SIZE_TEXT}}': escapeHtml(formatSizeText(resolvedSize)),
    '{{RELEASE_DATE_TEXT}}': escapeHtml(formatDateText(resolvedDate)),
    '{{SHA256}}': escapeHtml(resolvedSha256 || '发布后自动生成'),
    '{{SHA256_SHORT}}': escapeHtml(sha256Short),
    '{{DOWNLOAD_URL}}': escapeHtml(downloadUrl),
    '{{SHA256_URL}}': escapeHtml(sha256Url),
    '{{GITHUB_REPO_URL}}': escapeHtml(GITHUB_REPO_URL),
    '{{GITHUB_RELEASES_URL}}': escapeHtml(GITHUB_RELEASES_URL),
    '{{GITHUB_RELEASE_URL}}': escapeHtml(githubReleaseUrl),
    '{{RELEASE_NAME}}': escapeHtml(resolvedName),
    '{{RELEASE_NOTES}}': escapeHtml(resolvedNotes),
  }

  let html = template
  for (const [token, value] of Object.entries(replacements)) {
    html = html.split(token).join(value)
  }

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8')
  fs.copyFileSync(cssPath, path.join(outDir, 'assets', 'site.css'))
  fs.copyFileSync(jsPath, path.join(outDir, 'assets', 'site.js'))
  fs.writeFileSync(path.join(outDir, 'release.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8')

  for (const icon of ['favicon.png', 'apple-touch-icon.png']) {
    const src = path.join(projectRoot, 'public', icon)
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(outDir, icon))
    }
  }

  return { outDir, metadata }
}

function readArg(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? (process.argv[idx + 1] || '') : ''
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  const { outDir, metadata } = buildSite({
    version: readArg('--version') || process.env.RELEASE_VERSION || '',
    name: readArg('--name') || process.env.RELEASE_NAME || '',
    notesFile: readArg('--notes-file') || process.env.RELEASE_NOTES_FILE || '',
    sha256: readArg('--sha256') || process.env.SHA256_HASH || '',
    size: Number(readArg('--size') || process.env.INSTALLER_SIZE || 0),
    releaseDate: readArg('--release-date') || process.env.RELEASE_DATE || '',
    outDir: readArg('--out-dir') ? path.resolve(readArg('--out-dir')) : path.join(PROJECT_ROOT, 'site-dist'),
  })
  console.log(`✓ 官网引导站已构建至 ${outDir}`)
  console.log(`  - 版本：v${metadata.version} (${metadata.installerName})`)
  console.log(`  - 下载地址：${metadata.downloadUrl}`)
}
