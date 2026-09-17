/** 全站数据模型 —— 大屏与管理端共用同一份 store */

export type Person = {
  id: string
  name: string
  dept: string
}

export type Prize = {
  id: string
  name: string
  gift: string
  /** 奖品总数 */
  total: number
  /**
   * 本轮活动的最大抽出量（硬上限），默认与 total 一致。
   * 调小于 total 表示「准备了这么多奖品，但今晚只抽这么多」。
   * 旧数据可能没有这个字段，读取时统一走 normalizePrizes() 补齐。
   */
  maxDraw: number
}

export type WinRecord = {
  id: string
  person: Person
  prizeId: string
  prizeName: string
  gift: string
  /** 同一轮抽奖共享的 round 标识 */
  round: string
  /** ISO 时间串 */
  time: string
}

/** 内置音效（Web Audio 实时合成，不依赖任何音频文件） */
export type SfxKey = 'none' | 'tick' | 'chime' | 'drumroll' | 'fanfare' | 'bell'

export type AudioSettings = {
  /** 背景音乐 */
  bgmEnabled: boolean
  bgmVolume: number // 0 ~ 1
  bgmLoop: boolean
  bgmAssetId: string | null
  bgmName: string
  /** 进入大屏后自动尝试播放（浏览器通常需要一次用户交互） */
  bgmAutoplay: boolean
  /** 音效 */
  sfxEnabled: boolean
  sfxVolume: number // 0 ~ 1
  rollSfx: SfxKey
  winSfx: SfxKey
}

export type BackgroundSettings = {
  presetId: string
  imageAssetId: string | null
  imageName: string
  imageOpacity: number // 0 ~ 100
  imageBlur: number // px
  dim: number // 0 ~ 100 压暗层
  spotlight: boolean
}

export type DrawSettings = {
  /**
   * 每轮抽取人数上限（hi现场式硬限制）。
   *
   * 这里曾经还有个 `batchDefault`（每轮默认人数），已废弃：
   * 大屏打开时的「本轮抽取」现在直接取**当前奖项的可用名额**（见 `autoBatchFor`），
   * 切到三等奖就是 30、切到特等奖就是 1，不用再手动加。
   * 老 `settings.json` 里残留的 `batchDefault` 字段会被忽略。
   */
  batchMax: number
  /** 滚动刷新间隔 ms */
  rollInterval: number
  /** 自动停止秒数，0 = 手动停止 */
  autoStopSeconds: number
  /** 每人最多中奖次数，1 = 中过不再参与 */
  maxWinsPerPerson: number
  /** 揭晓时每人间隔 ms */
  revealDelay: number
  /** 中奖撒金 */
  confetti: boolean
  /** 抽奖过程音效开关 */
  soundOnDraw: boolean
  /**
   * 部门保底：本轮名额 ≥ 抽奖池中的部门数时，
   * 先给每个部门各留 1 个名额，剩余名额再全体随机，保证每个部门至少 1 人中奖。
   * 名额不足覆盖所有部门时自动失效（退回纯随机）。
   */
  deptCoverage: boolean
}

export type StageCopy = {
  kicker: string
  year: string
  title: string
  subtitle: string
  arenaBottom: string
  footerNote: string
  footerBrand: string
}

export type LotteryData = {
  copy: StageCopy
  people: Person[]
  prizes: Prize[]
  records: WinRecord[]
  audio: AudioSettings
  background: BackgroundSettings
  draw: DrawSettings
  /** 大屏上当前选中的奖项 */
  selectedPrizeId: string
  /** 大屏上当前设定的一轮人数 */
  batch: number
}

export type Phase = 'idle' | 'rolling' | 'done'

/** 单个客户端的运行时上下文 */
export type StageSnapshot = {
  phase: Phase
  prizeId: string
  batch: number
  winners: Person[]
  roundLabel: string
}
