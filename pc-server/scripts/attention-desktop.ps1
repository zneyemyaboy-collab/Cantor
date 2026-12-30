# Start only the installed Microsoft Store desktop app for this logged-in user.
# No COM/UI input, no control of a running process, no browser or account data.
[CmdletBinding()]
param(
  [ValidateSet('Probe','Start')][string]$Action='Probe',
  [switch]$IncludeProcessId
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$sessionId=[System.Diagnostics.Process]::GetCurrentProcess().SessionId
function Get-CantorDesktopPresence {
  $apps=@(Get-Process -Name ChatGPT -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $sessionId })
  if ($apps.Count -eq 0) {return 'missing'}
  # A minimized or tray-only process is still running. Never force-close it.
  foreach ($p in $apps) {
    if ($p.Path -and $p.Path -match '[\\/]OpenAI\.Codex_[^\\/]+__2p2nqsd0c76g0[\\/]app[\\/]ChatGPT\.exe$') {
      if ($IncludeProcessId -and $Action -eq 'Probe') {return "running:$($p.Id)"}
      return 'running'
    }
  }
  return 'unknown'
}
try {
  if ($sessionId -eq 0 -or -not [Environment]::UserInteractive) {return 'unavailable'}
  $presence=Get-CantorDesktopPresence
  if ($presence -ne 'missing') {return $presence}
  $family='OpenAI.Codex_2p2nqsd0c76g0'
  $package=@(Get-AppxPackage -Name 'OpenAI.Codex' | Where-Object {
    $_.PackageFamilyName -ceq $family -and $_.Status -eq 'Ok' -and -not $_.IsDevelopmentMode
  })
  if ($package.Count -ne 1) {return 'unavailable'}
  $manifest=Get-AppxPackageManifest -Package $package[0].PackageFullName
  $matchesApp=@($manifest.Package.Applications.Application | Where-Object {
    $_.Id -ceq 'App' -and $_.Executable -match '^app[\\/]ChatGPT\.exe$'
  })
  if ($matchesApp.Count -ne 1 -or -not (Test-Path -LiteralPath (Join-Path $package[0].InstallLocation 'app\ChatGPT.exe'))) {
    return 'unavailable'
  }
  if ($Action -eq 'Probe') {return 'missing'}
  $mutex=[System.Threading.Mutex]::new($false, 'Local\CantorAttentionDesktopLaunch')
  $owned=$false
  try {
    $owned=$mutex.WaitOne(0)
    if (-not $owned) {return 'starting'}
    $presence=Get-CantorDesktopPresence
    if ($presence -ne 'missing') {return $presence}
    $shell=Join-Path $env:SystemRoot 'explorer.exe'
    Start-Process -FilePath $shell -ArgumentList ("shell:AppsFolder\" + $family + "!App") -WindowStyle Hidden
    for ($i=0; $i -lt 16; $i++) {
      Start-Sleep -Milliseconds 500
      if ((Get-CantorDesktopPresence) -eq 'running') {return 'started'}
    }
    return 'starting'
  } finally {
    if ($owned) {$mutex.ReleaseMutex()}
    $mutex.Dispose()
  }
} catch {return 'unknown'}
