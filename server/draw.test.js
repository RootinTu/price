import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MERGED_SMALL_DEPT_KEY,
  MERGED_SMALL_DEPT_LABEL,
  adaptiveBoostMultiplier,
  boostGroupCountOf,
  isBoostEligiblePrize,
  isUniqueDeptPrize,
  partitionMergedDeptGroups,
  smallDeptThresholdOf,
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

test('特等奖不提权，仅一至四等奖进入少中奖部门提权范围；二至四等奖不重复部门', () => {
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

  assert.equal(isUniqueDeptPrize(prizes, 'p1'), false)
  assert.equal(isUniqueDeptPrize(prizes, 'p2'), false)
  assert.equal(isUniqueDeptPrize(prizes, 'p3'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p4'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p5'), true)
  assert.equal(isUniqueDeptPrize(prizes, 'p6'), false)

  // 即使后台把奖项按从低到高顺序录入（六等奖排在最前），五/六等奖也不会被误判为提权或不重复部门奖项
  const reversed = [...prizes].reverse()
  assert.equal(isBoostEligiblePrize(reversed, 'p8'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p7'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p6'), false)
  assert.equal(isBoostEligiblePrize(reversed, 'p5'), true)
  assert.equal(isBoostEligiblePrize(reversed, 'p2'), true)
  assert.equal(isBoostEligiblePrize(reversed, 'p1'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p8'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p6'), false)
  assert.equal(isUniqueDeptPrize(reversed, 'p5'), true)
  assert.equal(isUniqueDeptPrize(reversed, 'p2'), false)
})

test('二至四等奖启用 uniqueDept 时单轮及同奖项分批抽取均不重复部门，部门不足时兜底放宽', () => {
  const people = makeRoster({
    总装科: 40,
    仓储科: 30,
    质控科: 30,
    总务科: 20,
    研发科: 20,
    外贸科: 10,
    配套科: 10,
    财务科: 10,
    PMC科: 3,
    内贸科: 3,
  })
  const records = [
    makeRecord(people.find((p) => p.dept === '总装科'), 'p6'),
    makeRecord(people.find((p) => p.dept === '仓储科'), 'p6'),
    makeRecord(people.find((p) => p.dept === '质控科'), 'p6'),
  ]

  // 连续 60 次抽取四等奖（5人）与二等奖（2人），均严禁出现重复部门
  for (let t = 0; t < 60; t++) {
    const w4 = sampleWithDeptCoverage(people, 5, true, {
      allPeople: people,
      records,
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p5',
    })
    assert.equal(w4.length, 5)
    assert.equal(new Set(w4.map((w) => w.dept)).size, 5)

    const w2 = sampleWithDeptCoverage(people, 2, true, {
      allPeople: people,
      records: [],
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p3',
    })
    assert.equal(w2.length, 2)
    assert.equal(new Set(w2.map((w) => w.dept)).size, 2)
  }

  // 分批抽同一奖项（p5 已有总装科中奖）时，第二批避开总装科
  const splitRecords = [makeRecord(people.find((p) => p.dept === '总装科'), 'p5')]
  for (let t = 0; t < 30; t++) {
    const batch2 = sampleWithDeptCoverage(people, 3, true, {
      allPeople: people,
      records: splitRecords,
      isBoostPrize: true,
      uniqueDept: true,
      prizeId: 'p5',
    })
    assert.equal(batch2.some((w) => w.dept === '总装科'), false)
    assert.equal(new Set(batch2.map((w) => w.dept)).size, 3)
  }

  // 候选池仅剩 2 个部门却抽 4 人时，先各抽 1 人再自动放宽兜底凑满 4 人
  const tinyPool = makeRoster({ 甲部: 3, 乙部: 3 })
  const fallback = sampleWithDeptCoverage(tinyPool, 4, true, {
    allPeople: tinyPool,
    records: [],
    isBoostPrize: true,
    uniqueDept: true,
    prizeId: 'p5',
  })
  assert.equal(fallback.length, 4)
  assert.equal(new Set(fallback.map((w) => w.dept)).size, 2)
})

test('平滑反比自适应提权：人数越少倍率越高（封顶 3.0×），大部门保持 1.0× 中性不降权', () => {
  const avg = 32.4
  assert.equal(adaptiveBoostMultiplier(6, avg), 3.0)
  assert.equal(adaptiveBoostMultiplier(8, avg), 2.85)
  assert.equal(adaptiveBoostMultiplier(10, avg), 2.41)
  assert.equal(adaptiveBoostMultiplier(16, avg), 1.7)
  assert.equal(adaptiveBoostMultiplier(32.4, avg), 1.0)
  assert.equal(adaptiveBoostMultiplier(37, avg), 1.0)
  assert.equal(adaptiveBoostMultiplier(78, avg), 1.0)
})

test('规模自适应合并阈值与提权组数：人数等比放大保持分组口径一致，部门增多自动扩大提权面', () => {
  // 基准 332 人等比 ×3 放大到 996 人，原 1~4 人小部门变为 3~12 人，阈值同步从 5 升至 15，仍稳定合并为 9 组
  const scaledPeople = makeRoster({
    总装科: 249,
    仓储科: 189,
    质控科: 177,
    总务科: 120,
    研发科: 102,
    外贸科: 48,
    配套科: 39,
    财务科: 33,
    人力资源科: 12,
    PMC科: 9,
    内贸科: 9,
    总经办: 6,
    生产部: 3,
  })
  assert.equal(smallDeptThresholdOf(scaledPeople), 15)
  const part = partitionMergedDeptGroups(scaledPeople)
  assert.equal(part.smallDeptThreshold, 15)
  assert.equal(part.groups.size, 9)
  assert.equal(part.smallDeptNames.size, 5)
  assert.equal(part.mergedSmallCount, 39)

  // 仅存在 1 个低于自适应阈值但人数 ≥ 5 的部门时，保留其独立部门名而不改称为“小部门联合组”
  const loneMediumSmall = makeRoster({ 大A: 200, 大B: 200, 大C: 200, 独立小科: 12 })
  const lonePart = partitionMergedDeptGroups(loneMediumSmall)
  assert.equal(lonePart.smallDeptNames.size, 0)
  assert.equal(lonePart.groups.has('独立小科'), true)

  // 活跃分组增多时，提权组数在 4 ~ 10 之间按约 35% 扩展
  assert.equal(boostGroupCountOf(9), 4)
  assert.equal(boostGroupCountOf(12), 4)
  assert.equal(boostGroupCountOf(20), 7)
  assert.equal(boostGroupCountOf(30), 10)
  assert.equal(boostGroupCountOf(40), 10)
})

test('均衡型公司少中奖组全部大于等于均值时保持 1.0× 不反向降权并平滑退回 random', () => {
  const people = makeRoster({
    研发一部: 110,
    研发二部: 108,
    产品部: 105,
    运营一部: 102,
    运营二部: 100,
    市场部: 98,
    销售一部: 96,
    销售二部: 95,
    客服部: 94,
    职能部: 92,
  })
  // 构造历史记录：前 4 个略大的部门（102~110 人，均 >= 组均 100）中奖最少（0 次），其余 6 组各中 2 次
  const records = []
  for (const d of ['运营二部', '市场部', '销售一部', '销售二部', '客服部', '职能部']) {
    const p = people.find((x) => x.dept === d)
    records.push(makeRecord(p), makeRecord(p))
  }
  const info = analyzeDeptDrawStrategy({
    pool: people,
    allPeople: people,
    records,
    effective: 3,
    enabled: true,
    isBoostPrize: true,
    uniqueDept: true,
  })
  assert.equal(info.mode, 'random')
  assert.equal(info.boostedGroups.length, 0)
  assert.equal(info.uniqueDept, true)
})

test('一至四等奖按合并分组统计累计中奖最少的组，并按平滑反比自适应提权', () => {
  // 模拟真实大小部门差异：5 个大部门（各 50 人）+ 4 个小中分组（各 10 人）
  // 池总人数 = 290，平均每组 = 32.22 人；小中组（10人）平滑反比倍率 = (32.22/10)^0.75 ≈ 2.41×
  const people = makeRoster({
    大A部: 50,
    大B部: 50,
    大C部: 50,
    大D部: 50,
    大E部: 50,
    财务科: 10,
    配套科: 10,
    外贸科: 10,
    小科1: 4,
    小科2: 3,
    小科3: 3,
  })

  // 构造历史中奖记录：大 A~E 部各中过 5 次，4 个小中组各仅中过 1 次（最少 4 组）
  const records = []
  for (const d of ['大A部', '大B部', '大C部', '大D部', '大E部']) {
    const sampleP = people.find((p) => p.dept === d)
    for (let i = 0; i < 5; i++) records.push(makeRecord(sampleP))
  }
  for (const d of ['财务科', '配套科', '外贸科', '小科1']) {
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
  assert.deepEqual(
    [...info.boostedGroupLabels].sort(),
    ['财务科', '配套科', '外贸科', MERGED_SMALL_DEPT_LABEL].sort(),
  )
  for (const g of info.boostedGroups) {
    assert.ok(g.multiplier > 2.35 && g.multiplier < 2.48, `expected ~2.41x, got ${g.multiplier}`)
  }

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

  // 4000 次单抽统计：4 个小中组总权重 ≈ 4 * 10 * 2.41 = 96.4，5 个大部门总权重 = 250
  // 理论提权组命中占比 ≈ 96.4 / 346.4 ≈ 27.8%（纯随机仅 40 / 290 ≈ 13.8%）
  const boostedRaw = new Set(['财务科', '配套科', '外贸科', '小科1', '小科2', '小科3'])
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
  assert.ok(ratio > 0.23 && ratio < 0.33, `expected adaptive boosted hit ratio near 0.278, got ${ratio}`)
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
