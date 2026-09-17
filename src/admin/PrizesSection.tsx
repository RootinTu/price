import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { NumberInput, Section } from './ui'
import { deptGroups } from '../lib/draw'
import type { Prize } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇', '◈', '❖']

type Draft = Prize & { usage: number }

export function PrizesSection() {
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const savePrizes = useStore((s) => s.savePrizes)
  const addPrize = useStore((s) => s.addPrize)
  const removePrize = useStore((s) => s.removePrize)
  const updateDraw = useStore((s) => s.updateDraw)
  const draw = useStore((s) => s.draw)
  const people = useStore((s) => s.people)

  /** 名单里有多少个部门 —— 决定「部门保底」要到多少人一轮才会生效 */
  const deptCount = useMemo(() => deptGroups(people).size, [people])

  const [drafts, setDrafts] = useState<Draft[]>([])
  const [askDelete, setAskDelete] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])

  // 从 store 同步草稿；用完即弃的编辑态，保存后写回 store
  useEffect(() => {
    setDrafts(prizes.map((p) => ({ ...p, usage: usage[p.id] ?? 0 })))
  }, [prizes, usage])

  const patchDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const handleSave = () => {
    const res = savePrizes(drafts.map(({ usage: _usage, ...p }) => ({ ...p, name: p.name.trim(), gift: p.gift.trim() })))
    if (!res.ok) {
      toastError(res.reason ?? '保存失败')
      return
    }
    toast('奖项已保存')
  }

  const totalPrizes = drafts.reduce((sum, d) => sum + (Number.isFinite(d.total) ? d.total : 0), 0)
  /** 实际能抽出的总量 = 每个奖项 min(奖品数量, 最大抽出量) 之和 */
  const totalDrawable = drafts.reduce(
    (sum, d) => sum + Math.max(0, Math.min(Number(d.total) || 0, Number(d.maxDraw) || 0)),
    0,
  )

  return (
    <>
      <Section
        title="奖项设置"
        sub={`共 ${drafts.length} 个奖项 · 奖品 ${totalPrizes} 份 · 本轮可抽 ${totalDrawable} 份`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                addPrize()
                toast('已添加奖项，记得保存')
              }}
            >
              ＋ 添加奖项
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
              保存奖项
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16 }}>
          「奖品数量」是实际准备了多少份；「最大抽出量」是今晚最多抽多少个，
          <strong style={{ color: 'var(--muted)' }}>新增奖项时默认与奖品数量一致</strong>。
          实际可抽 = 两者取小 − 已抽出，都不会小于已中奖人数。
        </p>

        {drafts.map((p, i) => (
          <div className="prize-row" key={p.id}>
            <label className="field">
              <span>
                {MEDALS[i % MEDALS.length]} 奖项名称
              </span>
              <input
                type="text"
                maxLength={20}
                value={p.name}
                onChange={(e) => patchDraft(p.id, { name: e.target.value })}
              />
            </label>

            <label className="field">
              <span>奖品说明</span>
              <input
                type="text"
                maxLength={40}
                value={p.gift}
                onChange={(e) => patchDraft(p.id, { gift: e.target.value })}
              />
            </label>

            <label className="field">
              <span>奖品数量</span>
              <NumberInput
                value={p.total}
                min={Math.max(1, p.usage)}
                max={10000}
                onChange={(v) =>
                  patchDraft(p.id, {
                    total: v,
                    // 没单独调过抽出量时跟随奖品数量；调过则只做上限收敛
                    maxDraw: p.maxDraw === p.total ? v : Math.min(p.maxDraw, v),
                  })
                }
                ariaLabel={`${p.name} 奖品数量`}
              />
            </label>

            <label className="field" title="今晚最多抽出多少个，默认与奖品数量一致">
              <span>最大抽出量</span>
              <NumberInput
                value={p.maxDraw}
                min={Math.max(1, p.usage)}
                max={Math.max(p.total, 1)}
                onChange={(v) => patchDraft(p.id, { maxDraw: v })}
                ariaLabel={`${p.name} 最大抽出量`}
              />
            </label>

            <span className="usage">
              已抽 {p.usage}
              <br />
              剩 {Math.max(0, Math.min(p.total, p.maxDraw) - p.usage)}
            </span>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginBottom: 8 }}
              disabled={p.usage > 0 || drafts.length <= 1}
              title={p.usage > 0 ? '该奖项已产生中奖记录，无法删除' : ''}
              onClick={() => setAskDelete(p.id)}
            >
              删除
            </button>
          </div>
        ))}

        {drafts.length === 0 && <p className="empty">还没有奖项，点右上角添加一个。</p>}
      </Section>

      <Section title="每轮抽取人数" sub="ROUND LIMIT">
        <label className="field" style={{ maxWidth: 300 }}>
          <span>每轮人数上限（硬限制）</span>
          <NumberInput
            value={draw.batchMax}
            min={1}
            max={2000}
            onChange={(v) => updateDraw({ batchMax: v })}
          />
          <span className="hint">大屏与控制台的「＋」最多只能加到这个人数的上限</span>
        </label>

        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.8, marginTop: 4 }}>
          大屏打开或切换奖项时，「本轮抽取」自动等于<b>该奖项还能抽几个</b>
          —— 切到三等奖就是 30、切到特等奖就是 1，不用手动加。
          实际抽取还会同时受上面这个人数的上限、该奖项剩余名额、抽奖池剩余人数限制，
          几者取最小值。
        </p>

        {draw.deptCoverage && deptCount > 0 && draw.batchMax < deptCount && (
          <p style={{ fontSize: 12.5, color: 'var(--danger-text)', lineHeight: 1.7 }}>
            ⚠ 当前上限 {draw.batchMax} 人，低于名单里的 {deptCount} 个部门
            —— 「部门保底」永远不会生效（名额不够覆盖所有部门）。要保证每个部门都有人中奖，
            请把上限调到 <b>{deptCount}</b> 或更高。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={!!askDelete}
        danger
        title="删除这个奖项？"
        message={`「${drafts.find((d) => d.id === askDelete)?.name ?? ''}」将被移除，此操作不可撤销。`}
        confirmText="删除"
        onConfirm={() => {
          if (askDelete) {
            const res = removePrize(askDelete)
            if (!res.ok) toastError(res.reason ?? '删除失败')
            else toast('奖项已删除')
          }
          setAskDelete(null)
        }}
        onCancel={() => setAskDelete(null)}
      />
    </>
  )
}
