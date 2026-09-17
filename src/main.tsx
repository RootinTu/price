import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { hydrate } from './lib/persist'

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 挂载点')

/**
 * 先把数据装好（data/*.json 优先，其次浏览器本地），再交给 React 渲染，
 * 免得首屏先闪一下演示名单再被真实数据覆盖。
 *
 * 用 .finally 而不是顶层 await —— 默认构建目标是 es2020，不支持顶层 await。
 * 等待期间页面显示的是 index.html 里的 .boot 占位。
 */
void hydrate().finally(() => {
  createRoot(container).render(
    <HashRouter>
      <App />
    </HashRouter>,
  )
})
