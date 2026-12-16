import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { NumberInput, Section } from './ui'
import { partitionMergedDeptGroups } from '../lib/draw'
import { removeAsset, saveAsset } from '../lib/assets'
import { useAssetUrl } from '../hooks/useAssetUrl'
import { BUILTIN_EFFECT_VIDEOS, resolvePrizeEffect } from '../lib/prizeEffect'
import type { Prize, PrizeEffectConfig, PrizeEffectTheme, PrizeVideoMode } from '../store/types'

const MEDALS = ['✧', '♔', '✦', '◇', '◈', '❖']

type Draft = Prize & { usage: number }

function VideoMiniPreview({ src, label }: { src: string | null; label: string }) {
  if (!src) {
    return <div className="prize-video-preview empty">{label}（未选择视频）</div>
  }
  return (
    <div className="prize-video-preview">
      <video src={src} muted loop autoPlay playsInline />
      <span>{label}</span>
    </div>
  )
}

function PrizeEffectEditor({
  prize,
  onChange,
}: {
  prize: Draft
  onChange: (next: PrizeEffectConfig) => void
}) {
  const eff = resolvePrizeEffect(prize)
  const introInputRef = useRef<HTMLInputElement>(null)
  const bgInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState<'intro' | 'bg' | null>(null)

  const customIntroUrl = useAssetUrl(eff.introAssetId)
  const customBgUrl = useAssetUrl(eff.bgAssetId)

  const introPreviewSrc = eff.introMode === 'builtin'
    ? BUILTIN_EFFECT_VIDEOS[eff.theme].intro
    : eff.introMode === 'custom'
      ? customIntroUrl
      : null

  const bgPreviewSrc = eff.bgMode === 'builtin'
    ? BUILTIN_EFFECT_VIDEOS[eff.theme].bg
    : eff.bgMode === 'custom'
      ? customBgUrl
      : null

  const patch = (partial: Partial<PrizeEffectConfig>) => {
    onChange({ ...eff, ...partial })
  }

  const handleUpload = async (slot: 'intro' | 'bg', file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|ogv|mov)$/i.test(file.name)) {
      toastError('请选择 MP4 或 WebM 格式的视频文件')
      return
    }
    setUploading(slot)
    try {
      const saved = await saveAsset(file)
      if (!saved) throw new Error('视频保存失败，请检查文件大小或本地服务')
      const prevId = slot === 'intro' ? eff.introAssetId : eff.bgAssetId
      if (prevId) void removeAsset(prevId)
      if (slot === 'intro') {
        patch({ videoEnabled: true, introMode: 'custom', introAssetId: saved.id, introName: file.name })
      } else {
        patch({ videoEnabled: true, bgMode: 'custom', bgAssetId: saved.id, bgName: file.name })
      }
      toast(`已上传${slot === 'intro' ? '开奖片头' : '动态背景'}视频：${file.name}`)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '视频上传失败')
    } finally {
      setUploading(null)
    }
  }

  const clearCustom = (slot: 'intro' | 'bg') => {
    if (slot === 'intro') {
      if (eff.introAssetId) void removeAsset(eff.introAssetId)
      patch({ introMode: 'builtin', introAssetId: null, introName: '' })
      toast('已恢复为内置开奖片头')
    } else {
      if (eff.bgAssetId) void removeAsset(eff.bgAssetId)
      patch({ bgMode: 'builtin', bgAssetId: null, bgName: '' })
      toast('已恢复为内置动态视频背景')
    }
  }

  const modeChips: Array<{ value: PrizeVideoMode; label: string }> = [
    { value: 'builtin', label: '内置高清视频' },
    { value: 'custom', label: '自定义 MP4/WebM' },
    { value: 'none', label: '关闭' },
  ]

  return (
    <div className="prize-effect-panel">
      <div className="prize-effect-row">
        <label className="prize-effect-toggle">
          <input
            type="checkbox"
            checked={eff.videoEnabled}
            onChange={(e) => {
              const on = e.target.checked
              patch({
                videoEnabled: on,
                introMode: on && eff.introMode === 'none' && eff.bgMode === 'none' ? 'builtin' : eff.introMode,
                bgMode: on && eff.introMode === 'none' && eff.bgMode === 'none' ? 'builtin' : eff.bgMode,
              })
            }}
          />
          <strong>启用「{prize.name || '该奖项'}」专属视频特效</strong>
        </label>

        {eff.videoEnabled && (
          <div className="prize-effect-theme" role="group" aria-label="内置视频配色主题">
            <span>内置配色</span>
            {([
              { id: 'gold', label: '✦ 璀璨金色（一等奖推荐）' },
              { id: 'crimson', label: '✦ 盛典中国红（特等奖推荐）' },
            ] as Array<{ id: PrizeEffectTheme; label: string }>).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`chip${eff.theme === opt.id ? ' on' : ''}`}
                aria-pressed={eff.theme === opt.id}
                onClick={() => patch({ theme: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {eff.videoEnabled && (
        <>
          <div className="prize-effect-grid">
            <div className="prize-effect-card">
              <div className="prize-effect-card-head">
                <strong>开奖前导片头</strong>
                <small>点开始抽奖先播放片头，播完自动进入滚动（可点击跳过）</small>
              </div>
              <div className="prize-effect-chips">
                {modeChips.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`chip${eff.introMode === m.value ? ' on' : ''}`}
                    aria-pressed={eff.introMode === m.value}
                    onClick={() => patch({ introMode: m.value })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {eff.introMode === 'custom' && (
                <div className="prize-effect-upload">
                  <input
                    ref={introInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/ogg,.mp4,.webm"
                    hidden
                    onChange={(e) => { void handleUpload('intro', e.target.files?.[0]); e.target.value = '' }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={uploading === 'intro'}
                    onClick={() => introInputRef.current?.click()}
                  >
                    {uploading === 'intro' ? '上传中…' : eff.introAssetId ? '替换片头视频' : '⇪ 上传片头视频'}
                  </button>
                  {eff.introName && <span className="prize-video-name" title={eff.introName}>{eff.introName}</span>}
                  {eff.introAssetId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => clearCustom('intro')}>清除</button>
                  )}
                </div>
              )}
              {eff.introMode !== 'none' && <VideoMiniPreview src={introPreviewSrc} label="片头预览" />}
            </div>

            <div className="prize-effect-card">
              <div className="prize-effect-card-head">
                <strong>滚动与揭晓动态背景</strong>
                <small>在姓名墙后方循环播放，配合实时烟花礼炮，前景姓名清晰锐利</small>
              </div>
              <div className="prize-effect-chips">
                {modeChips.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`chip${eff.bgMode === m.value ? ' on' : ''}`}
                    aria-pressed={eff.bgMode === m.value}
                    onClick={() => patch({ bgMode: m.value })}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {eff.bgMode === 'custom' && (
                <div className="prize-effect-upload">
                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/ogg,.mp4,.webm"
                    hidden
                    onChange={(e) => { void handleUpload('bg', e.target.files?.[0]); e.target.value = '' }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={uploading === 'bg'}
                    onClick={() => bgInputRef.current?.click()}
                  >
                    {uploading === 'bg' ? '上传中…' : eff.bgAssetId ? '替换背景视频' : '⇪ 上传背景视频'}
                  </button>
                  {eff.bgName && <span className="prize-video-name" title={eff.bgName}>{eff.bgName}</span>}
                  {eff.bgAssetId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => clearCustom('bg')}>清除</button>
                  )}
                </div>
              )}
              {eff.bgMode !== 'none' && <VideoMiniPreview src={bgPreviewSrc} label="循环背景预览" />}
            </div>
          </div>

          <label className="prize-effect-mute">
            <input
              type="checkbox"
              checked={eff.muted}
              onChange={(e) => patch({ muted: e.target.checked })}
            />
            视频静音播放（推荐开启，避免与背景音乐和抽奖音效冲突；上传自带配乐的片头视频时可取消勾选）
          </label>
        </>
      )}
    </div>
  )
}

export function PrizesSection() {
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const savePrizes = useStore((s) => s.savePrizes)
  const addPrize = useStore((s) => s.addPrize)
  const removePrize = useStore((s) => s.removePrize)
  const updateDraw = useStore((s) => s.updateDraw)
  const draw = useStore((s) => s.draw)
  const people = useStore((s) => s.people)

  /** 合并 <5 人小部门后的有效保底分组数 —— 决定「部门保底」要到多少人一轮才会生效 */
  const deptPart = useMemo(() => partitionMergedDeptGroups(people), [people])
  const deptCount = deptPart.groups.size

  const [drafts, setDrafts] = useState<Draft[]>([])
  const [askDelete, setAskDelete] = useState<string | null>(null)
  const [openEffectId, setOpenEffectId] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of records) map[r.prizeId] = (map[r.prizeId] ?? 0) + 1
    return map
  }, [records])

  // 从 store 同步草稿；用完即弃的编辑态，保存后写回 store
  useEffect(() => {
    setDrafts(prizes.map((p) => ({ ...p, usage: usage[p.id] ?? 0 })))
  }, [prizes, usage])

  const patchDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  /** 视频特效开关/上传即时持久化，避免用户上传完视频忘记点右上角保存 */
  const updatePrizeEffect = (id: string, nextEffect: PrizeEffectConfig) => {
    const nextDrafts = drafts.map((r) => (r.id === id ? { ...r, effect: nextEffect } : r))
    setDrafts(nextDrafts)
    const res = savePrizes(nextDrafts.map(({ usage: _usage, ...p }) => ({ ...p, name: p.name.trim() || p.name, gift: p.gift.trim() })))
    if (!res.ok) toastError(res.reason ?? '特效配置保存失败')
  }

  const handleSave = () => {
    const res = savePrizes(drafts.map(({ usage: _usage, ...p }) => ({ ...p, name: p.name.trim(), gift: p.gift.trim() })))
    if (!res.ok) {
      toastError(res.reason ?? '保存失败')
      return
    }
    toast('奖项已保存')
  }

  const totalPrizes = drafts.reduce((sum, d) => sum + (Number.isFinite(d.total) ? d.total : 0), 0)
  /** 实际能抽出的总量 = 每个奖项 min(奖品数量, 最大抽出量) 之和 */
  const totalDrawable = drafts.reduce(
    (sum, d) => sum + Math.max(0, Math.min(Number(d.total) || 0, Number(d.maxDraw) || 0)),
    0,
  )

  return (
    <>
      <Section
        title="奖项设置"
        sub={`共 ${drafts.length} 个奖项 · 奖品 ${totalPrizes} 份 · 本轮可抽 ${totalDrawable} 份`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                addPrize()
                toast('已添加奖项，记得保存')
              }}
            >
              ＋ 添加奖项
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSave}>
              保存奖项
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', marginBottom: 16 }}>
          「奖品数量」是实际准备了多少份；「最大抽出量」是今晚最多抽多少个，
          <strong style={{ color: 'var(--muted)' }}>新增奖项时默认与奖品数量一致</strong>。
          特等奖默认开启<strong style={{ color: '#ff9c8a' }}>盛典中国红</strong>视频特效，一等奖默认开启<strong style={{ color: 'var(--gold)' }}>璀璨金色</strong>视频特效；点击任意奖项的「视频特效」均可按需开关或上传自己的 MP4 / WebM 视频。
        </p>

        {drafts.map((p, i) => {
          const eff = resolvePrizeEffect(p)
          const hasCustom = eff.introMode === 'custom' || eff.bgMode === 'custom'
          const effectBadge = !eff.videoEnabled
            ? '视频特效'
            : hasCustom
              ? '视频 · 自定义'
              : eff.theme === 'crimson'
                ? '视频 · 中国红'
                : '视频 · 璀璨金'
          return (
            <div className="prize-row-wrap" key={p.id}>
              <div className="prize-row">
                <label className="field">
                  <span>
                    {MEDALS[i % MEDALS.length]} 奖项名称
                  </span>
                  <input
                    type="text"
                    maxLength={20}
                    value={p.name}
                    onChange={(e) => patchDraft(p.id, { name: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>奖品说明</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={p.gift}
                    onChange={(e) => patchDraft(p.id, { gift: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span>奖品数量</span>
                  <NumberInput
                    value={p.total}
                    min={Math.max(1, p.usage)}
                    max={10000}
                    onChange={(v) =>
                      patchDraft(p.id, {
                        total: v,
                        // 没单独调过抽出量时跟随奖品数量；调过则只做上限收敛
                        maxDraw: p.maxDraw === p.total ? v : Math.min(p.maxDraw, v),
                      })
                    }
                    ariaLabel={`${p.name} 奖品数量`}
                  />
                </label>

                <label className="field" title="今晚最多抽出多少个，默认与奖品数量一致">
                  <span>最大抽出量</span>
                  <NumberInput
                    value={p.maxDraw}
                    min={Math.max(1, p.usage)}
                    max={Math.max(p.total, 1)}
                    onChange={(v) => patchDraft(p.id, { maxDraw: v })}
                    ariaLabel={`${p.name} 最大抽出量`}
                  />
                </label>

                <span className="usage">
                  已抽 {p.usage}
                  <br />
                  剩 {Math.max(0, Math.min(p.total, p.maxDraw) - p.usage)}
                </span>

                <div className="prize-row-ops">
                  <button
                    type="button"
                    className={`btn btn-sm ${openEffectId === p.id ? 'btn-primary' : eff.videoEnabled ? 'btn-outline' : 'btn-ghost'}`}
                    onClick={() => setOpenEffectId(openEffectId === p.id ? null : p.id)}
                  >
                    {effectBadge}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={p.usage > 0 || drafts.length <= 1}
                    title={p.usage > 0 ? '该奖项已产生中奖记录，无法删除' : ''}
                    onClick={() => setAskDelete(p.id)}
                  >
                    删除
                  </button>
                </div>
              </div>

              {openEffectId === p.id && (
                <PrizeEffectEditor
                  prize={p}
                  onChange={(nextEff) => updatePrizeEffect(p.id, nextEff)}
                />
              )}
            </div>
          )
        })}

        {drafts.length === 0 && <p className="empty">还没有奖项，点右上角添加一个。</p>}
      </Section>

      <Section title="每轮抽取人数" sub="ROUND LIMIT">
        <label className="field" style={{ maxWidth: 300 }}>
          <span>每轮人数上限（硬限制）</span>
          <NumberInput
            value={draw.batchMax}
            min={1}
            max={2000}
            onChange={(v) => updateDraw({ batchMax: v })}
          />
          <span className="hint">大屏与控制台的「＋」最多只能加到这个人数的上限</span>
        </label>

        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.8, marginTop: 4 }}>
          大屏打开或切换奖项时，「本轮抽取」自动等于<b>该奖项还能抽几个</b>
          —— 切到三等奖就是 30、切到特等奖就是 1，不用手动加。
          实际抽取还会同时受上面这个人数的上限、该奖项剩余名额、抽奖池剩余人数限制，
          几者取最小值。
        </p>

        {draw.deptCoverage && deptCount > 0 && draw.batchMax < deptCount && (
          <p style={{ fontSize: 12.5, color: 'var(--danger-text)', lineHeight: 1.7 }}>
            ⚠ 当前上限 {draw.batchMax} 人，低于名单合并后的 {deptCount} 个保底分组
            {deptPart.smallDeptNames.size > 0
              ? `（已将 ${deptPart.smallDeptNames.size} 个不满 ${deptPart.smallDeptThreshold} 人的小部门合并为 1 组）`
              : ''}
            —— 「部门保底」永远不会生效。要保证每个分组都有人中奖，
            请把上限调到 <b>{deptCount}</b> 或更高。
          </p>
        )}
      </Section>

      <ConfirmDialog
        open={!!askDelete}
        danger
        title="删除这个奖项？"
        message={`「${drafts.find((d) => d.id === askDelete)?.name ?? ''}」将被移除，此操作不可撤销。`}
        confirmText="删除"
        onConfirm={() => {
          if (askDelete) {
            const res = removePrize(askDelete)
            if (!res.ok) toastError(res.reason ?? '删除失败')
            else toast('奖项已删除')
          }
          setAskDelete(null)
        }}
        onCancel={() => setAskDelete(null)}
      />
    </>
  )
}
