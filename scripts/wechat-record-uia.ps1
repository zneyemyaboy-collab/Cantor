# UI Automation controls and merged-chat traversal for desktop WeChat.
# Loaded by capture-wechat-record.ps1 after confirming controls are available.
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

function Select-FileTransferChat {
  param($MainWin)
  $list = Find-MessageListControl -RootWindow $MainWin.Element -MinLeftRatio 0.25
  if (Test-FileTransferChat $MainWin $list) { return $list }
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
    if (Test-FileTransferChat $MainWin $list) { return $list }
  }
  return $false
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

function Test-WeChatLoadingRows {
  param($Rows)
  foreach ($row in $Rows) {
    $text = ([string]$row.Text).Trim()
    if ((-not $text -and $row.Rect.Height -ge 36) -or
        $text -match '(?im)^(?:\[?图片\]?\s*)?(?:加载中|正在加载|Loading)[.…]*\s*$' -or
        $text -match '(?im)^(?:(?:视频|文件|图片|\d+(?:\.\d+)?\s*[KMG]?B)\s*)?(?:下载中|接收中|正在下载|正在接收|Downloading)(?:[.… ]*\d{1,3}%)?[.… ]*$') { return $true }
  }
  return $false
}

function Get-RecordPage {
  param($ListEl)
  # A spinner among valid messages is not a completed page. Wait in place.
  $loading = $false
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    if ($attempt) { Start-Sleep -Milliseconds 220 }
    $rows = @(Get-DirectListItems -ListEl $ListEl)
    if (-not $rows.Count) {
      if (-not $loading -and $attempt -ge 2) { return $null }
      continue
    }
    $loading = Test-WeChatLoadingRows $rows
    if ($loading) { continue }
    $rows = @($rows | Where-Object { $_.Text.Trim() })
    if (-not $rows.Count) { $loading = $true; continue }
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
  if ($loading) { Set-CaptureIncomplete '合并记录内仍有内容未加载完成，请等待后重试。' }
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

function Find-SameRecordRow {
  param($Card, $Rows)
  # A recycled UIA row or a same-title neighbour cannot be a retry target.
  $expected = Normalize-WeChatLineForOverlap $Card.Text
  $matchesFound = @($Rows | Where-Object {
    (-not $Card.RuntimeKey -or $_.RuntimeKey -eq $Card.RuntimeKey) -and
      (Normalize-WeChatLineForOverlap $_.Text) -ceq $expected
  })
  if ($matchesFound.Count -eq 1) { return $matchesFound[0] }
  return $null
}

function Open-SelectedRecord {
  param($Owner, $Card, $ListEl, [switch]$Transfer)
  $before = New-Object 'System.Collections.Generic.HashSet[long]'
  foreach ($w in (Get-WeChatTopWindows)) { [void]$before.Add($w.HwndInt) }
  $fractions = if ($Transfer) { @(0.75, 0.5, 0.25) } else { @(0.36, 0.5, 0.64) }
  foreach ($fraction in $fractions) {
    if ([WxNative]::GetForegroundWindow() -ne $Owner.Hwnd) { break }
    if ($Transfer -and -not (Test-FileTransferChat $Owner $ListEl)) { break }
    $rows = @(Get-DirectListItems -ListEl $ListEl)
    $same = Find-SameRecordRow $Card $rows
    if (-not $same) { break }
    if ($Transfer) {
      $now = @(Select-TransferMessages $rows $RecentCount $Selection $TargetKeyword)
      if (-not $now.Count -or -not [object]::ReferenceEquals($now[-1].Item, $same)) { break }
    }
    $cr = $same.Rect
    $ml = $ListEl.Current.BoundingRectangle
    $x = if ($Transfer -and $fraction -gt 0.5) {
      [int]($cr.Left + $cr.Width - [Math]::Min(180, $cr.Width * 0.28))
    } else { [int]($cr.Left + $cr.Width * $fraction) }
    $y = [int]($cr.Top + $cr.Height * 0.5)
    if ($cr.Width -lt 20 -or $cr.Height -lt 24 -or $y -le $ml.Top -or $y -ge $ml.Bottom) { break }
    if ($ml.Width -gt 0 -and ($x -le $ml.Left -or $x -ge $ml.Right)) { break }
    if ([WxNative]::GetForegroundWindow() -ne $Owner.Hwnd) { break }
    [WxNative]::ClickAt($x, $y, $false)
    for ($poll = 0; $poll -lt 18; $poll++) {
      Start-Sleep -Milliseconds 160
      $active = [WxNative]::GetForegroundWindow()
      if ($active -eq $Owner.Hwnd) { continue }
      $popup = Get-WeChatTopWindows | Where-Object {
        $_.Hwnd -eq $active -and (Test-RecordPopup $_ $Owner $before $Card.Text)
      } | Select-Object -First 1
      if ($popup) { return $popup }
    }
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
  $sourceList = Find-MessageListControl -RootWindow $RecWin.Element
  $subWin = if ($sourceList) { Open-SelectedRecord $RecWin $Card $sourceList }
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
