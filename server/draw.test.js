import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MERGED_SMALL_DEPT_KEY,
  MERGED_SMALL_DEPT_LABEL,
  isBoostEligiblePrize,
  partitionMergedDeptGroups,
  analyzeDeptDrawStrategy,
  sampleWithDeptCoverage,
} from '../src/lib/draw.ts'

function makeRoster(spec) {
  const people = []
  let idx = 1
  for (const [dept, count] of Object.entries(spec)) {
    for (let i = 0; i < count; i++) {
      people.push({ id: `p${idx}`, name: `员工${idx}`, dept })
      idx++
    }
  }
  return people
}

function makeRecord(person, prizeId = 'p6') {
  return {
    id: `r_${person.id}`,
    person,
    prizeId,
    prizeName: '六等奖',
    gift: '礼盒',
    round: 'rd1',
    time: new Date().toISOString(),
  }
}

test('人数少于 5 人的小部门自动合并为 1 个联合保底组，10 名额覆盖 9 组', () => {
  const people = makeRoster({
    总装科: 83,
    仓储科: 63,
    质控科: 59,
    总务科: 40,
    研发科: 34,
    外贸科: 16,
    配套科: 13,
    财务科: 11,
    人力资源科: 4,
    PMC科: 3,
    内贸科: 3,
    总经办: 2,
    生产部: 1,
  })

  const part = partitionMergedDeptGroups(people)
  assert.equal(part.rawDeptCount, 13)
  assert.equal(part.groups.size, 9)
  assert.equal(part.smallDeptNames.size, 5)
  assert.equal(part.mergedSmallCount, 13)

  // 六等奖第一轮抽 10 人（10 >= 9），每个独立部门及小部门联合组均必中至少 1 人
  for (let trial = 0; trial < 30; trial++) {
    const winners = sampleWithDeptCoverage(people, 10, true, { allPeople: people })
    assert.equal(winners.length, 10)
    const hitGroups = new Set(
      winners.map((w) => (part.smallDeptNames.has(w.dept) ? MERGED_SMALL_DEPT_KEY : w.dept)),
    )
    assert.equal(hitGroups.size, 9)
  }
})

test('全公司所有小部门合计仍不足 5 人时不强占独立保底席位', () => {
  const people = makeRoster({
    研发部: 10,
    市场部: 10,
    运营部: 10,
    总经办: 2, // 仅此一个 <5 部门，总计 2 < 5
  })
  const part = partitionMergedDeptGroups(people)
  assert.equal(part.groups.size, 3)
  assert.equal(part.groups.has(MERGED_SMALL_DEPT_KEY), false)
  assert.equal(part.allActiveGroups.has(MERGED_SMALL_DEPT_KEY), true)
})

test('特等奖不提权，仅一至四等奖进入少中奖部门提权范围', () => {
  const prizes = [
    { id: 'p1', name: '特等奖' },
    { id: 'p2', name: '一等奖' },
    { id: 'p3', name: '二等奖' },
    { id: 'p4', name: '三等奖' },
    { id: 'p5', name: '四等奖' },
    { id: 'p6', name: '五等奖' },
    { id: 'p7', name: '六等奖（第二轮）' },
    { id: 'p8', name: '六等奖（第一轮）' },
  ]
  assert.equal(isBoostEligiblePrize(prizes, 'p1'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p2'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p3'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p4'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p5'), true)
  assert.equal(isBoostEligiblePrize(prizes, 'p6'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p7'), false)
  assert.equal(isBoostEligiblePrize(prizes, 'p8'), false)
})

test('一至四等奖按合并分组统计累计中奖最少的前 4 组，并将概率提升约 2 倍', () => {
  // 8 个等人数大部门（各 10 人）+ 3 个小部门合并为 1 组（共 10 人）= 9 个等权分组
  const people = makeRoster({
    A部: 10,
    B部: 10,
    C部: 10,
    D部: 10,
    E部: 10,
    F部: 10,
    G部: 10,
    H部: 10,
    小科1: 4,
    小科2: 3,
    小科3: 3,
  })

  // 构造历史中奖记录：A~E 部各中过 5 次，F/G/H 与小部门联合组各仅中过 1 次（最少 4 组）
  const records = []
  for (const d of ['A部', 'B部', 'C部', 'D部', 'E部']) {
    const sampleP = people.find((p) => p.dept === d)
    for (let i = 0; i < 5; i++) records.push(makeRecord(sampleP))
  }
  for (const d of ['F部', 'G部', 'H部', '小科1']) {
    const sampleP = people.find((p) => p.dept === d)
    records.push(makeRecord(sampleP))
  }

  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 1,
    enabled: true,
    isBoostPrize: true,
  })
  assert.equal(info.mode, 'top4-boost')
  assert.equal(info.boostMultiplier, 2)
  assert.deepEqual(
    [...info.boostedGroupLabels].sort(),
    ['F部', 'G部', 'H部', MERGED_SMALL_DEPT_LABEL].sort(),
  )

  // 特等奖或五/六等奖（isBoostPrize: false）不触发提权
  const nonBoost = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 1,
    enabled: true,
    isBoostPrize: false,
  })
  assert.equal(nonBoost.mode, 'random')

  // 4000 次单抽统计：4 个提权组总权重 = 4*10*2 = 80，5 个普通组总权重 = 5*10*1 = 50
  // 理论提权组命中占比 = 80 / 130 ≈ 61.5%（纯随机为 4/9 ≈ 44.4%）
  const boostedRaw = new Set(['F部', 'G部', 'H部', '小科1', '小科2', '小科3'])
  let boostedHits = 0
  const trials = 4000
  for (let i = 0; i < trials; i++) {
    const [w] = sampleWithDeptCoverage(people, 1, true, {
      allPeople: people,
      records,
      isBoostPrize: true,
    })
    if (boostedRaw.has(w.dept)) boostedHits++
  }
  const ratio = boostedHits / trials
  assert.ok(ratio > 0.56 && ratio < 0.67, `expected boosted hit ratio near 0.615, got ${ratio}`)
})

test('无历史中奖记录时一至四等奖退回纯随机不强行提权', () => {
  const people = makeRoster({ A部: 10, B部: 10, C部: 10, D部: 10, E部: 10 })
  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records: [],
    effective: 1,
    enabled: true,
    isBoostPrize: true,
  })
  assert.equal(info.mode, 'random')
})
