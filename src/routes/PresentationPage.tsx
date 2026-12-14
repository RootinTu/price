import { useEffect } from 'react'
import { useStore } from '../store/useStore'
import { activeFlowStep } from '../lib/flow'
import { reloadFromSource, useStorage } from '../lib/persist'
import { eventsUrl } from '../lib/api'
import { useAssetUrl } from '../hooks/useAssetUrl'

/** 图片幻灯片和幕间使用独立放映窗口，抽奖大屏始终只显示抽奖。 */
export default function PresentationPage() {
  const flow = useStore((s) => s.flow)
  const mode = useStorage((s) => s.mode)
  const step = activeFlowStep(flow)
  const url = useAssetUrl(step?.kind === 'slides' ? step.slideAssetIds[flow.slideIndex] ?? null : null)

  useEffect(() => {
    if (mode !== 'json' || typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl())
    const onFlow = () => { void reloadFromSource() }
    source.addEventListener('flow-changed', onFlow)
    return () => { source.removeEventListener('flow-changed', onFlow); source.close() }
  }, [mode])

  return (
    <div className={`presentation-stage${step?.kind === 'interlude' ? ' interlude' : ''}`}>
      {step?.kind === 'slides'
        ? url ? <img className="presentation-image" src={url} alt={`${step.title} · 第 ${flow.slideIndex + 1} 页`} />
          : <div className="presentation-loading">幻灯片加载中…</div>
        : step?.kind === 'interlude'
          ? <div className="presentation-interlude"><span>✦ LUCKY NIGHT ✦</span><h1>{step.title}</h1></div>
          : <div className="presentation-loading">等待流程编排选择播放内容</div>}
    </div>
  )
}
