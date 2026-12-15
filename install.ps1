param(
    [string]$Target = "",
    [switch]$KillRunning,
    [double]$Dim,
    [double]$SidebarOpacity,
    [double]$SurfaceOpacity,
    [string]$Fit = "",
    [string]$AsarPath = ""
)

$ErrorActionPreference = "Stop"

if ($KillRunning) {
    Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 700
}

$cliArgs = @("$PSScriptRoot\src\cli.js", "install")
if ($Target -ne "") { $cliArgs += $Target }
if ($PSBoundParameters.ContainsKey("Dim")) { $cliArgs += @("--dim", "$Dim") }
if ($PSBoundParameters.ContainsKey("SidebarOpacity")) { $cliArgs += @("--sidebar-opacity", "$SidebarOpacity") }
if ($PSBoundParameters.ContainsKey("SurfaceOpacity")) { $cliArgs += @("--surface-opacity", "$SurfaceOpacity") }
if ($Fit -ne "") { $cliArgs += @("--fit", $Fit) }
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
