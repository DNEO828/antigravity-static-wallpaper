param(
    [string]$Target = "",
    [switch]$KillRunning,
    [double]$Dim = 0.52,
    [double]$SidebarOpacity = 0.48,
    [double]$SurfaceOpacity = 0.72,
    [string]$Fit = "cover",
    [string]$AsarPath = ""
)

$ErrorActionPreference = "Stop"

if ($KillRunning) {
    Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 700
}

$cliArgs = @("$PSScriptRoot\src\cli.js", "install")
if ($Target -ne "") { $cliArgs += $Target }
$cliArgs += @("--dim", "$Dim", "--sidebar-opacity", "$SidebarOpacity", "--surface-opacity", "$SurfaceOpacity", "--fit", $Fit)
if ($AsarPath -ne "") { $cliArgs += @("--asar", $AsarPath) }

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    & $nodeCmd.Source @cliArgs
    exit $LASTEXITCODE
}

$agyExe = Join-Path $env:LOCALAPPDATA "Programs\antigravity\Antigravity.exe"
if (Test-Path $agyExe) {
    $env:ELECTRON_RUN_AS_NODE = "1"
    & $agyExe @cliArgs
    exit $LASTEXITCODE
}

throw "Neither Node.js nor Antigravity.exe was found."
