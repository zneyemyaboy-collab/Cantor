# Local attachment selection, clipboard and download verification.
# Loaded only for a verified File Transfer Assistant message list.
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
  if ($info.Length -le 0) { return }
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
      $attachRoot = Join-Path $wd.FullName 'msg\attach'
      if (Test-Path -LiteralPath $attachRoot) {
        Get-ChildItem -LiteralPath $attachRoot -Directory -ErrorAction SilentlyContinue | ForEach-Object {
          Get-ChildItem -LiteralPath $_.FullName -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            $recDir = Join-Path $_.FullName 'Rec'
            if (Test-Path -LiteralPath $recDir) {
              Get-ChildItem -LiteralPath $recDir -Directory -ErrorAction SilentlyContinue | ForEach-Object {
                $fDir = Join-Path $_.FullName 'F'
                if (Test-Path -LiteralPath $fDir) { $dirs.Add($fDir) | Out-Null }
              }
            }
          }
        }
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
  if ($targetLower.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) { return $null }
  $cutoff = if ($MinWriteTime -gt [datetime]::MinValue) { $MinWriteTime } else { (Get-Date).AddDays(-30) }
  $matchesByPath = @{}
  foreach ($d in $dirs) {
    $isVideoDir = ($d -match '(?:msg|FileStorage)\\video$')
    # Apply the filename filter inside the filesystem provider, then keep
    # the exact name, date, size and uniqueness checks below.
    Get-ChildItem -LiteralPath $d -Recurse -File -Filter $targetLower -ErrorAction SilentlyContinue | ForEach-Object {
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
    # Apply the filename filter inside the filesystem provider, then keep
    # the exact name, date, size and uniqueness checks below.
    Get-ChildItem -LiteralPath $d -Recurse -File -Filter $targetLower -ErrorAction SilentlyContinue | ForEach-Object {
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
    [string]$LabelHint = '',
    [double]$ExpectedMb = -1.0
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
    if ($sw.ElapsedMilliseconds -lt 110) { Start-Sleep -Milliseconds 20 }
    else { Start-Sleep -Milliseconds 85 }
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
            if ($MediaType -eq 'file' -and $ExpectedMb -gt 0) {
              $tol = [Math]::Max(1.0, [Math]::Min(52428.8, $ExpectedMb * 1048576.0 * 0.025))
              if ([Math]::Abs($fi.Length - $ExpectedMb * 1048576.0) -gt $tol) { continue }
            }
            if ($MediaType -eq 'image' -and $fi.Name -notmatch '\.(png|jpe?g|webp|gif|bmp|heic)$') { continue }
            if ($MediaType -eq 'video' -and $fi.Name -notmatch '\.(mp4|mov|mkv|avi|webm|m4v)$') { continue }
            if ($fi.Name -match '\.(?:tmp|part|crdownload|downloading|lnk|db|db-wal|db-shm|ini)$') { continue }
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

function Get-WeChatFileCardInfo {
  param([string]$Text)
  # Use the same complete suffix and size for both download and copy. A
  # word boundary after K would miss compact labels such as 291.7K未下载.
  $known = '([^\r\n\[\]<>:："/\\|?*]{1,140}\.(?:pptx?|docx?|xlsx?|wps|wpt|ett?|dps|dpt|pdf|zip|rar|7z|tar|gz|csv|txt|md|json|xml|html?|mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|aac|flac|ogg))(?![a-z0-9_.])'
  $size = '(\d+(?:\.\d+)?)\s*([KMG]B?|B)(?![A-Za-z])'
  $fm = [regex]::Match($Text, $known, 'IgnoreCase')
  $inferred = -not $fm.Success
  if ($inferred) {
    $fm = [regex]::Match($Text, '(?im)^[ \t]*(?:\[文件\]\s*|文件\s+)?([^\r\n\[\]<>:："/\\|｜?*]{1,140}\.[a-z][a-z0-9]{0,15})(?=\s+' + $size + '\s*(?:未下载|已下载|已接收|已过期|已清理|微信电脑版|$))')
  }
  if (-not $fm.Success -or $Text.Substring(0, $fm.Index) -match '[:：|｜]\s*(?:\[文件\])?\s*$') { return $null }
  $name = ($fm.Groups[1].Value.Trim() -replace '^(?:文件|图片|视频|音频)\s+', '').Trim()
  if ($name.Length -lt 3) { return $null }
  $sm = [regex]::Match($Text.Substring($fm.Index + $fm.Length), $size, 'IgnoreCase')
  $mb = -1.0
  if ($sm.Success) {
    $value = [double]$sm.Groups[1].Value
    $unit = $sm.Groups[2].Value.ToUpperInvariant().Substring(0,1)
    $mb = $value * @{ G = 1024.0; M = 1.0; K = (1.0 / 1024); B = (1.0 / 1048576) }[$unit]
  }
  if ($inferred -and $mb -le 0) { return $null }
  return [pscustomobject]@{ Name = $name; ExpectedMb = $mb; SizeLabel = $sm.Value; Inferred = $inferred }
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

  $visItems = Get-DirectListItems -ListEl $ListEl
  if ($visItems.Count -eq 0) { return }

  $rtCounts = @{}
  foreach ($vi in $visItems) {
    if ($vi.RuntimeKey) {
      $rtCounts[$vi.RuntimeKey] = ([int]$rtCounts[$vi.RuntimeKey]) + 1
    }
  }

  $videoTargets = New-Object System.Collections.Generic.List[object]
  $fileTargets = New-Object System.Collections.Generic.List[object]
  $imageTargets = New-Object System.Collections.Generic.List[object]
  $fallbackSeq = @{}

  foreach ($vi in $visItems) {
    $vt = ([string]$vi.Text).Trim()
    if ([string]::IsNullOrWhiteSpace($vt)) { continue }
    if (-not (Test-SelectedTransferRow $vi $SelectedRows)) { continue }
    if ($vt -match '聊天记录|Chat History|动画表情') { continue }
    $fileCard = Get-WeChatFileCardInfo $vt
    if ($vt -match '已过期|已被清理|已清理|文件已失效') {
      if ($fileCard -or $vt -match '(?m)^(?:\[?(?:文件|视频|图片)\]?)') {
        Set-CaptureIncomplete '微信中的原件已过期或已被清理，请重新转发。'
      }
      continue
    }
    $vr = $vi.Rect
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

    if ($fileCard -and $vt -notmatch '未下载|下载中|接收中|正在下载|正在接收') {
      if ($visH -lt 36) { continue }
      $fileName = $fileCard.Name
      $sizeLabel = $fileCard.SizeLabel
      $baseKey = if ($hasUniqueRt) { "file|rt|$($vi.RuntimeKey)" } else { "file|name|$fileName|$sizeLabel" }
      if ($script:CopiedCardKeys.Contains($baseKey)) { continue }
      $shortName = if ($fileName.Length -gt 24) { "$($fileName.Substring(0, 24))…" } else { $fileName }
      $fileTargets.Add([pscustomobject]@{ Item = $vi; MediaType = 'file'; Key = $baseKey; Label = "附件：$shortName"; Hint = $fileName; ExpectedMb = $fileCard.ExpectedMb; Inferred = $fileCard.Inferred }) | Out-Null
      continue
    }

    $isImage = (-not $fileCard) -and ($vt -match '(?m)^(?:\[图片\]|图片)(?:\s+\d{4}年|\s+\d{1,2}:\d{2}|\s*$)')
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
  if ($null -eq $clipBackup) { Set-CaptureIncomplete '剪贴板忙，无法核实原件，请稍后重试。'; return }
  try {
    foreach ($t in $ordered) {
      if ($script:CopyMediaCount -ge $script:MaxCopiedMedia -or
          $script:RunTimer.Elapsed.TotalSeconds -ge $script:CopyMediaDeadlineSec) {
        Set-CaptureIncomplete '原件数量或耗时超过本轮上限，请分批转发。'
        break
      }
      if (-not $script:CopiedCardKeys.Add($t.Key)) { continue }
      $pt = Find-MediaCardClickPoint -ListItem $t.Item -WinRect $WinRect -MediaType $t.MediaType -RightAligned:$RightAligned
      Emit-Progress -Pct ([Math]::Min(90, 74 + $script:CopyMediaCount * 2)) -Label "正在提取微信$($t.Label)…"
      $res = Try-CopyCardViaClipboard -HostWin $HostWin -ClickX $pt[0] -ClickY $pt[1] -MediaType $t.MediaType -LabelHint $t.Hint -ExpectedMb $t.ExpectedMb
      if ($res.status -eq 'copied' -or $res.status -eq 'duplicate') {
        [void]$script:UnverifiedCards.Remove($t.Key)
        if ($res.status -eq 'copied') { $script:CopyMediaCount++ }
      } else {
        if ($t.MediaType -eq 'file' -and -not $t.Inferred) {
          $match = Find-MatchingLocalFileInfo -FileName $t.Hint -ExpectedMb $t.ExpectedMb
          if ($match) { Add-CapturedFile -Path $match.FullName -Kind 'file'; [void]$script:UnverifiedCards.Remove($t.Key); continue }
        }
        # 当前位置露出不全时允许下一页再试一次
        [void]$script:CopiedCardKeys.Remove($t.Key)
        [void]$script:UnverifiedCards.Add($t.Key)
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
  if ($script:AutoDownloadCount -ge $script:MaxAutoDownloads -or
      $script:RunTimer.Elapsed.TotalSeconds -ge $script:AutoDownloadDeadlineSec) {
    Set-CaptureIncomplete '已到下载上限，请分批转发。'
    return
  }

  $visItems = Get-DirectListItems -ListEl $ListEl
  foreach ($vi in $visItems) {
    if (-not (Test-SelectedTransferRow $vi $SelectedRows)) { continue }
    $vt = [string]$vi.Text
    if ($vt -match '聊天记录|Chat History|已过期|已被清理|文件已失效|视频已过期') { continue }

    # 微信 4.2 未下载视频卡片 UIA 文本形如「视频 下载0:58 2026年12月9日 20:06」，无「未下载」与扩展名
    $vidMatch = [regex]::Match($vt, '(?:^|\s)视频\s*(?:未)?下载\s*(\d{1,2}:\d{2})?')
    $isUndownloadedVideo = $vidMatch.Success -or ($vt -match '\[视频\].*(?:未下载|下载)')
    if (($isUndownloadedVideo -or $vt -match '未下载') -and
        ($script:AutoDownloadCount -ge $script:MaxAutoDownloads -or
         $script:RunTimer.Elapsed.TotalSeconds -ge $script:AutoDownloadDeadlineSec)) {
      Set-CaptureIncomplete '有原件未能在本轮下载完成，请分批转发。'
      break
    }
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
        Add-CapturedFile -Path $downloadedVid.FullName -Kind 'file'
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
    $fileCard = Get-WeChatFileCardInfo $vt
    if (-not $fileCard) { continue }
    $fileName = $fileCard.Name
    $expectedMb = $fileCard.ExpectedMb
    $sizeLabel = $fileCard.SizeLabel

    $dedupeKey = "$fileName|$sizeLabel"
    if (-not $script:AttemptedDownloadKeys.Add($dedupeKey)) { continue }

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

    $startedAt = Get-Date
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
        if ($fileCard.Inferred) {
          Set-CaptureIncomplete "微信没有提供明确的下载选项，请在电脑微信接收附件后重试：$fileName"
          return
        }
        Start-Sleep -Milliseconds 140
        [WxNative]::ForceForeground($HostWin.Hwnd)
        [WxNative]::ClickAt($cx, $cy, $false)
        [void](Wait-WeChatContextMenuAndClick -BeforeWins $beforeDocMenus -Pattern '^(?:接收文件|接收|下载文件|下载|Download)$' -WaitMs 1000 -HostWin $HostWin -IncludeDialogs)
      }

      $maxWaitSec = [Math]::Min(15.0, [Math]::Max(4.0, ($script:AutoDownloadDeadlineSec + 2) - $script:RunTimer.Elapsed.TotalSeconds))
      $waitSw = [System.Diagnostics.Stopwatch]::StartNew()
      $previousVersion = ''
      $readySince = -1
      while ($waitSw.Elapsed.TotalSeconds -lt $maxWaitSec) {
        Start-Sleep -Milliseconds 500
        $hit = Find-MatchingLocalFileInfo -FileName $fileName -ExpectedMb $expectedMb -MinWriteTime $startedAt
        $curDocTxt = Read-ListItemCurrentText -Element $vi.Element
        $receiving = $curDocTxt -match '未下载|下载中|接收中|正在下载|正在接收|等待下载'
        if ($null -ne $hit) {
          $version = "$($hit.FullName)|$($hit.Length)|$($hit.LastWriteTimeUtc.Ticks)"
          if (-not $receiving -and $version -ceq $previousVersion) {
            Add-CapturedFile -Path $hit.FullName -Kind 'file'
            $downloaded = $true
            break
          }
          $previousVersion = $version
        } else {
          $previousVersion = ''
        }
        # Some versions keep the original timestamp. Use native card copy
        # rather than a stale same-name file if no new path can be verified.
        if ($curDocTxt -and -not $receiving -and -not $hit) {
          if ($readySince -ge 0 -and $waitSw.ElapsedMilliseconds - $readySince -ge 500) { break }
          if ($readySince -lt 0) { $readySince = $waitSw.ElapsedMilliseconds }
        } else { $readySince = -1 }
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
        $copyRes = Try-CopyCardViaClipboard -HostWin $HostWin -ClickX $cx -ClickY $cy -MediaType 'file' -LabelHint $fileName -ExpectedMb $expectedMb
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
