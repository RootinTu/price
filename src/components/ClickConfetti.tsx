import { useEffect, useRef } from 'react'

type PopParticle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  tilt: number
  vtilt: number
  color: string
  shape: 'foil' | 'star' | 'dot'
  birth: number
  ttl: number
}

const PALETTE = ['#ffe6a8', '#f5c86b', '#ff4d61', '#ff8266', '#fff8e6', '#e3b868', '#ff6b9d']
const MAX_PARTICLES = 220

function drawStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.quadraticCurveTo(0, 0, r, 0)
  ctx.quadraticCurveTo(0, 0, 0, r)
  ctx.quadraticCurveTo(0, 0, -r, 0)
  ctx.quadraticCurveTo(0, 0, 0, -r)
  ctx.closePath()
  ctx.fill()
}

/**
 * 全局点击礼炮动效：点击应用任意位置即刻在指针炮口处喷射彩带与星花。
 * 零 shadowBlur、限制最大缓冲宽 1280px、无粒子时自动停帧（闲时 0% 占用），不拖累背景视频。
 */
export function ClickConfetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const particles: PopParticle[] = []
    let rafId: number | null = null
    let scale = 1

    const resize = () => {
      const w = Math.max(1, window.innerWidth)
      const h = Math.max(1, window.innerHeight)
      // 控制最大渲染宽度 1280px，高分屏下依然清脆且 GPU 带宽占用极低
      const targetScale = Math.min(window.devicePixelRatio || 1, 1280 / w, 1.25)
      scale = Math.max(0.5, targetScale)
      canvas.width = Math.max(1, Math.floor(w * scale))
      canvas.height = Math.max(1, Math.floor(h * scale))
    }
    resize()
    window.addEventListener('resize', resize)

    const tick = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.save()
      ctx.scale(scale, scale)

      let writeIdx = 0
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        const age = now - p.birth
        const life = 1 - age / p.ttl
        if (life <= 0) continue

        p.vy += 0.24
        p.vx *= 0.965
        p.vy *= 0.975
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        p.tilt += p.vtilt

        particles[writeIdx++] = p

        ctx.save()
        ctx.globalAlpha = life < 0.35 ? life / 0.35 : 1
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        if (p.shape === 'star') {
          drawStar(ctx, p.size * 0.78)
        } else if (p.shape === 'dot') {
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else {
          const flip = Math.max(0.24, Math.abs(Math.cos(p.tilt)))
          ctx.fillRect(-p.size / 2, (-p.size * 0.34) * flip, p.size, p.size * 0.68 * flip)
        }
        ctx.restore()
      }
      particles.length = writeIdx
      ctx.restore()

      if (particles.length > 0) {
        rafId = requestAnimationFrame(tick)
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        rafId = null
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      const now = performance.now()
      const burst = 22
      // 控制总粒子上限，连点不掉帧
      if (particles.length + burst > MAX_PARTICLES) {
        particles.splice(0, particles.length + burst - MAX_PARTICLES)
      }
      for (let i = 0; i < burst; i++) {
        // 炮口朝向左上/上方呈扇形喷发，同时带少量四周星花
        const wide = i < 16
        const angle = wide
          ? -Math.PI * 0.72 + (Math.random() - 0.5) * 1.45
          : Math.random() * Math.PI * 2
        const speed = wide ? 3.8 + Math.random() * 6.8 : 2.0 + Math.random() * 3.8
        const r = Math.random()
        particles.push({
          x: e.clientX,
          y: e.clientY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          size: r < 0.25 ? 6 + Math.random() * 4 : 4.5 + Math.random() * 5.5,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.28,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.12 + Math.random() * 0.14,
          color: PALETTE[(Math.random() * PALETTE.length) | 0],
          shape: r < 0.24 ? 'star' : r < 0.76 ? 'foil' : 'dot',
          birth: now,
          ttl: 650 + Math.random() * 380,
        })
      }
      if (rafId === null) {
        rafId = requestAnimationFrame(tick)
      }
    }

    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointerdown', onPointerDown)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [])

  return <canvas ref={canvasRef} className="click-confetti-canvas" aria-hidden="true" />
}
