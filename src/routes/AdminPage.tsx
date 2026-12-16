import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useStore, roundCount, winnerIds } from '../store/useStore'
import { useLive } from '../store/live'
import { useUpdater } from '../store/updater'
import { useStorage } from '../lib/persist'
import { usePool } from '../hooks/useLottery'
import { OverviewSection } from '../admin/OverviewSection'
import { UpdateBanner } from '../admin/UpdateCard'
import { ConsoleSection } from '../admin/ConsoleSection'
import { PeopleSection } from '../admin/PeopleSection'
import { PrizesSection } from '../admin/PrizesSection'
import { DrawSection } from '../admin/DrawSection'
import { AppearanceSection } from '../admin/AppearanceSection'
import { AudioSection } from '../admin/AudioSection'
import { RecordsSection } from '../admin/RecordsSection'
import { FlowSection } from '../admin/FlowSection'
import { RemoteSection } from '../admin/RemoteSection'

type NavItem = {
  key: string
  icon: string
  label: string
  desc: string
}

const NAV: NavItem[] = [
  { key: 'overview', icon: '◈', label: '概览', desc: '活动整体进度与快速入口' },
  { key: 'console', icon: '▶', label: '抽奖控制台', desc: '远程控制大屏抽奖、切换奖项与试听音效' },
  { key: 'flow', icon: '▦', label: '流程编排', desc: '导入 PPT、安排环节并手动控制大屏' },
  { key: 'remote', icon: '◉', label: '手机遥控', desc: '手机扫码连接，远程控制流程、PPT 与抽奖' },
  { key: 'people', icon: '▤', label: '名单管理', desc: '导入、检索与维护参与抽奖的人员名单' },
  { key: 'prizes', icon: '♔', label: '奖项设置', desc: '奖项名称、奖品数量、最大抽出量与每轮人数上限' },
  { key: 'draw', icon: '⚙', label: '抽奖规则', desc: '滚动速度、自动停止、重复中奖与特效开关' },
  { key: 'appearance', icon: '◐', label: '大屏外观', desc: '大屏文案、背景主题与自定义背景图' },
  { key: 'audio', icon: '♫', label: '声音设置', desc: '背景音乐与抽奖音效' },
  { key: 'records', icon: '✓', label: '中奖记录', desc: '查看、筛选与导出中奖名单' },
]

const DEFAULT_SECTION = 'overview'

export default function AdminPage() {
  const { section } = useParams<{ section: string }>()
  const navigate = useNavigate()

  const init = useLive((s) => s.init)
  useEffect(() => init('admin'), [init])

  const initUpdater = useUpdater((s) => s.init)
  const updaterInfo = useUpdater((s) => s.info)
  useEffect(() => initUpdater(), [initUpdater])

  const peers = useLive((s) => s.peers)
  const phase = useLive((s) => s.snapshot.phase)

  const storageMode = useStorage((s) => s.mode)
  const saving = useStorage((s) => s.saving)
  const saveError = useStorage((s) => s.error)

  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const pool = usePool()
  const winners = winnerIds(records)
  const rounds = roundCount(records)

  const active = NAV.find((n) => n.key === section) ?? NAV[0]

  useEffect(() => {
    if (section && !NAV.some((n) => n.key === section)) navigate(`/admin/${DEFAULT_SECTION}`, { replace: true })
  }, [section, navigate])

  const remoteCount = peers.filter((p) => p.role === 'remote').length

  const counts: Record<string, number> = {
    people: people.length,
    prizes: prizes.length,
    records: records.length,
    ...(remoteCount > 0 ? { remote: remoteCount } : {}),
  }

  const stageOnline = peers.some((p) => p.role === 'stage')

  const openUpdateSection = () => {
    navigate('/admin/overview')
    setTimeout(() => {
      document.getElementById('admin-update-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const renderSection = () => {
    switch (active.key) {
      case 'console':
        return <ConsoleSection />
      case 'flow':
        return <FlowSection />
      case 'remote':
        return <RemoteSection />
      case 'people':
        return <PeopleSection />
      case 'prizes':
        return <PrizesSection />
      case 'draw':
        return <DrawSection />
      case 'appearance':
        return <AppearanceSection />
      case 'audio':
        return <AudioSection />
      case 'records':
        return <RecordsSection />
      default:
        return <OverviewSection go={(key) => navigate(`/admin/${key}`)} />
    }
  }

  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <div className="admin-side-brand">
          <span className="brand-icon">✦</span>
          <span>
            LUCKY NIGHT
            <small>年会抽奖 · 管理端</small>
          </span>
        </div>

        <nav className="admin-nav">
          {NAV.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.key === active.key ? 'active' : ''}
              onClick={() => navigate(`/admin/${item.key}`)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
              {counts[item.key] !== undefined && <span className="nav-count">{counts[item.key]}</span>}
            </button>
          ))}
        </nav>

        <div className="admin-side-foot">
          <div className="live-line">
            <i className={`link-dot${stageOnline ? ' online' : ''}`} />
            大屏{stageOnline ? '已连接' : '未连接'}
            {phase !== 'idle' && <span style={{ color: 'var(--gold)' }}>· 抽奖中</span>}
          </div>
          {remoteCount > 0 && (
            <div className="live-line">
              <i className="link-dot online" />
              手机遥控 {remoteCount} 台在线
            </div>
          )}
          <div className="live-line">
            <i className={`link-dot${saveError ? '' : ' online'}`} />
            {saveError ? (
              <span style={{ color: '#ffabba' }}>保存失败</span>
            ) : saving ? (
              '保存中…'
            ) : storageMode === 'json' ? (
              '数据存于 data/*.json'
            ) : (
              '数据存于浏览器本地'
            )}
          </div>
          参与 {people.length} 人 · 可抽 {pool.length} 人
          <br />
          已中奖 {winners.size} 人 · {rounds} 轮
          {updaterInfo && (
            <div className="side-version-row">
              <span>版本 v{updaterInfo.currentVersion}</span>
              {(updaterInfo.status === 'available' || updaterInfo.status === 'downloaded') && (
                <button
                  type="button"
                  className="side-update-pill"
                  onClick={openUpdateSection}
                >
                  {updaterInfo.status === 'downloaded' ? '已就绪' : `v${updaterInfo.latestVersion}`}
                </button>
              )}
              {updaterInfo.status === 'downloading' && (
                <button
                  type="button"
                  className="side-update-pill"
                  onClick={openUpdateSection}
                >
                  下载 {Math.round(updaterInfo.progress?.percent ?? 0)}%
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div>
            <h1>{active.label}</h1>
            <p>{active.desc}</p>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => navigate('/admin/remote')}
            >
              ◉ 手机遥控
            </button>
            <Link className="btn btn-outline" to="/stage" target="_blank" rel="noreferrer">
              ⛶ 打开大屏
            </Link>
          </div>
        </header>

        <div className="admin-body">
          <UpdateBanner onViewDetails={openUpdateSection} />
          {renderSection()}
        </div>
      </div>
    </div>
  )
}
