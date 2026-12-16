(() => {
  const toastEl = document.getElementById('site-toast')
  let toastTimer = null

  function showToast(msg) {
    if (!toastEl) return
    toastEl.textContent = msg
    toastEl.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200)
  }

  async function copyText(text, okMsg) {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      showToast(okMsg)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      showToast(okMsg)
    }
  }

  function formatDate(iso) {
    if (!iso) return '刚刚'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return String(iso)
    return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '约 124 MB'
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  function bindCopyButtons() {
    const shaBtn = document.getElementById('copy-sha256')
    const psBtn = document.getElementById('copy-ps-cmd')

    shaBtn?.addEventListener('click', () => {
      const hash = shaBtn.getAttribute('data-sha256') || ''
      if (!hash || hash === '发布后自动生成') {
        showToast('当前尚未生成 SHA256 校验值')
        return
      }
      void copyText(hash, '已复制 SHA256 校验值')
    })

    psBtn?.addEventListener('click', () => {
      const installer = psBtn.getAttribute('data-installer') || ''
      const cmd = `Get-FileHash .\\${installer} -Algorithm SHA256`
      void copyText(cmd, '已复制 PowerShell 校验命令')
    })
  }

  /* 异步拉取最新 release.json，防止 CDN/浏览器缓存旧版本信息 */
  async function syncLatestRelease() {
    try {
      const res = await fetch(`./release.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (!data || !data.version) return

      const sizeText = formatSize(Number(data.size))
      const dateText = formatDate(data.releaseDate)
      const sha = String(data.sha256 || '')
      const shaShort = sha.length > 20 ? `${sha.slice(0, 12)}…${sha.slice(-8)}` : sha || '暂未提供'

      const map = {
        version: data.version,
        installerName: data.installerName || `LuckyNight-Setup-${data.version}.exe`,
        sizeText,
        releaseDateText: dateText,
        sha256: sha || '暂未提供',
        sha256Short: shaShort,
        releaseTitle: data.name || `v${data.version} 更新内容`,
        releaseNotes: data.notes || '暂无更新说明',
      }

      document.querySelectorAll('[data-field]').forEach((el) => {
        const key = el.getAttribute('data-field')
        if (key && map[key] !== undefined) el.textContent = map[key]
      })

      const downloadUrl = data.downloadUrl || `./updates/${map.installerName}`
      document.querySelectorAll('[data-download-primary]').forEach((el) => {
        el.setAttribute('href', downloadUrl)
      })
      if (data.githubReleaseUrl) {
        document.querySelectorAll('[data-download-github]').forEach((el) => {
          el.setAttribute('href', data.githubReleaseUrl)
        })
      }
      if (data.sha256Url) {
        document.querySelectorAll('[data-download-sha256]').forEach((el) => {
          el.setAttribute('href', data.sha256Url)
        })
      }

      const shaBtn = document.getElementById('copy-sha256')
      const psBtn = document.getElementById('copy-ps-cmd')
      const psCmd = document.getElementById('ps-verify-cmd')
      if (shaBtn && sha) shaBtn.setAttribute('data-sha256', sha)
      if (psBtn) psBtn.setAttribute('data-installer', map.installerName)
      if (psCmd) psCmd.textContent = `Get-FileHash .\\${map.installerName} -Algorithm SHA256`
    } catch {
      /* 静态预渲染内容已就绪，静默忽略 */
    }
  }

  /* 交互式大屏模拟抽一轮 + 轻量化鎏金礼花 */
  const DEMO_POOL = [
    ['林知夏', '产品设计部'], ['陈景行', '前端架构组'], ['周明远', '研发效能科'],
    ['苏清颜', '品牌市场部'], ['顾星河', '智能算法组'], ['许嘉禾', '数据平台部'],
    ['沈砚白', '运维安全组'], ['陆沉舟', '供应链管理'], ['姜南星', '客户成功部'],
    ['谢云舒', '财务合规科'], ['程予安', '硬件工程部'], ['白芷柔', '人力资源部'],
    ['江照野', '质量保障部'], ['温如玉', '商业分析组'], ['叶知秋', '视觉创意组'],
  ]

  function burstGoldConfetti() {
    const canvas = document.getElementById('fx-canvas')
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.floor(window.innerWidth * dpr)
    canvas.height = Math.floor(window.innerHeight * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const colors = ['#f6d58b', '#e29e3a', '#ff5b73', '#fff0c2', '#d72648']
    const cx = window.innerWidth * 0.72
    const cy = Math.min(340, window.innerHeight * 0.42)
    const particles = Array.from({ length: 46 }, () => {
      const angle = Math.random() * Math.PI * 2
      const speed = 3 + Math.random() * 7
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3.5,
        size: 4 + Math.random() * 5,
        color: colors[Math.floor(Math.random() * colors.length)],
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 0.28,
        life: 1,
      }
    })

    const tick = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
      let alive = 0
      for (const p of particles) {
        if (p.life <= 0) continue
        alive += 1
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.22
        p.vx *= 0.985
        p.rot += p.vrot
        p.life -= 0.022
        ctx.save()
        ctx.globalAlpha = Math.max(0, p.life)
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6)
        ctx.restore()
      }
      if (alive > 0) requestAnimationFrame(tick)
      else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
    }
    requestAnimationFrame(tick)
  }

  function setupDemoStage() {
    const btn = document.getElementById('demo-roll-btn')
    const box = document.getElementById('demo-winners')
    const hint = document.getElementById('demo-hint')
    if (!btn || !box) return

    let rolling = false
    const pickFive = () => {
      const copy = [...DEMO_POOL]
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[copy[i], copy[j]] = [copy[j], copy[i]]
      }
      return copy.slice(0, 5)
    }

    const render = (list, isRolling) => {
      box.innerHTML = list
        .map(([name, dept]) => `
          <div class="winner-card${isRolling ? ' rolling' : ''}">
            <div class="avatar">${name.slice(0, 1)}</div>
            <strong>${name}</strong>
            <span>${dept}</span>
          </div>`)
        .join('')
    }

    btn.addEventListener('click', () => {
      if (rolling) return
      rolling = true
      btn.disabled = true
      btn.textContent = '滚动中…'
      if (hint) hint.textContent = '正在密码学无偏滚动中…'
      let step = 0
      const timer = setInterval(() => {
        step += 1
        render(pickFive(), true)
        if (step >= 12) {
          clearInterval(timer)
          render(pickFive(), false)
          burstGoldConfetti()
          rolling = false
          btn.disabled = false
          btn.textContent = '✦ 再抽一轮'
          if (hint) hint.textContent = '揭晓完成 · 实际桌面端自动展开 100% 纯净全屏名单'
        }
      }, 65)
    })
  }

  bindCopyButtons()
  setupDemoStage()
  void syncLatestRelease()
})()
