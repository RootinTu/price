param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'goto', 'next', 'previous', 'stop', 'status')][string]$Action,
  [Parameter(Mandatory = $true)][string]$Source,
  [int]$Page = 1,
  [int]$RangeStart = 0,
  [int]$RangeEnd = 0
)

$ErrorActionPreference = 'Stop'
$powerPoint = $null
$presentation = $null
$show = $null
$script:comMode = 'none'
$appLabel = 'unknown'
$script:skippedSettings = @()

# 诊断日志：桌面端设置了 LUCKY_NIGHT_DATA_DIR，子进程会继承。
# 现场机器再出「属性不存在」这类无法复现的问题时，这里有据可查。
function Write-ControlLog([hashtable]$payload) {
  try {
    $dir = $env:LUCKY_NIGHT_DATA_DIR
    if ($dir) {
      $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + ($payload | ConvertTo-Json -Compress)
      Add-Content -LiteralPath (Join-Path $dir 'pptx-control.log') -Value $line -Encoding UTF8
    }
  } catch { }
}

# PowerPoint.Application 这个 ProgID 在不同机器上可能解析到不同实现
# （正版 MS Office、WPS 兼容层），SlideShowSettings 的可选属性不保证齐全。
# 2026-10-08 现场 bug：$settings.ShowType = 1 抛 PropertyNotFound，放映起不来。
# 缺哪个属性就跳过哪个，别让一个可选属性拦住整场放映。
function Set-ShowSetting($settings, [string]$Name, $Value) {
  try { $settings.$Name = $Value } catch {
    $script:skippedSettings += $Name
  }
}

# 各字段独立容错：个别实现缺 GetClickIndex/GetClickCount 时，
# 其余字段照常返回，放映状态不至于整体误报成「没在放映」。
function Get-ShowStatus($show) {
  $slide = 0
  $count = 0
  $clickIndex = 0
  $clickCount = 0
  try { $slide = [int]$show.View.Slide.SlideIndex } catch { }
  try { $count = [int]$show.Presentation.Slides.Count } catch { }
  try { $clickIndex = [Math]::Max(0, [int]$show.View.GetClickIndex()) } catch { }
  try { $clickCount = [Math]::Max(0, [int]$show.View.GetClickCount()) } catch { }
  return @{
    running = $true
    slide = $slide
    count = $count
    clickIndex = $clickIndex
    clickCount = $clickCount
  }
}

# 根因修复（2026-10-08）：本功能每次点击都新起一个 powershell 进程连 COM，
# 管理端轮询 + 连续操作会造成多进程并发。实测并发时 GetActiveObject 可能
# 抓到 ROT 里注册/注销中的半初始化实例——连 Name/Version 都读为空串
# （诊断日志 app=" " 那条），对它赋值 SlideShowSettings 任意属性就是
# PropertyNotFound，也就是原始 bug。这里做健康门禁：抓到实例先读 Version，
# 读不出来就松手重试；顺带吸收 PowerPoint 忙时「呼叫被拒绝」的抖动。
function Resolve-PowerPoint([bool]$allowLaunch) {
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    $app = $null
    $viaGetActive = $false
    try {
      $app = [Runtime.InteropServices.Marshal]::GetActiveObject('PowerPoint.Application')
      $viaGetActive = $true
    } catch { }
    if (-not $app -and $allowLaunch) {
      try { $app = New-Object -ComObject PowerPoint.Application } catch { }
    }
    if ($app) {
      $version = $null
      try { $version = [string]$app.Version } catch { $version = $null }
      if ($version) {
        if ($viaGetActive) { $script:comMode = 'getactive#' + $attempt }
        else { $script:comMode = 'new#' + $attempt }
        return $app
      }
      try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { }
    }
    # 非启动动作且 ROT 里压根没有条目：等一轮确认不是注册窗口期，然后就放弃，
    # 保持「没在放映 = 快速返回」的语义，不给轮询拖后腿。
    if (-not $app -and -not $allowLaunch -and $attempt -ge 2) { return $null }
    Start-Sleep -Milliseconds 350
  }
  return $null
}

try {
  $powerPoint = Resolve-PowerPoint ($Action -eq 'start')
  if (-not $powerPoint) {
    if ($Action -eq 'start') {
      throw [InvalidOperationException]::new('PowerPoint COM unavailable')
    }
    @{ running = $false; slide = 0; count = 0 } | ConvertTo-Json -Compress
    exit 0
  }

  try { $appLabel = [string]$powerPoint.Name + ' ' + [string]$powerPoint.Version } catch { }

  for ($i = 1; $i -le $powerPoint.Presentations.Count; $i++) {
    $candidate = $powerPoint.Presentations.Item($i)
    if ([string]::Equals($candidate.FullName, $Source, [StringComparison]::OrdinalIgnoreCase)) {
      $presentation = $candidate
      break
    }
  }

  for ($i = 1; $i -le $powerPoint.SlideShowWindows.Count; $i++) {
    $candidate = $powerPoint.SlideShowWindows.Item($i)
    if ([string]::Equals($candidate.Presentation.FullName, $Source, [StringComparison]::OrdinalIgnoreCase)) {
      $show = $candidate
      break
    }
  }

  if ($Action -eq 'start') {
    if (-not $presentation) {
      # ReadOnly=-1, Untitled=0, WithWindow=0. 原文件仅作放映，不让用户误改。
      $presentation = $powerPoint.Presentations.Open($Source, -1, 0, 0)
    }
    $Page = [Math]::Max(1, [Math]::Min($Page, $presentation.Slides.Count))
    $first = if ($RangeStart -gt 0) { [Math]::Max(1, [Math]::Min($RangeStart, $Page)) } else { $Page }
    $last = if ($RangeEnd -gt 0) { [Math]::Max($Page, [Math]::Min($RangeEnd, $presentation.Slides.Count)) } else { $presentation.Slides.Count }
    if (-not $show) {
      $settings = $presentation.SlideShowSettings
      Set-ShowSetting $settings 'ShowType' 1            # ppShowTypeSpeaker
      Set-ShowSetting $settings 'ShowPresenterView' 0
      Set-ShowSetting $settings 'ShowWithAnimation' -1
      Set-ShowSetting $settings 'RangeType' 2           # ppShowSlideRange
      Set-ShowSetting $settings 'StartingSlide' $first
      Set-ShowSetting $settings 'EndingSlide' $last
      $show = $settings.Run()
      try {
        # 范围属性被跳过时放映会从第 1 页开始，兜底跳到目标页。
        if ([int]$show.View.Slide.SlideIndex -ne $Page) {
          $show.View.GotoSlide($Page, -1)
        }
      } catch { }
    } else {
      $show.View.GotoSlide($Page, -1)
      $show.Activate()
    }
  } elseif ($show) {
    switch ($Action) {
      'goto' {
        $Page = [Math]::Max(1, [Math]::Min($Page, $show.Presentation.Slides.Count))
        $show.View.GotoSlide($Page, -1)
        $show.Activate()
      }
      'next' {
        $advanced = $false
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          $clickCount = [int]$show.View.GetClickCount()
          if ($clickIndex -lt $clickCount) {
            $show.View.GotoClick([Math]::Max(1, $clickIndex + 1))
            $advanced = $true
          }
        } catch { }
        if (-not $advanced) { $show.View.Next() }
      }
      'previous' {
        $moved = $false
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          if ($clickIndex -gt 0) {
            $show.View.GotoClick($clickIndex - 1)
            $moved = $true
          }
        } catch { }
        if (-not $moved) { $show.View.Previous() }
      }
      'stop' {
        # 放映可能已经结束（现场有人按了 Esc），而 PowerPoint 会在最后一个演示文稿
        # 关闭后自退出——此时 COM 代理失效，任何调用都会抛 COMException。
        # 停放映是「尽力而为」，目标状态就是「没有放映」，不该报错。
        try { $show.View.Exit() } catch { }
        $show = $null
        if ($presentation) { try { $presentation.Close() } catch { }; $presentation = $null }
      }
    }
  }

  if ($show) {
    try {
      Get-ShowStatus $show | ConvertTo-Json -Compress
    } catch {
      @{ running = $false; slide = 0; count = 0 } | ConvertTo-Json -Compress
    }
  } else {
    @{ running = $false; slide = 0; count = 0 } | ConvertTo-Json -Compress
  }

  Write-ControlLog @{
    action = $Action; page = $Page; mode = $script:comMode; app = $appLabel
    skipped = $script:skippedSettings
  }
} catch {
  # PowerShell 5.1 把异常写进 stderr 时用系统 GBK 编码，Electron 按 UTF-8
  # 解码就是一屏乱码。这里把错误收敛成一行 ASCII JSON，由 api.js 提炼后展示。
  $reason = 'Unknown'
  $detail = ''
  try { $reason = $_.Exception.GetType().Name } catch { }
  try { $detail = [string]$_.Exception.FullyQualifiedErrorId } catch { }
  Write-ControlLog @{
    action = $Action; page = $Page; mode = $script:comMode; app = $appLabel
    skipped = $script:skippedSettings
    error = ($reason + ' ' + $detail)
  }
  @{ running = $false; slide = 0; count = 0; error = ('PPT_CONTROL_FAILED ' + $reason + ' ' + $detail) } | ConvertTo-Json -Compress
  exit 1
} finally {
  if ($show) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($show) } catch {} }
  if ($presentation) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($presentation) } catch {} }
  if ($powerPoint) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($powerPoint) } catch {} }
}
