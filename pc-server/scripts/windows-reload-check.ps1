# Only exercise in-memory task, network and ownership doubles. Never contact the real service.
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'scripts\looma-reload.ps1')
function Start-Sleep { param($Milliseconds) }
function Get-LoomaReloadOwner {
  [PSCustomObject]@{hostPid = 10; nodePid = 11 + $script:posts}
}
function Get-LoomaReloadHealth {
  $sent = $script:posts -gt 0
  [PSCustomObject]@{
    Line = if ($sent -and $case -eq 'mismatch') { 'other' } else { 'same' }
    Instance = 'desktop'
    Boot = if ($sent -and $case -ne 'lateBusy') { 'new' } else { 'old' }
    Work = if ($case -eq 'busy') { 'busy' } elseif ($case -ne 'unknown') { 'idle' } else { $null }
    Reload = if ($case -ne 'legacy') { 'supervised-node-v1' } else { $null }
  }
}
function Invoke-RestMethod {
  param($Uri, $Method, $Body, $ContentType, $MaximumRedirection, $TimeoutSec)
  if ($Uri -eq 'http://127.0.0.1:12345/api/update') { return @{phase='error';restartPending=$false} }
  if ($Uri -ne 'http://127.0.0.1:12345/api/update/restart' -or $Method -ne 'Post' -or
      ($Body | ConvertFrom-Json).bootId -ne 'old') { throw 'Unexpected request' }
  $script:posts++
  if ($case -eq 'lostReceipt') { throw 'Connection interrupted' }
  return @{ ok=$true; restarting=$true; bootId='old' }
}
foreach ($case in 'legacy','unknown','busy','mismatch','lateBusy','lostReceipt','accepted') {
  $script:posts = 0
  $ok = $false
  try { Invoke-LoomaReload -Port 12345; $ok = $true } catch { $reason = $_.Exception.Message }
  $expected = [int]($case -notin 'legacy','unknown','busy')
  if ($script:posts -ne $expected -or $ok -ne ($case -in 'accepted','lostReceipt')) {
    throw "Unexpected result $case ($script:posts requests, success $ok) $reason"
  }
}
Write-Host 'All 7 simulated Windows reload scenarios passed.'
