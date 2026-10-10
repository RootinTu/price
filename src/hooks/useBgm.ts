import { useCallback, useEffect, useRef, useState } from 'react'
import { BgmPlayer, unlockAudio } from '../lib/audio'
import { resolveAssetUrl } from '../lib/assets'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'

type BgmApi = {
  /** 浏览器拦截了自动播放，需要用户点一下 */
  blocked: boolean
  playing: boolean
  /** 资源已就绪 */
  ready: boolean
  play: () => void
  pause: () => void
  toggle: () => void
}

/**
 * 背景音乐控制器（只在大屏页面挂载）
 * - 音频文件存在 IndexedDB，按 assetId 读取
 * - 自动播放被拦截时返回 blocked=true，由页面渲染一个「点击开启音效」遮罩
 * - 监听管理端下发的 bgm 指令，实现远程播放/暂停
 */
export function useBgm(suspended = false): BgmApi {
  const bgmEnabled = useStore((s) => s.audio.bgmEnabled)
  const bgmAssetId = useStore((s) => s.audio.bgmAssetId)
  const bgmVolume = useStore((s) => s.audio.bgmVolume)
  const bgmLoop = useStore((s) => s.audio.bgmLoop)
  const bgmAutoplay = useStore((s) => s.audio.bgmAutoplay)
  const setBgmPlaying = useLive((s) => s.setBgmPlaying)

  const playerRef = useRef<BgmPlayer | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)

  const active = bgmEnabled && !!bgmAssetId && !suspended

  const getPlayer = useCallback(() => {
    if (!playerRef.current) playerRef.current = new BgmPlayer()
    return playerRef.current
  }, [])

  const tryPlay = useCallback(async () => {
    if (!active) {
      setPlaying(false)
      setBlocked(false)
      setBgmPlaying(false)
      return false
    }
    unlockAudio()
    const ok = await getPlayer().play()
    setPlaying(ok)
    setBlocked(!ok)
    setBgmPlaying(ok)
    return ok
  }, [active, getPlayer, setBgmPlaying])

  const pause = useCallback(() => {
    getPlayer().pause()
    setPlaying(false)
    setBgmPlaying(false)
  }, [getPlayer, setBgmPlaying])

  const toggle = useCallback(() => {
    unlockAudio()
    if (playing) pause()
    else void tryPlay()
  }, [playing, pause, tryPlay])

  /* 装载音频资源 —— 只在开关或资源变化时重新读取 */
  useEffect(() => {
    const player = getPlayer()
    let cancelled = false

    if (!active) {
      player.stop()
      setReady(false)
      setPlaying(false)
      setBlocked(false)
      setBgmPlaying(false)
      return
    }

    void (async () => {
      const url = await resolveAssetUrl(bgmAssetId)
      if (cancelled) return
      if (!url) {
        setReady(false)
        return
      }
      await player.loadUrl(url, { volume: bgmVolume, loop: bgmLoop, play: false })
      if (cancelled) return
      setReady(true)
    })()

    return () => {
      cancelled = true
    }
    // 音量/循环/自动播放的变化在下面的独立 effect 中同步，避免重复加载文件
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bgmAssetId, getPlayer, setBgmPlaying, tryPlay])

  /*
   * 自动播放开关必须真正控制待机音乐：
   * - 开启：资源就绪后自动尝试播放；
   * - 关闭：立即停下自动播放，但仍可通过大屏按钮或管理端手动开启。
   */
  useEffect(() => {
    if (!ready || !active) return
    if (bgmAutoplay) void tryPlay()
    else pause()
  }, [active, bgmAutoplay, ready, tryPlay, pause])

  /* 参数同步 */
  useEffect(() => {
    const player = getPlayer()
    player.setVolume(bgmVolume)
    player.setLoop(bgmLoop)
  }, [bgmVolume, bgmLoop, getPlayer])

  /* 首次用户交互解锁音频（浏览器策略要求） */
  useEffect(() => {
    if (!active || !bgmAutoplay) return
    const onGesture = () => {
      void tryPlay()
    }
    window.addEventListener('pointerdown', onGesture, { once: true })
    window.addEventListener('keydown', onGesture, { once: true })
    return () => {
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
  }, [active, bgmAutoplay, tryPlay])

  /* 响应管理端下发的远程指令 */
  useEffect(() => {
    const onCmd = (e: Event) => {
      const detail = (e as CustomEvent<'play' | 'pause' | 'toggle'>).detail
      if (detail === 'play') void tryPlay()
      else if (detail === 'pause') pause()
      else toggle()
    }
    window.addEventListener('lucky-night:bgm', onCmd as EventListener)
    return () => window.removeEventListener('lucky-night:bgm', onCmd as EventListener)
  }, [tryPlay, pause, toggle])

  /* 组件卸载时停掉，避免切走路由还在放歌 */
  useEffect(() => {
    return () => {
      playerRef.current?.stop()
      playerRef.current = null
    }
  }, [])

  return {
    blocked: blocked && active,
    playing,
    ready,
    play: () => void tryPlay(),
    pause,
    toggle,
  }
}
