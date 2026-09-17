import { useEffect, useState } from 'react'
import { resolveAssetUrl } from '../lib/assets'

/** 把 assetId 解析成可直接用于 <img>/background 的 URL */
export function useAssetUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!id) {
      setUrl(null)
      return
    }
    let cancelled = false
    void resolveAssetUrl(id).then((resolved) => {
      if (!cancelled) setUrl(resolved)
    })
    // 注意：objectURL 由 assets 模块统一缓存与回收，这里不做 revoke，
    // 否则同一资源被多处引用时会被提前释放。
    return () => {
      cancelled = true
    }
  }, [id])

  return url
}
