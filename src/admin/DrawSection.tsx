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
            label="部门保底与一至四等奖平衡提权"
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
          <b style={{ color: 'var(--gold)' }}>部门保底与平衡规则</b>
          ：小部门合并阈值随规模自适应（下限 5 人，人多时按平均部门人数约 20% 提高），低于阈值的小部门会自动拼凑为 1 个「小部门联合组」参与保底（避免小科室前几轮几乎必中、失去争夺大奖的机会）。
          本轮名额 ≥ 合并后分组数时，每组先保底 1 人再全体随机；
          抽到<b style={{ color: 'var(--gold)' }}>一、二、三、四等奖</b>且名额不足全覆盖时，
          会按分组规模自适应选出累计中奖最少的 4 ~ 10 个分组（约 35%），按平滑反比曲线「(平均分组人数 / 当前组剩余人数)^0.75」计算倍率（1.0× ~ 3.0×，人越少倍率越高，高于均值的大部门保持基准 1.0× 不提权也不降权），且<b style={{ color: 'var(--gold)' }}>二、三、四等奖</b>同奖项内不重复抽出同一部门；
          <b style={{ color: 'var(--gold)' }}>特等奖</b>始终保持纯随机不提权。
        </p>
      </Section>
    </>
  )
}
