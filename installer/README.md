# LuminaVault Windows installer

This folder builds **`dist\LuminaVaultSetup.exe`**, a per-user Windows installer
for LuminaVault. No administrator rights and no separate Python install are
required on the target PC.

## What the installer does

- Installs to `%LOCALAPPDATA%\Programs\LuminaVault`
- Ships a private, relocatable Python 3.11 runtime with every package the app
  was validated against (`torch`, `onnxruntime`, `insightface`, `opencv`, …)
- Copies the FastAPI server and the already-built React dashboard
- Creates **LuminaVault** desktop and Start-menu icons
- Optionally starts the tray/server **automatically at sign-in**
- Stops the running server before an upgrade or uninstall

## Build

From the repository root:

```powershell
.\build_installer.ps1
```

The script:

1. Builds the dashboard with `npm run build` (unless `-SkipUi`)
2. Stages the runtime in `dist\LuminaVault`
3. Prunes build-only files (`torch\lib\*.lib`, headers, pip)
4. Smoke-tests the packaged runtime on a random local port
5. Installs Inno Setup 6 with `winget` if missing
6. Compiles `dist\LuminaVaultSetup.exe`

Useful switches:

```powershell
.\build_installer.ps1 -SkipUi      # reuse the existing pc-server\static
.\build_installer.ps1 -SkipTest    # skip the packaged smoke test
.\build_installer.ps1 -SkipPrune   # keep headers/libraries (much larger)
```

## Where user data lives

Installed builds store data in:

```
%LOCALAPPDATA%\LuminaVault\Data
```

`LUMINAVAULT_DATA_DIR` still overrides this, and `pc-server\data_location.txt`
still takes precedence when present. The install folder can be moved or
upgraded without touching the user's library.

If the PC already has a library at `D:\LuminaVaultData\luminavault.db` and no
`%LOCALAPPDATA%\LuminaVault\Data\luminavault.db`, the installer points the new
install at that existing library instead of starting empty.

## Start / stop

- Desktop shortcut or Start-menu entry → opens the app window.
- Tray icon → **Open LuminaVault**, **Start with Windows**, **Open Data Folder**,
  **Restart Server**, **Quit LuminaVault**.
- If it fails to start, see `%LOCALAPPDATA%\LuminaVault\tray.log`.

## Notes

- The installer is **unsigned**, so Windows SmartScreen may show
  “Windows protected your PC”. Choose **More info → Run anyway**, or sign the
  executable with a code-signing certificate.
- AI models (InsightFace / CLIP / NudeNet) are downloaded on first use, as
  before. The rest of the app works without them.
- Uninstalling keeps the library in `%LOCALAPPDATA%\LuminaVault\Data` (or your
  custom data location) so a reinstall does not lose data.
