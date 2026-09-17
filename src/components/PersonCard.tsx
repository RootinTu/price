import { memo } from 'react'
import type { Person } from '../store/types'

/** 按姓名长度选字号档位，保证 2~6 字都能完整落在圆内 */
function lenKey(name: string): string {
  const len = [...name].length
  if (len <= 2) return '2'
  if (len <= 6) return String(len)
  return 'long'
}

type Props = {
  person: Person
  /** 揭晓时按顺序错开出场 */
  delay?: number
  animate?: boolean
}

/**
 * 大屏上的单人卡片
 * 结构：大圆（完整姓名） / 下方第一行（部门） / 下方第二行（工号）
 */
export const PersonCard = memo(function PersonCard({ person, delay = 0, animate = true }: Props) {
  return (
    <div className="person" style={animate ? { animationDelay: `${delay}ms` } : undefined}>
      <div className="avatar" data-len={lenKey(person.name)} title={person.name}>
        {person.name}
      </div>
      <strong className="person-dept" title={person.dept}>
        {person.dept || '—'}
      </strong>
      <small className="person-id">{person.id}</small>
    </div>
  )
})

type SeatProps = {
  /** 入场错开，做出依次浮现的效果 */
  delay?: number
}

/**
 * 席位上的占位人形（头 + 肩的剪影），表示「这个位子上会站一个人」。
 *
 * 用内联 SVG 而不是 emoji（👤）：emoji 的字形与配色随系统字体变化，
 * 投到大屏上不可控；SVG 走 currentColor、颜色继承 `.avatar`，
 * 有背景图时那套提亮规则也能自动生效。
 */
function SeatFigure() {
  return (
    <svg className="seat-figure" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="7.8" r="4.1" fill="currentColor" />
      <path
        d="M12 13.5c-4.5 0-8.2 2.7-8.2 6.1 0 .6.5 1.1 1.1 1.1h14.2c.6 0 1.1-.5 1.1-1.1 0-3.4-3.7-6.1-8.2-6.1Z"
        fill="currentColor"
      />
    </svg>
  )
}

/**
 * 空席位：还没揭晓的位置显示「虚位以待」。
 *
 * 待机时不再预告待抽人员的姓名——那样观众会把候选名单误当成中奖名单，
 * 也等于提前泄露了结果。改成空席位后，一眼能看出「本轮会揭晓几个人」。
 */
export const EmptySeat = memo(function EmptySeat({ delay = 0 }: SeatProps) {
  return (
    <div className="person seat" style={{ animationDelay: `${delay}ms` }} aria-hidden="true">
      <div className="avatar">
        <SeatFigure />
      </div>
      <strong className="person-dept">虚位以待</strong>
      <small className="person-id">LUCKY SEAT</small>
    </div>
  )
})
