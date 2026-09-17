import { useMemo } from 'react'
import { useStore, usedCount, winCountMap, prizeLimit } from '../store/useStore'
import type { Person, Prize } from '../store/types'

/** 抽奖池：未达中奖次数上限的人。useMemo 保证引用稳定，避免定时器被反复重建 */
export function usePool(): Person[] {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const maxWins = useStore((s) => s.draw.maxWinsPerPerson)
  return useMemo(() => {
    const counts = winCountMap(records)
    const limit = Math.max(1, maxWins)
    return people.filter((p) => (counts.get(p.id) ?? 0) < limit)
  }, [people, records, maxWins])
}

export function useCurrentPrize(): Prize {
  const prizes = useStore((s) => s.prizes)
  const selected = useStore((s) => s.selectedPrizeId)
  return useMemo(() => prizes.find((p) => p.id === selected) ?? prizes[0], [prizes, selected])
}

/** 每个奖项已用掉的名额 */
export function useUsedCounts(): Record<string, number> {
  const records = useStore((s) => s.records)
  return useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])
}

export function useUsedCount(prizeId: string): number {
  const counts = useUsedCounts()
  return counts[prizeId] ?? 0
}

/**
 * 本轮实际可抽人数 —— 同时受「设定人数 / 奖项剩余名额 / 抽奖池」三重限制。
 * 奖项剩余名额按 min(奖品数量, 最大抽出量) 计算。
 */
export function useEffectiveBatch(): number {
  const batch = useStore((s) => s.batch)
  const records = useStore((s) => s.records)
  const pool = usePool()
  const prize = useCurrentPrize()
  return useMemo(() => {
    const used = records.filter((r) => r.prizeId === prize.id).length
    const remaining = Math.max(0, prizeLimit(prize) - used)
    return Math.max(0, Math.min(batch, remaining, pool.length))
  }, [batch, records, pool, prize])
}

export function currentUsedCount(): number {
  const s = useStore.getState()
  return usedCount(s, s.selectedPrizeId)
}
