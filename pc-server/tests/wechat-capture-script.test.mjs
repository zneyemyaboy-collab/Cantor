import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Import only the named functions from the PowerShell AST, never the script
// entry point. The window handles, message rows and all UI operations are fake.
const mock = String.raw`
$ErrorActionPreference = 'Stop'
$errors = $null
$tokens = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:WX_TEST_SCRIPT, [ref]$tokens, [ref]$errors)
if ($errors) { throw $errors[0].Message }
$allow = @(
  'Test-TransferHeading', 'Test-MergedTransferCard', 'Select-TransferMessages', 'Test-SelectedTransferRow',
  'Test-RecordPopup', 'Normalize-WeChatLineForOverlap', 'Set-CaptureIncomplete', 'Test-WeChatControlTree',
  'Get-RecordPage', 'Get-RecordOverlap', 'Read-RecordFromTop', 'Read-NestedRecord', 'Capture-RecordWindowAllPages'
)
$defs = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in $allow }, $true)
if ($defs.Count -ne $allow.Count) { throw 'Missing test functions' }
foreach ($def in $defs) { . ([scriptblock]::Create($def.Extent.Text)) }

Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
public class WxNative {
  public static int active;
  public static bool clicked;
  public static void ForceForeground(int id) { active = id; }
  public static int GetForegroundWindow() { return active; }
  public static int GetPhysicalWindowRect(int id) { return id; }
  public static void ClickAt(int x, int y, bool twice) { clicked = true; }
}
"@
function Assert-True($Value, $Name) { if (-not $Value) { throw "Assertion failed: $Name" } }
function Start-Sleep {}
function Emit-Progress {}
function Make-Row($text, $key = 'row', $y = 110) {
  [pscustomobject]@{Text=$text;RuntimeKey=$key;Rect=@{Left=20;Top=$y;Bottom=($y+60);Width=200;Height=60}}
}
function Make-Win($id, $title) {
  [pscustomobject]@{Hwnd=$id;HwndInt=[long]$id;Pid=1;Element=$id;Title=$title;ClassName='QtWindow'}
}
function Find-MessageListControl($RootWindow) {
  [pscustomobject]@{Window=$RootWindow;Current=@{BoundingRectangle=@{Top=100;Bottom=500}}}
}
function Get-DirectListItems($ListEl) {
  if ($ListEl.Window -eq 2) { return @(Make-Row '内层消息') }
  return $script:Pages[$script:PageIndex]
}
function Get-WeChatTopWindows {
  if ([WxNative]::clicked -and -not $script:MissingChild) { return Make-Win 2 '小周的聊天记录' }
}
function Close-WeChatPopupWindow { [WxNative]::clicked = $false }
function Get-RecordScrollPosition { return $script:Position }
function Move-RecordViewport($RecWin, $ListEl, $Scroll, [switch]$ToTop) {
  if ($ListEl.Window -eq 1) {
    if ($ToTop) { $script:PageIndex = 0 }
    elseif ($script:PageIndex + 1 -lt $script:Pages.Count) { $script:PageIndex++ }
  }
  return $true
}
function Mock-Capture($pages, $cap=10, $position=-1, $missing=$false) {
  $script:Pages = $pages
  $script:PageIndex = $pages.Count - 1
  $script:Position = $position
  $script:MissingChild = $missing
  $script:RunTimer = [Diagnostics.Stopwatch]::StartNew()
  $script:NestedOpenedCount = 0
  $script:result = [ordered]@{warning='';incomplete=$false}
  $MaxNestedDepth = 2
  $MaxNestedCards = 3
  $MaxPages = $cap
  $CaptureScreenshots = $false
  [WxNative]::clicked = $false
  Capture-RecordWindowAllPages (Make-Win 1 '群聊的聊天记录')
}

$stub = [pscustomobject]@{}
Add-Member -InputObject $stub -MemberType ScriptMethod -Name 'FindFirst' -Value {return $null}
Assert-True (-not (Test-WeChatControlTree $stub)) 'empty accessibility tree'
$window = @{Top=0}
$list = @{Left=250;Top=90;Right=1200}
Assert-True (Test-TransferHeading '文件传输助手' @{Left=280;Right=455;Top=30;Bottom=78;Width=175;Height=48} $list $window) 'heading'
Assert-True (-not (Test-TransferHeading '文件传输助手' @{Left=10;Right=185;Top=30;Bottom=78;Width=175;Height=48} $list $window)) 'sidebar'
Assert-True (-not (Test-TransferHeading '文件传输助手' @{Left=280;Right=455;Top=180;Bottom=228;Width=175;Height=48} $list $window)) 'message body'
$card = '聊天记录小周的聊天记录小周: 第一条预览 2026年12月9日 17:37'
$rows = @(
  (Make-Row '小李的聊天记录' 'old'),
  (Make-Row '18:01'),
  (Make-Row $card 'new'),
  (Make-Row '请帮忙核对聊天记录' 'note')
)
$chosen = @(Select-TransferMessages $rows 6 'record' '')
Assert-True ($chosen.Count -eq 1 -and $chosen[0].Text -ceq $card) 'newest merged record under a later note'
Assert-True (@(Select-TransferMessages $rows 6 'record' '不存在').Count -eq 0) 'keyword mismatch'
Assert-True (@(Select-TransferMessages $rows 6 'record' '.*').Count -eq 0) 'literal keyword'
Assert-True (@(Select-TransferMessages $rows 6 'record' '小李')[0].Item.RuntimeKey -eq 'old') 'named card'
Assert-True (@(Select-TransferMessages $rows 1 'record' '').Count -eq 0) 'recent limit'
Assert-True (@(Select-TransferMessages $rows 6 'auto' '')[0].Item.RuntimeKey -eq 'note') 'no older card takeover'
Assert-True (@(Select-TransferMessages $rows 6 'latest' '')[0].Item.RuntimeKey -eq 'note') 'latest'
Assert-True (Test-SelectedTransferRow $rows[2] $chosen) 'selected'
Assert-True (-not (Test-SelectedTransferRow (Make-Row $card 'other') $chosen)) 'row moved'
Assert-True (-not (Test-SelectedTransferRow (Make-Row '不同' 'new') $chosen)) 'row recycled'
$before = New-Object 'System.Collections.Generic.HashSet[long]'
[void]$before.Add(4)
$owner = Make-Win 1 '微信'
Assert-True (Test-RecordPopup (Make-Win 2 '小周的聊天记录') $owner $before $card) 'matching popup'
Assert-True (-not (Test-RecordPopup (Make-Win 3 '小李的聊天记录') $owner $before $card)) 'wrong popup'
Assert-True (-not (Test-RecordPopup (Make-Win 4 '小周的聊天记录') $owner $before $card)) 'old popup'
Assert-True (-not (Test-RecordPopup (Make-Win 5 '设置') $owner $before $card)) 'unrelated popup'

$a = Make-Row '收到' 'a'
$b = Make-Row '第一组' 'b'
$c = Make-Row '收到' 'c'
$d = Make-Row '第二组' 'd'
$e = Make-Row '结束' 'e'
$samplePages = @(@($a,$b), @($b,$c,$d), @($d,$e))
$text = Mock-Capture $samplePages
Assert-True (-not $result.incomplete -and ($text -split '\n' -join '|') -ceq '收到|第一组|收到|第二组|结束') 'all pages, repeated text and overlap'
$r1 = Make-Row '好' 'r1'
$r2 = Make-Row '好' 'r2'
$r3 = Make-Row '好' 'r3'
$text = Mock-Capture @(@($r1,$r2), @($r2,$r3))
Assert-True (-not $result.incomplete -and ($text -split '\n' -join '|') -ceq '好|好|好') 'adjacent repeated rows'
$text = Mock-Capture $samplePages 2
Assert-True ($result.incomplete -and -not $text -and $result.warning) 'page limit'
$text = Mock-Capture @(@($a,$b), @($d,$e))
Assert-True ($result.incomplete -and -not $text) 'skipped page'
$text = Mock-Capture @(,@($a,$b)) 5 0
Assert-True ($result.incomplete -and -not $text) 'stuck scrollbar'
$text = Mock-Capture @(,@($a,$b)) 5 42
Assert-True ($result.incomplete -and -not $text) 'cannot reach first page'
$pair = Make-Row $card 'inner'
$text = Mock-Capture @(@($a,$pair), @($pair,$e))
Assert-True (-not $result.incomplete -and $script:NestedOpenedCount -eq 1 -and $text -match '(?s)收到.+【嵌套记录.+内层消息.+【/嵌套记录】.+结束') 'nested record in place'
$text = Mock-Capture @(,@($a,$pair,$e)) 10 -1 $true
Assert-True ($result.incomplete -and -not $text) 'missing nested popup'
$text = Mock-Capture @(,@($a,(Make-Row $card 'clipped' 446)))
Assert-True ($result.incomplete -and -not $text) 'clipped nested record'
'PASS'
`;

test("WeChat capture selects the requested card and proves complete page traversal without touching a desktop", {
  skip: process.platform !== "win32",
}, () => {
  const result = spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "[Console]::InputEncoding=[Text.UTF8Encoding]::new();[Console]::OutputEncoding=[Text.UTF8Encoding]::new();. ([scriptblock]::Create([Console]::In.ReadToEnd()))",
  ], {
    input: mock,
    windowsHide: true,
    env: { ...process.env, WX_TEST_SCRIPT: fileURLToPath(new URL("../../scripts/capture-wechat-record.ps1", import.meta.url)) },
    encoding: "utf8",
    timeout: 22_000,
  });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.equal(result.stdout.trim(), "PASS");
});

