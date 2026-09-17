import type { BackgroundSettings, StageCopy } from '../store/types'

export type BackgroundPreset = {
  id: string
  name: string
  /** 页面底色 */
  base: string
  /** 叠加的径向光晕 */
  glow: string
  /** 侧栏/卡片用的浅色高光 */
  tint: string
}

/**
 * 背景预设。全部只用 CSS 渐变实现，不依赖图片文件，
 * 投到大屏上也不会有放大模糊的问题。
 */
export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  {
    id: 'violet',
    name: '星夜紫（默认）',
    base: '#100e1f',
    glow: 'radial-gradient(ellipse at 65% 40%, #34234470, transparent 55%)',
    tint: '#34234470',
  },
  {
    id: 'champagne',
    name: '香槟金',
    base: '#141019',
    glow:
      'radial-gradient(ellipse at 30% 20%, #6a512a5c, transparent 58%), radial-gradient(ellipse at 78% 72%, #8a6d2f38, transparent 55%)',
    tint: '#6a512a5c',
  },
  {
    id: 'midnight',
    name: '深海蓝',
    base: '#080d1c',
    glow:
      'radial-gradient(ellipse at 50% 30%, #1b3a6b66, transparent 60%), radial-gradient(ellipse at 20% 80%, #0f2a4a55, transparent 55%)',
    tint: '#1b3a6b66',
  },
  {
    id: 'crimson',
    name: '中国红',
    base: '#170a0c',
    glow:
      'radial-gradient(ellipse at 60% 35%, #6d1f2659, transparent 58%), radial-gradient(ellipse at 25% 75%, #8a2c2750, transparent 55%)',
    tint: '#6d1f2659',
  },
  {
    id: 'emerald',
    name: '翡翠绿',
    base: '#08150f',
    glow:
      'radial-gradient(ellipse at 62% 38%, #1d5c4266, transparent 58%), radial-gradient(ellipse at 22% 78%, #14503a4d, transparent 55%)',
    tint: '#1d5c4266',
  },
  {
    id: 'ink',
    name: '纯黑幕布',
    base: '#050508',
    glow: 'radial-gradient(ellipse at 50% 45%, #2a274055, transparent 62%)',
    tint: '#2a274055',
  },
]

export function getPreset(id: string): BackgroundPreset {
  return BACKGROUND_PRESETS.find((p) => p.id === id) ?? BACKGROUND_PRESETS[0]
}

/** 把设置拼成可直接用于 style 的 CSS 值 */
export function backgroundStyle(bg: BackgroundSettings, imageUrl?: string | null): React.CSSProperties {
  const preset = getPreset(bg.presetId)
  const layers: string[] = []
  if (imageUrl) {
    const blur = bg.imageBlur > 0 ? `blur(${bg.imageBlur}px)` : undefined
    layers.push(`${blur ? `${blur} ` : ''}url("${imageUrl}")`)
  }
  layers.push(preset.glow)
  layers.push(preset.base)

  return {
    backgroundColor: preset.base,
    backgroundImage: layers.join(', '),
    backgroundSize: imageUrl ? `cover, cover, cover` : undefined,
    backgroundPosition: imageUrl ? `center, center, center` : undefined,
    backgroundRepeat: 'no-repeat',
  }
}

export const DEFAULT_COPY: StageCopy = {
  kicker: 'ANNUAL CELEBRATION',
  year: '2026',
  title: '星耀之夜 · 好事发生',
  subtitle: '每一份同行，都值得一份幸运',
  arenaBottom: '✦ GOOD LUCK TO EVERYONE ✦',
  footerNote: '让幸运发生，让美好被记住。',
  footerBrand: 'LUCKY NIGHT / 2026',
}
