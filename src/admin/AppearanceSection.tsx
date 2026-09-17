import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { BACKGROUND_PRESETS, getPreset } from '../lib/theme'
import { saveAsset, removeAsset, humanSize } from '../lib/assets'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { toast, toastError } from '../components/Toast'
import { Section, Slider, Switch } from './ui'

export function AppearanceSection() {
  const copy = useStore((s) => s.copy)
  const background = useStore((s) => s.background)
  const setCopy = useStore((s) => s.setCopy)
  const updateBackground = useStore((s) => s.updateBackground)

  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const imageUrl = useAssetUrl(background.imageAssetId)

  const handleUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toastError('请选择图片文件（jpg / png / webp）')
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      toastError('背景图建议不超过 12MB，否则大屏加载会卡')
      return
    }
    setBusy(true)
    try {
      const saved = await saveAsset(file)
      if (!saved) {
        toastError('图片保存失败，请重试')
        return
      }
      if (background.imageAssetId) void removeAsset(background.imageAssetId)
      updateBackground({
        imageAssetId: saved.id,
        imageName: `${file.name} · ${humanSize(saved.size)}`,
      })
      toast('背景图已保存')
    } finally {
      setBusy(false)
    }
  }

  const preset = getPreset(background.presetId)

  return (
    <>
      <Section title="大屏文案" sub="TEXT">
        <div className="form-grid">
          <label className="field">
            <span>主标题</span>
            <input
              type="text"
              maxLength={40}
              value={copy.title}
              onChange={(e) => setCopy({ title: e.target.value })}
            />
          </label>
          <label className="field">
            <span>副标题</span>
            <input
              type="text"
              maxLength={50}
              value={copy.subtitle}
              onChange={(e) => setCopy({ subtitle: e.target.value })}
            />
          </label>
          <label className="field">
            <span>顶部小字</span>
            <input
              type="text"
              maxLength={30}
              value={copy.kicker}
              onChange={(e) => setCopy({ kicker: e.target.value })}
            />
          </label>
          <label className="field">
            <span>年份</span>
            <input
              type="text"
              maxLength={8}
              value={copy.year}
              onChange={(e) => setCopy({ year: e.target.value })}
            />
          </label>
          <label className="field">
            <span>舞台底部标语</span>
            <input
              type="text"
              maxLength={60}
              value={copy.arenaBottom}
              onChange={(e) => setCopy({ arenaBottom: e.target.value })}
            />
          </label>
          <label className="field">
            <span>页脚寄语</span>
            <input
              type="text"
              maxLength={50}
              value={copy.footerNote}
              onChange={(e) => setCopy({ footerNote: e.target.value })}
            />
          </label>
        </div>
      </Section>

      <Section title="背景主题" sub="THEME">
        <div className="preset-grid">
          {BACKGROUND_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`preset${p.id === background.presetId ? ' active' : ''}`}
              onClick={() => updateBackground({ presetId: p.id })}
            >
              <span
                className="swatch"
                style={{ background: `${p.glow}, ${p.base}`, backgroundColor: p.base }}
              />
              <span className="name">{p.name}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="自定义背景图" sub="BACKGROUND IMAGE">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleUpload(e.target.files?.[0])
            e.target.value = ''
          }}
        />

        <div className="asset-row">
          <span
            style={{
              width: 54,
              height: 34,
              borderRadius: 6,
              border: '1px solid var(--line)',
              background: imageUrl ? `center/cover url("${imageUrl}")` : preset.base,
              flex: 'none',
            }}
          />
          <div className="file-meta">
            {background.imageAssetId ? (
              <>
                <strong>{background.imageName || '已上传的背景图'}</strong>
                <small>会叠加在主题之上，并保留金色光晕</small>
              </>
            ) : (
              <>
                <strong style={{ color: 'var(--muted)' }}>未使用自定义背景图</strong>
                <small>推荐 1920×1080 及以上的横版图片</small>
              </>
            )}
          </div>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '上传中…' : '选择图片'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!background.imageAssetId}
            onClick={() => {
              if (background.imageAssetId) void removeAsset(background.imageAssetId)
              updateBackground({ imageAssetId: null, imageName: '' })
              toast('背景图已移除')
            }}
          >
            移除
          </button>
        </div>

        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field">
            <span>图片不透明度</span>
            <Slider
              value={background.imageOpacity}
              min={10}
              max={100}
              onChange={(v) => updateBackground({ imageOpacity: v })}
              format={(v) => `${v}%`}
            />
          </div>
          <div className="field">
            <span>图片模糊</span>
            <Slider
              value={background.imageBlur}
              min={0}
              max={20}
              onChange={(v) => updateBackground({ imageBlur: v })}
              format={(v) => `${v}px`}
            />
          </div>
          <div className="field">
            <span>整体压暗</span>
            <Slider
              value={background.dim}
              min={0}
              max={90}
              onChange={(v) => updateBackground({ dim: v })}
              format={(v) => `${v}%`}
            />
            <span className="hint">压暗一点能让金色名字更突出，投影仪环境建议 30% 左右</span>
          </div>
        </div>

        <div className="row" style={{ marginTop: 4 }}>
          <Switch
            checked={background.spotlight}
            onChange={(v) => updateBackground({ spotlight: v })}
            label="舞台中央聚光"
          />
        </div>
      </Section>
    </>
  )
}
