/**
 * 抽奖算法：部门保底
 *
 * 纯随机抽样在「部门多、名额少」时会出现扎堆——小科室一个人都抽不到，
 * 台上念完 30 个名字全是大部门的。年会的现实诉求是「每个科室都得有人上台」，
 * 所以当本轮名额足以覆盖所有部门时，先给每个部门各留 1 个名额，
 * 剩下的名额再在全体里随机分配。
 *
 * 名额不足覆盖全部部门时（n < 部门数），刻意退回纯随机：
 * 那时「保底」无从谈起，而按部门均分反而会给小部门额外加权
 * （部门均等 ≠ 人均等），把总装科每个人的中奖率压低，不是想要的效果。
 */

import type { Person } from '../store/types'
import { sample } from './random'

/** 部门名归一化：去掉首尾空白；空部门不参与保底 */
export function deptNameOf(person: Person): string {
  return (person.dept ?? '').trim()
}

/** 按部门把抽奖池分组（只统计填了部门的人） */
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
 * 部门保底抽样。
 *
 * @param pool    候选池
 * @param n       本轮名额
 * @param enabled 是否启用保底；关掉即退回纯随机
 * @returns 打乱顺序后的中奖者，长度 = min(n, pool.length)
 */
export function sampleWithDeptCoverage(
  pool: readonly Person[],
  n: number,
  enabled = true,
): Person[] {
  const total = Math.max(0, Math.min(Math.floor(n) || 0, pool.length))
  if (total === 0) return []

  const groups = deptGroups(pool)

  // 关掉保底 / 没有人带部门 / 名额不够覆盖所有部门 → 纯随机
  if (!enabled || groups.size === 0 || total < groups.size) {
    return sample(pool, total)
  }

  // 1) 每个部门先各取 1 人（部门内随机，保证部门内部公平）
  const reserved: Person[] = []
  const taken = new Set<Person>()
  for (const members of groups.values()) {
    const [one] = sample(members, 1)
    if (!one || taken.has(one)) continue
    reserved.push(one)
    taken.add(one)
  }

  // 2) 剩余名额在其余人里全局随机（用对象引用判重，不依赖 id 唯一性）
  const rest = pool.filter((p) => !taken.has(p))
  const extra = sample(rest, total - reserved.length)

  // 3) 合起来再洗一次，避免「每部门一个」永远排在最前面而暴露规则
  return sample([...reserved, ...extra], reserved.length + extra.length)
}
