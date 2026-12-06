# Stops the LuminaVault tray/server process for a specific installation.
# Matching the install directory (instead of every tray.py) means a developer
# copy or another checkout is never killed by an install/upgrade/uninstall.
param(
    [Parameter(Mandatory = $true)][string]$InstallDir
)

$ErrorActionPreference = "SilentlyContinue"

$needle = (Join-Path $InstallDir "pc-server\tray.py")
$targets = Get-CimInstance Win32_Process |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$needle*" }

foreach ($target in $targets) {
    try {
        Stop-Process -Id $target.ProcessId -Force -ErrorAction SilentlyContinue
    } catch {
        # Ignore processes that already exited.
    }
}

Start-Sleep -Milliseconds 800
