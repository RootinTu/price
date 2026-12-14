param(
  [Parameter(Mandatory = $true)][ValidateSet('start', 'goto', 'next', 'previous', 'pause', 'stop', 'status')][string]$Action,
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

# 切到抽奖时把放映留在后台，保留同一文稿和窗口；自动切换不抢键盘焦点。
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
namespace LuckyNight {
  public static class PresentationWindow {
    private delegate bool EnumWindow(IntPtr handle, IntPtr param);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, StringBuilder text, int maximum);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr handle, StringBuilder text, int maximum);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr handle, uint command);
    [StructLayout(LayoutKind.Sequential)] private struct FlashInfo {
      public uint size; public IntPtr handle; public uint flags; public uint count; public uint timeout;
    }
    [DllImport("user32.dll")] private static extern bool FlashWindowEx(ref FlashInfo info);
    private static void StopAttention(IntPtr handle) {
      if (handle == IntPtr.Zero) return;
      var info = new FlashInfo { size = (uint)Marshal.SizeOf(typeof(FlashInfo)), handle = handle, flags = 0 };
      FlashWindowEx(ref info);
    }
    public static void Present(IntPtr handle, bool front) {
      if (handle == IntPtr.Zero) return;
      // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW
      const uint flags = 0x0053;
      SetWindowPos(handle, new IntPtr(front ? -1 : -2), 0, 0, 0, 0, flags);
      if (!front) SetWindowPos(handle, new IntPtr(1), 0, 0, 0, 0, flags); // HWND_BOTTOM
      StopAttention(handle);
      StopAttention(GetWindow(handle, 4)); // GW_OWNER: 清除本次放映给 PowerPoint 按钮留下的闪烁。
    }
    public static IntPtr Find(string name) {
      IntPtr found = IntPtr.Zero;
      string stem = System.IO.Path.GetFileNameWithoutExtension(name);
      EnumWindows(delegate(IntPtr handle, IntPtr param) {
        var windowClass = new StringBuilder(256);
        GetClassName(handle, windowClass, windowClass.Capacity);
        if (!windowClass.ToString().Equals("screenClass", StringComparison.OrdinalIgnoreCase)) return true;
        var title = new StringBuilder(2048);
        GetWindowText(handle, title, title.Capacity);
        if (title.ToString().IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0 &&
            title.ToString().IndexOf(stem, StringComparison.OrdinalIgnoreCase) < 0) return true;
        found = handle;
        return false;
      }, IntPtr.Zero);
      return found;
    }
  }
}
'@

function Get-ShowHandle($show) {
  # Microsoft PowerPoint 的 SlideShowWindow 并不保证暴露 HWND；用唯一资源文件名
  # 定位本放映的 screenClass 窗口，EnumWindows 也能找到已隐藏的窗口。
  try { if ($show.HWND) { return [IntPtr][long]$show.HWND } } catch { }
  return [LuckyNight.PresentationWindow]::Find([string]$show.Presentation.Name)
}

function Show-PresentationWindow($show) {
  try { $show.View.State = 1 } catch { } # ppSlideShowRunning
  [LuckyNight.PresentationWindow]::Present((Get-ShowHandle $show), $true)
}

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
  $visible = $true
  $windowHandle = 0
  $paused = $false
  try { $paused = [int]$show.View.State -eq 2 } catch { }
  try {
    $windowHandle = (Get-ShowHandle $show).ToInt64()
    if ($windowHandle -ne 0) { $visible = [LuckyNight.PresentationWindow]::IsWindowVisible([IntPtr]$windowHandle) }
  } catch { }
  try { $slide = [int]$show.View.Slide.SlideIndex } catch { }
  try { $count = [int]$show.Presentation.Slides.Count } catch { }
  try { $clickIndex = [Math]::Max(0, [int]$show.View.GetClickIndex()) } catch { }
  try { $clickCount = [Math]::Max(0, [int]$show.View.GetClickCount()) } catch { }
  return @{
    running = $visible -and -not $paused
    visible = $visible
    paused = $paused
    loaded = $true
    windowHandle = $windowHandle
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
    if (-not $show) {
      $settings = $presentation.SlideShowSettings
      Set-ShowSetting $settings 'ShowType' 1            # ppShowTypeSpeaker
      Set-ShowSetting $settings 'ShowPresenterView' 0
      Set-ShowSetting $settings 'ShowWithAnimation' -1
      # 一次载入整份文件，流程边界由播控台处理，不能把放映锁死在前一个环节的单页。
      Set-ShowSetting $settings 'RangeType' 1           # ppShowAll
      Set-ShowSetting $settings 'StartingSlide' 1
      Set-ShowSetting $settings 'EndingSlide' $presentation.Slides.Count
      Set-ShowSetting $settings 'AdvanceMode' 1         # ppSlideShowManualAdvance
      $show = $settings.Run()
      try {
        # 范围属性被跳过时放映会从第 1 页开始，兜底跳到目标页。
        if ([int]$show.View.Slide.SlideIndex -ne $Page) {
          $show.View.GotoSlide($Page, -1)
        }
      } catch { }
    } else {
      $show.View.GotoSlide($Page, -1)
    }
    Show-PresentationWindow $show
  } elseif ($Action -eq 'stop') {
    if ($show) { try { $show.View.Exit() } catch { }; $show = $null }
    # 只有明确结束/退出应用才关文稿，不能在每个环节切换时 Close。
    if ($presentation) { try { $presentation.Close() } catch { }; $presentation = $null }
  } elseif ($show) {
    switch ($Action) {
      'goto' {
        $Page = [Math]::Max(1, [Math]::Min($Page, $show.Presentation.Slides.Count))
        $show.View.GotoSlide($Page, -1)
        Show-PresentationWindow $show
      }
      'next' {
        $advanced = $false
        $beforeSlide = 0
        $totalSlides = 0
        try { $beforeSlide = [int]$show.View.Slide.SlideIndex } catch { }
        try { $totalSlides = [int]$show.Presentation.Slides.Count } catch { }
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          $clickCount = [int]$show.View.GetClickCount()
          if ($clickIndex -lt $clickCount) {
            $show.View.GotoClick([Math]::Max(1, $clickIndex + 1))
            $advanced = $true
          }
        } catch { }
        if (-not $advanced) {
          $show.View.Next()
          # PowerPoint 16.0 在 GotoSlide 后首次 Next() 可能只更新 CurrentShowPosition 而不切页，兜底精准切到下一页。
          $afterSlide = $beforeSlide
          try { $afterSlide = [int]$show.View.Slide.SlideIndex } catch { }
          if ($beforeSlide -gt 0 -and $afterSlide -eq $beforeSlide -and $beforeSlide -lt $totalSlides) {
            $show.View.GotoSlide($beforeSlide + 1, -1)
          }
        }
      }
      'previous' {
        $moved = $false
        $beforeSlide = 0
        try { $beforeSlide = [int]$show.View.Slide.SlideIndex } catch { }
        try {
          $clickIndex = [int]$show.View.GetClickIndex()
          if ($clickIndex -gt 0) {
            $show.View.GotoClick($clickIndex - 1)
            $moved = $true
          }
        } catch { }
        if (-not $moved) {
          $show.View.Previous()
          $afterSlide = $beforeSlide
          try { $afterSlide = [int]$show.View.Slide.SlideIndex } catch { }
          if ($beforeSlide -gt 1 -and $afterSlide -eq $beforeSlide) {
            $show.View.GotoSlide($beforeSlide - 1, -1)
          }
        }
      }
      'pause' {
        # 不 Exit、不 Close、不最小化：让抽奖大屏在前，PPT 放映暂停留在后台。
        try { $show.View.State = 2 } catch { } # ppSlideShowPaused
        [LuckyNight.PresentationWindow]::Present((Get-ShowHandle $show), $false)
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
    @{ running = $false; loaded = [bool]$presentation; slide = 0; count = 0 } | ConvertTo-Json -Compress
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
