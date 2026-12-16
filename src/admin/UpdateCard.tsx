import { useState } from 'react'
import { useUpdater, type UpdaterMode } from '../store/updater'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDateTime(ts: number | string | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', { hour12: false })
}

function modeLabel(mode: UpdaterMode): string {
  switch (mode) {
    case 'desktop':
      return '桌面端自动更新'
    case 'msix':
      return 'Microsoft Store 托管'
    case 'unpackaged':
      return '开发模式（只读检测）'
    default:
      return '网页服务（只读检测）'
  }
}

/** 管理后台顶部温和提示条（绝不出现在抽奖大屏） */
export function UpdateBanner({ onViewDetails }: { onViewDetails: () => void }) {
  const info = useUpdater((s) => s.info)
  const loading = useUpdater((s) => s.loading)
  const dismissed = useUpdater((s) => s.bannerDismissedVersion)
  const downloadUpdate = useUpdater((s) => s.downloadUpdate)
  const installUpdate = useUpdater((s) => s.installUpdate)
  const openReleases = useUpdater((s) => s.openReleases)
  const dismissBanner = useUpdater((s) => s.dismissBanner)
  const [askInstall, setAskInstall] = useState(false)

  if (!info) return null
  if (info.status !== 'available' && info.status !== 'downloading' && info.status !== 'downloaded') {
    return null
  }
  if (info.status !== 'downloading' && dismissed && dismissed === (info.latestVersion || '__current__')) {
    return null
  }

  const pct = Math.round(info.progress?.percent ?? 0)

  return (
    <>
      <div className={`update-banner update-banner-${info.status}`} role="status">
        <div className="update-banner-text">
          <span className="update-banner-icon">
            {info.status === 'downloaded' ? '✓' : info.status === 'downloading' ? '↓' : '✦'}
          </span>
          <div>
            {info.status === 'available' && (
              <>
                <strong>发现新版本 v{info.latestVersion}</strong>
                <span>（当前 v{info.currentVersion}）</span>
              </>
            )}
            {info.status === 'downloading' && (
              <>
                <strong>正在下载 v{info.latestVersion} · {pct}%</strong>
                {info.progress && info.progress.total > 0 && (
                  <span>
                    （{formatBytes(info.progress.transferred)} / {formatBytes(info.progress.total)}
                    {info.progress.bytesPerSecond > 0 ? ` · ${formatBytes(info.progress.bytesPerSecond)}/s` : ''}）
                  </span>
                )}
              </>
            )}
            {info.status === 'downloaded' && (
              <>
                <strong>新版本 v{info.latestVersion} 已下载完成</strong>
                <span>重启后即可生效，也可等活动结束退出应用时自动安装</span>
              </>
            )}
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          {info.status === 'available' && info.supported && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => void downloadUpdate()}
            >
              ↓ 下载更新
            </button>
          )}
          {info.status === 'available' && !info.supported && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void openReleases()}
            >
              前往 Releases 下载
            </button>
          )}
          {info.status === 'downloaded' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => setAskInstall(true)}
            >
              立即重启并更新
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onViewDetails}>
            查看详情
          </button>
          {info.status !== 'downloading' && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="稍后提醒"
              onClick={dismissBanner}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={askInstall}
        title="立即重启并更新？"
        message={`将关闭当前抽奖大屏、管理后台及本应用打开的 PPT，并启动 v${info.latestVersion} 安装程序完成升级。所有名单、奖项、设置与中奖记录均会完整保留。`}
        confirmText="立即重启并更新"
        onConfirm={() => {
          setAskInstall(false)
          void installUpdate()
        }}
        onCancel={() => setAskInstall(false)}
      />
    </>
  )
}

/** 概览页软件更新卡片 */
export function UpdateCard() {
  const info = useUpdater((s) => s.info)
  const loading = useUpdater((s) => s.loading)
  const checkForUpdates = useUpdater((s) => s.checkForUpdates)
  const downloadUpdate = useUpdater((s) => s.downloadUpdate)
  const installUpdate = useUpdater((s) => s.installUpdate)
  const openReleases = useUpdater((s) => s.openReleases)
  const [askInstall, setAskInstall] = useState(false)

  if (!info) return null

  const checking = info.status === 'checking' || loading
  const downloading = info.status === 'downloading'
  const pct = Math.max(0, Math.min(100, info.progress?.percent ?? 0))

  return (
    <div id="admin-update-card">
      <Section
        title="软件更新"
        sub="AUTO UPDATE"
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void openReleases()}
            >
              ↗ GitHub Releases
            </button>
            {info.canCheck && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={checking || downloading}
                onClick={() => void checkForUpdates({ notify: true })}
              >
                {info.status === 'checking' ? '正在检查…' : '↻ 检查更新'}
              </button>
            )}
            {info.status === 'available' && info.supported && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={loading}
                onClick={() => void downloadUpdate()}
              >
                ↓ 下载 v{info.latestVersion}
              </button>
            )}
            {info.status === 'downloaded' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={loading}
                onClick={() => setAskInstall(true)}
              >
                立即重启并更新
              </button>
            )}
          </>
        }
      >
        <div className="update-meta">
          <span className="badge">当前版本 v{info.currentVersion}</span>
          <span className="badge badge-plain">{modeLabel(info.mode)}</span>
          {info.checkedAt && (
            <span className="update-meta-time">上次检查：{formatDateTime(info.checkedAt)}</span>
          )}
        </div>

        {info.status === 'unsupported' && (
          <p className="update-desc">
            当前为 Microsoft Store（MSIX）商店版本，系统会通过 Microsoft Store 自动推送和安装更新。
          </p>
        )}

        {info.status === 'idle' && (
          <p className="update-desc">
            {info.supported
              ? '桌面端已开启自动更新检测（默认仅提示不自动偷跑流量，防止影响现场大屏）。点击右上角「检查更新」可立即核对 GitHub Releases 最新版本。'
              : '当前运行在非桌面安装包模式，支持在线检查 GitHub Releases 最新版本；如需一键增量更新，请使用 Windows 安装包运行。'}
          </p>
        )}

        {info.status === 'checking' && (
          <p className="update-desc">正在连接 GitHub Releases 检查最新版本…</p>
        )}

        {info.status === 'not-available' && (
          <p className="update-desc" style={{ color: 'var(--gold)' }}>
            ✓ 当前 v{info.currentVersion} 已是最新版本。
          </p>
        )}

        {info.status === 'available' && (
          <div className="update-box">
            <div className="update-box-head">
              <strong>发现新版本 {info.releaseName || `v${info.latestVersion}`}</strong>
              {info.releaseDate && <span>发布于 {formatDateTime(info.releaseDate)}</span>}
            </div>
            {info.releaseNotes && <pre className="update-notes">{info.releaseNotes}</pre>}
            {!info.supported && (
              <p className="update-desc" style={{ marginTop: 10 }}>
                当前为非安装包环境，请点击右上角「GitHub Releases」下载最新 Windows 安装包升级。
              </p>
            )}
          </div>
        )}

        {info.status === 'downloading' && (
          <div className="update-box">
            <div className="update-box-head">
              <strong>正在下载新版本 v{info.latestVersion}</strong>
              <span>
                {pct.toFixed(1)}%
                {info.progress && info.progress.total > 0
                  ? ` · ${formatBytes(info.progress.transferred)} / ${formatBytes(info.progress.total)}`
                  : ''}
                {info.progress && info.progress.bytesPerSecond > 0
                  ? ` · ${formatBytes(info.progress.bytesPerSecond)}/s`
                  : ''}
              </span>
            </div>
            <div className="update-progress-track" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
              <div className="update-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="update-desc" style={{ marginTop: 8 }}>
              下载在后台进行，不影响管理后台和抽奖大屏的正常操作；下载完成后会自动校验文件完整性（SHA512）。
            </p>
          </div>
        )}

        {info.status === 'downloaded' && (
          <div className="update-box update-box-ready">
            <div className="update-box-head">
              <strong>✓ v{info.latestVersion} 已下载并校验通过</strong>
              {info.willInstallOnQuit && <span>退出应用时也会自动安装</span>}
            </div>
            {info.releaseNotes && <pre className="update-notes">{info.releaseNotes}</pre>}
            <p className="update-desc" style={{ marginTop: 10 }}>
              如果现场活动正在进行，可先继续使用；等活动结束关闭软件时会自动完成升级，或点击「立即重启并更新」。全部用户数据均会完整保留。
            </p>
          </div>
        )}

        {info.status === 'error' && (
          <div className="update-box update-box-error">
            <div className="update-box-head">
              <strong>更新检查或下载未完成</strong>
            </div>
            <p className="update-desc" style={{ color: '#ffb5c0', marginTop: 4 }}>
              {info.error || '未能连接更新服务器，请稍后重试。'}
            </p>
          </div>
        )}

        <ConfirmDialog
          open={askInstall}
          title="立即重启并更新？"
          message={`将关闭当前抽奖大屏、管理后台及本应用打开的 PPT，并启动 v${info.latestVersion} 安装程序完成升级。所有名单、奖项、设置与中奖记录均会完整保留。`}
          confirmText="立即重启并更新"
          onConfirm={() => {
            setAskInstall(false)
            void installUpdate()
          }}
          onCancel={() => setAskInstall(false)}
        />
      </Section>
    </div>
  )
}
