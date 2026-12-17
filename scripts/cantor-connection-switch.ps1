# One user-requested transition from a legacy supervised host. Run separately
# from the host's process tree, never on a timer or on a future login.
[CmdletBinding()]
param(
  [ValidateSet('Check','Arm','Watch','Status')][string]$Mode='Check',
  [string]$ThreadId,
  [string]$TurnId,
  [string]$ExpectedBoot,
  [string]$WorkerName
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$repo=Split-Path -Parent $PSScriptRoot
$logs=Join-Path $env:LOCALAPPDATA 'Looma\logs'
$resultFile=Join-Path $logs 'desktop-connection-switch.json'
$service='LoomaRemoteDaemon'
$base='http://127.0.0.1:43310'
$uuid='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
. (Join-Path $PSScriptRoot 'looma-reload.ps1')

function Write-CantorSwitchState([string]$State,[bool]$Switched=$false,[bool]$Relay=$false) {
  $data=[ordered]@{state=$State;updated=(Get-Date).ToUniversalTime().ToString('o');newBoot=$Switched;relayHealthy=$Relay}
  [IO.File]::WriteAllText($resultFile,($data|ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
}
function Get-CantorSwitchTurn([string]$Id) {
  if($Id -notmatch $uuid){throw 'invalid thread'}
  $paths=@(Get-ChildItem -LiteralPath (Join-Path $HOME '.codex\sessions') -File -Filter "*-$Id.jsonl" -Recurse)
  if($paths.Count -ne 1){throw 'missing unique transcript'}
  $latest=Select-String -LiteralPath $paths[0].FullName -Encoding UTF8 -Pattern '^.{0,128}"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted)"' | Select-Object -Last 1
  if(!$latest){throw 'missing turn marker'}
  $record=($latest.Line | ConvertFrom-Json).payload
  if($record.turn_id -notmatch $uuid){throw 'missing turn id'}
  return [pscustomobject]@{Kind=$record.type;Id=$record.turn_id}
}
function Get-CantorSwitchOwner {
  $task=Get-ScheduledTask -TaskName $service -TaskPath '\'
  $user=[Security.Principal.WindowsIdentity]::GetCurrent()
  if(!$task.Settings.Enabled -or !$task.Settings.AllowDemandStart -or
      $task.Principal.UserId -notin @($user.Name,$user.User.Value,$env:USERNAME) -or
      $task.Principal.LogonType -ne 'Interactive' -or $task.Principal.RunLevel -ne 'Limited') {throw 'unexpected scheduler context'}
  $owner=Get-LoomaReloadOwner -Task $task -Port 43310 -RepositoryRoot $repo -LogDir $logs
  if((Get-Process -Id $owner.hostPid).SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'session changed'}
  $runtime=(Get-Process -Id $owner.nodePid).Path
  if (!$runtime -or !$task.Actions[0].Arguments.Contains($runtime) -or !(Test-Path -LiteralPath $runtime -PathType Leaf) -or
      !(Test-Path -LiteralPath (Join-Path $repo 'pc-server\src\server.mjs') -PathType Leaf)) {throw 'missing restart target'}
  return [pscustomobject]@{HostPid=$owner.hostPid;NodePid=$owner.nodePid;Exe=$task.Actions[0].Execute;Args=$task.Actions[0].Arguments}
}
function Get-CantorSwitchJson([string]$Route) {
  return Invoke-RestMethod -Uri "$base$Route" -Method Get -MaximumRedirection 0 -TimeoutSec 6
}
function Test-CantorSwitchIdle {
  $health=Get-LoomaReloadHealth $base
  if($health.Boot -cne $ExpectedBoot -or $health.Reload){throw 'host changed'}
  if($health.Work -cne 'idle'){return $false}
  $info=Get-CantorSwitchJson '/api/telemetry'
  if($null -eq $info.totals.runningCount -or $null -eq $info.totals.queuedCount -or
    $info.totals.runningCount -ne 0 -or $info.totals.queuedCount -ne 0){return $false}
  $update=Get-CantorSwitchJson '/api/update'
  if($update.checking -ne $false -or $update.updating -ne $false -or $update.restartPending -ne $false){return $false}
  $health=Get-LoomaReloadHealth $base
  return ($health.Boot -ceq $ExpectedBoot -and $health.Work -ceq 'idle' -and !$health.Reload)
}
if($Mode -eq 'Status'){
  if(Test-Path -LiteralPath $resultFile){Get-Content -LiteralPath $resultFile -Raw -Encoding UTF8}
  else{'{"state":"not-scheduled"}'}
  return
}
if($Mode -in @('Check','Arm')) {
  $before=Get-LoomaReloadHealth $base
  $owner=Get-CantorSwitchOwner
  $current=Get-CantorSwitchTurn $env:CODEX_THREAD_ID
  if($before.Boot -notmatch $uuid -or $before.Reload -or $before.Work -cne 'busy' -or $current.Kind -ne 'task_started'){throw 'not a running turn on a legacy server'}
  $ExpectedBoot=$before.Boot
  if($Mode -eq 'Check'){
    [pscustomobject]@{ownerVerified=$true;activeTurn=$true;wouldSwitchNow=(Test-CantorSwitchIdle)}
    return
  }
  $name='Cantor-Connection-Switch-'+[guid]::NewGuid().ToString('N')
  $argsLine='-NoProfile -NonInteractive -WindowStyle Hidden -File "'+$PSCommandPath+'" -Mode Watch -ThreadId '+$env:CODEX_THREAD_ID+' -TurnId '+$current.Id+' -ExpectedBoot '+$before.Boot+' -WorkerName '+$name
  $action=New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $argsLine -WorkingDirectory $repo
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent().Name
  $user=New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
  $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 16) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $job=New-ScheduledTask -Action $action -Principal $user -Settings $settings -Description 'One-time Cantor desktop connection refresh after the approved turn completes and all work is idle.'
  Register-ScheduledTask -TaskName $name -InputObject $job | Out-Null
  try {Start-ScheduledTask -TaskName $name}
  catch {Unregister-ScheduledTask -TaskName $name -Confirm:$false; throw}
  return
}
if ($Mode -ne 'Watch' -or $ThreadId -notmatch $uuid -or $TurnId -notmatch $uuid -or $ExpectedBoot -notmatch $uuid -or
    $WorkerName -notmatch '^Cantor-Connection-Switch-[a-f0-9]{32}$' -or $env:AGENT_CONTROL_DAEMON_CONTROL -eq '1'){throw 'invalid switch context'}
function Test-CantorSwitchJob {
  $watcher=Get-ScheduledTask -TaskName $WorkerName -TaskPath '\'
  return ($watcher.Actions.Count -eq 1 -and $watcher.Actions[0].Arguments.Contains($PSCommandPath) -and
      $watcher.Actions[0].Arguments.Contains($TurnId) -and $watcher.Actions[0].Arguments.Contains($ExpectedBoot))
}
try {
  if (!(Test-CantorSwitchJob)) {throw 'unexpected worker'}
  $owner=Get-CantorSwitchOwner
  $before=Get-LoomaReloadHealth $base
  if ($before.Boot -cne $ExpectedBoot -or $before.Reload) {throw 'host changed'}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  Write-CantorSwitchState 'waiting-for-completion'
  $ready=$false
  while ($watch.Elapsed.TotalMinutes -lt 10) {
    Start-Sleep -Seconds 5
    $h=Get-LoomaReloadHealth $base
    if($h.Boot -cne $ExpectedBoot -or $h.Reload -or $h.Work -notin @('idle','busy')){throw 'changed or unknown host'}
    if ($h.Work -ne 'idle') {continue}
    $marker=Get-CantorSwitchTurn $ThreadId
    if ($marker.Id -cne $TurnId -or $marker.Kind -eq 'turn_aborted'){Write-CantorSwitchState 'cancelled-turn-changed';return}
    if ($marker.Kind -ne 'task_complete') {continue}
    if (!(Test-CantorSwitchIdle)) {Write-CantorSwitchState 'cancelled-busy';return}
    Write-CantorSwitchState 'checking-idle'
    Start-Sleep -Seconds 7
    $latest=Get-CantorSwitchOwner
    $last=Get-CantorSwitchTurn $ThreadId
    if ($latest.HostPid -ne $owner.HostPid -or $latest.NodePid -ne $owner.NodePid -or $latest.Exe -cne $owner.Exe -or
        $latest.Args -cne $owner.Args -or $last.Kind -ne 'task_complete' -or $last.Id -cne $TurnId -or !(Test-CantorSwitchIdle)) {
      Write-CantorSwitchState 'cancelled-recheck';return
    }
    $ready=$true
    break
  }
  if (!$ready) {Write-CantorSwitchState 'cancelled-timeout';return}
  # Never terminate a process. Use the existing supervisor's graceful-stop
  # switch, then bring the same unmodified user task back even on a timeout.
  Write-CantorSwitchState 'switching'
  if (!(Test-CantorSwitchIdle)) {Write-CantorSwitchState 'cancelled-last-probe';return}
  $signal=Start-Process -FilePath $owner.Exe -ArgumentList @('--port','43310','--stop') -WindowStyle Hidden -WorkingDirectory $repo -PassThru
  # A timeout waiting for the signal process is not evidence that the
  # supervisor is still up. Always observe the original scheduled task.
  try { $null=$signal.WaitForExit(5000) } catch {}
  $started=$false
  for($i=0;$i -lt 45;$i++){
    Start-Sleep -Seconds 1
    try { $task=Get-ScheduledTask -TaskName $service -TaskPath '\' } catch {continue}
    if($task.Actions[0].Execute -cne $owner.Exe -or $task.Actions[0].Arguments -cne $owner.Args){throw 'service definition changed'}
    if($task.State -eq 'Ready') {
      try {Start-ScheduledTask -TaskName $service -TaskPath '\'} catch {continue}
      $started=$true
      break
    }
    if($task.State -eq 'Running' -and !(Get-Process -Id $owner.hostPid -ErrorAction SilentlyContinue)) {
      try {
        $check=Get-LoomaReloadHealth $base
        if ($check.Boot -cne $ExpectedBoot -and $check.Instance -ceq $before.Instance) {$started=$true;break}
      } catch {}
    }
  }
  if (!$started) {Write-CantorSwitchState 'check-host';return}
  $newBoot=$false
  for($i=0;$i -lt 40;$i++){
    Start-Sleep -Seconds 2
    try {
      $after=Get-LoomaReloadHealth $base
      if ($after.Boot -ceq $ExpectedBoot -or $after.Instance -cne $before.Instance -or $after.Line -cne $before.Line){continue}
      if (!$newBoot) {
        $new=Get-CantorSwitchOwner
        if ($new.NodePid -eq $owner.NodePid) {continue}
        $newBoot=$true
        Write-CantorSwitchState 'new-host-online' $true
      }
      $relay=Get-CantorSwitchJson '/api/tunnel'
      if($relay.state -eq 'running' -and $relay.healthState -eq 'healthy'){
        Write-CantorSwitchState 'host-and-relay-online' $true $true;return
      }
    } catch {}
  }
  Write-CantorSwitchState 'verify-recovery' $newBoot
} catch { Write-CantorSwitchState 'stopped-check-required' }
finally {
  if (Test-CantorSwitchJob) { Unregister-ScheduledTask -TaskName $WorkerName -TaskPath '\' -Confirm:$false }
}
