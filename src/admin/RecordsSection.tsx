import { useMemo, useState } from 'react'
import { useStore, roundCount } from '../store/useStore'
import { useLive } from '../store/live'
import { downloadCsv } from '../lib/csv'
import { toast } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

export function RecordsSection() {
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const clearRecords = useStore((s) => s.clearRecords)
  const resetLive = useLive((s) => s.resetLive)

  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...records]
      .reverse()
      .filter((r) => filter === 'all' || r.prizeId === filter)
      .filter((r) => !q || `${r.person.name}${r.person.dept}${r.person.id}${r.prizeName}`.toLowerCase().includes(q))
  }, [records, filter, query])

  return (
    <>
      <Section
        title="中奖记录"
        sub={`共 ${records.length} 位幸运得主 · ${roundCount(records)} 轮抽奖`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!records.length}
              onClick={() => {
                downloadCsv(records)
                toast('已导出中奖名单 CSV')
              }}
            >
              ↓ 导出中奖名单
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!records.length}
              onClick={() => setAskClear(true)}
            >
              清空记录
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 200 }}>
            <option value="all">全部奖项</option>
            {prizes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索姓名 / 部门 / 工号"
            style={{ maxWidth: 300 }}
          />
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            显示 {filtered.length} 条
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>姓名</th>
                <th>部门 / 工号</th>
                <th>奖项</th>
                <th>奖品</th>
                <th>抽奖时间</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    {records.length ? '没有匹配的记录' : '还没有中奖记录，去控制台开启第一轮幸运吧'}
                  </td>
                </tr>
              )}
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td>{r.person.name}</td>
                  <td style={{ color: 'var(--muted)' }}>
                    {r.person.dept || '—'} / {r.person.id}
                  </td>
                  <td>
                    <span className="badge">{r.prizeName}</span>
                  </td>
                  <td style={{ color: 'var(--muted)' }}>{r.gift}</td>
                  <td style={{ color: 'var(--muted-dim)', fontSize: 13 }}>
                    {new Date(r.time).toLocaleString('zh-CN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <ConfirmDialog
        open={askClear}
        danger
        title="清空中奖记录？"
        message={`将删除全部 ${records.length} 条中奖记录，所有已中奖人员会重新回到抽奖池。此操作不可撤销，建议先导出备份。`}
        confirmText="清空记录"
        onConfirm={() => {
          clearRecords()
          resetLive()
          setAskClear(false)
          toast('中奖记录已清空')
        }}
        onCancel={() => setAskClear(false)}
      />
    </>
  )
}
