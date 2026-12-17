# Read-only Windows preflight. Never request names, values, text or screenshots.
# A list control is only a candidate, not proof of pinned-chat coverage.
[CmdletBinding()]
param([ValidateRange(10, 2000)][int]$MaxControls = 350)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition)
$results = foreach ($app in 'Weixin', 'QQ') {
    $ids = @(Get-Process -Name $app -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    $types = @{}
    $scanned = $visible = $matched = $errors = 0
    $queue = New-Object System.Collections.Queue
    foreach ($window in $windows) {
        try {
            if ($ids -notcontains $window.Current.ProcessId) { continue }
            $matched++
            if ($window.Current.IsOffscreen) { continue }
            $visible++
            $queue.Enqueue($window)
        } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
    }
    while ($queue.Count -gt 0 -and $scanned -lt $MaxControls) {
        $parent = $queue.Dequeue()
        try {
            $child = $walker.GetFirstChild($parent)
            while ($null -ne $child -and $scanned -lt $MaxControls) {
                $scanned++
                if ($ids -contains $child.Current.ProcessId) {
                    $key = $child.Current.ControlType.ProgrammaticName.Replace('ControlType.', '')
                    $types[$key] = 1 + [int]$types[$key]
                    $queue.Enqueue($child)
                }
                if ($scanned -ge $MaxControls) { break }
                $child = $walker.GetNextSibling($child)
            }
        } catch [System.Runtime.InteropServices.COMException] { $errors++ }
          catch [System.Windows.Automation.ElementNotAvailableException] { $errors++ }
    }
    $status = if ($ids.Count -eq 0) { 'not_running' }
        elseif ($windows.Count -eq 0) { 'desktop_unavailable' }
        elseif ($visible -eq 0) { 'no_visible_window' }
        elseif ($types['List'] -or $types['ListItem'] -or $types['DataGrid']) { 'list_candidate' }
        else { 'list_unconfirmed' }
    [pscustomobject]@{
        app = $app
        status = $status
        matchedWindows = $matched
        visibleWindows = $visible
        controlCounts = $types
        limitReached = ($scanned -ge $MaxControls)
        readErrors = $errors
    }
}
ConvertTo-Json -InputObject @($results) -Depth 4
