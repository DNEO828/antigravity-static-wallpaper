/* Antigravity Static & Light Video Wallpaper — Unified Lazy-Loaded Themes Studio
 * Single-screen layout: Blue Archive video/static/minimal preset gallery + 1-click custom upload + collapsible settings.
 * Loaded on demand via Main-process IPC (agw:load-studio) only when the user clicks the toolbar icon.
 */
(function () {
    'use strict';
    if (window.__AGW_STUDIO_LOADED__) return;
    const core = window.__AGW_CORE__;
    if (!core) return;
    window.__AGW_STUDIO_LOADED__ = true;

    const PRESETS = (typeof window.__AGW_PRESETS__ === 'object' && window.__AGW_PRESETS__) ? window.__AGW_PRESETS__ : {};
    const {
        BTN_ID,
        PANEL_ID,
        MAX_VIDEO_SEC,
        VIDEO_EXTS,
        DISK_CFG,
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
    } = core;

    let searchQuery = '';
    let filterCategory = 'all';
    let statusBanner = null;
    const openSections = new Set();
    let justOpenedSection = null;
    const SKIN_KEY = 'agw_momo_skin';
    let studioSkinMode = 'auto';
    try {
        const savedSkin = localStorage.getItem(SKIN_KEY);
        if (savedSkin === 'light' || savedSkin === 'dark' || savedSkin === 'auto') studioSkinMode = savedSkin;
    } catch (_e) {}
    const thumbBlobCache = new Map();
    const thumbInFlight = new Map();

    function isStudioLight() {
        if (studioSkinMode === 'light') return true;
        if (studioSkinMode === 'dark') return false;
        return isLightMode();
    }

    function getMomoPalette(light) {
        return light
            ? {
                light: true,
                panelBg: '#F4F6FA',
                panelText: '#263448',
                panelBorder: 'rgba(244, 126, 150, 0.58)',
                headerBg: 'linear-gradient(135deg, #FC97AA 0%, #F57E97 100%)',
                cardBg: '#FFFFFF',
                cardBorder: '#DCE3EE',
                cardDivider: '#E9EEF5',
                inputBg: '#FFFFFF',
                inputBorder: '#CFD8E6',
                trayBg: '#E6ECF4',
                pillActiveBg: '#FB97A8',
                pillActiveText: '#FFFFFF',
                pillActiveBorder: '#F27C94',
                btnBg: '#FFFFFF',
                btnBorder: '#CBD5E1',
                btnText: '#263448',
                optBg: '#FFFFFF',
                optText: '#263448',
                subOpacity: '0.72',
                accentPink: '#F47E96',
                accentCyan: '#128AFA'
            }
            : {
                light: false,
                panelBg: '#131926',
                panelText: '#EFF4FA',
                panelBorder: 'rgba(251, 151, 168, 0.36)',
                headerBg: 'linear-gradient(135deg, #F3879D 0%, #E56B87 100%)',
                cardBg: '#1A2232',
                cardBorder: 'rgba(148, 163, 184, 0.20)',
                cardDivider: 'rgba(148, 163, 184, 0.14)',
                inputBg: '#1B2334',
                inputBorder: 'rgba(148, 163, 184, 0.26)',
                trayBg: '#1B2334',
                pillActiveBg: 'rgba(251, 151, 168, 0.24)',
                pillActiveText: '#FFD6E0',
                pillActiveBorder: 'rgba(251, 151, 168, 0.56)',
                btnBg: 'rgba(148, 163, 184, 0.13)',
                btnBorder: 'rgba(148, 163, 184, 0.28)',
                btnText: '#EFF4FA',
                optBg: '#131926',
                optText: '#F8FAFC',
                subOpacity: '0.68',
                accentPink: '#FB97A8',
                accentCyan: '#128AFA'
            };
    }

    function ensureStudioStyles() {
        if (document.getElementById('agw-momo-style')) return;
        const st = document.createElement('style');
        st.id = 'agw-momo-style';
        st.textContent = `
#${PANEL_ID} {
  font-family: 'AGW Blue Archive', 'Noto Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif !important;
}
#${PANEL_ID} .agw-momo-hdr-btn {
  transition: background-color 140ms ease, transform 120ms ease, opacity 140ms ease;
}
#${PANEL_ID} .agw-momo-hdr-btn:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
#${PANEL_ID} .agw-momo-hdr-btn:active {
  transform: translateY(0);
}
#${PANEL_ID} .agw-momo-btn {
  transition: filter 140ms ease, border-color 140ms ease, transform 120ms ease;
}
#${PANEL_ID} .agw-momo-btn:hover {
  filter: brightness(1.06);
  border-color: #FB97A8 !important;
}
#${PANEL_ID} .agw-momo-btn:active {
  transform: translateY(1px);
}
#${PANEL_ID} .agw-momo-card {
  transition: border-color 150ms ease, box-shadow 150ms ease, transform 140ms ease;
}
#${PANEL_ID} .agw-momo-card:hover {
  border-color: #FB97A8 !important;
  transform: translateY(-1px);
}
#${PANEL_ID} .agw-momo-card img {
  transition: opacity 180ms ease, transform 240ms ease;
}
#${PANEL_ID} .agw-momo-card:hover img {
  transform: scale(1.04);
}
#${PANEL_ID} .agw-momo-acc-head {
  transition: background-color 140ms ease;
}
#${PANEL_ID} .agw-momo-acc-head:hover {
  background-color: rgba(251, 151, 168, 0.08) !important;
}
#${PANEL_ID} #agw-search-input:focus {
  border-color: #FB97A8 !important;
  box-shadow: 0 0 0 2px rgba(251, 151, 168, 0.22);
}
#${PANEL_ID} input[type="checkbox"] {
  accent-color: #FB97A8;
}
#${PANEL_ID} #agw-panel-body::-webkit-scrollbar,
#${PANEL_ID} #agw-preset-grid::-webkit-scrollbar {
  width: 6px;
}
#${PANEL_ID} #agw-panel-body::-webkit-scrollbar-track,
#${PANEL_ID} #agw-preset-grid::-webkit-scrollbar-track {
  background: transparent;
}
#${PANEL_ID} #agw-panel-body::-webkit-scrollbar-thumb,
#${PANEL_ID} #agw-preset-grid::-webkit-scrollbar-thumb {
  background: rgba(251, 151, 168, 0.42);
  border-radius: 999px;
}
#${PANEL_ID} #agw-panel-body::-webkit-scrollbar-thumb:hover,
#${PANEL_ID} #agw-preset-grid::-webkit-scrollbar-thumb:hover {
  background: rgba(251, 151, 168, 0.78);
}`;
        (document.head || document.documentElement).appendChild(st);
    }

    function loadThumbUrl(relPath) {
        if (!relPath || !window.agwBridge || typeof window.agwBridge.readMedia !== 'function') {
            return Promise.resolve(null);
        }
        if (thumbBlobCache.has(relPath)) return Promise.resolve(thumbBlobCache.get(relPath));
        if (thumbInFlight.has(relPath)) return thumbInFlight.get(relPath);
        const p = window.agwBridge.readMedia(relPath).then((res) => {
            if (!res || !res.bytes) return null;
            const blob = new Blob([res.bytes], { type: res.mime || 'image/jpeg' });
            const url = URL.createObjectURL(blob);
            thumbBlobCache.set(relPath, url);
            return url;
        }).catch(() => null).finally(() => {
            thumbInFlight.delete(relPath);
        });
        thumbInFlight.set(relPath, p);
        return p;
    }

    function updateState(patch, forceEmit = false) {
        const next = Object.assign(loadOverrides(), patch);
        saveOverrides(next);
        const st = Object.assign({}, DISK_CFG, next);
        core.setState(st);
        applyLiveCss(st, forceEmit);
        renderPanelBody();
    }

    function applyPresetByKey(key) {
        const p = PRESETS[key];
        if (!p) return;
        if (p.missingAsset) {
            showStatus('Video preset này thuộc gói tùy chọn ba-video-pack.zip (GitHub Releases). Giải nén vào assets/presets/ rồi chạy lại install.bat hoặc cli.js config — hoặc chọn 5 ảnh tĩnh / "+ Ảnh / Video".', true);
            return;
        }
        const st = core.getState();
        core.setPendingMedia(null);
        updateState({
            mode: p.mode,
            videoFile: p.videoFile || null,
            wallpaperFile: p.wallpaperFile || null,
            gradient: p.gradient || null,
            solidColor: p.solidColor || null,
            dimDark: p.dimDark ?? st.dimDark,
            dimLight: p.dimLight ?? st.dimLight,
            sidebarOpacityDark: p.sidebarOpacityDark ?? st.sidebarOpacityDark,
            sidebarOpacityLight: p.sidebarOpacityLight ?? st.sidebarOpacityLight,
            surfaceOpacityDark: p.surfaceOpacityDark ?? st.surfaceOpacityDark,
            surfaceOpacityLight: p.surfaceOpacityLight ?? st.surfaceOpacityLight,
            videoPaused: false,
            presetName: key,
            customDataUri: null
        }, true);
    }

    function probeVideoDuration(file) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const v = document.createElement('video');
            v.preload = 'metadata';
            v.muted = true;
            const cleanup = (revoke) => {
                v.onloadedmetadata = null;
                v.onerror = null;
                if (revoke) {
                    try { URL.revokeObjectURL(url); } catch (_e) {}
                }
            };
            v.onloadedmetadata = () => {
                const dur = Number(v.duration);
                cleanup(false);
                resolve({ duration: dur, objectUrl: url });
            };
            v.onerror = () => {
                cleanup(true);
                reject(new Error('Không thể đọc metadata của video này. Hãy thử file MP4/WebM chuẩn H.264/VP9.'));
            };
            v.src = url;
        });
    }

    function showStatus(msg, isError = false) {
        statusBanner = { msg, isError };
        const el = document.getElementById('agw-status-banner');
        if (el) {
            const light = isStudioLight();
            el.textContent = msg;
            el.style.display = msg ? 'block' : 'none';
            el.style.background = isError
                ? (light ? 'rgba(239, 68, 68, 0.12)' : 'rgba(239, 68, 68, 0.16)')
                : (light ? 'rgba(18, 138, 250, 0.12)' : 'rgba(34, 197, 94, 0.16)');
            el.style.borderColor = isError ? 'rgba(239, 68, 68, 0.45)' : (light ? 'rgba(18, 138, 250, 0.42)' : 'rgba(34, 197, 94, 0.45)');
            el.style.color = isError ? (light ? '#b91c1c' : '#fca5a5') : (light ? '#0c4a6e' : '#86efac');
        }
    }

    function sanitizeRelPathClient(rel) {
        const cleaned = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
        if (!cleaned || cleaned.includes('\0') || /^[a-zA-Z]:/.test(cleaned)) return '';
        if (cleaned.split('/').some((seg) => !seg || seg === '..' || seg === '.')) return '';
        return cleaned;
    }

    function sanitizeImportedConfig(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new Error('Config must be a JSON object');
        }
        const out = {};
        const clamp = (v, min, max) => {
            const n = Number(v);
            return Number.isFinite(n) ? Math.min(max, Math.max(min, Number(n.toFixed(3)))) : undefined;
        };
        const validModes = new Set(['image', 'video', 'gradient', 'solid', 'none']);
        if (validModes.has(raw.mode)) out.mode = raw.mode;
        if (typeof raw.wallpaperFile === 'string') {
            const p = sanitizeRelPathClient(raw.wallpaperFile);
            if (p) out.wallpaperFile = p;
        }
        if (typeof raw.videoFile === 'string') {
            const p = sanitizeRelPathClient(raw.videoFile);
            if (p) out.videoFile = p;
        }
        if (typeof raw.loadingImageFile === 'string') {
            const p = sanitizeRelPathClient(raw.loadingImageFile);
            out.loadingImageFile = p || null;
        }
        if (typeof raw.videoMuted === 'boolean') out.videoMuted = raw.videoMuted;
        if (typeof raw.videoPaused === 'boolean') out.videoPaused = raw.videoPaused;
        if (typeof raw.gradient === 'string') out.gradient = raw.gradient.replace(/[;{}<>]/g, '').trim();
        if (typeof raw.solidColor === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw.solidColor.trim())) {
            out.solidColor = raw.solidColor.trim();
        }
        if (raw.accent === null) out.accent = null;
        else if (typeof raw.accent === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw.accent.trim())) {
            out.accent = raw.accent.trim();
        }
        if (typeof raw.fit === 'string') out.fit = raw.fit.replace(/[;{}<>]/g, '').trim();
        if (typeof raw.position === 'string') out.position = raw.position.replace(/[;{}<>]/g, '').trim();
        for (const k of ['dimDark', 'dimLight', 'sidebarOpacityDark', 'sidebarOpacityLight', 'surfaceOpacityDark', 'surfaceOpacityLight', 'textShadow']) {
            const v = clamp(raw[k], 0, 1);
            if (v !== undefined) out[k] = v;
        }
        const cs = clamp(raw.chatScrim, 0, 0.75);
        if (cs !== undefined) out.chatScrim = cs;
        if (['default', 'indigo-glow', 'cyan-frost', 'amber-cosmic'].includes(raw.bubbleStyle)) out.bubbleStyle = raw.bubbleStyle;
        if (['default', 'translucent', 'accent-frame', 'amber-double'].includes(raw.composerStyle)) out.composerStyle = raw.composerStyle;
        if (['default', 'blue-archive', 'blue-archive-tech', 'segoe-ui'].includes(raw.fontFamily)) out.fontFamily = raw.fontFamily;
        if (['off', 'medium', 'high', 'max'].includes(raw.textContrast)) out.textContrast = raw.textContrast;
        if (['normal', 'medium'].includes(raw.textWeight)) out.textWeight = raw.textWeight;
        if (typeof raw.loadingEnabled === 'boolean') out.loadingEnabled = raw.loadingEnabled;
        if (typeof raw.loadingPressToStart === 'boolean') out.loadingPressToStart = raw.loadingPressToStart;
        if (['astral', 'monolith', 'solar', 'violet'].includes(raw.loadingStyle)) out.loadingStyle = raw.loadingStyle;
        if (['both', 'bar', 'ring'].includes(raw.loadingIndicator)) out.loadingIndicator = raw.loadingIndicator;
        if (['split', 'iris', 'fade'].includes(raw.loadingReveal)) out.loadingReveal = raw.loadingReveal;
        if (typeof raw.loadingText === 'string' && raw.loadingText.trim()) out.loadingText = raw.loadingText.trim().slice(0, 80);
        if (typeof raw.disableAnimations === 'boolean') out.disableAnimations = raw.disableAnimations;
        if (Array.isArray(raw.savedItems)) {
            out.savedItems = raw.savedItems.slice(0, 16).reduce((acc, item) => {
                if (!item || typeof item !== 'object') return acc;
                const rel = sanitizeRelPathClient(item.file);
                if (!rel) return acc;
                acc.push({
                    file: rel,
                    type: item.type === 'video' ? 'video' : 'image',
                    label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 60) : rel.split('/').pop(),
                    durationSec: Number.isFinite(Number(item.durationSec)) ? Number(item.durationSec) : null
                });
                return acc;
            }, []);
        }
        return out;
    }

    async function handleNativePick(kind, fallbackInput) {
        if (!window.agwBridge || typeof window.agwBridge.pickMedia !== 'function' || typeof window.agwBridge.readApprovedMedia !== 'function') {
            if (fallbackInput) fallbackInput.click();
            return;
        }
        try {
            const picked = await window.agwBridge.pickMedia(kind);
            if (!picked || picked.canceled) return;
            if (!picked.ok) {
                showStatus(picked.error || 'Không thể chọn tệp media.', true);
                return;
            }
            const mediaRes = await window.agwBridge.readApprovedMedia(picked.approvedId);
            if (!mediaRes || !mediaRes.bytes) {
                showStatus('Không đọc được bản xem trước của tệp vừa chọn.', true);
                return;
            }
            const blob = new Blob([mediaRes.bytes], { type: mediaRes.mime || picked.mime || 'application/octet-stream' });
            const objUrl = URL.createObjectURL(blob);

            if (kind === 'loading') {
                const prevLoad = core.getPendingLoadingImg();
                if (prevLoad && prevLoad.objectUrl) {
                    try { URL.revokeObjectURL(prevLoad.objectUrl); } catch (_e) {}
                }
                core.setPendingLoadingImg({ approvedId: picked.approvedId, objectUrl: objUrl, name: picked.name });
                showStatus(`Đã chọn ảnh Loading "${picked.name}". Bấm "Lưu" để lưu vĩnh viễn.`);
                updateState({ customLoadingDataUri: objUrl }, true);
                return;
            }

            if (picked.isVideo) {
                try {
                    const { duration } = await probeVideoDuration(blob);
                    if (!Number.isFinite(duration) || duration <= 0) {
                        URL.revokeObjectURL(objUrl);
                        showStatus('Không đọc được độ dài video.', true);
                        return;
                    }
                    if (duration > MAX_VIDEO_SEC) {
                        URL.revokeObjectURL(objUrl);
                        showStatus(`Video dài ${formatDuration(duration)} vượt giới hạn 3:00 (180 giây). Hãy cắt ngắn <= 3 phút!`, true);
                        return;
                    }
                    const prev = core.getPendingMedia();
                    if (prev && prev.objectUrl) {
                        try { URL.revokeObjectURL(prev.objectUrl); } catch (_e) {}
                    }
                    core.setPendingMedia({
                        type: 'video',
                        approvedId: picked.approvedId,
                        objectUrl: objUrl,
                        name: picked.name,
                        durationSec: Number(duration.toFixed(1))
                    });
                    showStatus(`Đã chọn video "${picked.name}" (${formatDuration(duration)}). Bấm "Lưu" để lưu vĩnh viễn.`);
                    updateState({ mode: 'video', videoPaused: false, customDataUri: null }, true);
                } catch (err) {
                    URL.revokeObjectURL(objUrl);
                    showStatus(err && err.message ? err.message : 'Lỗi đọc video.', true);
                }
                return;
            }

            const prev = core.getPendingMedia();
            if (prev && prev.objectUrl) {
                try { URL.revokeObjectURL(prev.objectUrl); } catch (_e) {}
            }
            core.setPendingMedia({
                type: 'image',
                approvedId: picked.approvedId,
                objectUrl: objUrl,
                name: picked.name,
                durationSec: null
            });
            showStatus(`Đã chọn ảnh "${picked.name}". Bấm "Lưu" để lưu vĩnh viễn.`);
            updateState({ mode: 'image', customDataUri: null }, true);
        } catch (err) {
            showStatus(`Lỗi chọn tệp: ${err && err.message ? err.message : err}`, true);
        }
    }

    async function handleFilePicked(file) {
        if (!file) return;
        const ext = getExt(file.name);
        const isVideo = VIDEO_EXTS.has(ext) || (file.type && file.type.startsWith('video/'));

        if (isVideo) {
            try {
                const { duration, objectUrl } = await probeVideoDuration(file);
                if (!Number.isFinite(duration) || duration <= 0) {
                    URL.revokeObjectURL(objectUrl);
                    showStatus('Không đọc được độ dài video.', true);
                    return;
                }
                if (duration > MAX_VIDEO_SEC) {
                    URL.revokeObjectURL(objectUrl);
                    showStatus(`Video dài ${formatDuration(duration)} vượt giới hạn 3:00 (180 giây).`, true);
                    return;
                }
                const prev = core.getPendingMedia();
                if (prev && prev.objectUrl) {
                    try { URL.revokeObjectURL(prev.objectUrl); } catch (_e) {}
                }
                core.setPendingMedia({
                    type: 'video',
                    file,
                    objectUrl,
                    name: file.name,
                    durationSec: Number(duration.toFixed(1))
                });
                showStatus(`Đã chọn video "${file.name}" (${formatDuration(duration)}). Bấm "Lưu" để lưu vĩnh viễn.`);
                updateState({ mode: 'video', videoPaused: false, customDataUri: null }, true);
            } catch (err) {
                showStatus(err && err.message ? err.message : 'Lỗi đọc video.', true);
            }
            return;
        }

        const objUrl = URL.createObjectURL(file);
        const prev = core.getPendingMedia();
        if (prev && prev.objectUrl) {
            try { URL.revokeObjectURL(prev.objectUrl); } catch (_e) {}
        }
        core.setPendingMedia({
            type: 'image',
            file,
            objectUrl: objUrl,
            name: file.name,
            durationSec: null
        });
        showStatus(`Đã chọn ảnh "${file.name}". Bấm "Lưu" để lưu vĩnh viễn.`);
        updateState({ mode: 'image', customDataUri: null }, true);
    }

    async function fileToBase64(file) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(bin);
    }

    async function handleSaveToDisk(saveBtn) {
        if (!window.agwBridge || typeof window.agwBridge.saveTheme !== 'function') {
            showStatus('Bridge chưa sẵn sàng — hãy chạy install.bat 1 lần sau khi tắt Antigravity để bật nút Lưu trực tiếp.', true);
            return;
        }
        saveBtn.disabled = true;
        const oldLabel = saveBtn.textContent;
        saveBtn.textContent = 'Đang lưu...';
        try {
            const cleanCfg = Object.assign({}, core.getState());
            delete cleanCfg.customDataUri;
            delete cleanCfg.customLoadingDataUri;
            delete cleanCfg.presetName;

            const payload = { config: cleanCfg };
            const pendingMedia = core.getPendingMedia();
            const pendingLoadingImg = core.getPendingLoadingImg();
            if (pendingMedia) {
                payload.mediaFileName = pendingMedia.name;
                payload.durationSec = pendingMedia.durationSec;
                if (pendingMedia.approvedId) {
                    payload.approvedMediaId = pendingMedia.approvedId;
                } else if (pendingMedia.dataUri) {
                    payload.mediaBase64 = pendingMedia.dataUri;
                } else if (pendingMedia.file) {
                    payload.mediaBase64 = await fileToBase64(pendingMedia.file);
                }
            }
            if (pendingLoadingImg) {
                payload.loadingFileName = pendingLoadingImg.name;
                if (pendingLoadingImg.approvedId) {
                    payload.approvedLoadingId = pendingLoadingImg.approvedId;
                } else if (pendingLoadingImg.dataUri) {
                    payload.loadingBase64 = pendingLoadingImg.dataUri;
                } else if (pendingLoadingImg.file) {
                    payload.loadingBase64 = await fileToBase64(pendingLoadingImg.file);
                }
            }

            const res = await window.agwBridge.saveTheme(payload);
            if (!res || !res.ok) {
                showStatus((res && res.error) || 'Lưu thất bại.', true);
                saveBtn.textContent = oldLabel;
                saveBtn.disabled = false;
                return;
            }

            const activeBlob = core.getActiveBlobUrl();
            if (pendingMedia && pendingMedia.objectUrl && pendingMedia.objectUrl !== activeBlob && !isSharedCacheUrl(pendingMedia.objectUrl)) {
                try { URL.revokeObjectURL(pendingMedia.objectUrl); } catch (_e) {}
            }
            if (pendingLoadingImg && pendingLoadingImg.objectUrl && !isSharedCacheUrl(pendingLoadingImg.objectUrl)) {
                try { URL.revokeObjectURL(pendingLoadingImg.objectUrl); } catch (_e) {}
            }
            core.setPendingMedia(null);
            core.setPendingLoadingImg(null);
            clearOverrides();
            Object.assign(DISK_CFG, res.config);
            const nextState = Object.assign({}, res.config);
            core.setState(nextState);
            applyLiveCss(nextState, true);
            saveBtn.textContent = 'Đã lưu ✓';
            showStatus('Đã lưu cấu hình vĩnh viễn! Mở lại app hay Ctrl+R đều giữ nguyên.');
            renderPanelBody();
            setTimeout(() => {
                const b = document.getElementById('agw-save-btn');
                if (b) {
                    b.textContent = 'Lưu';
                    b.disabled = false;
                }
            }, 1400);
        } catch (err) {
            showStatus(`Lỗi lưu: ${err && err.message ? err.message : err}`, true);
            saveBtn.textContent = oldLabel;
            saveBtn.disabled = false;
        }
    }

    function syncPanelTheme() {
        const panel = document.getElementById(PANEL_ID);
        const header = document.getElementById('agw-momo-header');
        const skinBtn = document.getElementById('agw-skin-btn');
        const btn = document.getElementById(BTN_ID);
        const pal = getMomoPalette(isStudioLight());
        if (btn) {
            const expanded = btn.getAttribute('aria-expanded') === 'true';
            btn.style.color = isLightMode() ? '#263448' : '#e2e8f0';
            btn.style.background = expanded ? 'rgba(251, 151, 168, 0.26)' : 'transparent';
        }
        if (panel) {
            panel.style.background = pal.panelBg;
            panel.style.color = pal.panelText;
            panel.style.borderColor = pal.panelBorder;
        }
        if (header) {
            header.style.background = pal.headerBg;
        }
        if (skinBtn) {
            skinBtn.textContent = pal.light ? '🌙' : '☀';
            skinBtn.title = pal.light ? 'Chuyển sang MomoTalk nền tối' : 'Xem thử MomoTalk nền sáng gốc';
        }
    }

    function mkHeaderBtn(text, onClick, variant = 'ghost') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'agw-momo-hdr-btn';
        b.textContent = text;
        if (variant === 'save') {
            b.style.cssText = 'padding:4px 11px;border-radius:7px;border:none;background:#ffffff;color:#d6456b;cursor:pointer;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 2px 6px rgba(30,41,59,0.22);';
        } else if (variant === 'close') {
            b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:999px;border:1px solid rgba(255,255,255,0.42);background:rgba(35,48,68,0.20);color:#ffffff;cursor:pointer;font-size:11px;font-weight:700;flex-shrink:0;';
        } else {
            b.style.cssText = 'padding:4px 8px;border-radius:7px;border:1px solid rgba(255,255,255,0.38);background:rgba(35,48,68,0.20);color:#ffffff;cursor:pointer;font-size:11px;font-weight:600;white-space:nowrap;';
        }
        b.onclick = onClick;
        return b;
    }

    function mkTopBtn(text, onClick, primary = false) {
        const pal = getMomoPalette(isStudioLight());
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'agw-momo-btn';
        b.textContent = text;
        b.style.cssText = primary
            ? 'padding:5px 10px;border-radius:7px;border:1px solid #0e74d8;background:linear-gradient(180deg,#259bff 0%,#128afa 100%);color:#ffffff;cursor:pointer;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(18,138,250,0.28);'
            : `padding:5px 8px;border-radius:7px;border:1px solid ${pal.btnBorder};background:${pal.btnBg};color:${pal.btnText};cursor:pointer;font-size:11px;font-weight:600;white-space:nowrap;`;
        b.onclick = onClick;
        return b;
    }

    function mkAccordion(id, title, subtitle, buildContent) {
        const pal = getMomoPalette(isStudioLight());
        const isOpen = openSections.has(id);
        const wrap = document.createElement('div');
        wrap.dataset.agwSection = id;
        wrap.style.cssText = `flex:0 0 auto;flex-shrink:0;display:flex;flex-direction:column;border-radius:10px;border:1px solid ${isOpen ? pal.accentPink : pal.cardBorder};border-left:3.5px solid ${isOpen ? pal.accentPink : pal.accentCyan};background:${pal.cardBg};overflow:hidden;box-shadow:${pal.light ? '0 1px 3px rgba(15,23,42,0.06)' : '0 2px 8px rgba(2,6,23,0.22)'};`;

        const head = document.createElement('button');
        head.type = 'button';
        head.className = 'agw-momo-acc-head';
        head.style.cssText = 'flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:none;background:transparent;color:inherit;cursor:pointer;text-align:left;width:100%;box-sizing:border-box;';
        const left = document.createElement('div');
        left.style.cssText = 'display:flex;flex-direction:column;gap:1px;min-width:0;';
        const titleEl = document.createElement('span');
        titleEl.style.cssText = 'font-weight:700;font-size:11.5px;';
        titleEl.textContent = title;
        const subEl = document.createElement('span');
        subEl.style.cssText = `font-size:10px;opacity:${pal.subOpacity};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;
        subEl.textContent = subtitle;
        left.append(titleEl, subEl);
        const arrow = document.createElement('span');
        arrow.style.cssText = `display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:999px;font-size:11px;font-weight:700;flex-shrink:0;background:${isOpen ? 'rgba(251,151,168,0.22)' : 'rgba(148,163,184,0.14)'};color:${isOpen ? pal.accentPink : 'inherit'};`;
        arrow.textContent = isOpen ? '▾' : '▸';
        head.append(left, arrow);
        head.onclick = () => {
            if (openSections.has(id)) openSections.delete(id);
            else {
                openSections.add(id);
                justOpenedSection = id;
            }
            renderPanelBody();
        };
        wrap.appendChild(head);

        if (isOpen) {
            const inner = document.createElement('div');
            inner.style.cssText = `display:flex;flex-direction:column;gap:8px;padding:9px 10px 10px 10px;border-top:1px solid ${pal.cardDivider};`;
            buildContent(inner);
            wrap.appendChild(inner);
        }
        return wrap;
    }

    function presetCategoryOf(p) {
        if (p && p.category) return p.category;
        if (p && p.mode === 'video') return 'video';
        if (p && p.mode === 'image') return 'image';
        return 'minimal';
    }

    function isPresetSelected(state, p) {
        if (!p || state.mode !== p.mode) return false;
        if (p.mode === 'video') return Boolean(p.videoFile && state.videoFile === p.videoFile);
        if (p.mode === 'image') return Boolean(p.wallpaperFile && state.wallpaperFile === p.wallpaperFile);
        if (p.mode === 'solid') return Boolean(p.solidColor && state.solidColor === p.solidColor);
        if (p.mode === 'gradient') return Boolean(p.gradient && state.gradient === p.gradient);
        return false;
    }

    function buildPresetCard(key, p, state) {
        const pal = getMomoPalette(isStudioLight());
        const selected = isPresetSelected(state, p);
        const cat = presetCategoryOf(p);
        const name = p.name || key;

        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'agw-momo-card';
        card.style.cssText = `position:relative;display:block;height:78px;min-height:78px;width:100%;padding:0;border-radius:10px;overflow:hidden;border:${selected ? '2px solid #FB97A8' : `1.5px solid ${pal.cardBorder}`};box-shadow:${selected ? '0 0 0 1px rgba(251,151,168,0.42),0 4px 12px rgba(251,151,168,0.22)' : 'none'};background:#111827;color:#f8fafc;cursor:pointer;text-align:left;box-sizing:border-box;`;

        const preview = document.createElement('div');
        preview.style.cssText = 'position:relative;height:100%;width:100%;overflow:hidden;background:linear-gradient(135deg,#0f172a,#1e293b);';

        if (p.thumb) {
            const img = document.createElement('img');
            img.alt = '';
            img.decoding = 'async';
            img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;pointer-events:none;';
            preview.appendChild(img);
            loadThumbUrl(p.thumb).then((url) => {
                if (!url || !img.isConnected) return;
                img.src = url;
                img.style.opacity = '1';
            });
        } else {
            preview.style.background = p.mode === 'solid' ? (p.solidColor || '#000') : (p.gradient || '#0f172a');
        }

        const scrim = document.createElement('div');
        scrim.style.cssText = 'position:absolute;inset:0;background:linear-gradient(180deg,rgba(15,23,42,0.10) 0%,rgba(15,23,42,0.82) 100%);pointer-events:none;';
        preview.appendChild(scrim);

        const badge = document.createElement('span');
        const badgeStyle = p.missingAsset
            ? 'background:rgba(30,41,59,0.88);color:#fda4af;border:1px solid rgba(251,151,168,0.5);'
            : cat === 'video'
                ? 'background:rgba(18,138,250,0.90);color:#ffffff;'
                : cat === 'image'
                    ? 'background:rgba(251,151,168,0.92);color:#ffffff;'
                    : 'background:rgba(51,65,85,0.86);color:#f8fafc;';
        badge.style.cssText = `position:absolute;top:6px;left:6px;padding:1.5px 7px;border-radius:999px;font-size:9px;font-weight:800;letter-spacing:0.35px;${badgeStyle}`;
        badge.textContent = p.missingAsset ? '⬇ PACK' : cat === 'video' ? '▶ LIVE' : cat === 'image' ? 'ẢNH' : 'TỐI GIẢN';
        if (p.missingAsset) {
            card.title = 'Tải gói tùy chọn ba-video-pack.zip từ GitHub Releases rồi giải nén vào assets/presets/';
        }
        preview.appendChild(badge);

        if (selected) {
            const check = document.createElement('span');
            check.style.cssText = 'position:absolute;top:6px;right:6px;width:19px;height:19px;border-radius:999px;background:#FB97A8;color:#ffffff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);';
            check.textContent = '✓';
            preview.appendChild(check);
        }

        const caption = document.createElement('div');
        caption.style.cssText = 'position:absolute;left:8px;right:8px;bottom:5px;font-size:11px;font-weight:700;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.92);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        caption.textContent = String(name);
        preview.appendChild(caption);

        card.appendChild(preview);
        card.onclick = () => applyPresetByKey(key);
        return card;
    }

    function renderPanelBody() {
        const body = document.getElementById('agw-panel-body');
        const pauseBtn = document.getElementById('agw-pause-btn');
        const modePill = document.getElementById('agw-mode-pill');
        if (!body) return;
        const state = core.getState();
        const pal = getMomoPalette(isStudioLight());

        if (pauseBtn) {
            pauseBtn.style.display = state.mode === 'video' ? 'inline-block' : 'none';
            pauseBtn.textContent = state.videoPaused ? 'Play' : 'Pause';
        }
        if (modePill) {
            const modeLabel = state.mode === 'video' ? 'Video' : state.mode === 'image' ? 'Ảnh tĩnh' : state.mode === 'none' ? 'Off' : 'Tối giản';
            modePill.textContent = modeLabel;
        }

        const prevBodyScroll = body.scrollTop;
        const prevGridEl = document.getElementById('agw-preset-grid');
        const prevGridScroll = prevGridEl ? prevGridEl.scrollTop : 0;

        body.innerHTML = '';

        // Block-contained vertical flow so Chromium never compresses children inside the scrollport
        const flow = document.createElement('div');
        flow.id = 'agw-panel-flow';
        flow.style.cssText = 'display:flex;flex-direction:column;gap:8px;height:auto;width:100%;box-sizing:border-box;';

        // Hidden file input fallback for custom uploads
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*,video/mp4,video/webm,video/quicktime,.mkv,.m4v';
        fileInput.style.display = 'none';
        fileInput.onchange = () => {
            const f = fileInput.files && fileInput.files[0];
            if (f) handleFilePicked(f);
            fileInput.value = '';
        };
        flow.appendChild(fileInput);

        // 1. Unified Gallery Header: Search + Shuffle + Add Custom Image/Video
        const allEntries = Object.entries(PRESETS);
        const videoCount = allEntries.filter(([, p]) => presetCategoryOf(p) === 'video').length;
        const imageCount = allEntries.filter(([, p]) => presetCategoryOf(p) === 'image').length;
        const minimalCount = allEntries.filter(([, p]) => presetCategoryOf(p) === 'minimal').length;
        const savedCount = Array.isArray(state.savedItems) ? state.savedItems.length : 0;

        const actionRow = document.createElement('div');
        actionRow.style.cssText = 'flex:0 0 auto;flex-shrink:0;display:flex;gap:5px;align-items:center;';
        const searchIn = document.createElement('input');
        searchIn.id = 'agw-search-input';
        searchIn.type = 'text';
        searchIn.placeholder = `Tìm trong ${allEntries.length} nền có sẵn...`;
        searchIn.value = searchQuery;
        searchIn.style.cssText = `flex:1;min-width:0;padding:5.5px 10px;border-radius:8px;border:1px solid ${pal.inputBorder};background:${pal.inputBg};color:inherit;font-size:11px;outline:none;`;
        searchIn.oninput = () => {
            searchQuery = searchIn.value;
            renderPanelBody();
            const ref = document.getElementById('agw-search-input');
            if (ref) { ref.focus(); ref.setSelectionRange(searchQuery.length, searchQuery.length); }
        };
        const shuffleBtn = mkTopBtn('Ngẫu nhiên', () => {
            const avail = Object.keys(PRESETS).filter((k) => PRESETS[k] && !PRESETS[k].missingAsset);
            const keys = avail.length ? avail : Object.keys(PRESETS);
            if (!keys.length) return;
            applyPresetByKey(keys[Math.floor(Math.random() * keys.length)]);
        });
        const uploadBtn = mkTopBtn('+ Ảnh / Video', () => {
            fileInput.accept = 'image/*,video/mp4,video/webm,video/quicktime,.mkv,.m4v';
            handleNativePick('wallpaper', fileInput);
        }, true);
        actionRow.append(searchIn, shuffleBtn, uploadBtn);
        flow.appendChild(actionRow);

        // 2. Category Filter Pills
        const filterRow = document.createElement('div');
        filterRow.style.cssText = `flex:0 0 auto;flex-shrink:0;display:grid;grid-template-columns:repeat(5,1fr);gap:3px;padding:3px;border-radius:9px;background:${pal.trayBg};`;
        const filterDefs = [
            ['all', `Tất cả (${allEntries.length})`],
            ['video', `Video (${videoCount})`],
            ['image', `Ảnh (${imageCount})`],
            ['minimal', `Nhẹ (${minimalCount})`],
            ['saved', `Của bạn (${savedCount})`]
        ];
        for (const [cat, lbl] of filterDefs) {
            const fb = document.createElement('button');
            fb.type = 'button';
            fb.textContent = lbl;
            const on = filterCategory === cat;
            fb.style.cssText = `padding:4.5px 2px;border-radius:6px;border:1px solid ${on ? pal.pillActiveBorder : 'transparent'};cursor:pointer;font-size:10px;background:${on ? pal.pillActiveBg : 'transparent'};color:${on ? pal.pillActiveText : 'inherit'};font-weight:${on ? '700' : '600'};white-space:nowrap;`;
            fb.onclick = () => { filterCategory = cat; renderPanelBody(); };
            filterRow.appendChild(fb);
        }
        flow.appendChild(filterRow);

        // 3. Visual Preset / Saved Media Grid (self-contained scroll area, never squashed by flex siblings)
        const grid = document.createElement('div');
        grid.id = 'agw-preset-grid';
        grid.style.cssText = 'flex:0 0 auto;flex-shrink:0;display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:78px;align-content:start;gap:7px;max-height:252px;overflow-y:auto;padding-right:3px;box-sizing:border-box;';

        const q = searchQuery.trim().toLowerCase();
        if (filterCategory === 'saved') {
            const items = Array.isArray(state.savedItems) ? state.savedItems : [];
            if (!items.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'grid-column:1/-1;padding:16px;text-align:center;opacity:0.72;font-size:11px;';
                empty.textContent = 'Chưa có ảnh/video riêng nào. Bấm "+ Ảnh / Video" ở trên rồi bấm "Lưu".';
                grid.appendChild(empty);
            } else {
                for (const item of items) {
                    const labelStr = String(item.label || item.file || '');
                    if (q && !labelStr.toLowerCase().includes(q)) continue;
                    const isActive = (item.type === 'video' && state.mode === 'video' && state.videoFile === item.file)
                        || (item.type === 'image' && state.mode === 'image' && state.wallpaperFile === item.file);
                    const card = document.createElement('button');
                    card.type = 'button';
                    card.className = 'agw-momo-card';
                    card.style.cssText = `position:relative;display:block;height:78px;min-height:78px;width:100%;padding:0;border-radius:10px;overflow:hidden;border:${isActive ? '2px solid #FB97A8' : `1.5px solid ${pal.cardBorder}`};box-shadow:${isActive ? '0 0 0 1px rgba(251,151,168,0.42),0 4px 12px rgba(251,151,168,0.22)' : 'none'};background:#111827;color:#f8fafc;cursor:pointer;text-align:left;box-sizing:border-box;`;
                    const preview = document.createElement('div');
                    preview.style.cssText = 'position:relative;height:100%;width:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#1e293b,#0f172a);overflow:hidden;';
                    if (item.type === 'image') {
                        const img = document.createElement('img');
                        img.alt = '';
                        img.decoding = 'async';
                        img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 180ms ease;pointer-events:none;';
                        preview.appendChild(img);
                        loadThumbUrl(item.file).then((url) => {
                            if (!url || !img.isConnected) return;
                            img.src = url;
                            img.style.opacity = '1';
                        });
                    } else {
                        const vidIcon = document.createElement('span');
                        vidIcon.style.cssText = 'font-size:11px;font-weight:700;opacity:0.85;';
                        vidIcon.textContent = `▶ VIDEO ${item.durationSec ? formatDuration(item.durationSec) : ''}`.trim();
                        preview.appendChild(vidIcon);
                    }
                    const scrim = document.createElement('div');
                    scrim.style.cssText = 'position:absolute;inset:0;background:linear-gradient(180deg,rgba(2,6,23,0.10) 0%,rgba(2,6,23,0.82) 100%);pointer-events:none;';
                    preview.appendChild(scrim);
                    const labelEl = document.createElement('div');
                    labelEl.style.cssText = 'position:absolute;left:7px;right:7px;bottom:5px;font-size:11px;font-weight:600;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
                    labelEl.textContent = labelStr;
                    preview.appendChild(labelEl);
                    card.appendChild(preview);
                    card.onclick = () => {
                        core.setPendingMedia(null);
                        if (item.type === 'video') {
                            updateState({ mode: 'video', videoFile: item.file, videoPaused: false, customDataUri: null }, true);
                        } else {
                            updateState({ mode: 'image', wallpaperFile: item.file, customDataUri: null }, true);
                        }
                    };
                    grid.appendChild(card);
                }
            }
        } else {
            let shown = 0;
            for (const [key, p] of allEntries) {
                const cat = presetCategoryOf(p);
                if (filterCategory !== 'all' && cat !== filterCategory) continue;
                const name = p.name || key;
                if (q && !name.toLowerCase().includes(q) && !key.toLowerCase().includes(q)) continue;
                grid.appendChild(buildPresetCard(key, p, state));
                shown++;
            }
            if (shown === 0) {
                const empty = document.createElement('div');
                empty.style.cssText = 'grid-column:1/-1;padding:16px;text-align:center;opacity:0.7;font-size:11px;';
                empty.textContent = 'Không tìm thấy nền nào khớp từ khóa.';
                grid.appendChild(empty);
            }
        }
        flow.appendChild(grid);

        const mkSel = (key, opts, def) => {
            const sel = document.createElement('select');
            sel.style.cssText = `padding:4.5px 7px;border-radius:7px;border:1px solid ${pal.inputBorder};background:${pal.inputBg};color:inherit;font-size:11px;`;
            for (const [v, t] of opts) {
                const o = document.createElement('option');
                o.value = v; o.textContent = t;
                o.style.background = pal.optBg; o.style.color = pal.optText;
                sel.appendChild(o);
            }
            sel.value = state[key] || def;
            sel.onchange = () => updateState({ [key]: sel.value }, true);
            return sel;
        };

        // 4. Accordion 1 — Readability, Font & Opacity Sliders
        flow.appendChild(mkAccordion(
            'readability',
            'Chữ, Phông & Độ tối nền',
            `Tối ${Math.round((state.dimDark ?? 0.52) * 100)}% · Rõ chữ: ${state.textContrast || 'high'} · Phông: ${state.fontFamily || 'blue-archive'}`,
            (inner) => {
                const presetRow = document.createElement('div');
                presetRow.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;';
                const readabilityPresets = [
                    { id: 'off',    label: 'Gốc',     patch: { textContrast: 'off',    textShadow: 0,    chatScrim: 0,    textWeight: 'normal' } },
                    { id: 'medium', label: 'Rõ vừa',  patch: { textContrast: 'medium', textShadow: 0.45, chatScrim: 0,    textWeight: 'normal' } },
                    { id: 'high',   label: 'Rõ cao',  patch: { textContrast: 'high',   textShadow: 0.78, chatScrim: 0.20, textWeight: 'normal' } },
                    { id: 'max',    label: 'Siêu rõ', patch: { textContrast: 'max',    textShadow: 1,    chatScrim: 0.34, textWeight: 'medium' } }
                ];
                const curContrast = state.textContrast || 'high';
                for (const rp of readabilityPresets) {
                    const b = mkTopBtn(rp.label, () => updateState(rp.patch, true), curContrast === rp.id);
                    b.style.padding = '4px 4px';
                    presetRow.appendChild(b);
                }
                inner.appendChild(presetRow);

                const fontRow = document.createElement('div');
                fontRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
                const fontSel = mkSel('fontFamily', [
                    ['blue-archive', 'Phông: Blue Archive (Noto Sans)'],
                    ['blue-archive-tech', 'Phông: Blue Archive Title (Exo 2)'],
                    ['segoe-ui', 'Phông: Segoe UI'],
                    ['default', 'Phông: Mặc định Antigravity']
                ], 'blue-archive');
                fontSel.style.flex = '1';
                const boldLbl = document.createElement('label');
                boldLbl.style.cssText = 'display:inline-flex;align-items:center;gap:4px;font-size:11px;cursor:pointer;white-space:nowrap;';
                const boldCb = document.createElement('input');
                boldCb.type = 'checkbox';
                boldCb.checked = state.textWeight === 'medium';
                boldCb.onchange = () => updateState({ textWeight: boldCb.checked ? 'medium' : 'normal' }, true);
                boldLbl.append(boldCb, document.createTextNode('Đậm hơn'));
                fontRow.append(fontSel, boldLbl);
                inner.appendChild(fontRow);

                const allSliders = [
                    { key: 'dimDark',            label: 'Tối nền (Dim)',   min: 0,   max: 0.90, step: 0.02, def: 0.52 },
                    { key: 'textShadow',         label: 'Bóng chữ',        min: 0,   max: 1.00, step: 0.05, def: 0.75 },
                    { key: 'chatScrim',          label: 'Nền đọc chat',    min: 0,   max: 0.75, step: 0.02, def: 0 },
                    { key: 'sidebarOpacityDark', label: 'Độ đục Sidebar',  min: 0,   max: 0.95, step: 0.02, def: 0.48 },
                    { key: 'surfaceOpacityDark', label: 'Độ đục Khung',    min: 0.1, max: 0.95, step: 0.02, def: 0.72 }
                ];
                for (const s of allSliders) {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:11px;';
                    const lbl = document.createElement('span');
                    lbl.style.cssText = 'width:106px;opacity:0.9;flex-shrink:0;';
                    lbl.textContent = s.label;
                    const range = document.createElement('input');
                    range.type = 'range';
                    range.min = String(s.min);
                    range.max = String(s.max);
                    range.step = String(s.step);
                    const cur = Number(state[s.key] ?? s.def);
                    range.value = String(cur);
                    range.style.cssText = 'flex:1;cursor:pointer;accent-color:#FB97A8;';
                    const valEl = document.createElement('span');
                    valEl.style.cssText = 'width:34px;text-align:right;font-variant-numeric:tabular-nums;';
                    valEl.textContent = `${Math.round(cur * 100)}%`;
                    range.oninput = () => {
                        const v = Number(range.value);
                        valEl.textContent = `${Math.round(v * 100)}%`;
                        const patch = { [s.key]: v };
                        if (s.key === 'dimDark') patch.dimLight = Math.min(0.95, Number((v + 0.18).toFixed(2)));
                        if (s.key === 'sidebarOpacityDark') patch.sidebarOpacityLight = Math.min(0.95, Number((v + 0.16).toFixed(2)));
                        if (s.key === 'surfaceOpacityDark') patch.surfaceOpacityLight = Math.min(0.95, Number((v + 0.10).toFixed(2)));
                        const next = Object.assign(loadOverrides(), patch);
                        saveOverrides(next);
                        const nextSt = Object.assign({}, DISK_CFG, next);
                        core.setState(nextSt);
                        applyLiveCss(nextSt, true);
                    };
                    row.append(lbl, range, valEl);
                    inner.appendChild(row);
                }
            }
        ));

        // 5. Accordion 2 — Chat Bubble, Composer & Layout
        flow.appendChild(mkAccordion(
            'style',
            'Khung Chat, Bubble & Bố cục',
            `Fit: ${state.fit || 'cover'} · Bubble: ${state.bubbleStyle || 'default'} · Composer: ${state.composerStyle || 'default'}`,
            (inner) => {
                const optRow = document.createElement('div');
                optRow.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;';
                const fitSel = mkSel('fit', [['cover', 'Fit: Cover'], ['contain', 'Fit: Contain'], ['100% 100%', 'Fit: Stretch']], 'cover');
                const posSel = mkSel('position', [['center', 'Pos: Center'], ['top', 'Pos: Top'], ['bottom', 'Pos: Bottom']], 'center');
                const colorIn = document.createElement('input');
                colorIn.type = 'color';
                colorIn.value = state.accent || '#60a5fa';
                colorIn.title = 'Accent Color';
                colorIn.style.cssText = 'width:24px;height:22px;border:none;background:transparent;cursor:pointer;padding:0;';
                colorIn.oninput = () => updateState({ accent: colorIn.value }, true);

                const motionLbl = document.createElement('label');
                motionLbl.style.cssText = 'display:inline-flex;align-items:center;gap:4px;font-size:11px;cursor:pointer;margin-left:auto;';
                const motionCb = document.createElement('input');
                motionCb.type = 'checkbox';
                motionCb.checked = Boolean(state.disableAnimations);
                motionCb.onchange = () => updateState({ disableAnimations: motionCb.checked }, true);
                motionLbl.append(motionCb, document.createTextNode('Tắt motion UI'));
                optRow.append(fitSel, posSel, colorIn, motionLbl);
                inner.appendChild(optRow);

                const bLbl = document.createElement('div');
                bLbl.style.cssText = 'font-weight:600;font-size:11px;opacity:0.85;';
                bLbl.textContent = 'User Chat Bubble';
                inner.appendChild(bLbl);
                const bubbleGrid = document.createElement('div');
                bubbleGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;';
                const bubbleDefs = [
                    ['default', 'Default Clean', 'border:1px solid rgba(148,163,184,0.28);'],
                    ['indigo-glow', 'Indigo Live', 'border:1px solid rgba(167,139,250,0.65);box-shadow:0 0 10px rgba(139,92,246,0.22);'],
                    ['cyan-frost', 'Cyan Frost', 'border:1px solid rgba(56,189,248,0.65);box-shadow:0 0 10px rgba(56,189,248,0.22);'],
                    ['amber-cosmic', 'Amber Cosmic', 'border:1px solid rgba(245,158,11,0.65);box-shadow:0 0 10px rgba(245,158,11,0.22);']
                ];
                for (const [id, title, previewStyle] of bubbleDefs) {
                    const on = (state.bubbleStyle || 'default') === id;
                    const c = document.createElement('button');
                    c.type = 'button';
                    c.style.cssText = `display:flex;flex-direction:column;gap:5px;padding:7px;border-radius:8px;border:1.5px solid ${on ? '#FB97A8' : pal.cardBorder};background:${pal.trayBg};color:inherit;cursor:pointer;text-align:left;`;
                    c.innerHTML = `<div style="padding:4px 8px;border-radius:7px;font-size:10px;background:rgba(15,23,42,0.72);color:#f8fafc;${previewStyle}">Hello ✨</div><div style="display:flex;justify-content:space-between;font-size:10.5px;font-weight:600;"><span>${title}</span><span style="color:#FB97A8;">${on ? '✓' : ''}</span></div>`;
                    c.onclick = () => updateState({ bubbleStyle: id }, true);
                    bubbleGrid.appendChild(c);
                }
                inner.appendChild(bubbleGrid);

                const cLbl = document.createElement('div');
                cLbl.style.cssText = 'font-weight:600;font-size:11px;opacity:0.85;';
                cLbl.textContent = 'Composer Style';
                inner.appendChild(cLbl);
                const compGrid = document.createElement('div');
                compGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;';
                const compDefs = [
                    ['default', 'Minimal Clean', 'border:1px solid rgba(148,163,184,0.28);background:rgba(15,23,42,0.55);'],
                    ['translucent', 'Translucent Glass', 'border:1px solid rgba(255,255,255,0.24);background:rgba(15,23,42,0.26);'],
                    ['accent-frame', 'Accent Frame', 'border:1px solid rgba(96,165,250,0.65);background:rgba(15,23,42,0.55);'],
                    ['amber-double', 'Amber Double Border', 'border:1px solid rgba(245,158,11,0.72);outline:1px solid rgba(245,158,11,0.3);outline-offset:2px;background:rgba(15,23,42,0.55);']
                ];
                for (const [id, title, previewStyle] of compDefs) {
                    const on = (state.composerStyle || 'default') === id;
                    const c = document.createElement('button');
                    c.type = 'button';
                    c.style.cssText = `display:flex;flex-direction:column;gap:5px;padding:7px;border-radius:8px;border:1.5px solid ${on ? '#FB97A8' : pal.cardBorder};background:${pal.trayBg};color:inherit;cursor:pointer;text-align:left;`;
                    c.innerHTML = `<div style="padding:4px 8px;border-radius:6px;font-size:10px;color:#f8fafc;display:flex;justify-content:space-between;${previewStyle}"><span>Ask anything...</span><span style="color:#60a5fa;">Send →</span></div><div style="display:flex;justify-content:space-between;font-size:10.5px;font-weight:600;"><span>${title}</span><span style="color:#FB97A8;">${on ? '✓' : ''}</span></div>`;
                    c.onclick = () => updateState({ composerStyle: id }, true);
                    compGrid.appendChild(c);
                }
                inner.appendChild(compGrid);
            }
        ));

        // 6. Accordion 3 — Boot Loading Screen
        flow.appendChild(mkAccordion(
            'loading',
            'Màn hình khởi động (Boot Splash)',
            `${state.loadingEnabled === true ? 'Đang bật' : 'Đang tắt'} · ${state.loadingPressToStart === true ? 'Chờ bấm Bắt đầu' : 'Tự vào thẳng'}`,
            (inner) => {
                const toggleRow = document.createElement('div');
                toggleRow.style.cssText = 'display:flex;align-items:center;gap:14px;flex-wrap:wrap;';
                const enableLoadLbl = document.createElement('label');
                enableLoadLbl.style.cssText = 'display:inline-flex;align-items:center;gap:5px;font-size:11px;cursor:pointer;';
                const enableLoadCb = document.createElement('input');
                enableLoadCb.type = 'checkbox';
                enableLoadCb.checked = state.loadingEnabled === true;
                enableLoadCb.onchange = () => updateState({ loadingEnabled: enableLoadCb.checked }, true);
                enableLoadLbl.append(enableLoadCb, document.createTextNode('Bật màn hình khởi động'));

                const pressStartLbl = document.createElement('label');
                pressStartLbl.style.cssText = 'display:inline-flex;align-items:center;gap:5px;font-size:11px;cursor:pointer;';
                const pressStartCb = document.createElement('input');
                pressStartCb.type = 'checkbox';
                pressStartCb.checked = state.loadingPressToStart === true;
                pressStartCb.onchange = () => updateState({ loadingPressToStart: pressStartCb.checked }, true);
                pressStartLbl.append(pressStartCb, document.createTextNode('Hiện nút Bắt đầu'));
                toggleRow.append(enableLoadLbl, pressStartLbl);
                inner.appendChild(toggleRow);

                const loadStyleRow = document.createElement('div');
                loadStyleRow.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:6px;';
                for (const [sid, slabel] of [['astral', 'Astral Cyan'], ['monolith', 'Monolith Silver'], ['solar', 'Solar Gold'], ['violet', 'Void Violet']]) {
                    const b = mkTopBtn(slabel, () => updateState({ loadingStyle: sid }, true), (state.loadingStyle || 'astral') === sid);
                    loadStyleRow.appendChild(b);
                }
                inner.appendChild(loadStyleRow);

                const loadRow2 = document.createElement('div');
                loadRow2.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;';
                const loadImgInput = document.createElement('input');
                loadImgInput.type = 'file';
                loadImgInput.accept = 'image/*';
                loadImgInput.style.display = 'none';
                loadImgInput.onchange = () => {
                    const f = loadImgInput.files && loadImgInput.files[0];
                    if (!f) return;
                    const objUrl = URL.createObjectURL(f);
                    const prevLoad = core.getPendingLoadingImg();
                    if (prevLoad && prevLoad.objectUrl) {
                        try { URL.revokeObjectURL(prevLoad.objectUrl); } catch (_e) {}
                    }
                    core.setPendingLoadingImg({ file: f, objectUrl: objUrl, name: f.name });
                    showStatus(`Đã chọn ảnh Loading "${f.name}". Bấm "Lưu" để lưu vĩnh viễn.`);
                    updateState({ customLoadingDataUri: objUrl }, true);
                    loadImgInput.value = '';
                };
                const pickLoadImgBtn = mkTopBtn('Chọn ảnh Loading riêng...', () => handleNativePick('loading', loadImgInput));
                const clearLoadImgBtn = mkTopBtn('Dùng chung nền chính', () => {
                    core.setPendingLoadingImg(null);
                    updateState({ loadingImageFile: null, customLoadingDataUri: null }, true);
                });
                loadRow2.append(loadImgInput, pickLoadImgBtn, clearLoadImgBtn);
                inner.appendChild(loadRow2);

                const loadTextRow = document.createElement('div');
                loadTextRow.style.cssText = 'display:flex;gap:6px;align-items:center;';
                const loadTextIn = document.createElement('input');
                loadTextIn.type = 'text';
                loadTextIn.placeholder = 'SYNCHRONIZING WORKSPACE';
                loadTextIn.value = state.loadingText || 'SYNCHRONIZING WORKSPACE';
                loadTextIn.style.cssText = `flex:1;padding:5.5px 9px;border-radius:7px;border:1px solid ${pal.inputBorder};background:${pal.inputBg};color:inherit;font-size:11px;outline:none;`;
                loadTextIn.onchange = () => updateState({ loadingText: loadTextIn.value.trim() || 'SYNCHRONIZING WORKSPACE' }, true);
                const previewLoadBtn = mkTopBtn('Xem thử', () => {
                    togglePanel(false);
                    showBootSplash(core.getState(), Promise.resolve(), true);
                }, true);
                loadTextRow.append(loadTextIn, previewLoadBtn);
                inner.appendChild(loadTextRow);
            }
        ));

        // 7. Accordion 4 — Export / Import / Reset
        flow.appendChild(mkAccordion(
            'backup',
            'Sao lưu & Khôi phục (JSON)',
            'Xuất/nhập cấu hình chia sẻ hoặc đặt lại về bản đã lưu',
            (inner) => {
                const jsonRow = document.createElement('div');
                jsonRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';
                const importInput = document.createElement('input');
                importInput.type = 'file';
                importInput.accept = '.json,application/json';
                importInput.style.display = 'none';
                importInput.onchange = () => {
                    const f = importInput.files && importInput.files[0];
                    if (!f) return;
                    const r = new FileReader();
                    r.onload = () => {
                        try {
                            const parsed = sanitizeImportedConfig(JSON.parse(String(r.result || '{}')));
                            updateState(parsed, true);
                            showStatus('Đã import cấu hình JSON! Bấm "Lưu" để ghi xuống đĩa.');
                        } catch (_e) {
                            showStatus('File JSON không hợp lệ.', true);
                        }
                    };
                    r.readAsText(f);
                    importInput.value = '';
                };
                jsonRow.append(
                    importInput,
                    mkTopBtn('Export JSON', () => {
                        const copy = Object.assign({}, core.getState());
                        delete copy.customDataUri;
                        delete copy.customLoadingDataUri;
                        const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url; a.download = 'antigravity-theme-config.json';
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }),
                    mkTopBtn('Import JSON', () => importInput.click()),
                    mkTopBtn('Reset về bản đã lưu', () => {
                        core.setPendingMedia(null);
                        clearOverrides();
                        const resetSt = Object.assign({}, DISK_CFG);
                        core.setState(resetSt);
                        applyLiveCss(resetSt, false);
                        showStatus('Đã reset về cấu hình đã lưu trên đĩa.');
                        renderPanelBody();
                    })
                );
                inner.appendChild(jsonRow);
            }
        ));

        body.appendChild(flow);
        body.scrollTop = prevBodyScroll;
        grid.scrollTop = prevGridScroll;

        if (justOpenedSection) {
            const openedEl = flow.querySelector(`[data-agw-section="${justOpenedSection}"]`);
            justOpenedSection = null;
            if (openedEl) {
                const bodyRect = body.getBoundingClientRect();
                const elRect = openedEl.getBoundingClientRect();
                if (elRect.bottom > bodyRect.bottom) {
                    body.scrollTop += Math.min(elRect.bottom - bodyRect.bottom + 8, Math.max(0, elRect.top - bodyRect.top));
                }
            }
        }
    }

    function ensurePanelBuilt() {
        ensureStudioStyles();
        let panel = document.getElementById(PANEL_ID);
        if (panel) return panel;

        const pal = getMomoPalette(isStudioLight());
        panel = document.createElement('div');
        panel.id = PANEL_ID;
        panel.style.cssText = `display:none;position:fixed;z-index:2147483640;width:450px;max-height:84vh;overflow:hidden;flex-direction:column;gap:0;padding:0;border-radius:14px;border:1.5px solid ${pal.panelBorder};background:${pal.panelBg};color:${pal.panelText};box-shadow:0 20px 48px rgba(4,7,15,0.64);font-size:12px;line-height:1.4;box-sizing:border-box;user-select:none;`;
        applyNoDrag(panel);
        panel.addEventListener('click', (e) => { e.stopPropagation(); });
        panel.addEventListener('mousedown', (e) => { e.stopPropagation(); });

        const topBar = document.createElement('div');
        topBar.id = 'agw-momo-header';
        topBar.style.cssText = `flex-shrink:0;display:flex;align-items:center;gap:6px;padding:9px 12px;background:${pal.headerBg};color:#ffffff;`;
        const titleWrap = document.createElement('div');
        titleWrap.style.cssText = 'display:flex;align-items:center;gap:7px;margin-right:auto;min-width:0;';
        titleWrap.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;" aria-hidden="true"><path d="M5.6 4.2h12.8A3.6 3.6 0 0 1 22 7.8v6.2a3.6 3.6 0 0 1-3.6 3.6h-6.2l-4.9 3.6c-.45.33-1.1.01-1.1-.55v-3.05H5.6A3.6 3.6 0 0 1 2 14V7.8a3.6 3.6 0 0 1 3.6-3.6Z" fill="#FFFFFF"/><path d="M12 14.3l-2.6-2.38a1.72 1.72 0 0 1 2.43-2.43l.17.19.17-.19a1.72 1.72 0 0 1 2.43 2.43L12 14.3Z" fill="#F47E96"/></svg><span style="font-family:\'AGW Blue Archive Display\',\'Exo 2\',\'AGW Blue Archive\',\'Noto Sans\',sans-serif;font-weight:800;font-size:14.5px;letter-spacing:0.02em;color:#ffffff;text-shadow:0 1px 2px rgba(30,41,59,0.18);">MomoTalk</span>';
        const modePill = document.createElement('span');
        modePill.id = 'agw-mode-pill';
        modePill.style.cssText = 'padding:1.5px 7px;border-radius:4px;transform:skewX(-10deg);font-size:9.5px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;background:rgba(35,48,68,0.26);color:#ffffff;border:1px solid rgba(255,255,255,0.34);';
        titleWrap.appendChild(modePill);

        const skinBtn = mkHeaderBtn(pal.light ? '🌙' : '☀', () => {
            studioSkinMode = isStudioLight() ? 'dark' : 'light';
            try { localStorage.setItem(SKIN_KEY, studioSkinMode); } catch (_e) {}
            syncPanelTheme();
            renderPanelBody();
        });
        skinBtn.id = 'agw-skin-btn';
        skinBtn.style.padding = '3px 7px';

        const pauseBtn = mkHeaderBtn('Pause', () => {
            const st = core.getState();
            updateState({ videoPaused: !st.videoPaused }, true);
        });
        pauseBtn.id = 'agw-pause-btn';
        pauseBtn.style.display = 'none';

        const offBtn = mkHeaderBtn('Off', () => {
            core.setPendingMedia(null);
            updateState({ mode: 'none' }, true);
            showStatus('Đã tắt nền. Bấm "Lưu" nếu muốn giữ trạng thái tắt khi mở lại app.');
        });

        const saveBtn = mkHeaderBtn('Lưu', () => handleSaveToDisk(saveBtn), 'save');
        saveBtn.id = 'agw-save-btn';

        const closeBtn = mkHeaderBtn('✕', () => togglePanel(false), 'close');

        topBar.append(titleWrap, skinBtn, pauseBtn, offBtn, saveBtn, closeBtn);
        panel.appendChild(topBar);

        const accentLine = document.createElement('div');
        accentLine.style.cssText = 'flex-shrink:0;height:2px;width:100%;background:linear-gradient(90deg,#FB97A8 0%,#128AFA 55%,rgba(18,138,250,0.18) 100%);';
        panel.appendChild(accentLine);

        const banner = document.createElement('div');
        banner.id = 'agw-status-banner';
        banner.style.cssText = `flex-shrink:0;display:${statusBanner ? 'block' : 'none'};margin:8px 12px 0 12px;padding:6px 9px;border-radius:8px;border:1px solid rgba(34,197,94,0.45);font-size:11px;`;
        if (statusBanner) banner.textContent = statusBanner.msg;
        panel.appendChild(banner);

        const body = document.createElement('div');
        body.id = 'agw-panel-body';
        body.style.cssText = 'flex:1 1 auto;min-height:0;display:block;overflow-y:auto;overflow-x:hidden;padding:10px 10px 12px 12px;box-sizing:border-box;';
        panel.appendChild(body);

        document.body.appendChild(panel);
        return panel;
    }

    function togglePanel(forceOpen) {
        const panel = ensurePanelBuilt();
        const btn = document.getElementById(BTN_ID);
        if (!panel || !btn) return;
        const willOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.style.display === 'none';
        if (willOpen) {
            const rect = btn.getBoundingClientRect();
            const width = Math.min(460, Math.max(340, window.innerWidth - 24));
            const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
            const top = Math.round(rect.bottom + 8);
            panel.style.top = `${top}px`;
            panel.style.left = `${Math.round(left)}px`;
            panel.style.width = `${width}px`;
            panel.style.maxHeight = `${Math.max(260, window.innerHeight - top - 16)}px`;
            panel.style.display = 'flex';
            btn.setAttribute('aria-expanded', 'true');
            syncPanelTheme();
            renderPanelBody();
        } else {
            panel.style.display = 'none';
            btn.setAttribute('aria-expanded', 'false');
            syncPanelTheme();
        }
    }

    document.addEventListener('click', (e) => {
        const panel = document.getElementById(PANEL_ID);
        const btn = document.getElementById(BTN_ID);
        if (!panel || panel.style.display === 'none') return;
        const p = typeof e.composedPath === 'function' ? e.composedPath() : [];
        if (p.includes(panel) || p.includes(btn) || panel.contains(e.target) || (btn && btn.contains(e.target))) {
            return;
        }
        togglePanel(false);
    });

    window.__AGW_STUDIO_TOGGLE__ = togglePanel;
    window.__AGW_STUDIO_SYNC_THEME__ = syncPanelTheme;
})();
