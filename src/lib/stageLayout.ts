/**
 * 大屏中奖名单 / 席位墙的 2D 自适应分行与分页求解器。
 *
 * 核心原则：按「实测屏幕宽高 + 人数」自动选择最优行数与列数，确保每张中奖卡尽可能大且清晰可见：
 * 1. 枚举所有均衡行数（cols = ceil(count / rows)），在实测 (width, height) 双约束下求最大头像直径，
 *    自动适配横屏 / 竖屏 / 720p / 900p / 1080p / 2K / 4K，杜绝 6+1 / 9+1 孤儿尾行；
 * 2. 全屏中奖名单模式（mode: 'showcase'）大幅放开上限并设定投影级最小可读直径（82~96px）：
 *    常规人数（1~50 人）一屏铺满最大化展示；超大名单一屏放不下可读尺寸时，
 *    自动均衡分页（如 60 人 → 30+30 两页，每页同样大字号，不把名字压成小蚂蚁、也不用拉滚动条）；
 * 3. 舞台内部模式（mode: 'stage'）保留紧凑兜底，极端人数时顶部对齐滚动不裁切首行。
 */

export type StageWallMode = 'stage' | 'showcase'

export interface StageWallLayoutInput {
  /** 当前展示的卡片总数（揭晓人数 / 历史回看人数 / 待机席位数） */
  count: number
  /** 席位视口实测宽度（px） */
  width: number
  /** 席位视口实测高度（px） */
  height: number
  /** 是否处于揭晓态或已抽完奖项回看态 */
  isWinners: boolean
  /** 是否处于特等奖揭晓态（卡片上方有 ✦ 装饰，需要额外顶部净空） */
  isGrandDone?: boolean
  /** 展示场景：stage（常规舞台内部）或 showcase（抽中后全屏名单幕布） */
  mode?: StageWallMode
}

export interface StageWallLayout {
  cols: number
  rows: number
  /** 每页最多展示人数；单页全部放下时等于 count */
  perPage: number
  /** 总页数（全屏幕布超大容量时自动均衡分页，常规人数恒为 1） */
  pageCount: number
  avatarSize: number
  cardWidth: number
  gapX: number
  gapY: number
  deptFontSize: number
  idFontSize: number
  deptMarginTop: number
  /** 约束 .name-wall 最大宽度以按最优 cols 折行（flex-wrap 下末行自动居中） */
  wallMaxWidth: number
  /** 1~3 人揭晓英雄态或高密度紧凑态时隐藏工号，为头像与部门名让出空间 */
  hideId: boolean
  /** 仅 stage 模式下极端多人数兜底开启纵向滚动；showcase 模式优先走均衡分页 */
  scrollable: boolean
}

const STAGE_MIN_AVATAR = 52
const COMPACT_TRIGGER_AVATAR = 74

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** 根据屏幕尺寸返回全屏名单的最小可读头像直径，确保后排也能看清 */
export function showcaseMinAvatarFor(width: number, height: number): number {
  if (width >= 1500 && height >= 680) return 96
  if (width >= 1000 && height >= 460) return 82
  return 66
}

/** 按人数与展示模式给出美学上限，避免留白过多又不过度夸张 */
function maxAvatarCap(count: number, isWinners: boolean, mode: StageWallMode): number {
  if (mode === 'showcase') {
    if (count <= 1) return 420
    if (count === 2) return 340
    if (count === 3) return 300
    if (count <= 6) return 260
    if (count <= 12) return 240
    if (count <= 20) return 200
    if (count <= 36) return 170
    return 140
  }
  if (count <= 1) return isWinners ? 320 : 220
  if (count === 2) return isWinners ? 250 : 200
  if (count === 3) return isWinners ? 220 : 185
  if (count <= 6) return 200
  if (count <= 12) return 175
  if (count <= 20) return 150
  if (count <= 36) return 126
  return 104
}

function measureCardMetrics(
  d: number,
  count: number,
  rows: number,
  innerW: number,
  isWinners: boolean,
  isGrandDone: boolean,
  hideId: boolean,
  mode: StageWallMode = 'stage',
) {
  const hero = (isWinners || mode === 'showcase') && count <= 3
  const compact = !hero && hideId
  const cardPadX = hero
    ? clamp(Math.round(d * 0.14), 18, 36)
    : clamp(Math.round(d * 0.18), 10, 28)
  const cardWidth = d + cardPadX

  let gapX: number
  if (hero && count === 2 && rows === 1) {
    gapX = clamp(Math.round(innerW * 0.08), 32, 130)
  } else if (hero && count === 3 && rows === 1) {
    gapX = clamp(Math.round(innerW * 0.055), 24, 92)
  } else {
    gapX = clamp(Math.round(d * 0.16), 8, 28)
  }

  let gapY = clamp(Math.round(d * 0.15), 8, 26)
  if (isGrandDone && rows > 1) gapY = Math.max(gapY, 26)

  const deptMarginTop = hero
    ? clamp(Math.round(d * 0.065), 14, 22)
    : compact
      ? clamp(Math.round(d * 0.065), 5, 10)
      : clamp(Math.round(d * 0.075), 6, 12)

  const deptFontSize = hero
    ? clamp(Math.round(d * 0.095), 18, 32)
    : compact
      ? clamp(Math.round(d * 0.165), 13, 22)
      : clamp(Math.round(d * 0.15), 12, 24)

  const idFontSize = hideId ? 0 : clamp(Math.round(d * 0.115), 11, 17)

  const deptHeight = Math.ceil(deptFontSize * 1.35)
  const idHeight = hideId ? 0 : 2 + Math.ceil(idFontSize * 1.35)
  const cardHeight = d + deptMarginTop + deptHeight + idHeight

  return { cardWidth, cardHeight, gapX, gapY, deptMarginTop, deptFontSize, idFontSize }
}

/** 枚举所有不同的均衡列数候选（cols = ceil(count / rows)） */
function candidateGrids(count: number): Array<{ rows: number; cols: number }> {
  const seenCols = new Set<number>()
  const list: Array<{ rows: number; cols: number }> = []
  for (let rows = 1; rows <= count; rows++) {
    const cols = Math.ceil(count / rows)
    if (seenCols.has(cols)) continue
    seenCols.add(cols)
    list.push({ rows, cols })
    if (cols === 1) break
  }
  return list
}

function solveSinglePage(
  pageItems: number,
  innerW: number,
  innerH: number,
  sidePad: number,
  minAvatar: number,
  isWinners: boolean,
  isGrandDone: boolean,
  mode: StageWallMode,
  hideId: boolean,
): (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null {
  const cap = maxAvatarCap(pageItems, isWinners, mode)
  if (cap < minAvatar) return null

  const grids = candidateGrids(pageItems)
  let best: (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null = null

  for (const { rows, cols } of grids) {
    let lo = minAvatar
    let hi = cap
    let fitD = 0

    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const m = measureCardMetrics(mid, pageItems, rows, innerW, isWinners, isGrandDone, hideId, mode)
      const totalW = cols * m.cardWidth + (cols - 1) * m.gapX
      const totalH = rows * m.cardHeight + (rows - 1) * m.gapY
      if (totalW <= innerW && totalH <= innerH) {
        fitD = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    if (fitD > 0) {
      const m = measureCardMetrics(fitD, pageItems, rows, innerW, isWinners, isGrandDone, hideId, mode)
      const exactWallW = cols * m.cardWidth + (cols - 1) * m.gapX + sidePad * 2 + 4
      const candidate = {
        cols,
        rows,
        avatarSize: fitD,
        cardWidth: m.cardWidth,
        gapX: m.gapX,
        gapY: m.gapY,
        deptFontSize: m.deptFontSize,
        idFontSize: m.idFontSize,
        deptMarginTop: m.deptMarginTop,
        wallMaxWidth: Math.min(innerW + sidePad * 2, exactWallW),
        hideId,
        scrollable: false,
        fits: true,
      }
      // 仅当明显更大（> +2px）时才增加行数，避免宽屏把 5 人拆成 3+2
      if (!best || candidate.avatarSize > best.avatarSize + 2) {
        best = candidate
      }
    }
  }

  return best
}

function fitPageBest(
  pageItems: number,
  innerW: number,
  innerH: number,
  sidePad: number,
  minAvatar: number,
  isWinners: boolean,
  isGrandDone: boolean,
  mode: StageWallMode,
): (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null {
  const hero = (isWinners || mode === 'showcase') && pageItems <= 3
  if (hero) {
    return solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, true, isGrandDone, mode, true)
  }

  // 先尝试展示「姓名 + 部门 + 工号」；若放不下或头像明显偏小，则切到紧凑态隐藏工号换取更大头像
  const normal = solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, mode, false)
  if (normal && normal.avatarSize >= Math.max(COMPACT_TRIGGER_AVATAR, minAvatar + 12) && pageItems <= 36) {
    return normal
  }

  const compact = solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, mode, true)
  if (compact && (!normal || compact.avatarSize >= normal.avatarSize + 6)) {
    return compact
  }
  return normal ?? compact
}

/**
 * 计算大屏席位墙最优分行/分页与卡片尺寸。
 * 当容器尚未完成测量（width/height <= 0）时返回 null，由 CSS 兜底样式渲染。
 */
export function computeStageWallLayout(input: StageWallLayoutInput): StageWallLayout | null {
  const { count, width, height, isWinners, isGrandDone = false, mode = 'stage' } = input
  if (count <= 0 || width <= 0 || height <= 0) return null

  const sidePad = 10
  const topPad = isGrandDone ? 30 : 10
  const bottomPad = 10
  const innerW = Math.max(80, width - sidePad * 2)
  const innerH = Math.max(80, height - topPad - bottomPad)

  // 1. 全屏名单模式（showcase）：以投影级可读下限为底线，单页放得下则铺满放大，放不下则自动均衡分页
  if (mode === 'showcase') {
    const minAvatar = showcaseMinAvatarFor(width, height)
    const single = fitPageBest(count, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, 'showcase')
    if (single) {
      const { fits: _fits, ...rest } = single
      return { ...rest, perPage: count, pageCount: 1 }
    }

    // 寻找最少页数 pageCount，使每页 perPage = ceil(count / pageCount) 均达到 >= minAvatar 的清晰大尺寸
    for (let pageCount = 2; pageCount <= count; pageCount++) {
      const perPage = Math.ceil(count / pageCount)
      const paged = fitPageBest(perPage, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, 'showcase')
      if (paged) {
        const { fits: _fits, ...rest } = paged
        return { ...rest, perPage, pageCount }
      }
    }

    // 极端极窄/极矮视口兜底（单卡都小于 minAvatar 时，降级到 48px 放 1 张/多张可滚）
    const tiny = fitPageBest(count, innerW, innerH, sidePad, 48, isWinners, isGrandDone, 'showcase')
    if (tiny) {
      const { fits: _fits, ...rest } = tiny
      return { ...rest, perPage: count, pageCount: 1 }
    }
  }

  // 2. 常规舞台模式（stage）：优先一屏放下，极端人数达到最小可读字号后允许纵向顶部对齐滚动
  const singleStage = fitPageBest(count, innerW, innerH, sidePad, STAGE_MIN_AVATAR, isWinners, isGrandDone, mode)
  if (singleStage) {
    const { fits: _fits, ...rest } = singleStage
    return { ...rest, perPage: count, pageCount: 1 }
  }

  const fallbackD = STAGE_MIN_AVATAR
  const m = measureCardMetrics(fallbackD, count, 2, innerW, isWinners, isGrandDone, true, mode)
  const maxColsByWidth = Math.max(1, Math.floor((innerW + m.gapX) / (m.cardWidth + m.gapX)))
  const cols = Math.min(count, maxColsByWidth)
  const rows = Math.ceil(count / cols)
  const exactWallW = cols * m.cardWidth + (cols - 1) * m.gapX + sidePad * 2 + 4

  return {
    cols,
    rows,
    perPage: count,
    pageCount: 1,
    avatarSize: fallbackD,
    cardWidth: m.cardWidth,
    gapX: m.gapX,
    gapY: m.gapY,
    deptFontSize: m.deptFontSize,
    idFontSize: m.idFontSize,
    deptMarginTop: m.deptMarginTop,
    wallMaxWidth: Math.min(innerW + sidePad * 2, exactWallW),
    hideId: true,
    scrollable: true,
  }
}
