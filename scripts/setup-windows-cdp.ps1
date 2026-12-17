<#
.SYNOPSIS
  Antigravity Suite Windows 一键安装与还原脚本（纯运行时加载，绝不修改官方安装包）

.DESCRIPTION
  1. 扫描桌面、开始菜单、任务栏固定目录的 Antigravity 快捷方式，备份原始目标后切换为「无黑框一步到位启动」
     （点原图标即可自动带动态调试端口启动并加载增强，保留原生图标）；
  2. 默认注册 Windows 登录自启后台守望任务（AntigravitySuiteWatch），无管理员权限时自动降级到当前用户开机启动文件夹；
     加 -NoAuto 可跳过开机自启守望；
  3. 在 %USERPROFILE%\.local\bin 生成 ag-context-meter.cmd 并加入用户级 PATH（支持无 Node.js 自动兜底）；
  4. 加 -Uninstall 可一键还原所有快捷方式、移除计划任务与 CLI 包装，不影响官方软件。
#>
param(
  [switch]$NoAuto,
  [switch]$NoRemote,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SuiteRoot = Split-Path -Parent $ScriptDir
$VbsPath = Join-Path $ScriptDir 'windows-launcher.vbs'
$LauncherJs = Join-Path $ScriptDir 'windows-launcher.js'
$StateDir = Join-Path $env:LOCALAPPDATA 'AntigravityContextMeter'
$BackupPath = Join-Path $StateDir 'windows-shortcuts-backup.json'
$WatchPidPath = Join-Path $StateDir 'win-watch.pid'
$AutoDisabledPath = Join-Path $StateDir 'win-auto-disabled'
$TaskName = 'AntigravitySuiteWatch'
$StartupLnkPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\AntigravitySuiteWatch.lnk'
$BinDir = Join-Path $env:USERPROFILE '.local\bin'
$CliCmdPath = Join-Path $BinDir 'ag-context-meter.cmd'
$WscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'

function Find-AntigravityExe {
  $candidates = @(
    $env:ANTIGRAVITY_EXE,
    (Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Antigravity\Antigravity.exe'),
    (Join-Path $env:ProgramFiles 'Antigravity\Antigravity.exe'),
    ($(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'Antigravity\Antigravity.exe' }))
  ) | Where-Object { $_ }
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  return $null
}

function Find-NodeExe {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  foreach ($c in @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    ($(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe' })),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
  ) | Where-Object { $_ }) {
    if (Test-Path $c) { return $c }
  }
  return $null
}

function Invoke-LauncherJs {
  param([string[]]$ScriptArgs)
  if (-not (Test-Path $LauncherJs)) { return }
  $nodeExe = Find-NodeExe
  if ($nodeExe) {
    & $nodeExe $LauncherJs @ScriptArgs 2>$null | Out-Null
    return
  }
  $agExe = Find-AntigravityExe
  if ($agExe) {
    $prev = $env:ELECTRON_RUN_AS_NODE
    try {
      $env:ELECTRON_RUN_AS_NODE = '1'
      & $agExe $LauncherJs @ScriptArgs 2>$null | Out-Null
    } finally {
      if ($null -eq $prev) { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue }
      else { $env:ELECTRON_RUN_AS_NODE = $prev }
    }
  }
}

function Remove-AutoWatchEntries {
  try {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  } catch {}
  if (Test-Path $StartupLnkPath) {
    Remove-Item -Path $StartupLnkPath -Force -ErrorAction SilentlyContinue
    Write-Host "  ✅ 已移除开机自启快捷方式: $StartupLnkPath"
  }
  Invoke-LauncherJs -ScriptArgs @('stop-watch')
}

function Get-AntigravityShortcuts {
  $searchDirs = @(
    (Join-Path $env:USERPROFILE 'Desktop'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
  ) | Where-Object { $_ -and (Test-Path $_) }

  $found = @()
  foreach ($dir in $searchDirs) {
    $items = Get-ChildItem -Path $dir -Recurse -Filter '*Antigravity*.lnk' -ErrorAction SilentlyContinue
    if ($items) { $found += $items }
  }
  return $found | Sort-Object FullName -Unique
}

if ($Uninstall) {
  Write-Host '🧹 正在卸载 Antigravity 增强 Windows 启动配置并还原快捷方式...' -ForegroundColor Cyan

  # 1. 移除计划任务、开机启动快捷方式并停止后台守望
  Remove-AutoWatchEntries

  # 2. 按备份还原快捷方式
  if (Test-Path $BackupPath) {
    try {
      $ws = New-Object -ComObject WScript.Shell
      $backups = Get-Content -Path $BackupPath -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($b in @($backups)) {
        if ($b.Path -and (Test-Path $b.Path)) {
          $sc = $ws.CreateShortcut($b.Path)
          $sc.TargetPath = [string]$b.TargetPath
          $sc.Arguments = [string]$b.Arguments
          $sc.WorkingDirectory = [string]$b.WorkingDirectory
          $sc.IconLocation = [string]$b.IconLocation
          $sc.Save()
          Write-Host "  ✅ 已还原快捷方式: $($b.Path)"
        }
      }
      Remove-Item -Path $BackupPath -Force -ErrorAction SilentlyContinue
    } catch {
      Write-Host '  ⚠️ 部分快捷方式未能自动还原（官方软件本体完好）。请右键桌面 Antigravity 快捷方式，将目标改回 Antigravity.exe 即可。' -ForegroundColor Yellow
    }
  }

  # 3. 清理状态文件与 CLI 命令包装
  Remove-Item -Path $WatchPidPath, $AutoDisabledPath -Force -ErrorAction SilentlyContinue
  if (Test-Path $CliCmdPath) {
    Remove-Item -Path $CliCmdPath -Force -ErrorAction SilentlyContinue
    Write-Host "  ✅ 已移除命令包装: $CliCmdPath"
  }

  Write-Host '✅ 卸载完成（官方 Antigravity 安装包与个人对话数据未受任何影响）。' -ForegroundColor Green
  exit 0
}

Write-Host '🚀 正在配置 Antigravity 增强 Windows 一步到位启动与后台守望...' -ForegroundColor Cyan

if (-not (Test-Path $VbsPath) -or -not (Test-Path $LauncherJs)) {
  Write-Host '❌ 未找到启动器脚本（本机软件与数据完好）。请重新克隆完整仓库后，在仓库根目录再次运行本脚本。' -ForegroundColor Red
  exit 1
}

if ($SuiteRoot -match '"') {
  Write-Host '❌ 安装路径包含不支持的双引号字符（本机软件与数据完好）。请将仓库克隆到默认路径 %USERPROFILE%\.local\share\antigravity-suite 后重试。' -ForegroundColor Red
  exit 1
}

$agExe = Find-AntigravityExe
if (-not $agExe) {
  Write-Host '❌ 未在默认目录检测到 Antigravity.exe（您的系统未做任何改动）。请先安装 Google Antigravity；若安装在自定义盘符，请先设置环境变量 ANTIGRAVITY_EXE 指向程序路径再重跑。' -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Path $StateDir -Force | Out-Null

# 1. 备份并更新 Antigravity 快捷方式为「无黑框一步到位启动」
$shortcuts = Get-AntigravityShortcuts
$ws = New-Object -ComObject WScript.Shell
$existingBackups = @{}
if (Test-Path $BackupPath) {
  try {
    $loaded = Get-Content -Path $BackupPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($item in @($loaded)) {
      if ($item.Path) { $existingBackups[$item.Path] = $item }
    }
  } catch {}
}

$launchArgSuffix = if ($NoRemote) { 'launch --no-remote' } else { 'launch' }
$updatedCount = 0
foreach ($lnk in $shortcuts) {
  $sc = $ws.CreateShortcut($lnk.FullName)
  $curTarget = [string]$sc.TargetPath
  $curArgs = [string]$sc.Arguments
  $isAlreadyLauncher = ($curTarget -match 'wscript\.exe$') -and ($curArgs -match 'windows-launcher\.vbs')

  if (-not $isAlreadyLauncher -and -not $existingBackups.ContainsKey($lnk.FullName)) {
    $cleanOrigArgs = ($curArgs -replace '--remote-debugging-port=\S+', '').Trim()
    $existingBackups[$lnk.FullName] = [PSCustomObject]@{
      Path             = $lnk.FullName
      TargetPath       = $curTarget
      Arguments        = $cleanOrigArgs
      WorkingDirectory = [string]$sc.WorkingDirectory
      IconLocation     = [string]$sc.IconLocation
    }
  }

  $sc.TargetPath = $WscriptExe
  $sc.Arguments = "//B //Nologo `"$VbsPath`" $launchArgSuffix"
  $sc.WorkingDirectory = $SuiteRoot
  $sc.IconLocation = "$agExe,0"
  $sc.Save()
  $updatedCount++
  Write-Host "  ✅ 已切换为一步到位启动: $($lnk.FullName)"
}

if ($existingBackups.Count -gt 0) {
  $backupJson = @($existingBackups.Values) | ConvertTo-Json -Depth 4
  [System.IO.File]::WriteAllText($BackupPath, $backupJson, [System.Text.UTF8Encoding]::new($false))
}
if ($updatedCount -eq 0) {
  Write-Host '  ℹ️ 未在桌面、开始菜单或任务栏找到 Antigravity 快捷方式（官方软件完好）；你仍可在终端运行 ag-context-meter launch 启动。' -ForegroundColor Yellow
}

# 2. 生成统一命令 ag-context-meter.cmd（含 UTF-8 编码、无 Node.js 兜底、stop/restart 映射）并加入用户 PATH
New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
$escapedSuiteRoot = $SuiteRoot.Replace('%', '%%')
$escapedAgExe = $agExe.Replace('%', '%%')
$cliCmdContent = @"
@echo off
chcp 65001 >nul
setlocal
set "SUITE_DIR=$escapedSuiteRoot"
set "AG_EXE=$escapedAgExe"
set "NODE_EXE="
set "ELECTRON_RUN_AS_NODE="

where node >nul 2>&1
if not errorlevel 1 set "NODE_EXE=node"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%AG_EXE%" (
  set "NODE_EXE=%AG_EXE%"
  set "ELECTRON_RUN_AS_NODE=1"
)
if not defined NODE_EXE (
  echo ❌ 未检测到 Node.js 或 Antigravity 运行时，请先安装 Node.js 22.4+ 后重试。
  exit /b 1
)

if /i "%~1"=="stop" (
  "%NODE_EXE%" "%SUITE_DIR%\cli.js" dispose
  exit /b %errorlevel%
)
if /i "%~1"=="restart" (
  wscript.exe //B //Nologo "%SUITE_DIR%\scripts\windows-launcher.vbs" launch
  exit /b %errorlevel%
)
if /i "%~1"=="launch" (
  wscript.exe //B //Nologo "%SUITE_DIR%\scripts\windows-launcher.vbs" launch %2
  exit /b %errorlevel%
)
if /i "%~1"=="auto-off" (
  "%NODE_EXE%" "%SUITE_DIR%\scripts\windows-launcher.js" auto-off
  exit /b %errorlevel%
)
if /i "%~1"=="auto-on" (
  "%NODE_EXE%" "%SUITE_DIR%\scripts\windows-launcher.js" auto-on
  exit /b %errorlevel%
)
if /i "%~1"=="watch-status" (
  "%NODE_EXE%" "%SUITE_DIR%\scripts\windows-launcher.js" watch-status %2
  exit /b %errorlevel%
)
"%NODE_EXE%" "%SUITE_DIR%\cli.js" %*
"@
[System.IO.File]::WriteAllText($CliCmdPath, ($cliCmdContent -replace '\r?\n', "`r`n"), [System.Text.UTF8Encoding]::new($false))

$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$pathEntries = @()
if ($userPath) { $pathEntries = $userPath -split ';' | Where-Object { $_ -and $_.Trim() -ne '' } }
if ($pathEntries -notcontains $BinDir) {
  $newPath = (@($BinDir) + $pathEntries) -join ';'
  [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
  Write-Host "  ✅ 已将 $BinDir 加入环境变量（新开终端窗口即可直接运行 ag-context-meter）"
}

# 3. 注册登录自启后台守望（优先计划任务，无管理员权限时自动降级到当前用户开机启动文件夹）
if (-not $NoAuto) {
  $watchArgSuffix = if ($NoRemote) { 'watch --no-remote' } else { 'watch' }
  $watchRegistered = $false
  try {
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute $WscriptExe -Argument "//B //Nologo `"$VbsPath`" $watchArgSuffix" -WorkingDirectory $SuiteRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Antigravity Suite Windows 轻量后台守望（纯运行时热加载）' -Force | Out-Null
    Write-Host "  ✅ 已注册登录自启守望任务: $TaskName"
    $watchRegistered = $true
  } catch {
    $startupSc = $ws.CreateShortcut($StartupLnkPath)
    $startupSc.TargetPath = $WscriptExe
    $startupSc.Arguments = "//B //Nologo `"$VbsPath`" $watchArgSuffix"
    $startupSc.WorkingDirectory = $SuiteRoot
    $startupSc.IconLocation = "$agExe,0"
    $startupSc.Save()
    Write-Host "  ✅ 已注册用户开机自启守望（免管理员权限，写入系统开机启动文件夹）"
    $watchRegistered = $true
  }

  if ($watchRegistered) {
    $startedByTask = $false
    try {
      Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
      $startedByTask = $true
    } catch {}
    if (-not $startedByTask) {
      Start-Process -FilePath $WscriptExe -ArgumentList "//B //Nologo `"$VbsPath`" $watchArgSuffix" -WorkingDirectory $SuiteRoot -WindowStyle Hidden
    }
    Write-Host '  ✅ 后台守望已启动（以后打开或升级重启 Antigravity 都会自动加载增强）'
  }
} else {
  Remove-AutoWatchEntries
  Write-Host '  ℹ️ 已按 -NoAuto 关闭开机自启后台守望'
}

Write-Host ''
Write-Host '🎉 配置全部完成！以后直接点原本的 Antigravity 图标即可一步到位。' -ForegroundColor Green
