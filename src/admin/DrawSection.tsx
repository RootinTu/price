import { useStore } from '../store/useStore'
import { NumberInput, Section, Switch } from './ui'

export function DrawSection() {
  const draw = useStore((s) => s.draw)
  const updateDraw = useStore((s) => s.updateDraw)

  return (
    <>
      <Section title="滚动与揭晓" sub="ROLLING">
        <div className="form-grid">
          <label className="field">
            <span>滚动刷新间隔</span>
            <NumberInput
              value={draw.rollInterval}
              min={30}
              max={600}
              onChange={(v) => updateDraw({ rollInterval: v })}
            />
            <span className="hint">毫秒，越小名字跳动越快，默认 90ms</span>
          </label>

          <label className="field">
            <span>揭晓出场间隔</span>
            <NumberInput
              value={draw.revealDelay}
              min={0}
              max={600}
              onChange={(v) => updateDraw({ revealDelay: v })}
            />
            <span className="hint">每个人依次弹出的间隔，0 表示同时出现</span>
          </label>

          <label className="field">
            <span>自动停止（秒）</span>
            <NumberInput
              value={draw.autoStopSeconds}
              min={0}
              max={60}
              onChange={(v) => updateDraw({ autoStopSeconds: v })}
            />
            <span className="hint">0 表示手动点停止；设成 3 就是滚动 3 秒后自动揭晓</span>
          </label>
        </div>
      </Section>

      <Section title="中奖规则" sub="RULES">
        <div className="form-grid">
          <label className="field">
            <span>每人最多中奖次数</span>
            <NumberInput
              value={draw.maxWinsPerPerson}
              min={1}
              max={20}
              onChange={(v) => updateDraw({ maxWinsPerPerson: v })}
            />
            <span className="hint">
              设为 1 即「中过奖的人不再参与下一轮」，与原版逻辑一致；设为 2 以上则允许重复中奖
            </span>
          </label>
        </div>

        <div className="row" style={{ gap: 26 }}>
          <Switch
            checked={draw.deptCoverage}
            onChange={(v) => updateDraw({ deptCoverage: v })}
            label="部门保底（每个部门至少 1 人中奖）"
          />
          <Switch
            checked={draw.confetti}
            onChange={(v) => updateDraw({ confetti: v })}
            label="中奖撒金特效"
          />
          <Switch
            checked={draw.soundOnDraw}
            onChange={(v) => updateDraw({ soundOnDraw: v })}
            label="抽奖过程播放音效"
          />
        </div>

        <p
          className="hint"
          style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginTop: 14, lineHeight: 1.7 }}
        >
          <b style={{ color: 'var(--gold)' }}>部门保底</b>
          ：本轮名额 ≥ 抽奖池中的部门数时，先给每个部门各留 1 个名额，剩余名额再在全体里随机，
          保证每个科室都有人上台。名额不够覆盖所有部门时保底自动失效、退回纯随机
          —— 那种情况下按部门均分反而会把大科室每个人的中奖率压低。
        </p>
      </Section>
    </>
  )
}
