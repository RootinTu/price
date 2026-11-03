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

export async function uploadPresentation(file: File): Promise<{ slideAssetIds: string[]; pptxAssetId: string }> {
  const res = await fetch(`/api/presentations?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    body: file,
  })
  const result = await res.json() as { slideAssetIds?: string[]; pptxAssetId?: string; error?: string }
  if (!res.ok || !Array.isArray(result.slideAssetIds) || !result.pptxAssetId) {
    throw new Error(result.error || 'PPTX 导入失败')
  }
  return { slideAssetIds: result.slideAssetIds, pptxAssetId: result.pptxAssetId }
}

export type PresentationAction = 'start' | 'goto' | 'next' | 'previous' | 'pause' | 'stop' | 'status'
export type PresentationStatus = { running: boolean; slide: number; count: number; clickIndex?: number; clickCount?: number }

export async function setDisplayTarget(target: 'stage' | 'slides'): Promise<void> {
  const res = await fetch('/api/display-target', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target }),
  })
  if (!res.ok) throw new Error('投屏窗口切换失败，请检查本地服务')
}

export async function controlPresentation(action: PresentationAction, assetId: string, page?: number, range?: { start: number; end: number }): Promise<PresentationStatus> {
  const res = await fetch('/api/presentation-control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, assetId, page, rangeStart: range?.start, rangeEnd: range?.end }),
  })
  const result = await res.json() as PresentationStatus & { error?: string }
  if (!res.ok) throw new Error(result.error || 'PowerPoint 放映操作失败')
  return result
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
