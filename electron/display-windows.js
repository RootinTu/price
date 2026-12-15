/** 投屏切换只调整既有窗口层级，自动播控不抢操作员键盘焦点。 */
export function createDisplayWindows(createWindow, appName) {
  let stage = null
  let admin = null
  let slides = null
  let htmlFullscreen = false
  let showingPresentation = false
  let showingSlides = false
  let restoreFullscreen = false

  const alive = (win) => win && !win.isDestroyed()

  const updateStageLayer = () => {
    if (!alive(stage)) return
    const fullscreen = htmlFullscreen || stage.isFullScreen()
    stage.setAlwaysOnTop(!showingPresentation && fullscreen, 'screen-saver')
    stage.flashFrame(false)
  }

  const reveal = (win, activate) => {
    if (activate) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else {
      if (!win.isVisible() || win.isMinimized()) win.showInactive()
      win.moveTop()
    }
    win.flashFrame(false)
  }

  const backgroundStage = () => {
    if (!alive(stage)) return
    restoreFullscreen = restoreFullscreen || htmlFullscreen || stage.isFullScreen()
    stage.setAlwaysOnTop(false)
    stage.flashFrame(false)
    stage.hide()
  }

  const backgroundSlides = () => {
    if (!alive(slides)) return
    slides.setAlwaysOnTop(false)
    slides.flashFrame(false)
    slides.hide()
  }

  const openStage = ({ activate = true, fullscreen = false } = {}) => {
    showingPresentation = false
    showingSlides = false
    if (fullscreen) restoreFullscreen = true
    backgroundSlides()
    if (alive(admin)) admin.setAlwaysOnTop(false)
    if (alive(stage)) {
      // Windows 下对隐藏窗口调用 setFullScreen(true) 可能在 showInactive 后失效，先显窗再置全屏并置顶。
      reveal(stage, activate)
      if (restoreFullscreen && !htmlFullscreen && !stage.isFullScreen()) stage.setFullScreen(true)
      updateStageLayer()
      if (!activate) stage.moveTop()
      return stage
    }
    stage = createWindow('/#/stage', { activate, fullscreen: restoreFullscreen })
    const win = stage
    htmlFullscreen = false
    win.webContents.on('enter-html-full-screen', () => { htmlFullscreen = true; updateStageLayer() })
    win.webContents.on('leave-html-full-screen', () => {
      htmlFullscreen = false
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer()
    })
    win.on('enter-full-screen', updateStageLayer)
    win.on('leave-full-screen', () => {
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer()
    })
    win.on('ready-to-show', () => {
      if (showingPresentation) {
        backgroundStage()
      } else {
        if (restoreFullscreen && !htmlFullscreen && !win.isFullScreen()) win.setFullScreen(true)
        updateStageLayer()
      }
    })
    win.on('closed', () => { if (stage === win) { stage = null; htmlFullscreen = false; restoreFullscreen = false } })
    return win
  }

  const openSlides = () => {
    showingPresentation = true
    showingSlides = true
    if (alive(admin)) admin.setAlwaysOnTop(false)
    const show = () => {
      if (!showingSlides || !alive(slides)) return
      slides.setAlwaysOnTop(true, 'screen-saver')
      reveal(slides, false)
      backgroundStage()
    }
    if (alive(slides)) { show(); return slides }
    const bounds = alive(stage) ? stage.getBounds() : {}
    slides = createWindow('/#/presentation', { ...bounds, activate: false, fullscreen: true, title: `幻灯片放映 · ${appName}` })
    const win = slides
    win.on('ready-to-show', () => { if (showingSlides) show(); else backgroundSlides() })
    win.on('closed', () => { if (slides === win) slides = null })
    return win
  }

  const openAdmin = () => {
    // 用户主动打开控制台时允许它盖过全屏投屏，单屏电脑也能回到后台操作。
    if (alive(stage)) stage.setAlwaysOnTop(false)
    if (alive(admin)) {
      admin.setAlwaysOnTop(true, 'screen-saver')
      reveal(admin, true)
      admin.moveTop()
      return admin
    }
    admin = createWindow('/#/admin', { width: 1280, height: 820, title: `管理后台 · ${appName}` })
    const win = admin
    win.on('focus', () => {
      if (alive(stage)) stage.setAlwaysOnTop(false)
      win.setAlwaysOnTop(true, 'screen-saver')
    })
    win.on('blur', () => { if (alive(win)) win.setAlwaysOnTop(false) })
    win.on('closed', () => { if (admin === win) admin = null })
    return win
  }

  const setPresentationTarget = (target) => {
    if (target === 'presentation') {
      showingPresentation = true
      showingSlides = false
      if (alive(admin)) admin.setAlwaysOnTop(false)
      backgroundSlides()
      backgroundStage()
    } else if (target === 'slides') {
      openSlides()
    } else {
      // 先把抽奖大屏以全屏接到前面，再让 PPT 放映留在后台，不露出桌面或小窗口。
      openStage({ activate: false, fullscreen: true })
    }
  }

  return { openStage, openAdmin, openSlides, setPresentationTarget }
}
