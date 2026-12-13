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
  [int]$MaxNestedDepth = 2,
  [int]$MaxNestedCards = 3,
  [switch]$CaptureScreenshots,
  [switch]$KeepRecordWindowOpen,
  [int]$SkipIfUserActiveSec = 0
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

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

$RecentCount = [Math]::Max(1, [Math]::Min(20, $RecentCount))
$RecentFileMinutes = [Math]::Max(1, [Math]::Min(180, $RecentFileMinutes))
$MaxPages = [Math]::Max(1, [Math]::Min(64, $MaxPages))
$MaxScreenshots = [Math]::Max(0, [Math]::Min(8, $MaxScreenshots))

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
$script:MaxAutoDownloads = 3
$script:AutoDownloadDeadlineSec = 42
$script:CopyMediaCount = 0
$script:MaxCopiedMedia = 12
$script:CopyMediaDeadlineSec = 46
$script:CopiedImgSeq = 0
$script:AttemptedDownloadKeys = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:CopiedCardKeys = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:SeenContentHashes = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:CopiedFileNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:PendingDownloadNames = New-Object System.Collections.Generic.List[string]
$script:SkippedLargeFiles = New-Object System.Collections.Generic.List[string]

function Emit-Progress {
  param([int]$Pct, [string]$Label)
  $clamped = [Math]::Max(0, [Math]::Min(100, $Pct))
  $json = ([ordered]@{ pct = $clamped; label = $Label } | ConvertTo-Json -Compress)
  [Console]::Out.WriteLine("@@PROGRESS@@ $json")
  [Console]::Out.Flush()
}

function Close-WeChatPopupWindow {
  param($Win)
  if ($null -eq $Win) { return }
  try {
    $wp = $null
    if ($Win.Element.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$wp)) {
      $wp.Close()
      Start-Sleep -Milliseconds 160
      return
    }
  } catch {}
  try {
    [WxNative]::ForceForeground($Win.Hwnd)
    if ([WxNative]::GetForegroundWindow() -eq $Win.Hwnd) {
      [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    }
    Start-Sleep -Milliseconds 160
  } catch {}
}

function Ensure-InboxDir {
  if ([string]::IsNullOrWhiteSpace($InboxDir)) { return $false }
  if (-not (Test-Path -LiteralPath $InboxDir)) {
    New-Item -ItemType Directory -Force -Path $InboxDir | Out-Null
  }
  return $true
}

function Get-BytesSha256 {
  param([byte[]]$Bytes)
  if ($null -eq $Bytes -or $Bytes.Length -eq 0) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($Bytes)
    return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-FileSha256 {
  param([string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $fs = $null
  try {
    $fs = [System.IO.File]::OpenRead($Path)
    $hash = $sha.ComputeHash($fs)
    return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
  } catch {
    return ''
  } finally {
    if ($null -ne $fs) { $fs.Dispose() }
    $sha.Dispose()
  }
}

function Add-CapturedFile {
  param(
    [string]$Path,
    [string]$Kind = 'file',
    [string]$ContentHash = ''
  )
  if ([string]::IsNullOrWhiteSpace($Path)) { return }
  if ($capturedFiles.Count -ge 24) { return }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
  if (-not $seenPaths.Add($Path)) { return }
  $info = Get-Item -LiteralPath $Path
  if ($info.Length -le 0 -or $info.Length -gt 47185920) { return }
  if ($Kind -ne 'screenshot') {
    $h = if ($ContentHash) { $ContentHash } else { Get-FileSha256 -Path $info.FullName }
    if ($h -and -not $script:SeenContentHashes.Add($h)) { return }
    [void]$script:CopiedFileNames.Add($info.Name)
  }
  $capturedFiles.Add([ordered]@{
    path = $info.FullName
    name = $info.Name
    size = [int64]$info.Length
    kind = $Kind
  }) | Out-Null
}

function Get-PrioritizedCapturedFiles {
  param([int]$Limit = 10)
  if ($capturedFiles.Count -le 1) { return $capturedFiles.ToArray() }
  $indexed = New-Object System.Collections.Generic.List[object]
  for ($i = 0; $i -lt $capturedFiles.Count; $i++) {
    $cf = $capturedFiles[$i]
    $prio = if ($cf.kind -eq 'screenshot') {
      2
    } elseif ($cf.name -match '\.(?:png|jpe?g|webp|gif|bmp)$') {
      1
    } else {
      0
    }
    $indexed.Add([pscustomobject]@{ Prio = $prio; Idx = $i; Item = $cf }) | Out-Null
  }
  $picked = $indexed | Sort-Object Prio, Idx | Select-Object -First $Limit
  return @($picked | ForEach-Object { $_.Item })
}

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

function Ensure-WeChatMainWindow {
  $wins = Get-WeChatTopWindows
  $pickMain = {
    param($list)
    if (-not $list -or $list.Count -eq 0) { return $null }
    $main = $list | Where-Object {
      $_.ClassName -match 'WeChatMainWndForPC|WeixinMainWndForPC|MainWindow' -or
      $_.Title -in @('微信', 'Weixin', 'WeChat')
    } | Sort-Object { $_.Rect.Width * $_.Rect.Height } -Descending | Select-Object -First 1
    if ($main) { return $main }
    return ($list | Where-Object { $_.Title -notmatch '聊天记录|Chat History' } | Sort-Object { $_.Rect.Width * $_.Rect.Height } -Descending | Select-Object -First 1)
  }

  $found = & $pickMain $wins
  if ($null -eq $found) {
    $procs = Get-WeChatProcesses
    if ($procs.Count -eq 0) { return $null }
    $exePath = ''
    foreach ($pr in $procs) {
      try {
        if ($pr.Path -and (Test-Path -LiteralPath $pr.Path)) { $exePath = $pr.Path; break }
      } catch {}
    }
    if (-not $exePath) {
      foreach ($cand in @(
        'C:\Program Files\Tencent\Weixin\Weixin.exe',
        'C:\Program Files\Tencent\WeChat\WeChat.exe',
        'C:\Program Files (x86)\Tencent\WeChat\WeChat.exe'
      )) {
        if (Test-Path -LiteralPath $cand) { $exePath = $cand; break }
      }
    }
    if ($exePath) {
      Start-Process -FilePath $exePath | Out-Null
      for ($try = 0; $try -lt 12; $try++) {
        Start-Sleep -Milliseconds 250
        $wins = Get-WeChatTopWindows
        $found = & $pickMain $wins
        if ($null -ne $found) { break }
      }
    }
  }
  if ($null -eq $found) { return $null }
  [WxNative]::ForceForeground($found.Hwnd)
  Start-Sleep -Milliseconds 320
  $refreshed = Get-WeChatTopWindows | Where-Object { $_.HwndInt -eq $found.HwndInt } | Select-Object -First 1
  if ($refreshed) { return $refreshed }
  return $found
}

$script:NoiseSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
foreach ($kw in @(
  '最小化', '最大化', '向下还原', '关闭', '置顶', '取消置顶', '搜索', '发起群聊',
  '聊天', '通讯录', '收藏', '聊天文件', '朋友圈', '视频号', '看一看', '搜一搜', '小程序面板',
  '手机', '设置及其他', '更多', '表情', '发送文件', '截图(Alt+A)', '截图', '聊天记录',
  '语音聊天', '视频聊天', '发送(S)', '发送', '输入', '定位到聊天', '转发', '多选', '保存',
  '逐条转发', '合并转发', '下载', '用默认应用打开', '聊天信息', '消息免打扰',
  'Minimize', 'Maximize', 'Restore', 'Close', 'Search', 'Send', 'Emoji', 'More'
)) {
  [void]$script:NoiseSet.Add($kw)
}

function Extract-ElementLines {
  param(
    [System.Windows.Automation.AutomationElement]$RootElement,
    [double]$MinLeft = -99999,
    [int]$MaxNodes = 2400,
    [int]$MaxDepth = 18,
    [switch]$MessageBody
  )
  $lines = New-Object System.Collections.Generic.List[string]
  if ($null -eq $RootElement) { return $lines }
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Stack
  $stack.Push([pscustomobject]@{ Node = $RootElement; Depth = 0 })
  $visited = 0

  while ($stack.Count -gt 0 -and $visited -lt $MaxNodes -and $lines.Count -lt 450) {
    $frame = $stack.Pop()
    $node = $frame.Node
    $depth = [int]$frame.Depth
    $visited++

    try {
      if ($MinLeft -gt -90000 -and $depth -ge 1) {
        $nr = $node.Current.BoundingRectangle
        if (-not [double]::IsInfinity($nr.Right) -and $nr.Width -gt 0 -and $nr.Right -lt $MinLeft) {
          continue
        }
      }
      $ct = $node.Current.ControlType
      $isLeafText = ($ct -eq [System.Windows.Automation.ControlType]::Text) -or
                    ($ct -eq [System.Windows.Automation.ControlType]::Document)
      $isListItem = ($ct -eq [System.Windows.Automation.ControlType]::ListItem)

      $val = ''
      if ($isLeafText) {
        $vp = $null
        if ($node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
          $val = [string]$vp.Current.Value
        } else {
          $tp = $null
          if ($node.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
            $val = [string]$tp.DocumentRange.GetText(-1)
          }
        }
      }
      if ([string]::IsNullOrWhiteSpace($val) -and ($isLeafText -or $isListItem)) {
        $val = [string]$node.Current.Name
      }
      $clean = ([regex]::Replace($val, "`r`n?", "`n")).Trim()
      if ($clean.Length -gt 0 -and ($MessageBody -or -not $script:NoiseSet.Contains($clean))) {
        $prev = if ($lines.Count -gt 0) { $lines[$lines.Count - 1] } else { '' }
        if ($clean -ne $prev -and -not ($prev.Length -gt $clean.Length -and $prev.Contains($clean))) {
          $lines.Add($clean) | Out-Null
        }
      }

      if ($depth -lt $MaxDepth) {
        $children = New-Object System.Collections.Generic.List[object]
        $child = $walker.GetFirstChild($node)
        while ($null -ne $child -and $children.Count -lt 260) {
          $children.Add($child) | Out-Null
          $child = $walker.GetNextSibling($child)
        }
        for ($i = $children.Count - 1; $i -ge 0; $i--) {
          $stack.Push([pscustomobject]@{ Node = $children[$i]; Depth = $depth + 1 })
        }
      }
    } catch {}
  }
  if ($MessageBody -and $stack.Count) { Set-CaptureIncomplete '单条消息过长，正文可能不完整。请分批转发。' }
  return $lines
}

function Find-MessageListControl {
  param(
    [System.Windows.Automation.AutomationElement]$RootWindow,
    [double]$MinLeftRatio = 0.0
  )
  $winRect = $RootWindow.Current.BoundingRectangle
  $minLeft = $winRect.Left + ($winRect.Width * $MinLeftRatio)
  $listCond = New-Object System.Windows.Automation.OrCondition(
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::List)),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::DataGrid)),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'chat_message_list')),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'msg_list')),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'record_list'))
  )
  $lists = $RootWindow.FindAll([System.Windows.Automation.TreeScope]::Descendants, $listCond)
  $best = $null
  $bestScore = -1.0
  for ($i = 0; $i -lt $lists.Count; $i++) {
    $lst = $lists.Item($i)
    try {
      $r = $lst.Current.BoundingRectangle
      if ([double]::IsInfinity($r.Width) -or $r.Width -lt 150 -or $r.Height -lt 120) { continue }
      $nm = [string]$lst.Current.Name
      $aid = [string]$lst.Current.AutomationId
      $isMessageList = $nm -match '^(消息|Messages?|聊天记录|Chat History|Records?)(?:列表| List)?$'
      $isMessageId = $aid -match 'chat_message_list|msg_list|record_list'
      # 大屏最大化时，左栏往往只占 15%。不能按固定的 25% 筛掉真正的消息列表。
      if ($lst.Current.IsOffscreen -or $r.Right -lt ($winRect.Left + $winRect.Width * 0.6)) { continue }
      if ($r.Left + 20 -lt $minLeft -and -not ($isMessageList -or $isMessageId)) { continue }
      if ($nm -match '会话|通讯录|联系人|Session|Contact' -or $aid -match 'session_list|contact_list') { continue }
      $score = ($r.Width * $r.Height) / 1000.0
      if ($isMessageList) { $score += 5000 }
      if ($isMessageId) { $score += 6000 }
      if ($score -gt $bestScore) {
        $bestScore = $score
        $best = $lst
      }
    } catch {}
  }
  return $best
}

function Get-DirectListItems {
  param([System.Windows.Automation.AutomationElement]$ListEl)
  $items = New-Object System.Collections.Generic.List[object]
  if ($null -eq $ListEl) { return $items }
  $listRect = $ListEl.Current.BoundingRectangle
  $itemCond = New-Object System.Windows.Automation.OrCondition(
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)),
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::DataItem))
  )
  $found = $ListEl.FindAll([System.Windows.Automation.TreeScope]::Children, $itemCond)
  if ($found.Count -eq 0) {
    $found = $ListEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $itemCond)
  }
  for ($i = 0; $i -lt $found.Count; $i++) {
    $it = $found.Item($i)
    try {
      $r = $it.Current.BoundingRectangle
      if ($it.Current.IsOffscreen -or [double]::IsInfinity($r.Height) -or $r.Height -le 4 -or
          $r.Bottom -le $listRect.Top -or $r.Top -ge $listRect.Bottom) { continue }
      $lines = Extract-ElementLines -RootElement $it -MaxNodes 240 -MaxDepth 12 -MessageBody
      $text = ($lines -join "`n").Trim()
      if ([string]::IsNullOrWhiteSpace($text)) {
        $text = ([string]$it.Current.Name).Trim()
      }
      $rtKey = ''
      try {
        $rt = $it.GetRuntimeId()
        if ($null -ne $rt -and $rt.Length -gt 0) { $rtKey = ($rt -join '.') }
      } catch {}
      $items.Add([pscustomobject]@{
        Element = $it
        Rect = $r
        Name = ([string]$it.Current.Name).Trim()
        Text = $text
        Top = $r.Top
        RuntimeKey = $rtKey
      }) | Out-Null
    } catch {}
  }
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($s in ($items | Sort-Object Top)) { $out.Add($s) | Out-Null }
  return $out
}

function Test-TransferHeading {
  param($Name, $Rect, $ListRect, $WindowRect)
  # 只有右侧消息列表上方的标题可确认会话。左侧联系人和消息正文可能同名。
  return (([string]$Name).Trim() -match '^(文件传输助手|File Transfer( Assistant)?)$' -and
    $Rect.Width -gt 0 -and $Rect.Height -gt 0 -and
    $Rect.Left -ge ($ListRect.Left - 4) -and $Rect.Right -le ($ListRect.Right + 4) -and
    $Rect.Top -ge $WindowRect.Top -and $Rect.Top -lt $ListRect.Top -and $Rect.Bottom -le ($ListRect.Top + 8))
}

function Test-FileTransferChat {
  param($MainWin, $ListEl)
  try {
    if ($null -eq $ListEl -or $ListEl.Current.IsOffscreen) { return $false }
    $listRect = $ListEl.Current.BoundingRectangle
    $winRect = $MainWin.Element.Current.BoundingRectangle
    # 不限制前 120 个节点，长会话和 UIA 节点顺序变化均不应跳过标题。
    $cond = New-Object System.Windows.Automation.OrCondition(
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '文件传输助手')),
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'File Transfer')),
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'File Transfer Assistant'))
    )
    $captions = $MainWin.Element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
    foreach ($cap in $captions) {
      $c = $cap.Current
      if (-not $c.IsOffscreen -and (Test-TransferHeading $c.Name $c.BoundingRectangle $listRect $winRect)) { return $true }
    }
  } catch {}
  return $false
}

function Select-TransferSidebarItem {
  param($MainWin)
  $winRect = $MainWin.Element.Current.BoundingRectangle
  $listCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::ListItem
  )
  $items = $MainWin.Element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $listCond)
  foreach ($it in $items) {
    try {
      $ir = $it.Current.BoundingRectangle
      if ($it.Current.IsOffscreen -or $ir.Width -lt 60 -or $ir.Height -lt 24) { continue }
      if ($ir.Right -gt ($winRect.Left + $winRect.Width * 0.62) -or $ir.Top -lt $winRect.Top -or $ir.Bottom -gt $winRect.Bottom) { continue }
      if ($it.Current.Name -notmatch '^(?:文件传输助手|File Transfer(?: Assistant)?)(?:\s|$)') { continue }
      if ([WxNative]::GetForegroundWindow() -ne $MainWin.Hwnd) { return $false }
      [WxNative]::ClickAt([int]($ir.Left + $ir.Width * 0.5), [int]($ir.Top + $ir.Height * 0.5), $false)
      return $true
    } catch {}
  }
  return $false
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

function Select-FileTransferChat {
  param($MainWin)
  $list = Find-MessageListControl -RootWindow $MainWin.Element -MinLeftRatio 0.25
  if (Test-FileTransferChat $MainWin $list) { return $true }
  if (-not $list -and -not (Test-WeChatControlTree $MainWin.Element)) {
    $result.uiUnavailable = $true
    return $false
  }
  [WxNative]::ForceForeground($MainWin.Hwnd)
  if (-not (Select-TransferSidebarItem $MainWin)) {
    # 先确认焦点位于微信左上角搜索框，搜索结果按名称点击。绝不向未知焦点粘贴或按 Enter。
    if ([WxNative]::GetForegroundWindow() -ne $MainWin.Hwnd) { return $false }
    [WxNative]::PressCtrlCombo(0x46)
    Start-Sleep -Milliseconds 290
    try {
      $search = [System.Windows.Automation.AutomationElement]::FocusedElement
      $sr = $search.Current.BoundingRectangle
      $wr = $MainWin.Element.Current.BoundingRectangle
      if ($search.Current.ProcessId -ne $MainWin.Pid -or $search.Current.IsOffscreen -or
          $search.Current.ControlType -ne [System.Windows.Automation.ControlType]::Edit -or
          $sr.Left -gt ($wr.Left + $wr.Width * 0.4) -or $sr.Top -gt ($wr.Top + $wr.Height * 0.25)) { return $false }
      $backup = Save-ClipboardBackup
      try {
        if (-not $backup -or [WxNative]::GetForegroundWindow() -ne $MainWin.Hwnd -or -not $search.Current.HasKeyboardFocus) { return $false }
        [System.Windows.Forms.Clipboard]::SetText('文件传输助手', [System.Windows.Forms.TextDataFormat]::UnicodeText)
        [WxNative]::PressCtrlCombo(0x41)
        if (-not $search.Current.HasKeyboardFocus) { return $false }
        [WxNative]::PressCtrlCombo(0x56)
        Start-Sleep -Milliseconds 570
      } finally {
        Restore-ClipboardBackup -Backup $backup
      }
      if (-not (Select-TransferSidebarItem $MainWin)) { return $false }
    } catch { return $false }
  }
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    Start-Sleep -Milliseconds 240
    $list = Find-MessageListControl -RootWindow $MainWin.Element -MinLeftRatio 0.25
    if (Test-FileTransferChat $MainWin $list) { return $true }
  }
  return $false
}

function Test-BitmapMostlyUniform {
  param([System.Drawing.Bitmap]$Bmp)
  if ($null -eq $Bmp -or $Bmp.Width -lt 40 -or $Bmp.Height -lt 40) { return $true }
  $first = $Bmp.GetPixel([int]($Bmp.Width * 0.2), [int]($Bmp.Height * 0.2))
  $diff = 0
  $total = 0
  for ($gx = 1; $gx -le 7; $gx++) {
    for ($gy = 1; $gy -le 7; $gy++) {
      $px = [int]($Bmp.Width * $gx / 8.0)
      $py = [int]($Bmp.Height * $gy / 8.0)
      $c = $Bmp.GetPixel($px, $py)
      $total++
      if ([Math]::Abs([int]$c.R - [int]$first.R) + [Math]::Abs([int]$c.G - [int]$first.G) + [Math]::Abs([int]$c.B - [int]$first.B) -gt 18) {
        $diff++
      }
    }
  }
  return ($diff -lt 3)
}

function Save-WindowScreenshot {
  param(
    [IntPtr]$Hwnd,
    [string]$FileName,
    $ClipRect = $null
  )
  if ($MaxScreenshots -le 0 -or $Hwnd -eq [IntPtr]::Zero) { return '' }
  if (-not (Ensure-InboxDir)) { return '' }
  $wr = [WxNative]::GetPhysicalWindowRect($Hwnd)
  $fullW = $wr.Right - $wr.Left
  $fullH = $wr.Bottom - $wr.Top
  if ($fullW -lt 120 -or $fullH -lt 100) { return '' }

  $rawRect = New-Object WxNative+RECT
  [void][WxNative]::GetWindowRect($Hwnd, [ref]$rawRect)
  $pwW = [Math]::Max($fullW, $rawRect.Right - $rawRect.Left)
  $pwH = [Math]::Max($fullH, $rawRect.Bottom - $rawRect.Top)
  $outPath = Join-Path $InboxDir $FileName

  $captured = $null
  $originX = $wr.Left
  $originY = $wr.Top
  # 1. 优先用 PrintWindow(PW_RENDERFULLCONTENT) 直接离屏截取目标窗口本身，彻底免疫高 DPI 坐标偏移与遮挡
  try {
    $pwBmp = New-Object System.Drawing.Bitmap($pwW, $pwH, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($pwBmp)
    $okPw = $false
    try {
      $g.Clear([System.Drawing.Color]::White)
      $hdc = $g.GetHdc()
      try {
        $okPw = [WxNative]::PrintWindow($Hwnd, $hdc, [WxNative]::PW_RENDERFULLCONTENT)
        if (-not $okPw) { $okPw = [WxNative]::PrintWindow($Hwnd, $hdc, 0) }
      } finally {
        $g.ReleaseHdc($hdc)
      }
    } finally {
      $g.Dispose()
    }
    if ($okPw -and -not (Test-BitmapMostlyUniform -Bmp $pwBmp)) {
      $offX = [Math]::Max(0, $wr.Left - $rawRect.Left)
      $offY = [Math]::Max(0, $wr.Top - $rawRect.Top)
      $cw = [Math]::Min($fullW, $pwBmp.Width - $offX)
      $ch = [Math]::Min($fullH, $pwBmp.Height - $offY)
      if ($cw -ge 120 -and $ch -ge 100 -and ($offX -gt 0 -or $offY -gt 0 -or $cw -lt $pwBmp.Width -or $ch -lt $pwBmp.Height)) {
        $captured = $pwBmp.Clone((New-Object System.Drawing.Rectangle($offX, $offY, $cw, $ch)), $pwBmp.PixelFormat)
        $pwBmp.Dispose()
      } else {
        $captured = $pwBmp
      }
    } else {
      $pwBmp.Dispose()
    }
  } catch {}

  # 2. 若窗口采用不支持 PrintWindow 的渲染层，则回落到 Per-Monitor V2 真实物理像素 CopyFromScreen
  if ($null -eq $captured) {
    if ([WxNative]::GetForegroundWindow() -ne $Hwnd) { return '' }
    $vScreen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $x = [Math]::Max($vScreen.Left, $wr.Left)
    $y = [Math]::Max($vScreen.Top, $wr.Top)
    $right = [Math]::Min($vScreen.Right, $wr.Right)
    $bottom = [Math]::Min($vScreen.Bottom, $wr.Bottom)
    $w = $right - $x
    $h = $bottom - $y
    if ($w -lt 120 -or $h -lt 100) { return '' }
    $scrBmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($scrBmp)
    try {
      $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    } finally {
      $g.Dispose()
    }
    $captured = $scrBmp
    $originX = $x
    $originY = $y
  }

  try {
    if ($null -ne $ClipRect) {
      $left = [Math]::Max(0, [int]($ClipRect.Left - $originX))
      $top = [Math]::Max(0, [int]($ClipRect.Top - $originY))
      $width = [Math]::Min($captured.Width, [int]($ClipRect.Right - $originX)) - $left
      $height = [Math]::Min($captured.Height, [int]($ClipRect.Bottom - $originY)) - $top
      if ($width -lt 48 -or $height -lt 36) { return '' }
      $cropped = $captured.Clone((New-Object System.Drawing.Rectangle($left, $top, $width, $height)), $captured.PixelFormat)
      $captured.Dispose()
      $captured = $cropped
    }
    $captured.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $captured.Dispose()
  }
  Add-CapturedFile -Path $outPath -Kind 'screenshot'
  return $outPath
}

function Get-WeChatReceivedFileDirs {
  $dirs = New-Object System.Collections.Generic.List[string]
  $roots = New-Object System.Collections.Generic.List[string]
  $iniDir = Join-Path $env:APPDATA 'Tencent\xwechat\config'
  if (Test-Path -LiteralPath $iniDir) {
    Get-ChildItem -LiteralPath $iniDir -Filter '*.ini' -File -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        $raw = (Get-Content -LiteralPath $_.FullName -Raw -ErrorAction SilentlyContinue).Trim()
        if ($raw -and (Test-Path -LiteralPath $raw)) {
          $cand = Join-Path $raw 'xwechat_files'
          if (Test-Path -LiteralPath $cand) { $roots.Add($cand) | Out-Null }
        }
      } catch {}
    }
  }
  $docs = [Environment]::GetFolderPath('MyDocuments')
  foreach ($fallback in @(
    (Join-Path $env:USERPROFILE 'xwechat_files'),
    (Join-Path $docs 'xwechat_files'),
    (Join-Path $docs 'WeChat Files')
  )) {
    if ((Test-Path -LiteralPath $fallback) -and -not $roots.Contains($fallback)) {
      $roots.Add($fallback) | Out-Null
    }
  }
  foreach ($r in $roots) {
    $wxDirs = @(Get-ChildItem -LiteralPath $r -Directory -Filter 'wxid_*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 2)
    foreach ($wd in $wxDirs) {
      foreach ($rel in @('msg\file', 'msg\video', 'FileStorage\File', 'FileStorage\Video')) {
        $full = Join-Path $wd.FullName $rel
        if (Test-Path -LiteralPath $full) { $dirs.Add($full) | Out-Null }
      }
    }
  }
  return $dirs.ToArray()
}

function Find-MatchingLocalFileInfo {
  param(
    [string]$FileName,
    [double]$ExpectedMb = -1.0,
    [datetime]$MinWriteTime = ([datetime]::MinValue)
  )
  # 禁止用近期时间、近似前缀或普通消息正文匹配文件。只对具体文件卡片，按全名、大小、唯一性匹配。
  if ([string]::IsNullOrWhiteSpace($FileName) -or $ExpectedMb -le 0) { return $null }
  $dirs = @(Get-WeChatReceivedFileDirs)
  if (-not $dirs.Count) { return $null }
  $targetLower = $FileName.Trim().ToLowerInvariant()
  $cutoff = if ($MinWriteTime -gt [datetime]::MinValue) { $MinWriteTime } else { (Get-Date).AddDays(-30) }
  $matchesByPath = @{}
  foreach ($d in $dirs) {
    $isVideoDir = ($d -match '(?:msg|FileStorage)\\video$')
    Get-ChildItem -LiteralPath $d -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
      $nm = $_.Name
      if ($nm -match '\.(?:tmp|part|crdownload|downloading|dat|db|db-wal|db-shm|bak|ini|lnk)$') { return }
      if ($isVideoDir -and $nm -match '\.(?:jpe?g|png|webp)$') { return }
      if ($_.Length -le 0 -or $_.LastWriteTime -lt $cutoff) { return }
      $ln = $nm.ToLowerInvariant()
      if ($ln -ne $targetLower) { return }
      $tol = [Math]::Max(0.001, [Math]::Min(0.05, $ExpectedMb * 0.025))
      if ([Math]::Abs($_.Length / 1048576.0 - $ExpectedMb) -gt $tol) { return }
      $matchesByPath[$_.FullName] = $_
    }
  }
  if ($matchesByPath.Count -eq 1) { return ($matchesByPath.Values | Select-Object -First 1) }
  return $null
}

function Get-WeChatVideoFilesMap {
  $map = @{}
  foreach ($d in (Get-WeChatReceivedFileDirs)) {
    if ($d -notmatch '(?:msg|FileStorage)\\video$') { continue }
    Get-ChildItem -LiteralPath $d -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
      $nm = $_.Name
      if ($nm -notmatch '\.(?:mp4|mov|mkv|avi|webm|m4v)$') { return }
      if ($nm -match '\.(?:tmp|part|crdownload|downloading)$') { return }
      $map[$_.FullName] = [pscustomobject]@{
        File = $_
        Length = [int64]$_.Length
        LastWriteTime = $_.LastWriteTime
      }
    }
  }
  return $map
}

function Find-NewDownloadedVideoInfo {
  param(
    [hashtable]$BeforeMap,
    [datetime]$StartedAt
  )
  $cur = Get-WeChatVideoFilesMap
  $changed = New-Object System.Collections.Generic.List[object]
  $names = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($kv in $cur.GetEnumerator()) {
    $entry = $kv.Value
    if ($entry.Length -le 0) { continue }
    $prev = if ($BeforeMap.ContainsKey($kv.Key)) { $BeforeMap[$kv.Key] } else { $null }
    if ($entry.LastWriteTime -ge $StartedAt -and ($null -eq $prev -or $entry.Length -ne $prev.Length -or $entry.LastWriteTime -gt $prev.LastWriteTime)) {
      $changed.Add($entry.File) | Out-Null
      [void]$names.Add($entry.File.Name)
    }
  }
  if ($changed.Count -eq 0) { return $null }
  $preferred = $changed | Where-Object {
    if ($_.Name -match '^(.+)_raw(\.[^.]+)$') {
      return (-not $names.Contains("$($Matches[1])$($Matches[2])"))
    }
    return $true
  }
  $pool = @($preferred)
  if ($pool.Count -ne 1) { return $null }
  return $pool[0]
}

function Save-ClipboardBackup {
  $backup = @{ kind = 'empty'; data = $null }
  for ($try = 0; $try -lt 3; $try++) {
    try {
      if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
        $list = [System.Windows.Forms.Clipboard]::GetFileDropList()
        if ($null -ne $list -and $list.Count -gt 0) {
          $arr = New-Object string[] $list.Count
          $list.CopyTo($arr, 0)
          $backup.kind = 'files'
          $backup.data = $arr
        }
      } elseif ([System.Windows.Forms.Clipboard]::ContainsImage()) {
        $img = [System.Windows.Forms.Clipboard]::GetImage()
        if ($null -ne $img) {
          try {
            $backup.kind = 'image'
            $backup.data = New-Object System.Drawing.Bitmap($img)
          } finally {
            $img.Dispose()
          }
        }
      } elseif ([System.Windows.Forms.Clipboard]::ContainsText([System.Windows.Forms.TextDataFormat]::UnicodeText)) {
        $backup.kind = 'text'
        $backup.data = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText)
      }
      return $backup
    } catch {
      Start-Sleep -Milliseconds 45
    }
  }
  return $null
}

function Restore-ClipboardBackup {
  param($Backup)
  if ($null -eq $Backup) { return }
  try {
    for ($try = 0; $try -lt 3; $try++) {
      try {
        if ($Backup.kind -eq 'files' -and $null -ne $Backup.data -and $Backup.data.Length -gt 0) {
          $sc = New-Object System.Collections.Specialized.StringCollection
          [void]$sc.AddRange($Backup.data)
          [System.Windows.Forms.Clipboard]::SetFileDropList($sc)
        } elseif ($Backup.kind -eq 'image' -and $null -ne $Backup.data) {
          [System.Windows.Forms.Clipboard]::SetImage($Backup.data)
        } elseif ($Backup.kind -eq 'text' -and $null -ne $Backup.data) {
          [System.Windows.Forms.Clipboard]::SetText([string]$Backup.data, [System.Windows.Forms.TextDataFormat]::UnicodeText)
        } else {
          [System.Windows.Forms.Clipboard]::Clear()
        }
        break
      } catch {
        Start-Sleep -Milliseconds 45
      }
    }
  } finally {
    if ($Backup.kind -eq 'image' -and $null -ne $Backup.data) {
      try { $Backup.data.Dispose() } catch {}
    }
  }
}

function Invoke-ClipboardClear {
  for ($try = 0; $try -lt 3; $try++) {
    try {
      [System.Windows.Forms.Clipboard]::Clear()
      return $true
    } catch {
      Start-Sleep -Milliseconds 40
    }
  }
  return $false
}

function Get-WeChatAllPopupRoots {
  param(
    $HostWin,
    [switch]$IncludeDialogs
  )
  $out = New-Object System.Collections.Generic.List[object]
  $seen = New-Object 'System.Collections.Generic.HashSet[long]'
  if ($null -ne $HostWin -and $null -ne $HostWin.Element) {
    try {
      $childCond = New-Object System.Windows.Automation.OrCondition(
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Window
        )),
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Menu
        ))
      )
      $kids = $HostWin.Element.FindAll([System.Windows.Automation.TreeScope]::Children, $childCond)
      for ($i = 0; $i -lt $kids.Count; $i++) {
        $el = $kids.Item($i)
        try {
          $cls = [string]$el.Current.ClassName
          $ct = $el.Current.ControlType.ProgrammaticName
          $isMenu = ($ct -eq 'ControlType.Menu') -or ($cls -match 'Menu')
          $isDialog = ($cls -match 'Dialog|Popup|MessageBox') -or ($ct -eq 'ControlType.Window' -and -not $isMenu)
          if (-not $isMenu -and (-not $IncludeDialogs -or -not $isDialog)) { continue }
          $hwnd = [IntPtr]$el.Current.NativeWindowHandle
          $hInt = $hwnd.ToInt64()
          if ($hInt -ne 0 -and $hInt -eq $HostWin.HwndInt) { continue }
          if ($hInt -ne 0 -and -not [WxNative]::IsWindowVisible($hwnd)) { continue }
          $r = $el.Current.BoundingRectangle
          if ($r.IsEmpty -or [double]::IsInfinity($r.Width) -or $r.Width -lt 40 -or $r.Height -lt 24) { continue }
          if ($hInt -ne 0 -and -not $seen.Add($hInt)) { continue }
          $out.Add([pscustomobject]@{
            Element = $el
            Hwnd = $hwnd
            HwndInt = if ($hInt -eq 0) { -1L - $i } else { $hInt }
            ControlType = $ct
            ClassName = $cls
            Name = [string]$el.Current.Name
            Rect = $r
            IsMenu = $isMenu
          }) | Out-Null
        } catch {}
      }
    } catch {}
  }
  $procs = Get-WeChatProcesses
  if ($procs.Count -eq 0) { return $out.ToArray() }
  $pidConds = New-Object System.Collections.Generic.List[System.Windows.Automation.Condition]
  foreach ($pr in $procs) {
    $pidConds.Add((New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
      [int]$pr.Id
    ))) | Out-Null
  }
  $procCond = if ($pidConds.Count -eq 1) {
    $pidConds[0]
  } else {
    New-Object System.Windows.Automation.OrCondition($pidConds.ToArray())
  }
  try {
    $children = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $procCond)
    for ($i = 0; $i -lt $children.Count; $i++) {
      $el = $children.Item($i)
      try {
        $hwnd = [IntPtr]$el.Current.NativeWindowHandle
        $hInt = $hwnd.ToInt64()
        if ($null -ne $HostWin -and $hInt -eq $HostWin.HwndInt) { continue }
        if ($hInt -ne 0 -and -not [WxNative]::IsWindowVisible($hwnd)) { continue }
        $r = $el.Current.BoundingRectangle
        if ($r.IsEmpty -or [double]::IsInfinity($r.Width) -or $r.Width -lt 40 -or $r.Height -lt 24) { continue }
        if ($hInt -ne 0 -and -not $seen.Add($hInt)) { continue }
        $cls = [string]$el.Current.ClassName
        $ct = $el.Current.ControlType.ProgrammaticName
        $out.Add([pscustomobject]@{
          Element = $el
          Hwnd = $hwnd
          HwndInt = $hInt
          ControlType = $ct
          ClassName = $cls
          Name = [string]$el.Current.Name
          Rect = $r
          IsMenu = ($ct -eq 'ControlType.Menu') -or ($cls -match 'Menu')
        }) | Out-Null
      } catch {}
    }
  } catch {}
  return $out.ToArray()
}

function Close-WeChatChildDialogs {
  param(
    $HostWin,
    [System.Collections.Generic.HashSet[long]]$BeforeHwnds
  )
  try {
    $cur = @(Get-WeChatAllPopupRoots -HostWin $HostWin -IncludeDialogs)
    foreach ($pw in $cur) {
      if ($pw.HwndInt -gt 0 -and $null -ne $BeforeHwnds -and $BeforeHwnds.Contains($pw.HwndInt)) { continue }
      if (-not $pw.IsMenu -and $pw.ClassName -notmatch 'Dialog|Popup|MessageBox') { continue }
      if ($pw.Element.Current.ProcessId -ne $HostWin.Pid) { continue }
      Close-WeChatPopupWindow -Win $pw
    }
  } catch {}
}

function Wait-WeChatContextMenuAndClick {
  param(
    [System.Collections.Generic.HashSet[long]]$BeforeWins,
    [string]$Pattern,
    [int]$WaitMs = 560,
    $HostWin = $null,
    [switch]$IncludeDialogs
  )
  $cond = New-Object System.Windows.Automation.OrCondition(
    (New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::MenuItem
    )),
    (New-Object System.Windows.Automation.OrCondition(
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::ListItem
      )),
      (New-Object System.Windows.Automation.OrCondition(
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Button
        )),
        (New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Text
        ))
      ))
    ))
  )
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $WaitMs) {
    Start-Sleep -Milliseconds 75
    try {
      $allPopups = @(Get-WeChatAllPopupRoots -HostWin $HostWin -IncludeDialogs:$IncludeDialogs)
      $menuWins = @($allPopups | Where-Object {
        ($_.HwndInt -lt 0) -or
        $_.IsMenu -or
        (-not $BeforeWins.Contains($_.HwndInt))
      })
      if ($menuWins.Count -eq 0) { continue }
      $sawAnyNamedItem = $false
      foreach ($mw in $menuWins) {
        if ($null -ne $HostWin -and ($mw.HwndInt -eq $HostWin.HwndInt -or $mw.Element.Current.ProcessId -ne $HostWin.Pid)) { continue }
        if (-not $mw.IsMenu -and (-not $IncludeDialogs -or $mw.ClassName -notmatch 'Dialog|Popup|MessageBox')) { continue }
        $items = $mw.Element.FindAll([System.Windows.Automation.TreeScope]::Subtree, $cond)
        for ($mi = 0; $mi -lt $items.Count; $mi++) {
          $mEl = $items.Item($mi)
          $mName = ([string]$mEl.Current.Name).Trim()
          if ($mName) { $sawAnyNamedItem = $true }
          if ($mName -match $Pattern) {
            $mr = $mEl.Current.BoundingRectangle
            if (-not $mr.IsEmpty -and -not [double]::IsInfinity($mr.Width) -and $mr.Width -gt 4 -and $mr.Height -gt 4) {
              [WxNative]::ClickAt([int]($mr.Left + $mr.Width * 0.5), [int]($mr.Top + $mr.Height * 0.5), $false)
              return $true
            }
          }
        }
      }
      if ($sawAnyNamedItem -and $sw.ElapsedMilliseconds -ge 200) { break }
    } catch {}
  }
  return $false
}

function Get-SafeUniqueInboxPath {
  param(
    [string]$FileName,
    [string]$FallbackExt = ''
  )
  $raw = [System.IO.Path]::GetFileName([string]$FileName).Trim()
  $raw = [regex]::Replace($raw, '[<>:"/\\|?*\x00-\x1F]', '_')
  if ([string]::IsNullOrWhiteSpace($raw) -or $raw -eq '.' -or $raw -eq '..') {
    $raw = "wechat-media-$(Get-Date -Format 'HHmmss')$FallbackExt"
  }
  $ext = [System.IO.Path]::GetExtension($raw)
  $stem = [System.IO.Path]::GetFileNameWithoutExtension($raw)
  if ([string]::IsNullOrWhiteSpace($ext) -and $FallbackExt) { $ext = $FallbackExt }
  if ($stem.Length -gt 80) { $stem = $stem.Substring(0, 80).TrimEnd(' ', '.') }
  if ([string]::IsNullOrWhiteSpace($stem)) { $stem = "wechat-media-$(Get-Date -Format 'HHmmss')" }
  $candidate = Join-Path $InboxDir "$stem$ext"
  $idx = 2
  while (Test-Path -LiteralPath $candidate) {
    $candidate = Join-Path $InboxDir "${stem}_${idx}${ext}"
    $idx++
  }
  return $candidate
}

function Read-ListItemCurrentText {
  param([System.Windows.Automation.AutomationElement]$Element)
  if ($null -eq $Element) { return '' }
  try {
    $nm = ([string]$Element.Current.Name).Trim()
    $lns = Extract-ElementLines -RootElement $Element -MaxNodes 40 -MaxDepth 6
    $joined = ($lns -join ' ').Trim()
    if ($joined) { return "$nm $joined".Trim() }
    return $nm
  } catch {
    return ''
  }
}

function Find-MediaCardClickPoint {
  param(
    $ListItem,
    $WinRect,
    [ValidateSet('video', 'image', 'file')]
    [string]$MediaType = 'video',
    [switch]$PreferDownloadButton,
    [switch]$RightAligned
  )
  $vr = $ListItem.Rect
  $safeTop = $WinRect.Top + 56
  $safeBot = $WinRect.Bottom - 12
  try {
    $btnCond = New-Object System.Windows.Automation.OrCondition(
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
      )),
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Image
      ))
    )
    $subs = $ListItem.Element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    $bestArea = 0.0
    $bestPt = $null
    for ($i = 0; $i -lt $subs.Count; $i++) {
      $el = $subs.Item($i)
      $er = $el.Current.BoundingRectangle
      if ($er.IsEmpty -or [double]::IsInfinity($er.Width) -or [double]::IsInfinity($er.Height)) { continue }
      $nm = ([string]$el.Current.Name).Trim()
      if ($PreferDownloadButton -and $MediaType -eq 'video' -and $nm -match '^(?:下载|下载视频|Download|下载\s*\d{1,2}:\d{2})$') {
        if ($er.Width -ge 12 -and $er.Height -ge 12 -and $er.Top -ge ($WinRect.Top + 48) -and $er.Bottom -le ($WinRect.Bottom - 4)) {
          return @([int]($er.Left + $er.Width * 0.5), [int]($er.Top + $er.Height * 0.5))
        }
      }
      # 跳过聊天头像小方框，避免右键点中头像弹出个人菜单（兼容 125%+ DPI）
      $isLeftAvatar = (-not $RightAligned) -and $er.Width -le 60 -and $er.Height -le 60 -and $er.Left -le ($vr.Left + 78)
      $isRightAvatar = $RightAligned -and $er.Width -le 60 -and $er.Height -le 60 -and $er.Right -ge ($vr.Right - 78)
      if ($isLeftAvatar -or $isRightAvatar) { continue }
      $vTop = [Math]::Max($er.Top, $safeTop)
      $vBot = [Math]::Min($er.Bottom, $safeBot)
      $vLeft = [Math]::Max($er.Left, $WinRect.Left + 10)
      $vRight = [Math]::Min($er.Right, $WinRect.Right - 10)
      $vW = $vRight - $vLeft
      $vH = $vBot - $vTop
      if ($vW -ge 44 -and $vH -ge 44 -and $er.Width -lt ($vr.Width * 0.96)) {
        $area = $vW * $vH
        if ($area -gt $bestArea) {
          $bestArea = $area
          $bestPt = @([int](($vLeft + $vRight) * 0.5), [int](($vTop + $vBot) * 0.5))
        }
      }
    }
    if ($null -ne $bestPt) { return $bestPt }
  } catch {}

  $cx = if ($MediaType -eq 'file') {
    if ($RightAligned) {
      [int]($vr.Right - [Math]::Min(180, [Math]::Max(86, $vr.Width * 0.28)))
    } else {
      [int]($vr.Left + [Math]::Min(180, [Math]::Max(86, $vr.Width * 0.34)))
    }
  } else {
    if ($RightAligned) {
      [int]($vr.Right - [Math]::Min(155, [Math]::Max(95, $vr.Width * 0.28)))
    } else {
      [int]($vr.Left + [Math]::Min(155, [Math]::Max(95, $vr.Width * 0.28)))
    }
  }
  $visTop = [Math]::Max($vr.Top, $safeTop)
  $visBot = [Math]::Min($vr.Bottom, $safeBot)
  $cy = [int](($visTop + $visBot) * 0.5)
  return @($cx, $cy)
}

function Try-CopyCardViaClipboard {
  param(
    $HostWin,
    [int]$ClickX,
    [int]$ClickY,
    [ValidateSet('video', 'image', 'file')]
    [string]$MediaType,
    [string]$LabelHint = ''
  )
  if (-not (Ensure-InboxDir)) { return @{ status = 'no_inbox' } }
  $beforeWins = New-Object 'System.Collections.Generic.HashSet[long]'
  foreach ($w in (Get-WeChatAllPopupRoots -HostWin $HostWin)) { if ($w.HwndInt -gt 0) { [void]$beforeWins.Add($w.HwndInt) } }
  if (-not (Invoke-ClipboardClear)) { return @{ status = 'clipboard_busy' } }
  [WxNative]::ForceForeground($HostWin.Hwnd)
  if ([WxNative]::GetForegroundWindow() -ne $HostWin.Hwnd) { return @{ status = 'focus_lost' } }
  [WxNative]::RightClickAt($ClickX, $ClickY)

  $clicked = Wait-WeChatContextMenuAndClick -BeforeWins $beforeWins -Pattern '^(?:复制|Copy)$' -WaitMs 560 -HostWin $HostWin
  if (-not $clicked) {
    [WxNative]::PressEscape()
    Start-Sleep -Milliseconds 110
    return @{ status = 'no_menu' }
  }

  $waitLimitMs = if ($MediaType -eq 'image') { 1600 } else { 2600 }
  $fallbackExt = if ($MediaType -eq 'video') { '.mp4' } elseif ($MediaType -eq 'image') { '.png' } else { '' }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $waitLimitMs) {
    Start-Sleep -Milliseconds 85
    try {
      if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
        $dropList = [System.Windows.Forms.Clipboard]::GetFileDropList()
        if ($null -ne $dropList -and $dropList.Count -gt 0) {
          $copiedAny = $null
          $sawDup = $false
          $sawLarge = $false
          foreach ($src in $dropList) {
            $srcPath = [string]$src
            if ([string]::IsNullOrWhiteSpace($srcPath) -or -not (Test-Path -LiteralPath $srcPath -PathType Leaf)) { continue }
            $fi = Get-Item -LiteralPath $srcPath -ErrorAction SilentlyContinue
            if ($null -eq $fi -or $fi.Length -le 0) { continue }
            if ($MediaType -eq 'file' -and $LabelHint -and $fi.Name -ne $LabelHint -and ($fi.Name -replace '\s*\(\d+\)(?=\.[^.]+$)', '') -ne $LabelHint) { continue }
            if ($MediaType -eq 'image' -and $fi.Name -notmatch '\.(png|jpe?g|webp|gif|bmp|heic)$') { continue }
            if ($MediaType -eq 'video' -and $fi.Name -notmatch '\.(mp4|mov|mkv|avi|webm|m4v)$') { continue }
            if ($fi.Name -match '\.(?:tmp|part|crdownload|downloading|lnk|db|db-wal|db-shm|ini)$') { continue }
            if ($fi.Length -gt 47185920) {
              $mbStr = "$([Math]::Round($fi.Length / 1048576.0, 1))MB"
              $tag = if ($MediaType -eq 'video' -and $LabelHint) { "视频($LabelHint, $mbStr)" } else { "$($fi.Name) ($mbStr)" }
              if (-not $script:SkippedLargeFiles.Contains($tag)) {
                $script:SkippedLargeFiles.Add($tag) | Out-Null
              }
              $sawLarge = $true
              continue
            }
            $hash = Get-FileSha256 -Path $fi.FullName
            if ($hash -and $script:SeenContentHashes.Contains($hash)) {
              $sawDup = $true
              continue
            }
            $targetFileName = $fi.Name
            $baseNoExt = [System.IO.Path]::GetFileNameWithoutExtension($targetFileName)
            if ($MediaType -eq 'video' -and ($baseNoExt -match '^\d{1,3}$')) {
              $extV = [System.IO.Path]::GetExtension($targetFileName)
              if ([string]::IsNullOrWhiteSpace($extV)) { $extV = '.mp4' }
              $durSlug = if ($LabelHint -match '^(\d{1,2}):(\d{2})$') { "-$($Matches[1])m$($Matches[2])s" } else { '' }
              $targetFileName = "wechat-video-$(Get-Date -Format 'HHmmss')$durSlug$extV"
            } elseif ($MediaType -eq 'image' -and ($baseNoExt -match '^\d{1,3}$')) {
              $extI = [System.IO.Path]::GetExtension($targetFileName)
              if ([string]::IsNullOrWhiteSpace($extI)) { $extI = '.jpg' }
              $script:CopiedImgSeq++
              $targetFileName = "wechat-img-$(Get-Date -Format 'HHmmss')-$($script:CopiedImgSeq)$extI"
            }
            $destPath = Get-SafeUniqueInboxPath -FileName $targetFileName -FallbackExt $fallbackExt
            Copy-Item -LiteralPath $fi.FullName -Destination $destPath -Force
            Add-CapturedFile -Path $destPath -Kind 'file' -ContentHash $hash
            $copiedAny = @{ status = 'copied'; path = $destPath; name = [System.IO.Path]::GetFileName($destPath); size = $fi.Length }
          }
          if ($null -ne $copiedAny) { return $copiedAny }
          if ($sawLarge) { return @{ status = 'too_large' } }
          if ($sawDup) { return @{ status = 'duplicate' } }
        }
      } elseif ($MediaType -eq 'image' -and [System.Windows.Forms.Clipboard]::ContainsImage()) {
        $img = [System.Windows.Forms.Clipboard]::GetImage()
        if ($null -ne $img) {
          $bytes = $null
          $w = $img.Width
          $h = $img.Height
          try {
            if ($w -ge 48 -and $h -ge 48) {
              $ms = New-Object System.IO.MemoryStream
              try {
                $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
                $bytes = $ms.ToArray()
              } finally {
                $ms.Dispose()
              }
            }
          } finally {
            $img.Dispose()
          }
          if ($null -ne $bytes -and $bytes.Length -gt 0) {
            $hash = Get-BytesSha256 -Bytes $bytes
            if ($hash -and $script:SeenContentHashes.Contains($hash)) {
              return @{ status = 'duplicate' }
            }
            $script:CopiedImgSeq++
            $destPath = Get-SafeUniqueInboxPath -FileName "wechat-img-$(Get-Date -Format 'HHmmss')-$($script:CopiedImgSeq).png" -FallbackExt '.png'
            [System.IO.File]::WriteAllBytes($destPath, $bytes)
            Add-CapturedFile -Path $destPath -Kind 'file' -ContentHash $hash
            return @{ status = 'copied'; path = $destPath; name = [System.IO.Path]::GetFileName($destPath); size = $bytes.Length }
          }
        }
      }
    } catch {}
  }
  return @{ status = 'empty_clip' }
}

function Try-CopyVisibleMediaCards {
  param(
    $HostWin,
    $ListEl,
    $WinRect,
    $SelectedRows = $null,
    [switch]$RightAligned
  )
  if ($null -eq $HostWin -or $null -eq $ListEl) { return }
  if ($script:CopyMediaCount -ge $script:MaxCopiedMedia) { return }
  if ($script:RunTimer.Elapsed.TotalSeconds -ge $script:CopyMediaDeadlineSec) { return }

  $visItems = Get-DirectListItems -ListEl $ListEl
  if ($visItems.Count -eq 0) { return }

  $rtCounts = @{}
  foreach ($vi in $visItems) {
    if ($vi.RuntimeKey) {
      $rtCounts[$vi.RuntimeKey] = ([int]$rtCounts[$vi.RuntimeKey]) + 1
    }
  }

  $extPattern = '([^\r\n\[\]<>:"/\\|?*]{1,120}\.(?:pptx?|docx?|xlsx?|pdf|zip|rar|7z|tar|gz|csv|txt|md|json|xml|html?|mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|aac|flac|ogg))'
  $videoTargets = New-Object System.Collections.Generic.List[object]
  $fileTargets = New-Object System.Collections.Generic.List[object]
  $imageTargets = New-Object System.Collections.Generic.List[object]
  $fallbackSeq = @{}

  foreach ($vi in $visItems) {
    $vt = ([string]$vi.Text).Trim()
    if ([string]::IsNullOrWhiteSpace($vt)) { continue }
    if ($vt -match '聊天记录|Chat History|已过期|已被清理|文件已失效|视频已过期|动画表情') { continue }

    $vr = $vi.Rect
    if (-not (Test-SelectedTransferRow $vi $SelectedRows)) { continue }
    $visH = [Math]::Min($vr.Bottom, $WinRect.Bottom - 8) - [Math]::Max($vr.Top, $WinRect.Top + 54)
    $hasUniqueRt = ($vi.RuntimeKey -and $rtCounts[$vi.RuntimeKey] -eq 1)
    $normTxt = Normalize-WeChatLineForOverlap $vt

    $isUndownloadedVid = ($vt -match '(?:^|\s)视频\s*(?:未)?下载(?:\s*\d{1,2}:\d{2})?|\[视频\].*(?:未下载|下载)')
    $vidMatch = [regex]::Match($vt, '(?:^|\s)视频\s*(?:播放\s*)?(\d{1,2}:\d{2})(?:\s|$)')
    $isVideo = (-not $isUndownloadedVid) -and ($vidMatch.Success -or ($vt -match '(?m)^(?:视频|\[视频\])(?:\s+\d{4}年|\s*\d{1,2}:\d{2}|\s*$)'))
    if ($isVideo) {
      if ($visH -lt 58) { continue }
      $durLabel = if ($vidMatch.Success) { $vidMatch.Groups[1].Value } else { '' }
      $baseKey = if ($hasUniqueRt) { "video|rt|$($vi.RuntimeKey)" } else { $k = "video|txt|$normTxt"; $fallbackSeq[$k] = ([int]$fallbackSeq[$k]) + 1; "$k#$($fallbackSeq[$k])" }
      if ($script:CopiedCardKeys.Contains($baseKey)) { continue }
      $videoTargets.Add([pscustomobject]@{ Item = $vi; MediaType = 'video'; Key = $baseKey; Label = if ($durLabel) { "视频（$durLabel）" } else { '视频' }; Hint = $durLabel }) | Out-Null
      continue
    }

    $fm = [regex]::Match($vt, $extPattern, 'IgnoreCase')
    if ($fm.Success -and $vt -notmatch '未下载|下载中|接收中|正在下载|正在接收') {
      if ($visH -lt 36) { continue }
      $fileName = ([regex]::Replace($fm.Groups[1].Value.Trim(), '^(?:文件|图片|视频|音频)\s+', '')).Trim()
      if ($fileName.Length -lt 3) { continue }
      $expectedMb = -1.0
      $sizeLabel = ''
      $sm = [regex]::Match($vt, '(?i)\b(\d+(?:\.\d+)?)\s*([KMG])B?\b')
      if ($sm.Success) {
        $val = [double]$sm.Groups[1].Value
        $unit = $sm.Groups[2].Value.ToUpperInvariant()
        $expectedMb = if ($unit -eq 'G') { $val * 1024.0 } elseif ($unit -eq 'M') { $val } else { $val / 1024.0 }
        $sizeLabel = "$($sm.Groups[1].Value)$unit"
      }
      $baseKey = if ($hasUniqueRt) { "file|rt|$($vi.RuntimeKey)" } else { "file|name|$fileName|$sizeLabel" }
      if ($script:CopiedCardKeys.Contains($baseKey)) { continue }
      if ($expectedMb -gt 45.0) {
        [void]$script:CopiedCardKeys.Add($baseKey)
        $tag = "$fileName ($sizeLabel)"
        if (-not $script:SkippedLargeFiles.Contains($tag)) { $script:SkippedLargeFiles.Add($tag) | Out-Null }
        continue
      }
      $shortName = if ($fileName.Length -gt 24) { "$($fileName.Substring(0, 24))…" } else { $fileName }
      $fileTargets.Add([pscustomobject]@{ Item = $vi; MediaType = 'file'; Key = $baseKey; Label = "附件：$shortName"; Hint = $fileName; ExpectedMb = $expectedMb }) | Out-Null
      continue
    }

    $isImage = (-not $fm.Success) -and ($vt -match '(?m)^(?:\[图片\]|图片)(?:\s+\d{4}年|\s+\d{1,2}:\d{2}|\s*$)')
    if ($isImage) {
      if ($visH -lt 58) { continue }
      $baseKey = if ($hasUniqueRt) { "image|rt|$($vi.RuntimeKey)" } else { $k = "image|txt|$normTxt"; $fallbackSeq[$k] = ([int]$fallbackSeq[$k]) + 1; "$k#$($fallbackSeq[$k])" }
      if ($script:CopiedCardKeys.Contains($baseKey)) { continue }
      $imageTargets.Add([pscustomobject]@{ Item = $vi; MediaType = 'image'; Key = $baseKey; Label = '图片原图'; Hint = '' }) | Out-Null
    }
  }

  $ordered = New-Object System.Collections.Generic.List[object]
  foreach ($t in $videoTargets) { $ordered.Add($t) | Out-Null }
  foreach ($t in $fileTargets) { $ordered.Add($t) | Out-Null }
  foreach ($t in $imageTargets) { $ordered.Add($t) | Out-Null }
  if ($ordered.Count -eq 0) { return }

  $clipBackup = Save-ClipboardBackup
  if ($null -eq $clipBackup) { return }
  try {
    foreach ($t in $ordered) {
      if ($script:CopyMediaCount -ge $script:MaxCopiedMedia) { break }
      if ($script:RunTimer.Elapsed.TotalSeconds -ge $script:CopyMediaDeadlineSec) { break }
      if (-not $script:CopiedCardKeys.Add($t.Key)) { continue }
      $pt = Find-MediaCardClickPoint -ListItem $t.Item -WinRect $WinRect -MediaType $t.MediaType -RightAligned:$RightAligned
      Emit-Progress -Pct ([Math]::Min(90, 74 + $script:CopyMediaCount * 2)) -Label "正在提取微信$($t.Label)…"
      $res = Try-CopyCardViaClipboard -HostWin $HostWin -ClickX $pt[0] -ClickY $pt[1] -MediaType $t.MediaType -LabelHint $t.Hint
      if ($res.status -eq 'copied') {
        $script:CopyMediaCount++
      } elseif ($res.status -eq 'no_menu' -or $res.status -eq 'empty_clip') {
        if ($t.MediaType -eq 'file') {
          $match = Find-MatchingLocalFileInfo -FileName $t.Hint -ExpectedMb $t.ExpectedMb
          if ($match) { Add-CapturedFile -Path $match.FullName -Kind 'file'; continue }
        }
        # 当前位置露出不全时允许下一页再试一次
        $vr = $t.Item.Rect
        if ($vr.Top -lt ($WinRect.Top + 54) -or $vr.Bottom -gt ($WinRect.Bottom - 10)) {
          [void]$script:CopiedCardKeys.Remove($t.Key)
        }
      }
    }
  } finally {
    Restore-ClipboardBackup -Backup $clipBackup
  }
}

function Find-VideoCardClickPoint {
  param(
    $ListItem,
    $WinRect,
    [switch]$RightAligned
  )
  return (Find-MediaCardClickPoint -ListItem $ListItem -WinRect $WinRect -MediaType 'video' -PreferDownloadButton -RightAligned:$RightAligned)
}

function Try-DownloadMissingFileCards {
  param(
    $HostWin,
    $ListEl,
    $WinRect,
    $SelectedRows = $null,
    [switch]$RightAligned
  )
  if ($null -eq $HostWin -or $null -eq $ListEl) { return }
  if ($script:AutoDownloadCount -ge $script:MaxAutoDownloads) { return }
  if ($script:RunTimer.Elapsed.TotalSeconds -ge $script:AutoDownloadDeadlineSec) { return }

  $visItems = Get-DirectListItems -ListEl $ListEl
  $extPattern = '([^\r\n\[\]<>:"/\\|?*]{1,120}\.(?:pptx?|docx?|xlsx?|pdf|zip|rar|7z|tar|gz|csv|txt|md|json|xml|html?|mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|aac|flac|ogg))'
  foreach ($vi in $visItems) {
    if ($script:AutoDownloadCount -ge $script:MaxAutoDownloads) { break }
    if ($script:RunTimer.Elapsed.TotalSeconds -ge $script:AutoDownloadDeadlineSec) { break }
    if (-not (Test-SelectedTransferRow $vi $SelectedRows)) { continue }
    $vt = [string]$vi.Text
    if ($vt -match '聊天记录|Chat History|已过期|已被清理|文件已失效|视频已过期') { continue }

    # 微信 4.2 未下载视频卡片 UIA 文本形如「视频 下载0:58 2026年12月9日 20:06」，无「未下载」与扩展名
    $vidMatch = [regex]::Match($vt, '(?:^|\s)视频\s*(?:未)?下载\s*(\d{1,2}:\d{2})?')
    $isUndownloadedVideo = $vidMatch.Success -or ($vt -match '\[视频\].*(?:未下载|下载)')
    if ($isUndownloadedVideo) {
      $vr = $vi.Rect
      $visH = [Math]::Min($vr.Bottom, $WinRect.Bottom - 6) - [Math]::Max($vr.Top, $WinRect.Top + 52)
      if ($visH -lt 54) { continue }
      $durLabel = if ($vidMatch.Success -and $vidMatch.Groups[1].Value) { $vidMatch.Groups[1].Value } else { '未知时长' }
      $vidKey = "video|$durLabel|$([regex]::Replace($vt, '\s+', ' ').Trim())"
      if (-not $script:AttemptedDownloadKeys.Add($vidKey)) { continue }

      $pt = Find-VideoCardClickPoint -ListItem $vi -WinRect $WinRect -RightAligned:$RightAligned
      $cx = $pt[0]
      $cy = $pt[1]
      $script:AutoDownloadCount++
      Emit-Progress -Pct ([Math]::Min(89, 70 + $script:AutoDownloadCount * 8)) -Label "检测到未下载视频（$durLabel），正在让电脑微信下载…"

      $beforeVideos = Get-WeChatVideoFilesMap
      $startedAt = (Get-Date).AddSeconds(-2)
      $beforeWins = New-Object 'System.Collections.Generic.HashSet[long]'
      foreach ($w in (Get-WeChatTopWindows)) { [void]$beforeWins.Add($w.HwndInt) }

      $downloadedVid = $null
      try {
        $triggeredViaMenu = $false
        $cardReadyByText = $false
        $beforeMenuHwnds = New-Object 'System.Collections.Generic.HashSet[long]'
        foreach ($w in (Get-WeChatAllPopupRoots -HostWin $HostWin)) { if ($w.HwndInt -gt 0) { [void]$beforeMenuHwnds.Add($w.HwndInt) } }
        [WxNative]::ForceForeground($HostWin.Hwnd)
        [WxNative]::RightClickAt($cx, $cy)
        $triggeredViaMenu = Wait-WeChatContextMenuAndClick -BeforeWins $beforeMenuHwnds -Pattern '^(?:下载|下载视频|接收|Download)$' -WaitMs 560 -HostWin $HostWin

        if (-not $triggeredViaMenu) {
          [WxNative]::PressEscape()
          Start-Sleep -Milliseconds 140
          [WxNative]::ForceForeground($HostWin.Hwnd)
          [WxNative]::ClickAt($cx, $cy, $false)
          [void](Wait-WeChatContextMenuAndClick -BeforeWins $beforeMenuHwnds -Pattern '^(?:接收视频|接收文件|接收|下载视频|下载|Download)$' -WaitMs 700 -HostWin $HostWin -IncludeDialogs)
        }

        $maxWaitSec = [Math]::Min(16.0, [Math]::Max(4.0, ($script:AutoDownloadDeadlineSec + 2) - $script:RunTimer.Elapsed.TotalSeconds))
        $waitSw = [System.Diagnostics.Stopwatch]::StartNew()
        $lastPath = ''
        $lastLen = -1L
        $stableHits = 0
        while ($waitSw.Elapsed.TotalSeconds -lt $maxWaitSec) {
          Start-Sleep -Milliseconds 550
          $hit = Find-NewDownloadedVideoInfo -BeforeMap $beforeVideos -StartedAt $startedAt
          if ($null -ne $hit) {
            if ($hit.FullName -eq $lastPath -and $hit.Length -eq $lastLen -and $hit.Length -gt 0) {
              $stableHits++
              if ($stableHits -ge 2) {
                $downloadedVid = $hit
                break
              }
            } else {
              $lastPath = $hit.FullName
              $lastLen = $hit.Length
              $stableHits = 0
            }
          }
          $curTxt = Read-ListItemCurrentText -Element $vi.Element
          if ($curTxt -and $curTxt -match '视频' -and $curTxt -notmatch '(?:^|\s)视频\s+(?:未)?下载|下载中|接收中|正在下载|正在接收|\[视频\].*(?:未下载|下载)') {
            $cardReadyByText = $true
            Start-Sleep -Milliseconds 450
            break
          }
        }
      } finally {
        # 关闭因触发视频下载而弹出的微信视频播放/预览或确认窗口
        Close-WeChatChildDialogs -HostWin $HostWin -BeforeHwnds $beforeMenuHwnds
        try {
          $extraWins = Get-WeChatTopWindows | Where-Object { $_.Pid -eq $HostWin.Pid -and $_.ClassName -match 'VideoPlayer|VideoPreview' -and -not $beforeWins.Contains($_.HwndInt) }
          foreach ($ew in $extraWins) {
            Close-WeChatPopupWindow -Win $ew
          }
        } catch {}
        [WxNative]::ForceForeground($HostWin.Hwnd)
        Start-Sleep -Milliseconds 180
      }

      if ($null -ne $downloadedVid) {
        if ($vi.RuntimeKey) { [void]$script:CopiedCardKeys.Add("video|rt|$($vi.RuntimeKey)") }
        if ($downloadedVid.Length -gt 47185920) {
          $mbStr = "$([Math]::Round($downloadedVid.Length / 1048576.0, 1))MB"
          $script:SkippedLargeFiles.Add("视频($durLabel, $mbStr)") | Out-Null
        } else {
          Add-CapturedFile -Path $downloadedVid.FullName -Kind 'file'
        }
      } else {
        $copiedOk = $false
        if ($script:RunTimer.Elapsed.TotalSeconds -lt $script:CopyMediaDeadlineSec) {
          $clipBackup = Save-ClipboardBackup
          if ($null -eq $clipBackup) { continue }
          try {
            Emit-Progress -Pct 89 -Label "视频（$durLabel）已下载，正在提取原件…"
            $copyPt = Find-MediaCardClickPoint -ListItem $vi -WinRect $WinRect -MediaType 'video' -RightAligned:$RightAligned
            $copyRes = Try-CopyCardViaClipboard -HostWin $HostWin -ClickX $copyPt[0] -ClickY $copyPt[1] -MediaType 'video' -LabelHint $durLabel
            if ($copyRes.status -in @('copied', 'duplicate', 'too_large')) {
              $copiedOk = $true
              if ($copyRes.status -eq 'copied') { $script:CopyMediaCount++ }
              if ($vi.RuntimeKey) { [void]$script:CopiedCardKeys.Add("video|rt|$($vi.RuntimeKey)") }
            }
          } finally {
            Restore-ClipboardBackup -Backup $clipBackup
          }
        }
        if (-not $copiedOk) {
          $script:PendingDownloadNames.Add("视频($durLabel)") | Out-Null
        }
      }
      continue
    }

    if ($vt -notmatch '未下载') { continue }
    $fm = [regex]::Match($vt, $extPattern, 'IgnoreCase')
    if (-not $fm.Success) { continue }
    $fileName = ([regex]::Replace($fm.Groups[1].Value.Trim(), '^(?:文件|图片|视频|音频)\s+', '')).Trim()
    if ($fileName.Length -lt 3) { continue }

    $expectedMb = -1.0
    $sizeLabel = ''
    $sm = [regex]::Match($vt, '(?i)\b(\d+(?:\.\d+)?)\s*([KMG])B?\b')
    if ($sm.Success) {
      $val = [double]$sm.Groups[1].Value
      $unit = $sm.Groups[2].Value.ToUpperInvariant()
      $expectedMb = if ($unit -eq 'G') { $val * 1024.0 } elseif ($unit -eq 'M') { $val } else { $val / 1024.0 }
      $sizeLabel = "$($sm.Groups[1].Value)$unit"
    }

    $dedupeKey = "$fileName|$sizeLabel"
    if (-not $script:AttemptedDownloadKeys.Add($dedupeKey)) { continue }

    if ($expectedMb -gt 45.0) {
      $script:SkippedLargeFiles.Add("$fileName ($sizeLabel)") | Out-Null
      continue
    }

    # 卡片明确标为未下载，不能把同名历史文件当作本次附件。
    $vr = $vi.Rect
    if ($vr.Top -lt ($WinRect.Top + 56) -or $vr.Bottom -gt ($WinRect.Bottom - 16) -or $vr.Height -lt 36) {
      [void]$script:AttemptedDownloadKeys.Remove($dedupeKey)
      continue
    }

    $cx = if ($RightAligned) {
      [int]($vr.Right - [Math]::Min(180, [Math]::Max(86, $vr.Width * 0.28)))
    } else {
      [int]($vr.Left + [Math]::Min(180, [Math]::Max(86, $vr.Width * 0.34)))
    }
    $cy = [int]($vr.Top + $vr.Height * 0.5)
    $shortName = if ($fileName.Length -gt 24) { "$($fileName.Substring(0, 24))…" } else { $fileName }
    $script:AutoDownloadCount++
    Emit-Progress -Pct ([Math]::Min(89, 70 + $script:AutoDownloadCount * 8)) -Label "检测到未下载附件，正在让电脑微信下载：$shortName…"

    $startedAt = (Get-Date).AddSeconds(-2)
    $beforeWins = New-Object 'System.Collections.Generic.HashSet[long]'
    foreach ($w in (Get-WeChatTopWindows)) { [void]$beforeWins.Add($w.HwndInt) }

    # 优先右键选择「下载/接收」菜单项；若未提供则左键点开并在微信 4.2 确认弹窗中自动点击「接收文件」
    $triggeredViaMenu = $false
    $beforeDocMenus = New-Object 'System.Collections.Generic.HashSet[long]'
    foreach ($w in (Get-WeChatAllPopupRoots -HostWin $HostWin -IncludeDialogs)) { if ($w.HwndInt -gt 0) { [void]$beforeDocMenus.Add($w.HwndInt) } }
    $downloaded = $false
    try {
      [WxNative]::ForceForeground($HostWin.Hwnd)
      [WxNative]::RightClickAt($cx, $cy)
      $triggeredViaMenu = Wait-WeChatContextMenuAndClick -BeforeWins $beforeDocMenus -Pattern '^(?:下载|下载文件|接收|接收文件|Download)$' -WaitMs 560 -HostWin $HostWin

      if (-not $triggeredViaMenu) {
        [WxNative]::PressEscape()
        Start-Sleep -Milliseconds 140
        [WxNative]::ForceForeground($HostWin.Hwnd)
        [WxNative]::ClickAt($cx, $cy, $false)
        [void](Wait-WeChatContextMenuAndClick -BeforeWins $beforeDocMenus -Pattern '^(?:接收文件|接收|下载文件|下载|Download)$' -WaitMs 1000 -HostWin $HostWin -IncludeDialogs)
      }

      $maxWaitSec = [Math]::Min(15.0, [Math]::Max(4.0, ($script:AutoDownloadDeadlineSec + 2) - $script:RunTimer.Elapsed.TotalSeconds))
      $waitSw = [System.Diagnostics.Stopwatch]::StartNew()
      $lastLen = -1L
      $stableHits = 0
      while ($waitSw.Elapsed.TotalSeconds -lt $maxWaitSec) {
        Start-Sleep -Milliseconds 500
        $hit = Find-MatchingLocalFileInfo -FileName $fileName -ExpectedMb $expectedMb -MinWriteTime $startedAt
        if ($null -ne $hit) {
          if ($hit.Length -eq $lastLen -and $hit.Length -gt 0) {
            $stableHits++
            if ($stableHits -ge 1) {
              Add-CapturedFile -Path $hit.FullName -Kind 'file'
              $downloaded = $true
              break
            }
          } else {
            $lastLen = $hit.Length
            $stableHits = 0
          }
        }
        $curDocTxt = Read-ListItemCurrentText -Element $vi.Element
        if ($curDocTxt -and $curDocTxt -notmatch '未下载|下载中|接收中|正在下载|正在接收|等待下载') {
          Start-Sleep -Milliseconds 450
          $hitAfter = Find-MatchingLocalFileInfo -FileName $fileName -ExpectedMb $expectedMb -MinWriteTime $startedAt
          if ($null -ne $hitAfter) {
            Add-CapturedFile -Path $hitAfter.FullName -Kind 'file'
            $downloaded = $true
          }
          break
        }
      }
    } finally {
      Close-WeChatChildDialogs -HostWin $HostWin -BeforeHwnds $beforeDocMenus
      [WxNative]::ForceForeground($HostWin.Hwnd)
      Start-Sleep -Milliseconds 160
    }
    if (-not $downloaded -and $script:RunTimer.Elapsed.TotalSeconds -lt $script:CopyMediaDeadlineSec) {
      $clipBackup = Save-ClipboardBackup
      if ($null -eq $clipBackup) { continue }
      try {
        $copyRes = Try-CopyCardViaClipboard -HostWin $HostWin -ClickX $cx -ClickY $cy -MediaType 'file' -LabelHint $fileName
        if ($copyRes.status -in @('copied', 'duplicate', 'too_large')) {
          $downloaded = $true
          if ($copyRes.status -eq 'copied') { $script:CopyMediaCount++ }
          if ($vi.RuntimeKey) { [void]$script:CopiedCardKeys.Add("file|rt|$($vi.RuntimeKey)") }
        }
      } finally {
        Restore-ClipboardBackup -Backup $clipBackup
      }
    }
    if (-not $downloaded) {
      $script:PendingDownloadNames.Add($fileName) | Out-Null
    }
    [WxNative]::ForceForeground($HostWin.Hwnd)
    Start-Sleep -Milliseconds 180
  }
}

function Normalize-WeChatLineForOverlap {
  param([string]$Line)
  $s = [regex]::Replace([string]$Line, '\s+', ' ').Trim()
  $s = [regex]::Replace($s, '(^|\s)视频\s+(?:未)?下载(?=\s*\d{1,2}:\d{2}|\s|$)', '$1视频 ')
  $s = [regex]::Replace($s, '\s+(?:未下载|下载中|接收中|正在下载|正在接收)(?=\s|$)', '')
  return [regex]::Replace($s, '\s+', ' ').Trim()
}

function Test-MergedTransferCard {
  param([string]$Text)
  # 微信 4.2 可把类型、标题、首条预览无分隔地拼成“聊天记录小明的聊天记录小明: …”。
  # 单纯在正文提到聊天记录并不能证明那一行是合并卡片。
  return ($Text -match '(?im)^\s*(?:\[聊天记录\]|聊天记录[^\r\n]{1,140}的聊天记录|(?:群聊(?:的)?聊天记录|聊天记录|Chat History)(?:\s|$)|[^\r\n]{1,140}的聊天记录(?:\s|$))')
}

function Select-TransferMessages {
  param($Items, [int]$RecentCount, [string]$Selection, [string]$TargetKeyword)
  $timeSepRe = '^(?:(?:昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天])\s*)?\d{1,2}:\d{2}(?::\d{2})?$|^(?:\d{4}年)?\d{1,2}月\d{1,2}日(?:\s*(?:星期|周)[一二三四五六日天])?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$'
  $entries = New-Object System.Collections.Generic.List[object]
  $groupId = 0
  foreach ($it in $Items) {
    $t = ([string]$it.Text).Trim()
    if (-not $t -or $t -match '^(?:查看更多消息|以上是新消息|以下是新消息|加载更多|View More Messages)$') { continue }
    if ($t -match $timeSepRe) { $groupId++; continue }
    $entries.Add([pscustomobject]@{
      Item = $it
      Text = $t
      GroupId = $groupId
      IsMerged = (Test-MergedTransferCard $t)
    }) | Out-Null
  }
  $keyword = ([regex]::Replace($TargetKeyword, '\s+', ' ')).Trim()
  $start = [Math]::Max(0, $entries.Count - $RecentCount)
  $chosen = New-Object System.Collections.Generic.List[object]
  # 严格从尾部选取；关键词为字面匹配，未命中时不退回别的卡片或整页。
  for ($i = $entries.Count - 1; $i -ge $start; $i--) {
    $e = $entries[$i]
    if ($Selection -eq 'record' -and -not $e.IsMerged) { continue }
    if ($keyword -and ([regex]::Replace($e.Text, '\s+', ' ')).IndexOf($keyword, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    if ($chosen.Count -gt 0 -and ($e.IsMerged -or $chosen[0].GroupId -ne $e.GroupId)) { break }
    $chosen.Insert(0, $e)
    if ($e.IsMerged -or $Selection -ne 'auto' -or $keyword) { break }
  }
  return $chosen.ToArray()
}

function Test-SelectedTransferRow {
  param($Candidate, $Selected)
  if ($null -eq $Selected) { return $true }
  # 对新插入的消息和被回收的 UIA 行，不靠单一纵坐标决定附件归属。
  foreach ($entry in $Selected) {
    $original = $entry.Item
    if ($original.RuntimeKey -and $original.RuntimeKey -ne $Candidate.RuntimeKey) { continue }
    if ([Math]::Abs($original.Rect.Top - $Candidate.Rect.Top) -gt 4) { continue }
    if ((Normalize-WeChatLineForOverlap $entry.Text) -ceq (Normalize-WeChatLineForOverlap $Candidate.Text)) { return $true }
  }
  return $false
}

function Test-RecordPopup {
  param($Window, $Owner, $Before, [string]$CardText = '')
  if ($null -eq $Window -or $Window.Pid -ne $Owner.Pid -or $Window.HwndInt -eq $Owner.HwndInt -or
      $Before.Contains($Window.HwndInt)) { return $false }
  if ($Window.ClassName -notmatch 'RecordDetailWindow|ChatHistory|ChatRecord' -and
      $Window.Title -notmatch '聊天记录|Chat History') { return $false }
  # 详细窗口提供具体标题时，应与所点击卡片一致。通用“聊天记录”窗口仍按新窗口和所属进程核对。
  $title = ([regex]::Replace([string]$Window.Title, '\s+', '')).Trim()
  if ($title -match '^.+的聊天记录$' -and $CardText -match '的聊天记录') {
    return ([regex]::Replace($CardText, '\s+', '')).Contains($title)
  }
  return $true
}

function Move-TransferToBottom {
  param($MainWin, $ListEl)
  $scroll = $null
  try {
    if ($ListEl.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$scroll) -and $scroll.Current.VerticallyScrollable) {
      $scroll.SetScrollPercent([System.Windows.Automation.ScrollPattern]::NoScroll, 100.0)
      Start-Sleep -Milliseconds 260
      if ($scroll.Current.VerticalScrollPercent -ge 99.9) { return $true }
    }
  } catch {}
  # Qt 偶尔不提供 ScrollPattern 或报告不可滚动。用连续两次末行和位置相同确认到达底部。
  $last = ''
  for ($i = 0; $i -lt 6; $i++) {
    $bounds = $ListEl.Current.BoundingRectangle
    if ($bounds.IsEmpty -or $bounds.Width -lt 80 -or $bounds.Height -lt 80 -or
        [WxNative]::GetForegroundWindow() -ne $MainWin.Hwnd) { return $false }
    [WxNative]::WheelScrollAt([int]($bounds.Left + $bounds.Width * 0.52), [int]($bounds.Top + $bounds.Height * 0.6), -120, 8)
    Start-Sleep -Milliseconds 220
    $visible = @(Get-DirectListItems -ListEl $ListEl)
    if (-not $visible.Count) { return $false }
    $tail = $visible[-1]
    $signature = "$([int]$tail.Rect.Bottom)|$($tail.Text)|$($visible[0].Text)"
    if ($signature -ceq $last) {
      try {
        if ($scroll -and $scroll.Current.VerticallyScrollable -and $scroll.Current.VerticalScrollPercent -ge 0 -and
            $scroll.Current.VerticalScrollPercent -lt 99.9) { return $false }
      } catch {}
      return $true
    }
    $last = $signature
  }
  return $false
}

function Set-CaptureIncomplete {
  param([string]$Reason)
  $result.incomplete = $true
  if (-not $result.warning) { $result.warning = $Reason }
  elseif (-not $result.warning.Contains($Reason)) { $result.warning += " $Reason" }
}

function Get-RecordPage {
  param($ListEl)
  for ($attempt = 0; $attempt -lt 3; $attempt++) {
    if ($attempt) { Start-Sleep -Milliseconds 220 }
    $rows = @(Get-DirectListItems -ListEl $ListEl)
    if (-not $rows.Count) { continue }
    $rows = @($rows | Where-Object { $_.Text.Trim() -and $_.Text.Trim() -notmatch '^(加载中[.…]*|Loading[.…]*)$' })
    if (-not $rows.Count) { continue }
    $lines = @($rows | ForEach-Object { Normalize-WeChatLineForOverlap $_.Text })
    # 只有重复文本需借助可用的行标识判定滚动，避免两整页“收到”视为同一页。
    $rowKeys = ''
    if ($lines.Count -gt 1 -and @($lines | Select-Object -Unique).Count -lt $lines.Count) {
      $rowKeys = ($rows | ForEach-Object { $_.RuntimeKey }) -join '|'
    }
    $rect = $ListEl.Current.BoundingRectangle
    $top = [int]($rows[0].Rect.Top - $rect.Top)
    $bottom = [int]($rows[-1].Rect.Bottom - $rect.Bottom)
    return [pscustomobject]@{
      Rows = $rows; Lines = $lines; Top = $top; Bottom = $bottom
      HasRepeated = [bool]$rowKeys
      Signature = "$top|$bottom|$rowKeys|" + ($lines -join "`n")
    }
  }
  return $null
}

function Get-RecordOverlap {
  param($Previous, $Current)
  if (-not $Previous) { return 0 }
  # 比较相邻可视区的整条消息，不能全局按文字去重。多人同发“收到”或相同图片必须保留。
  for ($size = [Math]::Min($Previous.Lines.Count, $Current.Lines.Count); $size -gt 0; $size--) {
    $start = $Previous.Lines.Count - $size
    $matched = $true
    for ($i = 0; $i -lt $size; $i++) {
      if ($Previous.Lines[$start + $i] -cne $Current.Lines[$i]) { $matched = $false; break }
      if ($Previous.HasRepeated -or $Current.HasRepeated) {
        $a = $Previous.Rows[$start + $i].RuntimeKey
        $b = $Current.Rows[$i].RuntimeKey
        if ($a -and $b -and $a -ne $b) { $matched = $false; break }
      }
    }
    if ($matched) { return $size }
  }
  return 0
}

function Get-RecordScrollPosition {
  param($Scroll)
  try {
    if ($Scroll -and $Scroll.Current.VerticallyScrollable) {
      return [double]$Scroll.Current.VerticalScrollPercent
    }
  } catch {}
  return -1.0
}

function Move-RecordViewport {
  param($RecWin, $ListEl, $Scroll, [switch]$ToTop)
  if ([WxNative]::GetForegroundWindow() -ne $RecWin.Hwnd) { return $false }
  $pos = Get-RecordScrollPosition $Scroll
  if ($pos -ge 0) {
    try {
      $size = [double]$Scroll.Current.VerticalViewSize
      # 每次只移动约六成页面，保留与上一页的重叠，才能核对接缝。
      if ($ToTop -or ($size -gt 0 -and $size -lt 100)) {
        $next = if ($ToTop) { 0.0 } else { [Math]::Min(100.0, $pos + 60.0 * $size / (100.0 - $size)) }
        $Scroll.SetScrollPercent([System.Windows.Automation.ScrollPattern]::NoScroll, $next)
        Start-Sleep -Milliseconds 290
        $after = Get-RecordScrollPosition $Scroll
        if ($after -ge 0 -and ($after -gt $pos -or ($ToTop -and $after -le 0.01))) { return $true }
      }
    } catch {}
  }
  $r = $ListEl.Current.BoundingRectangle
  if ($r.IsEmpty -or $r.Height -lt 80 -or [WxNative]::GetForegroundWindow() -ne $RecWin.Hwnd) { return $false }
  $delta = if ($ToTop) { 120 } else { -120 }
  $steps = if ($ToTop) { 8 } else { 2 }
  [WxNative]::WheelScrollAt([int]($r.Left + 0.8 * $r.Width), [int]($r.Top + 0.5 * $r.Height), $delta, $steps)
  Start-Sleep -Milliseconds 300
  return $true
}

function Read-RecordFromTop {
  param($RecWin, $ListEl, $Scroll)
  $view = Get-RecordPage $ListEl
  if (-not $view) { return $null }
  for ($attempt = 0; $attempt -lt 6; $attempt++) {
    $pos = Get-RecordScrollPosition $Scroll
    if ($pos -ge 0 -and $pos -le 0.01) { return $view }
    if (-not (Move-RecordViewport $RecWin $ListEl $Scroll -ToTop)) { return $null }
    $newView = Get-RecordPage $ListEl
    if (-not $newView) { return $null }
    $pos = Get-RecordScrollPosition $Scroll
    if ($pos -lt 0 -and $view.Signature -ceq $newView.Signature -and $newView.Top -ge -8) { return $newView }
    $view = $newView
  }
  return $null
}

function Read-NestedRecord {
  param($RecWin, $Card, [int]$Depth)
  if ($Depth -ge $MaxNestedDepth -or $script:NestedOpenedCount -ge $MaxNestedCards) {
    Set-CaptureIncomplete '嵌套聊天记录超过本次展开上限，请单独转发内层记录。'
    return ''
  }
  if ([WxNative]::GetForegroundWindow() -ne $RecWin.Hwnd) {
    Set-CaptureIncomplete '聊天记录窗口已切换，未能展开嵌套记录。'
    return ''
  }
  $before = New-Object 'System.Collections.Generic.HashSet[long]'
  foreach ($w in (Get-WeChatTopWindows)) { [void]$before.Add($w.HwndInt) }
  $vr = $Card.Rect
  $cx = [int]($vr.Left + [Math]::Min(180, $vr.Width * 0.36))
  $cy = [int]($vr.Top + $vr.Height * 0.5)
  [WxNative]::ClickAt($cx, $cy, $false)
  $subWin = $null
  for ($attempt = 0; $attempt -lt 7; $attempt++) {
    Start-Sleep -Milliseconds 200
    $subWin = Get-WeChatTopWindows | Where-Object { Test-RecordPopup $_ $RecWin $before $Card.Text } | Select-Object -First 1
    if ($subWin) { break }
  }
  if (-not $subWin) {
    Set-CaptureIncomplete '有嵌套聊天记录未能打开，请单独转发内层记录。'
    return ''
  }
  $script:NestedOpenedCount++
  Emit-Progress -Pct ([Math]::Min(88, 60 + $script:NestedOpenedCount * 7)) -Label '正在展开嵌套聊天记录…'
  try {
    $body = Capture-RecordWindowAllPages -RecWin $subWin -Depth ($Depth + 1)
    if (-not $body) { Set-CaptureIncomplete '未读到嵌套记录正文。'; return '' }
    return "【嵌套记录：$($subWin.Title)】`n$body`n【/嵌套记录】"
  } finally {
    Close-WeChatPopupWindow -Win $subWin
    [WxNative]::ForceForeground($RecWin.Hwnd)
    Start-Sleep -Milliseconds 220
  }
}

function Capture-RecordWindowAllPages {
  param($RecWin, [int]$Depth = 1)
  [WxNative]::ForceForeground($RecWin.Hwnd)
  Start-Sleep -Milliseconds 480
  $listEl = $null
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    if ($attempt) { Start-Sleep -Milliseconds 250 }
    $listEl = Find-MessageListControl -RootWindow $RecWin.Element
    if ($listEl) { break }
  }
  if (-not $listEl) {
    if (-not (Test-WeChatControlTree $RecWin.Element)) { $result.uiUnavailable = $true }
    Set-CaptureIncomplete '未找到聊天记录正文列表，未采用窗口标题或卡片摘要。'
    return ''
  }
  $sp = $null
  try { [void]$listEl.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$sp) } catch {}
  $view = Read-RecordFromTop $RecWin $listEl $sp
  if (-not $view) {
    Set-CaptureIncomplete '无法确认聊天记录首条消息，请等记录加载完后再试。'
    return ''
  }
  $wr = [WxNative]::GetPhysicalWindowRect($RecWin.Hwnd)
  $allRows = New-Object System.Collections.Generic.List[string]
  $nested = @{}
  $prev = $null
  $reachedEnd = $false
  $shotPrefix = (Get-Date).ToString('HHmmss')

  for ($page = 1; $page -le $MaxPages; $page++) {
    if ($script:RunTimer.Elapsed.TotalSeconds -gt 73) {
      Set-CaptureIncomplete '本次读取超时，请分批转发较长的记录。'
      break
    }
    if ([WxNative]::GetForegroundWindow() -ne $RecWin.Hwnd) {
      Set-CaptureIncomplete '聊天记录窗口已切换，本次未能完整读取。'
      break
    }
    if ($Depth -eq 1) {
      Emit-Progress -Pct ([Math]::Min(82, 48 + ($page * 4))) -Label "正在翻页提取第 $page 页聊天记录…"
    }
    $overlap = Get-RecordOverlap $prev $view
    if ($prev -and -not $overlap) {
      Set-CaptureIncomplete '翻页时无法核对前后两页的衔接，请将聊天记录分批转发。'
      break
    }
    $start = $allRows.Count - $overlap
    for ($i = $overlap; $i -lt $view.Rows.Count; $i++) {
      $allRows.Add(([string]$view.Rows[$i].Text).Trim())
    }
    $pageJoined = $view.Lines -join "`n"
    $hasImage = $pageJoined -match '(?m)\[(?:图片|视频|链接|位置|小程序)\]|^(?:图片|视频|链接|位置|小程序)(?:\s|$)'
    if ($CaptureScreenshots -and $hasImage -and $script:TotalShotCount -lt $MaxScreenshots -and $overlap -lt $view.Rows.Count) {
      $script:TotalShotCount++
      Emit-Progress -Pct ([Math]::Min(86, 52 + $script:TotalShotCount * 5)) -Label "正在截取第 $($script:TotalShotCount) 张内嵌图片画面…"
      [void](Save-WindowScreenshot -Hwnd $RecWin.Hwnd -FileName "wechat-record-$shotPrefix-d$Depth-p$($script:TotalShotCount).png")
    }
    if ($pageJoined -match '未下载|(?:^|\s)视频\s+(?:未)?下载|\[视频\].*下载') {
      Try-DownloadMissingFileCards -HostWin $RecWin -ListEl $listEl -WinRect $wr
    }
    if ($hasImage -or $pageJoined -match '(?m)\[文件\]|^文件|[.][a-zA-Z0-9]{2,5}(?:\s|$)') {
      Try-CopyVisibleMediaCards -HostWin $RecWin -ListEl $listEl -WinRect $wr
    }

    # 跨页保留嵌套卡片的位置，半截卡片等后续页面；不得把同名的两张卡片合并。
    $bounds = $listEl.Current.BoundingRectangle
    for ($i = 0; $i -lt $view.Rows.Count; $i++) {
      $row = $view.Rows[$i]
      if (-not (Test-MergedTransferCard $row.Text)) { continue }
      $index = $start + $i
      if ($nested[$index]) { continue }
      $nested[$index] = ''
      if ($row.Rect.Top -lt ($bounds.Top - 4) -or $row.Rect.Bottom -gt ($bounds.Bottom + 4) -or $row.Rect.Height -lt 36) { continue }
      $nested[$index] = Read-NestedRecord $RecWin $row $Depth
      if ($result.incomplete) { break }
    }
    if ($result.incomplete) { break }
    if ((Get-RecordScrollPosition $sp) -ge 99.99) { $reachedEnd = $true; break }

    # 没有 ScrollPattern 时，必须连续两次停在同一位置且最后一条没有被裁切。
    $nextView = $null
    for ($tryScroll = 0; $tryScroll -lt 2; $tryScroll++) {
      if (-not (Move-RecordViewport $RecWin $listEl $sp)) { break }
      $nextView = Get-RecordPage $listEl
      if (-not $nextView -or $nextView.Signature -cne $view.Signature) { break }
      if ($tryScroll -eq 1 -and (Get-RecordScrollPosition $sp) -lt 0 -and $view.Bottom -le 8) { $reachedEnd = $true }
    }
    if ($reachedEnd -or -not $nextView -or $nextView.Signature -ceq $view.Signature) { break }
    $prev = $view
    $view = $nextView
  }
  if (-not $reachedEnd -and -not $result.incomplete) {
    Set-CaptureIncomplete '未能确认已读到最后一条记录，请稍后重试或分批转发。'
  }
  foreach ($index in $nested.Keys) {
    if (-not $nested[$index]) { Set-CaptureIncomplete '部分嵌套卡片未能完整展开，请单独转发内层记录。'; break }
    $allRows[$index] += "`n" + $nested[$index]
  }
  if ($result.incomplete) { return '' }
  return ($allRows -join "`n").Trim()
}

if ([WxNative]::IsDesktopLocked()) {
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
  Emit-Progress -Pct 12 -Label '正在唤起电脑微信…'
  $mainWin = Ensure-WeChatMainWindow
  if ($null -eq $mainWin) {
    $result.warning = '未检测到运行中的电脑微信（Weixin / WeChat），请先在实验室电脑登录微信桌面端。'
    $result | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }

function Invoke-WeChatVisualFallback {
  $visualScript = Join-Path $PSScriptRoot 'capture-wechat-visual.py'
  if (-not (Test-Path -LiteralPath $visualScript)) { return $null }
  $pyCmd = Get-Command python -ErrorAction SilentlyContinue
  if ($null -eq $pyCmd) { $pyCmd = Get-Command python3 -ErrorAction SilentlyContinue }
  if ($null -eq $pyCmd) { return $null }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $pyCmd.Source
  $argList = New-Object System.Collections.Generic.List[string]
  $argList.Add('-X')
  $argList.Add('utf8')
  $argList.Add('"' + $visualScript.Replace('"', '\"') + '"')
  $argList.Add('--selection')
  $argList.Add($Selection)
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
    if (-not $proc.Start()) { return $null }
    $errTask = $proc.StandardError.ReadToEndAsync()
    $lastJson = $null
    while ($null -ne ($line = $proc.StandardOutput.ReadLine())) {
      $trim = $line.Trim()
      if ($trim.StartsWith('@@PROGRESS@@ ')) {
        Write-Output $trim
      } elseif ($trim.StartsWith('{') -and $trim.EndsWith('}')) {
        $lastJson = $trim
      }
    }
    $proc.WaitForExit(15000) | Out-Null
    if ($proc.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($lastJson)) {
      return $lastJson
    }
    return $null
  } catch {
    return $null
  } finally {
    try {
      if (-not $proc.HasExited) { $proc.Kill() }
    } catch {}
    $proc.Dispose()
  }
}

  Emit-Progress -Pct 24 -Label '正在定位「文件传输助手」…'
  $switched = Select-FileTransferChat -MainWin $mainWin
  if (-not $switched) {
    if ($result.uiUnavailable) {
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

  Emit-Progress -Pct 35 -Label '正在读取「文件传输助手」最新消息…'
  $msgList = Find-MessageListControl -RootWindow $mainWin.Element -MinLeftRatio 0.25
  if ($null -eq $msgList -or -not (Test-FileTransferChat $mainWin $msgList)) {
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
    $beforeHwnds = New-Object 'System.Collections.Generic.HashSet[long]'
    foreach ($w in (Get-WeChatTopWindows)) { [void]$beforeHwnds.Add($w.HwndInt) }

    $cr = $recordCard.Rect
    $mlr = $msgList.Current.BoundingRectangle
    $clickPoints = @(
      @([int]($cr.Right - [Math]::Min(180, [Math]::Max(86, $cr.Width * 0.28))), [int]($cr.Top + $cr.Height * 0.5)),
      @([int]($mlr.Left + $mlr.Width * 0.56), [int]($cr.Top + $cr.Height * 0.5)),
      @([int]($cr.Left + [Math]::Min(180, [Math]::Max(86, $cr.Width * 0.28))), [int]($cr.Top + $cr.Height * 0.5))
    )

    foreach ($pt in $clickPoints) {
      if ($pt[0] -lt $mlr.Left -or $pt[0] -gt $mlr.Right -or $pt[1] -lt $mlr.Top -or $pt[1] -gt $mlr.Bottom) { continue }
      if (-not (Test-FileTransferChat $mainWin $msgList)) { break }
      $currentRows = @(Get-DirectListItems -ListEl $msgList)
      if (-not ($currentRows | Where-Object { Test-SelectedTransferRow $_ $batchEntries })) { break }
      [WxNative]::ForceForeground($mainWin.Hwnd)
      if ([WxNative]::GetForegroundWindow() -ne $mainWin.Hwnd) { break }
      [WxNative]::ClickAt($pt[0], $pt[1], $false)
      for ($wait = 0; $wait -lt 7; $wait++) {
        Start-Sleep -Milliseconds 220
        $afterWins = Get-WeChatTopWindows
        $openedRecordWin = $afterWins | Where-Object { Test-RecordPopup $_ $mainWin $beforeHwnds $recordCard.Text } | Select-Object -First 1
        if ($null -ne $openedRecordWin) { break }
      }
      if ($null -ne $openedRecordWin) { break }
    }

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
    Try-CopyVisibleMediaCards -HostWin $mainWin -ListEl $msgList -WinRect $listClipRect -SelectedRows $batchEntries -RightAligned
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
    $result.warning = ($result.warning + ' 记录里有图片，未能提取到原图，请核对截图或单独转发原件。').Trim()
  }
  if ($capturedFiles.Count -gt 10) {
    $result.warning = ($result.warning + " 附件上限为 10 件，另有 $($capturedFiles.Count - 10) 件未载入。").Trim()
  }
  $result.files = @(Get-PrioritizedCapturedFiles -Limit 10)
  if ($result.incomplete) { $result.ok = $false } elseif ($result.files.Count -gt 0) { $result.ok = $true }
} finally {
  if ($null -ne $openedRecordWin -and -not $KeepRecordWindowOpen) {
    Close-WeChatPopupWindow -Win $openedRecordWin
  }
  if ($prevFg -ne [IntPtr]::Zero -and ($null -eq $mainWin -or $prevFg -ne $mainWin.Hwnd)) {
    Start-Sleep -Milliseconds 120
    try { [WxNative]::SetForegroundWindow($prevFg) | Out-Null } catch {}
  }
}

$result | ConvertTo-Json -Depth 4 -Compress
