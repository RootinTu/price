import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { fetchRemoteInfo, updateRemoteConfig, type RemoteInfo } from '../lib/api'
import { QrCodeSvg } from '../components/QrCode'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'

function formatToken(token: string): string {
  const clean = token.replace(/[^A-Z0-9]/gi, '').toUpperCase()
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export function RemoteSection() {
  const storageMode = useStorage((s) => s.mode)
  const peers = useLive((s) => s.peers)
  const [info, setInfo] = useState<RemoteInfo | null>(null)
  const [selectedIp, setSelectedIp] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const remoteCount = peers.filter((p) => p.role === 'remote').length

  const loadInfo = useCallback(async () => {
    setLoading(true)
    const data = await fetchRemoteInfo()
    setInfo(data)
    if (data?.addresses.length) {
      setSelectedIp((prev) =>
        data.addresses.some((a) => a.address === prev) ? prev : data.addresses[0].address,
      )
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (storageMode === 'json') void loadInfo()
    else setLoading(false)
  }, [storageMode, loadInfo])

  const selectedEntry = info?.addresses.find((a) => a.address === selectedIp) ?? info?.addresses[0] ?? null
  const qrUrl = selectedEntry?.url || ''

  const handleToggleEnabled = async () => {
    if (!info || busy) return
    setBusy(true)
    const updated = await updateRemoteConfig({ enabled: !info.enabled })
    setBusy(false)
    if (!updated) {
      toastError('切换手机遥控状态失败（仅电脑本机可操作）')
      return
    }
    setInfo(updated)
    toast(updated.enabled ? '已开启手机遥控' : '已暂停手机遥控，所有已连手机已断开')
  }

  const handleRotateToken = async () => {
    if (!info || busy) return
    setBusy(true)
    const updated = await updateRemoteConfig({ resetToken: true })
    setBusy(false)
    if (!updated) {
      toastError('重置配对码失败（仅电脑本机可操作）')
      return
    }
    setInfo(updated)
    toast('已生成新配对码，旧手机需要重新扫码')
  }

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text)
    toast(`已复制${label}`)
  }

  if (storageMode !== 'json') {
    return (
      <Section title="手机遥控大屏" sub="MOBILE REMOTE">
        <p style={{ fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.8 }}>
          当前页面以纯浏览器离线模式运行，未连接本地服务。请使用桌面端应用，或在电脑上运行
          <span className="code-line">npm run serve</span> 启动本地服务后再使用手机遥控。
        </p>
      </Section>
    )
  }

  return (
    <>
      <Section
        title="手机扫码遥控大屏"
        sub="MOBILE REMOTE"
        actions={
          <>
            <button type="button" className="btn btn-outline btn-sm" disabled={loading || busy} onClick={() => void loadInfo()}>
              ↻ 刷新网卡
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={!info || busy} onClick={() => void handleRotateToken()}>
              ⟳ 重置配对码
            </button>
            <button
              type="button"
              className={`btn btn-sm ${info?.enabled ? 'btn-danger' : 'btn-primary'}`}
              disabled={!info || busy}
              onClick={() => void handleToggleEnabled()}
            >
              {info?.enabled ? '暂停手机遥控' : '开启手机遥控'}
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 16 }}>
          <span className={`badge ${info?.enabled ? '' : 'badge-plain'}`}>
            {info?.enabled ? '手机遥控已开启' : '手机遥控已暂停'}
          </span>
          <span className={`badge ${remoteCount > 0 ? '' : 'badge-plain'}`}>
            已连手机：{remoteCount} 台
          </span>
          <span className={`badge ${stageOnline ? '' : 'badge-plain'}`}>
            大屏状态：{stageOnline ? '已连接' : '未连接'}
          </span>
        </div>

        {loading ? (
          <p style={{ color: 'var(--muted)' }}>正在获取本机局域网地址…</p>
        ) : !info ? (
          <p style={{ color: 'var(--danger-text)' }}>无法获取遥控信息，请检查本地服务是否正常运行。</p>
        ) : !info.lanListening ? (
          <p style={{ color: 'var(--muted)', lineHeight: 1.8 }}>
            当前服务仅监听在本机回环地址（<code>{info.host}</code>），局域网手机无法连接。
            请使用最新版桌面端，或执行 <span className="code-line">npm run serve</span> / <span className="code-line">npm run dev</span> 启动。
          </p>
        ) : !info.enabled ? (
          <p style={{ color: 'var(--muted)', lineHeight: 1.8 }}>
            手机遥控已暂停，局域网设备暂时无法访问控制接口。点击右上角「开启手机遥控」即可恢复。
          </p>
        ) : (
          <div className="remote-qr-box">
            {qrUrl && (
              <div className="remote-qr-frame">
                <QrCodeSvg value={qrUrl} size={196} />
              </div>
            )}

            <div className="remote-qr-meta">
              {info.addresses.length > 1 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--muted)' }}>
                  本机网卡
                  <select
                    value={selectedEntry?.address ?? ''}
                    onChange={(e) => setSelectedIp(e.target.value)}
                    style={{ maxWidth: 280 }}
                  >
                    {info.addresses.map((item) => (
                      <option key={item.address} value={item.address}>
                        {item.address}（{item.name}）
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>本次配对码（防误触）</div>
                <div className="row">
                  <span className="remote-code-badge">{formatToken(info.token)}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(info.token, '配对码')}>
                    复制配对码
                  </button>
                </div>
              </div>

              {selectedEntry ? (
                <div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>手机直连地址（含配对码）</div>
                  <div className="row">
                    <span className="code-line" style={{ wordBreak: 'break-all' }}>{selectedEntry.url}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(selectedEntry.url, '遥控链接')}>
                      复制链接
                    </button>
                  </div>
                </div>
              ) : (
                <p style={{ color: 'var(--danger-text)', fontSize: 13 }}>
                  未检测到局域网 IPv4 地址，请先将电脑连接到 Wi-Fi 或路由器局域网，再点击「刷新网卡」。
                </p>
              )}

              <div className="row" style={{ marginTop: 4 }}>
                <Link className="btn btn-outline btn-sm" to="/remote" target="_blank" rel="noreferrer">
                  本机预览遥控页 ↗
                </Link>
              </div>
            </div>
          </div>
        )}
      </Section>

      <Section title="手机端可控制的内容" sub="CAPABILITIES">
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: 'var(--muted)', lineHeight: 2 }}>
          <li><strong style={{ color: 'var(--text)' }}>流程与 PPT 播控</strong>：上一环节 / 下一环节、PPT 动画逐步播放与翻页、指定页码直跳、任意流程环节一键上屏、返回抽奖大屏。</li>
          <li><strong style={{ color: 'var(--text)' }}>抽奖实时控制</strong>：开始抽奖、停止并揭晓（大屏同步滚动、撒金并播放中奖音效）、切换奖项、增减本轮抽取人数。</li>
          <li><strong style={{ color: 'var(--text)' }}>大屏快捷操作</strong>：背景音乐播放/暂停、大屏全屏切换、清空揭晓回到待机。</li>
          <li><strong style={{ color: 'var(--text)' }}>现场网络提示</strong>：手机和投屏电脑需连接同一 Wi-Fi / 局域网；Windows 首次弹出防火墙提示时请勾选允许访问（端口 {info?.port || 5273}）。如果换了 Wi-Fi，点「刷新网卡」即可更新二维码。</li>
        </ul>
      </Section>
    </>
  )
}
