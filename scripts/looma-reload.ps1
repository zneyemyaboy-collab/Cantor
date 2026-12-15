# Reload only the child. The scheduler and the owner's recovery loop must
# survive even when the client disappears before receiving the acknowledgment.
function Get-LoomaReloadHealth {
  param([string]$Base)
  $res = Invoke-WebRequest -UseBasicParsing -Uri "$Base/health?lite=1" -TimeoutSec 3 -MaximumRedirection 0 -Headers @{ 'X-Cantor-Probe' = 'host' }
  $info = $res.Content | ConvertFrom-Json
  if ($res.StatusCode -ne 200 -or $info.ok -ne $true -or $info.service -ne 'agent-control' -or
      -not $info.bootId -or -not $info.instanceId -or -not $info.lineId) { throw '服务身份无法确认。' }
  [PSCustomObject]@{ Boot = $info.bootId; Instance = $info.instanceId; Line = $info.lineId
    Work = [string]$res.Headers['X-Cantor-Work']; Reload = [string]$res.Headers['X-Cantor-Reload'] }
}

function Get-LoomaReloadOwner {
  param($Task, [int]$Port, [string]$RepositoryRoot, [string]$LogDir)
  $action = $Task.Actions[0]
  if ($Task.State -ne 'Running' -or $Task.Actions.Count -ne 1 -or
      [IO.Path]::GetFileName($action.Execute) -notlike 'LoomaHiddenHost*.exe' -or
      $action.WorkingDirectory -ne $RepositoryRoot -or $action.Arguments -notmatch "(?:^|\s)--port\s+$Port(?:\s|$)" -or
      $action.Arguments -notmatch ('(?:^|\s)--root "' + [regex]::Escape($RepositoryRoot) + '"(?:\s|$)')) {
    throw '当前守护与本项目不匹配，未执行重载。'
  }
  $state = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $LogDir 'daemon-state.json') | ConvertFrom-Json
  if (-not $state.hostPid -or -not $state.nodePid) { throw '守护还在准备，未确认进程。' }
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$state.hostPid)"
  $node = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$state.nodePid)"
  $listener = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop |
    Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::') })
  if ($parent.ExecutablePath -ne $action.Execute -or $node.Name -ne 'node.exe' -or $node.ParentProcessId -ne $parent.ProcessId -or
      $listener.Count -ne 1 -or $listener[0].OwningProcess -ne $node.ProcessId) {
    throw '端口与守护进程归属不符。'
  }
  return $state
}

function Invoke-LoomaReload {
  param($Task, [int]$Port, [string]$RepositoryRoot, [string]$LogDir)
  if ($env:AGENT_CONTROL_DAEMON_CONTROL -eq '1' -and $env:PORT -eq [string]$Port) {
    throw '请从独立终端执行，当前会话保持运行。'
  }
  $scope = @{ Task = $Task; Port = $Port; RepositoryRoot = $RepositoryRoot; LogDir = $LogDir }
  $owner = Get-LoomaReloadOwner @scope
  $base = "http://127.0.0.1:$Port"
  $before = Get-LoomaReloadHealth $base
  if ($before.Reload -cne 'supervised-node-v1') { throw '该版本尚不支持守护重载。请保留当前连接，新版本在下次正常登录后生效。' }
  if ($before.Work -cne 'idle') { throw '还有任务或状态未确认，已保留现有连接。' }
  $payload = @{ reason = 'manual'; bootId = $before.Boot } | ConvertTo-Json -Compress
  # Exactly one request. Never issue a second write after a timeout or kill a process.
  try {
    $receipt = Invoke-RestMethod -Uri "$base/api/update/restart" -Method Post -Body $payload -ContentType 'application/json' -MaximumRedirection 0 -TimeoutSec 10
    if (-not $receipt.ok -or -not $receipt.restarting -or $receipt.bootId -cne $before.Boot) { throw '服务未确认重载。' }
  } catch {
    if ($_.Exception.Response) { throw '服务拒绝重载，请确认任务已结束。未执行强制重启。' }
    Write-Warning '未收到确切回执，仅继续核对运行状态。'
  }
  $nextStatus = 0
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.Elapsed.TotalSeconds -lt 45) {
    Start-Sleep -Milliseconds 350
    try { $after = Get-LoomaReloadHealth $base } catch { continue }
    if ($after.Line -cne $before.Line -or $after.Instance -cne $before.Instance) { throw '服务身份发生变化，已停止核对。' }
    if ($after.Boot -ceq $before.Boot) {
      if (-not $nextStatus -or $clock.Elapsed.TotalSeconds -ge $nextStatus) {
        $nextStatus = $clock.Elapsed.TotalSeconds + 2
        try { $status = Invoke-RestMethod -Uri "$base/api/update" -MaximumRedirection 0 -TimeoutSec 2 } catch { continue }
        if ($status.phase -eq 'error' -and $status.restartPending -eq $false) { throw '服务取消重载，原连接保持运行。' }
      }
      continue
    }
    $latest = Get-LoomaReloadOwner @scope
    if ($latest.hostPid -ne $owner.hostPid -or $latest.nodePid -eq $owner.nodePid) { throw '守护或服务进程不符。' }
    Write-Host '已确认同一守护下的新服务健康上线。' -ForegroundColor Green
    return
  }
  throw '未确认新服务上线。请检查运行状态，未重复发送或强制停止。'
}
