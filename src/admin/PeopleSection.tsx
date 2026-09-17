import { useMemo, useRef, useState } from 'react'
import { useStore, winnerIds } from '../store/useStore'
import { parsePeople } from '../lib/csv'
import { BinaryFileError, ENCODING_LABELS, readTextFile } from '../lib/encoding'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

export function PeopleSection() {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const addPeople = useStore((s) => s.addPeople)
  const removePerson = useStore((s) => s.removePerson)
  const clearPending = useStore((s) => s.clearPending)
  const loadDemo = useStore((s) => s.loadDemo)

  const [raw, setRaw] = useState('')
  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const winners = useMemo(() => winnerIds(records), [records])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return people
    return people.filter((p) => `${p.name}${p.dept}${p.id}`.toLowerCase().includes(q))
  }, [people, query])

  const handleImport = () => {
    if (!raw.trim()) {
      toastError('请先粘贴或导入名单内容')
      return
    }
    const { people: parsed, added, skipped } = parsePeople(raw, people)
    if (!added) {
      toastError(skipped ? `全部 ${skipped} 条工号重复，未新增` : '没有解析到有效名单')
      return
    }
    addPeople(parsed)
    setRaw('')
    toast(`已添加 ${added} 位参与者${skipped ? `，跳过 ${skipped} 条重复工号` : ''}`)
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const { text, encoding, guessed, broken } = await readTextFile(file)
      setRaw(text)
      if (broken > 0) {
        toastError(`文件已读入，但里面有 ${broken} 个无法识别的字符，编码可能仍不对`)
        return
      }
      const label = ENCODING_LABELS[encoding]
      toast(`已读入 ${file.name}（${label}${guessed ? ' · 自动识别' : ''}），确认后点「添加名单」`)
    } catch (err) {
      if (err instanceof BinaryFileError) {
        toastError(`${err.format} 不是纯文本，请在 Excel 里「另存为 → CSV UTF-8(逗号分隔)」后再导入`)
        return
      }
      toastError('文件读取失败，请换一个文件重试')
    }
  }

  const handleExportPeople = () => {
    const csv =
      '\uFEFF' +
      [['姓名', '部门', '工号'], ...people.map((p) => [p.name, p.dept, p.id])]
        .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(','))
        .join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = '参与名单.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <>
      <Section
        title="导入参与名单"
        sub="每行一人：姓名,部门,工号（部门和工号可省略）"
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>
              ⇪ 导入 CSV / TXT
            </button>
          </>
        }
      >
        <textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          spellCheck={false}
          placeholder={'张三,研发部,001\n李四,市场部,002\n王五'}
        />
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={handleImport}>
            添加名单
          </button>
          <span className="hint" style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            自动识别 UTF-8 / GBK / UTF-16 编码，Excel 另存为 CSV 可直接导入；支持逗号 / 全角逗号 /
            Tab 分隔，带表头会自动识别列顺序；工号重复自动跳过、留空自动生成。
          </span>
        </div>
      </Section>

      <Section
        title="名单总览"
        sub={`共 ${people.length} 人 · 待抽奖 ${people.length - winners.size} 人 · 已中奖 ${winners.size} 人`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                loadDemo(false)
                toast('已追加 300 位演示数据')
              }}
            >
              ✦ 载入演示名单
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleExportPeople}>
              ↓ 导出名单
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setAskClear(true)}
              disabled={people.length === winners.size}
            >
              清除未中奖名单
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索姓名 / 部门 / 工号"
            style={{ maxWidth: 320 }}
          />
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            {query ? `匹配 ${filtered.length} 条` : `共 ${people.length} 条`}
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>工号</th>
                <th>姓名</th>
                <th>部门</th>
                <th>状态</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    {people.length ? '没有匹配的名单' : '还没有名单，先在上方导入吧'}
                  </td>
                </tr>
              )}
              {filtered.slice(0, 500).map((p) => {
                const won = winners.has(p.id)
                return (
                  <tr key={p.id}>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{p.id}</td>
                    <td>{p.name}</td>
                    <td style={{ color: 'var(--muted)' }}>{p.dept || '—'}</td>
                    <td>
                      <span className={won ? 'badge' : 'badge badge-plain'}>
                        {won ? '已中奖' : '待抽奖'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const res = removePerson(p.id)
                          if (!res.ok) toastError(res.reason ?? '移除失败')
                        }}
                      >
                        移除
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > 500 && (
          <p style={{ fontSize: 12, color: 'var(--muted-dim)', marginTop: 10 }}>
            仅显示前 500 条，请用搜索缩小范围。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={askClear}
        danger
        title="清除未中奖名单？"
        message={`将删除 ${people.length - winners.size} 位尚未中奖的人员，已中奖的 ${winners.size} 人会保留。此操作不可撤销。`}
        confirmText="确认清除"
        onConfirm={() => {
          const n = clearPending()
          setAskClear(false)
          toast(`已清除 ${n} 位未中奖人员`)
        }}
        onCancel={() => setAskClear(false)}
      />
    </>
  )
}
