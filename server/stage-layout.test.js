import test from 'node:test'
import assert from 'node:assert/strict'
import { computeStageWallLayout, showcaseMinAvatarFor } from '../src/lib/stageLayout.ts'

function estimatedTotalHeight(layout) {
  const deptH = Math.ceil(layout.deptFontSize * 1.35)
  const idH = layout.hideId ? 0 : 2 + Math.ceil(layout.idFontSize * 1.35)
  const cardH = layout.avatarSize + layout.deptMarginTop + deptH + idH
  return layout.rows * cardH + (layout.rows - 1) * layout.gapY
}

function estimatedTotalWidth(layout) {
  return layout.cols * layout.cardWidth + (layout.cols - 1) * layout.gapX
}

test('无效尺寸或 0 席位时返回 null 交由 CSS 兜底', () => {
  assert.equal(computeStageWallLayout({ count: 0, width: 1200, height: 600, isWinners: true }), null)
  assert.equal(computeStageWallLayout({ count: 5, width: 0, height: 600, isWinners: true }), null)
  assert.equal(computeStageWallLayout({ count: 5, width: 1200, height: 0, isWinners: true }), null)
})

test('常规舞台 mode=stage：1~3 人在 720p 窗口不裁切，1080p 饱满展示', () => {
  for (const count of [1, 2, 3]) {
    const win720 = computeStageWallLayout({
      count,
      width: 760,
      height: 280,
      isWinners: true,
      isGrandDone: count === 1,
      mode: 'stage',
    })
    assert.ok(win720)
    assert.equal(win720.scrollable, false)
    assert.equal(win720.rows, 1)
    assert.equal(win720.cols, count)
    assert.equal(win720.hideId, true)
    assert.ok(estimatedTotalWidth(win720) <= 760 - 20)
    assert.ok(estimatedTotalHeight(win720) <= 280 - (count === 1 ? 40 : 20))
  }

  const grand1080 = computeStageWallLayout({
    count: 1,
    width: 1490,
    height: 680,
    isWinners: true,
    isGrandDone: true,
    mode: 'stage',
  })
  assert.ok(grand1080)
  assert.equal(grand1080.avatarSize, 320)
})

test('全屏名单 mode=showcase：按屏宽高自动分行，1~30 人大幅铺满屏幕且清晰醒目', () => {
  // 1920x1080 无按钮全屏视口（约 1840x950）
  const s1 = computeStageWallLayout({ count: 1, width: 1840, height: 950, isWinners: true, isGrandDone: true, mode: 'showcase' })
  assert.equal(s1.avatarSize, 420)
  assert.equal(s1.pageCount, 1)

  const s5 = computeStageWallLayout({ count: 5, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s5.rows, 1)
  assert.equal(s5.cols, 5)
  assert.ok(s5.avatarSize >= 250)

  const s10 = computeStageWallLayout({ count: 10, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s10.rows, 2)
  assert.equal(s10.cols, 5)
  assert.equal(s10.pageCount, 1)
  assert.ok(s10.avatarSize >= 220, `10人在1080p全屏应 >=220px，实得 ${s10.avatarSize}px`)

  const s30 = computeStageWallLayout({ count: 30, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s30.pageCount, 1)
  assert.equal(s30.scrollable, false)
  assert.ok(s30.avatarSize >= 135, `30人在1080p全屏应 >=135px，实得 ${s30.avatarSize}px`)
  assert.equal(s30.cols, Math.ceil(30 / s30.rows))

  // 1440x900 窗口全屏视口（约 1360x780）：30 人也能自动选最优行数且 >= 110px
  const s30_900 = computeStageWallLayout({ count: 30, width: 1360, height: 780, isWinners: true, mode: 'showcase' })
  assert.equal(s30_900.pageCount, 1)
  assert.ok(s30_900.avatarSize >= 110, `30人在900p全屏应 >=110px，实得 ${s30_900.avatarSize}px`)
  assert.ok(estimatedTotalWidth(s30_900) <= 1360 - 20)
  assert.ok(estimatedTotalHeight(s30_900) <= 780 - 20)
})

test('全屏名单 mode=showcase：超多人一屏无法保证大字号时自动均衡分页而非压成小蚂蚁', () => {
  // 1920x1080 全屏一次展示 100 人：保底头像 >= 96px，自动均衡分页且无滚动条
  const min1080 = showcaseMinAvatarFor(1840, 950)
  assert.equal(min1080, 96)

  const s100 = computeStageWallLayout({ count: 100, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.ok(s100)
  assert.ok(s100.pageCount >= 2, `100人应自动分页保持大字号，实得 pageCount=${s100.pageCount}`)
  assert.equal(s100.scrollable, false)
  assert.ok(s100.avatarSize >= min1080, `分页后每页头像应 >= ${min1080}px，实得 ${s100.avatarSize}px`)
  assert.equal(s100.perPage, Math.ceil(100 / s100.pageCount))
  assert.equal(s100.cols, Math.ceil(s100.perPage / s100.rows))
  assert.ok(estimatedTotalWidth(s100) <= 1840 - 20)
  assert.ok(estimatedTotalHeight(s100) <= 950 - 20)

  // 1280x720 窗口展示 60 人：同样保持 >= 82px 自动均衡分页
  const s60_720 = computeStageWallLayout({ count: 60, width: 1220, height: 610, isWinners: true, mode: 'showcase' })
  assert.ok(s60_720.pageCount >= 2)
  assert.equal(s60_720.scrollable, false)
  assert.ok(s60_720.avatarSize >= showcaseMinAvatarFor(1220, 610))
})

test('全分辨率遍历验证：不越界且无孤儿尾行', () => {
  const viewports = [
    { name: '720p全屏名单', width: 1220, height: 610, mode: 'showcase' },
    { name: '900p全屏名单', width: 1360, height: 780, mode: 'showcase' },
    { name: '1080p全屏名单', width: 1840, height: 950, mode: 'showcase' },
    { name: '2K全屏名单', width: 2440, height: 1260, mode: 'showcase' },
    { name: '720p常规舞台', width: 760, height: 300, mode: 'stage' },
  ]
  const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 30, 50, 80]

  for (const vp of viewports) {
    for (const count of counts) {
      const layout = computeStageWallLayout({
        count,
        width: vp.width,
        height: vp.height,
        isWinners: true,
        mode: vp.mode,
      })
      assert.ok(layout, `${vp.name} count=${count}`)
      assert.ok(layout.wallMaxWidth <= vp.width)
      if (!layout.scrollable) {
        assert.equal(layout.cols, Math.ceil(layout.perPage / layout.rows), `${vp.name} count=${count}`)
        assert.ok(estimatedTotalWidth(layout) <= vp.width - 20, `${vp.name} width overflow count=${count}`)
        assert.ok(estimatedTotalHeight(layout) <= vp.height - 20, `${vp.name} height overflow count=${count}`)
      }
    }
  }
})
