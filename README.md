# LuminaVault — Personal Media Cloud, AI Gallery & Private Hub

LuminaVault turns your **Windows PC** into a private, self-hosted alternative to iCloud / Google Photos / Plex—paired with a native **iOS SwiftUI app** over **Tailscale** so you can back up photos, Live Photos, and 4K videos directly to your PC drives from anywhere in the world.

---

## Key Features

- **Resumable iPhone → PC Backup:** Background-safe, chunked/resumable streaming uploads for Photos, Live Photos (paired `.HEIC` + `.MOV`), and large 4K videos—directly to any Windows drive (`D:\`, `E:\`, etc.).
- **Local AI Engine (GPU/CPU):**
  - **Semantic Search (CLIP):** Search your library by describing memories (*"sunset on beach"*, *"dog"*, *"receipt"*).
  - **Face Recognition & People Folders (InsightFace):** Automatically clusters faces so you can name, merge, or manage photos per person.
  - **AI Privacy Filter (NudeNet):** Flags or auto-hides sensitive media into your Private Vault.
- **PIN & Face ID Private Vault:** Hides private photos/videos in `.LuminaVaultStore` with Windows hidden+system attributes, protected by an Argon2-hashed PIN and iOS Face ID.
- **Watch (Movies, TV Series & Anime):** Automatically scans your PC video folders, groups Series & Anime by season/episode, fetches posters/metadata (free TVMaze / Jikan / iTunes + optional TMDB), supports `.srt`/`.vtt` subtitles, HLS transcoding, and Travel Mode offline downloads on iOS.
- **Review & Clean + Free Up iPhone Space:**
  - Categorized cleanup for **Screenshots**, **Pixelated/Low-Res**, **Damaged**, and **Bad Face Poses**.
  - SHA-256 **Duplicate Finder** on PC.
  - Hash-verified **Free Up iPhone Space** on iOS (protects Favorites and your *"Keep on iPhone"* album).

---

## Prerequisites

1. **Windows 10 / 11 PC** with Python **3.10 – 3.12** and **Node.js 18+**.
2. **Tailscale** (Free personal account) on both your Windows PC and iPhone.
3. **FFmpeg** (auto-installed via `imageio-ffmpeg` in `requirements.txt`, or install system-wide for HLS video transcoding).

---

## Step 1: Set Up Tailscale (Free Account & HTTPS)

Tailscale creates an encrypted private mesh between your PC and iPhone—no port forwarding or router setup required.

1. Create a free account at [tailscale.com](https://tailscale.com/).
2. Install **Tailscale for Windows** on your PC and sign in.
3. Install **Tailscale** from the App Store on your iPhone and sign in with the **same account**.
4. Enable **MagicDNS** and **HTTPS Certificates** in your [Tailscale Admin Console → DNS](https://login.tailscale.com/admin/dns) so `tailscale serve` can give your PC a private `https://your-pc.tailnet.ts.net` address.

---

## Step 2: Clone & Set Up the Windows PC Server

Open **PowerShell** and run:

```powershell
git clone https://github.com/ismailmnifl/luminavault.git
cd luminavault