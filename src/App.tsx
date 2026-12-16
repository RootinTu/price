import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { startPersistence } from './lib/persist'
import { reloadToLatest, watchBuild } from './lib/buildCheck'
import { ToastLayer } from './components/Toast'
import { ClickConfetti } from './components/ClickConfetti'
import LandingPage from './routes/LandingPage'
import StagePage from './routes/StagePage'
import PresentationPage from './routes/PresentationPage'
import AdminPage from './routes/AdminPage'
import RemotePage from './routes/RemotePage'

import './styles/base.css'
import './styles/stage.css'
import './styles/admin.css'
import './styles/landing.css'
import './styles/remote.css'

export default function App() {
  // 挂载持久化：本地变更写回 JSON 文件，并与其他窗口 / 其他机器保持同步
  useEffect(() => startPersistence(), [])

  /*
    版本哨兵：SPA 打开后不会自己重新加载，标签页可能一直跑着旧 JS。
    发现服务端已经发布新构建就提示刷新 —— 否则「改了没生效」的锅
    会一直算在功能本身上（这个项目里已经误判过好几次）。
  */
  const [outdated, setOutdated] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => watchBuild({ onOutdated: () => setOutdated(true) }), [])

  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/stage" element={<StagePage />} />
        <Route path="/presentation" element={<PresentationPage />} />
        <Route path="/remote" element={<RemotePage />} />
        <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
        <Route path="/admin/:section" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {outdated && !dismissed && (
        <div className="build-notice" role="status">
          <span>页面正在运行旧版本，刷新后新改动才会生效</span>
          <button type="button" onClick={reloadToLatest}>
            立即刷新
          </button>
          <button
            type="button"
            className="dismiss"
            onClick={() => setDismissed(true)}
            aria-label="稍后再说"
          >
            ✕
          </button>
        </div>
      )}

      <ClickConfetti />
      <ToastLayer />
    </>
  )
}
