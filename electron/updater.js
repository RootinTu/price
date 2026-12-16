/**
 * Electron 桌面端自动更新控制器：
 * - 打包后的 Windows NSIS 应用驱动 electron-updater（支持增量 blockmap 下载、SHA512 校验与重启安装）。
 * - 默认不自动下载（避免现场演出/弱网环境后台占满带宽），发现新版本仅在管理后台温和提示，绝不打断大屏。
 * - MSIX / Microsoft Store 版自动禁用应用内更新（由商店托管）；开发未打包态降级为只读版本检测。
 */

import {
  DEFAULT_RELEASES_URL,
  buildReleaseTagUrl,
  createInitialUpdaterState,
  createWebUpdaterController,
  fetchOfficialReleaseMeta,
  formatReleaseNotes,
  formatUpdaterError,
  normalizeVersion,
} from '../server/updater.js'

export function detectDesktopUpdateMode({
  isPackaged = false,
  windowsStore = Boolean(process.windowsStore),
  execPath = process.execPath || '',
  env = process.env,
} = {}) {
  if (windowsStore || env?.LUCKY_NIGHT_MSIX === '1' || /\\WindowsApps\\/i.test(String(execPath))) {
    return 'msix'
  }
  if (!isPackaged) {
    return 'unpackaged'
  }
  return 'desktop'
}

export function createAppUpdater({
  app,
  autoUpdater = null,
  dialog = null,
  shell = null,
  openAdmin = null,
  prepareForInstall = null,
  onStateChange = () => {},
  fetchImpl = globalThis.fetch,
  env = process.env,
  startupDelayMs = 10_000,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  const currentVersion = normalizeVersion(app?.getVersion?.() || '0.0.0')
  const mode = detectDesktopUpdateMode({
    isPackaged: Boolean(app?.isPackaged),
    windowsStore: Boolean(process.windowsStore),
    execPath: process.execPath,
    env,
  })

  const openExternalUrl = async (url) => {
    const target = url || DEFAULT_RELEASES_URL
    if (shell?.openExternal) {
      await shell.openExternal(target)
      return { opened: true, url: target }
    }
    return { opened: false, url: target }
  }

  /* ---------------- MSIX 商店版：交由 Microsoft Store 更新 ---------------- */
  if (mode === 'msix') {
    const state = createInitialUpdaterState({
      currentVersion,
      supported: false,
      canCheck: false,
      mode: 'msix',
      status: 'unsupported',
    })
    onStateChange(state)
    return {
      getState: () => state,
      scheduleStartupCheck: () => {},
      dispose: () => {},
      checkForUpdates: async () => state,
      checkFromMenu: async () => {
        if (dialog?.showMessageBox) {
          await dialog.showMessageBox({
            type: 'info',
            title: '软件更新',
            message: `当前版本 v${currentVersion}`,
            detail: '当前为 Microsoft Store（MSIX）版本，系统会通过 Microsoft Store 自动管理更新。',
            buttons: ['知道了'],
          })
        }
        return state
      },
      downloadUpdate: async () => {
        throw new Error('Microsoft Store 版本由商店自动管理更新，无需手动下载安装包')
      },
      installUpdate: async () => {
        throw new Error('Microsoft Store 版本由商店自动管理更新')
      },
      openReleases: () => openExternalUrl(state.releaseUrl),
    }
  }

  /* ---------------- 开发未打包态：只读检测 GitHub Releases ---------------- */
  if (mode === 'unpackaged' || !autoUpdater) {
    const webController = createWebUpdaterController({
      currentVersion,
      mode: 'unpackaged',
      fetchImpl,
      onStateChange,
    })
    return {
      ...webController,
      scheduleStartupCheck: () => {},
      dispose: () => {},
      openReleases: () => openExternalUrl(webController.getState().releaseUrl),
      async checkFromMenu() {
        const next = await webController.checkForUpdates({ silent: false })
        if (!dialog?.showMessageBox) return next
        if (next.status === 'available') {
          const { response } = await dialog.showMessageBox({
            type: 'info',
            title: '发现新版本',
            message: `发现新版本 v${next.latestVersion}（当前 v${currentVersion}）`,
            detail: '当前为源码开发运行模式，不支持应用内自动安装。可前往 GitHub Releases 查看并下载安装包。',
            buttons: ['前往 Releases', '稍后再说'],
            defaultId: 0,
            cancelId: 1,
          })
          if (response === 0) await openExternalUrl(next.releaseUrl)
        } else if (next.status === 'not-available') {
          await dialog.showMessageBox({
            type: 'info',
            title: '检查更新',
            message: '当前已是最新版本',
            detail: `当前版本：v${currentVersion}`,
            buttons: ['知道了'],
          })
        } else if (next.status === 'error') {
          const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: '检查更新失败',
            message: '未能获取最新版本信息',
            detail: next.error || '请检查网络后重试。',
            buttons: ['打开发布页', '关闭'],
            defaultId: 1,
            cancelId: 1,
          })
          if (response === 0) await openExternalUrl(next.releaseUrl)
        }
        return next
      },
    }
  }

  /* ---------------- 正式打包桌面端：electron-updater 完整链路 ---------------- */
  let state = createInitialUpdaterState({
    currentVersion,
    supported: true,
    canCheck: true,
    mode: 'desktop',
    status: 'idle',
  })

  let pendingCheck = null
  let pendingDownload = null
  let currentCheckSilent = false
  let startupTimer = null
  let installing = false

  const emit = (patch) => {
    state = { ...state, ...patch }
    onStateChange(state)
    return state
  }

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.disableWebInstaller = true

  const onChecking = () => {
    emit({ status: 'checking', error: null })
  }

  const enrichReleaseNotes = (targetVersion) => {
    if (!targetVersion || state.releaseNotes || typeof fetchImpl !== 'function') return
    void fetchOfficialReleaseMeta({ fetchImpl, currentVersion, timeoutMs: 5000 }).then((meta) => {
      if (!meta || meta.version !== targetVersion) return
      if (state.latestVersion !== targetVersion) return
      const patch = {}
      if (!state.releaseNotes && meta.releaseNotes) patch.releaseNotes = meta.releaseNotes
      if (meta.releaseName && (!state.releaseName || state.releaseName === `v${targetVersion}`)) {
        patch.releaseName = meta.releaseName
      }
      if (Object.keys(patch).length > 0) emit(patch)
    })
  }

  const onUpdateAvailable = (info) => {
    const latestVersion = normalizeVersion(info?.version || '')
    emit({
      status: 'available',
      latestVersion: latestVersion || null,
      releaseName: info?.releaseName || (latestVersion ? `v${latestVersion}` : null),
      releaseNotes: formatReleaseNotes(info?.releaseNotes),
      releaseDate: info?.releaseDate || null,
      releaseUrl: buildReleaseTagUrl(latestVersion),
      progress: null,
      checkedAt: Date.now(),
      error: null,
      willInstallOnQuit: false,
    })
    enrichReleaseNotes(latestVersion)
  }

  const onUpdateNotAvailable = (info) => {
    const latestVersion = normalizeVersion(info?.version || currentVersion)
    emit({
      status: 'not-available',
      latestVersion,
      releaseName: info?.releaseName || null,
      releaseNotes: null,
      releaseDate: info?.releaseDate || null,
      releaseUrl: DEFAULT_RELEASES_URL,
      progress: null,
      checkedAt: Date.now(),
      error: null,
      willInstallOnQuit: false,
    })
  }

  const onDownloadProgress = (progress) => {
    emit({
      status: 'downloading',
      progress: {
        percent: Math.max(0, Math.min(100, Number(progress?.percent) || 0)),
        transferred: Number(progress?.transferred) || 0,
        total: Number(progress?.total) || 0,
        bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
      },
      error: null,
    })
  }

  const onUpdateDownloaded = (info) => {
    const latestVersion = normalizeVersion(info?.version || state.latestVersion || '')
    emit({
      status: 'downloaded',
      latestVersion: latestVersion || state.latestVersion,
      releaseName: info?.releaseName || state.releaseName,
      releaseNotes: formatReleaseNotes(info?.releaseNotes) || state.releaseNotes,
      releaseDate: info?.releaseDate || state.releaseDate,
      releaseUrl: buildReleaseTagUrl(latestVersion || state.latestVersion),
      progress: state.progress
        ? { ...state.progress, percent: 100, transferred: state.progress.total || state.progress.transferred }
        : { percent: 100, transferred: 0, total: 0, bytesPerSecond: 0 },
      error: null,
      willInstallOnQuit: true,
    })
  }

  const onError = (err) => {
    // 启动静默检查遇到离线或 GitHub 不可达时静默退回空闲态，不在后台报红干扰现场
    if (currentCheckSilent && state.status === 'checking') {
      emit({ status: 'idle', error: null })
      return
    }
    emit({
      status: 'error',
      progress: null,
      checkedAt: state.checkedAt || Date.now(),
      error: formatUpdaterError(err),
    })
  }

  autoUpdater.on('checking-for-update', onChecking)
  autoUpdater.on('update-available', onUpdateAvailable)
  autoUpdater.on('update-not-available', onUpdateNotAvailable)
  autoUpdater.on('download-progress', onDownloadProgress)
  autoUpdater.on('update-downloaded', onUpdateDownloaded)
  autoUpdater.on('error', onError)

  const checkForUpdates = async ({ silent = false } = {}) => {
    if (state.status === 'downloading' || state.status === 'downloaded') {
      return state
    }
    if (pendingCheck) return pendingCheck
    currentCheckSilent = Boolean(silent)
    pendingCheck = (async () => {
      try {
        await autoUpdater.checkForUpdates()
      } catch (err) {
        // electron-updater 在部分错误路径下既会触发 error 事件也会 reject，此处兜底避免未捕获异常
        if (state.status !== 'error' && state.status !== 'idle') {
          onError(err)
        }
      } finally {
        currentCheckSilent = false
        pendingCheck = null
      }
      return state
    })()
    return pendingCheck
  }

  const downloadUpdate = async () => {
    if (state.status === 'downloaded') return state
    if (pendingDownload) return state
    if (state.status !== 'available' && state.status !== 'error') {
      const checked = await checkForUpdates({ silent: false })
      if (checked.status !== 'available') return checked
    }
    emit({
      status: 'downloading',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
      error: null,
    })
    pendingDownload = Promise.resolve()
      .then(() => autoUpdater.downloadUpdate())
      .catch((err) => {
        if (state.status !== 'error') onError(err)
      })
      .finally(() => {
        pendingDownload = null
      })
    return state
  }

  const installUpdate = async () => {
    if (state.status !== 'downloaded') {
      throw new Error('更新包尚未下载完成，无法立即安装')
    }
    if (installing) return { ok: true, installing: true }
    installing = true
    // 延后一个 tick 让 HTTP 响应先返回管理后台，再释放内嵌服务与 PowerPoint 并执行重启安装
    setTimeoutImpl(() => {
      Promise.resolve(prepareForInstall?.())
        .catch(() => {})
        .finally(() => {
          autoUpdater.quitAndInstall(false, true)
        })
    }, 150)
    return { ok: true, installing: true }
  }

  const checkFromMenu = async () => {
    if (state.status === 'downloaded') {
      if (dialog?.showMessageBox) {
        const { response } = await dialog.showMessageBox({
          type: 'info',
          title: '新版本已准备就绪',
          message: `v${state.latestVersion} 已下载完成`,
          detail: '点击「立即重启并更新」将关闭当前窗口并启动安装程序；全部名单、奖项与中奖数据都会完整保留。',
          buttons: ['立即重启并更新', '稍后退出时更新'],
          defaultId: 0,
          cancelId: 1,
        })
        if (response === 0) await installUpdate()
      }
      return state
    }

    if (state.status === 'downloading') {
      openAdmin?.()
      return state
    }

    const next = await checkForUpdates({ silent: false })
    if (!dialog?.showMessageBox) return next

    if (next.status === 'available') {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: '发现新版本',
        message: `发现新版本 v${next.latestVersion}（当前 v${currentVersion}）`,
        detail: next.releaseNotes
          ? `${next.releaseNotes.slice(0, 320)}${next.releaseNotes.length > 320 ? '…' : ''}`
          : '可以在后台下载更新，下载期间不影响继续使用。',
        buttons: ['开始后台下载', '查看详情', '稍后再说'],
        defaultId: 0,
        cancelId: 2,
      })
      if (response === 0) {
        openAdmin?.()
        await downloadUpdate()
      } else if (response === 1) {
        openAdmin?.()
      }
    } else if (next.status === 'not-available') {
      await dialog.showMessageBox({
        type: 'info',
        title: '检查更新',
        message: '当前已是最新版本',
        detail: `当前版本：v${currentVersion}`,
        buttons: ['知道了'],
      })
    } else if (next.status === 'error') {
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: '检查更新失败',
        message: '未能检查到更新',
        detail: next.error || '请检查网络连接后重试。',
        buttons: ['打开发布页', '关闭'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) await openExternalUrl(next.releaseUrl)
    }
    return next
  }

  const scheduleStartupCheck = () => {
    if (env?.LUCKY_NIGHT_DISABLE_AUTO_UPDATE === '1') return
    if (startupTimer) clearTimeoutImpl(startupTimer)
    startupTimer = setTimeoutImpl(() => {
      startupTimer = null
      void checkForUpdates({ silent: true })
    }, startupDelayMs)
  }

  const dispose = () => {
    if (startupTimer) {
      clearTimeoutImpl(startupTimer)
      startupTimer = null
    }
    autoUpdater.removeListener?.('checking-for-update', onChecking)
    autoUpdater.removeListener?.('update-available', onUpdateAvailable)
    autoUpdater.removeListener?.('update-not-available', onUpdateNotAvailable)
    autoUpdater.removeListener?.('download-progress', onDownloadProgress)
    autoUpdater.removeListener?.('update-downloaded', onUpdateDownloaded)
    autoUpdater.removeListener?.('error', onError)
  }

  onStateChange(state)

  return {
    getState: () => state,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    checkFromMenu,
    openReleases: () => openExternalUrl(state.releaseUrl),
    scheduleStartupCheck,
    dispose,
  }
}
