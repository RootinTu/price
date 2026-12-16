import { create } from 'zustand'
import { authHeaders } from '../lib/remoteAuth'
import { isApiReady } from '../lib/api'
import { toast, toastError } from '../components/Toast'

export type UpdaterStatus =
  | 'idle'
  | 'unsupported'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export type UpdaterMode = 'desktop' | 'web' | 'unpackaged' | 'msix'

export type UpdaterProgress = {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export type UpdaterState = {
  status: UpdaterStatus
  supported: boolean
  canCheck: boolean
  mode: UpdaterMode
  currentVersion: string
  latestVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  releaseDate: string | null
  releaseUrl: string
  progress: UpdaterProgress | null
  checkedAt: number | null
  error: string | null
  willInstallOnQuit: boolean
}

type UpdaterStore = {
  info: UpdaterState | null
  loading: boolean
  bannerDismissedVersion: string | null

  init: () => () => void
  refresh: () => Promise<UpdaterState | null>
  checkForUpdates: (opts?: { notify?: boolean }) => Promise<UpdaterState | null>
  downloadUpdate: () => Promise<void>
  installUpdate: () => Promise<void>
  openReleases: () => Promise<void>
  dismissBanner: () => void
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data: T & { error?: string } }> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: authHeaders(init?.headers as Record<string, string> | undefined),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  return { ok: res.ok, data }
}

export const useUpdater = create<UpdaterStore>((set, get) => ({
  info: null,
  loading: false,
  bannerDismissedVersion: null,

  init: () => {
    if (!isApiReady()) return () => {}

    void get().refresh()

    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<UpdaterState>).detail
      if (detail && typeof detail === 'object' && typeof detail.status === 'string') {
        set({ info: detail })
      }
    }
    window.addEventListener('lucky-night:updater', onEvent)
    return () => {
      window.removeEventListener('lucky-night:updater', onEvent)
    }
  },

  refresh: async () => {
    if (!isApiReady()) return null
    try {
      const { ok, data } = await fetchJson<UpdaterState>('/api/updater/status')
      if (!ok || !data?.status) return null
      set({ info: data })
      return data
    } catch {
      return null
    }
  },

  checkForUpdates: async ({ notify = true } = {}) => {
    if (!isApiReady()) {
      if (notify) toastError('当前未连接到本地服务，无法检查更新')
      return null
    }
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<UpdaterState>('/api/updater/check', { method: 'POST' })
      if (!ok) {
        if (notify) toastError(data.error || '检查更新失败')
        return null
      }
      set({ info: data, bannerDismissedVersion: null })
      if (notify) {
        if (data.status === 'available' && data.latestVersion) {
          toast(`发现新版本 v${data.latestVersion}`)
        } else if (data.status === 'downloaded' && data.latestVersion) {
          toast(`v${data.latestVersion} 已下载完成，可随时重启安装`)
        } else if (data.status === 'not-available') {
          toast(`当前 v${data.currentVersion} 已是最新版本`)
        } else if (data.status === 'error' && data.error) {
          toastError(data.error)
        }
      }
      return data
    } catch {
      if (notify) toastError('检查更新请求失败，请确认本地服务正常运行')
      return null
    } finally {
      set({ loading: false })
    }
  },

  downloadUpdate: async () => {
    if (!isApiReady()) return
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<UpdaterState & { state?: UpdaterState }>('/api/updater/download', {
        method: 'POST',
      })
      if (!ok) {
        if (data.state) set({ info: data.state })
        toastError(data.error || '启动下载失败')
        return
      }
      set({ info: data })
      toast('已开始在后台下载更新包')
    } catch {
      toastError('启动下载失败，请检查网络连接')
    } finally {
      set({ loading: false })
    }
  },

  installUpdate: async () => {
    if (!isApiReady()) return
    set({ loading: true })
    try {
      const { ok, data } = await fetchJson<{ ok?: boolean; state?: UpdaterState }>('/api/updater/install', {
        method: 'POST',
      })
      if (!ok) {
        if (data.state) set({ info: data.state })
        toastError(data.error || '启动安装程序失败')
        return
      }
      toast('正在关闭应用并启动更新安装程序…')
    } catch {
      toastError('启动安装程序失败')
    } finally {
      set({ loading: false })
    }
  },

  openReleases: async () => {
    const fallbackUrl = get().info?.releaseUrl || 'https://github.com/RootinTu/price/releases'
    if (!isApiReady()) {
      window.open(fallbackUrl, '_blank', 'noopener,noreferrer')
      return
    }
    try {
      const { ok, data } = await fetchJson<{ opened?: boolean; url?: string }>('/api/updater/open-releases', {
        method: 'POST',
      })
      if (!ok || !data.opened) {
        window.open(data.url || fallbackUrl, '_blank', 'noopener,noreferrer')
      }
    } catch {
      window.open(fallbackUrl, '_blank', 'noopener,noreferrer')
    }
  },

  dismissBanner: () => {
    const version = get().info?.latestVersion || '__current__'
    set({ bannerDismissedVersion: version })
  },
}))
