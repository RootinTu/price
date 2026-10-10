/**
 * 默认数据
 * 首次运行时用来生成 data/*.json，之后用户改了文件就不再覆盖。
 */

export function defaultPeople() {
  // 只是格式示例，正式使用请替换成真实名单（可直接编辑 data/people.json）
  const rows = [
    ['陈子涵', '市场部', '0001'],
    ['林子涵', '研发部', '0002'],
    ['王子涵', '行政部', '0003'],
    ['李子涵', '运营部', '0004'],
    ['张子涵', '销售部', '0005'],
    ['刘嘉怡', '市场部', '0006'],
    ['黄宇轩', '研发部', '0007'],
    ['吴雨桐', '行政部', '0008'],
    ['周浩然', '运营部', '0009'],
    ['徐思远', '销售部', '0010'],
    ['孙欣悦', '市场部', '0011'],
    ['胡一诺', '研发部', '0012'],
  ]
  return rows.map(([name, dept, id]) => ({ id, name, dept }))
}

export function defaultPrizes() {
  // maxDraw = 最大抽出量，默认与 total（奖品数量）一致
  return [
    { id: 'p1', name: '特等奖', gift: '年度惊喜大奖', total: 1, maxDraw: 1 },
    { id: 'p2', name: '一等奖', gift: '高端平板电脑', total: 3, maxDraw: 3 },
    { id: 'p3', name: '二等奖', gift: '无线降噪耳机', total: 10, maxDraw: 10 },
    { id: 'p4', name: '三等奖', gift: '新年心意礼盒', total: 30, maxDraw: 30 },
  ]
}

export function defaultSettings() {
  return {
    copy: {
      kicker: 'ANNUAL CELEBRATION',
      year: '2026',
      title: '星耀之夜 · 好事发生',
      subtitle: '每一份同行，都值得一份幸运',
      arenaBottom: '✦ GOOD LUCK TO EVERYONE ✦',
      footerNote: '让幸运发生，让美好被记住。',
      footerBrand: 'LUCKY NIGHT / 2026',
    },
    audio: {
      bgmEnabled: false,
      bgmVolume: 0.45,
      bgmLoop: true,
      bgmAssetId: null,
      bgmName: '',
      bgmAutoplay: true,
      sfxEnabled: true,
      sfxVolume: 0.7,
      rollSfx: 'tick',
      winSfx: 'fanfare',
    },
    background: {
      presetId: 'violet',
      imageAssetId: null,
      imageName: '',
      imageOpacity: 100,
      imageBlur: 0,
      dim: 0,
      spotlight: true,
    },
    draw: {
      // batchDefault 已废弃：大屏的「本轮抽取」现在取当前奖项的可用名额
      batchMax: 30,
      rollInterval: 90,
      autoStopSeconds: 0,
      maxWinsPerPerson: 1,
      deptCoverage: true,
      revealDelay: 90,
      confetti: true,
      soundOnDraw: true,
    },
    selectedPrizeId: 'p4',
    batch: 30,
    flow: { steps: [], activeStepId: null, slideIndex: 0 },
  }
}

export function defaultRecords() {
  return []
}
