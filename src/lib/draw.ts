/**
 * 抽奖算法：部门保底（小部门规模自适应合并） + 一至四等奖少中奖部门平滑反比提权
 *
 * 1. 小部门自动合并（阈值规模自适应：max(5, round(平均部门人数 × 20%))）：
 *    人数过少的部门若按独立部门保底，前几轮低奖项几乎必中、很快全员出局。
 *    小规模年会（≤ ~350 人）阈值为 5 人；千人及以上规模时阈值随平均部门人数同比例提高，
 *    将零散小部门自动拼凑为 1 个「小部门联合组」参与保底（合并后达到阈值才占 1 个保底席位）。
 *
 * 2. 部门全覆盖保底（名额 ≥ 合并后有效分组数）：
 *    先给每个分组各随机留 1 个名额，其余名额再在全体里随机分配，最后整体洗牌。
 *
 * 3. 一至四等奖平滑反比自适应提权（特等奖不提权，保持纯随机）：
 *    名额不足以全覆盖时，按分组数自适应选出累计中奖人数最少的 k 个分组（4 ~ 10 组，约 35%），
 *    按「(池内平均分组人数 / 当前分组剩余人数)^0.75」平滑计算倍率（区间 1.0× ~ 3.0×）：
 *    人数越少的部门提权倍率越高（封顶 3.0×），
 *    人数达到或超过均值的大部门保持基准 1.0×（不提权也不反向降权）。
 */

import type { Person, Prize, WinRecord } from '../store/types'
import { randomInt, sample } from './random.ts'

/** 小部门自动合并的基础人数下限（小规模年会严格小于 5 人即合并） */
export const SMALL_DEPT_THRESHOLD = 5
/** 小部门合并阈值占原始平均部门人数的比例（规模放大时保持等比尺度不变） */
export const SMALL_DEPT_AVG_RATIO = 0.2
/** 合并小部门使用的内部键名 */
export const MERGED_SMALL_DEPT_KEY = '__small_depts__'
/** 合并小部门展示名称 */
export const MERGED_SMALL_DEPT_LABEL = '小部门联合组'
/** 触发少中奖部门提权的常规奖项档数（一、二、三、四等奖，不含特等奖） */
export const TOP_PRIZE_BOOST_COUNT = 4
/** 提权覆盖的最少中奖分组基础下限（小规模默认 4 组） */
export const BOOST_LEAST_GROUP_COUNT = 4
/** 大规模多部门时提权覆盖分组数上限 */
export const BOOST_MAX_GROUP_COUNT = 10
/** 提权覆盖分组数占活跃分组数的比例 */
export const BOOST_GROUP_RATIO = 0.35
/** 自适应倍率下限（1.0× 基准：大部门入选最少组时保持中性，不提权也不反向降权） */
export const BOOST_MIN_MULTIPLIER = 1.0
/** 自适应倍率上限（小/中部门单人权重封顶 3.0×，防止千人偏态场景过度倾斜） */
export const BOOST_MAX_MULTIPLIER = 3.0
/** 平滑反比曲线指数（0.75 次幂，在大规模长尾下保留清晰梯度且避免大面积触顶） */
export const BOOST_CURVE_EXPONENT = 0.75
/** 兼容默认参考倍率导出 */
export const BOOST_WEIGHT_MULTIPLIER = 2
/** 定点整数权重缩放因子（1.00× = 100），确保密码学整数抽样零浮点偏差 */
const WEIGHT_PRECISION = 100

/**
 * 计算当前名单的规模自适应小部门合并阈值：
 * 基准下限 5 人；人多时按原始平均部门人数的 20% 线性扩展，保持规模等比不变性。
 */
export function smallDeptThresholdOf(basePeople: readonly Person[]): number {
  const deptCounts = new Map<string, number>()
  let totalWithDept = 0
  for (const p of basePeople) {
    const key = deptNameOf(p)
    if (!key) continue
    deptCounts.set(key, (deptCounts.get(key) ?? 0) + 1)
    totalWithDept++
  }
  if (deptCounts.size === 0) return SMALL_DEPT_THRESHOLD
  const avgDeptSize = totalWithDept / deptCounts.size
  return Math.max(SMALL_DEPT_THRESHOLD, Math.round(avgDeptSize * SMALL_DEPT_AVG_RATIO))
}

/**
 * 计算少中奖提权覆盖的分组个数：
 * 基准 4 组；活跃分组增多时按约 35% 自适应扩展，上限 10 组。
 */
export function boostGroupCountOf(activeGroupCount: number): number {
  if (activeGroupCount <= BOOST_LEAST_GROUP_COUNT) return BOOST_LEAST_GROUP_COUNT
  return Math.min(
    BOOST_MAX_GROUP_COUNT,
    Math.max(BOOST_LEAST_GROUP_COUNT, Math.round(activeGroupCount * BOOST_GROUP_RATIO)),
  )
}

/**
 * 平滑反比自适应倍率：人数越少倍率越高，大部门保持 1.0× 中性不降权。
 * 公式：clamp((平均分组人数 / 当前组剩余人数)^0.75, 1.0, 3.0)
 */
export function adaptiveBoostMultiplier(groupSize: number, avgGroupSize: number): number {
  if (groupSize <= 0 || avgGroupSize <= 0) return BOOST_MIN_MULTIPLIER
  const raw = Math.pow(avgGroupSize / groupSize, BOOST_CURVE_EXPONENT)
  const clamped = Math.max(BOOST_MIN_MULTIPLIER, Math.min(BOOST_MAX_MULTIPLIER, raw))
  return Math.round(clamped * WEIGHT_PRECISION) / WEIGHT_PRECISION
}

const GRAND_PRIZE_RE = /特等|终极|至尊|头等|grand/i
const LOWER_TIER_RE = /(?:[五六七八九十]|[5-9]|1\d)\s*等/
const TIER_1_TO_4_RE = /[一二三四1234]等/
const TIER_2_TO_4_RE = /[二三四234]等/

/**
 * 判断某个奖项是否属于「一至四等奖」提权范围。
 * - 特等奖（含终极/至尊/头等）始终返回 false，保持纯随机公平；
 * - 显式命名的「五等奖及以下」始终返回 false（即使奖项列表按从低到高录入也不会误判）；
 * - 显式命名的「一等奖 ~ 四等奖」返回 true；
 * - 其它自定义名称时，剔除特等奖后排在前 4 位的奖项返回 true。
 */
export function isBoostEligiblePrize(
  prizes: readonly Pick<Prize, 'id' | 'name'>[],
  prizeId: string,
): boolean {
  const prize = prizes.find((p) => p.id === prizeId)
  if (!prize) return false
  const name = (prize.name ?? '').trim()
  if (GRAND_PRIZE_RE.test(name)) return false
  if (LOWER_TIER_RE.test(name)) return false
  if (TIER_1_TO_4_RE.test(name)) return true
  const nonGrand = prizes.filter((p) => !GRAND_PRIZE_RE.test((p.name ?? '').trim()))
  const idx = nonGrand.findIndex((p) => p.id === prizeId)
  return idx >= 0 && idx < TOP_PRIZE_BOOST_COUNT
}

/**
 * 判断某个奖项是否启用「同奖项不允许重复抽出同一部门」（二、三、四等奖）。
 * - 特等奖与一等奖不限制（一等奖通常仅 1 人）；
 * - 显式命名的「五等奖及以下」始终返回 false；
 * - 显式命名的「二等奖 / 三等奖 / 四等奖」返回 true；
 * - 自定义名称时，剔除特等奖后排在第 2~4 位（索引 1~3）的奖项返回 true。
 */
export function isUniqueDeptPrize(
  prizes: readonly Pick<Prize, 'id' | 'name'>[],
  prizeId: string,
): boolean {
  const prize = prizes.find((p) => p.id === prizeId)
  if (!prize) return false
  const name = (prize.name ?? '').trim()
  if (GRAND_PRIZE_RE.test(name)) return false
  if (LOWER_TIER_RE.test(name)) return false
  if (TIER_2_TO_4_RE.test(name)) return true
  if (TIER_1_TO_4_RE.test(name)) return false
  const nonGrand = prizes.filter((p) => !GRAND_PRIZE_RE.test((p.name ?? '').trim()))
  const idx = nonGrand.findIndex((p) => p.id === prizeId)
  return idx >= 1 && idx < TOP_PRIZE_BOOST_COUNT
}

export interface MergedDeptPartition {
  /** 参与保底的分组映射（不含合并后仍不足合并阈值的零散小部门） */
  groups: Map<string, Person[]>
  /** 所有有候选人的分组映射（含合并后不足阈值的小部门组，用于统计与提权） */
  allActiveGroups: Map<string, Person[]>
  /** 被判定为小于合并阈值的原始部门集合 */
  smallDeptNames: Set<string>
  /** 当前名单实际生效的小部门合并人数阈值（最少 5 人，大规模按均值的 20% 扩展） */
  smallDeptThreshold: number
  /** 原始非空部门数（当前候选池内） */
  rawDeptCount: number
  /** 合并小部门在当前候选池里的总人数 */
  mergedSmallCount: number
}

export interface DeptDrawOptions {
  /** 完整人员名单，用于稳定判定小部门合并口径（省略时回退为 pool） */
  allPeople?: readonly Person[]
  /** 当前整场已中奖记录，用于一至四等奖统计各分组累计中奖人数 */
  records?: readonly WinRecord[]
  /** 当前奖项是否属于「一至四等奖」提权范围（特等奖为 false） */
  isBoostPrize?: boolean
  /** 是否限制同奖项内不允许重复抽出同一原始部门（二、三、四等奖） */
  uniqueDept?: boolean
  /** 当前奖项 ID（配合 uniqueDept，用于分批抽同一奖项时也避开已中奖部门） */
  prizeId?: string
  /** 若显式指定则覆盖自适应倍率（省略时默认按平滑反比 1.0× ~ 3.0× 自适应计算） */
  boostMultiplier?: number
}

export interface BoostedGroupDetail {
  label: string
  multiplier: number
}

export interface DeptDrawStrategyInfo {
  rawDeptCount: number
  groupCount: number
  smallDeptNames: string[]
  /** 当前名单生效的小部门合并阈值（至少 5 人） */
  smallDeptThreshold: number
  mergedSmallCount: number
  /** 本场规模下少中奖提权最多覆盖的分组数（4 ~ 10 组） */
  boostGroupLimit: number
  mode: 'off' | 'coverage' | 'top4-boost' | 'random'
  /** 是否启用同奖项不重复部门限制（二、三、四等奖） */
  uniqueDept: boolean
  /** mode === 'top4-boost' 时，实际获得提权（> 1.0×）的分组名称列表 */
  boostedGroupLabels: string[]
  /** mode === 'top4-boost' 时，各提权分组及其实时自适应倍率 */
  boostedGroups: BoostedGroupDetail[]
  boostMultiplier: number
}

/** 部门名归一化：去掉首尾空白；空部门不参与保底 */
export function deptNameOf(person: Person): string {
  return (person.dept ?? '').trim()
}

/** 按原始部门名把人员分组（只统计填了部门的人） */
export function deptGroups(pool: readonly Person[]): Map<string, Person[]> {
  const groups = new Map<string, Person[]>()
  for (const p of pool) {
    const key = deptNameOf(p)
    if (!key) continue
    const bucket = groups.get(key)
    if (bucket) bucket.push(p)
    else groups.set(key, [p])
  }
  return groups
}

/**
 * 识别名单中人数少于自适应阈值的小部门集合。
 * - 当有 2 个及以上部门低于阈值时全部纳入合并集合；
 * - 若仅 1 个部门低于阈值且其本身 ≥ 5 人，保留其独立部门名（避免把单个 10 人部门改称“小部门联合组”）；
 * - 若仅 1 个部门且严格小于 5 人，仍记为小部门以便不强占独立保底席位。
 */
export function smallDeptSetOf(basePeople: readonly Person[]): Set<string> {
  const counts = new Map<string, number>()
  let totalWithDept = 0
  for (const p of basePeople) {
    const key = deptNameOf(p)
    if (!key) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
    totalWithDept++
  }
  if (counts.size === 0) return new Set()
  const threshold = Math.max(
    SMALL_DEPT_THRESHOLD,
    Math.round((totalWithDept / counts.size) * SMALL_DEPT_AVG_RATIO),
  )
  const candidates: Array<[string, number]> = []
  for (const [dept, count] of counts) {
    if (count < threshold) candidates.push([dept, count])
  }
  const small = new Set<string>()
  if (candidates.length >= 2) {
    for (const [dept] of candidates) small.add(dept)
  } else if (candidates.length === 1 && candidates[0][1] < SMALL_DEPT_THRESHOLD) {
    small.add(candidates[0][0])
  }
  return small
}

/** 获取某人在合并分组口径下的分组键；无部门返回空串 */
export function mergedGroupKeyOf(person: Person, smallDepts: ReadonlySet<string>): string {
  const dept = deptNameOf(person)
  if (!dept) return ''
  return smallDepts.has(dept) ? MERGED_SMALL_DEPT_KEY : dept
}

/** 分组键转展示名 */
export function groupLabelOf(key: string): string {
  return key === MERGED_SMALL_DEPT_KEY ? MERGED_SMALL_DEPT_LABEL : key
}

/**
 * 按规模自适应阈值将小部门自动拼凑为 1 个联合部门，对候选池分组。
 * - 独立部门（基准人数 ≥ 阈值）：各自 1 组
 * - 小部门（基准人数 < 阈值）：合并为 MERGED_SMALL_DEPT_KEY
 *   - 合并后总人数 ≥ 阈值时，作为 1 个保底分组参与全覆盖保底
 *   - 若合并后总人数仍不足阈值（例如全公司只有 1 个 2 人科室），不强制占保底名额，避免前几轮被抽光
 */
export function partitionMergedDeptGroups(
  pool: readonly Person[],
  allPeople?: readonly Person[],
): MergedDeptPartition {
  const base = allPeople && allPeople.length > 0 ? allPeople : pool
  const smallDeptThreshold = smallDeptThresholdOf(base)
  const smallDeptNames = smallDeptSetOf(base)
  const rawPoolGroups = deptGroups(pool)

  const groups = new Map<string, Person[]>()
  const allActiveGroups = new Map<string, Person[]>()
  const mergedSmall: Person[] = []

  for (const [dept, members] of rawPoolGroups) {
    if (smallDeptNames.has(dept)) {
      mergedSmall.push(...members)
    } else {
      groups.set(dept, members)
      allActiveGroups.set(dept, members)
    }
  }

  if (mergedSmall.length > 0) {
    allActiveGroups.set(MERGED_SMALL_DEPT_KEY, mergedSmall)
    // 合并后的小部门在基准名单里满阈值才分配独立保底名额
    let baseSmallTotal = 0
    for (const p of base) {
      if (smallDeptNames.has(deptNameOf(p))) baseSmallTotal++
    }
    if (baseSmallTotal >= smallDeptThreshold) {
      groups.set(MERGED_SMALL_DEPT_KEY, mergedSmall)
    }
  }

  return {
    groups,
    allActiveGroups,
    smallDeptNames,
    smallDeptThreshold,
    rawDeptCount: rawPoolGroups.size,
    mergedSmallCount: mergedSmall.length,
  }
}

/** 统计每个合并分组在整场已中奖记录中的累计中奖人数 */
function countGroupWins(
  records: readonly WinRecord[],
  smallDepts: ReadonlySet<string>,
): Map<string, number> {
  const wins = new Map<string, number>()
  for (const r of records) {
    const key = mergedGroupKeyOf(r.person, smallDepts)
    if (!key) continue
    wins.set(key, (wins.get(key) ?? 0) + 1)
  }
  return wins
}

/**
 * 选出候选池中累计中奖人数最少的 k 个合并分组。
 * - 若没有任何中奖记录，或所有活跃分组的中奖人数完全相同，返回空集合（不倾斜）。
 * - 若第 k 名存在并列，使用密码学随机打散并列项（`deterministic = true` 时按名称排序供 UI 稳定展示）。
 */
function pickLeastWinningGroups(
  activeGroups: ReadonlyMap<string, Person[]>,
  records: readonly WinRecord[],
  smallDepts: ReadonlySet<string>,
  count = BOOST_LEAST_GROUP_COUNT,
  deterministic = false,
): string[] {
  if (records.length === 0 || activeGroups.size <= count) return []
  const wins = countGroupWins(records, smallDepts)
  const keys = [...activeGroups.keys()]
  const values = keys.map((k) => wins.get(k) ?? 0)
  const minW = Math.min(...values)
  const maxW = Math.max(...values)
  if (minW === maxW) return []

  const ordered = deterministic ? [...keys].sort() : sample(keys, keys.length)
  ordered.sort((a, b) => (wins.get(a) ?? 0) - (wins.get(b) ?? 0))
  return ordered.slice(0, count)
}

/** 计算各提权分组对应的实际权重倍率映射（仅保留 > 1.0× 真正获得提权的分组） */
function buildBoostMultiplierMap(
  boostedKeys: readonly string[],
  activeGroups: ReadonlyMap<string, Person[]>,
  fixedMultiplier?: number,
): Map<string, number> {
  const map = new Map<string, number>()
  if (boostedKeys.length === 0 || activeGroups.size === 0) return map
  let totalPeople = 0
  for (const members of activeGroups.values()) totalPeople += members.length
  const avgGroupSize = totalPeople / activeGroups.size
  for (const key of boostedKeys) {
    const size = activeGroups.get(key)?.length ?? 0
    const mult =
      fixedMultiplier !== undefined
        ? fixedMultiplier
        : adaptiveBoostMultiplier(size, avgGroupSize)
    if (mult > 1) map.set(key, mult)
  }
  return map
}

/**
 * 密码学无偏定点整数加权无放回抽样（1.00× = 100）。
 * 当 uniqueDept = true 时，同一轮（以及 initialUsedDepts 中的同奖项前期批次）
 * 优先只从未命中过的原始部门抽取；若剩余可选部门已耗尽则自动放宽兜底。
 */
function weightedSample(
  pool: readonly Person[],
  n: number,
  multiplierOf: (person: Person) => number,
  uniqueDept = false,
  initialUsedDepts?: ReadonlySet<string>,
): Person[] {
  const remaining = [...pool]
  const picked: Person[] = []
  const usedDepts = new Set<string>(initialUsedDepts ?? [])
  const count = Math.max(0, Math.min(n, remaining.length))

  for (let k = 0; k < count; k++) {
    let candidateIndices: number[] = []
    if (uniqueDept) {
      for (let i = 0; i < remaining.length; i++) {
        const d = deptNameOf(remaining[i])
        if (!d || !usedDepts.has(d)) candidateIndices.push(i)
      }
    }
    if (candidateIndices.length === 0) {
      candidateIndices = remaining.map((_, i) => i)
    }

    let totalWeight = 0
    const weights: number[] = new Array(candidateIndices.length)
    for (let i = 0; i < candidateIndices.length; i++) {
      const person = remaining[candidateIndices[i]]
      const w = Math.max(1, Math.round(multiplierOf(person) * WEIGHT_PRECISION))
      weights[i] = w
      totalWeight += w
    }
    let r = randomInt(totalWeight)
    let chosenPos = candidateIndices.length - 1
    for (let i = 0; i < candidateIndices.length; i++) {
      r -= weights[i]
      if (r < 0) {
        chosenPos = i
        break
      }
    }
    const chosenIdx = candidateIndices[chosenPos]
    const winner = remaining[chosenIdx]
    picked.push(winner)
    const winDept = deptNameOf(winner)
    if (winDept) usedDepts.add(winDept)
    remaining.splice(chosenIdx, 1)
  }

  return picked
}

/**
 * 分析当前这一轮将会应用的部门抽样策略（供控制台与手机遥控端展示精准提示）。
 */
export function analyzeDeptDrawStrategy(params: {
  pool: readonly Person[]
  allPeople?: readonly Person[]
  records?: readonly WinRecord[]
  effective: number
  enabled: boolean
  isBoostPrize: boolean
  uniqueDept?: boolean
  boostMultiplier?: number
}): DeptDrawStrategyInfo {
  const {
    pool,
    allPeople,
    records = [],
    effective,
    enabled,
    isBoostPrize,
    uniqueDept = false,
    boostMultiplier,
  } = params
  const part = partitionMergedDeptGroups(pool, allPeople)
  const smallDeptNames = [...part.smallDeptNames]
  const boostGroupLimit = boostGroupCountOf(part.allActiveGroups.size)
  const fallbackMult = boostMultiplier ?? BOOST_WEIGHT_MULTIPLIER

  if (!enabled || part.rawDeptCount === 0 || effective <= 0) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      smallDeptThreshold: part.smallDeptThreshold,
      mergedSmallCount: part.mergedSmallCount,
      boostGroupLimit,
      mode: 'off',
      uniqueDept: false,
      boostedGroupLabels: [],
      boostedGroups: [],
      boostMultiplier: fallbackMult,
    }
  }

  if (part.groups.size > 0 && effective >= part.groups.size) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      smallDeptThreshold: part.smallDeptThreshold,
      mergedSmallCount: part.mergedSmallCount,
      boostGroupLimit,
      mode: 'coverage',
      uniqueDept: false,
      boostedGroupLabels: [],
      boostedGroups: [],
      boostMultiplier: fallbackMult,
    }
  }

  if (isBoostPrize && (boostMultiplier === undefined || boostMultiplier > 1)) {
    const boosted = pickLeastWinningGroups(
      part.allActiveGroups,
      records,
      part.smallDeptNames,
      boostGroupLimit,
      true,
    )
    if (boosted.length > 0) {
      const multMap = buildBoostMultiplierMap(boosted, part.allActiveGroups, boostMultiplier)
      const boostedGroups = boosted
        .filter((key) => multMap.has(key))
        .map((key) => ({
          label: groupLabelOf(key),
          multiplier: multMap.get(key)!,
        }))
      if (boostedGroups.length > 0) {
        return {
          rawDeptCount: part.rawDeptCount,
          groupCount: part.groups.size,
          smallDeptNames,
          smallDeptThreshold: part.smallDeptThreshold,
          mergedSmallCount: part.mergedSmallCount,
          boostGroupLimit,
          mode: 'top4-boost',
          uniqueDept,
          boostedGroupLabels: boostedGroups.map((g) => g.label),
          boostedGroups,
          boostMultiplier: fallbackMult,
        }
      }
    }
  }

  return {
    rawDeptCount: part.rawDeptCount,
    groupCount: part.groups.size,
    smallDeptNames,
    smallDeptThreshold: part.smallDeptThreshold,
    mergedSmallCount: part.mergedSmallCount,
    boostGroupLimit,
    mode: 'random',
    uniqueDept,
    boostedGroupLabels: [],
    boostedGroups: [],
    boostMultiplier: fallbackMult,
  }
}

/**
 * 部门保底 + 一至四等奖自适应反比提权抽样（二至四等奖同奖项不重复部门）。
 *
 * @param pool    候选池
 * @param n       本轮名额
 * @param enabled 是否启用部门保底与平衡策略；关掉即退回纯随机
 * @param options 可选上下文（完整名单、已中奖记录、是否为一至四等奖、是否不重复部门）
 * @returns 打乱顺序后的中奖者，长度 = min(n, pool.length)
 */
export function sampleWithDeptCoverage(
  pool: readonly Person[],
  n: number,
  enabled = true,
  options: DeptDrawOptions = {},
): Person[] {
  const total = Math.max(0, Math.min(Math.floor(n) || 0, pool.length))
  if (total === 0) return []
  if (!enabled) return sample(pool, total)

  const part = partitionMergedDeptGroups(pool, options.allPeople)
  if (part.rawDeptCount === 0) return sample(pool, total)

  // 场景 A：名额 ≥ 合并后的有效分组数 → 全覆盖保底（每组先保底 1 人，余下全体随机）
  if (part.groups.size > 0 && total >= part.groups.size) {
    const reserved: Person[] = []
    const taken = new Set<Person>()
    for (const members of part.groups.values()) {
      const [one] = sample(members, 1)
      if (!one || taken.has(one)) continue
      reserved.push(one)
      taken.add(one)
    }

    const rest = pool.filter((p) => !taken.has(p))
    const extra = sample(rest, total - reserved.length)
    return sample([...reserved, ...extra], reserved.length + extra.length)
  }

  // 若开启同奖项不重复部门（二/三/四等奖），同步收集同 prizeId 已抽中的部门（兼容分批抽同一奖项）
  const uniqueDept = options.uniqueDept === true
  const initialUsedDepts = new Set<string>()
  if (uniqueDept && options.prizeId && options.records) {
    for (const r of options.records) {
      if (r.prizeId === options.prizeId) {
        const d = deptNameOf(r.person)
        if (d) initialUsedDepts.add(d)
      }
    }
  }

  // 场景 B：名额不足全覆盖，且属于「一至四等奖」（不含特等奖） → 最少中奖 k 组平滑反比自适应提权（1.0× ~ 3.0×）
  const fixedMult = options.boostMultiplier
  if (
    options.isBoostPrize &&
    (fixedMult === undefined || fixedMult > 1) &&
    options.records &&
    options.records.length > 0
  ) {
    const boostGroupLimit = boostGroupCountOf(part.allActiveGroups.size)
    const boostedList = pickLeastWinningGroups(
      part.allActiveGroups,
      options.records,
      part.smallDeptNames,
      boostGroupLimit,
      false,
    )
    if (boostedList.length > 0) {
      const multMap = buildBoostMultiplierMap(boostedList, part.allActiveGroups, fixedMult)
      if (multMap.size > 0) {
        const picked = weightedSample(
          pool,
          total,
          (p) => {
            const key = mergedGroupKeyOf(p, part.smallDeptNames)
            return (key && multMap.get(key)) || 1
          },
          uniqueDept,
          initialUsedDepts,
        )
        return sample(picked, picked.length)
      }
    }
  }

  // 场景 C：其余情况（如无历史记录的二/三/四等奖仍保留不重复部门，特等奖纯随机）
  if (uniqueDept) {
    const picked = weightedSample(pool, total, () => 1, true, initialUsedDepts)
    return sample(picked, picked.length)
  }
  return sample(pool, total)
}
