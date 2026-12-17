# Project Specification — Antigravity Static & Light Video Wallpaper (MomoTalk Studio)

- **Project Name**: `antigravity-static-wallpaper`
- **Version**: `2.1.0`
- **Repository**: https://github.com/DNEO828/antigravity-static-wallpaper
- **Runtime Requirement**: Node.js `>= 18.0.0` (zero external npm dependencies)
- **Target Application**: Google Antigravity 2.x (Electron desktop app; verified through v2.41.1)
- **Primary Platform**: Windows 10/11 (full auto-repatch & shortcut support), macOS / Linux (core CLI, ASAR patcher, `launch`)

---

## 1. Purpose & Design Goals

Provide a lightweight, high-FPS static image and ≤3-minute live video wallpaper studio for Google Antigravity 2.x without heavy WebGL mascots, CSS `backdrop-filter: blur()` lag, `:has()` layout recalculation overhead, or persistent background daemons.

### Non-Negotiable Engineering Invariants
1. **Zero `backdrop-filter: blur()`** on workspace surfaces in generated `current.css`.
2. **Zero `:has()` CSS selectors** across `css-builder.js`, `ui-bar.js`, `ui-studio.js`, and generated `current.css` (replaced by debounced `data-agw-*` semantic attributes).
3. **Zero universal `*` blur reset** selectors (`*, *::before, *::after`) in normal mode.
4. **Startup injection budget `< 60 KB`** (`61,440` bytes) for `current.js` (`DISK_CFG` + `ui-bar.js`); the full Studio UI (`ui-studio.js`) is lazy-loaded on toolbar click via Main-process IPC.
5. **Zero background daemons / 0 MB idle RAM** — auto-repatch runs on-demand before launch (~5 ms when patched, ~0.3 s after an app update) and once at Windows logon.
6. **Strict IPC & XSS safety** — no arbitrary renderer filesystem path reads/copies (`mediaSourcePath` blocked), no untrusted HTML interpolation (`textContent` for user labels), strict Main-frame + trusted-sender + origin allowlist on all `agw:*` IPC handlers.
7. **Update-safe ASAR patching** — SHA-256 + `package.json` version sidecar (`app.asar.stock.meta.json`) prevents restoring an outdated `app.asar` over a newer Antigravity release.

---

## 2. High-Level Architecture

```
Antigravity Launch (Direct or via `Antigravity (Themed)` -> launch-antigravity.vbs -> engine/cli.js launch)
  │
  ├─► Fast Repatch Check (`getAsarStatus`):
  │     - patched === true  -> skip (~5 ms) -> spawn Antigravity.exe
  │     - patched === false -> rebuild if missing + `patchAsar` (~0.3 s) -> spawn Antigravity.exe
  │
  ▼
Antigravity Electron Main Process (`resources/app.asar` -> `dist/utils.js` Hook v3)
  ├─► Registers preload bridge: `%APPDATA%/Antigravity/custom-theme/engine/bridge-preload.js`
  ├─► Registers trusted IPC handlers (`agw:*`) gated by `_isTrustedSender(ev)`
  └─► On `dom-ready`:
        ├─► `insertCSS(current.css)`   (zero-blur transparent shell, readability, typography, splash styles)
        └─► `executeJavaScript(current.js)` (`__AGW_DISK_CFG__` + `ui-bar.js`, < 60 KB)
              ├─► Mounts `#agw-bg-img` / `#agw-bg-video` via `agwBridge.readMedia()` + Blob cache
              ├─► Optional single-video zero-flash Blue Archive Boot Splash (`#agw-boot-splash`)
              ├─► Debounced `syncSemanticTags()` (`data-agw-composer`, `data-agw-sticky-bleed`, `data-agw-light`)
              └─► Mounts MomoTalk toolbar icon (`#agw-bar-btn`)
                    └─► On click -> `agwBridge.loadStudio()` -> executes `presets.json` + `ui-studio.js`
```

---

## 3. Repository & Runtime Layout

### Repository Tree (`~2.72 MB` tracked in Git)
```
antigravity-static-wallpaper/
├── src/
│   ├── asar-patcher.js       # ASAR v3 hook patcher, SHA-256/version backup & safe restore
│   ├── hook-body.js          # Main-process Hook v3 injected into app.asar (`dist/utils.js`)
│   ├── bridge-preload.js     # Context-isolated `window.agwBridge` IPC surface (6 methods)
│   ├── css-builder.js        # Config normalization, path sanitization, dedup/prune, CSS builder
│   ├── ui-bar.js             # Slim startup runtime (< 60 KB): media backdrop, splash, MomoTalk icon
│   ├── ui-studio.js          # Lazy-loaded MomoTalk Studio drawer (unified presets + 4 accordions)
│   └── cli.js                # CLI: install, set, config, repatch, launch, auto-repatch, status, verify, uninstall
├── presets/
│   └── presets.json          # 14 preset definitions (7 BA videos, 5 BA images, 2 minimal)
├── assets/
│   ├── kivotos-halo.jpg      # Bundled Boot Splash fallback art
│   ├── fonts/*.woff2         # Bundled Noto Sans & Exo 2 fonts (Latin + Vietnamese, 8 files)
│   └── presets/
│       ├── ba-*.jpg          # 5 Blue Archive static wallpapers (max 2560px, ~1.49 MB total)
│       ├── thumbs/ba-*.jpg   # 12 real JPEG preview thumbnails (~15–25 KB each)
│       └── ba-*.mp4          # (Gitignored) Optional 7 live videos from Release `ba-video-pack.zip`
├── tests/
│   └── run-tests.js          # 7 automated Node test runner suites (`node --test`)
├── install.bat               # Windows 1-click installer (Node or Electron-as-Node fallback)
├── install.ps1               # PowerShell installer (`-KillRunning`, preserves saved config)
├── enable-auto-repatch.bat   # Windows 1-click auto-repatch shortcut & Startup setup
├── set-wallpaper.bat         # Windows drag-and-drop image/video/preset setter
├── uninstall.bat             # Windows 1-click ASAR restore
├── package.json              # Package metadata & npm scripts (v2.1.0)
├── README.md                 # Public documentation & license disclaimer
├── PROJECT_SPEC.md           # This specification
└── LICENSE                   # MIT License (source code only)
```

### Runtime User Data Tree (`%APPDATA%/Antigravity/custom-theme/`)
```
custom-theme/
├── config.json               # Normalized persisted user configuration
├── current.css               # Compiled zero-blur CSS injected at startup
├── current.js                # `__AGW_DISK_CFG__` + `ui-bar.js` injected at startup
├── repatch.log               # Rolling ≤4 KB auto-repatch diagnostic log
├── engine/                   # Self-contained copy (independent of repo folder after install)
│   ├── asar-patcher.js
│   ├── hook-body.js
│   ├── css-builder.js
│   ├── bridge-preload.js
│   ├── ui-bar.js
│   ├── ui-studio.js
│   ├── cli.js
│   ├── presets.json          # Annotated with `missingAsset: true` for absent optional videos
│   ├── launch-antigravity.vbs  # Hidden Windows wrapper -> `cli.js launch`
│   └── repatch-silent.vbs      # Hidden Windows logon wrapper -> `cli.js repatch --quiet`
├── fonts/                    # Synced `.woff2` files
└── media/
    ├── kivotos-halo.jpg      # Default loading fallback art
    ├── media-<ts>-<sha8>.*   # SHA-256 deduplicated user custom images/videos
    ├── loading-<ts>-<sha8>.* # SHA-256 deduplicated custom Boot Splash art
    └── presets/              # Hard-linked/copied bundled presets + `thumbs/`
```

---

## 4. Module Specifications

| Module | Responsibility | Key Exports / Globals |
|---|---|---|
| `src/asar-patcher.js` | Locates `app.asar`, parses header & trailing integrity hashes, injects/strips Hook v3 in `dist/utils.js`, manages `app.asar.stock` + `app.asar.stock.meta.json`. Refreshes `.stock` when patching a fresh updated `app.asar`; strips hook in-place if `.stock` hash is stale/mismatched on restore. | `detectAsarPath`, `getThemeDataDir`, `getAsarStatus`, `patchAsar`, `restoreAsar` |
| `src/hook-body.js` | Main-process code embedded into `dist/utils.js`. Tracks trusted Hub `win.webContents` in a `WeakSet`, registers `bridge-preload.js`, handles all 6 `agw:*` IPC channels, injects `current.css` and `current.js` on `dom-ready`. | Main-process IPC handlers (`agw:*`) |
| `src/bridge-preload.js` | Exposes minimal `contextBridge` API (`window.agwBridge`). Does **not** expose `webUtils.getPathForFile` or arbitrary filesystem access. | `window.agwBridge` |
| `src/css-builder.js` | Normalizes/clamps config, validates relative paths (`sanitizeRelPath`), SHA-256 deduplicates uploaded media (`storeDedupedMediaFile`), prunes unreferenced media (`pruneOrphanMedia`), builds zero-blur CSS (`buildCss`), writes `config.json`/`current.css`/`current.js`. | `DEFAULT_CONFIG`, `normalizeConfig`, `sanitizeRelPath`, `storeDedupedMediaFile`, `pruneOrphanMedia`, `buildCss`, `buildAndWriteThemeFiles` |
| `src/ui-bar.js` | Lightweight startup bundle. Renders `#agw-bg-img` / `#agw-bg-video` with shared Blob cache (`mediaBlobCache` + `mediaInFlight`), pauses video when hidden, runs optional seamless Boot Splash, syncs `data-agw-*` semantic attributes, mounts MomoTalk toolbar button (`#agw-bar-btn`), lazy-loads Studio on click. | `window.__AGW_CORE__` |
| `src/ui-studio.js` | Lazy-loaded MomoTalk Studio UI. Unified single-screen preset gallery, search/filter/shuffle, native media picker (`+ Ảnh / Video`), 4 collapsible accordions, Dark/Light MomoTalk skin toggle (`localStorage: agw_momo_skin`), XSS-safe rendering, sanitized JSON import/export, direct disk `Lưu`. | `window.__AGW_STUDIO_TOGGLE__`, `window.__AGW_STUDIO_SYNC_THEME__` |
| `src/cli.js` | End-to-end CLI, engine syncing (with NTFS hard-links + stale preset cleanup + `missingAsset` annotation), Windows `.vbs` launcher generation, Known Folder/OneDrive Desktop shortcut management, `verify` budget/security checker. | `runCli`, `runRepatch`, `syncEngineFiles`, `writeThemeFiles`, `getWindowsAutoRepatchPaths` |

---

## 5. IPC & Security Contract

### Exposed Preload API (`window.agwBridge`)
| Method | IPC Channel | Purpose |
|---|---|---|
| `loadStudio()` | `agw:load-studio` | Reads `engine/presets.json` + `engine/ui-studio.js` in Main process and executes via `ev.sender.executeJavaScript(..., true)` (CSP-safe). |
| `pickMedia(kind)` | `agw:pick-media` | Opens native Electron `dialog.showOpenDialog` (`wallpaper` / `image` / `video` / `loading`), validates extension & size, returns ephemeral 128-bit hex `approvedId`. |
| `readApprovedMedia(approvedId)` | `agw:read-approved-media` | Streams preview bytes for an active `approvedId` only (LRU max 8 entries). |
| `saveTheme(payload)` | `agw:save-theme` | Validates sender, rejects raw `mediaSourcePath` / `loadingSourcePath`, enforces `MAX_VIDEO_DURATION_SEC = 180`, deduplicates approved/base64 media, writes files, prunes orphan media. |
| `readMedia(relFile)` | `agw:read-media` | Async `fs.promises.readFile` restricted strictly to `media/` and `fonts/` subtrees verified with `fs.realpathSync`. |
| `getStatus()` | `agw:get-status` | Returns `{ ok, themeDir }`. |

### Enforcement Rules
- **Sender Trust (`_isTrustedSender`)**: Requires `ev.sender` in Hub `WeakSet`, `ev.senderFrame === ev.sender.mainFrame`, and internal origin (`https://127.0.0.1:*`, `http://127.0.0.1:*`, `https://localhost:*`, `http://localhost:*`, `vscode-file://`, `file://`). Subframes, embedded browser panes, and external origins are rejected.
- **Size & Duration Limits**: Images `<= 20 MiB`, videos `<= 200 MiB` (`hook-body.js`) and `<= 180 s` (3:00 cap enforced in both renderer metadata probe and Main-process `save-theme`).
- **Path Sanitization**: Rejects null bytes, drive prefixes (`C:`), leading slashes, `.` and `..` segments in `wallpaperFile`, `videoFile`, `loadingImageFile`, `savedItems`, and `agw:read-media`.

---

## 6. Configuration Schema (`config.json`)

| Key | Type / Allowed Values | Default |
|---|---|---|
| `mode` | `'image' \| 'video' \| 'gradient' \| 'solid' \| 'none'` | `'gradient'` |
| `wallpaperFile` | `string \| null` (sanitized relative path) | `null` |
| `videoFile` | `string \| null` (sanitized relative path) | `null` |
| `videoMuted` | `boolean` | `true` |
| `videoPaused` | `boolean` | `false` |
| `gradient` | sanitized CSS gradient string | `'linear-gradient(135deg, #0b1020 0%, #151c32 52%, #0d1322 100%)'` |
| `solidColor` | `#RGB \| #RRGGBB \| #RRGGBBAA` | `'#0f1117'` |
| `fit` | `'cover' \| 'contain' \| '100% 100%'` | `'cover'` |
| `position` | `'center' \| 'top' \| 'bottom'` | `'center'` |
| `dimDark` / `dimLight` | `number` (`0..1`) | `0.52` / `0.70` |
| `sidebarOpacityDark` / `sidebarOpacityLight` | `number` (`0..1`) | `0.48` / `0.68` |
| `surfaceOpacityDark` / `surfaceOpacityLight` | `number` (`0..1`) | `0.72` / `0.82` |
| `bubbleStyle` | `'default' \| 'indigo-glow' \| 'cyan-frost' \| 'amber-cosmic'` | `'default'` |
| `composerStyle` | `'default' \| 'translucent' \| 'accent-frame' \| 'amber-double'` | `'default'` |
| `fontFamily` | `'default' \| 'blue-archive' \| 'blue-archive-tech' \| 'segoe-ui'` | `'blue-archive'` |
| `textContrast` | `'off' \| 'medium' \| 'high' \| 'max'` | `'high'` |
| `textShadow` | `number` (`0..1`) | `0.75` |
| `chatScrim` | `number` (`0..0.75`) | `0` |
| `textWeight` | `'normal' \| 'medium'` | `'normal'` |
| `loadingEnabled` | `boolean` | `false` |
| `loadingPressToStart` | `boolean` | `false` |
| `loadingStyle` | `'astral' \| 'monolith' \| 'solar' \| 'violet'` | `'astral'` |
| `loadingIndicator` | `'both' \| 'bar' \| 'ring'` | `'both'` |
| `loadingReveal` | `'split' \| 'iris' \| 'fade'` | `'split'` |
| `loadingImageFile` | `string \| null` (sanitized relative path) | `null` |
| `loadingText` | `string` (max 80 chars) | `'SYNCHRONIZING WORKSPACE'` |
| `accent` | hex color string \| `null` | `null` |
| `disableAnimations` | `boolean` | `false` |
| `savedItems` | `Array<{ file, type, label, durationSec }>` (max 16) | `[]` |

---

## 7. Built-In Presets & Release Asset Strategy

### Preset Catalog (`presets/presets.json` — 14 total)
- **7 Blue Archive Live Videos** *(optional Release pack `ba-video-pack.zip`, `348.54 MB` total; thumbnails bundled in Git)*:
  - `ba-hina-piano` (`47.38 MB`), `ba-plana-hydrangea` (`24.05 MB`), `ba-hoshino-skyfall` (`24.85 MB`), `ba-mika-angel` (`48.28 MB`), `ba-arisu-maid` (`36.81 MB`), `ba-shiroko-skyfall` (`72.33 MB`), `ba-noa-starlight` (`94.79 MB`).
- **5 Blue Archive Static Wallpapers** *(bundled directly in Git, max 2560px JPEG Q88, `1.49 MB` total)*:
  - `ba-shiroko-dusk`, `ba-arona-classroom-dusk`, `ba-plana-sky`, `ba-makeup-club-cafe`, `ba-kivotos-halo`.
- **2 Ultra-Light Minimal Themes**:
  - `amoled-black` (`#000000` solid), `clean-light` (pale sky gradient).

### Release Asset Distribution
- Git tracks code, fonts, 5 static JPGs, and 12 thumbnails (`~2.72 MB`).
- `assets/presets/*.mp4` and `release-dist/` are gitignored.
- The 7 `.mp4` files are packaged uncompressed into `ba-video-pack.zip` (`assets/presets/ba-*.mp4`) and hosted on GitHub Releases (`v2.0.0+`).
- When `.mp4` files are absent (fresh clone), `syncEngineFiles` marks `missingAsset: true` in `engine/presets.json`; Studio renders `⬇ PACK` badges, excludes missing presets from `Ngẫu nhiên`, and shows extraction instructions if clicked.

---

## 8. UI & UX Specification

### MomoTalk Studio (`src/ui-bar.js` & `src/ui-studio.js`)
- **Toolbar Trigger**: `17×17px` coral-pink (`#FB97A8`) MomoTalk rounded-square speech-heart SVG inside `#agw-bar-btn` with subtle hover/open highlight (`scale(1.06)`).
- **Unified Single-Screen Panel**:
  - Full-bleed MomoTalk pink header (`#agw-momo-header`) with slanted Blue Archive mode badge, `☀ / 🌙` skin toggle (Dark MomoTalk `#131926` default vs classic Light MomoTalk `#F4F6FA`), `Pause`, `Off`, high-contrast white `Lưu`, and circular `✕`.
  - Search bar + `Ngẫu nhiên` + Blue Archive cyan `+ Ảnh / Video` native picker.
  - 5 category filter pills (`Tất cả`, `Video`, `Ảnh`, `Nhẹ`, `Của bạn`).
  - 2-column thumbnail grid (`#agw-preset-grid`, `grid-auto-rows: 78px`, `max-height: 252px`, internal scroll).
  - 4 collapsible accordions with left cyan/pink accent rail: Readability/Font/Sliders, Chat Bubble/Composer/Layout, Boot Splash, JSON Export/Import/Reset.
- **Scroll & Compression Safety**: `#agw-bar-panel` sets `overflow: hidden` and clamps `maxHeight = max(260, window.innerHeight - top - 16)`; `#agw-panel-body` is a `display: block; overflow-y: auto` scrollport wrapping `#agw-panel-flow` (`height: auto`) so Chromium never vertically squashes cards or accordions when multiple sections expand. Newly opened lower accordions auto-scroll gently into view.

### Seamless Boot Splash (`src/ui-bar.js` & `src/css-builder.js`)
- Disabled by default (`loadingEnabled: false`, `loadingPressToStart: false`).
- Zero white flash overlays; reuses the single active `#agw-bg-video` layer behind transparent splash (`agw-splash-transparent`) while hiding `body` (`html.agw-splash-active body { opacity: 0 }`).
- Waits for video `loadeddata`/`canplay` (or image `decode()`) before revealing `TOUCH TO START` and dismisses immediately on click/key with smooth opacity transition.

---

## 9. Auto-Repatch Lifecycle (Post-Update Survival)

Because Antigravity's updater always replaces `resources/app.asar` on update:
1. **`node src/cli.js repatch [--quiet]`**: Checks `getAsarStatus(asarPath)` (~5 ms if already patched). If unpatched and `anchorFound === true`, preserves `config.json`, rebuilds `current.css`/`current.js` only if missing, patches the new `app.asar` (~0.3 s), refreshes `.stock` + `.stock.meta.json`, and appends to `repatch.log`. Exits gracefully if `app.asar` is file-locked while Antigravity is running.
2. **`node src/cli.js launch [args...]`**: Runs `repatch --quiet` (non-blocking on errors) and spawns `Antigravity.exe` detached with forwarded arguments.
3. **`node src/cli.js auto-repatch <install|uninstall|status>`** (Windows, no Admin required):
   - Syncs self-contained `engine/` (`asar-patcher.js`, `hook-body.js`, `cli.js`, `launch-antigravity.vbs`, `repatch-silent.vbs`).
   - Resolves real Windows Known Folders (`[Environment]::GetFolderPath('Desktop' | 'Programs' | 'Startup')`) — handles OneDrive Desktop redirection automatically.
   - Creates `Antigravity (Themed).lnk` on Desktop & Start Menu (never overwritten by Antigravity updates) and `Startup\AntigravityWallpaperAutoRepatch.lnk` (runs once on logon and exits).
- **Known Edge Case**: Clicking *Restart to Update* inside Antigravity launches the fresh `Antigravity.exe` directly for that single session; closing and reopening via `Antigravity (Themed)` (or next Windows logon) auto-repatches immediately.

---

## 10. CLI Surface & Helper Scripts

| Command / Script | Action |
|---|---|
| `node src/cli.js install [target] [options]` / `install.bat` | Patches `app.asar`, creates `.stock` backup, deploys `engine/`, media, fonts, `current.css`, `current.js`. |
| `install.ps1 [-KillRunning]` | Closes running Antigravity (optional) and runs `install`; only passes override flags explicitly supplied by the user. |
| `node src/cli.js set <path\|preset\|none>` / `set-wallpaper.bat` | Switches active wallpaper/preset or disables CSS (`none`). |
| `node src/cli.js config [options]` | Syncs updated `engine/` files, presets, and config flags without re-patching `app.asar` (`Ctrl + R` to reload). |
| `node src/cli.js repatch [--quiet]` | Re-patches `app.asar` if overwritten by an Antigravity update. |
| `node src/cli.js launch [args...]` | Auto-repatches if needed, then launches Antigravity. |
| `node src/cli.js auto-repatch <install\|uninstall\|status>` / `enable-auto-repatch.bat` | Installs/removes/checks Windows auto-repatch shortcuts and Startup hook. |
| `node src/cli.js status` | Outputs JSON status of `app.asar`, backup, version, anchor, and active mode. |
| `node src/cli.js verify` | Validates CSS/JS syntax (`vm.Script`), `< 60 KB` startup budget, zero `:has()`, zero blur, zero `mediaSourcePath`, and active media presence. |
| `node src/cli.js uninstall` / `uninstall.bat` | Restores original `app.asar` (verified backup or in-place hook strip). |

---

## 11. Verification & Test Suite

Run syntax checks and the full automated suite (`7/7` tests):
```bash
npm test
# equivalent: node --test tests/run-tests.js
```

Covered test suites in `tests/run-tests.js`:
1. ASAR patcher v3 hook injection, trailing integrity hash preservation, idempotent re-patch, byte-exact restore.
2. ASAR `.stock` refresh after simulated Antigravity update and stale-backup protection (in-place strip instead of downgrade).
3. Hook v3 IPC security: untrusted sender/subframe/origin rejection, CSP-safe `agw:load-studio`, raw `mediaSourcePath` rejection, native picker `approvedId` flow, `180s` video cap, SHA-256 deduplication, `media/` & `fonts/` path boundary confinement.
4. Hardening & UI invariants: path traversal stripping, zero `:has()`, zero universal `*` blur reset, zero flash overlay, `< 60 KB` `ui-bar.js` budget, MomoTalk header/icon/skin-toggle markers, `#agw-panel-flow` & viewport `maxHeight` clamping, 14-preset asset validation, orphan media pruning.
5. CSS builder output across `image`, `video`, `gradient`, `solid`, `none`, bubbles, composers, readability, and typography modes.
6. End-to-end CLI `install`, `verify`, `set` (presets/video/none), and `uninstall`.
7. Self-contained `<themeDir>/engine/cli.js repatch` surviving simulated Antigravity `2.41.1` update while preserving `config.json`, idempotent no-op check, graceful missing-anchor fallback, and Windows Known Folder Desktop/Startup resolution.

---

## 12. Licensing & Third-Party Assets

- **Source Code**: MIT License ([LICENSE](LICENSE)).
- **Third-Party Media Assets**: All *Blue Archive* characters, illustrations, L2D recordings, and visual references belong to **Nexon Games / Yostar** and their respective artists. Distributed strictly for non-commercial fan customization and subject to prompt removal upon rights-holder request.
