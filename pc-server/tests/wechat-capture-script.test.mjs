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
$commands = foreach ($scriptName in 'capture-wechat-record.ps1','wechat-record-uia.ps1','wechat-record-media.ps1') {
  $path = Join-Path (Split-Path -Parent $env:WX_TEST_SCRIPT) $scriptName
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
  if ($errors) { throw $errors[0].Message }
  $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)
}
$allow = @(
  'Get-WeChatFileCardInfo',
  'Test-TransferHeading', 'Test-MergedTransferCard', 'Select-TransferMessages', 'Test-SelectedTransferRow',
  'Test-RecordPopup', 'Open-SelectedRecord', 'Find-SameRecordRow', 'Normalize-WeChatLineForOverlap', 'Set-CaptureIncomplete', 'Test-WeChatControlTree',
  'Test-WeChatLoadingRows', 'Get-RecordPage', 'Get-RecordOverlap', 'Read-RecordFromTop', 'Read-NestedRecord', 'Capture-RecordWindowAllPages'
)
$defs = @($commands | Where-Object { $_.Name -in $allow })
if ($defs.Count -ne $allow.Count) { throw 'Missing test functions' }
foreach ($def in $defs) { . ([scriptblock]::Create($def.Extent.Text)) }

Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
public class WxNative {
  public static int active;
  public static bool clicked;
  public static int clicks, succeedAfter;
  public static void ForceForeground(int id) { active = id; }
  public static int GetForegroundWindow() { return active; }
  public static int GetPhysicalWindowRect(int id) { return id; }
  public static void ClickAt(int x, int y, bool twice) { clicked = ++clicks >= succeedAfter; if(clicked) active = 2; }
}
"@
function Assert-True($Value, $Name) { if (-not $Value) { throw "Assertion failed: $Name" } }
foreach ($ext in 'wps','WPT','et','ett','dps','DPT','docx','pdf') {
  $info = Get-WeChatFileCardInfo ("文件 示例." + $ext + " 291.7K未下载")
  Assert-True ($info.Name -ceq "示例.$ext" -and -not $info.Inferred) "complete extension $ext"
  Assert-True ([math]::Abs($info.ExpectedMb - 291.7/1024) -lt 0.000001) 'compact file size'
}
$info = Get-WeChatFileCardInfo ("[文件]Project 1.step" + [char]10 + "2.3 MB 未下载")
Assert-True ($info.Inferred -and $info.Name -ceq "Project 1.step" -and $info.ExpectedMb -eq 2.3) 'metadata for an unfamiliar extension'
$info = Get-WeChatFileCardInfo "draft.wpsx 512B"
Assert-True ($info.Inferred -and $info.Name -ceq "draft.wpsx" -and $info.ExpectedMb -eq 512/1048576.0) 'do not truncate the extension'
foreach ($line in '示例.wpsx','Alice：示例.wps 12K','Alice: [文件]示例.wps 12K','|quoted.wps 12KB','请访问 example.com','草稿.step 过几天再下载') {
  Assert-True ($null -eq (Get-WeChatFileCardInfo $line)) 'ignore references'
}
function Start-Sleep {}
function Test-FileTransferChat { return $true }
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
  if ($script:LoadingTicks -gt 0) {
    $script:LoadingTicks--
    return @((Make-Row '第一条' 'one'),(Make-Row '图片加载中…' 'two'))
  }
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
  [WxNative]::clicks = 0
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
Assert-True ($null -eq (Find-SameRecordRow $pair @((Make-Row $card 'different')))) 'same text with different runtime key'
Assert-True ($null -eq (Find-SameRecordRow $pair @((Make-Row '另一条' 'inner')))) 'stale runtime key'
Assert-True ((Find-SameRecordRow $pair @((Make-Row $card 'inner' 196))).Rect.Top -eq 196) 'refresh geometry'
Assert-True ($null -eq (Find-SameRecordRow (Make-Row $card '') @($pair,$pair))) 'ambiguous card without key'
$script:Pages = @(,@($a,$pair))
$script:PageIndex = 0
$Selection = 'latest'
$RecentCount = 6
$TargetKeyword = ''
[WxNative]::active = 1
[WxNative]::succeedAfter = 1
$opened = Open-SelectedRecord $owner $pair (Find-MessageListControl 1) -Transfer
Assert-True ($opened.HwndInt -eq 2) 'open identified transfer card'
[WxNative]::active = 1
[WxNative]::clicked = $false
$script:Pages = @(,@($a,$pair,$e))
$opened = Open-SelectedRecord $owner $pair (Find-MessageListControl 1) -Transfer
Assert-True (-not $opened -and -not [WxNative]::clicked) 'newer message after selection stops replay'
[WxNative]::succeedAfter = 2
$text = Mock-Capture @(,@($a,$pair,$e))
Assert-True (-not $result.incomplete -and [WxNative]::clicks -eq 2 -and $text -match '内层消息') 'recover lost first click'
[WxNative]::succeedAfter = 1
$text = Mock-Capture @(@($a,$pair), @($pair,$e))
Assert-True (-not $result.incomplete -and $script:NestedOpenedCount -eq 1 -and $text -match '(?s)收到.+【嵌套记录.+内层消息.+【/嵌套记录】.+结束') 'nested record in place'
$text = Mock-Capture @(,@($a,$pair,$e)) 10 -1 $true
Assert-True ($result.incomplete -and -not $text) 'missing nested popup'
$text = Mock-Capture @(,@($a,(Make-Row $card 'clipped' 446)))
Assert-True ($result.incomplete -and -not $text) 'clipped nested record'
Assert-True (Test-WeChatLoadingRows @((Make-Row '接收中 46%'))) 'receiving file not final'
Assert-True (Test-WeChatLoadingRows @((Make-Row '正文'),(Make-Row ''))) 'blank media row cannot be silently dropped'
Assert-True (-not (Test-WeChatLoadingRows @((Make-Row '不是加载中'),(Make-Row '收到')))) 'real message text'
$script:LoadingTicks = 7
$text = Mock-Capture @(,@($a,$b))
Assert-True (-not $result.incomplete -and $script:LoadingTicks -eq 0 -and $text -notmatch '加载中') 'waits for a slow media row'
$script:LoadingTicks = 200
$text = Mock-Capture @(,@($a,$b))
Assert-True ($result.incomplete -and -not $text) 'never accept permanent spinner beside a readable row'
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

test("visual host bounds a silent read at 26%, keeps the draft, and lets confirmed transfers continue", {
  skip: process.platform !== "win32",
}, () => {
  // Exercise the actual host reader with a blocked async pipe. Never load
  // WxNative, inspect windows, or start a real capture process.
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$tree = [System.Management.Automation.Language.Parser]::ParseFile($env:WX_TEST_SCRIPT,[ref]$tokens,[ref]$errors)
if ($errors) { throw $errors[0].Message }
$fn = $tree.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-WeChatVisualResult'},$true)
. ([scriptblock]::Create($fn.Extent.Text))
$Selection = 'latest'
Add-Type @"
using System;
using System.Threading.Tasks;
public class FakePipe {
  public FakePipe StandardOutput { get { return this; } }
  public int ExitCode { get { return 0; } }
  public bool WaitForExit(int limit) { return true; }
  public string[] Lines;
  public bool block;
  private int next;
  public Task<string> ReadLineAsync() {
    if (next < Lines.Length) return Task.FromResult(Lines[next++]);
    if (block) return new TaskCompletionSource<string>().Task;
    return Task.FromResult<string>(null);
  }
}
"@
$stalled = New-Object FakePipe
$stalled.Lines = @('@@PROGRESS@@ {"pct":26,"label":"locating"}')
$stalled.block = $true
$failure = Read-WeChatVisualResult $stalled 260 5000 | ConvertFrom-Json
if ($failure.ok -or -not $failure.incomplete -or $failure.warning -notmatch '文件传输助手') { throw 'Missing navigation error' }
$after = New-Object FakePipe
$after.Lines = @('@@PROGRESS@@ {"pct":34,"stage":"ready"}','@@PROGRESS@@ {"pct":0,"stage":"downloading"}')
$after.block = $true
$failure = Read-WeChatVisualResult $after 5000 120 | ConvertFrom-Json
if ($failure.ok -or -not $failure.incomplete -or $failure.warning -notmatch '进度') { throw 'Missing quiet error' }
$ok = New-Object FakePipe
$ok.Lines = @('@@PROGRESS@@ {"pct":26}', '@@PROGRESS@@ {"pct":34,"stage":"ready"}', '{"ok":true,"text":"complete"}')
$answer = Read-WeChatVisualResult $ok 5000 5000 | ConvertFrom-Json
if (-not $answer.ok -or $answer.text -ne 'complete') { throw 'Valid result truncated' }
'PASS'
`;
  const result = spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "[Console]::InputEncoding=[Text.UTF8Encoding]::new();[Console]::OutputEncoding=[Text.UTF8Encoding]::new();. ([scriptblock]::Create([Console]::In.ReadToEnd()))",
  ], {
    input: script, windowsHide: true, encoding: "utf8", timeout: 12000,
    env: { ...process.env, WX_TEST_SCRIPT: fileURLToPath(new URL("../../scripts/capture-wechat-record.ps1", import.meta.url)) },
  });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout.trim(), /PASS$/);
});

