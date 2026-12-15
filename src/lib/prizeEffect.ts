import type { Prize, PrizeEffectConfig, PrizeEffectTheme, PrizeVideoMode } from '../store/types'
import type { ConfettiTier } from '../components/Confetti'

export const BUILTIN_EFFECT_VIDEOS: Record<PrizeEffectTheme, { intro: string; bg: string }> = {
  gold: {
    intro: './effects/first-intro.webm',
    bg: './effects/first-bg.webm',
  },
  crimson: {
    intro: './effects/grand-intro.webm',
    bg: './effects/grand-bg.webm',
  },
}

/** 按奖项名称识别默认特效档位 */
export function defaultTierOfPrizeName(name: string): ConfettiTier {
  const text = (name || '').trim()
  if (/特等奖|终极大奖|至尊奖/.test(text)) return 'grand'
  if (/一等奖/.test(text)) return 'first'
  return 'normal'
}

/** 构造某奖项的默认视频特效配置：特等奖默认红金视频，一等奖默认金色视频，其余默认关闭 */
export function defaultPrizeEffect(name: string): PrizeEffectConfig {
  const tier = defaultTierOfPrizeName(name)
  const autoOn = tier === 'grand' || tier === 'first'
  const theme: PrizeEffectTheme = tier === 'grand' ? 'crimson' : 'gold'
  return {
    videoEnabled: autoOn,
    introMode: autoOn ? 'builtin' : 'none',
    bgMode: autoOn ? 'builtin' : 'none',
    theme,
    introAssetId: null,
    introName: '',
    bgAssetId: null,
    bgName: '',
    muted: true,
  }
}

function validMode(value: unknown, fallback: PrizeVideoMode): PrizeVideoMode {
  return value === 'builtin' || value === 'custom' || value === 'none' ? value : fallback
}

/** 将可能残缺或旧版本的奖项 effect 归一化为完整配置 */
export function resolvePrizeEffect(prize: Pick<Prize, 'name' | 'effect'>): PrizeEffectConfig {
  const base = defaultPrizeEffect(prize.name)
  const raw = prize.effect
  if (!raw || typeof raw !== 'object') return base
  return {
    videoEnabled: typeof raw.videoEnabled === 'boolean' ? raw.videoEnabled : base.videoEnabled,
    introMode: validMode(raw.introMode, base.introMode),
    bgMode: validMode(raw.bgMode, base.bgMode),
    theme: raw.theme === 'crimson' || raw.theme === 'gold' ? raw.theme : base.theme,
    introAssetId: typeof raw.introAssetId === 'string' && raw.introAssetId ? raw.introAssetId : null,
    introName: typeof raw.introName === 'string' ? raw.introName : '',
    bgAssetId: typeof raw.bgAssetId === 'string' && raw.bgAssetId ? raw.bgAssetId : null,
    bgName: typeof raw.bgName === 'string' ? raw.bgName : '',
    muted: typeof raw.muted === 'boolean' ? raw.muted : true,
  }
}

/** 推导该奖项在大屏上的视觉档位（驱动礼炮/烟花配色与中奖加冕框） */
export function effectivePrizeTier(prize: Pick<Prize, 'name' | 'effect'>): ConfettiTier {
  const eff = resolvePrizeEffect(prize)
  const byName = defaultTierOfPrizeName(prize.name)
  if (!eff.videoEnabled) return byName
  if (eff.theme === 'crimson') return 'grand'
  if (eff.theme === 'gold') return 'first'
  return byName
}
