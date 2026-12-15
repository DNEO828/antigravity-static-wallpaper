# Antigravity Static & Light Video Wallpaper (MomoTalk Studio)

**Lightweight MomoTalk-styled static image & ≤3-minute live video wallpaper studio for Google Antigravity 2.x.**

Built for smooth everyday coding without `backdrop-filter: blur()` lag, `:has()` layout thrashing, heavy WebGL mascots, or background daemons.

---

## Features

- **MomoTalk Studio UI** — Click the pink MomoTalk icon in the top-right toolbar to open the unified single-screen studio (with a 1-click `☀ / 🌙` switch between Dark MomoTalk and classic Light MomoTalk).
- **14 Built-In Presets (Blue Archive + Minimal)**
  - **5 Blue Archive Static Wallpapers** *(bundled directly in this repo)*: *Shiroko · Dusk Overlook*, *Arona · Shittim Dusk*, *Plana · Sky Clouds*, *Make-Up Club · Cafe*, *Kivotos · Sanctum Halo*.
  - **7 Blue Archive Live Video Wallpapers** *(optional `ba-video-pack.zip` in GitHub Releases)*: *Sorasaki Hina · Piano*, *Plana · Hydrangea*, *Hoshino · Skyfall*, *Misono Mika · Angel*, *Tendou Arisu · Maid*, *Shiroko · Skyfall*, *Ushio Noa · Starlight*.
  - **2 Ultra-Light Minimal Themes**: *AMOLED Black*, *Clean Light*.
- **1-Click Custom Media & Direct `Lưu` (Save)** — Pick any local image (`.jpg`/`.png`/`.webp`/`.avif`) or video (`.mp4`/`.webm`/`.mov`/`.mkv`, capped at `180s` / 3:00) via Electron's native file dialog, deduplicated by SHA-256 with automatic orphan cleanup.
- **Readability & Typography Controls** — Bundled Noto Sans & Exo 2 fonts (Latin + Vietnamese), text contrast/shadow presets, chat reading scrim, sidebar/surface opacity sliders, and User Chat Bubble / Composer presets.
- **Optional Seamless Boot Splash** — Single-video zero-flash Blue Archive startup screen (off by default, toggleable in Studio).
- **Zero-Daemon Auto-Repatch After Updates** — Optional 1-click Windows shortcut (`Antigravity (Themed)`) + Windows logon hook that checks `app.asar` in ~5 ms and automatically re-applies your patch (~0.3 s) whenever Antigravity updates, with zero background processes and 0 MB idle RAM.
- **Performance & Security Hardened**
  - Zero `backdrop-filter: blur()` and zero `:has()` selectors in generated CSS.
  - Lazy-loaded Studio bundle keeps startup injection slim (`< 60 KB`).
  - Strict Main-process IPC sender, main-frame, and origin verification; no arbitrary renderer filesystem path injection.
  - Version-checked `app.asar.stock` + metadata backup (safe across Antigravity updates).

---

## Quick Start (One-Time Install)

> Close Antigravity completely before running `install` or `uninstall` so `app.asar` is not locked.

### Windows
Double-click **`install.bat`**, or run in PowerShell:
```powershell
node src/cli.js install
# or auto-close running Antigravity before patching:
powershell -ExecutionPolicy Bypass -File .\install.ps1 -KillRunning
```

### macOS / Linux
```bash
node src/cli.js install
```

Reopen Antigravity and click the **MomoTalk icon** in the top-right toolbar:
1. Pick any preset (or click **`+ Ảnh / Video`** to choose your own file).
2. Expand any settings section below (Readability, Chat Bubble/Composer, Boot Splash, JSON Backup).
3. Click **`Lưu`** on the header bar to save permanently — no terminal needed afterward.

---

## Automatic Survival Across Antigravity Updates (Zero-Daemon Auto-Repatch)

When Google Antigravity auto-updates, its updater replaces `resources/app.asar` with a fresh build (your saved wallpaper, presets, and `config.json` remain intact). To avoid running `install` manually after every update:

### Windows (1-Click Setup, No Admin Required)
Double-click **`enable-auto-repatch.bat`** (or run `node src/cli.js auto-repatch install`):
- Creates **`Antigravity (Themed)`** shortcuts on Desktop and Start Menu (using the real Antigravity icon, zero black console flash). Pin it to your Taskbar and open Antigravity with it — if Antigravity updated, it silently re-patches `app.asar` in ~0.3 s before launching.
- Adds a lightweight Startup hook (`Startup\AntigravityWallpaperAutoRepatch.lnk`) that silently re-patches after updates on Windows logon (runs once and exits — **0 background processes, 0 MB RAM**).
- To disable later: `node src/cli.js auto-repatch uninstall`.

### macOS / Linux
Launch Antigravity via `node src/cli.js launch` (or bind it to a shell alias / desktop launcher).

---

## Optional: Installing the 7 Blue Archive Live Video Presets

To keep this Git repository lightweight (`~3 MB`), the 7 pre-packaged `.mp4` live wallpapers (`~348 MB` total) are distributed separately via **GitHub Releases**:

1. Download **`ba-video-pack.zip`** from the latest Release.
2. Extract it into the repository root so the `.mp4` files sit inside `assets/presets/`.
3. Run `install.bat` (first time) or sync without restarting Antigravity:
   ```bash
   node src/cli.js config
   ```
4. Press `Ctrl + R` (`Cmd + R` on macOS) inside Antigravity. Video presets switch from `⬇ PACK` to `▶ LIVE`.

---

## CLI Commands

```bash
node src/cli.js install [path-or-preset]   # Patch app.asar + deploy theme engine
node src/cli.js set <path|preset|none>     # Apply an image, video, preset, or disable
node src/cli.js config [options]           # Sync updated UI/presets/options to theme dir
node src/cli.js repatch [--quiet]          # Re-patch app.asar if overwritten by an update
node src/cli.js launch [args...]           # Auto-repatch (if needed) then launch Antigravity
node src/cli.js auto-repatch <install|uninstall|status>  # Manage Windows auto-repatch shortcuts
node src/cli.js status                     # Inspect patch & active mode status
node src/cli.js verify                     # Validate CSS/JS syntax, budgets, and assets
node src/cli.js presets                    # List all preset keys
node src/cli.js uninstall                  # Restore original app.asar cleanly
```

### Run Tests
```bash
npm test
```

---

## License & Assets Disclaimer

- **Source Code**: Released under the [MIT License](LICENSE).
- **Third-Party Media Assets**: All *Blue Archive* characters, illustrations, L2D recordings, and visual references belong to **Nexon Games / Yostar** and their respective artists. This is a non-commercial fan-made customization tool; any third-party asset will be removed promptly upon request by the rights holder.
