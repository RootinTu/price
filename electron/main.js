import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDisplayWindows } from './display-windows.js'
import { createAppUpdater, detectDesktopUpdateMode } from './updater.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = '星耀之夜抽奖系统'

let server = null
let baseUrl = ''
let closePresentations = null
let appUpdater = null
let quitting = false
let cleanupPromise = null
const displayWindows = createDisplayWindows(createWindow, APP_NAME)

app.setName(APP_NAME)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) app.quit()

function isInternalUrl(url) {
  return !!baseUrl && url.startsWith(baseUrl)
}

function createWindow(route = '/#/stage', options = {}) {
  const win = new BrowserWindow({
    width: options.width ?? 1440,
    height: options.height ?? 900,
    x: options.x,
    y: options.y,
    fullscreen: options.fullscreen ?? false,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: options.title ?? APP_NAME,
    backgroundColor: '#120818',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternalUrl(url)) {
      const hash = new URL(url).hash || '#/stage'
      if (hash.startsWith('#/admin')) displayWindows.openAdmin()
      else if (hash.startsWith('#/presentation')) displayWindows.openSlides()
      else if (hash.startsWith('#/remote')) void shell.openExternal(url)
      else displayWindows.openStage()
    } else {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return
    event.preventDefault()
    void shell.openExternal(url)
  })

  win.once('ready-to-show', () => {
    if (options.activate === false) { win.showInactive(); win.moveTop() }
    else win.show()
    win.flashFrame(false)
  })
  void win.loadURL(`${baseUrl}${route}`)
  return win
}

function installMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: '窗口',
      submenu: [
        {
          label: '打开抽奖大屏',
          accelerator: 'Ctrl+1',
          click: () => displayWindows.openStage(),
        },
        {
          label: '打开管理后台',
          accelerator: 'Ctrl+2',
          click: () => displayWindows.openAdmin(),
        },
        { type: 'separator' },
        {
          label: '打开数据目录',
          click: () => void shell.openPath(process.env.LUCKY_NIGHT_DATA_DIR),
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '显示',
      submenu: [
        { role: 'reload', label: '刷新', accelerator: 'Ctrl+R' },
        { role: 'togglefullscreen', label: '切换全屏', accelerator: 'F11' },
        { role: 'toggleDevTools', label: '开发者工具', accelerator: 'Ctrl+Shift+I', visible: !app.isPackaged },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '检查更新…',
          click: () => void appUpdater?.checkFromMenu(),
        },
        {
          label: '打开官网下载页（price.likeasuka.icu）',
          click: () => void appUpdater?.openReleases(),
        },
        { type: 'separator' },
        {
          label: `当前版本 v${app.getVersion()}`,
          enabled: false,
        },
      ],
    },
  ])
  Menu.setApplicationMenu(menu)
}

async function startEmbeddedServer(startServer) {
  const candidates = [
    { port: 5273, host: '0.0.0.0' },
    { port: 0, host: '0.0.0.0' },
    { port: 0, host: '127.0.0.1' },
  ]
  let lastError = null
  for (const options of candidates) {
    try {
      return await startServer(options)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

async function loadAutoUpdater() {
  if (detectDesktopUpdateMode({ isPackaged: app.isPackaged }) !== 'desktop') return null
  const mod = await import('electron-updater')
  return mod.default?.autoUpdater ?? mod.autoUpdater ?? null
}

function releaseResourcesBeforeQuit() {
  quitting = true
  appUpdater?.dispose()
  server?.close()
  server = null
  if (!closePresentations) return Promise.resolve()
  if (cleanupPromise) return cleanupPromise
  // 关闭本应用持有的 PPT；PowerPoint 忙时最多等 8 秒，仍允许退出桌面端或执行更新安装。
  cleanupPromise = new Promise((resolve) => {
    const deadline = setTimeout(resolve, 8000)
    void closePresentations().catch(() => {}).finally(() => {
      clearTimeout(deadline)
      resolve()
    })
  })
  return cleanupPromise
}

async function boot() {
  process.env.LUCKY_NIGHT_DATA_DIR = path.join(app.getPath('userData'), 'data')
  const { startServer } = await import('../server/index.js')
  const {
    notifyUpdaterState,
    setPresentationFocusHandler,
    setUpdaterController,
    stopPresentations,
  } = await import('../server/api.js')
  closePresentations = stopPresentations
  setPresentationFocusHandler((target) => {
    if (!quitting) displayWindows.setPresentationTarget(target)
  })
  const started = await startEmbeddedServer(startServer)
  server = started.server
  baseUrl = `http://127.0.0.1:${started.port}`

  const autoUpdater = await loadAutoUpdater()
  appUpdater = createAppUpdater({
    app,
    autoUpdater,
    dialog,
    shell,
    openAdmin: () => displayWindows.openAdmin(),
    prepareForInstall: releaseResourcesBeforeQuit,
    onStateChange: notifyUpdaterState,
  })
  setUpdaterController(appUpdater)

  installMenu()
  displayWindows.openStage()
  appUpdater.scheduleStartupCheck()
}

app.on('second-instance', () => {
  if (baseUrl) displayWindows.openStage()
})

app.whenReady().then(() => singleInstance ? boot() : undefined).catch((error) => {
  console.error('桌面端启动失败：', error)
  app.quit()
})

app.on('window-all-closed', () => app.quit())

app.on('before-quit', (event) => {
  if (!quitting && closePresentations) {
    event.preventDefault()
    void releaseResourcesBeforeQuit().finally(() => app.quit())
    return
  }
  appUpdater?.dispose()
  server?.close()
  server = null
})
