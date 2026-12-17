# Per-user Native Messaging host for the unpacked Cantor Dot extension.
# No browser policy, startup registration, external service or administrator access.
[CmdletBinding()]
param([ValidateSet('Check','Install','Remove')][string]$Action = 'Check')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$extension = Join-Path $root 'dot-extension'
$id = 'lagfojfbncdailbficnmgamkodcpmdjl'
$name = 'com.cantor.dot'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
$folder = Join-Path $env:LOCALAPPDATA 'Cantor\Dot'
$manifest = Join-Path $folder "$name.json"
$launcher = Join-Path $folder 'cantor-dot.cmd'
$entry = Join-Path $PSScriptRoot 'dot-native.mjs'
$utf8 = [Text.UTF8Encoding]::new($false)
function Get-CantorDotRegistration {
  if (Test-Path -LiteralPath $key) { return (Get-Item -LiteralPath $key).GetValue('') }
  return $null
}
$registered = Get-CantorDotRegistration
if ($registered -and $registered -ne $manifest) { throw 'A different native host already owns this name.' }
if ($Action -eq 'Remove') {
  if ($registered -eq $manifest) {
    $reg = Get-Item -LiteralPath $key
    if ($reg.SubKeyCount -or $reg.ValueCount -gt 1) { throw 'Unexpected registry data. Left unchanged.' }
    Remove-Item -LiteralPath $key
  }
  if ((Test-Path -LiteralPath $manifest) -and (Test-Path -LiteralPath $launcher)) {
    $old = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($old.name -eq $name -and $old.path -eq $launcher -and
        (Get-Content -LiteralPath $launcher -Raw) -match 'Cantor Dot launcher') {
      Remove-Item -LiteralPath $launcher
      Remove-Item -LiteralPath $manifest
    }
  }
  Write-Output 'Removed the per-user host. Remove the extension separately in Chrome.'
  return
}
$ext = Get-Content -LiteralPath (Join-Path $extension 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$sha = [Security.Cryptography.SHA256]::Create()
try { $hash = $sha.ComputeHash([Convert]::FromBase64String($ext.key)) } finally { $sha.Dispose() }
$actual = -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
if ($actual -cne $id -or !(Test-Path -LiteralPath $entry)) { throw 'Extension identity or host source mismatch.' }
# Resolve the persistent Node installation, never an fnm_multishells shim.
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if ($node -match 'fnm_multishells') {
  $version = (& $node --version).Trim()
  $candidate = Join-Path $env:APPDATA "fnm\node-versions\$version\installation\node.exe"
  if (!(Test-Path -LiteralPath $candidate)) { throw 'A persistent Node.js 22 or newer installation is required.' }
  $node = $candidate
}
if ((& $node -p "Number(process.versions.node.split('.')[0])") -as [int] -lt 22) { throw 'Node.js 22 or newer required.' }
if (($node + $entry + $launcher) -match '[%!"\r\n]') { throw 'Unsupported launcher path.' }
$cmd = @('@echo off','rem Cantor Dot launcher','@setlocal DisableDelayedExpansion','@chcp 65001 >nul',
  ('@"{0}" "{1}" "%~1"' -f $node, $entry)) -join [Environment]::NewLine
$json = [ordered]@{
  name = $name
  description = 'Cantor Dot single-tab bridge'
  path = $launcher
  type = 'stdio'
  allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json
if ($Action -eq 'Install') {
  if ((Test-Path -LiteralPath $launcher) -and !((Get-Content -LiteralPath $launcher -Raw) -match 'Cantor Dot launcher')) { throw 'Launcher path is occupied.' }
  if ((Test-Path -LiteralPath $manifest) -and !((Get-Content -LiteralPath $manifest -Raw) -match 'Cantor Dot single-tab bridge')) { throw 'Manifest path is occupied.' }
  New-Item -Path $folder -ItemType Directory -Force | Out-Null
  [IO.File]::WriteAllText($launcher, $cmd + [Environment]::NewLine, $utf8)
  [IO.File]::WriteAllText($manifest, $json, $utf8)
  if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
  Set-Item -LiteralPath $key -Value $manifest
  if ((Get-CantorDotRegistration) -ne $manifest) { throw 'Native host registration failed.' }
}
$sameManifest = $false
if (Test-Path -LiteralPath $manifest) {
  try {
    # Windows PowerShell and PowerShell 7 indent JSON differently.
    $actualJson = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json -ErrorAction Stop | ConvertTo-Json -Depth 8 -Compress
    $sameManifest = $actualJson -ceq ($json | ConvertFrom-Json | ConvertTo-Json -Depth 8 -Compress)
  } catch { $sameManifest = $false }
}
$ok = (Get-CantorDotRegistration) -eq $manifest -and (Test-Path -LiteralPath $manifest) -and
  (Test-Path -LiteralPath $launcher) -and ([IO.File]::ReadAllText($launcher).TrimEnd() -ceq $cmd) -and
  $sameManifest
[pscustomobject]@{ HostReady = $ok; NativeName = $name; ExtensionFolder = $extension; Node = (& $node --version) }
