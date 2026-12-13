/* Antigravity Static & Light Video Wallpaper — Studio & Themes Drawer UI
 * Zero heavy animations, zero backdrop-filter, auto-pause video when hidden, 3-minute video cap.
 */
(function () {
    'use strict';
    if (window.__AGW_BAR_LOADED__) return;
    window.__AGW_BAR_LOADED__ = true;

    const STORAGE_KEY = 'agw_bar_overrides_v2';
    const MAX_VIDEO_SEC = 180;
    const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv']);
    const DISK_CFG = typeof __AGW_DISK_CFG__ !== 'undefined' ? __AGW_DISK_CFG__ : {};
    const HOST_ID = 'agw-bar-host';
    const BTN_ID = 'agw-bar-btn';
    const PANEL_ID = 'agw-bar-panel';
    const LIVE_STYLE_ID = 'agw-live-style';
    const IMG_ID = 'agw-bg-img';
    const VIDEO_ID = 'agw-bg-video';
    const SPLASH_ID = 'agw-boot-splash';

    const UNICODE_LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
    const UNICODE_VIET = 'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB';
    const BUNDLED_FONTS = {
        'blue-archive': [
            { family: 'AGW Blue Archive', file: 'fonts/noto-sans-normal-latin.woff2', weight: '400 800', style: 'normal', unicodeRange: UNICODE_LATIN },
            { family: 'AGW Blue Archive', file: 'fonts/noto-sans-normal-vietnamese.woff2', weight: '400 800', style: 'normal', unicodeRange: UNICODE_VIET },
            { family: 'AGW Blue Archive', file: 'fonts/noto-sans-italic-latin.woff2', weight: '600 800', style: 'italic', unicodeRange: UNICODE_LATIN },
            { family: 'AGW Blue Archive', file: 'fonts/noto-sans-italic-vietnamese.woff2', weight: '600 800', style: 'italic', unicodeRange: UNICODE_VIET }
        ],
        'blue-archive-tech': [
            { family: 'AGW Blue Archive Display', file: 'fonts/exo-2-normal-latin.woff2', weight: '400 800', style: 'normal', unicodeRange: UNICODE_LATIN },
            { family: 'AGW Blue Archive Display', file: 'fonts/exo-2-normal-vietnamese.woff2', weight: '400 800', style: 'normal', unicodeRange: UNICODE_VIET },
            { family: 'AGW Blue Archive Display', file: 'fonts/exo-2-italic-latin.woff2', weight: '600 800', style: 'italic', unicodeRange: UNICODE_LATIN },
            { family: 'AGW Blue Archive Display', file: 'fonts/exo-2-italic-vietnamese.woff2', weight: '600 800', style: 'italic', unicodeRange: UNICODE_VIET }
        ]
    };
    const loadedFontPacks = new Set();

    let pendingMedia = null; // { file, approvedId, dataUri, objectUrl, name, type, durationSec }
    let pendingLoadingImg = null; // { file, approvedId, dataUri, objectUrl, name }
    let activeBlobUrl = null;
    let currentMediaKey = null;
    let mediaLoadSeq = 0;
    const mediaBlobCache = new Map();
    const mediaInFlight = new Map();
    const MAX_MEDIA_BLOB_CACHE = 4;
    let studioLoading = false;

    function loadOverrides() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (_e) {
            return {};
        }
    }

    function saveOverrides(next) {
        try {
            // Never persist large base64 data URIs in localStorage (5 MB quota risk)
            const copy = Object.assign({}, next);
            delete copy.customDataUri;
            delete copy.customLoadingDataUri;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
        } catch (_e) {}
    }

    function clearOverrides() {
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch (_e) {}
    }

    let state = Object.assign({}, DISK_CFG, loadOverrides());

    function isLightMode() {
        const b = document.body;
        const h = document.documentElement;
        return Boolean(
            (b && (b.classList.contains('theme-light') || b.classList.contains('light'))) ||
            (h && (h.classList.contains('theme-light') || h.classList.contains('light')))
        );
    }

    function formatDuration(sec) {
        if (!Number.isFinite(sec) || sec < 0) return '0:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${String(s).padStart(2, '0')}`;
    }

    function getExt(name) {
        const idx = String(name || '').lastIndexOf('.');
        return idx >= 0 ? String(name).slice(idx).toLowerCase() : '';
    }

    function isSharedCacheUrl(url) {
        if (!url) return false;
        for (const cached of mediaBlobCache.values()) {
            if (cached === url) return true;
        }
        return false;
    }

    function getOrLoadMediaBlobUrl(relPath, fallbackMime) {
        if (!relPath || !window.agwBridge || typeof window.agwBridge.readMedia !== 'function') {
            return Promise.resolve(null);
        }
        if (mediaBlobCache.has(relPath)) {
            const hit = mediaBlobCache.get(relPath);
            mediaBlobCache.delete(relPath);
            mediaBlobCache.set(relPath, hit);
            return Promise.resolve(hit);
        }
        if (mediaInFlight.has(relPath)) {
            return mediaInFlight.get(relPath);
        }
        const p = window.agwBridge.readMedia(relPath).then((res) => {
            if (!res || !res.bytes) return null;
            const blob = new Blob([res.bytes], { type: res.mime || fallbackMime || 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            mediaBlobCache.set(relPath, url);
            while (mediaBlobCache.size > MAX_MEDIA_BLOB_CACHE) {
                const oldestKey = mediaBlobCache.keys().next().value;
                const oldUrl = mediaBlobCache.get(oldestKey);
                mediaBlobCache.delete(oldestKey);
                if (oldUrl && oldUrl !== activeBlobUrl) {
                    try { URL.revokeObjectURL(oldUrl); } catch (_e) {}
                }
            }
            return url;
        }).catch(() => null).finally(() => {
            mediaInFlight.delete(relPath);
        });
        mediaInFlight.set(relPath, p);
        return p;
    }

    function revokeActiveBlob() {
        if (activeBlobUrl && (!pendingMedia || pendingMedia.objectUrl !== activeBlobUrl) && !isSharedCacheUrl(activeBlobUrl)) {
            try { URL.revokeObjectURL(activeBlobUrl); } catch (_e) {}
        }
        activeBlobUrl = null;
    }

    function removeImageElement() {
        const el = document.getElementById(IMG_ID);
        if (el) el.remove();
    }

    function removeVideoElement() {
        const el = document.getElementById(VIDEO_ID);
        if (el) {
            try { el.pause(); } catch (_e) {}
            el.remove();
        }
    }

    function clearMediaBackdrop() {
        mediaLoadSeq++;
        removeImageElement();
        removeVideoElement();
        revokeActiveBlob();
        currentMediaKey = null;
    }

    function mountBackdropNode(node) {
        const root = document.documentElement;
        if (document.body && document.body.parentNode === root) {
            root.insertBefore(node, document.body);
        } else {
            root.appendChild(node);
        }
    }

    function fadeInBackdrop(node, seq) {
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (seq !== mediaLoadSeq || !node.isConnected) return;
                node.classList.add('agw-media-ready');
            });
        });
    }

    async function syncMediaBackdrop(cfg) {
        if (cfg.mode !== 'image' && cfg.mode !== 'video') {
            clearMediaBackdrop();
            return;
        }

        const fitVal = cfg.fit === '100% 100%' ? 'fill' : (cfg.fit || 'cover');
        const posVal = cfg.position || 'center';

        if (cfg.mode === 'image') {
            removeVideoElement();
            let imgEl = document.getElementById(IMG_ID);
            if (!imgEl) {
                imgEl = document.createElement('img');
                imgEl.id = IMG_ID;
                imgEl.alt = '';
                imgEl.decoding = 'async';
                mountBackdropNode(imgEl);
            }
            imgEl.style.objectFit = fitVal;
            imgEl.style.objectPosition = posVal;

            let desiredKey = null;
            let nextSrc = null;

            if (cfg.customDataUri) {
                desiredKey = `img:data:${cfg.customDataUri.length}:${cfg.customDataUri.slice(-24)}`;
                nextSrc = cfg.customDataUri;
            } else if (pendingMedia && pendingMedia.type === 'image' && (pendingMedia.objectUrl || pendingMedia.dataUri)) {
                const src = pendingMedia.objectUrl || pendingMedia.dataUri;
                desiredKey = `img:pending:${pendingMedia.name}:${src.length}`;
                nextSrc = src;
            } else if (cfg.wallpaperFile && window.agwBridge && typeof window.agwBridge.readMedia === 'function') {
                desiredKey = `img:disk:${cfg.wallpaperFile}`;
            }

            if (!desiredKey || currentMediaKey === desiredKey) return;

            const seq = ++mediaLoadSeq;
            imgEl.classList.remove('agw-media-ready');

            if (!nextSrc && cfg.wallpaperFile) {
                const url = await getOrLoadMediaBlobUrl(cfg.wallpaperFile, 'image/webp');
                if (seq !== mediaLoadSeq || !url) return;
                revokeActiveBlob();
                activeBlobUrl = url;
                nextSrc = url;
            }

            if (!nextSrc || seq !== mediaLoadSeq) return;
            currentMediaKey = desiredKey;
            imgEl.src = nextSrc;
            try {
                if (typeof imgEl.decode === 'function') {
                    await imgEl.decode();
                }
            } catch (_e) {}
            fadeInBackdrop(imgEl, seq);
            return;
        }

        // Video mode
        removeImageElement();
        let videoEl = document.getElementById(VIDEO_ID);
        if (!videoEl) {
            videoEl = document.createElement('video');
            videoEl.id = VIDEO_ID;
            videoEl.muted = true;
            videoEl.loop = true;
            videoEl.playsInline = true;
            videoEl.autoplay = true;
            videoEl.disablePictureInPicture = true;
            mountBackdropNode(videoEl);
        }

        videoEl.style.objectFit = fitVal;
        videoEl.style.objectPosition = posVal;

        let desiredKey = null;
        let nextSrc = null;

        if (pendingMedia && pendingMedia.type === 'video' && pendingMedia.objectUrl) {
            desiredKey = `vid:pending:${pendingMedia.name}:${pendingMedia.objectUrl}`;
            nextSrc = pendingMedia.objectUrl;
        } else if (cfg.videoFile && window.agwBridge && typeof window.agwBridge.readMedia === 'function') {
            desiredKey = `vid:disk:${cfg.videoFile}`;
        }

        if (desiredKey && currentMediaKey !== desiredKey) {
            const seq = ++mediaLoadSeq;
            videoEl.classList.remove('agw-media-ready');

            if (!nextSrc && cfg.videoFile) {
                const url = await getOrLoadMediaBlobUrl(cfg.videoFile, 'video/mp4');
                if (seq !== mediaLoadSeq || !url) return;
                revokeActiveBlob();
                activeBlobUrl = url;
                nextSrc = url;
            }

            if (!nextSrc || seq !== mediaLoadSeq) return;
            currentMediaKey = desiredKey;
            await new Promise((resolve) => {
                let settled = false;
                const finish = () => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(guard);
                    videoEl.removeEventListener('loadeddata', onReady);
                    videoEl.removeEventListener('canplay', onReady);
                    videoEl.removeEventListener('error', finish);
                    resolve();
                };
                const onReady = () => {
                    if (seq !== mediaLoadSeq) return finish();
                    if (state.videoPaused || document.hidden) {
                        try { videoEl.pause(); } catch (_e) {}
                    } else {
                        videoEl.play().catch(() => {});
                    }
                    fadeInBackdrop(videoEl, seq);
                    finish();
                };
                const guard = setTimeout(finish, 1800);
                videoEl.addEventListener('loadeddata', onReady);
                videoEl.addEventListener('canplay', onReady);
                videoEl.addEventListener('error', finish);
                videoEl.src = nextSrc;
            });
            return;
        }

        if (cfg.videoPaused || document.hidden) {
            try { videoEl.pause(); } catch (_e) {}
        } else {
            videoEl.play().catch(() => {});
        }
    }

    document.addEventListener('visibilitychange', () => {
        const videoEl = document.getElementById(VIDEO_ID);
        if (!videoEl) return;
        if (document.hidden || state.videoPaused) {
            try { videoEl.pause(); } catch (_e) {}
        } else if (state.mode === 'video') {
            videoEl.play().catch(() => {});
        }
    });

    function buildDecorationOverrides(cfg, sfD, sfL) {
        const out = [];
        if (cfg.bubbleStyle === 'indigo-glow') {
            out.push(`[data-testid="user-input-step"] div[class*="bg-card-border"] { border: 1px solid rgba(167, 139, 250, 0.50) !important; box-shadow: 0 0 14px rgba(139, 92, 246, 0.16) !important; }`);
        } else if (cfg.bubbleStyle === 'cyan-frost') {
            out.push(`[data-testid="user-input-step"] div[class*="bg-card-border"] { border: 1px solid rgba(56, 189, 248, 0.52) !important; box-shadow: 0 0 14px rgba(56, 189, 248, 0.16) !important; }`);
        } else if (cfg.bubbleStyle === 'amber-cosmic') {
            out.push(`[data-testid="user-input-step"] div[class*="bg-card-border"] { border: 1px solid rgba(245, 158, 11, 0.52) !important; box-shadow: 0 0 14px rgba(245, 158, 11, 0.16) !important; }`);
        } else {
            out.push(`[data-testid="user-input-step"] div[class*="bg-card-border"] { border: none !important; box-shadow: none !important; }`);
        }

        const sel = `.surface-composer, [data-agw-composer="1"]`;
        if (cfg.composerStyle === 'translucent') {
            const ld = Math.max(0.24, Number((sfD - 0.28).toFixed(3)));
            const ll = Math.max(0.32, Number((sfL - 0.28).toFixed(3)));
            out.push(`${sel} { background-color: rgba(20, 23, 32, ${ld}) !important; border: 1px solid rgba(255, 255, 255, 0.18) !important; outline: none !important; }`);
            out.push(`:is(body.theme-light, body.light, html.theme-light, html.light) :is(${sel}) { background-color: rgba(255, 255, 255, ${ll}) !important; }`);
        } else if (cfg.composerStyle === 'accent-frame') {
            out.push(`${sel} { border: 1px solid color-mix(in srgb, var(--primary, #60a5fa) 55%, transparent) !important; outline: none !important; }`);
        } else if (cfg.composerStyle === 'amber-double') {
            out.push(`${sel} { border: 1px solid rgba(245, 158, 11, 0.65) !important; outline: 1px solid rgba(245, 158, 11, 0.24) !important; outline-offset: 2px !important; }`);
        } else {
            out.push(`${sel} { outline: none !important; }`);
        }
        return out;
    }

    async function loadFontPack(packId) {
        const specs = BUNDLED_FONTS[packId];
        if (!specs || loadedFontPacks.has(packId)) return;
        if (typeof FontFace === 'undefined' || !document.fonts || !window.agwBridge || typeof window.agwBridge.readMedia !== 'function') return;
        loadedFontPacks.add(packId);
        try {
            await Promise.all(specs.map(async (spec) => {
                const res = await window.agwBridge.readMedia(spec.file);
                if (!res || !res.bytes) return;
                const buf = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
                const face = new FontFace(spec.family, buf, {
                    weight: spec.weight,
                    style: spec.style,
                    unicodeRange: spec.unicodeRange
                });
                await face.load();
                document.fonts.add(face);
            }));
        } catch (_e) {
            loadedFontPacks.delete(packId);
        }
    }

    function syncCustomFonts(cfg) {
        if (cfg.fontFamily === 'blue-archive') {
            loadFontPack('blue-archive');
        } else if (cfg.fontFamily === 'blue-archive-tech') {
            loadFontPack('blue-archive-tech');
            loadFontPack('blue-archive');
        }
        if (cfg.loadingEnabled === true) {
            loadFontPack('blue-archive-tech');
            loadFontPack('blue-archive');
        }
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

    function buildReadabilityAndFontOverrides(cfg) {
        const out = [];
        const lightPrefix = ':is(body.theme-light, body.light, html.theme-light, html.light)';
        const mutedClassSel = `:is([class*="text-muted"], [class*="text-gray-4"], [class*="text-gray-5"], [class*="text-gray-6"], [class*="text-zinc-4"], [class*="text-zinc-5"], [class*="text-zinc-6"], [class*="text-slate-4"], [class*="text-slate-5"], [class*="text-slate-6"], [class*="text-neutral-4"], [class*="text-neutral-5"], [class*="text-neutral-6"], [class*="text-foreground/"], [class*="text-white/"], [class*="text-secondary"], [class*="text-tertiary"], [class*="text-subtle"]):not(.monaco-editor):not(.monaco-editor *):not(.xterm):not(.xterm *):not(pre):not(pre *):not(#agw-bar-panel):not(#agw-bar-panel *):not(#agw-boot-splash):not(#agw-boot-splash *)`;
        const fadedRowSel = `:is(span, p, button, a, label, summary, small, div[class*="text-"]):is([class*="opacity-40"], [class*="opacity-50"], [class*="opacity-60"], [class*="opacity-70"], [class*="opacity-75"]):not(.monaco-editor *):not(.xterm *):not(#agw-bar-panel *):not(#agw-boot-splash *)`;

        const scrim = Math.min(0.75, Math.max(0, Number(cfg.chatScrim ?? 0)));
        if (scrim > 0) {
            const scrimL = Math.min(0.85, Number((scrim + 0.12).toFixed(3)));
            out.push(`[data-main-content-body]:not([data-has-browser-hole="true"]) { background-color: rgba(9, 12, 20, ${scrim}) !important; }`);
            out.push(`${lightPrefix} [data-main-content-body]:not([data-has-browser-hole="true"]) { background-color: rgba(248, 250, 252, ${scrimL}) !important; }`);
        } else {
            out.push(`[data-main-content-body]:not([data-has-browser-hole="true"]) { background-color: transparent !important; }`);
        }

        const contrast = cfg.textContrast || 'high';
        if (contrast === 'off') {
            out.push(`:root, body { --foreground: revert !important; --color-foreground: revert !important; --card-foreground: revert !important; --color-card-foreground: revert !important; --text-primary: revert !important; --color-text-primary: revert !important; --muted-foreground: revert !important; --color-muted-foreground: revert !important; --secondary-foreground: revert !important; --color-secondary-foreground: revert !important; --text-secondary: revert !important; --text-tertiary: revert !important; --text-muted: revert !important; --color-text-secondary: revert !important; --color-text-tertiary: revert !important; --color-text-muted: revert !important; }`);
            out.push(`:is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) ${mutedClassSel} { color: revert !important; }`);
            out.push(`:is(main, .bg-sidebar, [data-main-content-body], [data-pane-id]) ${fadedRowSel} { opacity: revert !important; }`);
        } else {
            const levels = {
                medium: { dPri: '#f1f5f9', dMut: '#cbd5e1', dOp: 0.88, lPri: '#0f172a', lMut: '#334155', lOp: 0.88 },
                high:   { dPri: '#f8fafc', dMut: '#e2e8f0', dOp: 0.95, lPri: '#090d16', lMut: '#1e293b', lOp: 0.95 },
                max:    { dPri: '#ffffff', dMut: '#f1f5f9', dOp: 1,    lPri: '#020617', lMut: '#0f172a', lOp: 1 }
            };
            const lv = levels[contrast] || levels.high;
            out.push(`:root, body { --foreground: ${lv.dPri} !important; --color-foreground: ${lv.dPri} !important; --card-foreground: ${lv.dPri} !important; --color-card-foreground: ${lv.dPri} !important; --text-primary: ${lv.dPri} !important; --color-text-primary: ${lv.dPri} !important; --muted-foreground: ${lv.dMut} !important; --color-muted-foreground: ${lv.dMut} !important; --secondary-foreground: ${lv.dMut} !important; --color-secondary-foreground: ${lv.dMut} !important; --text-secondary: ${lv.dMut} !important; --text-tertiary: ${lv.dMut} !important; --text-muted: ${lv.dMut} !important; --color-text-secondary: ${lv.dMut} !important; --color-text-tertiary: ${lv.dMut} !important; --color-text-muted: ${lv.dMut} !important; }`);
            out.push(`${lightPrefix}, html:is(.theme-light, .light) body { --foreground: ${lv.lPri} !important; --color-foreground: ${lv.lPri} !important; --card-foreground: ${lv.lPri} !important; --color-card-foreground: ${lv.lPri} !important; --text-primary: ${lv.lPri} !important; --color-text-primary: ${lv.lPri} !important; --muted-foreground: ${lv.lMut} !important; --color-muted-foreground: ${lv.lMut} !important; --secondary-foreground: ${lv.lMut} !important; --color-secondary-foreground: ${lv.lMut} !important; --text-secondary: ${lv.lMut} !important; --text-tertiary: ${lv.lMut} !important; --text-muted: ${lv.lMut} !important; --color-text-secondary: ${lv.lMut} !important; --color-text-tertiary: ${lv.lMut} !important; --color-text-muted: ${lv.lMut} !important; }`);
            out.push(`:is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) ${mutedClassSel} { color: ${lv.dMut} !important; }`);
            out.push(`${lightPrefix} :is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) ${mutedClassSel} { color: ${lv.lMut} !important; }`);
            out.push(`:is(main, .bg-sidebar, [data-main-content-body], [data-pane-id]) ${fadedRowSel} { opacity: ${lv.dOp} !important; }`);
        }

        const sh = Math.min(1, Math.max(0, Number(cfg.textShadow ?? 0.75)));
        if (sh > 0) {
            const a1 = Math.min(1, Number((0.64 + sh * 0.34).toFixed(2)));
            const a2 = Number((sh * 0.82).toFixed(2));
            const darkShadow = `0 1px 2px rgba(0, 0, 0, ${a1}), 0 0 6px rgba(0, 0, 0, ${a2})`;
            const lightShadow = `0 1px 2px rgba(255, 255, 255, ${a1}), 0 0 6px rgba(255, 255, 255, ${a2})`;
            out.push(`main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id] { text-shadow: ${darkShadow} !important; }`);
            out.push(`${lightPrefix} :is(main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id]) { text-shadow: ${lightShadow} !important; }`);
            out.push(`.monaco-editor, .monaco-editor *, .xterm, .xterm *, pre code, pre code *, [role="menu"], [role="menu"] *, [role="listbox"], [role="listbox"] *, [role="dialog"], [role="dialog"] *, .settings-modal-container, .settings-modal-container * { text-shadow: none !important; }`);
        } else {
            out.push(`main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id] { text-shadow: none !important; }`);
        }

        const fontTargets = `body, button, input, textarea, select, main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-markdown-root], [data-markdown-root] :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, a, strong, em, span:not([class*="icon"]):not([class*="codicon"]))`;
        const stack = getFontStack(cfg.fontFamily || 'blue-archive');
        if (stack) {
            out.push(`:root, body { --font-sans: ${stack} !important; --default-font-family: ${stack} !important; }`);
            out.push(`${fontTargets} { font-family: ${stack} !important; }`);
            out.push(`code, pre, kbd, samp, .monaco-editor, .monaco-editor *, .xterm, .xterm *, [class*="font-mono"], [class*="font-mono"] * { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace) !important; }`);
        } else {
            out.push(`:root, body { --font-sans: revert !important; --default-font-family: revert !important; }`);
            out.push(`${fontTargets} { font-family: revert !important; }`);
        }

        if (cfg.textWeight === 'medium') {
            out.push(`body, main, .bg-sidebar, [data-main-content-body], [data-main-content-body] .font-normal, .bg-sidebar .font-normal { font-weight: 500 !important; }`);
        } else {
            out.push(`body, main, .bg-sidebar, [data-main-content-body], [data-main-content-body] .font-normal, .bg-sidebar .font-normal { font-weight: revert !important; }`);
        }
        return out;
    }

    function getSplashTheme(style) {
        if (style === 'monolith') {
            return {
                voidBg: 'radial-gradient(circle at 50% 45%, rgba(226, 232, 240, 0.08) 0%, #050608 55%, #020203 100%)',
                gridColor: 'rgba(255, 255, 255, 0.03)',
                sweep: 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.07) 50%, transparent 100%)',
                accent: '#e2e8f0',
                accentSoft: 'rgba(226, 232, 240, 0.42)',
                glow: 'rgba(226, 232, 240, 0.35)',
                tag: 'MONOLITH // PROTOCOL'
            };
        }
        if (style === 'solar') {
            return {
                voidBg: 'radial-gradient(circle at 50% 45%, rgba(245, 158, 11, 0.16) 0%, #0b0805 55%, #040302 100%)',
                gridColor: 'rgba(251, 191, 36, 0.035)',
                sweep: 'linear-gradient(90deg, transparent 0%, rgba(251, 191, 36, 0.11) 50%, transparent 100%)',
                accent: '#fbbf24',
                accentSoft: 'rgba(251, 191, 36, 0.45)',
                glow: 'rgba(245, 158, 11, 0.45)',
                tag: 'SOLAR // PROTOCOL'
            };
        }
        if (style === 'violet') {
            return {
                voidBg: 'radial-gradient(circle at 50% 45%, rgba(139, 92, 246, 0.16) 0%, #07050f 55%, #030208 100%)',
                gridColor: 'rgba(167, 139, 250, 0.035)',
                sweep: 'linear-gradient(90deg, transparent 0%, rgba(167, 139, 250, 0.11) 50%, transparent 100%)',
                accent: '#a78bfa',
                accentSoft: 'rgba(167, 139, 250, 0.45)',
                glow: 'rgba(139, 92, 246, 0.45)',
                tag: 'NEBULA // PROTOCOL'
            };
        }
        return {
            voidBg: 'radial-gradient(circle at 50% 45%, rgba(34, 211, 238, 0.15) 0%, #040914 54%, #020409 100%)',
            gridColor: 'rgba(56, 189, 248, 0.035)',
            sweep: 'linear-gradient(90deg, transparent 0%, rgba(56, 189, 248, 0.11) 50%, transparent 100%)',
            accent: '#38bdf8',
            accentSoft: 'rgba(56, 189, 248, 0.45)',
            glow: 'rgba(34, 211, 238, 0.45)',
            tag: 'ASTRAL // PROTOCOL'
        };
    }

    function waitForWorkspaceDom(timeoutMs = 1900) {
        return new Promise((resolve) => {
            const check = () => Boolean(
                document.querySelector('[data-testid="pane-titlebar-toolbar"]') &&
                (document.querySelector('[data-markdown-root]') || document.querySelector('[contenteditable="true"]') || document.querySelector('main'))
            );
            if (check()) return resolve();
            const start = Date.now();
            const iv = setInterval(() => {
                if (check() || Date.now() - start >= timeoutMs) {
                    clearInterval(iv);
                    resolve();
                }
            }, 80);
        });
    }

    function ensureSplashStyles() {
        let el = document.getElementById('agw-splash-style');
        if (!el) {
            el = document.createElement('style');
            el.id = 'agw-splash-style';
            (document.head || document.documentElement).appendChild(el);
        }
        el.textContent = `
@keyframes agw-ba-breathe { 0%, 100% { opacity: 0.56; } 50% { opacity: 1; } }
@keyframes agw-ba-hop { 0%, 100% { transform: translateY(0px) scaleY(1) scaleX(1); } 35% { transform: translateY(-9px) scaleY(1.06) scaleX(0.95); } 70% { transform: translateY(0px) scaleY(0.92) scaleX(1.06); } }
@keyframes agw-ba-ripple-out { 0% { transform: translate(-50%, -50%) scale(0.2); opacity: 0.92; } 100% { transform: translate(-50%, -50%) scale(2.6); opacity: 0; } }
html.agw-splash-active body { opacity: 0 !important; pointer-events: none !important; }
html.agw-splash-reveal body { transition: opacity 360ms cubic-bezier(0.22, 1, 0.36, 1) !important; }
#agw-boot-splash { position: fixed !important; inset: 0 !important; z-index: 2147483645 !important; display: block !important; background-color: #0b0d12 !important; opacity: 1; transform: scale(1); transition: opacity 340ms cubic-bezier(0.22, 1, 0.36, 1), transform 340ms cubic-bezier(0.22, 1, 0.36, 1) !important; pointer-events: auto !important; user-select: none !important; overflow: hidden !important; cursor: pointer !important; }
#agw-boot-splash.agw-splash-transparent { background-color: transparent !important; }
#agw-boot-splash.agw-ba-loading-active { cursor: default !important; }
#agw-boot-splash .agw-splash-art-bg { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; object-fit: cover !important; object-position: center !important; z-index: 1 !important; pointer-events: none !important; animation: none !important; opacity: 1 !important; }
#agw-boot-splash .agw-ba-logo { position: absolute !important; top: 26px !important; left: 34px !important; z-index: 4 !important; pointer-events: none !important; display: flex !important; align-items: center !important; gap: 10px !important; filter: drop-shadow(0 2px 10px rgba(15, 23, 42, 0.42)) !important; }
#agw-boot-splash .agw-ba-ver { position: absolute !important; top: 40px !important; right: 26px !important; z-index: 5 !important; display: flex !important; flex-direction: column !important; align-items: flex-end !important; gap: 4px !important; font-family: ui-sans-serif, system-ui, sans-serif !important; font-size: 11px !important; font-weight: 600 !important; color: rgba(255, 255, 255, 0.94) !important; text-shadow: 0 1px 4px rgba(15, 23, 42, 0.78) !important; }
#agw-boot-splash .agw-ba-skip-btn { padding: 3px 10px !important; border-radius: 4px !important; border: 1px solid rgba(255, 255, 255, 0.45) !important; background: rgba(15, 23, 42, 0.42) !important; color: #ffffff !important; font-size: 10px !important; font-weight: 600 !important; letter-spacing: 1.4px !important; cursor: pointer !important; }
#agw-boot-splash .agw-ba-skip-btn:hover { background: rgba(18, 138, 250, 0.72) !important; }
#agw-boot-splash .agw-ba-touch-wrap { position: absolute !important; left: 0 !important; right: 0 !important; bottom: 44px !important; z-index: 4 !important; display: flex !important; flex-direction: column !important; align-items: center !important; gap: 8px !important; pointer-events: none !important; transition: opacity 240ms ease, transform 240ms ease !important; }
#agw-boot-splash .agw-ba-touch-ribbon { width: min(680px, 84vw) !important; padding: 9px 24px !important; text-align: center !important; background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.86) 20%, rgba(255, 255, 255, 0.92) 50%, rgba(255, 255, 255, 0.86) 80%, transparent 100%) !important; }
#agw-boot-splash .agw-ba-touch-text { font-family: ui-sans-serif, system-ui, sans-serif !important; font-size: 19px !important; font-weight: 700 !important; letter-spacing: 0.16em !important; color: #36506b !important; animation: agw-ba-breathe 1.9s ease-in-out infinite !important; }
#agw-boot-splash .agw-ba-brand-pill { padding: 3px 28px !important; border-radius: 999px !important; background: rgba(34, 52, 74, 0.84) !important; color: #f8fafc !important; font-family: ui-sans-serif, system-ui, sans-serif !important; font-size: 12px !important; font-weight: 600 !important; letter-spacing: 0.12em !important; box-shadow: 0 2px 10px rgba(15, 23, 42, 0.35) !important; }
#agw-boot-splash .agw-ba-load-wrap { position: absolute !important; right: 34px !important; bottom: 26px !important; z-index: 4 !important; display: none !important; flex-direction: column !important; align-items: flex-end !important; pointer-events: none !important; }
#agw-boot-splash:not(.agw-splash-media-ready) .agw-ba-touch-wrap { opacity: 0 !important; transform: translateY(6px) !important; }
#agw-boot-splash:not(.agw-splash-media-ready) .agw-ba-load-wrap { display: flex !important; }
#agw-boot-splash.agw-ba-loading-active .agw-ba-touch-wrap { opacity: 0 !important; transform: translateY(6px) !important; }
#agw-boot-splash.agw-ba-loading-active .agw-ba-load-wrap { display: flex !important; }
#agw-boot-splash .agw-ba-load-head { display: flex !important; align-items: flex-end !important; gap: 10px !important; }
#agw-boot-splash .agw-ba-load-label { font-family: ui-sans-serif, system-ui, sans-serif !important; font-size: 22px !important; font-weight: 800 !important; font-style: italic !important; letter-spacing: 0.04em !important; color: #ffffff !important; -webkit-text-stroke: 1.4px #128afa !important; text-shadow: 0 2px 10px rgba(18, 138, 250, 0.55), 0 1px 3px rgba(15, 23, 42, 0.6) !important; }
#agw-boot-splash .agw-ba-mascot { display: inline-flex !important; animation: agw-ba-hop 0.72s cubic-bezier(0.36, 0, 0.66, 1) infinite !important; filter: drop-shadow(0 2px 6px rgba(18, 138, 250, 0.5)) !important; }
#agw-boot-splash .agw-ba-ripple { position: absolute !important; width: 68px !important; height: 68px !important; border-radius: 50% !important; border: 2.5px solid #38bdf8 !important; box-shadow: 0 0 20px rgba(56, 189, 248, 0.85), inset 0 0 12px rgba(255, 255, 255, 0.7) !important; z-index: 6 !important; pointer-events: none !important; animation: agw-ba-ripple-out 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards !important; }
#agw-boot-splash.agw-splash-hide { opacity: 0 !important; transform: scale(1.015) !important; pointer-events: none !important; }
`;
    }

    function showBootSplash(cfg, readyPromise, isPreview = false) {
        if (!isPreview && (cfg.loadingEnabled !== true || cfg.mode === 'none')) return;
        const old = document.getElementById(SPLASH_ID);
        if (old) old.remove();
        ensureSplashStyles();

        const st = getSplashTheme(cfg.loadingStyle || 'astral');
        const accent = st.accent || '#128afa';
        const requirePress = cfg.loadingPressToStart === true;

        const splash = document.createElement('div');
        splash.id = SPLASH_ID;
        const fitVal = cfg.fit === '100% 100%' ? 'fill' : (cfg.fit || 'cover');
        const posVal = cfg.position || 'center';

        const imgSrcDirect = cfg.customLoadingDataUri || (pendingLoadingImg && (pendingLoadingImg.objectUrl || pendingLoadingImg.dataUri)) || null;
        const hasCustomLoadingArt = Boolean(imgSrcDirect || cfg.loadingImageFile);
        const reuseLiveBackdrop = !hasCustomLoadingArt && (cfg.mode === 'video' || cfg.mode === 'image');

        if (reuseLiveBackdrop) {
            // Reuse the single #agw-bg-video / #agw-bg-img underneath (no double decode, no frame jump on dismiss)
            splash.classList.add('agw-splash-transparent');
            document.documentElement.classList.add('agw-splash-active');
        } else if (cfg.mode === 'gradient' && cfg.gradient) {
            splash.style.background = cfg.gradient;
        } else if (cfg.mode === 'solid' && cfg.solidColor) {
            splash.style.background = cfg.solidColor;
        } else {
            splash.style.background = '#0b0d12';
        }

        const markMediaReady = () => {
            if (splash.isConnected) splash.classList.add('agw-splash-media-ready');
        };

        const splashBlobUrls = [];
        const mountArtImage = (srcUrl, trackBlob) => {
            if (!srcUrl || !splash.isConnected) return;
            if (trackBlob) splashBlobUrls.push(srcUrl);
            const img = document.createElement('img');
            img.className = 'agw-splash-art-bg';
            img.style.objectFit = fitVal;
            img.style.objectPosition = posVal;
            img.alt = '';
            img.onload = markMediaReady;
            img.onerror = markMediaReady;
            img.src = srcUrl;
            splash.insertBefore(img, splash.firstChild);
            if (img.complete) markMediaReady();
        };

        if (imgSrcDirect) {
            mountArtImage(imgSrcDirect, false);
        } else if (cfg.loadingImageFile) {
            getOrLoadMediaBlobUrl(cfg.loadingImageFile, 'image/jpeg').then((url) => {
                if (url && splash.isConnected) mountArtImage(url, false);
                else markMediaReady();
            }).catch(markMediaReady);
        } else if (reuseLiveBackdrop) {
            const mediaReadyGuard = setTimeout(markMediaReady, 1800);
            Promise.resolve(readyPromise).catch(() => {}).then(() => {
                clearTimeout(mediaReadyGuard);
                markMediaReady();
            });
        } else {
            markMediaReady();
        }

        // 2. Top-left Blue Archive-style italic Antigravity + Halo logo
        const logo = document.createElement('div');
        logo.className = 'agw-ba-logo';
        logo.innerHTML = `<svg width="44" height="44" viewBox="0 0 64 64" fill="none"><ellipse cx="32" cy="32" rx="26" ry="12" transform="rotate(-24 32 32)" stroke="${accent}" stroke-width="2.4"/><ellipse cx="32" cy="32" rx="18" ry="8" transform="rotate(-24 32 32)" stroke="#ffffff" stroke-width="1.3" stroke-opacity="0.9"/><line x1="12" y1="54" x2="52" y2="10" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/><circle cx="32" cy="32" r="4.5" fill="#ffffff" stroke="${accent}" stroke-width="2"/></svg><div style="display:flex;flex-direction:column;line-height:1.05;"><span style="font-family:'AGW Blue Archive Display','Exo 2','AGW Blue Archive','Noto Sans',ui-sans-serif,system-ui,sans-serif;font-size:24px;font-weight:900;font-style:italic;letter-spacing:-0.02em;color:#ffffff;-webkit-text-stroke:1px ${accent};">Antigravity</span><span style="font-family:'AGW Blue Archive Display','Exo 2','AGW Blue Archive','Noto Sans',ui-sans-serif,system-ui,sans-serif;font-size:10px;font-weight:700;font-style:italic;letter-spacing:0.22em;color:${accent};background:rgba(255,255,255,0.88);padding:1px 7px;border-radius:3px;align-self:flex-start;margin-top:2px;">STATIC STUDIO</span></div>`;
        splash.appendChild(logo);

        // 3. Top-right version & skip button
        const verBox = document.createElement('div');
        verBox.className = 'agw-ba-ver';
        const verText = document.createElement('div');
        verText.textContent = `VER · ${cfg.mode === 'video' ? 'LIVE 3M' : 'STATIC'}`;
        const skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.className = 'agw-ba-skip-btn';
        skipBtn.textContent = 'SKIP · ESC';
        verBox.append(verText, skipBtn);
        splash.appendChild(verBox);

        // 4. Stage 1 — Bottom-center feathered white "TOUCH TO START" ribbon + navy pill
        const touchWrap = document.createElement('div');
        touchWrap.className = 'agw-ba-touch-wrap';
        const touchRibbon = document.createElement('div');
        touchRibbon.className = 'agw-ba-touch-ribbon';
        const touchText = document.createElement('div');
        touchText.className = 'agw-ba-touch-text';
        touchText.textContent = 'TOUCH TO START';
        touchRibbon.appendChild(touchText);
        const brandPill = document.createElement('div');
        brandPill.className = 'agw-ba-brand-pill';
        brandPill.textContent = (cfg.loadingText && cfg.loadingText.length <= 36) ? cfg.loadingText : 'Antigravity';
        touchWrap.append(touchRibbon, brandPill);
        splash.appendChild(touchWrap);

        // 5. Stage 2 — Bottom-right "Now Loading..." + clean hopping Halo silhouette (NO progress bar)
        const loadWrap = document.createElement('div');
        loadWrap.className = 'agw-ba-load-wrap';
        const loadHead = document.createElement('div');
        loadHead.className = 'agw-ba-load-head';
        const loadLabel = document.createElement('div');
        loadLabel.className = 'agw-ba-load-label';
        loadLabel.textContent = 'Now Loading...';
        const mascot = document.createElement('div');
        mascot.className = 'agw-ba-mascot';
        mascot.innerHTML = `<svg width="36" height="44" viewBox="0 0 40 48" fill="none"><ellipse cx="20" cy="7" rx="9.5" ry="2.8" stroke="#1e40af" stroke-width="2.2" fill="#e0f2fe"/><path d="M13 19 C11 11 15.5 10 17 17 L23 17 C24.5 10 29 11 27 19 C31.5 22.5 32.5 35 28.5 40.5 C25.5 43.5 14.5 43.5 11.5 40.5 C7.5 35 8.5 22.5 13 19 Z" fill="#ffffff" stroke="#1e40af" stroke-width="2.4" stroke-linejoin="round"/></svg>`;
        loadHead.append(loadLabel, mascot);
        loadWrap.appendChild(loadHead);
        splash.appendChild(loadWrap);

        document.documentElement.appendChild(splash);

        const spawnRipple = (x, y) => {
            const r = document.createElement('div');
            r.className = 'agw-ba-ripple';
            r.style.left = `${x}px`;
            r.style.top = `${y}px`;
            splash.appendChild(r);
            setTimeout(() => { if (r.isConnected) r.remove(); }, 520);
        };

        // Preload workspace DOM & media silently in background while on Stage 1
        let isBgReady = false;
        const domReady = isPreview ? Promise.resolve() : waitForWorkspaceDom(2000);
        const bgReady = Promise.all([domReady, Promise.resolve(readyPromise).catch(() => {})]).then(() => {
            isBgReady = true;
        });

        let maxGuard = null;
        let started = false;
        let dismissed = false;

        const cleanupSplash = () => {
            if (splash.isConnected) splash.remove();
            document.documentElement.classList.remove('agw-splash-active');
            setTimeout(() => document.documentElement.classList.remove('agw-splash-reveal'), 400);
            for (const u of splashBlobUrls) {
                try { URL.revokeObjectURL(u); } catch (_e) {}
            }
            splashBlobUrls.length = 0;
        };

        const dismiss = () => {
            if (dismissed) return;
            dismissed = true;
            if (maxGuard) clearTimeout(maxGuard);
            document.removeEventListener('keydown', onKey);
            // Single smooth cross-fade into workspace (zero white flash)
            document.documentElement.classList.add('agw-splash-reveal');
            document.documentElement.classList.remove('agw-splash-active');
            splash.classList.add('agw-splash-hide');
            setTimeout(cleanupSplash, 380);
        };

        const beginLoading = (clickX, clickY) => {
            if (started || dismissed) return;
            started = true;
            if (typeof clickX === 'number' && typeof clickY === 'number') {
                spawnRipple(clickX, clickY);
            }
            // If workspace & media are already ready on user click, enter immediately without fake loading delay
            if (isBgReady && !isPreview) {
                setTimeout(() => dismiss(), 160);
                return;
            }
            splash.classList.add('agw-ba-loading-active');
            const minDelay = isPreview ? new Promise((r) => setTimeout(r, 650)) : Promise.resolve();
            maxGuard = setTimeout(() => dismiss(), 2200);
            Promise.all([minDelay, bgReady]).then(() => {
                dismiss();
            });
        };

        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                dismiss();
            } else if (requirePress && !started && (ev.key === 'Enter' || ev.key === ' ')) {
                ev.preventDefault();
                beginLoading(window.innerWidth / 2, window.innerHeight * 0.85);
            }
        };

        skipBtn.onclick = (ev) => {
            ev.stopPropagation();
            dismiss();
        };

        splash.onclick = (ev) => {
            if (requirePress && !started) {
                beginLoading(ev.clientX, ev.clientY);
            }
        };

        document.addEventListener('keydown', onKey);

        if (!requirePress) {
            splash.classList.add('agw-ba-loading-active');
            beginLoading();
        }
    }

    function applyLiveCss(cfg, forceEmit) {
        const mediaPromise = syncMediaBackdrop(cfg);
        syncCustomFonts(cfg);

        let styleEl = document.getElementById(LIVE_STYLE_ID);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = LIVE_STYLE_ID;
            (document.head || document.documentElement).appendChild(styleEl);
        }

        const hasOverrides = forceEmit || Object.keys(loadOverrides()).length > 0 || Boolean(pendingMedia);
        if (!hasOverrides) {
            styleEl.textContent = '';
            return mediaPromise;
        }

        if (cfg.mode === 'none') {
            styleEl.textContent = `
html { background-image: none !important; background-color: revert !important; }
body { background-color: revert !important; z-index: auto !important; }
:root, body {
  --background: revert !important;
  --color-background: revert !important;
  --content: revert !important;
  --color-content: revert !important;
  --shell: revert !important;
  --shell-canvas: revert !important;
  --color-background-primary: revert !important;
  --color-background-secondary: revert !important;
  --foreground: revert !important;
  --color-foreground: revert !important;
  --muted-foreground: revert !important;
  --color-muted-foreground: revert !important;
  --font-sans: revert !important;
  --default-font-family: revert !important;
}
main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-pane-id] {
  text-shadow: none !important;
}
body, button, input, textarea, select, main, .bg-sidebar, [data-main-content-body], [data-main-content-header], [data-markdown-root] {
  font-family: revert !important;
  font-weight: revert !important;
}
#root, #root > div, main, .agy-shell, .agy-sheet, .agy-inset-shell, [data-main-content-body], [data-pane-id], [data-tiling-pane], .bg-sidebar {
  background-color: revert !important;
  background-image: revert !important;
}`;
            return mediaPromise;
        }

        const rules = [];
        if (cfg.mode === 'video' || cfg.mode === 'image') {
            rules.push(`html { background-color: #0b0d12 !important; background-image: none !important; }`);
        } else if (cfg.mode === 'gradient' && cfg.gradient) {
            rules.push(`html { background-color: #0b0d12 !important; background-image: ${cfg.gradient} !important; background-size: cover !important; background-position: center !important; background-repeat: no-repeat !important; }`);
        } else if (cfg.mode === 'solid' && cfg.solidColor) {
            rules.push(`html { background-color: ${cfg.solidColor} !important; background-image: none !important; }`);
        }

        const dimD = cfg.dimDark ?? 0.52;
        const dimL = cfg.dimLight ?? 0.70;
        const sbD = cfg.sidebarOpacityDark ?? 0.48;
        const sbL = cfg.sidebarOpacityLight ?? 0.68;
        const sfD = cfg.surfaceOpacityDark ?? 0.72;
        const sfL = cfg.surfaceOpacityLight ?? 0.82;
        const stickyD = Math.min(0.95, Number((sbD + 0.16).toFixed(3)));
        const stickyL = Math.min(0.96, Number((sbL + 0.14).toFixed(3)));

        rules.push(`body { position: relative !important; z-index: 1 !important; background-color: rgba(11, 13, 18, ${dimD}) !important; }`);
        rules.push(`body:is(.theme-light, .light), html:is(.light, .theme-light) body { background-color: rgba(246, 248, 252, ${dimL}) !important; }`);
        rules.push(`.bg-sidebar { background-color: rgba(14, 16, 23, ${sbD}) !important; }`);
        rules.push(`:is(body.theme-light, body.light, html.theme-light, html.light) .bg-sidebar { background-color: rgba(255, 255, 255, ${sbL}) !important; }`);
        rules.push(`.bg-sidebar div[style*="position: sticky"], .bg-sidebar div[style*="position:sticky"], .bg-sidebar div[data-index="0"], [data-agw-sticky-bleed="1"] { background-color: rgba(14, 16, 23, ${stickyD}) !important; }`);
        rules.push(`:is(body.theme-light, body.light, html.theme-light, html.light) :is(.bg-sidebar div[style*="position: sticky"], .bg-sidebar div[style*="position:sticky"], .bg-sidebar div[data-index="0"], [data-agw-sticky-bleed="1"]) { background-color: rgba(255, 255, 255, ${stickyL}) !important; }`);
        rules.push(`.surface-composer, [data-agw-composer="1"], [data-testid="user-input-step"] div[class*="bg-card-border"] { background-color: rgba(20, 23, 32, ${sfD}) !important; }`);
        rules.push(`:is(body.theme-light, body.light, html.theme-light, html.light) :is(.surface-composer, [data-agw-composer="1"], [data-testid="user-input-step"] div[class*="bg-card-border"]) { background-color: rgba(255, 255, 255, ${sfL}) !important; }`);

        rules.push(...buildDecorationOverrides(cfg, sfD, sfL));
        rules.push(...buildReadabilityAndFontOverrides(cfg));

        if (cfg.accent) {
            rules.push(`:root, body { --primary: ${cfg.accent} !important; --color-primary: ${cfg.accent} !important; }`);
        }
        if (cfg.disableAnimations) {
            rules.push(`*, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }`);
        }

        styleEl.textContent = rules.join('\n');
        return mediaPromise;
    }

    function applyNoDrag(el) {
        try {
            el.style.setProperty('-webkit-app-region', 'no-drag', 'important');
            el.style.setProperty('app-region', 'no-drag', 'important');
        } catch (_e) {}
    }

    function findToolbarTarget() {
        const toolbars = Array.from(document.querySelectorAll('[data-testid="pane-titlebar-toolbar"]'));
        for (const tb of toolbars) {
            if (tb.closest('[aria-hidden="true"]')) continue;
            const r = tb.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
                for (const child of tb.children) {
                    if (child.tagName === 'DIV' && (child.classList.contains('flex') || /no-drag/i.test(child.getAttribute('style') || ''))) {
                        return { parent: child, inline: true };
                    }
                }
                return { parent: tb, inline: true };
            }
        }
        return { parent: document.body, inline: false };
    }

    function syncButtonTheme() {
        const btn = document.getElementById(BTN_ID);
        if (btn) {
            const expanded = btn.getAttribute('aria-expanded') === 'true';
            btn.style.color = isLightMode() ? '#263448' : '#e2e8f0';
            btn.style.background = expanded ? 'rgba(251, 151, 168, 0.26)' : 'transparent';
        }
        if (typeof window.__AGW_STUDIO_SYNC_THEME__ === 'function') {
            window.__AGW_STUDIO_SYNC_THEME__();
        }
    }

    window.__AGW_CORE__ = {
        BTN_ID,
        PANEL_ID,
        MAX_VIDEO_SEC,
        VIDEO_EXTS,
        DISK_CFG,
        getState: () => state,
        setState: (next) => { state = next; },
        getPendingMedia: () => pendingMedia,
        setPendingMedia: (v) => { pendingMedia = v; },
        getPendingLoadingImg: () => pendingLoadingImg,
        setPendingLoadingImg: (v) => { pendingLoadingImg = v; },
        getActiveBlobUrl: () => activeBlobUrl,
        loadOverrides,
        saveOverrides,
        clearOverrides,
        isLightMode,
        formatDuration,
        getExt,
        isSharedCacheUrl,
        applyLiveCss,
        applyNoDrag,
        showBootSplash
    };

    async function openStudioLazy() {
        if (typeof window.__AGW_STUDIO_TOGGLE__ === 'function') {
            window.__AGW_STUDIO_TOGGLE__();
            return;
        }
        if (studioLoading || !window.agwBridge || typeof window.agwBridge.loadStudio !== 'function') {
            return;
        }
        studioLoading = true;
        try {
            const res = await window.agwBridge.loadStudio();
            if (res && res.ok && typeof window.__AGW_STUDIO_TOGGLE__ === 'function') {
                window.__AGW_STUDIO_TOGGLE__(true);
            }
        } catch (_e) {
        } finally {
            studioLoading = false;
        }
    }

    function mountButton() {
        if (!document.body) return;
        const { parent, inline } = findToolbarTarget();
        const existing = document.getElementById(HOST_ID);
        if (existing && parent.contains(existing)) {
            syncButtonTheme();
            return;
        }
        if (existing) existing.remove();

        const host = document.createElement('div');
        host.id = HOST_ID;
        host.style.cssText = inline
            ? 'display:inline-flex;align-items:center;flex:0 0 auto;margin-right:2px;pointer-events:auto;'
            : 'position:fixed;top:6px;right:148px;z-index:2147483639;display:inline-flex;align-items:center;pointer-events:auto;';
        applyNoDrag(host);

        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.title = 'MomoTalk Studio · Themes & Wallpaper';
        btn.setAttribute('aria-label', 'MomoTalk Studio · Themes & Wallpaper');
        btn.setAttribute('aria-expanded', 'false');
        btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:none;border-radius:7px;background:transparent;cursor:pointer;opacity:0.95;pointer-events:auto;transition:transform 140ms ease,background-color 140ms ease,opacity 140ms ease;';
        applyNoDrag(btn);
        btn.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5.5" fill="#FB97A8"/><path d="M8.4 6.4h7.2A2.4 2.4 0 0 1 18 8.8v3.6a2.4 2.4 0 0 1-2.4 2.4h-4L8.5 17.4V14.8h-.1A2.4 2.4 0 0 1 6 12.4V8.8a2.4 2.4 0 0 1 2.4-2.4Z" fill="#FFFFFF"/><path d="M12 12.75l-1.95-1.78a1.28 1.28 0 0 1 1.81-1.81l.14.15.14-.15a1.28 1.28 0 0 1 1.81 1.81L12 12.75Z" fill="#FB97A8"/></svg>';
        btn.onmouseenter = () => {
            btn.style.opacity = '1';
            btn.style.background = 'rgba(251, 151, 168, 0.24)';
            btn.style.transform = 'scale(1.06)';
        };
        btn.onmouseleave = () => {
            const expanded = btn.getAttribute('aria-expanded') === 'true';
            btn.style.opacity = '0.95';
            btn.style.background = expanded ? 'rgba(251, 151, 168, 0.26)' : 'transparent';
            btn.style.transform = 'scale(1)';
        };
        btn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            openStudioLazy();
        };

        host.appendChild(btn);
        if (inline && parent.firstChild) {
            parent.insertBefore(host, parent.firstChild);
        } else {
            parent.appendChild(host);
        }
        syncButtonTheme();
    }

    let semanticSyncTimer = 0;
    function syncSemanticTags() {
        if (document.documentElement) {
            if (isLightMode()) document.documentElement.dataset.agwLight = '1';
            else delete document.documentElement.dataset.agwLight;
        }
        const inputs = document.querySelectorAll('div[class*="bg-card-border"] [contenteditable="true"], div[class*="bg-card-border"] textarea');
        for (let i = 0; i < inputs.length; i++) {
            const host = inputs[i].closest('div[class*="bg-card-border"]');
            if (host && host.dataset.agwComposer !== '1') {
                host.dataset.agwComposer = '1';
            }
        }
        const bleeds = document.querySelectorAll('div[class*="md-sticky-message-bleed"]');
        for (let i = 0; i < bleeds.length; i++) {
            const parent = bleeds[i].parentElement;
            if (parent && parent.dataset.agwStickyBleed !== '1') {
                parent.dataset.agwStickyBleed = '1';
            }
        }
    }

    function scheduleSemanticSync() {
        if (semanticSyncTimer) return;
        semanticSyncTimer = setTimeout(() => {
            semanticSyncTimer = 0;
            syncSemanticTags();
        }, 160);
    }

    const initialMediaPromise = applyLiveCss(state, false);
    showBootSplash(state, initialMediaPromise, false);
    syncSemanticTags();
    mountButton();

    if (typeof MutationObserver !== 'undefined' && document.body) {
        const obs = new MutationObserver(scheduleSemanticSync);
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }

    let tries = 0;
    const timer = setInterval(() => {
        tries++;
        const host = document.getElementById(HOST_ID);
        const { inline } = findToolbarTarget();
        if (inline && host && host.parentElement !== document.body) {
            clearInterval(timer);
            return;
        }
        mountButton();
        if (tries >= 10) clearInterval(timer);
    }, 400);
})();
