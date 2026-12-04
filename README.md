# LuminaVault

**A self-hosted, privacy-first personal media cloud, AI photo organizer, Watch hub, and encrypted Private Vault — running on your Windows PC and natively on your iPhone.**

LuminaVault replaces paid cloud subscriptions by turning your Windows PC into a fast local & remote media server (over **Tailscale HTTPS**), paired with a native **SwiftUI iOS app** and a modern **React desktop dashboard**.

---

## Table of Contents

1. [Key Features](#key-features)
2. [How It Works Under the Hood](#how-it-works-under-the-hood)
3. [Project Structure](#project-structure)
4. [Prerequisites](#prerequisites)
5. [PC Setup (Windows)](#pc-setup-windows)
6. [Tailscale Setup (Remote HTTPS & QR Pairing)](#tailscale-setup-remote-https--qr-pairing)
7. [Building & Sideloading the iOS App (No Mac or Paid Developer Account Needed)](#building--sideloading-the-ios-app-no-mac-or-paid-developer-account-needed)
8. [First-Time Pairing & Usage Guide](#first-time-pairing--usage-guide)
9. [Security & Privacy Model](#security--privacy-model)
10. [Troubleshooting](#troubleshooting)

---

## Key Features

### Native iOS App (`ios-app`)
* **Resumable Background Backup:** Streams full-resolution Photos, 4K Videos, and Live Photos (`.HEIC` + paired `.MOV`) directly to your chosen Windows drive using `URLSessionConfiguration.background`, `BGAppRefreshTask`, and byte-offset resume (`/api/sync/stream`).
* **Smart Upload Queue:** Prioritize specific files to upload first, toggle Wi-Fi-only sync, or toggle **Upload Directly to Private Vault**.
* **Free Up iPhone Space (Hash-Verified 2-Way Cleanup):** Verifies files exist on your PC disk via SHA-256 / fast-hash before letting you delete them from your iPhone, while automatically protecting **iPhone Favorites** and a custom **`Keep on iPhone`** album.
* **AI Library Browsing:** Date timeline grouping + scrubber, **On This Day** Memories, **Places** GPS Map (`MapKit`), **SHA-256 Duplicates Cleaner**, and natural-language **AI Semantic Search**.
* **People & Smart Folders:** Browse recognized face clusters (rename, merge, delete) and instant AI categories (Dogs, Cats, Cars, Beaches, Receipts, etc.).
* **Watch Hub + Travel Mode:** Stream Movies, TV Series, and Anime with Continue Watching, WebVTT subtitles (`CC`), Picture-in-Picture, AirPlay, HLS transcoding, and **Offline Travel Downloads** (automatically syncs watch progress when your PC comes back online).
* **PIN & Face ID Private Vault:** Protected by `LocalAuthentication` (Face ID), a background privacy blur shield, and zero disk caching (`URLSessionConfiguration.ephemeral`).

### Windows PC Backend & Web Dashboard (`pc-server` & `pc-ui`)
* **Silent Windows System Tray App (`tray.py`):** Runs via `pythonw.exe` with zero console window, launches a borderless Edge/Chrome app window, registers `luminavault://`, supports Windows login autostart, and starts `tailscale serve` automatically.
* **4GB-VRAM-Safe Local AI Pipeline (`ai_engine.py`):** Sequentially runs OpenCLIP (`ViT-B-32`), NudeNet (`NudeDetector`), and InsightFace (`buffalo_l` + `DBSCAN`) so mid-range GPUs (e.g., GTX 1650) never run out of VRAM.
* **Watch Media Scouring (`scanner.py`):** Scans drives for Movies, TV Series, and Anime using `guessit` and fetches posters/metadata from **TMDB** (optional key) or 100% free no-key APIs (**iTunes**, **TVMaze**, **Jikan/MyAnimeList**, plus local video frame capture).
* **Media Cleanup & Organization:** Review & Clean modal (Screenshots, Pixelated/Low-Res, Damaged files, Bad Face Poses), Marquee drag-to-select, SHA-256 Duplicate Finder, Excluded Folders manager, and interactive Donut storage charts.

---

## How It Works Under the Hood

```
┌───────────────────────────────────────────┐
│             iPhone (SwiftUI)              │
│  • Keychain (PC URL, API Key, Vault PIN)  │
│  • BackgroundUploader (URLSession bg)     │
│  • PHPhotoLibrary + Keep on iPhone Album  │
│  • AVPlayer (Direct Range / HLS / Travel) │
└─────────────────────┬─────────────────────┘
                      │  HTTPS over Tailscale Mesh (or LAN)
                      │  Headers: X-API-Key, X-Vault-Token
                      ▼
┌───────────────────────────────────────────┐
│         Windows PC (FastAPI :8000)        │
│  • tray.py (pystray + tailscale serve)    │
│  • main.py (REST, HTTP 206 Range, HLS)    │
│  • SQLite (WAL mode) + Static React UI    │
└──────────┬──────────────────┬─────────────┘
           │                  │
           ▼                  ▼
┌───────────────────┐ ┌─────────────────────┐
│  Media & Vault    │ │  3-Stage Local AI   │
│  Storage (Drives) │ │  (4GB VRAM Safe)    │
│ • LuminaVaultData │ │ 1. OpenCLIP ViT-B32 │
│ • Backups Folder  │ │ 2. NudeNet NSFW     │
│ • .LuminaVault    │ │ 3. InsightFace +    │
│   Store (Hidden)  │ │    DBSCAN Clustering│
└───────────────────┘ └─────────────────────┘
```

### 1. Resumable Streaming Uploads
Instead of buffering multi-gigabyte 4K videos in RAM, the iOS app exports the primary `PHAssetResource` to a temporary file and checks `/api/sync/stream-status?upload_id=...`. If a previous upload was interrupted, it slices from the last received byte offset and resumes via `POST /api/sync/stream` using iOS `URLSessionConfiguration.background` (so uploads continue even when the screen locks). Live Photos automatically upload both the still image and its paired `.MOV` clip, which `scanner.py` pairs in SQLite.

### 2. Three-Stage Sequential AI Pipeline (`ai_engine.py`)
To stay under **4 GB of GPU VRAM**, models are never loaded simultaneously:
1. **Semantic Indexing:** `open_clip` (`ViT-B-32`, `laion2b_s34b_b79k`) encodes thumbnails/images into normalized 512-dimensional `float32` vectors stored in SQLite. Text queries run on a lightweight CPU-cached CLIP encoder with prompt ensembling in under 30 ms.
2. **NSFW Privacy Filtering:** `NudeNet` scans photos and 4 sampled video frames. Items scoring `>= 0.72` are automatically moved to the hidden Private Vault; items `>= 0.45` are quarantined in the **AI Flagged Review** queue.
3. **Face Recognition & Clustering:** `InsightFace` (`buffalo_l`) extracts 512-dim face embeddings and crops avatars. `DBSCAN` (`metric="cosine"`, `eps=0.46`) groups unnamed faces and matches new faces against named person centroids.
Between every stage, models are explicitly deleted and `torch.cuda.empty_cache()` is called.

### 3. Video Streaming & Transcoding (`main.py`)
* **Direct Play:** Native iOS formats (`.mp4`, `.mov`, `.m4v`) stream via an RFC-compliant **HTTP 206 Partial Content** byte-range server for instant scrubbing.
* **On-Demand HLS Transcoding:** Incompatible formats (`.mkv`, `.avi`, `.wmv`, `.ts`) spin up a temporary FFmpeg HLS session (`/api/movies/{id}/hls` or `/api/media/{id}/hls`). LuminaVault auto-detects NVIDIA **NVENC (`h264_nvenc`)** hardware acceleration and falls back to `libx264` automatically.
* **Subtitles:** Sidecar `.vtt` and `.srt` files (including `Subs/` subfolders) are converted to WebVTT on the fly.

### 4. Private Vault Disk Hiding (`vault_manager.py`)
Vault PINs (4–8 digits) are hashed using **Argon2** (`argon2-cffi`). Unlocking issues a random in-memory session token with a 15-minute sliding timeout. Hidden files are moved on the same drive into `<Drive>:\.LuminaVaultStore\m_<id>_<rand>.<ext>.lvault` and tagged with Windows `FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM` flags so they disappear from Windows Explorer and standard media players.

---

## Project Structure

```text
luminavault/
├── .github/
│   └── workflows/
│       └── build-ios.yml            # GitHub Actions CI: builds unsigned LuminaVault.ipa via XcodeGen
│
├── ios-app/                         # Native SwiftUI iOS 17+ Application
│   ├── project.yml                  # XcodeGen project specification (com.luminavault.app)
│   └── LuminaVault/
│       ├── Assets.xcassets/         # App icon and accent assets
│       ├── LuminaVaultApp.swift     # App entry, BGAppRefreshTask, luminavault:// deep-link handler
│       ├── ContentView.swift        # 5-tab navigation, health polling, Vault background privacy shield
│       ├── Models/
│       │   └── Models.swift         # Codable API models, dynamic dark/light palette, sort enums
│       ├── Services/
│       │   ├── APIClient.swift      # Authenticated HTTP client, ephemeral private session, NSCache
│       │   ├── BackgroundUploader.swift # Resumable URLSession background uploader + silent keep-alive
│       │   ├── KeychainStore.swift  # Keychain helper (pc_url, api_key, vault_pin) + ConfigMirror
│       │   ├── OfflineManager.swift # Travel Mode offline downloads & deferred watch-progress sync
│       │   └── PhotoSyncManager.swift # PHPhotoLibrary diffing, hash verification, Keep Folder
│       └── Views/
│           ├── SyncView.swift       # Sync progress ring, speed/ETA, queue prioritization, destination
│           ├── LibraryView.swift    # PC Library grid, AI search, Places Map, Duplicates, Lightbox
│           ├── PeopleView.swift     # Face clusters (rename/merge/delete) & Smart AI categories
│           ├── WatchView.swift      # Movies/Series/Anime, Continue Watching, AVPlayer + WebVTT CC
│           ├── VaultView.swift      # PIN pad, Face ID unlock, AI review queue, Change PIN
│           ├── SettingsView.swift   # Theme, PC connection, Free Up iPhone Space sheet
│           ├── StatsView.swift      # Live iPhone & PC storage breakdown charts
│           └── QRScannerView.swift  # AVFoundation QR scanner for zero-typing pairing
│
├── pc-server/                       # Python FastAPI Backend + Windows Tray App
│   ├── main.py                      # FastAPI routes, API key guard, HLS/Range streaming, sync APIs
│   ├── tray.py                      # Windows system tray, pythonw launcher, protocol & shortcut setup
│   ├── config.py                    # Data dir resolution, extensions, thresholds, model cache paths
│   ├── database.py                  # SQLite WAL schema, safe migrations, settings helpers
│   ├── scanner.py                   # Incremental media indexer, EXIF/GPS, Live Photo & Watch metadata
│   ├── ai_engine.py                 # Sequential CLIP + NudeNet + InsightFace/DBSCAN pipeline
│   ├── vault_manager.py             # Argon2 PIN auth, session tokens, Windows hidden vault store
│   ├── push_service.py              # VAPID key generator & Web Push service
│   └── requirements.txt             # Python dependencies
│
├── pc-ui/                           # React + Tailwind PC Web Dashboard (compiled to pc-server/static)
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js               # Proxies /api to :8000 in dev; builds to ../pc-server/static
│   ├── tailwind.config.js
│   └── src/
│       ├── App.jsx                  # Sidebar shell, AI/text search bar, live sync drawer, QR modal
│       ├── api.js                   # Fetch wrapper for all PC backend endpoints
│       └── components/
│           ├── PhotosView.jsx       # Timeline scrubber, Memories, Places, Review & Clean, Marquee select
│           ├── PeopleView.jsx       # Face management, merge mode, Smart AI folders
│           ├── MoviesView.jsx       # Movies/Series/Anime browser & HTML5 player with subtitles
│           ├── PrivateVaultView.jsx # PIN pad, disk visibility toggle, AI review tray
│           └── SyncDrivesView.jsx   # QR pairing, Donut charts, Duplicate Finder, Folder Picker, Settings
│
└── .gitignore
```

---

## Prerequisites

### Windows PC
* **Windows 10 or Windows 11** (64-bit)
* **Python 3.10 – 3.12** (64-bit, check *"Add Python to PATH"* during installation)
* **Node.js 18+ & npm** (to build `pc-ui` into `pc-server/static`)
* **Tailscale for Windows** (required for secure HTTPS access from your iPhone anywhere)
* **Optional:**
  * **NVIDIA GPU + CUDA** (faster AI indexing & `h264_nvenc` video transcoding; CPU works automatically as fallback)
  * **Microsoft Visual C++ Build Tools** (only needed if `pip` compiles `insightface` from source on your Python version)
  * **FFmpeg** (LuminaVault automatically attempts `imageio-ffmpeg`, or you can install via `winget install Gyan.FFmpeg`)

### iPhone
* **iOS 17.0 or newer**
* **Tailscale iOS App** (free on the App Store)
* **A Windows PC with Sideloadly** (or AltStore / SideStore) to install the `.ipa`

---

## PC Setup (Windows)

### 1. Clone the Repository
```powershell
git clone https://github.com/ismailmnifl/luminavault.git
cd luminavault
```

### 2. Build the PC Web Dashboard (`pc-ui`)
The React UI must be built once so FastAPI can serve it from `pc-server/static/`:

```powershell
cd pc-ui
npm install
npm run build
cd ..
```

*(For frontend development with hot-reload, run `npm run dev` inside `pc-ui` while `pc-server` is running on port `8000`.)*

### 3. Set Up the Python Environment (`pc-server`)
```powershell
cd pc-server
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements.txt
```

> **Tip for NVIDIA GPU users:** If `torch` installs as CPU-only, install the CUDA wheel from [pytorch.org](https://pytorch.org/get-started/locally/) matching your CUDA version (e.g., `pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124`) before or after `requirements.txt`.

### 4. Choose Where Data & AI Models Live (Optional)
By default, `config.py` stores thumbnails, SQLite DB, and heavy HuggingFace/Torch/InsightFace AI models in:
* `D:\LuminaVaultData` (if a `D:\` drive exists), otherwise
* `pc-server/data/`

To override this path, either set `LUMINAVAULT_DATA_DIR` or create `pc-server/data_location.txt` containing your desired folder path (e.g., `E:\LuminaVaultData`).

### 5. Launch LuminaVault
**Tray Mode (Recommended — silent background server + Desktop shortcut):**
```powershell
pythonw tray.py
```
*(Or run `python tray.py` the first time if you want to watch console startup logs.)*

This automatically:
* Starts the FastAPI server on `http://127.0.0.1:8000`
* Creates a **LuminaVault** Desktop shortcut
* Registers the `luminavault://` Windows protocol
* Starts `tailscale serve` in the background (if Tailscale is installed)
* Opens LuminaVault in a borderless Edge/Chrome app window

---

## Tailscale Setup (Remote HTTPS & QR Pairing)

iOS requires **HTTPS** (or local Wi-Fi) and a reliable way to reach your home PC even when you are on 4G/5G outside your home—without opening router ports. Tailscale handles this automatically with an encrypted WireGuard mesh and free `*.ts.net` HTTPS certificates.

### 1. Enable MagicDNS & HTTPS in Tailscale Admin
1. Create a free account at [tailscale.com](https://tailscale.com/).
2. Open the [Tailscale Admin Console → DNS](https://login.tailscale.com/admin/dns).
3. Click **Enable MagicDNS**.
4. Scroll down to **HTTPS Certificates** and click **Enable HTTPS**.

### 2. Install & Connect Tailscale on Windows & iPhone
1. Install [Tailscale for Windows](https://tailscale.com/download/windows) and sign in with your account.
2. Install **Tailscale** from the iOS App Store on your iPhone, sign in with the **same account**, and allow the VPN configuration.

### 3. Expose LuminaVault over Tailscale HTTPS
When `tray.py` starts, it automatically runs:
```powershell
tailscale serve --bg http://127.0.0.1:8000
```
To verify it is active at any time, run:
```powershell
tailscale serve status
```
You should see your PC's Tailscale HTTPS URL (e.g., `https://my-pc.tail12345.ts.net`) proxying to `http://127.0.0.1:8000`.

> **Local Wi-Fi Alternative:** If you only want to use LuminaVault on home Wi-Fi without Tailscale, open `Drives & Sync` in the PC UI to view the LAN fallback URL (make sure Windows Firewall allows incoming TCP port `8000` on Private networks).

---

## Building & Sideloading the iOS App (No Mac or Paid Developer Account Needed)

You do **not** need a Mac, Xcode, or a $99/year Apple Developer account to get LuminaVault on your iPhone.

### Part A: Generate `LuminaVault.ipa` Using GitHub Actions (No Mac Required)
This repository includes `.github/workflows/build-ios.yml`, which spins up a free `macos-latest` GitHub runner, generates the Xcode project with `xcodegen`, builds an unsigned `.ipa`, and publishes it to **GitHub Releases**.

**Option 1 — Download from Releases (if using this repo directly):**
1. Go to the [**Releases**](https://github.com/ismailmnifl/luminavault/releases) page on GitHub.
2. Download `LuminaVault.ipa` from the latest release.

**Option 2 — Build Your Own Copy (Fork):**
1. **Fork** this repository to your own GitHub account.
2. Go to your fork's **Actions** tab and enable GitHub Actions if prompted.
3. Click the **Build iOS IPA** workflow → **Run workflow** (or push any edit inside `ios-app/`).
4. Once finished (~5–10 minutes), download `LuminaVault.ipa` from your fork's **Releases** tab (or the workflow's **Artifacts** section).

---

### Part B: Sideload `LuminaVault.ipa` onto Your iPhone with Sideloadly (Windows)

1. **Install Required Windows Software:**
   * Download and install [**Sideloadly**](https://sideloadly.io/) for Windows.
   * Install **iTunes** (use the standalone Windows installer from Apple's website—**not** the Microsoft Store version) and **iCloud for Windows** (non-Store version) so Sideloadly can detect your iPhone.
2. **Connect Your iPhone:**
   * Plug your iPhone into your Windows PC via USB/Lightning/USB-C cable and tap **Trust This Computer** on your iPhone.
3. **Sign & Install via Sideloadly:**
   * Open **Sideloadly**.
   * Verify your iPhone appears under **iDevice**.
   * Drag and drop `LuminaVault.ipa` onto the **IPA** icon.
   * Enter your **Apple ID** (a free personal Apple ID works; you may be asked for your 2FA code).
   * Click **Start**. Sideloadly will sign the app with a 7-day free provisioning profile and install it onto your iPhone.
4. **Trust the App & Enable Developer Mode on iPhone:**
   * On your iPhone, go to **Settings → General → VPN & Device Management** → tap your Apple ID under *Developer App* → tap **Trust**.
   * If prompted on iOS 16+, enable **Settings → Privacy & Security → Developer Mode** and restart your iPhone.
   * Open **LuminaVault**!

> **7-Day Refresh Note:** Free Apple ID sideloaded apps expire after 7 days. Reconnect via USB (or enable Wi-Fi sideloading in Sideloadly / use **SideStore** or **AltStore**) once a week to refresh without losing app data or Keychain settings.

---

## First-Time Pairing & Usage Guide

1. **Start LuminaVault on Windows:** Run `pythonw tray.py` (or double-click the **LuminaVault** Desktop shortcut).
2. **Create Your Private Vault PIN:** Open the **Private Vault** tab in the PC UI and set a 4–8 digit PIN before hiding sensitive folders.
3. **Configure Sync Target & Security (Optional):**
   * Go to **Drives & Sync**.
   * Choose your **Sync Destination Drive** (e.g., `D:\`) and **Target Phone Folder Name**.
   * *(Recommended for Tailscale)* Enable **Require QR Pairing Key for remote devices**.
   * *(Optional)* Enable **Auto-start silently on Windows login**.
   * *(Optional)* Paste a **TMDB API Key / v4 Token** for richer movie/series cast & backdrop art.
4. **Pair Your iPhone in 1 Scan:**
   * Click **Pair** (QR icon) in the PC UI.
   * Open **LuminaVault** on your iPhone → tap **Scan QR** → point your camera at the QR code.
   * Your Tailscale URL, Drive, Folder Name, Device Name, and Security Key save automatically to iOS Keychain!
5. **Sync & Index:**
   * On iPhone, grant full Photo Library access and tap **Sync Now** (or leave **Auto-Sync when PC is Online** on).
   * On PC, add existing photo/movie folders under **Drives & Sync → Add Folder from PC**, click **Scan**, then click **Run AI Indexer** to build semantic search, face clusters, and Vault screening.

---

## Security & Privacy Model

* **100% Local Processing:** All AI inference (CLIP, NudeNet, InsightFace), SQLite indexing, and media storage stay on your own drives—zero third-party cloud uploads.
* **Remote Key Guard:** Enabling *Require QR Pairing Key* enforces `X-API-Key` validation on all remote/Tailscale `/api/*` requests while keeping local `127.0.0.1` access seamless.
* **Argon2 Vault Protection:** Private Vault PINs are salted & hashed with `argon2-cffi`. Vault sessions expire after 15 minutes of inactivity.
* **Zero-Cache Vault on iOS:** Vault thumbnails and media use `URLSessionConfiguration.ephemeral` (`urlCache = nil`), in-memory cache is purged on lock, and a blur shield hides the screen when backgrounded.
* **Disk-Level Hiding:** Hidden items are moved to `<Drive>:\.LuminaVaultStore\*.lvault` with Windows `HIDDEN + SYSTEM` attributes.

---

## Troubleshooting

* **iPhone says "PC is Offline":**
  * Confirm `tray.py` is running in the Windows system tray and Tailscale is connected on **both** Windows and iPhone.
  * Run `tailscale serve status` on Windows to verify HTTPS proxying to `127.0.0.1:8000` is active.
* **401 Unauthorized after enabling Pairing Key:**
  * Click **Pair** on the PC UI and re-scan the QR code on your iPhone so the `X-API-Key` updates in iOS Keychain.
* **Videos fail to play directly on iOS (`.mkv`, `.avi`):**
  * Toggle **Direct → HLS: ON** inside the iOS player (or **Compatibility Transcode: ON** in the PC UI). Make sure FFmpeg is available (`winget install Gyan.FFmpeg` or `pip install imageio-ffmpeg`).
* **AI Indexer runs slowly:**
  * Verify PyTorch sees your NVIDIA GPU (`python -c "import torch; print(torch.cuda.is_available())"`). If `False`, install the CUDA build of `torch` and `onnxruntime-gpu`.