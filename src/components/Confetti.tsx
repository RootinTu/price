import { useEffect, useRef } from 'react'

export type ConfettiTier = 'normal' | 'first' | 'grand'

type Shape = 'foil' | 'dot' | 'star'

type Particle = {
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
  shape: Shape
  gravity: number
  drag: number
  birth: number
  ttl: number
  glow?: boolean
}

const GOLD_TONES = ['#f7e4c1', '#f3d9a5', '#e3c07a', '#c9a35d', '#fff6df', '#dcb877']
// 一等奖：以璀璨香槟金/鎏金为主
const FIRST_TONES = ['#fffbe8', '#ffe49e', '#ffcf6b', '#f2aa3c', '#ffefc2', '#ffd875']
// 特等奖：以盛典中国红/绯红为主，辅以赤金高光提亮
const GRAND_TONES = ['#ff3b4d', '#e51d36', '#ff6357', '#d1122a', '#ff9b7a', '#ffd57e']

function drawFourPointStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.quadraticCurveTo(0, 0, r, 0)
  ctx.quadraticCurveTo(0, 0, 0, r)
  ctx.quadraticCurveTo(0, 0, -r, 0)
  ctx.quadraticCurveTo(0, 0, 0, -r)
  ctx.closePath()
  ctx.fill()
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function spawnCannon(
  list: Particle[],
  {
    count,
    x,
    y,
    spreadX,
    baseAngle,
    spreadAngle,
    minSpeed,
    maxSpeed,
    palette,
    starRatio,
    birth,
    ttl,
  }: {
    count: number
    x: number
    y: number
    spreadX: number
    baseAngle: number
    spreadAngle: number
    minSpeed: number
    maxSpeed: number
    palette: readonly string[]
    starRatio: number
    birth: number
    ttl: number
  },
) {
  for (let i = 0; i < count; i += 1) {
    const angle = baseAngle + (Math.random() - 0.5) * spreadAngle
    const speed = minSpeed + Math.random() * (maxSpeed - minSpeed)
    const r = Math.random()
    const shape: Shape = r < starRatio ? 'star' : r < 0.7 ? 'foil' : 'dot'
    list.push({
      x: x + (Math.random() - 0.5) * spreadX,
      y,
      vx: Math.cos(angle) * speed * (0.75 + Math.random() * 0.55),
      vy: Math.sin(angle) * speed * (0.85 + Math.random() * 0.45),
      size: shape === 'star' ? 5.5 + Math.random() * 5.5 : 4.5 + Math.random() * 7.5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.24,
      tilt: Math.random() * Math.PI * 2,
      vtilt: 0.12 + Math.random() * 0.16,
      color: pick(palette),
      shape,
      gravity: 0.27 + Math.random() * 0.08,
      drag: 0.991,
      birth,
      ttl,
      glow: shape === 'star',
    })
  }
}

function spawnFirework(
  list: Particle[],
  {
    count,
    cx,
    cy,
    palette,
    birth,
    ttl,
  }: {
    count: number
    cx: number
    cy: number
    palette: readonly string[]
    birth: number
    ttl: number
  },
) {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.16
    const ring = i % 3 === 0 ? 1.15 : 0.65 + Math.random() * 0.55
    const speed = (4.2 + Math.random() * 5.6) * ring
    const shape: Shape = i % 4 === 0 ? 'star' : i % 2 === 0 ? 'dot' : 'foil'
    list.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: shape === 'star' ? 6 + Math.random() * 4.5 : 3.5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.2,
      tilt: Math.random() * Math.PI * 2,
      vtilt: 0.14 + Math.random() * 0.12,
      color: pick(palette),
      shape,
      gravity: 0.11,
      drag: 0.972,
      birth,
      ttl,
      glow: true,
    })
  }
}

/**
 * 中奖撒金 / 礼炮 / 烟花特效
 * - normal：常规单波撒金
 * - first（一等奖）：双侧斜角礼炮交错喷射 + 顶部星箔补射
 * - grand（特等奖）：三路黄金主礼炮 + 双高空金色烟花绽放 + 压轴星雨缓落
 */
export function Confetti({
  fireKey,
  enabled,
  tier = 'normal',
}: {
  fireKey: number
  enabled: boolean
  tier?: ConfettiTier
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (!enabled || !fireKey) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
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
    const baseCount = Math.round(Math.min(200, Math.max(90, W / 8)))
    const particles: Particle[] = []

    if (tier === 'grand') {
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.72),
        x: W * 0.1,
        y: H + 8,
        spreadX: W * 0.12,
        baseAngle: -Math.PI * 0.34,
        spreadAngle: 0.62,
        minSpeed: 10,
        maxSpeed: 19,
        palette: GRAND_TONES,
        starRatio: 0.28,
        birth: 0,
        ttl: 3800,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.72),
        x: W * 0.9,
        y: H + 8,
        spreadX: W * 0.12,
        baseAngle: -Math.PI * 0.66,
        spreadAngle: 0.62,
        minSpeed: 10,
        maxSpeed: 19,
        palette: GRAND_TONES,
        starRatio: 0.28,
        birth: 0,
        ttl: 3800,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.6),
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.35,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.15,
        minSpeed: 9,
        maxSpeed: 17,
        palette: GRAND_TONES,
        starRatio: 0.32,
        birth: 60,
        ttl: 3800,
      })
      spawnFirework(particles, {
        count: 68,
        cx: W * 0.25,
        cy: H * 0.27,
        palette: GRAND_TONES,
        birth: 420,
        ttl: 2400,
      })
      spawnFirework(particles, {
        count: 68,
        cx: W * 0.75,
        cy: H * 0.24,
        palette: GRAND_TONES,
        birth: 900,
        ttl: 2400,
      })
      for (let i = 0; i < 56; i += 1) {
        const isStar = i % 2 === 0
        particles.push({
          x: Math.random() * W,
          y: -12 - Math.random() * 40,
          vx: (Math.random() - 0.5) * 1.4,
          vy: 1.5 + Math.random() * 2.2,
          size: isStar ? 7 + Math.random() * 5 : 5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.12,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 0.08 + Math.random() * 0.1,
          color: pick(GRAND_TONES),
          shape: isStar ? 'star' : 'foil',
          gravity: 0.035,
          drag: 0.996,
          birth: 1350 + Math.random() * 450,
          ttl: 3600,
          glow: isStar,
        })
      }
    } else if (tier === 'first') {
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.78),
        x: W * 0.14,
        y: H + 8,
        spreadX: W * 0.14,
        baseAngle: -Math.PI * 0.36,
        spreadAngle: 0.65,
        minSpeed: 9,
        maxSpeed: 17,
        palette: FIRST_TONES,
        starRatio: 0.22,
        birth: 0,
        ttl: 3600,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.78),
        x: W * 0.86,
        y: H + 8,
        spreadX: W * 0.14,
        baseAngle: -Math.PI * 0.64,
        spreadAngle: 0.65,
        minSpeed: 9,
        maxSpeed: 17,
        palette: FIRST_TONES,
        starRatio: 0.22,
        birth: 0,
        ttl: 3600,
      })
      spawnCannon(particles, {
        count: Math.round(baseCount * 0.42),
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.3,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.1,
        minSpeed: 8,
        maxSpeed: 15,
        palette: FIRST_TONES,
        starRatio: 0.3,
        birth: 480,
        ttl: 3400,
      })
    } else {
      spawnCannon(particles, {
        count: baseCount,
        x: W * 0.5,
        y: H + 10,
        spreadX: W * 0.55,
        baseAngle: -Math.PI / 2,
        spreadAngle: 1.5,
        minSpeed: 6,
        maxSpeed: 17,
        palette: GOLD_TONES,
        starRatio: 0.08,
        birth: 0,
        ttl: 3600,
      })
    }

    const start = performance.now()
    const totalDuration = tier === 'grand' ? 5400 : tier === 'first' ? 4300 : 3600

    const frame = (now: number) => {
      const elapsed = now - start
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.save()
      ctx.scale(dpr, dpr)

      let pendingOrAlive = 0
      for (const p of particles) {
        if (elapsed < p.birth) {
          pendingOrAlive++
          continue
        }
        const age = elapsed - p.birth
        const life = Math.max(0, 1 - age / p.ttl)
        if (life <= 0 || p.y > H + 50) continue

        p.vy += p.gravity
        p.vx *= p.drag
        p.vy *= p.drag
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        p.tilt += p.vtilt
        pendingOrAlive++

        ctx.save()
        ctx.globalAlpha = life < 0.3 ? life / 0.3 : 1
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        if (p.glow) {
          ctx.shadowColor = p.color
          ctx.shadowBlur = 10
        }
        if (p.shape === 'star') {
          drawFourPointStar(ctx, p.size * 0.72)
        } else if (p.shape === 'dot') {
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else {
          const flip = Math.max(0.22, Math.abs(Math.cos(p.tilt)))
          ctx.fillRect(-p.size / 2, (-p.size * 0.34) * flip, p.size, p.size * 0.68 * flip)
        }
        ctx.restore()
      }

      ctx.restore()

      if (pendingOrAlive > 0 && elapsed < totalDuration) {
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
  }, [fireKey, enabled, tier])

  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />
}
