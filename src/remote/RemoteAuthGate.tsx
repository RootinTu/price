import type { FormEvent } from 'react'

export type RemoteAuthState = 'checking' | 'authorized' | 'need-token' | 'disabled' | 'offline'

export function RemoteAuthGate({
  authState,
  authError,
  tokenInput,
  submitting,
  onTokenChange,
  onPair,
  onRetry,
}: {
  authState: Exclude<RemoteAuthState, 'authorized'>
  authError: string
  tokenInput: string
  submitting: boolean
  onTokenChange: (val: string) => void
  onPair: (e: FormEvent) => void
  onRetry: () => void
}) {
  return (
    <div className="remote-page">
      <div className="remote-auth-wrap">
        <div className="remote-auth-card">
          <div className="remote-brand-icon" style={{ fontSize: 30 }}>✦</div>
          <h1>星耀之夜 · 手机遥控器</h1>

          {authState === 'checking' && <p>正在连接投屏电脑…</p>}

          {authState === 'offline' && (
            <>
              <p>未检测到本地服务。请确认电脑端已启动应用，且手机与电脑连接在同一个局域网。</p>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                重新检测
              </button>
            </>
          )}

          {authState === 'disabled' && (
            <>
              <div className="remote-error">{authError || '电脑端当前未开启手机遥控。'}</div>
              <p>请在电脑管理后台的「手机遥控」中重新开启，再点击下方重连。</p>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                重新连接
              </button>
            </>
          )}

          {authState === 'need-token' && (
            <form onSubmit={onPair} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p>请扫描电脑管理后台的二维码，或直接输入电脑上显示的 8 位配对码。</p>
              {authError && <div className="remote-error">{authError}</div>}
              <input
                className="remote-token-input"
                value={tokenInput}
                onChange={(e) => onTokenChange(e.target.value.toUpperCase())}
                placeholder="输入配对码"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={12}
              />
              <button type="submit" className="btn btn-primary" style={{ minHeight: 48 }} disabled={submitting}>
                {submitting ? '验证中…' : '配对并连接大屏'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
