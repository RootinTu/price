import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createAppUpdater, detectDesktopUpdateMode } from './updater.js'

class FakeAutoUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  allowPrerelease = true
  disableWebInstaller = false
  calls = []

  async checkForUpdates() {
    this.calls.push(['checkForUpdates'])
    this.emit('checking-for-update')
    return { updateInfo: { version: '1.6.0' } }
  }

  async downloadUpdate() {
    this.calls.push(['downloadUpdate'])
    this.emit('download-progress', { percent: 42.5, transferred: 425, total: 1000, bytesPerSecond: 120 })
    this.emit('update-downloaded', { version: '1.6.0', releaseName: 'v1.6.0' })
    return []
  }

  quitAndInstall(isSilent, isForceRunAfter) {
    this.calls.push(['quitAndInstall', isSilent, isForceRunAfter])
  }
}

test('detectDesktopUpdateMode distinguishes desktop, unpackaged, and MSIX environments', () => {
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\Program Files\\LuckyNight\\LuckyNight.exe', env: {} }), 'desktop')
  assert.equal(detectDesktopUpdateMode({ isPackaged: false, windowsStore: false, execPath: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe', env: {} }), 'unpackaged')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: true, execPath: 'C:\\app\\LuckyNight.exe', env: {} }), 'msix')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\Program Files\\WindowsApps\\Senke.MaxPrice\\LuckyNight.exe', env: {} }), 'msix')
  assert.equal(detectDesktopUpdateMode({ isPackaged: true, windowsStore: false, execPath: 'C:\\app\\LuckyNight.exe', env: { LUCKY_NIGHT_MSIX: '1' } }), 'msix')
})

test('desktop updater drives check -> available -> download -> downloaded -> prepareForInstall -> quitAndInstall', async () => {
  const autoUpdater = new FakeAutoUpdater()
  const states = []
  const order = []
  const timers = []

  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    onStateChange: (s) => states.push(s),
    prepareForInstall: async () => { order.push('prepare') },
    setTimeoutImpl: (fn) => { timers.push(fn); return timers.length },
    clearTimeoutImpl: () => {},
  })

  assert.equal(autoUpdater.autoDownload, false)
  assert.equal(autoUpdater.autoInstallOnAppQuit, true)
  assert.equal(autoUpdater.allowPrerelease, false)
  assert.equal(autoUpdater.disableWebInstaller, true)
  assert.equal(updater.getState().supported, true)
  assert.equal(updater.getState().mode, 'desktop')

  await updater.checkForUpdates({ silent: false })
  autoUpdater.emit('update-available', {
    version: '1.6.0',
    releaseName: 'v1.6.0 - 自动更新',
    releaseNotes: '<p>新增自动更新</p><ul><li>支持增量下载</li></ul>',
    releaseDate: '2026-12-16T08:00:00.000Z',
  })

  assert.equal(updater.getState().status, 'available')
  assert.equal(updater.getState().latestVersion, '1.6.0')
  assert.match(updater.getState().releaseNotes, /新增自动更新/)
  assert.match(updater.getState().releaseNotes, /- 支持增量下载/)

  await updater.downloadUpdate()
  // 等待微任务链路完成下载事件派发
  await new Promise((r) => setImmediate(r))

  assert.equal(updater.getState().status, 'downloaded')
  assert.equal(updater.getState().willInstallOnQuit, true)
  assert.equal(updater.getState().progress.percent, 100)
  assert.ok(states.some((s) => s.status === 'downloading' && s.progress?.percent === 42.5))

  const res = await updater.installUpdate()
  assert.equal(res.ok, true)
  assert.equal(timers.length, 1)
  timers[0]()
  await new Promise((r) => setImmediate(r))

  assert.deepEqual(order, ['prepare'])
  assert.deepEqual(autoUpdater.calls.at(-1), ['quitAndInstall', false, true])

  updater.dispose()
})

test('silent startup check swallows network errors without polluting UI state, while manual check reports error', async () => {
  const autoUpdater = new FakeAutoUpdater()
  autoUpdater.checkForUpdates = async () => {
    autoUpdater.emit('checking-for-update')
    const err = new Error('getaddrinfo ENOTFOUND github.com')
    autoUpdater.emit('error', err)
    throw err
  }

  const scheduled = []
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    env: {},
    setTimeoutImpl: (fn) => { scheduled.push(fn); return scheduled.length },
    clearTimeoutImpl: () => {},
  })

  updater.scheduleStartupCheck()
  assert.equal(scheduled.length, 1)
  scheduled[0]()
  await new Promise((r) => setImmediate(r))
  assert.equal(updater.getState().status, 'idle')
  assert.equal(updater.getState().error, null)

  const manual = await updater.checkForUpdates({ silent: false })
  assert.equal(manual.status, 'error')
  assert.match(manual.error, /无法连接 GitHub/)

  updater.dispose()
})

test('LUCKY_NIGHT_DISABLE_AUTO_UPDATE=1 disables startup check scheduling', () => {
  const autoUpdater = new FakeAutoUpdater()
  let scheduled = 0
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    autoUpdater,
    env: { LUCKY_NIGHT_DISABLE_AUTO_UPDATE: '1' },
    setTimeoutImpl: () => { scheduled += 1; return 1 },
  })
  updater.scheduleStartupCheck()
  assert.equal(scheduled, 0)
  updater.dispose()
})

test('MSIX mode marks auto-update as unsupported and rejects manual download/install', async () => {
  const updater = createAppUpdater({
    app: { isPackaged: true, getVersion: () => '1.5.3' },
    env: { LUCKY_NIGHT_MSIX: '1' },
  })
  assert.equal(updater.getState().mode, 'msix')
  assert.equal(updater.getState().status, 'unsupported')
  assert.equal(updater.getState().supported, false)
  assert.equal(updater.getState().canCheck, false)
  await assert.rejects(() => updater.downloadUpdate(), /Microsoft Store/)
  await assert.rejects(() => updater.installUpdate(), /Microsoft Store/)
})

test('unpackaged desktop mode falls back to read-only GitHub Releases check', async () => {
  const updater = createAppUpdater({
    app: { isPackaged: false, getVersion: () => '1.5.3' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        tag_name: 'v1.5.4',
        name: 'v1.5.4 - 自动更新与流水线',
        body: '## 新特性\n- 自动更新',
        published_at: '2026-12-16T09:00:00Z',
        html_url: 'https://github.com/RootinTu/price/releases/tag/v1.5.4',
      }),
    }),
  })
  assert.equal(updater.getState().mode, 'unpackaged')
  assert.equal(updater.getState().supported, false)
  assert.equal(updater.getState().canCheck, true)

  const state = await updater.checkForUpdates({ silent: false })
  assert.equal(state.status, 'available')
  assert.equal(state.latestVersion, '1.5.4')
  assert.equal(state.releaseUrl, 'https://github.com/RootinTu/price/releases/tag/v1.5.4')
})
