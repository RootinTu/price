import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, winnerIds, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { usePool } from '../hooks/useLottery'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { BinaryFileError, readTextFile } from '../lib/encoding'
import { Section } from './ui'
import { UpdateCard } from './UpdateCard'

export function OverviewSection({ go }: { go: (key: string) => void }) {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const pool = usePool()
  const peers = useLive((s) => s.peers)

  const [copyHint, setCopyHint] = useState(false)

  const quota = useMemo(() => prizes.reduce((sum, p) => sum + prizeLimit(p), 0), [prizes])
  const winners = useMemo(() => winnerIds(records).size, [records])

  const stageUrl = `${window.location.origin}${window.location.pathname}#/stage`

  return (
    <>
      <div className="notice">
        <span>✦</span>
        <div>
          <strong>大屏与管理端已拆成独立路由。</strong>
          <br />
          管理端修改名单 / 奖项 / 设置后大屏会实时同步；这里的「抽奖控制台」可以直接远程控制大屏开始与停止。
          正式活动时请把大屏单独开在一个窗口并全屏，地址是：<br />
          <span className="code-line">{stageUrl}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ marginLeft: 8 }}
            onClick={() => {
              void navigator.clipboard?.writeText(stageUrl)
              setCopyHint(true)
              setTimeout(() => setCopyHint(false), 1600)
            }}
          >
            {copyHint ? '已复制 ✓' : '复制地址'}
          </button>
        </div>
      </div>

      <Section title="总体进度" sub="OVERVIEW">
        <dl className="stat-grid">
          <div className="stat">
            <dt>参与人数</dt>
            <dd>{people.length}</dd>
          </div>
          <div className="stat">
            <dt>可抽奖人数</dt>
            <dd>
              {pool.length}
              <small>/ {people.length}</small>
            </dd>
          </div>
          <div className="stat">
            <dt>已中奖</dt>
            <dd>{winners}</dd>
          </div>
          <div className="stat">
            <dt>可抽名额</dt>
            <dd>{quota}</dd>
          </div>
          <div className="stat">
            <dt>已开奖轮次</dt>
            <dd>{roundCount(records)}</dd>
          </div>
          <div className="stat">
            <dt>大屏连接</dt>
            <dd style={{ fontSize: 20 }}>
              {peers.some((p) => p.role === 'stage') ? '已连接' : '未连接'}
            </dd>
          </div>
        </dl>
      </Section>

      <Section title="各奖项进度" sub="PRIZES">
        <div className="table-wrap" style={{ maxHeight: 'none' }}>
          <table>
            <thead>
              <tr>
                <th>奖项</th>
                <th>奖品</th>
                <th>已抽 / 名额</th>
                <th>剩余</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {prizes.map((p) => {
                const used = records.filter((r) => r.prizeId === p.id).length
                const done = used >= prizeLimit(p)
                return (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td style={{ color: 'var(--muted)' }}>{p.gift}</td>
                    <td>
                      {used} / {prizeLimit(p)}
                    </td>
                    <td>
                      <span className={done ? 'badge badge-plain' : 'badge'}>
                        {done ? '已抽满' : `剩 ${Math.max(0, prizeLimit(p) - used)}`}
                      </span>
                    </td>
                    <td>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('console')}>
                        去抽奖 →
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="快速入口" sub="SHORTCUT">
        <div className="row">
          <button type="button" className="btn btn-outline" onClick={() => go('people')}>
            ▤ 导入名单
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('prizes')}>
            ♔ 设置奖项
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('audio')}>
            ♫ 声音设置
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('appearance')}>
            ◐ 大屏外观
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('records')}>
            ✓ 中奖记录
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('remote')}>
            ◉ 手机扫码遥控
          </button>
          <Link className="btn btn-primary" to="/stage" target="_blank" rel="noreferrer">
            ⛶ 打开大屏
          </Link>
        </div>
      </Section>

      <SystemCard />
      <UpdateCard />
    </>
  )
}

/** 数据备份与重置 —— 年会前建议先导出一份 */
function SystemCard() {
  const exportData = useStore((s) => s.exportData)
  const applyRemote = useStore((s) => s.applyRemote)
  const resetAll = useStore((s) => s.resetAll)
  const resetLive = useLive((s) => s.resetLive)
  const fileRef = useRef<HTMLInputElement>(null)
  const [askReset, setAskReset] = useState(false)

  const handleExport = () => {
    const data = exportData()
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `年会抽奖备份-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast('已导出备份文件')
  }

  const handleImport = async (file: File | undefined) => {
    if (!file) return
    try {
      // 同样不能直接用 file.text()：备份被记事本另存为 ANSI 时同样会乱码
      const { text } = await readTextFile(file)
      applyRemote(JSON.parse(text))
      resetLive()
      toast('备份已导入')
    } catch (err) {
      toastError(err instanceof BinaryFileError ? `${err.format} 不是备份文件` : '备份文件解析失败')
    }
  }

  return (
    <Section
      title="数据与备份"
      sub="BACKUP"
      actions={
        <>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleExport}>
            ↑ 导出备份
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>
            ↓ 导入备份
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setAskReset(true)}>
            恢复初始状态
          </button>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleImport(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.9 }}>
        所有名单、奖项与中奖记录都保存在浏览器本地（localStorage），音频与背景图保存在 IndexedDB。
        <br />
        更换电脑或清理浏览器数据前，请先导出备份。
        <br />
        <b style={{ color: 'var(--gold)' }}>建议在活动开始前导出一份备份</b>，万一现场出问题可以直接恢复。
      </p>

      <ConfirmDialog
        open={askReset}
        danger
        title="恢复初始状态？"
        message="将清空全部名单、奖项配置、中奖记录与所有设置，并恢复为演示数据。此操作不可撤销，请务必先导出备份。"
        confirmText="确认恢复"
        onConfirm={() => {
          resetAll()
          resetLive()
          setAskReset(false)
          toast('已恢复初始状态')
        }}
        onCancel={() => setAskReset(false)}
      />
    </Section>
  )
}
