/** 全站数据模型 —— 大屏与管理端共用同一份 store */

export type Person = {
  id: string
  name: string
  dept: string
}

export type PrizeEffectTheme = 'gold' | 'crimson'
export type PrizeVideoMode = 'builtin' | 'custom' | 'none'

/** 奖项专属视频特效配置（老数据缺失时自动按奖项名推导默认配置） */
export type PrizeEffectConfig = {
  /** 是否开启专属视频特效（一等奖/特等奖默认开启，其它奖项默认关闭） */
  videoEnabled: boolean
  /** 开奖前导片头视频：builtin（内置）/ custom（自定义上传）/ none（关闭） */
  introMode: PrizeVideoMode
  /** 滚动与揭晓循环动态视频背景：builtin（内置）/ custom（自定义上传）/ none（关闭） */
  bgMode: PrizeVideoMode
  /** 内置视频配色主题：gold（璀璨金色）/ crimson（盛典中国红） */
  theme: PrizeEffectTheme
  /** 自定义开奖片头视频资源 ID */
  introAssetId: string | null
  introName: string
  /** 自定义动态背景视频资源 ID */
  bgAssetId: string | null
  bgName: string
  /** 播放视频时是否静音（默认静音，避免与现场背景音乐冲突） */
  muted: boolean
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
  /** 奖项专属视频特效配置（可选，缺省时由 prizeEffectOf() 推导默认值） */
  effect?: PrizeEffectConfig
}

/**
 * 环节里的一页幻灯片。
 *
 * 关键在 `pptxPage`：原生放映（PowerPoint 自己播）时，我们只能按「原始 deck 的第几页」
 * 去 goto，所以必须记住这一页是从哪份 PPTX 的第几页来的。
 * 图片导入没有原始 deck，两个字段都是 null。
 */
export type FlowSlidePage = {
  assetId: string
  /** 来源 PPTX 资源；图片导入时为 null */
  pptxAssetId: string | null
  /** 在来源 PPTX 中的页码，从 1 开始；图片导入时为 null */
  pptxPage: number | null
}

/** 导入过的 PPTX 素材。多个环节可以各取其中几页，不用重复导入同一份文件。 */
export type FlowDeck = {
  id: string
  name: string
  pptxAssetId: string | null
  pages: FlowSlidePage[]
}

export type FlowStep = {
  id: string
  title: string
  kind: 'slides' | 'lottery' | 'interlude'
  /**
   * 本环节要上屏的页，按播放顺序。是 `sourcePages` 的子集。
   * 播控台翻到最后一页时进入下一环节；原生窗口也可独立自由翻整份 PPT。
   */
  slideAssetIds: string[]
  /**
   * 本环节已导入的全部页（含被取消勾选的）。
   * 取消勾选只把它从 `slideAssetIds` 里摘掉，页本身仍留在这里，随时能勾回来，不用重新导入。
   * 老数据没有这个字段，读取时由 `slideAssetIds` 推导（见 `normalizeFlow`）。
   */
  sourcePages?: FlowSlidePage[]
  /** 原始 PPTX，用于 Windows PowerPoint 原生动画放映。 */
  pptxAssetId?: string | null
  nativePlayback?: boolean
  /** 每次进入本环节时从第几张已选页开始，零基；与来源 PPTX 页码无关。 */
  startSlideIndex?: number
  /** 抽奖环节要切换到的奖项。 */
  prizeId: string | null
}

export type EventFlow = {
  steps: FlowStep[]
  /** null 为抽奖大屏；deck:<素材 ID> 为直接播放整份 PPT，不创建编排环节。 */
  activeStepId: string | null
  slideIndex: number
  /** PPTX 素材库：第二轮想用同一份 deck 的另外几页时，直接从这里挑，不必再导一次。 */
  decks?: FlowDeck[]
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
  /** 主持人手动推进的演出流程。 */
  flow: EventFlow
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
