param(
  [switch]$InstallOnly,
  [switch]$BuildOnly,
  [switch]$VerifyOnly,
  [string]$DeviceId
)

$ErrorActionPreference = 'Stop'
if (($BuildOnly -and $InstallOnly) -or ($VerifyOnly -and ($InstallOnly -or $BuildOnly))) { throw '校验、编译和安装模式只能选择一个。' }
$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $AppDir
$DistDir = Join-Path $RootDir 'dist'
$ReceiptFile = Join-Path $AppDir '.sign\cantor-push.json'
$UsingPush = Test-Path -LiteralPath $ReceiptFile
$App = (Get-Content -LiteralPath (Join-Path $AppDir 'AppScope\app.json5') -Encoding UTF8 -Raw | ConvertFrom-Json).app
if ($App.bundleName -ne 'com.agentremote.cantor') { throw '请核实 Cantor 主应用的包名。' }
$SystemNode = (Get-Command -Name 'node.exe' -ErrorAction SilentlyContinue | Select-Object -First 1).Source
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

# 自动查找 DevEco Studio 自带的 hvigorw / hdc / node
$CandidateRoots = @(
  'C:\Program Files\Huawei\DevEco Studio',
  'D:\Program Files\Huawei\DevEco Studio',
  'D:\DevEco Studio',
  "$env:LOCALAPPDATA\Huawei\DevEco Studio"
)

$DevEcoRoot = $CandidateRoots | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $DevEcoRoot) {
  Write-Host '[未检测到 DevEco Studio]' -ForegroundColor Red
  Write-Host '请先安装华为官方 DevEco Studio（HarmonyOS 7.0 推荐 26.0.0 或 6.0+ Release）：'
  Write-Host '  https://developer.huawei.com/consumer/cn/deveco-studio/' -ForegroundColor Cyan
  Write-Host '安装完成后打开本目录 harmony-app 完成一次「自动签名」，再重跑本脚本即可自动产出已签名 .hap 并装到手机。'
  exit 1
}

$Hvigorw = Join-Path $DevEcoRoot 'tools\hvigor\bin\hvigorw.bat'
$Hdc = Get-ChildItem (Join-Path $DevEcoRoot 'sdk') -Recurse -Filter 'hdc.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
$NodeDir = Join-Path $DevEcoRoot 'tools\node'
$JbrDir = Join-Path $DevEcoRoot 'jbr'
$JbrBin = Join-Path $JbrDir 'bin'
if (Test-Path $JbrDir) { $env:JAVA_HOME = $JbrDir }
if (Test-Path $JbrBin) { $env:PATH = "$JbrBin;$env:PATH" }
if (Test-Path $NodeDir) { $env:PATH = "$NodeDir;$env:PATH" }
$env:DEVECO_SDK_HOME = Join-Path $DevEcoRoot 'sdk'

Write-Host "DevEco Studio : $DevEcoRoot" -ForegroundColor Cyan
Write-Host "hvigorw       : $Hvigorw"
Write-Host "hdc           : $Hdc"

if ($UsingPush) {
  if (-not ($InstallOnly -or $VerifyOnly)) {
    if (!$SystemNode) { throw '已启用推送，请安装 Node.js 后编译。' }
    $env:DEVECO_STUDIO_HOME = $DevEcoRoot
    & $SystemNode (Join-Path $RootDir 'pc-server\scripts\build-push-hap.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Cantor 合并版编译失败，已取消安装。' }
  }
  $Receipt = Get-Content -LiteralPath $ReceiptFile -Encoding UTF8 -Raw | ConvertFrom-Json
  if ($Receipt.bundle -ne $App.bundleName -or $Receipt.version -ne $App.versionCode -or
      $Receipt.file -cnotmatch '^Cantor-harmony7-v\d+\.\d+\.\d+-[a-f0-9]{10}\.hap$' -or
      [DateTimeOffset]::Parse($Receipt.validUntil) -le [DateTimeOffset]::UtcNow) {
    throw '安装包的应用标识、版本或签名有效期不符合当前工程，请重新签名打包。'
  }
  $OutHap = Join-Path $DistDir $Receipt.file
  if ((Get-FileHash -LiteralPath $OutHap -Algorithm SHA256).Hash -ne $Receipt.sha256) {
    throw '已签名包校验失败，已取消安装。'
  }
} else {
  if (Test-Path -LiteralPath (Join-Path $AppDir 'entry\src\main\resources\rawfile\cantor-push.pub')) {
    throw '发现华为推送登记配置，缺少已验证的构建记录，请使用 build-push-hap.mjs 重新构建。'
  }
  if (-not ($InstallOnly -or $VerifyOnly)) {
    Push-Location $AppDir
    try {
      Write-Host '正在编译并打包鸿蒙 .hap 安装包...' -ForegroundColor Green
      # Some Windows command wrappers cannot resolve Node on a PATH with spaces.
      # Run the same bundled Hvigor entry directly when it is available.
      $BundledNode = Join-Path $NodeDir 'node.exe'
      $HvigorEntry = Join-Path $DevEcoRoot 'tools\hvigor\bin\hvigorw.js'
      $BuildArgs = @('assembleHap', '--mode', 'module', '-p', 'product=default', '--no-daemon', '--no-parallel')
      if ((Test-Path -LiteralPath $BundledNode) -and (Test-Path -LiteralPath $HvigorEntry)) {
        & $BundledNode $HvigorEntry @BuildArgs
      } else {
        & $Hvigorw @BuildArgs
      }
      if ($LASTEXITCODE -ne 0) { throw "hvigorw 编译失败 (ExitCode=$LASTEXITCODE)" }
    } finally {
      Pop-Location
    }
  }

  $SignedHap = Join-Path $AppDir 'entry\build\default\outputs\default\entry-default-signed.hap'
  $UnsignedHap = Join-Path $AppDir 'entry\build\default\outputs\default\entry-default-unsigned.hap'

  $Signed = Get-Item -LiteralPath $SignedHap -ErrorAction SilentlyContinue
  $Unsigned = Get-Item -LiteralPath $UnsignedHap -ErrorAction SilentlyContinue
  # A previous signed output can coexist with a newer unsigned build.
  if ($Signed -and $Signed.Length -gt 0 -and (!$Unsigned -or $Signed.LastWriteTimeUtc -ge $Unsigned.LastWriteTimeUtc)) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $Archive = [IO.Compression.ZipFile]::OpenRead($SignedHap)
    try {
      $Reader = [IO.StreamReader]::new($Archive.GetEntry('module.json').Open())
      try { $Manifest = $Reader.ReadToEnd() | ConvertFrom-Json } finally { $Reader.Dispose() }
      if ($Manifest.app.bundleName -ne $App.bundleName -or $Manifest.app.versionCode -ne $App.versionCode) {
        throw '现有 HAP 属于其他应用或旧版，请先编译。'
      }
    } finally { $Archive.Dispose() }
    $OutHap = Join-Path $DistDir 'Cantor-harmony7-signed.hap'
    if (!$VerifyOnly) { Copy-Item -Force $SignedHap $OutHap }
    if ($VerifyOnly) { $OutHap = $SignedHap } else { Write-Host "[成功] 已签名安装包已导出到 $OutHap" -ForegroundColor Green }
  } elseif ($Unsigned -and $Unsigned.Length -gt 0) {
    if ($BuildOnly) {
      $OutHap = Join-Path $DistDir ('Cantor-harmony7-unsigned-' + $Unsigned.LastWriteTimeUtc.ToString('yyyyMMdd-HHmmssfff') + '.hap')
      Copy-Item -LiteralPath $UnsignedHap -Destination $OutHap -Force
      Write-Host "[编译完成] 未签名，仅供检查，无法直接安装。$OutHap" -ForegroundColor Yellow
      exit 0
    }
    Write-Host "[提示] 仅生成了未签名包 ($UnsignedHap)。请先在 DevEco Studio -> File -> Project Structure -> Signing Configs 勾选「Automatically generate signature」登录华为开发者账号完成自动签名，再重新运行。" -ForegroundColor Yellow
    exit 2
  } else {
    Write-Host '[失败] 未找到生成的 .hap 文件，请检查上面的编译输出。' -ForegroundColor Red
    exit 1
  }

}

if ($VerifyOnly) {
  Write-Host "已校验 Cantor $($App.versionName) $OutHap" -ForegroundColor Green
  exit 0
}

if (-not $BuildOnly) {
  if (-not $Hdc) {
    Write-Host '[提示] 未找到 hdc.exe，请直接在 DevEco Studio 点击右上角绿色 ▶ Run 按钮安装到手机。' -ForegroundColor Yellow
    exit 3
  }
  Write-Host '检查已连接的华为鸿蒙手机...' -ForegroundColor Cyan
  $targets = @(& $Hdc list targets -v | Where-Object { $_ -match '^\S+\s+\S+\s+Connected\b' } | ForEach-Object { ($_ -split '\s+')[0] })
  if ($LASTEXITCODE -ne 0) { throw '无法获取鸿蒙设备列表。' }
  if (-not $targets.Count) {
    Write-Host '[提示] 未检测到 USB 连接的手机。请在手机开启「开发者选项 -> USB 调试」并连接数据线后，重新运行：.\harmony-app\build-and-install.ps1 -InstallOnly' -ForegroundColor Yellow
    exit 3
  }
  if ($DeviceId) {
    if ($DeviceId -notin $targets) { throw '指定的设备没有连接。' }
    $targetId = $DeviceId
  } elseif ($targets.Count -eq 1) {
    $targetId = $targets[0]
  } else {
    throw '检测到多台设备，请用 -DeviceId 指定要安装的设备。'
  }
  Write-Host '正在通过 hdc 保留数据安装 Cantor...' -ForegroundColor Green
  $InstallResult = (& $Hdc -t $targetId install -r $OutHap) -join ' '
  if ($LASTEXITCODE -ne 0 -or $InstallResult -notmatch 'install bundle successfully|install success') {
    throw "hdc 安装失败，未卸载旧应用。$( [regex]::Match($InstallResult,'\b\d{6,10}\b').Value )"
  }
  $Info = (& $Hdc -t $targetId shell bm dump -n $App.bundleName) -join ' '
  if ($LASTEXITCODE -ne 0 -or $Info -notmatch ('"versionCode"\s*:\s*' + $App.versionCode + '\b')) {
    throw '真机安装版本不匹配，请核实设备。'
  }
  Write-Host '[完成] Cantor 已安装到你的华为鸿蒙 7.0 手机！' -ForegroundColor Green
}
