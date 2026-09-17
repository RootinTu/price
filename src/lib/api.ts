import type { LotteryData, Person, Prize, WinRecord } from '../store/types'

/**
 * 后端 API 封装
 * 服务由本地 Node 进程提供（开发时挂在 Vite dev server 上，生产时是独立服务），
 * 所以这里用相对路径，天然同源，不需要配代理。
 */

export type RemoteState = {
  people?: Person[]
  prizes?: Prize[]
  records?: WinRecord[]
  settings?: Partial<LotteryData>
  rev?: number
  updatedAt?: number
}

export type UploadedAsset = {
  id: string
  url: string
  size: number
  mimeType: string
}

/** null = 还没探测过 */
let apiReady: boolean | null = null

export async function detectApi(force = false): Promise<boolean> {
  if (apiReady !== null && !force) return apiReady
  try {
    const res = await fetch('/api/health', { cache: 'no-store' })
    if (!res.ok) {
      apiReady = false
      return false
    }
    const data = (await res.json()) as { storage?: string }
    apiReady = data?.storage === 'json'
  } catch {
    apiReady = false
  }
  return apiReady
}

export function isApiReady(): boolean {
  return apiReady === true
}

export async function fetchState(): Promise<RemoteState | null> {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as RemoteState
  } catch {
    return null
  }
}

export async function patchState(patch: RemoteState): Promise<{ rev: number; updatedAt: number } | null> {
  try {
    const res = await fetch('/api/state', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) return null
    return (await res.json()) as { rev: number; updatedAt: number }
  } catch {
    return null
  }
}

/** 以原始请求体上传文件，避免 multipart 解析开销 */
export async function uploadAssetFile(file: File): Promise<UploadedAsset | null> {
  try {
    const res = await fetch(`/api/assets?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    })
    if (!res.ok) return null
    const data = (await res.json()) as UploadedAsset & { ok?: boolean }
    return { id: data.id, url: data.url, size: data.size, mimeType: data.mimeType }
  } catch {
    return null
  }
}

export async function deleteAssetFile(id: string): Promise<void> {
  try {
    await fetch(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch {
    /* 资源已不存在时忽略 */
  }
}

export function apiAssetUrl(id: string): string {
  return `/api/assets/${encodeURIComponent(id)}`
}
