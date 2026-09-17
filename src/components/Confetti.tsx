import { useEffect, useRef } from 'react'

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  color: string
  life: number
}

const GOLD_TONES = ['#f7e4c1', '#f3d9a5', '#e3c07a', '#c9a35d', '#fff6df', '#dcb877']

/**
 * 中奖撒金特效
 * fireKey 变化时触发一次；用 canvas 画金币色纸屑，纯前端不依赖任何素材。
 */
export function Confetti({ fireKey, enabled }: { fireKey: number; enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (!enabled || !fireKey) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)

    const resize = () => {
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr))
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr))
    }
    resize()
    window.addEventListener('resize', resize)

    const W = canvas.clientWidth
    const H = canvas.clientHeight
    const count = Math.round(Math.min(220, Math.max(90, W / 8)))

    const particles: Particle[] = Array.from({ length: count }, () => {
      // 从底部中央向上扇形喷射
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.5
      const speed = 6 + Math.random() * 11
      return {
        x: W / 2 + (Math.random() - 0.5) * W * 0.55,
        y: H + 10,
        vx: Math.cos(angle) * speed * (0.7 + Math.random() * 0.7),
        vy: Math.sin(angle) * speed * (0.85 + Math.random() * 0.6),
        size: 4 + Math.random() * 7,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.3,
        color: GOLD_TONES[Math.floor(Math.random() * GOLD_TONES.length)],
        life: 1,
      }
    })

    const start = performance.now()
    const DURATION = 3600

    const frame = (now: number) => {
      const elapsed = now - start
      const progress = elapsed / DURATION
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.save()
      ctx.scale(dpr, dpr)

      let alive = 0
      for (const p of particles) {
        p.vy += 0.32 // 重力
        p.vx *= 0.992 // 空气阻力
        p.vy *= 0.992
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        p.life = Math.max(0, 1 - progress)

        if (p.y > H + 40 || p.life <= 0) continue
        alive++

        ctx.save()
        ctx.globalAlpha = p.life
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        // 一半画成圆片，一半画成方片，看起来更像金箔
        if (p.size % 2 > 1) {
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66)
        }
        ctx.restore()
      }

      ctx.restore()

      if (alive > 0 && elapsed < DURATION) {
        rafRef.current = requestAnimationFrame(frame)
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        rafRef.current = null
      }
    }

    rafRef.current = requestAnimationFrame(frame)

    return () => {
      window.removeEventListener('resize', resize)
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [fireKey, enabled])

  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />
}
