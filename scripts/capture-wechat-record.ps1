param(
  [ValidateSet('transfer')]
  [string]$Mode = 'transfer',
  [string]$InboxDir = '',
  [ValidateSet('auto', 'latest', 'record')]
  [string]$Selection = 'auto',
  [string]$TargetKeyword = $env:CANTOR_WECHAT_TARGET_KEYWORD,
  [int]$RecentCount = 6,
  [int]$RecentFileMinutes = 20,
  [int]$MaxPages = 40,
  [int]$MaxScreenshots = 8,
  [int]$MaxNestedDepth = 4,
  [int]$MaxNestedCards = 3,
  [switch]$CaptureScreenshots,
  [switch]$KeepRecordWindowOpen,
  [int]$SkipIfUserActiveSec = 0,
  [ValidateRange(0,20)]
  [int]$RecordIndex = 0,
  [switch]$CheckStartup
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
if ($RecordIndex -and ($Selection -ne 'record' -or $TargetKeyword -or $SkipIfUserActiveSec)) {
  throw '仅支持在手动合并记录模式按序号核对，不可同时指定关键词。'
}

function Emit-Progress {
  param([int]$Pct, [string]$Label)
  $clamped = [Math]::Max(0, [Math]::Min(100, $Pct))
  $json = ([ordered]@{ pct = $clamped; label = $Label } | ConvertTo-Json -Compress)
  [Console]::Out.WriteLine("@@PROGRESS@@ $json")
  [Console]::Out.Flush()
}

Emit-Progress -Pct 7 -Label '正在加载微信采集组件…'
$RecentCount = [Math]::Max(1, [Math]::Min(20, $RecentCount))
$RecentFileMinutes = [Math]::Max(1, [Math]::Min(180, $RecentFileMinutes))
$MaxPages = [Math]::Max(1, [Math]::Min(64, $MaxPages))
$MaxScreenshots = [Math]::Max(0, [Math]::Min(8, $MaxScreenshots))

function Start-WeChatVisualWorker {
  $visualScript = Join-Path $PSScriptRoot 'capture-wechat-visual.py'
  if (-not (Test-Path -LiteralPath $visualScript)) { return $null }
  $pyCmd = Get-Command python -ErrorAction SilentlyContinue
  if ($null -eq $pyCmd) { $pyCmd = Get-Command python3 -ErrorAction SilentlyContinue }
  if ($null -eq $pyCmd) { return $null }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $pyCmd.Source
  $argList = New-Object System.Collections.Generic.List[string]
  $argList.Add('-u')
  $argList.Add('-X')
  $argList.Add('utf8')
  $argList.Add('"' + $visualScript.Replace('"', '\"') + '"')
  $argList.Add('--await-host')
  if ($SkipIfUserActiveSec -le 0 -and $Selection -ne 'auto' -and -not $RecordIndex) {
    $argList.Add('--manual-focus')
  }
  $argList.Add('--selection')
  $argList.Add($Selection)
  if ($RecordIndex) {
    $argList.Add('--record-index')
    $argList.Add([string]$RecordIndex)
  }
  $argList.Add('--recent-count')
  $argList.Add([string]$RecentCount)
  $argList.Add('--max-pages')
  $argList.Add([string]$MaxPages)
  $argList.Add('--max-screenshots')
  $argList.Add([string]$MaxScreenshots)
  $argList.Add('--max-nested-depth')
  $argList.Add([string]$MaxNestedDepth)
  $argList.Add('--max-nested-cards')
  $argList.Add([string]$MaxNestedCards)
  if (-not [string]::IsNullOrWhiteSpace($InboxDir)) {
    $argList.Add('--inbox-dir')
    $argList.Add('"' + $InboxDir.Replace('"', '\"') + '"')
  }
  if ($CaptureScreenshots) { $argList.Add('--capture-screenshots') }
  if ($KeepRecordWindowOpen) { $argList.Add('--keep-record-window-open') }
  $psi.Arguments = ($argList -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $psi.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)
  if (-not [string]::IsNullOrWhiteSpace($TargetKeyword)) {
    $psi.EnvironmentVariables['CANTOR_WECHAT_TARGET_KEYWORD'] = $TargetKeyword
  }

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  try {
    if (-not $proc.Start()) { $proc.Dispose(); return $null }
    $errTask = $proc.StandardError.ReadToEndAsync()

    return [pscustomobject]@{ Process = $proc; Errors = $errTask }
  } catch {
    try { if (-not $proc.HasExited) { $proc.Kill() } } catch {}
    $proc.Dispose()
    return $null
  }
}

function Stop-WeChatVisualWorker {
  param($Worker)
  if ($null -eq $Worker) { return }
  try { $Worker.Process.StandardInput.Close() } catch {}
  try { if (-not $Worker.Process.HasExited) { $Worker.Process.Kill() } } catch {}
  $Worker.Process.Dispose()
}

# Only warm a one-shot worker on manual Weixin requests. No screen or
# clipboard work can start until Invoke-WeChatVisualFallback opens the gate.
$script:PendingVisual = $null
if (-not $CheckStartup -and $SkipIfUserActiveSec -le 0 -and
    [System.Diagnostics.Process]::GetProcessesByName('Weixin').Length -gt 0) {
  try { $script:PendingVisual = Start-WeChatVisualWorker } catch {}
}
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class WxNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO {
    public uint cbSize;
    public uint dwTime;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  public const int SW_RESTORE = 9;
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP = 0x0004;
  public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  public const uint MOUSEEVENTF_WHEEL = 0x0800;
  public const uint PW_RENDERFULLCONTENT = 0x00000002;
  public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;

  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int value);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool CloseDesktop(IntPtr hDesktop);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void TryInitDpi() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch {}
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-3))) return; } catch {}
    try { if (SetProcessDpiAwareness(2) == 0) return; } catch {}
    try { SetProcessDPIAware(); } catch {}
  }

  public static RECT GetPhysicalWindowRect(IntPtr hWnd) {
    RECT r;
    if (DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) == 0 && (r.Right - r.Left) > 80 && (r.Bottom - r.Top) > 80) {
      return r;
    }
    GetWindowRect(hWnd, out r);
    return r;
  }

  public static bool IsDesktopLocked() {
    IntPtr h = OpenInputDesktop(0, false, 0x0001);
    if (h == IntPtr.Zero) return true;
    CloseDesktop(h);
    return false;
  }

  public static double GetIdleSeconds() {
    LASTINPUTINFO info = new LASTINPUTINFO();
    info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref info)) return 9999;
    uint elapsed = unchecked((uint)Environment.TickCount - info.dwTime);
    return elapsed / 1000.0;
  }

  public static void ForceForeground(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return;
    uint fgPid;
    uint fgTid = GetWindowThreadProcessId(fg, out fgPid);
    uint curTid = GetCurrentThreadId();
    bool attached = false;
    try {
      if (fgTid != 0 && fgTid != curTid) {
        attached = AttachThreadInput(curTid, fgTid, true);
      }
      BringWindowToTop(hWnd);
      SetForegroundWindow(hWnd);
    } finally {
      if (attached) AttachThreadInput(curTid, fgTid, false);
    }
  }

  public static void ClickAt(int x, int y, bool doubleClick) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(55);
    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
    if (doubleClick) {
      System.Threading.Thread.Sleep(70);
      mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
      mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
    }
  }

  public static void RightClickAt(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(55);
    mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0, UIntPtr.Zero);
    mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
  }

  public static void PressEscape() {
    const byte VK_ESCAPE = 0x1B;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_ESCAPE, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(VK_ESCAPE, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void WheelScrollAt(int x, int y, int delta, int steps) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(40);
    for (int i = 0; i < steps; i++) {
      mouse_event(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
      System.Threading.Thread.Sleep(45);
    }
  }

  public static void PressCtrlCombo(byte vk) {
    const byte VK_CONTROL = 0x11;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@

[WxNative]::TryInitDpi()

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$result = [ordered]@{
  ok = $false
  skipped = $false
  skipReason = ''
  mode = $Mode
  selection = $Selection
  incomplete = $false
  uiUnavailable = $false
  sourceWindow = ''
  recordTitle = ''
  isMergedRecord = $false
  text = ''
  files = @()
  warning = ''
}

if ($TargetKeyword.Trim()) { $result.targetMatched = $false }

$capturedFiles = New-Object System.Collections.Generic.List[object]
$seenPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

$script:RunTimer = [System.Diagnostics.Stopwatch]::StartNew()
$script:TotalShotCount = 0
$script:NestedOpenedCount = 0
$script:AutoDownloadCount = 0
$script:DirectFiles = $env:CANTOR_WECHAT_DIRECT_FILES -eq '1'
$script:MaxAutoDownloads = if ($script:DirectFiles) { [int]::MaxValue } else { 10 }
$script:AutoDownloadDeadlineSec = 480
$script:CopyMediaCount = 0
$script:MaxCopiedMedia = if ($script:DirectFiles) { [int]::MaxValue } else { 12 }
$script:UnverifiedCards = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:CopyMediaDeadlineSec = 520
$script:CopiedImgSeq = 0
$script:AttemptedDownloadKeys = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:CopiedCardKeys = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:SeenContentHashes = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:CopiedFileNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:PendingDownloadNames = New-Object System.Collections.Generic.List[string]
$script:SkippedLargeFiles = New-Object System.Collections.Generic.List[string]

function Get-WeChatProcesses {
  return @(Get-Process -Name 'Weixin', 'WeChat' -ErrorAction SilentlyContinue)
}

function Get-WeChatTopWindows {
  $procs = Get-WeChatProcesses
  if ($procs.Count -eq 0) { return @() }
  $pidSet = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($pr in $procs) { [void]$pidSet.Add([int]$pr.Id) }

  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $winCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)
  $out = New-Object System.Collections.Generic.List[object]

  for ($i = 0; $i -lt $windows.Count; $i++) {
    $w = $windows.Item($i)
    try {
      $wpid = [int]$w.Current.ProcessId
      if (-not $pidSet.Contains($wpid)) { continue }
      $hwnd = [IntPtr]$w.Current.NativeWindowHandle
      if ($hwnd -eq [IntPtr]::Zero) { continue }
      if (-not [WxNative]::IsWindowVisible($hwnd) -and -not [WxNative]::IsIconic($hwnd)) { continue }
      $rect = $w.Current.BoundingRectangle
      if (-not [WxNative]::IsIconic($hwnd) -and ($rect.Width -lt 180 -or $rect.Height -lt 180)) { continue }
      $title = [string]$w.Current.Name
      $cls = [string]$w.Current.ClassName
      $out.Add([pscustomobject]@{
        Element = $w
        Hwnd = $hwnd
        HwndInt = $hwnd.ToInt64()
        Pid = $wpid
        Title = if ($title) { $title } else { '微信窗口' }
        ClassName = $cls
        Rect = $rect
      }) | Out-Null
    } catch {}
  }
  return $out.ToArray()
}

function Get-WeChatMainWindows {
  # Query the known processes first. Asking every desktop application for
  # accessibility data can block behind an unrelated, unresponsive window.
  $found = [System.Collections.Generic.List[object]]::new()
  foreach ($name in 'Weixin', 'WeChat') {
    foreach ($proc in [System.Diagnostics.Process]::GetProcessesByName($name)) {
      try {
        $hwnd = $proc.MainWindowHandle
        if ($hwnd -eq [IntPtr]::Zero -or
            (-not [WxNative]::IsWindowVisible($hwnd) -and -not [WxNative]::IsIconic($hwnd))) { continue }
        $el = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        $info = $el.Current
        if ($info.ProcessId -ne $proc.Id -or $info.Name -notin @('微信','Weixin','WeChat')) { continue }
        $found.Add([pscustomobject]@{
          Element=$el; Hwnd=$hwnd; HwndInt=$hwnd.ToInt64(); Pid=$proc.Id
          Title=$info.Name; ClassName=$info.ClassName; Rect=$info.BoundingRectangle
        })
      } catch {
        # The process may have exited between enumeration and the lookup.
      } finally {
        $proc.Dispose()
      }
    }
  }
  if ($found.Count) { return $found.ToArray() }
  return Get-WeChatTopWindows
}

function Ensure-WeChatMainWindow {
  $wins = Get-WeChatMainWindows
  $pickMain = {
    param($list)
    if (-not $list -or $list.Count -eq 0) { return $null }
    $main = $list | Where-Object {
      $_.ClassName -match 'WeChatMainWndForPC|WeixinMainWndForPC|MainWindow' -or
      $_.Title -in @('微信', 'Weixin', 'WeChat')
    } | Sort-Object { $_.Rect.Width * $_.Rect.Height } -Descending | Select-Object -First 1
    return $main
  }

  # A Qt window hidden to the tray does not appear in UIA. Starting
  # Weixin.exe here can open a second account's sign-in screen. Leave
  # discovery of an existing hidden renderer to the visual capture.
  $found = & $pickMain $wins
  if ($null -eq $found) { return $null }
  if ([WxNative]::GetForegroundWindow() -ne $found.Hwnd) {
    [WxNative]::ForceForeground($found.Hwnd)
    Start-Sleep -Milliseconds 320
  }
  $refreshed = Get-WeChatMainWindows | Where-Object { $_.HwndInt -eq $found.HwndInt } | Select-Object -First 1
  if ($refreshed) { return $refreshed }
  return $found
}

# 某些微信版本只向系统暴露一个空白渲染窗格。此时没有可验证的目标，
# 不尝试键盘搜索或从任意位置读取文字，交给调用端决定是否有其他可用方式。
function Test-WeChatControlTree {
  param($RootWindow)
  $conditions = foreach ($type in 'List','ListItem','DataGrid','DataItem','Edit','Text','Document') {
    New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::$type)
  }
  $cond = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]$conditions)
  for ($attempt = 0; $attempt -lt 4; $attempt++) {
    if ($attempt) { Start-Sleep -Milliseconds 240 }
    if ($null -ne $RootWindow.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)) { return $true }
  }
  return $false
}

# A native desktop call can block even when the window still answers other
# messages. ReadLine() would never reach WaitForExit() in that case. Measure
# the whole navigation phase, not a fresh timeout on every progress event.
function Read-WeChatVisualResult {
  param($Process, [int]$LocateMs = 18000, [int]$QuietMs = 90000)
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $deadline = $LocateMs
  $ready = $false
  $lastJson = $null
  while ($true) {
    $pending = $Process.StandardOutput.ReadLineAsync()
    $remaining = [int]($deadline - $clock.ElapsedMilliseconds)
    if ($remaining -le 0 -or -not $pending.Wait($remaining)) {
      $reason = if ($ready) { '微信长时间未返回抓取进度，已停止操作，原草稿已保留。' }
                else { '微信未及时切到文件传输助手，已停止等待。请确认电脑已解锁后重试，原草稿已保留。' }
      return ([ordered]@{ ok = $false; incomplete = $true; selection = $Selection; warning = $reason } | ConvertTo-Json -Compress)
    }
    $line = $pending.Result
    if ($null -eq $line) { break }
    $trim = $line.Trim()
    if ($trim.StartsWith('@@PROGRESS@@ ')) {
      $eventData = $trim.Substring('@@PROGRESS@@ '.Length) | ConvertFrom-Json
      if ($eventData.stage -eq 'ready' -or $eventData.pct -ge 34) { $ready = $true }
      if ($ready) { $deadline = $clock.ElapsedMilliseconds + $QuietMs }
      [Console]::Out.WriteLine($trim)
      [Console]::Out.Flush()
    } elseif ($trim.StartsWith('{') -and $trim.EndsWith('}')) {
      $lastJson = $trim
      $deadline = $clock.ElapsedMilliseconds + 3000
    }
  }
  if ($Process.WaitForExit(2000) -and $Process.ExitCode -eq 0 -and $lastJson) {
    return $lastJson
  }
  return $null
}

function Invoke-WeChatVisualFallback {
  $worker = $script:PendingVisual
  $script:PendingVisual = $null
  if ($null -eq $worker) { $worker = Start-WeChatVisualWorker }
  if ($null -eq $worker) { return $null }
  $proc = $worker.Process
  try {
    if ([WxNative]::IsDesktopLocked()) { return $null }
    $proc.StandardInput.WriteLine('CAPTURE')
    $proc.StandardInput.Close()
    return Read-WeChatVisualResult $proc
  } catch {
    return $null
  } finally {
    Stop-WeChatVisualWorker $worker
  }
}

# UI Automation is optional on Qt clients. Do not pay the cost of loading
# the tree and attachment readers until we know that a tree exists.
if ($CheckStartup) {
  [Console]::Out.WriteLine('CANTOR_WECHAT_READY')
  exit 0
}
if ([WxNative]::IsDesktopLocked()) {
  Stop-WeChatVisualWorker $script:PendingVisual
  $result.warning = '实验室电脑当前处于锁屏状态，Windows 已暂停界面自动化。请解锁电脑后再试（消息仍安全保留在微信文件传输助手里）。'
  $result | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

if ($SkipIfUserActiveSec -gt 0) {
  $idleSec = [WxNative]::GetIdleSeconds()
  if ($idleSec -lt $SkipIfUserActiveSec) {
    $result.ok = $true
    $result.skipped = $true
    $result.skipReason = "user_active_$([int]$idleSec)s"
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
}

$prevFg = [WxNative]::GetForegroundWindow()
$openedRecordWin = $null
$mainWin = $null
try {
  Emit-Progress -Pct 12 -Label '正在定位电脑微信窗口…'
  $mainWin = Ensure-WeChatMainWindow
  if ($null -eq $mainWin) {
    if (@(Get-WeChatProcesses).Count -gt 0) {
      Emit-Progress -Pct 25 -Label '正在检查电脑微信是否已收进托盘…'
      $visualJson = Invoke-WeChatVisualFallback
      if ($null -ne $visualJson) {
        Write-Output $visualJson
        exit 0
      }
    }
    $result.warning = '未检测到运行中的电脑微信（Weixin / WeChat），请先在实验室电脑登录微信桌面端。'
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }

  Emit-Progress -Pct 24 -Label '正在定位「文件传输助手」…'
  $msgList = $null
  if (-not $RecordIndex -and (Test-WeChatControlTree $mainWin.Element)) {
    . (Join-Path $PSScriptRoot 'wechat-record-uia.ps1')
    Emit-Progress -Pct 25 -Label '正在核对微信会话…'
    $msgList = Select-FileTransferChat -MainWin $mainWin
  } else {
    $result.uiUnavailable = $true
  }
  if (-not $msgList) {
    # A partially populated Qt tree (for example, a search field on another
    # tab) is not evidence that its message list is accessible.
    if ($result.uiUnavailable -or $mainWin.ClassName -match '^Qt\d+QWindowIcon$') {
      Emit-Progress -Pct 25 -Label '正在启动微信画面识别…'
      $visualJson = Invoke-WeChatVisualFallback
      if ($null -ne $visualJson) {
        Write-Output $visualJson
        exit 0
      }
    }
    $result.warning = if ($result.uiUnavailable) {
      '电脑微信只提供了空的窗口，暂时无法定位文件传输助手。请恢复微信主窗口并等消息载入后再试。'
    } else {
      '未能确认文件传输助手的消息列表。请在电脑微信打开文件传输助手后再试。'
    }
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }

  Stop-WeChatVisualWorker $script:PendingVisual
  $script:PendingVisual = $null
  . (Join-Path $PSScriptRoot 'wechat-record-media.ps1')
  Emit-Progress -Pct 35 -Label '正在读取「文件传输助手」最新消息…'
  # Reuse the confirmed control, never the message contents. Reacquire a stale handle.
  $verifiedList = Test-FileTransferChat $mainWin $msgList
  if (-not $verifiedList) {
    $msgList = Find-MessageListControl -RootWindow $mainWin.Element -MinLeftRatio 0.25
    $verifiedList = $null -ne $msgList -and (Test-FileTransferChat $mainWin $msgList)
  }
  if (-not $verifiedList) {
    $result.warning = '无法确认文件传输助手的消息列表，未读取聊天区。请先在电脑微信打开文件传输助手再试。'
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
  if (-not (Move-TransferToBottom $mainWin $msgList) -or -not (Test-FileTransferChat $mainWin $msgList)) {
    $result.warning = '未能确认文件传输助手已到消息底部。请在电脑微信滚到最后一条再试。'
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
  $items = @(Get-DirectListItems -ListEl $msgList)
  for ($retry = 0; $retry -lt 34 -and (Test-WeChatLoadingRows $items); $retry++) {
    Start-Sleep -Milliseconds 220
    if (-not (Test-FileTransferChat $mainWin $msgList)) { $items = @(); break }
    $items = @(Get-DirectListItems -ListEl $msgList)
  }
  if (Test-WeChatLoadingRows $items) {
    Set-CaptureIncomplete '最新消息尚未加载完成，未改为抓取上一条。'
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
  $batchEntries = @(Select-TransferMessages $items $RecentCount $Selection $TargetKeyword)
  if (-not $batchEntries.Count) {
    $result.warning = if ($TargetKeyword.Trim()) {
      '最近的可见消息中没有匹配项。请检查标题或关键词，或重新转发目标记录。'
    } elseif ($Selection -eq 'record') {
      '最近的可见消息中没有合并聊天记录。请在手机微信合并转发到文件传输助手，等电脑同步后再试。'
    } else {
      '文件传输助手没有可读取的消息。请先从手机微信转发，等电脑同步后再试。'
    }
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
  if ($TargetKeyword.Trim()) { $result.targetMatched = $true }
  $recordCard = if ($batchEntries[-1].IsMerged) { $batchEntries[-1].Item } else { $null }

  if ($null -ne $recordCard) {
    Emit-Progress -Pct 44 -Label '检测到合并转发聊天记录，正在展开…'
    $openedRecordWin = Open-SelectedRecord $mainWin $recordCard $msgList -Transfer
    if ($null -ne $openedRecordWin) {
      $result.isMergedRecord = $true
      $result.recordTitle = $openedRecordWin.Title
      $result.sourceWindow = "文件传输助手 · $($openedRecordWin.Title)"
      $recText = Capture-RecordWindowAllPages -RecWin $openedRecordWin
      if ($recText.Length -gt 0) {
        $result.text = $recText
        $result.ok = $true
      } else {
        Set-CaptureIncomplete '目标记录没有可读取的正文。请等聊天记录加载完成后重试。'
      }
      if ($script:SkippedLargeFiles.Count -gt 0) {
        $largeHint = "以下附件超过单文件 45 MB 上限，已跳过自动下载：$($script:SkippedLargeFiles -join '、')。"
        $result.warning = if ($result.warning) { "$($result.warning) $largeHint" } else { $largeHint }
      }
      $stillPending = @($script:PendingDownloadNames | Where-Object { -not $script:CopiedFileNames.Contains($_) } | Select-Object -Unique)
      if ($stillPending.Count -gt 0) {
        $pendHint = "已触发电脑微信下载，但以下文件仍在传输中或暂未落盘，请稍等几秒后重试导入：$($stillPending -join '、')。"
        $result.warning = if ($result.warning) { "$($result.warning) $pendHint" } else { $pendHint }
      } elseif (($result.text -match '\[文件\]|(?m)^文件$|(?m)^未下载\b') -and ($capturedFiles | Where-Object { $_.kind -eq 'file' }).Count -eq 0) {
        $hint = '记录中提及了文件附件，但电脑微信接收目录暂未找到对应原件（建议在电脑微信「设置 → 文件管理」开启自动下载文件）。'
        $result.warning = if ($result.warning) { "$($result.warning) $hint" } else { $hint }
      }
    } else {
      Set-CaptureIncomplete '未打开所选合并记录，未使用卡片摘要。请关闭已有聊天记录窗口并让目标卡片完整可见后重试。'
    }
  } else {
    $chunks = New-Object System.Collections.Generic.List[string]
    foreach ($be in $batchEntries) {
      $chunks.Add($be.Text) | Out-Null
    }
    $joined = ($chunks -join "`n`n").Trim()
    $result.sourceWindow = '文件传输助手'
    $result.text = $joined
    $result.ok = ($joined.Length -gt 0)
    $hasTransferMedia = ($joined -match '\[(?:图片|视频|链接|小程序)\]') -or
                        ($joined -match '(?m)^(?:图片|视频|链接|小程序)(?:\s+\d{4}年|\s*\d{1,2}:\d{2}|\s+(?:未)?下载|\s*$)')
    if ($CaptureScreenshots -and $hasTransferMedia) {
      $shotTs = (Get-Date).ToString('HHmmss')
      $mlr = $msgList.Current.BoundingRectangle
      $clip = [pscustomobject]@{
        Top = [Math]::Max($mlr.Top, $batchEntries[0].Item.Rect.Top)
        Bottom = [Math]::Min($mlr.Bottom, $batchEntries[-1].Item.Rect.Bottom)
        Left = $mlr.Left
        Right = $mlr.Right
      }
      [void](Save-WindowScreenshot -Hwnd $mainWin.Hwnd -FileName "wechat-transfer-$shotTs.png" -ClipRect $clip)
    }
    $mainRect = [WxNative]::GetPhysicalWindowRect($mainWin.Hwnd)
    $listClipRect = $mainRect
    try {
      $mlr = $msgList.Current.BoundingRectangle
      if (-not $mlr.IsEmpty -and -not [double]::IsInfinity($mlr.Bottom) -and $mlr.Width -gt 80 -and $mlr.Height -gt 80) {
        $listClipRect = [pscustomobject]@{
          Left = [Math]::Max($mainRect.Left, [int]$mlr.Left)
          Top = $mainRect.Top
          Right = [Math]::Min($mainRect.Right, [int]$mlr.Right)
          Bottom = [Math]::Min($mainRect.Bottom, [int]$mlr.Bottom)
        }
      }
    } catch {}
    if ($joined -match '未下载|(?:^|\s)视频\s*(?:未)?下载|\[视频\].*下载') {
      Try-DownloadMissingFileCards -HostWin $mainWin -ListEl $msgList -WinRect $listClipRect -SelectedRows $batchEntries -RightAligned
    }
    # A pure text selection cannot be a media card. File, image and video
    # candidates still get a fresh UIA read after any download or scroll.
    if ($hasTransferMedia -or $joined -match '文件|视频|图片|[.]') {
      Try-CopyVisibleMediaCards -HostWin $mainWin -ListEl $msgList -WinRect $listClipRect -SelectedRows $batchEntries -RightAligned
    }
    if ($script:SkippedLargeFiles.Count -gt 0) {
      $largeHint = "以下附件超过单文件 45 MB 上限，已跳过自动下载：$($script:SkippedLargeFiles -join '、')。"
      $result.warning = if ($result.warning) { "$($result.warning) $largeHint" } else { $largeHint }
    }
    $stillPending = @($script:PendingDownloadNames | Where-Object { -not $script:CopiedFileNames.Contains($_) } | Select-Object -Unique)
    if ($stillPending.Count -gt 0) {
      $pendHint = "已触发电脑微信下载，但以下文件仍在传输中或暂未落盘，请稍等几秒后重试导入：$($stillPending -join '、')。"
      $result.warning = if ($result.warning) { "$($result.warning) $pendHint" } else { $pendHint }
    }
  }

  if ($result.text -match '(?m)^\s*(?:图片|\[图片\])(?:\s|$)' -and
      -not @($capturedFiles | Where-Object { $_.kind -eq 'file' -and $_.name -match '\.(?:png|jpe?g|webp|bmp|gif|heic)$' }).Count) {
    Set-CaptureIncomplete '记录中有图片未取得原图，请核对后单独转发原件。'
  }
  if ($script:UnverifiedCards.Count -gt 0) {
    Set-CaptureIncomplete '有图片、视频或文件未能核实原件，请等待微信加载后重试。'
  }
  if (-not $script:DirectFiles -and $capturedFiles.Count -gt 10) {
    $result.warning = ($result.warning + " 附件上限为 10 件，另有 $($capturedFiles.Count - 10) 件未载入。").Trim()
  }
  if ($stillPending.Count -gt 0 -or $script:SkippedLargeFiles.Count -gt 0) {
    Set-CaptureIncomplete '有附件尚未收齐，未替换原内容。'
  }
  if (-not $script:DirectFiles -and @($capturedFiles | Where-Object { $_.kind -eq 'file' }).Count -gt 10) {
    Set-CaptureIncomplete '原件超过单批 10 件，请分批转发。'
  }
  $result.files = @(Get-PrioritizedCapturedFiles -Limit $script:MaxAutoDownloads)
  if ($result.incomplete) { $result.ok = $false } elseif ($result.files.Count -gt 0) { $result.ok = $true }
} finally {
  Stop-WeChatVisualWorker $script:PendingVisual
  if ($null -ne $openedRecordWin -and -not $KeepRecordWindowOpen) {
    Close-WeChatPopupWindow -Win $openedRecordWin
  }
  if ($prevFg -ne [IntPtr]::Zero -and $null -ne $mainWin -and $prevFg -ne $mainWin.Hwnd) {
    Start-Sleep -Milliseconds 120
    try {
      if ([WxNative]::GetForegroundWindow() -eq $mainWin.Hwnd) {
        [WxNative]::SetForegroundWindow($prevFg) | Out-Null
      }
    } catch {}
  }
}

$result | ConvertTo-Json -Depth 4 -Compress
