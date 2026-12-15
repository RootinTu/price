/**
 * 抽奖算法：部门保底（小部门自动合并） + 一至四等奖少中奖部门提权
 *
 * 1. 小部门自动合并（人数 < 5）：
 *    单个部门若只有 1~4 人，按独立部门保底会导致前几轮低奖项几乎必中、
 *    很快全员出局而失去争夺后续大奖的机会。因此把名单里人数少于 5 人的
 *    部门自动拼凑为 1 个「小部门联合组」参与保底（合并后满 5 人才占 1 个保底席位）。
 *
 * 2. 部门全覆盖保底（名额 ≥ 合并后有效分组数）：
 *    先给每个分组各随机留 1 个名额，其余名额再在全体里随机分配，最后整体洗牌。
 *
 * 3. 一至四等奖概率倾斜（特等奖不提权，保持纯随机）：
 *    名额不足以全覆盖时，统计整场已中奖记录中「按合并分组口径中奖人数最少的 4 个分组」，
 *    在密码学随机抽取时将这 4 组成员的中奖权重提升为 2 倍（温和倾斜，兼顾大部门公平）。
 */

import type { Person, Prize, WinRecord } from '../store/types'
import { randomInt, sample } from './random.ts'

/** 小部门自动合并的人数阈值（严格小于此人数即合并） */
export const SMALL_DEPT_THRESHOLD = 5
/** 合并小部门使用的内部键名 */
export const MERGED_SMALL_DEPT_KEY = '__small_depts__'
/** 合并小部门展示名称 */
export const MERGED_SMALL_DEPT_LABEL = '小部门联合组'
/** 触发少中奖部门提权的常规奖项档数（一、二、三、四等奖，不含特等奖） */
export const TOP_PRIZE_BOOST_COUNT = 4
/** 提权覆盖的最少中奖分组个数 */
export const BOOST_LEAST_GROUP_COUNT = 4
/** 提权倍率（整数权重，使用密码学无偏整数采样） */
export const BOOST_WEIGHT_MULTIPLIER = 2

const GRAND_PRIZE_RE = /特等|终极|至尊|头等|grand/i
const TIER_1_TO_4_RE = /[一二三四1234]等/

/**
 * 判断某个奖项是否属于「一至四等奖」提权范围。
 * - 特等奖（含终极/至尊/头等）始终返回 false，保持纯随机公平；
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
  if (TIER_1_TO_4_RE.test(name)) return true
  const nonGrand = prizes.filter((p) => !GRAND_PRIZE_RE.test((p.name ?? '').trim()))
  const idx = nonGrand.findIndex((p) => p.id === prizeId)
  return idx >= 0 && idx < TOP_PRIZE_BOOST_COUNT
}

export interface MergedDeptPartition {
  /** 参与保底的分组映射（不含合并后仍不足 5 人的零散小部门） */
  groups: Map<string, Person[]>
  /** 所有有候选人的分组映射（含合并后不足 5 人的小部门组，用于统计与提权） */
  allActiveGroups: Map<string, Person[]>
  /** 被判定为 < 5 人的原始部门集合 */
  smallDeptNames: Set<string>
  /** 原始非空部门数（当前候选池内） */
  rawDeptCount: number
  /** 合并小部门在当前候选池里的总人数 */
  mergedSmallCount: number
}

export interface DeptDrawOptions {
  /** 完整人员名单，用于稳定判定哪些部门属于 < 5 人的小部门（省略时回退为 pool） */
  allPeople?: readonly Person[]
  /** 当前整场已中奖记录，用于一至四等奖统计各分组累计中奖人数 */
  records?: readonly WinRecord[]
  /** 当前奖项是否属于「一至四等奖」提权范围（特等奖为 false） */
  isBoostPrize?: boolean
  /** 提权倍率，默认 BOOST_WEIGHT_MULTIPLIER (2) */
  boostMultiplier?: number
}

export interface DeptDrawStrategyInfo {
  rawDeptCount: number
  groupCount: number
  smallDeptNames: string[]
  mergedSmallCount: number
  mode: 'off' | 'coverage' | 'top4-boost' | 'random'
  /** mode === 'top4-boost' 时，确定或优先提权的分组展示名（仅用于后台提示） */
  boostedGroupLabels: string[]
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
 * 识别名单中人数少于 SMALL_DEPT_THRESHOLD (5) 的小部门集合。
 * 优先使用完整名单判定，确保同一场活动各轮次的分组口径与累计中奖统计保持一致。
 */
export function smallDeptSetOf(basePeople: readonly Person[]): Set<string> {
  const counts = new Map<string, number>()
  for (const p of basePeople) {
    const key = deptNameOf(p)
    if (!key) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const small = new Set<string>()
  for (const [dept, count] of counts) {
    if (count < SMALL_DEPT_THRESHOLD) small.add(dept)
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
 * 按「< 5 人部门自动拼凑为 1 个联合部门」把候选池分组。
 * - 独立部门（基准人数 ≥ 5）：各自 1 组
 * - 小部门（基准人数 < 5）：全部合并为 MERGED_SMALL_DEPT_KEY
 *   - 合并后总人数 ≥ 5 时，作为 1 个保底分组参与全覆盖保底
 *   - 若全公司所有小部门加起来仍不足 5 人（例如只有 1 个 2 人科室），不强制占保底名额，避免前几轮被抽光
 */
export function partitionMergedDeptGroups(
  pool: readonly Person[],
  allPeople?: readonly Person[],
): MergedDeptPartition {
  const base = allPeople && allPeople.length > 0 ? allPeople : pool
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
    // 合并后的小部门在基准名单里满 5 人（或在当前池满 5 人）才分配独立保底名额
    let baseSmallTotal = 0
    for (const p of base) {
      if (smallDeptNames.has(deptNameOf(p))) baseSmallTotal++
    }
    if (baseSmallTotal >= SMALL_DEPT_THRESHOLD) {
      groups.set(MERGED_SMALL_DEPT_KEY, mergedSmall)
    }
  }

  return {
    groups,
    allActiveGroups,
    smallDeptNames,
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

/** 密码学无偏整数加权无放回抽样 */
function weightedSample(
  pool: readonly Person[],
  n: number,
  weightOf: (person: Person) => number,
): Person[] {
  const remaining = [...pool]
  const picked: Person[] = []
  const count = Math.max(0, Math.min(n, remaining.length))

  for (let k = 0; k < count; k++) {
    let totalWeight = 0
    for (const p of remaining) totalWeight += Math.max(1, Math.floor(weightOf(p)))
    let r = randomInt(totalWeight)
    let chosenIdx = remaining.length - 1
    for (let i = 0; i < remaining.length; i++) {
      r -= Math.max(1, Math.floor(weightOf(remaining[i])))
      if (r < 0) {
        chosenIdx = i
        break
      }
    }
    picked.push(remaining[chosenIdx])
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
  boostMultiplier?: number
}): DeptDrawStrategyInfo {
  const {
    pool,
    allPeople,
    records = [],
    effective,
    enabled,
    isBoostPrize,
    boostMultiplier = BOOST_WEIGHT_MULTIPLIER,
  } = params
  const part = partitionMergedDeptGroups(pool, allPeople)
  const smallDeptNames = [...part.smallDeptNames]

  if (!enabled || part.rawDeptCount === 0 || effective <= 0) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      mergedSmallCount: part.mergedSmallCount,
      mode: 'off',
      boostedGroupLabels: [],
      boostMultiplier,
    }
  }

  if (part.groups.size > 0 && effective >= part.groups.size) {
    return {
      rawDeptCount: part.rawDeptCount,
      groupCount: part.groups.size,
      smallDeptNames,
      mergedSmallCount: part.mergedSmallCount,
      mode: 'coverage',
      boostedGroupLabels: [],
      boostMultiplier,
    }
  }

  if (isBoostPrize && boostMultiplier > 1) {
    const boosted = pickLeastWinningGroups(
      part.allActiveGroups,
      records,
      part.smallDeptNames,
      BOOST_LEAST_GROUP_COUNT,
      true,
    )
    if (boosted.length > 0) {
      return {
        rawDeptCount: part.rawDeptCount,
        groupCount: part.groups.size,
        smallDeptNames,
        mergedSmallCount: part.mergedSmallCount,
        mode: 'top4-boost',
        boostedGroupLabels: boosted.map(groupLabelOf),
        boostMultiplier,
      }
    }
  }

  return {
    rawDeptCount: part.rawDeptCount,
    groupCount: part.groups.size,
    smallDeptNames,
    mergedSmallCount: part.mergedSmallCount,
    mode: 'random',
    boostedGroupLabels: [],
    boostMultiplier,
  }
}

/**
 * 部门保底 + 前 4 大奖少中奖部门提权抽样。
 *
 * @param pool    候选池
 * @param n       本轮名额
 * @param enabled 是否启用部门保底与平衡策略；关掉即退回纯随机
 * @param options 可选上下文（完整名单、已中奖记录、是否为前 4 个奖）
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

  // 场景 B：名额不足全覆盖，且属于「一至四等奖」（不含特等奖） → 中奖人数最少的 4 个分组权重 × 2
  const boostMult = options.boostMultiplier ?? BOOST_WEIGHT_MULTIPLIER
  if (options.isBoostPrize && boostMult > 1 && options.records && options.records.length > 0) {
    const boostedList = pickLeastWinningGroups(
      part.allActiveGroups,
      options.records,
      part.smallDeptNames,
      BOOST_LEAST_GROUP_COUNT,
      false,
    )
    if (boostedList.length > 0) {
      const boostedSet = new Set(boostedList)
      const picked = weightedSample(pool, total, (p) => {
        const key = mergedGroupKeyOf(p, part.smallDeptNames)
        return key && boostedSet.has(key) ? boostMult : 1
      })
      return sample(picked, picked.length)
    }
  }

  // 场景 C：其余情况退回纯随机
  return sample(pool, total)
}
