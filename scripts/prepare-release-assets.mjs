/**
 * 发布产物校验与 SHA256 生成脚本（供本地打包核验与 GitHub Actions 发布流水线共用）：
 * 1. 验证 package.json 版本号与可选 --tag 参数一致；
 * 2. 验证 NSIS 安装包、.blockmap 差分文件和 latest.yml 均存在且非空；
 * 3. 核对 latest.yml 中的 version / path / sha512 与实际安装包的 SHA512 一致，防止自动更新校验失败；
 * 4. 生成 <installer>.sha256 校验文件，并按需写入 GITHUB_OUTPUT。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

export function hashFile(filePath, algorithm, encoding = 'hex') {
  const hash = crypto.createHash(algorithm)
  hash.update(fs.readFileSync(filePath))
  return hash.digest(encoding)
}

export function parseLatestYml(content) {
  const readField = (name) => {
    const m = content.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''
  }
  return {
    version: readField('version'),
    path: readField('path'),
    sha512: readField('sha512'),
    releaseDate: readField('releaseDate'),
  }
}

export function prepareReleaseAssets({
  projectRoot = PROJECT_ROOT,
  releaseDir = path.join(projectRoot, 'release'),
  expectedTag = '',
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const version = String(pkg.version || '').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`package.json 版本号格式无效：${version}`)
  }

  const tag = expectedTag ? String(expectedTag).trim() : `v${version}`
  if (tag !== `v${version}`) {
    throw new Error(`发布标签（${tag}）与 package.json 版本（v${version}）不一致，已中止发布`)
  }

  const installerName = `LuckyNight-Setup-${version}.exe`
  const blockmapName = `${installerName}.blockmap`
  const latestYmlName = 'latest.yml'
  const sha256Name = `${installerName}.sha256`

  const installerPath = path.join(releaseDir, installerName)
  const blockmapPath = path.join(releaseDir, blockmapName)
  const latestYmlPath = path.join(releaseDir, latestYmlName)
  const sha256Path = path.join(releaseDir, sha256Name)

  for (const [label, filePath] of [
    ['安装包', installerPath],
    ['差分清单 (.blockmap)', blockmapPath],
    ['自动更新清单 (latest.yml)', latestYmlPath],
  ]) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`缺少必需的发布产物 ${label}：${path.relative(projectRoot, filePath)}`)
    }
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error(`发布产物为空文件：${path.relative(projectRoot, filePath)}`)
    }
  }

  const latest = parseLatestYml(fs.readFileSync(latestYmlPath, 'utf8'))
  if (latest.version !== version) {
    throw new Error(`latest.yml 版本（${latest.version}）与当前版本（${version}）不一致`)
  }
  if (latest.path !== installerName) {
    throw new Error(`latest.yml 安装包路径（${latest.path}）与预期（${installerName}）不一致`)
  }

  const actualSha512 = hashFile(installerPath, 'sha512', 'base64')
  if (latest.sha512 !== actualSha512) {
    throw new Error('latest.yml 中的 sha512 与实际安装包哈希不匹配，自动更新校验将会失败')
  }

  const sha256 = hashFile(installerPath, 'sha256', 'hex')
  fs.writeFileSync(sha256Path, `${sha256}  ${installerName}\n`, 'utf8')

  return {
    version,
    tag,
    installerName,
    installerPath,
    blockmapName,
    blockmapPath,
    latestYmlName,
    latestYmlPath,
    sha256Name,
    sha256Path,
    sha256,
    sha512: actualSha512,
    size: fs.statSync(installerPath).size,
  }
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  const tagIdx = process.argv.indexOf('--tag')
  const expectedTag = tagIdx >= 0 ? (process.argv[tagIdx + 1] || '') : (process.env.RELEASE_TAG || '')
  const result = prepareReleaseAssets({ expectedTag })

  console.log(`✓ 自动更新发布产物校验通过：${result.tag}`)
  console.log(`  - 安装包：${result.installerName} (${(result.size / (1024 * 1024)).toFixed(1)} MB)`)
  console.log(`  - 差分清单：${result.blockmapName}`)
  console.log(`  - 更新清单：${result.latestYmlName} (SHA512 已匹配)`)
  console.log(`  - SHA256：${result.sha256}`)

  const githubOutput = process.env.GITHUB_OUTPUT
  if (githubOutput) {
    const lines = [
      `version=${result.version}`,
      `tag=${result.tag}`,
      `installer_name=${result.installerName}`,
      `installer_path=${result.installerPath}`,
      `blockmap_path=${result.blockmapPath}`,
      `latest_yml_path=${result.latestYmlPath}`,
      `sha256_path=${result.sha256Path}`,
      `sha256=${result.sha256}`,
      `size=${result.size}`,
    ]
    fs.appendFileSync(githubOutput, `${lines.join('\n')}\n`, 'utf8')
  }
}
