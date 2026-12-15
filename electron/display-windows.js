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

  const syncStageFullscreen = (fullscreen, exitHtml = false) => {
    if (!alive(stage)) return
    const flag = fullscreen ? 'true' : 'false'
    const cleanup = exitHtml
      ? ';if(document.fullscreenElement){document.exitFullscreen().catch(()=>{})}'
      : ''
    // 同步窗口全屏状态到页面根节点，使 F11 / PPT 切回抽奖时的全屏与 F 键 HTML 全屏保持一致的纯净大屏样式。
    stage.webContents?.executeJavaScript?.(
      `document.documentElement.toggleAttribute('data-stage-fullscreen', ${flag})${cleanup}`,
    )?.catch?.(() => {})
  }

  const updateStageLayer = (fullscreenOverride, { exitHtml = false } = {}) => {
    if (!alive(stage)) return
    // Electron 44 在 Windows 触发 enter/leave-full-screen 瞬间，isFullScreen() 尚未更新，优先使用事件明确状态。
    const fullscreen = typeof fullscreenOverride === 'boolean'
      ? fullscreenOverride
      : (htmlFullscreen || stage.isFullScreen())
    stage.setAlwaysOnTop(!showingPresentation && fullscreen, 'screen-saver')
    stage.flashFrame(false)
    syncStageFullscreen(fullscreen, exitHtml)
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
      let enteredFullscreen = false
      if (restoreFullscreen && !htmlFullscreen && !stage.isFullScreen()) {
        stage.setFullScreen(true)
        enteredFullscreen = true
      }
      updateStageLayer(enteredFullscreen ? true : undefined)
      if (!activate) stage.moveTop()
      return stage
    }
    stage = createWindow('/#/stage', { activate, fullscreen: restoreFullscreen })
    const win = stage
    htmlFullscreen = false
    win.webContents.on('enter-html-full-screen', () => { htmlFullscreen = true; updateStageLayer(true) })
    win.webContents.on('leave-html-full-screen', () => {
      htmlFullscreen = false
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer(false)
    })
    win.webContents.on('did-finish-load', () => syncStageFullscreen(htmlFullscreen || win.isFullScreen()))
    win.webContents.on('before-input-event', (event, input) => {
      // 窗口处于原生全屏（非 HTML 全屏）时，按 F 键直接退出全屏，避免再次触发 requestFullscreen 导致退不出。
      if (
        input?.type === 'keyDown'
        && !input.isAutoRepeat
        && !input.control
        && !input.alt
        && !input.meta
        && String(input.key || '').toLowerCase() === 'f'
        && win.isFullScreen()
        && !htmlFullscreen
      ) {
        event.preventDefault()
        restoreFullscreen = false
        win.setFullScreen(false)
        updateStageLayer(false, { exitHtml: true })
      }
    })
    win.on('enter-full-screen', () => updateStageLayer(true))
    win.on('leave-full-screen', () => {
      htmlFullscreen = false
      if (!showingPresentation && win.isVisible()) restoreFullscreen = false
      updateStageLayer(false, { exitHtml: true })
    })
    win.on('ready-to-show', () => {
      if (showingPresentation) {
        backgroundStage()
      } else {
        let enteredFullscreen = false
        if (restoreFullscreen && !htmlFullscreen && !win.isFullScreen()) {
          win.setFullScreen(true)
          enteredFullscreen = true
        }
        updateStageLayer(enteredFullscreen ? true : undefined)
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
      // 仅在从全屏 PPT / 幻灯片放映切回抽奖大屏时自动进入纯净全屏；
      // 若当前已在抽奖大屏窗口化操作（如直接点“开始抽奖”），尊重当前窗口态，不强制拉全屏。
      const fromPresentation = showingPresentation
      openStage({ activate: false, fullscreen: fromPresentation })
    }
  }

  return { openStage, openAdmin, openSlides, setPresentationTarget }
}
