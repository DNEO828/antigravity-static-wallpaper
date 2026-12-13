'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMAGE_MIME_MAP = Object.freeze({
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml'
});

const VIDEO_MIME_MAP = Object.freeze({
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.m4v': 'video/mp4',
    '.mkv': 'video/x-matroska'
});

const FONT_MIME_MAP = Object.freeze({
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf'
});

const MIME_MAP = Object.freeze({ ...IMAGE_MIME_MAP, ...VIDEO_MIME_MAP, ...FONT_MIME_MAP });
const MAX_VIDEO_DURATION_SEC = 180; // 3 minutes strict cap

const BUBBLE_STYLES = Object.freeze(['default', 'indigo-glow', 'cyan-frost', 'amber-cosmic']);
const COMPOSER_STYLES = Object.freeze(['default', 'translucent', 'accent-frame', 'amber-double']);
const LOADING_STYLES = Object.freeze(['astral', 'monolith', 'solar', 'violet']);
const LOADING_INDICATORS = Object.freeze(['both', 'bar', 'ring']);
const LOADING_REVEALS = Object.freeze(['split', 'iris', 'fade']);
const FONT_FAMILIES = Object.freeze(['default', 'blue-archive', 'blue-archive-tech', 'segoe-ui']);
const TEXT_CONTRASTS = Object.freeze(['off', 'medium', 'high', 'max']);
const TEXT_WEIGHTS = Object.freeze(['normal', 'medium']);

const DEFAULT_CONFIG = Object.freeze({
    mode: 'gradient',
    wallpaperFile: null,
    videoFile: null,
    videoMuted: true,
    videoPaused: false,
    gradient: 'linear-gradient(135deg, #0b1020 0%, #151c32 52%, #0d1322 100%)',
    solidColor: '#0f1117',
    fit: 'cover',
    position: 'center',
    dimDark: 0.52,
    dimLight: 0.70,
    sidebarOpacityDark: 0.48,
    sidebarOpacityLight: 0.68,
    surfaceOpacityDark: 0.72,
    surfaceOpacityLight: 0.82,
    bubbleStyle: 'default',
    composerStyle: 'default',
    fontFamily: 'blue-archive',
    textContrast: 'high',
    textShadow: 0.75,
    chatScrim: 0,
    textWeight: 'normal',
    loadingEnabled: false,
    loadingPressToStart: false,
    loadingStyle: 'astral',
    loadingIndicator: 'both',
    loadingReveal: 'split',
    loadingImageFile: null,
    loadingText: 'SYNCHRONIZING WORKSPACE',
    accent: null,
    disableAnimations: false,
    savedItems: []
});

function clampOpacity(val, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, Number(n.toFixed(3))));
}

function sanitizeCssValue(val, fallback) {
    if (typeof val !== 'string') return fallback;
    const cleaned = val.replace(/[;{}<>]/g, '').trim();
    return cleaned || fallback;
}

function normalizeHexColor(val) {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) ? trimmed : null;
}

function sanitizeRelPath(rel) {
    const cleaned = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!cleaned || cleaned.includes('\0') || /^[a-zA-Z]:/.test(cleaned)) return '';
    if (cleaned.split('/').some((seg) => !seg || seg === '..' || seg === '.')) return '';
    return cleaned;
}

function hashFileSha256(filePath) {
    const fd = fs.openSync(filePath, 'r');
    try {
        const hash = crypto.createHash('sha256');
        const buf = Buffer.allocUnsafe(256 * 1024);
        let pos = 0;
        for (;;) {
            const n = fs.readSync(fd, buf, 0, buf.length, pos);
            if (n <= 0) break;
            hash.update(buf.subarray(0, n));
            pos += n;
        }
        return hash.digest('hex');
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * Store a media file into mediaDir with SHA-256 deduplication so duplicate uploads never bloat disk.
 * @param {string} mediaDir
 * @param {{ sourcePath?: string, buffer?: Buffer, ext: string, prefix?: string }} opts
 */
function storeDedupedMediaFile(mediaDir, opts) {
    fs.mkdirSync(mediaDir, { recursive: true });
    const ext = String(opts.ext || '').toLowerCase();
    const prefix = opts.prefix || 'media';
    const incomingSize = opts.buffer ? opts.buffer.length : fs.statSync(opts.sourcePath).size;
    const incomingHash = opts.buffer
        ? crypto.createHash('sha256').update(opts.buffer).digest('hex')
        : hashFileSha256(opts.sourcePath);

    for (const entry of fs.readdirSync(mediaDir)) {
        if (!entry.toLowerCase().endsWith(ext)) continue;
        const existingPath = path.join(mediaDir, entry);
        try {
            const st = fs.statSync(existingPath);
            if (!st.isFile() || st.size !== incomingSize) continue;
            if (hashFileSha256(existingPath) === incomingHash) {
                return { relPath: `media/${entry}`, absPath: existingPath, deduplicated: true };
            }
        } catch (_e) {}
    }

    const destName = `${prefix}-${Date.now()}-${incomingHash.slice(0, 8)}${ext}`;
    const absPath = path.join(mediaDir, destName);
    if (opts.buffer) {
        fs.writeFileSync(absPath, opts.buffer);
    } else {
        fs.copyFileSync(opts.sourcePath, absPath);
    }
    return { relPath: `media/${destName}`, absPath, deduplicated: false };
}

/**
 * Remove unreferenced auto-generated media-* / loading-* files from <themeDir>/media.
 * @param {string} themeDir
 * @param {Record<string, unknown>} config
 */
function pruneOrphanMedia(themeDir, config) {
    const mediaDir = path.join(themeDir, 'media');
    if (!fs.existsSync(mediaDir)) return 0;
    const keep = new Set();
    const mark = (rel) => {
        const clean = sanitizeRelPath(rel);
        if (clean.startsWith('media/')) keep.add(clean.slice('media/'.length));
    };
    if (config && typeof config === 'object') {
        mark(config.wallpaperFile);
        mark(config.videoFile);
        mark(config.loadingImageFile);
        if (Array.isArray(config.savedItems)) {
            for (const item of config.savedItems) {
                if (item && item.file) mark(item.file);
            }
        }
    }
    let removed = 0;
    for (const entry of fs.readdirSync(mediaDir)) {
        if (!/^(?:media|loading)-\d+/.test(entry)) continue;
        if (keep.has(entry)) continue;
        try {
            fs.rmSync(path.join(mediaDir, entry), { force: true });
            removed++;
        } catch (_e) {}
    }
    return removed;
}

function normalizeSavedItems(items) {
    if (!Array.isArray(items)) return [];
    const out = [];
    for (const item of items.slice(0, 20)) {
        if (!item || typeof item !== 'object') continue;
        const rel = sanitizeRelPath(item.file);
        if (!rel) continue;
        out.push({
            file: rel,
            type: item.type === 'video' ? 'video' : 'image',
            label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 60) : path.basename(rel),
            durationSec: Number.isFinite(Number(item.durationSec)) ? Number(item.durationSec) : null
        });
    }
    return out;
}

/**
 * Normalize raw config object with safe defaults.
 * @param {Record<string, unknown> | null | undefined} raw
 */
function normalizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const validModes = new Set(['image', 'video', 'gradient', 'solid', 'none']);
    const mode = validModes.has(src.mode) ? src.mode : DEFAULT_CONFIG.mode;
    return {
        mode,
        wallpaperFile: typeof src.wallpaperFile === 'string' && sanitizeRelPath(src.wallpaperFile) ? sanitizeRelPath(src.wallpaperFile) : null,
        videoFile: typeof src.videoFile === 'string' && sanitizeRelPath(src.videoFile) ? sanitizeRelPath(src.videoFile) : null,
        videoMuted: src.videoMuted !== false,
        videoPaused: Boolean(src.videoPaused),
        gradient: sanitizeCssValue(src.gradient, DEFAULT_CONFIG.gradient),
        solidColor: normalizeHexColor(src.solidColor) || DEFAULT_CONFIG.solidColor,
        fit: sanitizeCssValue(src.fit, DEFAULT_CONFIG.fit),
        position: sanitizeCssValue(src.position, DEFAULT_CONFIG.position),
        dimDark: clampOpacity(src.dimDark, DEFAULT_CONFIG.dimDark),
        dimLight: clampOpacity(src.dimLight, DEFAULT_CONFIG.dimLight),
        sidebarOpacityDark: clampOpacity(src.sidebarOpacityDark, DEFAULT_CONFIG.sidebarOpacityDark),
        sidebarOpacityLight: clampOpacity(src.sidebarOpacityLight, DEFAULT_CONFIG.sidebarOpacityLight),
        surfaceOpacityDark: clampOpacity(src.surfaceOpacityDark, DEFAULT_CONFIG.surfaceOpacityDark),
        surfaceOpacityLight: clampOpacity(src.surfaceOpacityLight, DEFAULT_CONFIG.surfaceOpacityLight),
        bubbleStyle: BUBBLE_STYLES.includes(src.bubbleStyle) ? src.bubbleStyle : 'default',
        composerStyle: COMPOSER_STYLES.includes(src.composerStyle) ? src.composerStyle : 'default',
        fontFamily: FONT_FAMILIES.includes(src.fontFamily) ? src.fontFamily : DEFAULT_CONFIG.fontFamily,
        textContrast: TEXT_CONTRASTS.includes(src.textContrast) ? src.textContrast : DEFAULT_CONFIG.textContrast,
        textShadow: clampOpacity(src.textShadow, DEFAULT_CONFIG.textShadow),
        chatScrim: Math.min(0.75, clampOpacity(src.chatScrim, DEFAULT_CONFIG.chatScrim)),
        textWeight: TEXT_WEIGHTS.includes(src.textWeight) ? src.textWeight : DEFAULT_CONFIG.textWeight,
        loadingEnabled: src.loadingEnabled === true,
        loadingPressToStart: src.loadingPressToStart === true,
        loadingStyle: LOADING_STYLES.includes(src.loadingStyle) ? src.loadingStyle : 'astral',
        loadingIndicator: LOADING_INDICATORS.includes(src.loadingIndicator) ? src.loadingIndicator : 'both',
        loadingReveal: LOADING_REVEALS.includes(src.loadingReveal) ? src.loadingReveal : 'split',
        loadingImageFile: typeof src.loadingImageFile === 'string' && sanitizeRelPath(src.loadingImageFile) ? sanitizeRelPath(src.loadingImageFile) : null,
        loadingText: typeof src.loadingText === 'string' && src.loadingText.trim() ? src.loadingText.trim().slice(0, 80) : DEFAULT_CONFIG.loadingText,
        accent: normalizeHexColor(src.accent),
        disableAnimations: Boolean(src.disableAnimations),
        savedItems: normalizeSavedItems(src.savedItems)
    };
}

/**
 * Encode a local image file as a base64 data URI for CSP-safe insertCSS.
 * @param {string} imagePath
 * @returns {{ dataUri: string, bytes: number, mime: string }}
 */
function encodeImageDataUri(imagePath) {
    const resolved = path.resolve(imagePath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Image file not found: ${resolved}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = IMAGE_MIME_MAP[ext];
    if (!mime) {
        throw new Error(`Unsupported image format "${ext}". Supported: ${Object.keys(IMAGE_MIME_MAP).join(', ')}`);
    }
    const buf = fs.readFileSync(resolved);
    return {
        dataUri: `data:${mime};base64,${buf.toString('base64')}`,
        bytes: buf.length,
        mime
    };
}

function getBubbleDecorationCss(bubbleStyle) {
    if (bubbleStyle === 'indigo-glow') {
        return `\n[data-testid="user-input-step"] div[class*="bg-card-border"] {\n  border: 1px solid rgba(167, 139, 250, 0.50) !important;\n  box-shadow: 0 0 14px rgba(139, 92, 246, 0.16) !important;\n}\n`;
    }
    if (bubbleStyle === 'cyan-frost') {
        return `\n[data-testid="user-input-step"] div[class*="bg-card-border"] {\n  border: 1px solid rgba(56, 189, 248, 0.52) !important;\n  box-shadow: 0 0 14px rgba(56, 189, 248, 0.16) !important;\n}\n`;
    }
    if (bubbleStyle === 'amber-cosmic') {
        return `\n[data-testid="user-input-step"] div[class*="bg-card-border"] {\n  border: 1px solid rgba(245, 158, 11, 0.52) !important;\n  box-shadow: 0 0 14px rgba(245, 158, 11, 0.16) !important;\n}\n`;
    }
    return '';
}

function getComposerDecorationCss(composerStyle, sfD, sfL) {
    const sel = `.surface-composer,\n[data-agw-composer="1"]`;
    if (composerStyle === 'translucent') {
        const lightD = Math.max(0.24, Number((sfD - 0.28).toFixed(3)));
        const lightL = Math.max(0.32, Number((sfL - 0.28).toFixed(3)));
        return `\n${sel} {\n  background-color: rgba(20, 23, 32, ${lightD}) !important;\n  border: 1px solid rgba(255, 255, 255, 0.18) !important;\n}\n:is(body.theme-light, body.light, html.theme-light, html.light) :is(${sel}) {\n  background-color: rgba(255, 255, 255, ${lightL}) !important;\n}\n`;
    }
    if (composerStyle === 'accent-frame') {
        return `\n${sel} {\n  border: 1px solid color-mix(in srgb, var(--primary, #60a5fa) 55%, transparent) !important;\n}\n`;
    }
    if (composerStyle === 'amber-double') {
        return `\n${sel} {\n  border: 1px solid rgba(245, 158, 11, 0.65) !important;\n  outline: 1px solid rgba(245, 158, 11, 0.24) !important;\n  outline-offset: 2px !important;\n}\n`;
    }
    return '';
}

function getFontStack(fontFamily) {
    if (fontFamily === 'blue-archive') {
        return `'AGW Blue Archive', 'Noto Sans', 'Segoe UI', system-ui, -apple-system, sans-serif`;
    }
    if (fontFamily === 'blue-archive-tech') {
        return `'AGW Blue Archive Display', 'Exo 2', 'AGW Blue Archive', 'Noto Sans', 'Segoe UI', sans-serif`;
    }
    if (fontFamily === 'segoe-ui') {
        return `'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif`;
    }
    return '';
}

function getTypographyCss(cfg) {
    const blocks = [];
    const stack = getFontStack(cfg.fontFamily);
    if (stack) {
        blocks.push(`
/* Custom UI & Dialog Typography */
:root,
body {
  --font-sans: ${stack} !important;
  --default-font-family: ${stack} !important;
}
body,
button,
input,
textarea,
select,
main,
.bg-sidebar,
[data-main-content-body],
[data-main-content-header],
[data-markdown-root],
[data-markdown-root] :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, a, strong, em, span:not([class*="icon"]):not([class*="codicon"])) {
  font-family: ${stack} !important;
}
code,
pre,
kbd,
samp,
.monaco-editor,
.monaco-editor *,
.xterm,
.xterm *,
[class*="font-mono"],
[class*="font-mono"] * {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace) !important;
}`);
    }
    if (cfg.textWeight === 'medium') {
        blocks.push(`
/* Slightly bolder body text for crisp legibility over wallpapers */
body,
main,
.bg-sidebar,
[data-main-content-body],
[data-main-content-body] .font-normal,
.bg-sidebar .font-normal {
  font-weight: 500 !important;
}`);
    }
    return blocks.join('\n');
}

function getReadabilityCss(cfg) {
    const blocks = [];
    const lightPrefix = ':is(body.theme-light, body.light, html.theme-light, html.light)';

    if (cfg.chatScrim > 0) {
        const scrimLight = Math.min(0.85, Number((cfg.chatScrim + 0.12).toFixed(3)));
        blocks.push(`
/* Dedicated chat reading veil so wallpaper stays vivid outside reading column */
[data-main-content-body]:not([data-has-browser-hole="true"]) {
  background-color: rgba(9, 12, 20, ${cfg.chatScrim}) !important;
}
${lightPrefix} [data-main-content-body]:not([data-has-browser-hole="true"]) {
  background-color: rgba(248, 250, 252, ${scrimLight}) !important;
}`);
    }

    if (cfg.textContrast && cfg.textContrast !== 'off') {
        const levels = {
            medium: { dPri: '#f1f5f9', dMut: '#cbd5e1', dOp: 0.88, lPri: '#0f172a', lMut: '#334155', lOp: 0.88 },
            high:   { dPri: '#f8fafc', dMut: '#e2e8f0', dOp: 0.95, lPri: '#090d16', lMut: '#1e293b', lOp: 0.95 },
            max:    { dPri: '#ffffff', dMut: '#f1f5f9', dOp: 1,    lPri: '#020617', lMut: '#0f172a', lOp: 1 }
        };
        const lv = levels[cfg.textContrast] || levels.high;
        const mutedClassSel = `:is([class*="text-muted"], [class*="text-gray-4"], [class*="text-gray-5"], [class*="text-gray-6"], [class*="text-zinc-4"], [class*="text-zinc-5"], [class*="text-zinc-6"], [class*="text-slate-4"], [class*="text-slate-5"], [class*="text-slate-6"], [class*="text-neutral-4"], [class*="text-neutral-5"], [class*="text-neutral-6"], [class*="text-foreground/"], [class*="text-white/"], [class*="text-secondary"], [class*="text-tertiary"], [class*="text-subtle"]):not(.monaco-editor):not(.monaco-editor *):not(.xterm):not(.xterm *):not(pre):not(pre *):not(#agw-bar-panel):not(#agw-bar-panel *):not(#agw-boot-splash):not(#agw-boot-splash *)`;
        const fadedRowSel = `:is(span, p, button, a, label, summary, small, div[class*="text-"]):is([class*="opacity-40"], [class*="opacity-50"], [class*="opacity-60"], [class*="opacity-70"], [class*="opacity-75"]):not(.monaco-editor *):not(.xterm *):not(#agw-bar-panel *):not(#agw-boot-splash *)`;

        blocks.push(`
/* High-contrast text & muted-step legibility lift over bright wallpapers */
:root,
body {
  --foreground: ${lv.dPri} !important;
  --color-foreground: ${lv.dPri} !important;
  --card-foreground: ${lv.dPri} !important;
  --color-card-foreground: ${lv.dPri} !important;
  --text-primary: ${lv.dPri} !important;
  --color-text-primary: ${lv.dPri} !important;
  --muted-foreground: ${lv.dMut} !important;
  --color-muted-foreground: ${lv.dMut} !important;
  --secondary-foreground: ${lv.dMut} !important;
  --color-secondary-foreground: ${lv.dMut} !important;
  --text-secondary: ${lv.dMut} !important;
  --text-tertiary: ${lv.dMut} !important;
  --text-muted: ${lv.dMut} !important;
  --color-text-secondary: ${lv.dMut} !important;
  --color-text-tertiary: ${lv.dMut} !important;
  --color-text-muted: ${lv.dMut} !important;
}
${lightPrefix},
html:is(.theme-light, .light) body {
  --foreground: ${lv.lPri} !important;
  --color-foreground: ${lv.lPri} !important;
  --card-foreground: ${lv.lPri} !important;
  --color-card-foreground: ${lv.lPri} !important;
  --text-primary: ${lv.lPri} !important;
  --color-text-primary: ${lv.lPri} !important;
  --muted-foreground: ${lv.lMut} !important;
  --color-muted-foreground: ${lv.lMut} !important;
  --secondary-foreground: ${lv.lMut} !important;
  --color-secondary-foreground: ${lv.lMut} !important;
  --text-secondary: ${lv.lMut} !important;
  --text-tertiary: ${lv.lMut} !important;
  --text-muted: ${lv.lMut} !important;
  --color-text-secondary: ${lv.lMut} !important;
  --color-text-tertiary: ${lv.lMut} !important;
  --color-text-muted: ${lv.lMut} !important;
}
:is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) ${mutedClassSel} {
  color: ${lv.dMut} !important;
}
${lightPrefix} :is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) ${mutedClassSel} {
  color: ${lv.lMut} !important;
}
:is(main, .bg-sidebar, [data-main-content-body], [data-pane-id]) ${fadedRowSel} {
  opacity: ${lv.dOp} !important;
}`);
    }

    if (cfg.textShadow > 0) {
        const s = cfg.textShadow;
        const a1 = Math.min(1, Number((0.64 + s * 0.34).toFixed(2)));
        const a2 = Number((s * 0.82).toFixed(2));
        const darkShadow = `0 1px 2px rgba(0, 0, 0, ${a1}), 0 0 6px rgba(0, 0, 0, ${a2})`;
        const lightShadow = `0 1px 2px rgba(255, 255, 255, ${a1}), 0 0 6px rgba(255, 255, 255, ${a2})`;
        blocks.push(`
/* Subtitle-grade text halo for sharp readability over bright & dark wallpaper areas */
main,
.bg-sidebar,
[data-main-content-body],
[data-main-content-header],
[data-pane-id] {
  text-shadow: ${darkShadow} !important;
}
${lightPrefix} :is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) {
  text-shadow: ${lightShadow} !important;
}
.monaco-editor,
.monaco-editor *,
.xterm,
.xterm *,
pre code,
pre code *,
[role="menu"],
[role="menu"] *,
[role="listbox"],
[role="listbox"] *,
[role="dialog"],
[role="dialog"] *,
.settings-modal-container,
.settings-modal-container * {
  text-shadow: none !important;
}`);
    }

    return blocks.join('\n');
}

/**
 * Build the static/video-backing CSS payload from config + optional baseDir.
 * @param {Record<string, unknown>} rawConfig
 * @param {{ baseDir?: string, imageDataUri?: string | null }} [options]
 * @returns {string}
 */
function buildCss(rawConfig, options = {}) {
    const cfg = normalizeConfig(rawConfig);
    if (cfg.mode === 'none') {
        return '';
    }

    let htmlWallpaperCss = '';
    const darkBodyScrim = `rgba(11, 13, 18, ${cfg.dimDark})`;
    const lightBodyScrim = `rgba(246, 248, 252, ${cfg.dimLight})`;
    const inlineImage = options.inlineImage !== false;

    if (cfg.mode === 'image') {
        if (inlineImage) {
            let dataUri = options.imageDataUri || null;
            if (!dataUri && cfg.wallpaperFile) {
                const baseDir = path.resolve(options.baseDir || process.cwd());
                const target = path.resolve(baseDir, cfg.wallpaperFile);
                const prefix = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
                const insideBase = process.platform === 'win32'
                    ? target.toLowerCase().startsWith(prefix.toLowerCase())
                    : target.startsWith(prefix);
                if (!insideBase) {
                    throw new Error('wallpaperFile escapes theme directory');
                }
                dataUri = encodeImageDataUri(target).dataUri;
            }
            if (!dataUri) {
                throw new Error('Image mode requires a valid wallpaperFile');
            }
            htmlWallpaperCss = `background-color: #0b0d12 !important;\n  background-image: url("${dataUri}") !important;\n  background-size: ${cfg.fit} !important;\n  background-position: ${cfg.position} !important;\n  background-repeat: no-repeat !important;`;
        } else {
            // Loaded asynchronously via #agw-bg-img with smooth opacity fade-in so current.css stays tiny (< 8 KB)
            htmlWallpaperCss = `background-color: #0b0d12 !important;\n  background-image: none !important;`;
        }
    } else if (cfg.mode === 'video') {
        htmlWallpaperCss = `background-color: #0b0d12 !important;\n  background-image: none !important;`;
    } else if (cfg.mode === 'gradient') {
        htmlWallpaperCss = `background-color: #0b0d12 !important;\n  background-image: ${cfg.gradient} !important;\n  background-size: cover !important;\n  background-position: center !important;\n  background-repeat: no-repeat !important;`;
    } else if (cfg.mode === 'solid') {
        htmlWallpaperCss = `background-color: ${cfg.solidColor} !important;\n  background-image: none !important;`;
    }

    const stickySidebarDark = Math.min(0.95, Number((cfg.sidebarOpacityDark + 0.16).toFixed(3)));
    const stickySidebarLight = Math.min(0.96, Number((cfg.sidebarOpacityLight + 0.14).toFixed(3)));
    const videoFit = cfg.fit === '100% 100%' ? 'fill' : cfg.fit;
    const accentBlock = cfg.accent
        ? `\n:root,\nbody {\n  --primary: ${cfg.accent} !important;\n  --color-primary: ${cfg.accent} !important;\n}\n`
        : '';
    const noMotionBlock = cfg.disableAnimations
        ? `\n*, *::before, *::after {\n  animation-duration: 0.001ms !important;\n  animation-iteration-count: 1 !important;\n  transition-duration: 0.001ms !important;\n}\n`
        : '';

    return `/* Antigravity Static Wallpaper — Zero-Blur CSS */
@layer ag-static, properties, theme, base, components, utilities;

/* Kill built-in backdrop-filter blur on targeted surfaces without universal * selector tax */
[class*="backdrop-blur"],
.agy-shell,
.agy-sheet,
.bg-sidebar,
.surface-composer,
[data-agw-composer="1"],
[data-main-content-header],
[data-main-content-body],
[role="dialog"],
[role="menu"],
[role="listbox"] {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

/* Paint static wallpaper directly on root html without CSS-variable indirection */
html {
  height: 100% !important;
  min-height: 0 !important;
  max-height: 100% !important;
  overflow: hidden !important;
  ${htmlWallpaperCss}
}

html:is(.light, .theme-light, [data-agw-light="1"]) {
  background-color: #f4f6fa !important;
}

/* Hardware image & video backdrop layers sit at z-index 0 directly inside html, underneath body scrim (z-index 1) */
#agw-bg-img,
#agw-bg-video {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  object-fit: ${videoFit} !important;
  object-position: ${cfg.position} !important;
  z-index: 0 !important;
  pointer-events: none !important;
  opacity: 0;
  transition: opacity 480ms cubic-bezier(0.22, 1, 0.36, 1) !important;
}

#agw-bg-img.agw-media-ready,
#agw-bg-video.agw-media-ready {
  opacity: 1 !important;
}

/* Boot Loading Splash — Blue Archive Title & Loading (pure GPU, removed from DOM after reveal) */
@keyframes agw-ba-breathe {
  0%, 100% { opacity: 0.56; }
  50% { opacity: 1; }
}

@keyframes agw-ba-hop {
  0%, 100% { transform: translateY(0px) scaleY(1) scaleX(1); }
  35% { transform: translateY(-9px) scaleY(1.06) scaleX(0.95); }
  70% { transform: translateY(0px) scaleY(0.92) scaleX(1.06); }
}

@keyframes agw-ba-ripple-out {
  0% { transform: translate(-50%, -50%) scale(0.2); opacity: 0.92; }
  100% { transform: translate(-50%, -50%) scale(2.6); opacity: 0; }
}

/* Smooth workspace reveal behind transparent single-video Boot Splash */
html.agw-splash-active body {
  opacity: 0 !important;
  pointer-events: none !important;
}

html.agw-splash-reveal body {
  transition: opacity 360ms cubic-bezier(0.22, 1, 0.36, 1) !important;
}

#agw-boot-splash {
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483645 !important;
  background-color: #0b1324 !important;
  opacity: 1;
  transform: scale(1);
  transition: opacity 340ms cubic-bezier(0.22, 1, 0.36, 1), transform 340ms cubic-bezier(0.22, 1, 0.36, 1) !important;
  pointer-events: auto !important;
  user-select: none !important;
  overflow: hidden !important;
  cursor: pointer !important;
}

#agw-boot-splash.agw-splash-transparent {
  background-color: transparent !important;
}

#agw-boot-splash.agw-ba-loading-active {
  cursor: default !important;
}

#agw-boot-splash:not(.agw-splash-media-ready) .agw-ba-touch-wrap {
  opacity: 0 !important;
  transform: translateY(6px) !important;
}

#agw-boot-splash:not(.agw-splash-media-ready) .agw-ba-load-wrap {
  display: flex !important;
}

#agw-boot-splash .agw-splash-art-bg {
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  object-fit: cover !important;
  object-position: center !important;
  z-index: 1 !important;
  pointer-events: none !important;
}

#agw-boot-splash .agw-ba-logo {
  position: absolute !important;
  top: 26px !important;
  left: 34px !important;
  z-index: 4 !important;
  pointer-events: none !important;
  display: flex !important;
  align-items: center !important;
  gap: 10px !important;
  filter: drop-shadow(0 2px 10px rgba(15, 23, 42, 0.42)) !important;
  transition: opacity 300ms ease !important;
}

#agw-boot-splash .agw-ba-ver {
  position: absolute !important;
  top: 40px !important;
  right: 26px !important;
  z-index: 5 !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-end !important;
  gap: 3px !important;
  font-family: 'AGW Blue Archive', 'Noto Sans', ui-sans-serif, system-ui, -apple-system, sans-serif !important;
  font-size: 11px !important;
  font-weight: 600 !important;
  color: rgba(255, 255, 255, 0.94) !important;
  text-shadow: 0 1px 4px rgba(15, 23, 42, 0.78), 0 0 2px rgba(15, 23, 42, 0.9) !important;
  transition: opacity 280ms ease !important;
}

#agw-boot-splash .agw-ba-skip-btn {
  padding: 3px 10px !important;
  border-radius: 4px !important;
  border: 1px solid rgba(255, 255, 255, 0.45) !important;
  background: rgba(15, 23, 42, 0.42) !important;
  color: #ffffff !important;
  font-size: 10px !important;
  font-weight: 600 !important;
  letter-spacing: 1.4px !important;
  cursor: pointer !important;
}

#agw-boot-splash .agw-ba-skip-btn:hover {
  background: rgba(18, 138, 250, 0.72) !important;
}

#agw-boot-splash .agw-ba-touch-wrap {
  position: absolute !important;
  left: 0 !important;
  right: 0 !important;
  bottom: 44px !important;
  z-index: 4 !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  gap: 8px !important;
  pointer-events: none !important;
  transition: opacity 240ms ease, transform 240ms ease !important;
}

#agw-boot-splash .agw-ba-touch-ribbon {
  width: min(680px, 84vw) !important;
  padding: 9px 24px !important;
  text-align: center !important;
  background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.86) 20%, rgba(255, 255, 255, 0.92) 50%, rgba(255, 255, 255, 0.86) 80%, transparent 100%) !important;
}

#agw-boot-splash .agw-ba-touch-text {
  font-family: 'AGW Blue Archive Display', 'Exo 2', 'AGW Blue Archive', 'Noto Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif !important;
  font-size: 19px !important;
  font-weight: 700 !important;
  letter-spacing: 0.16em !important;
  color: #36506b !important;
  animation: agw-ba-breathe 1.9s ease-in-out infinite !important;
}

#agw-boot-splash .agw-ba-brand-pill {
  padding: 3px 28px !important;
  border-radius: 999px !important;
  background: rgba(34, 52, 74, 0.84) !important;
  color: #f8fafc !important;
  font-family: 'AGW Blue Archive', 'Noto Sans', ui-sans-serif, system-ui, -apple-system, sans-serif !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  letter-spacing: 0.12em !important;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.35) !important;
}

#agw-boot-splash .agw-ba-load-wrap {
  position: absolute !important;
  right: 34px !important;
  bottom: 26px !important;
  z-index: 4 !important;
  display: none !important;
  flex-direction: column !important;
  align-items: flex-end !important;
  gap: 8px !important;
  pointer-events: none !important;
  transition: opacity 280ms ease !important;
}

#agw-boot-splash.agw-ba-loading-active .agw-ba-touch-wrap {
  opacity: 0 !important;
  transform: translateY(6px) !important;
}

#agw-boot-splash.agw-ba-loading-active .agw-ba-load-wrap {
  display: flex !important;
}

#agw-boot-splash .agw-ba-load-head {
  display: flex !important;
  align-items: flex-end !important;
  gap: 10px !important;
}

#agw-boot-splash .agw-ba-load-label {
  font-family: 'AGW Blue Archive Display', 'Exo 2', 'AGW Blue Archive', 'Noto Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif !important;
  font-size: 22px !important;
  font-weight: 800 !important;
  font-style: italic !important;
  letter-spacing: 0.04em !important;
  color: #ffffff !important;
  -webkit-text-stroke: 1.4px #128afa !important;
  text-shadow: 0 2px 10px rgba(18, 138, 250, 0.55), 0 1px 3px rgba(15, 23, 42, 0.6) !important;
}

#agw-boot-splash .agw-ba-mascot {
  display: inline-flex !important;
  animation: agw-ba-hop 0.72s cubic-bezier(0.36, 0, 0.66, 1) infinite !important;
  filter: drop-shadow(0 2px 6px rgba(18, 138, 250, 0.5)) !important;
}

#agw-boot-splash .agw-ba-ripple {
  position: absolute !important;
  width: 68px !important;
  height: 68px !important;
  border-radius: 50% !important;
  border: 2.5px solid #38bdf8 !important;
  box-shadow: 0 0 20px rgba(56, 189, 248, 0.85), inset 0 0 12px rgba(255, 255, 255, 0.7) !important;
  z-index: 6 !important;
  pointer-events: none !important;
  animation: agw-ba-ripple-out 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards !important;
}

#agw-boot-splash.agw-splash-hide {
  opacity: 0 !important;
  transform: scale(1.015) !important;
  pointer-events: none !important;
}

/* Apply readability scrim directly on body so image/video is composited cleanly */
body {
  position: relative !important;
  z-index: 1 !important;
  height: 100% !important;
  min-height: 0 !important;
  overflow: hidden !important;
  background-color: ${darkBodyScrim} !important;
  background-image: none !important;
}

body:is(.theme-light, .light),
html:is(.light, .theme-light) body {
  background-color: ${lightBodyScrim} !important;
  background-image: none !important;
}

/* Expose transparent shell/canvas tokens so Antigravity 2.x inset sheet & main pane become transparent */
:root,
body {
  --background: transparent !important;
  --color-background: transparent !important;
  --content: transparent !important;
  --color-content: transparent !important;
  --shell: transparent !important;
  --shell-canvas: transparent !important;
  --color-background-primary: transparent !important;
  --color-background-secondary: transparent !important;
  --agy-glass-bg-canvas: transparent !important;
  --agy-glass-bg-shell: transparent !important;
  --card: rgba(20, 23, 32, ${cfg.surfaceOpacityDark}) !important;
  --color-card: rgba(20, 23, 32, ${cfg.surfaceOpacityDark}) !important;
  --popover: rgba(24, 27, 36, 0.96) !important;
  --color-popover: rgba(24, 27, 36, 0.96) !important;
  --menu: rgba(24, 27, 36, 0.96) !important;
  --color-menu: rgba(24, 27, 36, 0.96) !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light),
html:is(.theme-light, .light) body {
  --card: rgba(255, 255, 255, ${cfg.surfaceOpacityLight}) !important;
  --color-card: rgba(255, 255, 255, ${cfg.surfaceOpacityLight}) !important;
  --popover: rgba(255, 255, 255, 0.96) !important;
  --color-popover: rgba(255, 255, 255, 0.96) !important;
  --menu: rgba(255, 255, 255, 0.96) !important;
  --color-menu: rgba(255, 255, 255, 0.96) !important;
}

/* Transparent outer containers & inset main canvas so wallpaper shows through cleanly */
#root,
#root > div,
body > div:not([class*="fixed"]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(dialog):not([data-base-ui-portal]):not([data-floating-ui-portal]):not([data-testid="media-modal"]):not(.settings-modal-backdrop):not(#agw-studio-backdrop):not(#agw-studio-modal):not(#agw-bar-panel),
main,
.agy-shell,
.agy-sheet,
.agy-sheet[data-sheet-inset],
.agy-sheet > div:not([role="dialog"]):not([data-has-browser-hole="true"]),
.agy-inset-shell,
[data-main-content-body]:not([data-has-browser-hole="true"]),
[data-main-content-header]:not([data-has-browser-hole="true"]),
[data-tiling-pane]:not([data-has-browser-hole="true"]),
[data-pane-id]:not([data-has-browser-hole="true"]),
[data-pane-id]:not([data-has-browser-hole="true"]) > div:not([role="dialog"]):not([data-has-browser-hole="true"]),
div[class*="z-0"][class*="flex-1"]:not([role="dialog"]),
div[class*="min-h-0"][class*="h-full"]:not([role="dialog"]):not(.bg-sidebar):not([data-testid="media-modal"]),
div[class*="h-screen"]:not([role="dialog"]):not([aria-modal="true"]):not([data-testid="media-modal"]):not(.settings-modal-container),
div[class*="w-screen"]:not([role="dialog"]):not([aria-modal="true"]):not([data-testid="media-modal"]):not(.settings-modal-container),
[class*="bg-background"]:not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(dialog):not([data-dialog-popup]):not([data-alert-dialog-popup]):not([data-radix-dialog-content]):not([data-radix-alert-dialog-content]):not([class*="animate-modalFadeIn"]):not([class*="fixed"][class*="inset-0"] *):not([data-testid="browser-omnibox-pill"]):not(.settings-modal-container):not(.settings-modal-container *),
[class*="bg-content"]:not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(dialog):not([data-dialog-popup]):not([data-alert-dialog-popup]):not([data-radix-dialog-content]):not([data-radix-alert-dialog-content]):not([class*="animate-modalFadeIn"]):not([class*="fixed"][class*="inset-0"] *):not(.settings-modal-container):not(.settings-modal-container *),
.agy-sheet [class*="bg-[var("]:not([data-has-browser-hole="true"]) {
  background-color: transparent !important;
  background-image: none !important;
  transition: none !important;
}

/* Flat semi-transparent sidebar — NO backdrop-filter blur */
.bg-sidebar {
  background-color: rgba(14, 16, 23, ${cfg.sidebarOpacityDark}) !important;
  background-image: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) .bg-sidebar {
  background-color: rgba(255, 255, 255, ${cfg.sidebarOpacityLight}) !important;
}

.bg-sidebar div[style*="position: sticky"],
.bg-sidebar div[style*="position:sticky"],
.bg-sidebar div[data-index="0"] {
  background-color: rgba(14, 16, 23, ${stickySidebarDark}) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) .bg-sidebar div[style*="position: sticky"],
:is(body.theme-light, body.light, html.theme-light, html.light) .bg-sidebar div[style*="position:sticky"],
:is(body.theme-light, body.light, html.theme-light, html.light) .bg-sidebar div[data-index="0"] {
  background-color: rgba(255, 255, 255, ${stickySidebarLight}) !important;
}

/* Composer input & user prompt bubbles */
.surface-composer,
[data-agw-composer="1"],
[data-testid="user-input-step"] div[class*="bg-card-border"] {
  background-color: rgba(20, 23, 32, ${cfg.surfaceOpacityDark}) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) :is(.surface-composer, [data-agw-composer="1"], [data-testid="user-input-step"] div[class*="bg-card-border"]) {
  background-color: rgba(255, 255, 255, ${cfg.surfaceOpacityLight}) !important;
}

/* Keep sticky header clean over scrolling chat */
[data-agw-sticky-bleed="1"] {
  background-color: rgba(14, 16, 23, ${stickySidebarDark}) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) [data-agw-sticky-bleed="1"] {
  background-color: rgba(246, 248, 252, ${stickySidebarLight}) !important;
}

/* Keep code blocks & floating menus crisp */
[data-markdown-root]:not(.settings-modal-container *) pre > :is(div.rounded-xl, div.rounded-lg):not(.xterm *):not(.monaco-editor *) {
  background-color: rgba(15, 17, 24, ${Math.min(0.92, Number((cfg.surfaceOpacityDark + 0.08).toFixed(3)))}) !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) [data-markdown-root]:not(.settings-modal-container *) pre > :is(div.rounded-xl, div.rounded-lg):not(.xterm *):not(.monaco-editor *) {
  background-color: rgba(248, 250, 252, ${Math.min(0.95, Number((cfg.surfaceOpacityLight + 0.08).toFixed(3)))}) !important;
}

:is([role="menu"], [role="listbox"], [data-menu-popup], [data-popover-popup], [data-select-popup], [data-combobox-popup], [role="dialog"], [role="alertdialog"], .settings-modal-container):not([data-testid="media-modal"]):not([data-closed]) {
  background-color: rgba(24, 27, 36, 0.96) !important;
}

:is(body.theme-light, body.light, html.theme-light, html.light) :is([role="menu"], [role="listbox"], [data-menu-popup], [data-popover-popup], [data-select-popup], [data-combobox-popup], [role="dialog"], [role="alertdialog"], .settings-modal-container):not([data-testid="media-modal"]):not([data-closed]) {
  background-color: rgba(255, 255, 255, 0.96) !important;
}
${getBubbleDecorationCss(cfg.bubbleStyle)}${getComposerDecorationCss(cfg.composerStyle, cfg.surfaceOpacityDark, cfg.surfaceOpacityLight)}${getReadabilityCss(cfg)}${getTypographyCss(cfg)}${accentBlock}${noMotionBlock}`;
}

/**
 * Write config.json, current.css, and current.js consistently from both CLI and Main-process IPC.
 * @param {string} themeDir
 * @param {Record<string, unknown>} rawConfig
 * @param {{ presets?: Record<string, unknown>, uiBarTemplate?: string, cliPath?: string, disableBar?: boolean }} [options]
 */
function buildAndWriteThemeFiles(themeDir, rawConfig, options = {}) {
    fs.mkdirSync(themeDir, { recursive: true });
    const normalized = normalizeConfig(rawConfig);
    const configPath = path.join(themeDir, 'config.json');
    const cssPath = path.join(themeDir, 'current.css');
    const jsPath = path.join(themeDir, 'current.js');

    fs.writeFileSync(configPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');

    if (options.disableBar) {
        if (fs.existsSync(jsPath)) fs.rmSync(jsPath, { force: true });
    } else if (typeof options.uiBarTemplate === 'string' && options.uiBarTemplate.trim()) {
        const safeCfg = JSON.stringify(normalized);
        const js = `const __AGW_DISK_CFG__ = ${safeCfg};\n${options.uiBarTemplate}`;
        fs.writeFileSync(jsPath, js, 'utf8');
    }

    if (normalized.mode === 'none') {
        if (fs.existsSync(cssPath)) fs.rmSync(cssPath, { force: true });
        return { configPath, cssPath, jsPath, bytes: 0, config: normalized };
    }

    const css = buildCss(normalized, { baseDir: themeDir, inlineImage: Boolean(options.disableBar) });
    fs.writeFileSync(cssPath, css, 'utf8');
    return { configPath, cssPath, jsPath, bytes: Buffer.byteLength(css, 'utf8'), config: normalized };
}

module.exports = {
    DEFAULT_CONFIG,
    IMAGE_MIME_MAP,
    VIDEO_MIME_MAP,
    FONT_MIME_MAP,
    MIME_MAP,
    MAX_VIDEO_DURATION_SEC,
    BUBBLE_STYLES,
    COMPOSER_STYLES,
    LOADING_STYLES,
    LOADING_INDICATORS,
    LOADING_REVEALS,
    FONT_FAMILIES,
    TEXT_CONTRASTS,
    TEXT_WEIGHTS,
    sanitizeRelPath,
    storeDedupedMediaFile,
    pruneOrphanMedia,
    normalizeConfig,
    encodeImageDataUri,
    buildCss,
    buildAndWriteThemeFiles
};
