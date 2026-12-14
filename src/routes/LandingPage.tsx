import { Link } from 'react-router-dom'

export default function LandingPage() {
  const origin = `${window.location.origin}${window.location.pathname}`

  return (
    <main className="landing-page">
      <div className="landing-glow" aria-hidden="true" />
      <div className="landing-shell">
        <div className="landing-mark" aria-hidden="true">✦</div>
        <p className="landing-eyebrow">LUCKY NIGHT · 年会抽奖系统</p>
        <h1>让幸运，成为今晚的主角。</h1>
        <p className="landing-lead">一端掌控抽奖流程，一屏呈现高光时刻。</p>

        <div className="landing-choices">
          <Link to="/stage" className="landing-choice landing-choice-primary">
            <span className="landing-choice-icon" aria-hidden="true">✧</span>
            <span className="landing-choice-copy"><strong>进入抽奖大屏</strong><small>现场投屏 · 全屏展示</small></span>
            <span className="landing-arrow" aria-hidden="true">↗</span>
          </Link>
          <Link to="/admin" className="landing-choice">
            <span className="landing-choice-icon" aria-hidden="true">◈</span>
            <span className="landing-choice-copy"><strong>进入管理后台</strong><small>名单、奖项与抽奖控制</small></span>
            <span className="landing-arrow" aria-hidden="true">↗</span>
          </Link>
        </div>

        <div className="landing-help">
          <span>现场使用提示</span>
          <p>将大屏和管理后台分别打开在两个窗口，后台操作会实时同步到大屏。</p>
          <div className="landing-urls">
            <span>大屏 <code>{origin}#/stage</code></span>
            <span>后台 <code>{origin}#/admin</code></span>
            <span>遥控 <code>{origin}#/remote</code></span>
          </div>
        </div>
      </div>
    </main>
  )
}
