import { app, BrowserWindow, Menu, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = '星耀之夜抽奖系统'

let server = null
let baseUrl = ''
let stageWindow = null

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
      createWindow(`/${hash}`, {
        width: hash.startsWith('#/admin') ? 1280 : 1440,
        height: hash.startsWith('#/admin') ? 820 : 900,
        title: hash.startsWith('#/admin') ? `管理后台 · ${APP_NAME}` : APP_NAME,
      })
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

  win.once('ready-to-show', () => win.show())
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
          click: () => {
            if (stageWindow && !stageWindow.isDestroyed()) {
              stageWindow.show()
              stageWindow.focus()
            } else {
              stageWindow = createWindow('/#/stage')
            }
          },
        },
        {
          label: '打开管理后台',
          accelerator: 'Ctrl+2',
          click: () => createWindow('/#/admin', { width: 1280, height: 820, title: `管理后台 · ${APP_NAME}` }),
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
  ])
  Menu.setApplicationMenu(menu)
}

async function boot() {
  process.env.LUCKY_NIGHT_DATA_DIR = path.join(app.getPath('userData'), 'data')
  const { startServer } = await import('../server/index.js')
  const { setPresentationFocusHandler } = await import('../server/api.js')
  setPresentationFocusHandler(() => {
    if (!stageWindow || stageWindow.isDestroyed()) return
    if (stageWindow.isMinimized()) stageWindow.restore()
    stageWindow.show()
    stageWindow.focus()
  })
  const started = await startServer({ port: 0, host: '127.0.0.1' })
  server = started.server
  baseUrl = `http://127.0.0.1:${started.port}`

  installMenu()
  stageWindow = createWindow('/#/stage')
  stageWindow.on('closed', () => {
    stageWindow = null
  })
}

app.on('second-instance', () => {
  if (stageWindow && !stageWindow.isDestroyed()) {
    if (stageWindow.isMinimized()) stageWindow.restore()
    stageWindow.show()
    stageWindow.focus()
  }
})

app.whenReady().then(() => singleInstance ? boot() : undefined).catch((error) => {
  console.error('桌面端启动失败：', error)
  app.quit()
})

app.on('window-all-closed', () => app.quit())

app.on('before-quit', () => {
  server?.close()
  server = null
})
