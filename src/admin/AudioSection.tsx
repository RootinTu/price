import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { BgmPlayer, SFX_LABELS, playSfx } from '../lib/audio'
import { saveAsset, removeAsset, resolveAssetUrl, humanSize } from '../lib/assets'
import { toast, toastError } from '../components/Toast'
import { Section, Slider, Switch } from './ui'
import type { SfxKey } from '../store/types'

const SFX_ORDER: SfxKey[] = ['none', 'tick', 'chime', 'bell', 'drumroll', 'fanfare']

export function AudioSection() {
  const audio = useStore((s) => s.audio)
  const updateAudio = useStore((s) => s.updateAudio)

  const fileRef = useRef<HTMLInputElement>(null)
  const playerRef = useRef<BgmPlayer | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)

  const getPlayer = () => {
    if (!playerRef.current) playerRef.current = new BgmPlayer()
    return playerRef.current
  }

  const stopPreview = () => {
    playerRef.current?.stop()
    setPreviewing(false)
  }

  const handleUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('audio/')) {
      toastError('请选择音频文件（mp3 / wav / m4a 等）')
      return
    }
    if (file.size > 30 * 1024 * 1024) {
      toastError('音频文件建议不超过 30MB')
      return
    }
    setBusy(true)
    try {
      const saved = await saveAsset(file)
      if (!saved) {
        toastError('音频保存失败，请重试')
        return
      }
      if (audio.bgmAssetId) void removeAsset(audio.bgmAssetId)
      updateAudio({
        bgmAssetId: saved.id,
        bgmName: `${file.name} · ${humanSize(saved.size)}`,
        bgmEnabled: true,
      })
      toast('背景音乐已保存，大屏会自动加载')
    } finally {
      setBusy(false)
    }
  }

  const handlePreview = async () => {
    if (previewing) {
      stopPreview()
      return
    }
    if (!audio.bgmAssetId) {
      toastError('请先上传背景音乐')
      return
    }
    const url = await resolveAssetUrl(audio.bgmAssetId)
    if (!url) {
      toastError('音频文件已丢失，请重新上传')
      return
    }
    const ok = await getPlayer().loadUrl(url, {
      volume: audio.bgmVolume,
      loop: audio.bgmLoop,
      play: true,
    })
    setPreviewing(ok)
    if (!ok) toastError('浏览器阻止了播放，请再点一次')
  }

  const removeBgm = () => {
    stopPreview()
    if (audio.bgmAssetId) void removeAsset(audio.bgmAssetId)
    updateAudio({ bgmAssetId: null, bgmName: '' })
    toast('背景音乐已移除')
  }

  return (
    <>
      <Section title="背景音乐" sub="BGM" actions={<Switch checked={audio.bgmEnabled} onChange={(v) => updateAudio({ bgmEnabled: v })} label="启用" />}>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleUpload(e.target.files?.[0])
            e.target.value = ''
          }}
        />

        <div className="asset-row">
          <span style={{ fontSize: 20, color: 'var(--gold)' }}>♫</span>
          <div className="file-meta">
            {audio.bgmAssetId ? (
              <>
                <strong>{audio.bgmName || '已上传的音频'}</strong>
                <small>保存在浏览器本地，大屏会自动读取</small>
              </>
            ) : (
              <>
                <strong style={{ color: 'var(--muted)' }}>尚未上传背景音乐</strong>
                <small>支持 mp3 / wav / m4a，建议 30MB 以内</small>
              </>
            )}
          </div>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '上传中…' : '选择音频文件'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={handlePreview}
            disabled={!audio.bgmAssetId}
          >
            {previewing ? '■ 停止试听' : '▶ 试听'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={removeBgm}
            disabled={!audio.bgmAssetId}
          >
            移除
          </button>
        </div>

        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field">
            <span>音量</span>
            <Slider
              value={Math.round(audio.bgmVolume * 100)}
              min={0}
              max={100}
              onChange={(v) => {
                updateAudio({ bgmVolume: v / 100 })
                playerRef.current?.setVolume(v / 100)
              }}
              format={(v) => `${v}%`}
            />
          </div>
        </div>

        <div className="row" style={{ gap: 26, marginTop: 4 }}>
          <Switch checked={audio.bgmLoop} onChange={(v) => updateAudio({ bgmLoop: v })} label="循环播放" />
          <Switch
            checked={audio.bgmAutoplay}
            onChange={(v) => updateAudio({ bgmAutoplay: v })}
            label="打开大屏时自动播放"
          />
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginTop: 12 }}>
          浏览器策略要求首次播放必须有一次用户交互。若自动播放被拦截，大屏会显示「点击任意处开启声音」的提示层。
        </p>
      </Section>

      <Section
        title="抽奖音效"
        sub="SFX"
        actions={<Switch checked={audio.sfxEnabled} onChange={(v) => updateAudio({ sfxEnabled: v })} label="启用" />}
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16 }}>
          内置音效由 Web Audio 实时合成，无需额外音频文件，点击即可试听。
        </p>

        <label className="field">
          <span>滚动时的音效</span>
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className={`sfx-chip${audio.rollSfx === key ? ' active' : ''}`}
                onClick={() => {
                  updateAudio({ rollSfx: key })
                  if (key !== 'none' && audio.sfxEnabled) playSfx(key, audio.sfxVolume)
                }}
              >
                {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </label>

        <label className="field">
          <span>中奖揭晓音效</span>
          <div className="sfx-grid">
            {SFX_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                className={`sfx-chip${audio.winSfx === key ? ' active' : ''}`}
                onClick={() => {
                  updateAudio({ winSfx: key })
                  if (key !== 'none' && audio.sfxEnabled) playSfx(key, audio.sfxVolume)
                }}
              >
                {SFX_LABELS[key]}
              </button>
            ))}
          </div>
        </label>

        <div className="field">
          <span>音效音量</span>
          <Slider
            value={Math.round(audio.sfxVolume * 100)}
            min={0}
            max={100}
            onChange={(v) => updateAudio({ sfxVolume: v / 100 })}
            format={(v) => `${v}%`}
          />
        </div>
      </Section>
    </>
  )
}
