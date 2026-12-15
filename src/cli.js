#!/usr/bin/env node
'use strict';

process.noAsar = true;

const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { spawn, spawnSync } = require('child_process');
const {
    detectAsarPath,
    getThemeDataDir,
    getAsarStatus,
    patchAsar,
    restoreAsar
} = require('./asar-patcher');
const {
    DEFAULT_CONFIG,
    IMAGE_MIME_MAP,
    VIDEO_MIME_MAP,
    storeDedupedMediaFile,
    pruneOrphanMedia,
    normalizeConfig,
    encodeImageDataUri,
    buildAndWriteThemeFiles
} = require('./css-builder');

const REPO_PRESETS_PATH = path.resolve(__dirname, '..', 'presets', 'presets.json');
const ENGINE_PRESETS_PATH = path.resolve(__dirname, 'presets.json');
const PRESETS_PATH = fs.existsSync(REPO_PRESETS_PATH) ? REPO_PRESETS_PATH : ENGINE_PRESETS_PATH;
const DEFAULT_LOADING_ART_PATH = path.resolve(__dirname, '..', 'assets', 'kivotos-halo.jpg');
const DEFAULT_FONTS_DIR = path.resolve(__dirname, '..', 'assets', 'fonts');
const DEFAULT_PRESETS_MEDIA_DIR = path.resolve(__dirname, '..', 'assets', 'presets');
const ASAR_PATCHER_PATH = path.resolve(__dirname, 'asar-patcher.js');
const HOOK_BODY_PATH = path.resolve(__dirname, 'hook-body.js');
const UI_BAR_PATH = path.resolve(__dirname, 'ui-bar.js');
const UI_STUDIO_PATH = path.resolve(__dirname, 'ui-studio.js');
const BRIDGE_PRELOAD_PATH = path.resolve(__dirname, 'bridge-preload.js');
const CSS_BUILDER_PATH = path.resolve(__dirname, 'css-builder.js');
const SHORTCUT_NAME = 'Antigravity (Themed).lnk';
const STARTUP_SHORTCUT_NAME = 'AntigravityWallpaperAutoRepatch.lnk';

function loadPresets() {
    if (!fs.existsSync(PRESETS_PATH)) return {};
    return JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
}

function linkOrCopyFile(srcPath, destPath) {
    try {
        if (fs.existsSync(destPath)) {
            const s1 = fs.statSync(srcPath);
            const s2 = fs.statSync(destPath);
            if (s1.size === s2.size) return;
            fs.rmSync(destPath, { force: true });
        }
        fs.linkSync(srcPath, destPath);
    } catch (_e) {
        fs.copyFileSync(srcPath, destPath);
    }
}

function syncDirFiles(srcDir, destDir) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });
    const expected = new Set();
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        expected.add(entry.name);
        const s = path.join(srcDir, entry.name);
        const d = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            syncDirFiles(s, d);
        } else if (entry.isFile()) {
            linkOrCopyFile(s, d);
        }
    }
    // Remove stale bundled presets/thumbs that were deleted from assets/presets/
    for (const existing of fs.readdirSync(destDir)) {
        if (!expected.has(existing)) {
            try { fs.rmSync(path.join(destDir, existing), { recursive: true, force: true }); } catch (_e) {}
        }
    }
}

function escapeVbsString(value) {
    return String(value || '').replace(/"/g, '""');
}

function writeWindowsLaunchers(engineDir) {
    if (process.platform !== 'win32') return;
    const nodeExec = /node\.exe$/i.test(process.execPath) ? process.execPath : '';
    const escapedNode = escapeVbsString(nodeExec);

    const launchVbs = [
        'Option Explicit',
        'Dim shell, fso, engineDir, cliPath, nodeExe, agyExe, args, i',
        'Set shell = CreateObject("WScript.Shell")',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'engineDir = fso.GetParentFolderName(WScript.ScriptFullName)',
        'cliPath = engineDir & "\\cli.js"',
        `nodeExe = "${escapedNode}"`,
        'If nodeExe = "" Or Not fso.FileExists(nodeExe) Then',
        '    nodeExe = shell.ExpandEnvironmentStrings("%ProgramFiles%\\nodejs\\node.exe")',
        'End If',
        'args = ""',
        'For i = 0 To WScript.Arguments.Count - 1',
        '    args = args & " """ & Replace(WScript.Arguments(i), """", """""") & """"',
        'Next',
        'If fso.FileExists(nodeExe) Then',
        '    shell.Run """" & nodeExe & """ """ & cliPath & """ launch" & args, 0, False',
        'Else',
        '    On Error Resume Next',
        '    shell.Run "node """ & cliPath & """ launch" & args, 0, False',
        '    If Err.Number <> 0 Then',
        '        agyExe = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\\Programs\\antigravity\\Antigravity.exe")',
        '        If fso.FileExists(agyExe) Then shell.Run """" & agyExe & """" & args, 1, False',
        '    End If',
        '    On Error GoTo 0',
        'End If',
        ''
    ].join('\r\n');

    const repatchVbs = [
        'Option Explicit',
        'Dim shell, fso, engineDir, cliPath, nodeExe',
        'Set shell = CreateObject("WScript.Shell")',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'engineDir = fso.GetParentFolderName(WScript.ScriptFullName)',
        'cliPath = engineDir & "\\cli.js"',
        `nodeExe = "${escapedNode}"`,
        'If nodeExe = "" Or Not fso.FileExists(nodeExe) Then',
        '    nodeExe = shell.ExpandEnvironmentStrings("%ProgramFiles%\\nodejs\\node.exe")',
        'End If',
        'If fso.FileExists(nodeExe) Then',
        '    shell.Run """" & nodeExe & """ """ & cliPath & """ repatch --quiet", 0, False',
        'Else',
        '    On Error Resume Next',
        '    shell.Run "node """ & cliPath & """ repatch --quiet", 0, False',
        '    On Error GoTo 0',
        'End If',
        ''
    ].join('\r\n');

    fs.writeFileSync(path.join(engineDir, 'launch-antigravity.vbs'), launchVbs, 'utf8');
    fs.writeFileSync(path.join(engineDir, 'repatch-silent.vbs'), repatchVbs, 'utf8');
}

function appendRepatchLog(themeDir, message) {
    try {
        fs.mkdirSync(themeDir, { recursive: true });
        const logPath = path.join(themeDir, 'repatch.log');
        const line = `[${new Date().toISOString()}] ${message}\n`;
        let prev = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
        if (prev.length > 4096) prev = prev.slice(-3072);
        fs.writeFileSync(logPath, prev + line, 'utf8');
    } catch (_e) {}
}

function detectAntigravityExe(asarPath) {
    if (!asarPath) return null;
    if (process.platform === 'win32') {
        const direct = path.resolve(path.dirname(asarPath), '..', 'Antigravity.exe');
        if (fs.existsSync(direct)) return direct;
        const fallback = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe');
        return fs.existsSync(fallback) ? fallback : null;
    }
    if (process.platform === 'darwin') {
        const appBundle = path.resolve(path.dirname(asarPath), '..', '..');
        return fs.existsSync(appBundle) ? appBundle : null;
    }
    const linuxBin = path.resolve(path.dirname(asarPath), '..', 'antigravity');
    return fs.existsSync(linuxBin) ? linuxBin : null;
}

function resolveWindowsKnownFolders() {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const userProfile = process.env.USERPROFILE || os.homedir();
    const oneDrive = process.env.OneDrive || process.env.OneDriveConsumer || '';
    let desktopDir = oneDrive && fs.existsSync(path.join(oneDrive, 'Desktop'))
        ? path.join(oneDrive, 'Desktop')
        : path.join(userProfile, 'Desktop');
    let programsDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    let startupDir = path.join(programsDir, 'Startup');

    if (process.platform === 'win32') {
        const res = spawnSync('powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Write-Output ([Environment]::GetFolderPath('Desktop')); Write-Output ([Environment]::GetFolderPath('Programs')); Write-Output ([Environment]::GetFolderPath('Startup'))"
        ], { encoding: 'utf8', windowsHide: true });
        if (res.status === 0 && res.stdout) {
            const lines = res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
            if (lines[0]) desktopDir = lines[0];
            if (lines[1]) programsDir = lines[1];
            if (lines[2]) startupDir = lines[2];
        }
    }
    return { desktopDir, programsDir, startupDir };
}

function getWindowsAutoRepatchPaths() {
    const { desktopDir, programsDir, startupDir } = resolveWindowsKnownFolders();
    return {
        desktopShortcut: path.join(desktopDir, SHORTCUT_NAME),
        startMenuShortcut: path.join(programsDir, SHORTCUT_NAME),
        startupShortcut: path.join(startupDir, STARTUP_SHORTCUT_NAME)
    };
}

function createWindowsShortcut(shortcutPath, targetPath, argsStr, iconLocation, workingDir, description) {
    const script = [
        '$ws = New-Object -ComObject WScript.Shell',
        '$sc = $ws.CreateShortcut($env:AGW_SC_PATH)',
        '$sc.TargetPath = $env:AGW_SC_TARGET',
        '$sc.Arguments = $env:AGW_SC_ARGS',
        'if ($env:AGW_SC_ICON) { $sc.IconLocation = $env:AGW_SC_ICON }',
        'if ($env:AGW_SC_WORKDIR) { $sc.WorkingDirectory = $env:AGW_SC_WORKDIR }',
        'if ($env:AGW_SC_DESC) { $sc.Description = $env:AGW_SC_DESC }',
        '$sc.Save()'
    ].join('; ');
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8',
        windowsHide: true,
        env: {
            ...process.env,
            AGW_SC_PATH: shortcutPath,
            AGW_SC_TARGET: targetPath,
            AGW_SC_ARGS: argsStr || '',
            AGW_SC_ICON: iconLocation || '',
            AGW_SC_WORKDIR: workingDir || '',
            AGW_SC_DESC: description || ''
        }
    });
    if (res.status !== 0) {
        throw new Error(`Failed to create shortcut "${shortcutPath}": ${(res.stderr || res.stdout || '').trim()}`);
    }
}

/**
 * Copy runtime engine files into <themeDir>/engine so in-app Save IPC and Auto-Repatch work independently of the repo path.
 * @param {string} themeDir
 */
function syncEngineFiles(themeDir) {
    const engineDir = path.join(themeDir, 'engine');
    fs.mkdirSync(engineDir, { recursive: true });
    const copies = [
        [ASAR_PATCHER_PATH, 'asar-patcher.js'],
        [HOOK_BODY_PATH, 'hook-body.js'],
        [CSS_BUILDER_PATH, 'css-builder.js'],
        [UI_BAR_PATH, 'ui-bar.js'],
        [UI_STUDIO_PATH, 'ui-studio.js'],
        [BRIDGE_PRELOAD_PATH, 'bridge-preload.js'],
        [__filename, 'cli.js']
    ];
    for (const [src, destName] of copies) {
        const dest = path.join(engineDir, destName);
        if (fs.existsSync(src) && path.resolve(src).toLowerCase() !== path.resolve(dest).toLowerCase()) {
            fs.copyFileSync(src, dest);
        }
    }
    writeWindowsLaunchers(engineDir);
    if (fs.existsSync(DEFAULT_LOADING_ART_PATH)) {
        const mediaDir = path.join(themeDir, 'media');
        fs.mkdirSync(mediaDir, { recursive: true });
        const destArt = path.join(mediaDir, 'kivotos-halo.jpg');
        if (!fs.existsSync(destArt)) {
            linkOrCopyFile(DEFAULT_LOADING_ART_PATH, destArt);
        }
    }
    if (fs.existsSync(DEFAULT_PRESETS_MEDIA_DIR)) {
        syncDirFiles(DEFAULT_PRESETS_MEDIA_DIR, path.join(themeDir, 'media', 'presets'));
    }
    if (fs.existsSync(PRESETS_PATH)) {
        const rawPresets = JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
        const annotated = {};
        for (const [key, entry] of Object.entries(rawPresets)) {
            const copy = { ...entry };
            delete copy.missingAsset;
            if (copy.mode === 'video' && typeof copy.videoFile === 'string') {
                if (!fs.existsSync(path.join(themeDir, copy.videoFile))) {
                    copy.missingAsset = true;
                }
            }
            annotated[key] = copy;
        }
        fs.writeFileSync(path.join(engineDir, 'presets.json'), `${JSON.stringify(annotated, null, 2)}\n`, 'utf8');
    }
    if (fs.existsSync(DEFAULT_FONTS_DIR)) {
        const fontsDestDir = path.join(themeDir, 'fonts');
        fs.mkdirSync(fontsDestDir, { recursive: true });
        for (const entry of fs.readdirSync(DEFAULT_FONTS_DIR)) {
            if (!/\.(woff2|woff|ttf|otf)$/i.test(entry)) continue;
            const srcFont = path.join(DEFAULT_FONTS_DIR, entry);
            const destFont = path.join(fontsDestDir, entry);
            if (!fs.existsSync(destFont)) {
                fs.copyFileSync(srcFont, destFont);
            }
        }
    }
    return engineDir;
}

function parseArgs(argv) {
    const positionals = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg.startsWith('--')) {
            const eqIdx = arg.indexOf('=');
            if (eqIdx !== -1) {
                flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
            } else {
                const key = arg.slice(2);
                const next = argv[i + 1];
                if (next !== undefined && !next.startsWith('--')) {
                    flags[key] = next;
                    i++;
                } else {
                    flags[key] = true;
                }
            }
        } else {
            positionals.push(arg);
        }
    }
    return { command: positionals[0] || 'help', rest: positionals.slice(1), flags };
}

function readConfig(themeDir) {
    const configPath = path.join(themeDir, 'config.json');
    if (!fs.existsSync(configPath)) return { ...DEFAULT_CONFIG };
    try {
        return normalizeConfig(JSON.parse(fs.readFileSync(configPath, 'utf8')));
    } catch (_e) {
        return { ...DEFAULT_CONFIG };
    }
}

function writeThemeFiles(themeDir, config, options = {}) {
    syncEngineFiles(themeDir);
    const presets = options.presets || loadPresets();
    const uiBarTemplate = fs.existsSync(UI_BAR_PATH) ? fs.readFileSync(UI_BAR_PATH, 'utf8') : '';
    const out = buildAndWriteThemeFiles(themeDir, config, {
        presets,
        uiBarTemplate,
        cliPath: path.join(themeDir, 'engine', 'cli.js'),
        disableBar: Boolean(options.disableBar)
    });
    pruneOrphanMedia(themeDir, out.config);
    return out;
}

function applyFlagOverrides(config, flags) {
    const next = { ...config };
    if (flags.dim !== undefined) next.dimDark = Number(flags.dim);
    if (flags['dim-dark'] !== undefined) next.dimDark = Number(flags['dim-dark']);
    if (flags['dim-light'] !== undefined) next.dimLight = Number(flags['dim-light']);
    if (flags['sidebar-opacity'] !== undefined) {
        next.sidebarOpacityDark = Number(flags['sidebar-opacity']);
        next.sidebarOpacityLight = Number(flags['sidebar-opacity']);
    }
    if (flags['surface-opacity'] !== undefined) {
        next.surfaceOpacityDark = Number(flags['surface-opacity']);
        next.surfaceOpacityLight = Number(flags['surface-opacity']);
    }
    if (flags.fit !== undefined) next.fit = String(flags.fit);
    if (flags.position !== undefined) next.position = String(flags.position);
    if (flags.accent !== undefined) next.accent = flags.accent === 'none' ? null : String(flags.accent);
    if (flags['bubble-style'] !== undefined) next.bubbleStyle = String(flags['bubble-style']);
    if (flags['composer-style'] !== undefined) next.composerStyle = String(flags['composer-style']);
    if (flags.font !== undefined) next.fontFamily = String(flags.font);
    if (flags['text-contrast'] !== undefined) next.textContrast = String(flags['text-contrast']);
    if (flags['text-shadow'] !== undefined) next.textShadow = Number(flags['text-shadow']);
    if (flags['chat-scrim'] !== undefined) next.chatScrim = Number(flags['chat-scrim']);
    if (flags['text-weight'] !== undefined) next.textWeight = String(flags['text-weight']);
    if (flags['no-animations'] !== undefined) next.disableAnimations = Boolean(flags['no-animations']);
    return normalizeConfig(next);
}

function copyMediaIntoThemeDir(mediaPath, themeDir) {
    const resolved = path.resolve(mediaPath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Media file not found: ${resolved}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    const isVideo = Boolean(VIDEO_MIME_MAP[ext]);
    const isImage = Boolean(IMAGE_MIME_MAP[ext]);
    if (!isVideo && !isImage) {
        throw new Error(`Unsupported format "${ext}". Supported images: ${Object.keys(IMAGE_MIME_MAP).join(', ')}; videos: ${Object.keys(VIDEO_MIME_MAP).join(', ')}`);
    }
    const stat = fs.statSync(resolved);
    if (isImage && stat.size > 8 * 1024 * 1024) {
        console.warn(`[warn] Image is ${(stat.size / (1024 * 1024)).toFixed(1)} MB. Consider compressing to JPG/WebP (< 3 MB).`);
    }
    const mediaDir = path.join(themeDir, 'media');
    const stored = storeDedupedMediaFile(mediaDir, { sourcePath: resolved, ext, prefix: 'media' });
    if (isImage) {
        encodeImageDataUri(stored.absPath);
    }
    return {
        relPath: stored.relPath,
        type: isVideo ? 'video' : 'image',
        label: path.basename(resolved)
    };
}

function applyMediaTarget(cfg, target, themeDir, presets) {
    if (target === 'none' || target === 'off') {
        return { ...cfg, mode: 'none' };
    }
    if (presets[target]) {
        return normalizeConfig({ ...cfg, ...presets[target] });
    }
    const copied = copyMediaIntoThemeDir(target, themeDir);
    const saved = Array.isArray(cfg.savedItems) ? cfg.savedItems : [];
    const nextSaved = [
        { file: copied.relPath, type: copied.type, label: copied.label, durationSec: null },
        ...saved.filter((x) => x && x.file !== copied.relPath)
    ].slice(0, 16);
    if (copied.type === 'video') {
        return normalizeConfig({ ...cfg, mode: 'video', videoFile: copied.relPath, savedItems: nextSaved });
    }
    return normalizeConfig({ ...cfg, mode: 'image', wallpaperFile: copied.relPath, savedItems: nextSaved });
}

function printHelp() {
    console.log(`antigravity-static-wallpaper — Lightweight static & ≤3m video wallpaper + Studio bar for Antigravity 2.x

Usage:
  node src/cli.js install [image-or-video-or-preset] [options]
  node src/cli.js set <image-or-video-path | preset-name | none> [options]
  node src/cli.js config [options]
  node src/cli.js repatch [--asar <path>] [--quiet]
  node src/cli.js launch [antigravity-args...]
  node src/cli.js auto-repatch <install|uninstall|status>
  node src/cli.js status [--asar <path>]
  node src/cli.js verify [--asar <path>] [--theme-dir <path>]
  node src/cli.js uninstall [--asar <path>]
  node src/cli.js presets

Options:
  --asar <path>             Path to Antigravity resources/app.asar (auto-detected)
  --theme-dir <path>        Override custom-theme directory (default: %APPDATA%/Antigravity/custom-theme)
  --dim <0..1>              Dark-mode scrim darkness over wallpaper (default: 0.52)
  --dim-light <0..1>        Light-mode scrim lightness over wallpaper (default: 0.70)
  --sidebar-opacity <0..1>  Sidebar background opacity (default: 0.48)
  --surface-opacity <0..1>  Input/card opacity (default: 0.72)
  --fit <mode>              CSS background-size: cover | contain | 100% 100% (default: cover)
  --position <pos>          CSS background-position: center | top | bottom (default: center)
  --accent <hex|none>       Optional primary accent hex color
  --font <id>               UI font: default | blue-archive | blue-archive-tech | segoe-ui
  --text-contrast <level>   Text contrast boost: off | medium | high | max (default: high)
  --text-shadow <0..1>      Subtitle-grade text shadow/outline strength (default: 0.75)
  --chat-scrim <0..0.75>    Extra translucent reading scrim behind chat pane (default: 0)
  --text-weight <w>         Base text weight: normal | medium
  --no-animations           Disable UI transition animations
  --no-bar                  Disable in-app Themes Studio bar
`);
}

function runRepatch(asarPath, themeDir, options = {}) {
    const quiet = Boolean(options.quiet);
    const log = (msg) => {
        appendRepatchLog(themeDir, msg);
        if (!quiet) console.log(msg);
    };
    const status = getAsarStatus(asarPath);
    if (!status.exists) {
        log(`skip: app.asar not found at ${asarPath}`);
        return { action: 'missing', patched: false, status };
    }
    if (status.patched) {
        if (!quiet) console.log(`Already patched (v${status.appVersion || 'unknown'}): ${asarPath}`);
        return { action: 'already-patched', patched: true, status };
    }
    if (!status.anchorFound) {
        log(`warn: Antigravity v${status.appVersion || 'unknown'} anchor not found in ${asarPath}; skipped auto-repatch.`);
        return { action: 'no-anchor', patched: false, status };
    }
    const cfg = readConfig(themeDir);
    const needRebuild = !fs.existsSync(path.join(themeDir, 'current.js'))
        || (cfg.mode !== 'none' && !fs.existsSync(path.join(themeDir, 'current.css')));
    if (needRebuild || options.sync) {
        writeThemeFiles(themeDir, cfg, { presets: loadPresets() });
    }
    try {
        const res = patchAsar(asarPath);
        log(`repatched: Antigravity v${status.appVersion || 'unknown'} (${res.utilsPath})`);
        return { action: 'repatched', patched: true, status: getAsarStatus(asarPath) };
    } catch (err) {
        const code = err && err.code ? err.code : 'ERR';
        log(`skip(${code}): could not patch ${asarPath} (Antigravity may be running): ${err && err.message ? err.message : err}`);
        return { action: 'locked', patched: false, error: err };
    }
}

function runCli(argv = process.argv.slice(2)) {
    const { command, rest, flags } = parseArgs(argv);
    const themeDir = flags['theme-dir'] ? path.resolve(String(flags['theme-dir'])) : getThemeDataDir();
    const presets = loadPresets();

    if (command === 'help' || command === '--help' || command === '-h') {
        printHelp();
        return 0;
    }

    if (command === 'repatch') {
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        if (!asarPath) {
            if (!flags.quiet) console.error('Antigravity app.asar not found. Pass --asar <path> explicitly.');
            return flags.quiet ? 0 : 1;
        }
        const out = runRepatch(asarPath, themeDir, { quiet: Boolean(flags.quiet), sync: Boolean(flags.sync) });
        if (out.action === 'locked' && !flags.quiet) return 1;
        return 0;
    }

    if (command === 'launch') {
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        if (asarPath) {
            try { runRepatch(asarPath, themeDir, { quiet: true }); } catch (_e) {}
        }
        const exePath = detectAntigravityExe(asarPath);
        if (!exePath) {
            console.error('Antigravity executable not found.');
            return 1;
        }
        const launchArgs = [];
        for (let i = 1; i < argv.length; i++) {
            const a = argv[i];
            if (a === '--') continue;
            if (a === '--asar' || a === '--theme-dir') { i++; continue; }
            if (a.startsWith('--asar=') || a.startsWith('--theme-dir=')) continue;
            launchArgs.push(a);
        }
        if (process.platform === 'darwin') {
            const child = spawn('open', ['-a', exePath, ...(launchArgs.length ? ['--args', ...launchArgs] : [])], {
                detached: true,
                stdio: 'ignore'
            });
            child.unref();
        } else {
            const child = spawn(exePath, launchArgs, {
                detached: true,
                stdio: 'ignore',
                windowsHide: false
            });
            child.unref();
        }
        return 0;
    }

    if (command === 'auto-repatch') {
        const sub = rest[0] || 'status';
        if (process.platform !== 'win32') {
            console.error('auto-repatch shortcuts are currently Windows-only. On macOS/Linux, launch via `node src/cli.js launch`.');
            return 1;
        }
        const paths = getWindowsAutoRepatchPaths();
        const engineDir = path.join(themeDir, 'engine');
        const launchVbs = path.join(engineDir, 'launch-antigravity.vbs');
        const repatchVbs = path.join(engineDir, 'repatch-silent.vbs');
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);

        if (sub === 'status') {
            const st = asarPath ? getAsarStatus(asarPath) : null;
            console.log(JSON.stringify({
                desktopShortcut: fs.existsSync(paths.desktopShortcut),
                startMenuShortcut: fs.existsSync(paths.startMenuShortcut),
                startupAutoRepatch: fs.existsSync(paths.startupShortcut),
                launchVbsExists: fs.existsSync(launchVbs),
                repatchVbsExists: fs.existsSync(repatchVbs),
                asarPatched: st ? st.patched : null,
                appVersion: st ? st.appVersion : null
            }, null, 2));
            return 0;
        }

        if (sub === 'install') {
            syncEngineFiles(themeDir);
            const exePath = detectAntigravityExe(asarPath);
            const wscriptExe = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'wscript.exe');
            const iconLoc = exePath ? `${exePath},0` : '';
            const workDir = exePath ? path.dirname(exePath) : engineDir;
            const created = [];
            if (fs.existsSync(path.dirname(paths.desktopShortcut))) {
                createWindowsShortcut(
                    paths.desktopShortcut,
                    wscriptExe,
                    `"${launchVbs}"`,
                    iconLoc,
                    workDir,
                    'Launch Antigravity with automatic theme repatch after updates'
                );
                created.push(paths.desktopShortcut);
            }
            if (fs.existsSync(path.dirname(paths.startMenuShortcut))) {
                createWindowsShortcut(
                    paths.startMenuShortcut,
                    wscriptExe,
                    `"${launchVbs}"`,
                    iconLoc,
                    workDir,
                    'Launch Antigravity with automatic theme repatch after updates'
                );
                created.push(paths.startMenuShortcut);
            }
            if (fs.existsSync(path.dirname(paths.startupShortcut))) {
                createWindowsShortcut(
                    paths.startupShortcut,
                    wscriptExe,
                    `"${repatchVbs}"`,
                    iconLoc,
                    engineDir,
                    'Automatically re-apply Antigravity theme after app updates on Windows logon'
                );
                created.push(paths.startupShortcut);
            }
            for (const p of created) console.log(`Created: ${p}`);
            if (asarPath) {
                const rep = runRepatch(asarPath, themeDir, { quiet: false });
                if (rep.action === 'locked') {
                    console.log('Antigravity is currently open. Close it once and reopen using "Antigravity (Themed)" to auto-patch immediately!');
                }
            }
            console.log('Auto-repatch enabled (0 background daemons, 0 RAM). Pin "Antigravity (Themed)" to Taskbar or Start Menu.');
            return 0;
        }

        if (sub === 'uninstall') {
            for (const p of [paths.desktopShortcut, paths.startMenuShortcut, paths.startupShortcut]) {
                if (fs.existsSync(p)) {
                    fs.rmSync(p, { force: true });
                    console.log(`Removed: ${p}`);
                }
            }
            console.log('Auto-repatch shortcuts and Windows logon hook removed.');
            return 0;
        }

        console.error(`Unknown auto-repatch action: ${sub}. Use install | uninstall | status.`);
        return 1;
    }

    if (command === 'presets') {
        for (const [name, info] of Object.entries(presets)) {
            console.log(`- ${name}: ${info.description}`);
        }
        return 0;
    }

    if (command === 'status') {
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        if (!asarPath) {
            console.error('Antigravity app.asar not found. Pass --asar <path> explicitly.');
            return 1;
        }
        const status = getAsarStatus(asarPath);
        const cssPath = path.join(themeDir, 'current.css');
        const cfg = readConfig(themeDir);
        console.log(JSON.stringify({
            ...status,
            themeDir,
            cssExists: fs.existsSync(cssPath),
            mode: cfg.mode,
            wallpaperFile: cfg.wallpaperFile,
            videoFile: cfg.videoFile
        }, null, 2));
        return 0;
    }

    if (command === 'verify') {
        const errors = [];
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        const asarStatus = asarPath ? getAsarStatus(asarPath) : null;
        const cfg = readConfig(themeDir);
        const cssPath = path.join(themeDir, 'current.css');
        const jsPath = path.join(themeDir, 'current.js');
        const studioPath = path.join(themeDir, 'engine', 'ui-studio.js');
        const preloadPath = path.join(themeDir, 'engine', 'bridge-preload.js');

        const cssText = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
        const jsText = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, 'utf8') : '';
        const studioText = fs.existsSync(studioPath) ? fs.readFileSync(studioPath, 'utf8') : '';

        if (cfg.mode !== 'none' && !cssText) errors.push('Missing current.css for active mode');
        if (cssText.includes(':has(')) errors.push('current.css contains :has() selector');
        if (/^\s*\*\s*,/m.test(cssText)) errors.push('current.css contains universal * blur reset');
        if (/backdrop-filter\s*:\s*(?!none\b)[^;]*blur\(/i.test(cssText)) errors.push('current.css contains live backdrop-filter blur');

        if (!fs.existsSync(preloadPath)) errors.push('Missing engine/bridge-preload.js');
        if (jsText) {
            try { new vm.Script(jsText, { filename: 'current.js' }); } catch (e) { errors.push(`current.js syntax error: ${e.message}`); }
            if (Buffer.byteLength(jsText, 'utf8') > 60 * 1024) errors.push('current.js exceeds 60 KB startup budget');
            if (jsText.includes(':has(')) errors.push('current.js contains :has() selector');
        }
        if (studioText) {
            try { new vm.Script(studioText, { filename: 'ui-studio.js' }); } catch (e) { errors.push(`ui-studio.js syntax error: ${e.message}`); }
            if (studioText.includes('mediaSourcePath')) errors.push('ui-studio.js references disallowed mediaSourcePath');
            if (studioText.includes('${item.label}')) errors.push('ui-studio.js contains unsafe item.label innerHTML interpolation');
        } else {
            errors.push('Missing engine/ui-studio.js');
        }

        if (cfg.mode === 'image' && cfg.wallpaperFile && !fs.existsSync(path.join(themeDir, cfg.wallpaperFile))) {
            errors.push(`Missing wallpaperFile: ${cfg.wallpaperFile}`);
        }
        if (cfg.mode === 'video' && cfg.videoFile && !fs.existsSync(path.join(themeDir, cfg.videoFile))) {
            errors.push(`Missing videoFile: ${cfg.videoFile}`);
        }

        const report = {
            ok: errors.length === 0,
            themeDir,
            mode: cfg.mode,
            asarPatched: asarStatus ? asarStatus.patched : null,
            hasBackup: asarStatus ? asarStatus.hasBackup : null,
            currentCssBytes: Buffer.byteLength(cssText, 'utf8'),
            currentJsBytes: Buffer.byteLength(jsText, 'utf8'),
            studioJsBytes: Buffer.byteLength(studioText, 'utf8'),
            errors
        };
        console.log(JSON.stringify(report, null, 2));
        return report.ok ? 0 : 1;
    }

    if (command === 'set' || command === 'config') {
        let cfg = readConfig(themeDir);
        const target = rest[0];
        if (command === 'set') {
            if (!target) {
                console.error('Missing target. Provide an image/video path, preset name, or "none".');
                return 1;
            }
            cfg = applyMediaTarget(cfg, target, themeDir, presets);
        }
        cfg = applyFlagOverrides(cfg, flags);
        const out = writeThemeFiles(themeDir, cfg, { presets, disableBar: Boolean(flags['no-bar']) });
        console.log(`Updated ${out.cssPath} (${out.bytes} bytes, mode=${cfg.mode}).`);
        console.log('Press Ctrl+R (or Cmd+R) inside Antigravity to reload immediately.');
        return 0;
    }

    if (command === 'install') {
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        if (!asarPath) {
            console.error('Antigravity app.asar not found. Pass --asar <path> explicitly.');
            return 1;
        }
        let cfg = readConfig(themeDir);
        const target = rest[0];
        if (target) {
            cfg = applyMediaTarget(cfg, target, themeDir, presets);
        }
        cfg = applyFlagOverrides(cfg, flags);
        const out = writeThemeFiles(themeDir, cfg, { presets, disableBar: Boolean(flags['no-bar']) });
        const res = patchAsar(asarPath);
        console.log(`Patched: ${res.asarPath} (${res.utilsPath})`);
        console.log(`Backup:  ${res.backupPath}`);
        console.log(`Theme:   ${out.cssPath} (mode=${cfg.mode})`);
        console.log('Restart Antigravity once. Afterwards, use the in-app Themes Studio button + "Lưu" directly without PowerShell!');
        return 0;
    }

    if (command === 'uninstall') {
        const asarPath = detectAsarPath(flags.asar ? String(flags.asar) : null);
        if (!asarPath) {
            console.error('Antigravity app.asar not found. Pass --asar <path> explicitly.');
            return 1;
        }
        const res = restoreAsar(asarPath);
        console.log(res.restoredFromBackup
            ? `Restored original app.asar from backup: ${res.asarPath}`
            : `Removed hook from ${res.asarPath}`);
        return 0;
    }

    console.error(`Unknown command: ${command}`);
    printHelp();
    return 1;
}

if (require.main === module) {
    try {
        process.exitCode = runCli();
    } catch (err) {
        console.error(`[error] ${err && err.message ? err.message : err}`);
        process.exitCode = 1;
    }
}

module.exports = {
    parseArgs,
    readConfig,
    writeThemeFiles,
    syncEngineFiles,
    copyMediaIntoThemeDir,
    getWindowsAutoRepatchPaths,
    runRepatch,
    runCli
};
