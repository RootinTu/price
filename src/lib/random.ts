/**
 * 抽奖随机数工具
 * 关键点：用 crypto.getRandomValues 而不是 Math.random —— 年会现场没人希望
 * 被人质疑"是不是写死的"，密码学随机源至少让结果可被信任。
 */

/** 返回 [0, n) 的均匀随机整数（无取模偏置） */
export function randomInt(n: number): number {
  if (n <= 0) return 0
  const buf = new Uint32Array(1)
  const limit = 4294967296 - (4294967296 % n)
  let v = 0
  do {
    crypto.getRandomValues(buf)
    v = buf[0]
  } while (v >= limit)
  return v % n
}

/** 无偏洗牌后取前 n 个，不改动入参数组 */
export function sample<T>(list: readonly T[], n: number): T[] {
  const a = [...list]
  const count = Math.max(0, Math.min(n, a.length))
  for (let i = 0; i < count; i++) {
    const j = i + randomInt(a.length - i)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, count)
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function shortId(): string {
  return uid().slice(0, 8)
}
