<#
.SYNOPSIS
    Builds a self-contained LuminaVault Windows installer.

.DESCRIPTION
    Produces dist\LuminaVaultSetup.exe, a per-user installer (no admin needed)
    that installs:

        %LOCALAPPDATA%\Programs\LuminaVault\
            python\          relocatable Python 3.11 + all app packages
            pc-server\       FastAPI app + built dashboard
            stop-luminavault.ps1

    The installer creates a desktop icon, a Start-menu shortcut, and can start
    the LuminaVault tray/server automatically at sign-in.

    Run from the repository root:

        .\build_installer.ps1

    Optional switches:
        -SkipUi     reuse the existing pc-server\static build
        -SkipTest   do not smoke-test the packaged runtime
        -SkipPrune  keep torch headers/libraries and pip (much larger)

.NOTES
    Requires the existing pc-server\venv (for the validated package set) and
    npm. Inno Setup 6 is installed automatically with winget if missing.
#>
[CmdletBinding()]
param(
    [switch]$SkipUi,
    [switch]$SkipTest,
    [switch]$SkipPrune
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }

$pcServer    = Join-Path $root "pc-server"
$pcUi        = Join-Path $root "pc-ui"
$venv        = Join-Path $pcServer "venv"
$venvSp      = Join-Path $venv "Lib\site-packages"
$pyCfg       = Join-Path $venv "pyvenv.cfg"
$installerDir = Join-Path $root "installer"
$stageRoot   = Join-Path $root "dist"
$stage       = Join-Path $stageRoot "LuminaVault"

function Write-Step([string]$Message) {
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Invoke-Robocopy {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination,
        [string[]]$Arguments = @()
    )
    $all = @($Source, $Destination, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP") + $Arguments
    & robocopy @all | Out-Null
    $code = $LASTEXITCODE
    # robocopy exit codes 0-7 mean success (files copied / extra files present).
    if ($code -ge 8) {
        throw "robocopy failed with exit code $code ($Source -> $Destination)"
    }
}

function Find-Iscc {
    $candidates = @(
        "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
        "C:\Program Files\Inno Setup 6\ISCC.exe",
        (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe"),
        (Join-Path $env:LOCALAPPDATA "Inno Setup 6\ISCC.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    return $null
}

Write-Step "Checking prerequisites"
foreach ($required in @($pcServer, $venvSp, $pyCfg, $installerDir)) {
    if (-not (Test-Path $required)) { throw "Missing required path: $required" }
}
$pyHome = ((Get-Content $pyCfg | Select-String '^home = ').Line -replace '^home = ', '').Trim()
$pythonw = Join-Path $pyHome "pythonw.exe"
if (-not (Test-Path $pythonw)) {
    throw "Base Python runtime not found at $pyHome (expected pythonw.exe). Recreate pc-server\venv first."
}
Write-Host "Base Python: $pyHome"
Write-Host "Packages:    $venvSp"

if (-not $SkipUi) {
    Write-Step "Building the dashboard"
    Push-Location $pcUi
    try {
        if (-not (Test-Path (Join-Path $pcUi "node_modules"))) {
            & npm install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "npm install failed ($LASTEXITCODE)" }
        }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

foreach ($asset in @("index.html", "favicon.ico", "favicon.png")) {
    $assetPath = Join-Path $pcServer "static\$asset"
    if (-not (Test-Path $assetPath)) {
        throw "Missing pc-server\static\$asset. Build the UI (do not use -SkipUi) or restore the file."
    }
}

Write-Step "Staging application at $stage"
if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$pythonDst = Join-Path $stage "python"
$spDst = Join-Path $pythonDst "Lib\site-packages"
$appDst = Join-Path $stage "pc-server"
New-Item -ItemType Directory -Force -Path $spDst | Out-Null

Write-Step "Copying relocatable Python runtime"
$baseExclude = @(
    (Join-Path $pyHome "Lib\site-packages"),
    "site-packages",
    (Join-Path $pyHome "Doc"),
    (Join-Path $pyHome "Lib\test"),
    (Join-Path $pyHome "Lib\idlelib"),
    (Join-Path $pyHome "Lib\ensurepip"),
    (Join-Path $pyHome "Lib\lib2to3"),
    (Join-Path $pyHome "Lib\turtledemo")
)
Invoke-Robocopy $pyHome $pythonDst (@("/XD", "__pycache__") + $baseExclude + @("/XF", "*.pdb", "*.chm"))

Write-Step "Copying Python packages"
Invoke-Robocopy $venvSp $spDst @("/XD", "__pycache__", "/XF", "*.pdb")

if (-not $SkipPrune) {
    Write-Step "Pruning build-only runtime files"
    $torchLib = Join-Path $spDst "torch\lib"
    Remove-Item -Path (Join-Path $torchLib "*.lib") -Force -ErrorAction SilentlyContinue
    Remove-Item -Path (Join-Path $torchLib "*.pdb") -Force -ErrorAction SilentlyContinue
    foreach ($relative in @("torch\include", "torch\share", "pip", "pip-*", "wheel", "wheel-*")) {
        $target = Join-Path $spDst $relative
        Remove-Item -Path $target -Recurse -Force -ErrorAction SilentlyContinue
    }
    # CPython build-time files that are never imported by the running app.
    foreach ($relative in @("include", "Tools", "libs", "Scripts", "NEWS.txt")) {
        $target = Join-Path $pythonDst $relative
        Remove-Item -Path $target -Recurse -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -Path (Join-Path $pythonDst "DLLs\_test*.pyd") -Force -ErrorAction SilentlyContinue
}

Write-Step "Copying application files"
$appExclude = @("venv", "__pycache__", "data", ".wrangler", ".pytest_cache")
Invoke-Robocopy $pcServer $appDst (@("/XD") + $appExclude + @("/XF", "data_location.txt", "*.log", "*.pyc", "*.pyo", "*.pdb"))
Copy-Item (Join-Path $installerDir "stop-luminavault.ps1") (Join-Path $stage "stop-luminavault.ps1") -Force

$stagedBytes = (Get-ChildItem -LiteralPath $stage -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Host ("Staged size: {0:N0} MB" -f ($stagedBytes / 1MB))

if (-not $SkipTest) {
    Write-Step "Smoke-testing the packaged runtime"
    $testData = Join-Path $env:TEMP ("lv_pkgtest_" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $testData | Out-Null
    $testPort = Get-Random -Minimum 18000 -Maximum 19000
    $saved = @{
        LUMINAVAULT_DATA_DIR           = $env:LUMINAVAULT_DATA_DIR
        LUMINAVAULT_PORT               = $env:LUMINAVAULT_PORT
        LUMINAVAULT_SKIP_INSTALL_HOOKS = $env:LUMINAVAULT_SKIP_INSTALL_HOOKS
        LUMINAVAULT_SKIP_TAILSCALE     = $env:LUMINAVAULT_SKIP_TAILSCALE
        LUMINAVAULT_INSTANCE_SUFFIX    = $env:LUMINAVAULT_INSTANCE_SUFFIX
    }
    $env:LUMINAVAULT_DATA_DIR = $testData
    $env:LUMINAVAULT_PORT = "$testPort"
    $env:LUMINAVAULT_SKIP_INSTALL_HOOKS = "1"
    $env:LUMINAVAULT_SKIP_TAILSCALE = "1"
    $env:LUMINAVAULT_INSTANCE_SUFFIX = "_pkgtest"
    $process = $null
    try {
        $trayPath = Join-Path $appDst "tray.py"
        $process = Start-Process -FilePath (Join-Path $pythonDst "pythonw.exe") `
            -ArgumentList "`"$trayPath`" --silent" `
            -WorkingDirectory $appDst -PassThru
        $healthy = $false
        for ($i = 0; $i -lt 120; $i++) {
            Start-Sleep -Milliseconds 500
            if ($process.HasExited) { break }
            try {
                $health = Invoke-RestMethod -Uri "http://127.0.0.1:$testPort/api/health" -TimeoutSec 2
                if ($health.status -eq "online") { $healthy = $true; break }
            } catch { }
        }
        if (-not $healthy) {
            $log = Join-Path $testData "tray.log"
            if (Test-Path $log) {
                Write-Host "--- last 40 lines of tray.log ---" -ForegroundColor Yellow
                Get-Content $log -Tail 40
            }
            throw "Packaged app did not report healthy on port $testPort"
        }
        Write-Host "Packaged app is healthy on port $testPort" -ForegroundColor Green
    } finally {
        if ($process) {
            try {
                if (-not $process.HasExited) {
                    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
                }
            } catch { }
        }
        Start-Sleep -Milliseconds 600
        Remove-Item -LiteralPath $testData -Recurse -Force -ErrorAction SilentlyContinue
        foreach ($key in $saved.Keys) {
            if ($null -eq $saved[$key]) {
                Remove-Item "Env:$key" -ErrorAction SilentlyContinue
            } else {
                Set-Item "Env:$key" $saved[$key]
            }
        }
    }
}

Write-Step "Cleaning generated bytecode from the staged app"
Get-ChildItem -LiteralPath $appDst -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -LiteralPath $appDst -Recurse -File -Include "*.pyc", "*.pyo" -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue

Write-Step "Locating Inno Setup"
$iscc = Find-Iscc
if (-not $iscc) {
    Write-Host "Inno Setup not found; installing with winget..."
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "Inno Setup 6 is required. Install it from https://jrsoftware.org/isdl.php and re-run."
    }
    & winget install --id JRSoftware.InnoSetup -e --silent --accept-source-agreements --accept-package-agreements
    $iscc = Find-Iscc
}
if (-not $iscc) { throw "ISCC.exe was not found after installing Inno Setup." }
Write-Host "ISCC: $iscc"

Write-Step "Compiling LuminaVaultSetup.exe"
Push-Location $installerDir
try {
    & $iscc "LuminaVault.iss"
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

$setup = Join-Path $stageRoot "LuminaVaultSetup.exe"
if (-not (Test-Path $setup)) { throw "Installer not found at $setup" }
$setupBytes = (Get-Item $setup).Length
Write-Host ("`nInstaller ready: {0} ({1:N0} MB)" -f $setup, ($setupBytes / 1MB)) -ForegroundColor Green
Write-Host "Install it as a normal user (no admin required). It creates a desktop icon and, if selected, starts LuminaVault at sign-in."
