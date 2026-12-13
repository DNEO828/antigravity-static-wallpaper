/* === Antigravity Static Wallpaper Hook v3 === */
try {
    const _agwPath = require('path');
    const _agwFs = require('fs');
    const _agwCrypto = require('crypto');
    const _agwDirs = [];
    const _agwPushDir = (base) => {
        if (typeof base !== 'string' || !_agwPath.isAbsolute(base)) return;
        const dir = _agwPath.join(base, 'custom-theme');
        if (!_agwDirs.includes(dir)) _agwDirs.push(dir);
    };
    try {
        if (typeof electron_1 !== 'undefined' && electron_1.app && typeof electron_1.app.getPath === 'function') {
            _agwPushDir(electron_1.app.getPath('userData'));
        }
    } catch (_e) {}
    const _agwHome = process.env.HOME || '';
    const _agwAppData = process.env.APPDATA || '';
    if (process.platform === 'win32' && _agwPath.isAbsolute(_agwAppData)) {
        _agwPushDir(_agwPath.join(_agwAppData, 'Antigravity'));
        _agwPushDir(_agwPath.join(_agwAppData, 'antigravity'));
    } else if (process.platform === 'darwin' && _agwPath.isAbsolute(_agwHome)) {
        _agwPushDir(_agwPath.join(_agwHome, 'Library', 'Application Support', 'Antigravity'));
    } else if (_agwPath.isAbsolute(_agwHome)) {
        _agwPushDir(_agwPath.join(_agwHome, '.config', 'Antigravity'));
    }

    const _agwResolveThemeDir = () => {
        for (const dir of _agwDirs) {
            if (_agwFs.existsSync(_agwPath.join(dir, 'engine', 'css-builder.js')) || _agwFs.existsSync(_agwPath.join(dir, 'current.css')) || _agwFs.existsSync(_agwPath.join(dir, 'current.js'))) {
                return dir;
            }
        }
        return _agwDirs[0] || null;
    };

    const _agwCache = Object.create(null);
    const _agwReadFile = (fileName) => {
        for (const dir of _agwDirs) {
            try {
                const file = _agwPath.join(dir, fileName);
                const st = _agwFs.statSync(file);
                const prev = _agwCache[fileName];
                if (prev && prev.file === file && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
                    return prev.content;
                }
                const content = _agwFs.readFileSync(file, 'utf8');
                _agwCache[fileName] = { file, mtimeMs: st.mtimeMs, size: st.size, content };
                return content;
            } catch (_e) {}
        }
        delete _agwCache[fileName];
        return '';
    };

    // Track trusted Antigravity Hub webContents so subframes, embedded browsers, or other webviews cannot invoke IPC
    const _agwTrustedContents = global.__agwTrustedWebContents || (global.__agwTrustedWebContents = new WeakSet());
    if (win && win.webContents) {
        _agwTrustedContents.add(win.webContents);
    }

    // Register preload bridge so the in-app Studio bar can save directly to disk without PowerShell
    try {
        const _sess = win && win.webContents && win.webContents.session;
        const _themeDir = _agwResolveThemeDir();
        const _bridgePath = _themeDir ? _agwPath.join(_themeDir, 'engine', 'bridge-preload.js') : null;
        if (_sess && _bridgePath && _agwFs.existsSync(_bridgePath)) {
            if (typeof _sess.registerPreloadScript === 'function') {
                const existing = typeof _sess.getPreloadScripts === 'function' ? _sess.getPreloadScripts() : [];
                if (!existing.some((s) => s && (s.id === 'agw-bridge' || s.filePath === _bridgePath))) {
                    try {
                        _sess.registerPreloadScript({ id: 'agw-bridge', type: 'frame', filePath: _bridgePath });
                    } catch (_regErr) {
                        _sess.registerPreloadScript({ type: 'frame', filePath: _bridgePath });
                    }
                }
            } else if (typeof _sess.getPreloads === 'function' && typeof _sess.setPreloads === 'function') {
                const cur = _sess.getPreloads();
                if (!cur.includes(_bridgePath)) _sess.setPreloads([...cur, _bridgePath]);
            }
        }
    } catch (_e) {}

    // Register Main-process IPC handlers once for trusted Hub main frames only
    try {
        const _ipc = typeof electron_1 !== 'undefined' ? electron_1.ipcMain : null;
        const _dialog = typeof electron_1 !== 'undefined' ? electron_1.dialog : null;
        const _BrowserWindow = typeof electron_1 !== 'undefined' ? electron_1.BrowserWindow : null;
        if (_ipc && !global.__agwIpcRegistered) {
            global.__agwIpcRegistered = true;

            const _MAX_IMAGE_BYTES = 20 * 1024 * 1024;
            const _MAX_VIDEO_BYTES = 200 * 1024 * 1024;
            const _approvedMedia = new Map();

            const _isTrustedOrigin = (rawUrl) => {
                const u = String(rawUrl || '').trim();
                if (!u) return false;
                return u.startsWith('https://127.0.0.1:')
                    || u.startsWith('http://127.0.0.1:')
                    || u.startsWith('https://localhost:')
                    || u.startsWith('http://localhost:')
                    || u.startsWith('vscode-file://')
                    || u.startsWith('file://');
            };

            const _isTrustedSender = (ev) => {
                if (!ev || !ev.sender || !ev.senderFrame) return false;
                if (!_agwTrustedContents.has(ev.sender)) return false;
                if (ev.sender.mainFrame && ev.senderFrame !== ev.sender.mainFrame) return false;
                return _isTrustedOrigin(ev.senderFrame.url);
            };

            const _loadBuilder = (dir) => {
                const enginePath = _agwPath.join(dir, 'engine', 'css-builder.js');
                if (!_agwFs.existsSync(enginePath)) return null;
                try { delete require.cache[require.resolve(enginePath)]; } catch (_e) {}
                return require(enginePath);
            };

            const _rememberApproved = (entry) => {
                const id = _agwCrypto.randomBytes(16).toString('hex');
                _approvedMedia.set(id, entry);
                while (_approvedMedia.size > 8) {
                    const oldest = _approvedMedia.keys().next().value;
                    _approvedMedia.delete(oldest);
                }
                return id;
            };

            const _resolveAllowedAsset = (dir, relFile) => {
                if (!dir || typeof relFile !== 'string') return null;
                const cleanRel = relFile.replace(/\\/g, '/').replace(/^\/+/, '').trim();
                if (!cleanRel || cleanRel.includes('\0') || /^[a-zA-Z]:/.test(cleanRel)) return null;
                const segs = cleanRel.split('/');
                if (segs.length < 2 || segs.some((s) => !s || s === '.' || s === '..')) return null;
                const rootBucket = segs[0];
                if (rootBucket !== 'media' && rootBucket !== 'fonts') return null;
                const bucketDir = _agwPath.join(dir, rootBucket);
                if (!_agwFs.existsSync(bucketDir)) return null;
                const realBucket = _agwFs.realpathSync(bucketDir);
                const candidate = _agwPath.resolve(dir, cleanRel);
                if (!_agwFs.existsSync(candidate)) return null;
                const realTarget = _agwFs.realpathSync(candidate);
                const prefix = realBucket.endsWith(_agwPath.sep) ? realBucket : realBucket + _agwPath.sep;
                if (process.platform === 'win32') {
                    if (!realTarget.toLowerCase().startsWith(prefix.toLowerCase())) return null;
                } else if (!realTarget.startsWith(prefix)) {
                    return null;
                }
                return realTarget;
            };

            _ipc.handle('agw:get-status', async (ev) => {
                if (!_isTrustedSender(ev)) return { ok: false, error: 'Unauthorized IPC sender' };
                const dir = _agwResolveThemeDir();
                return { ok: Boolean(dir), themeDir: dir };
            });

            _ipc.handle('agw:load-studio', async (ev) => {
                if (!_isTrustedSender(ev)) return { ok: false, error: 'Unauthorized IPC sender' };
                const dir = _agwResolveThemeDir();
                if (!dir) return { ok: false, error: 'Theme directory not resolved' };
                const studioPath = _agwPath.join(dir, 'engine', 'ui-studio.js');
                if (!_agwFs.existsSync(studioPath)) {
                    return { ok: false, error: 'Missing engine/ui-studio.js. Run install once to initialize Studio.' };
                }
                const presetsPath = _agwPath.join(dir, 'engine', 'presets.json');
                const presetsRaw = _agwFs.existsSync(presetsPath) ? await _agwFs.promises.readFile(presetsPath, 'utf8') : '{}';
                let safePresets = '{}';
                try { safePresets = JSON.stringify(JSON.parse(presetsRaw)); } catch (_e) {}
                const studioSrc = await _agwFs.promises.readFile(studioPath, 'utf8');
                const bundle = `window.__AGW_PRESETS__ = ${safePresets};\n${studioSrc}`;
                await ev.sender.executeJavaScript(bundle, true);
                return { ok: true };
            });

            _ipc.handle('agw:pick-media', async (ev, kind) => {
                if (!_isTrustedSender(ev)) return { ok: false, error: 'Unauthorized IPC sender' };
                if (!_dialog || typeof _dialog.showOpenDialog !== 'function') {
                    return { ok: false, error: 'Native file dialog unavailable' };
                }
                const dir = _agwResolveThemeDir();
                const builder = dir ? _loadBuilder(dir) : null;
                if (!builder) return { ok: false, error: 'Theme engine not initialized' };

                const isLoading = kind === 'loading';
                const onlyImages = isLoading || kind === 'image';
                const onlyVideos = kind === 'video';
                const imgExts = Object.keys(builder.IMAGE_MIME_MAP).map((e) => e.slice(1));
                const vidExts = Object.keys(builder.VIDEO_MIME_MAP).map((e) => e.slice(1));
                const filters = onlyImages
                    ? [{ name: 'Images', extensions: imgExts }]
                    : onlyVideos
                        ? [{ name: 'Videos', extensions: vidExts }]
                        : [
                            { name: 'Images & Videos', extensions: [...imgExts, ...vidExts] },
                            { name: 'Images', extensions: imgExts },
                            { name: 'Videos', extensions: vidExts }
                        ];
                const ownerWin = _BrowserWindow && typeof _BrowserWindow.fromWebContents === 'function'
                    ? _BrowserWindow.fromWebContents(ev.sender)
                    : null;
                const dialogOpts = { properties: ['openFile'], filters };
                const picked = ownerWin
                    ? await _dialog.showOpenDialog(ownerWin, dialogOpts)
                    : await _dialog.showOpenDialog(dialogOpts);
                if (!picked || picked.canceled || !Array.isArray(picked.filePaths) || !picked.filePaths[0]) {
                    return { ok: false, canceled: true };
                }
                const filePath = _agwFs.realpathSync(picked.filePaths[0]);
                const ext = _agwPath.extname(filePath).toLowerCase();
                const isVideo = Boolean(builder.VIDEO_MIME_MAP[ext]);
                const isImage = Boolean(builder.IMAGE_MIME_MAP[ext]);
                if (isLoading ? !isImage : (!isImage && !isVideo)) {
                    return { ok: false, error: `Unsupported media extension: ${ext}` };
                }
                const st = await _agwFs.promises.stat(filePath);
                const maxBytes = isVideo ? _MAX_VIDEO_BYTES : _MAX_IMAGE_BYTES;
                if (!st.isFile() || st.size <= 0 || st.size > maxBytes) {
                    return { ok: false, error: `Media file size exceeds limit (${Math.round(maxBytes / (1024 * 1024))} MB max)` };
                }
                const mime = (isVideo ? builder.VIDEO_MIME_MAP[ext] : builder.IMAGE_MIME_MAP[ext]) || 'application/octet-stream';
                const approvedId = _rememberApproved({ path: filePath, ext, mime, isVideo, name: _agwPath.basename(filePath), size: st.size, kind: isLoading ? 'loading' : 'wallpaper' });
                return { ok: true, approvedId, name: _agwPath.basename(filePath), ext, mime, isVideo, size: st.size };
            });

            _ipc.handle('agw:read-approved-media', async (ev, approvedId) => {
                if (!_isTrustedSender(ev)) return null;
                if (typeof approvedId !== 'string' || !_approvedMedia.has(approvedId)) return null;
                const entry = _approvedMedia.get(approvedId);
                try {
                    const st = await _agwFs.promises.stat(entry.path);
                    const maxBytes = entry.isVideo ? _MAX_VIDEO_BYTES : _MAX_IMAGE_BYTES;
                    if (!st.isFile() || st.size > maxBytes) return null;
                    const bytes = await _agwFs.promises.readFile(entry.path);
                    return { mime: entry.mime, bytes: new Uint8Array(bytes) };
                } catch (_e) {
                    return null;
                }
            });

            _ipc.handle('agw:read-media', async (ev, relFile) => {
                if (!_isTrustedSender(ev)) return null;
                const dir = _agwResolveThemeDir();
                const realTarget = _resolveAllowedAsset(dir, relFile);
                if (!realTarget) return null;
                try {
                    const st = await _agwFs.promises.stat(realTarget);
                    if (!st.isFile() || st.size > _MAX_VIDEO_BYTES) return null;
                    const enginePath = _agwPath.join(dir, 'engine', 'css-builder.js');
                    const mimeMap = _agwFs.existsSync(enginePath) ? require(enginePath).MIME_MAP : {};
                    const ext = _agwPath.extname(realTarget).toLowerCase();
                    const mime = mimeMap[ext] || 'application/octet-stream';
                    const bytes = await _agwFs.promises.readFile(realTarget);
                    return { mime, bytes: new Uint8Array(bytes) };
                } catch (_e) {
                    return null;
                }
            });

            _ipc.handle('agw:save-theme', async (ev, payload) => {
                if (!_isTrustedSender(ev)) return { ok: false, error: 'Unauthorized IPC sender' };
                const dir = _agwResolveThemeDir();
                if (!dir) return { ok: false, error: 'Theme directory not resolved' };
                const builder = _loadBuilder(dir);
                if (!builder) {
                    return { ok: false, error: 'Missing engine/css-builder.js. Run install once to initialize engine.' };
                }
                const uiBarPath = _agwPath.join(dir, 'engine', 'ui-bar.js');
                const presetsPath = _agwPath.join(dir, 'engine', 'presets.json');
                const uiBarTemplate = _agwFs.existsSync(uiBarPath) ? _agwFs.readFileSync(uiBarPath, 'utf8') : '';
                const presets = _agwFs.existsSync(presetsPath) ? JSON.parse(_agwFs.readFileSync(presetsPath, 'utf8')) : {};

                const rawCfg = payload && payload.config && typeof payload.config === 'object' ? { ...payload.config } : {};
                const mediaDir = _agwPath.join(dir, 'media');
                _agwFs.mkdirSync(mediaDir, { recursive: true });

                // Reject untrusted raw filesystem paths from renderer
                if (payload && (payload.mediaSourcePath || payload.loadingSourcePath)) {
                    return { ok: false, error: 'Direct filesystem paths are not permitted over IPC; use native picker.' };
                }

                const durationSec = payload && Number.isFinite(Number(payload.durationSec)) ? Number(payload.durationSec) : null;
                if (rawCfg.mode === 'video' && durationSec !== null && durationSec > builder.MAX_VIDEO_DURATION_SEC) {
                    return { ok: false, error: `Video duration exceeds ${builder.MAX_VIDEO_DURATION_SEC}s limit` };
                }

                if (payload && (payload.approvedMediaId || payload.mediaBase64)) {
                    let stored = null;
                    let isVideo = false;
                    let label = 'media';
                    if (payload.approvedMediaId) {
                        const entry = _approvedMedia.get(String(payload.approvedMediaId));
                        if (!entry || entry.kind !== 'wallpaper') {
                            return { ok: false, error: 'Invalid or expired media selection' };
                        }
                        isVideo = entry.isVideo;
                        label = entry.name;
                        stored = builder.storeDedupedMediaFile(mediaDir, { sourcePath: entry.path, ext: entry.ext, prefix: 'media' });
                    } else {
                        const srcName = String(payload.mediaFileName || 'media.bin');
                        const ext = _agwPath.extname(srcName).toLowerCase();
                        isVideo = Boolean(builder.VIDEO_MIME_MAP[ext]);
                        const isImage = Boolean(builder.IMAGE_MIME_MAP[ext]);
                        if (!isVideo && !isImage) {
                            return { ok: false, error: `Unsupported media extension: ${ext}` };
                        }
                        const b64 = String(payload.mediaBase64).replace(/^data:[^;]+;base64,/, '');
                        const maxBytes = isVideo ? _MAX_VIDEO_BYTES : _MAX_IMAGE_BYTES;
                        if (Math.floor((b64.length * 3) / 4) > maxBytes) {
                            return { ok: false, error: `Media exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit` };
                        }
                        const buf = Buffer.from(b64, 'base64');
                        if (buf.length > maxBytes) {
                            return { ok: false, error: `Media exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit` };
                        }
                        label = _agwPath.basename(srcName);
                        stored = builder.storeDedupedMediaFile(mediaDir, { buffer: buf, ext, prefix: 'media' });
                    }
                    if (isVideo) {
                        rawCfg.mode = 'video';
                        rawCfg.videoFile = stored.relPath;
                    } else {
                        rawCfg.mode = 'image';
                        rawCfg.wallpaperFile = stored.relPath;
                    }
                    const existingSaved = Array.isArray(rawCfg.savedItems) ? rawCfg.savedItems : [];
                    rawCfg.savedItems = [
                        { file: stored.relPath, type: isVideo ? 'video' : 'image', label, durationSec },
                        ...existingSaved.filter((x) => x && x.file !== stored.relPath)
                    ].slice(0, 16);
                }

                if (payload && (payload.approvedLoadingId || payload.loadingBase64)) {
                    let storedLoad = null;
                    if (payload.approvedLoadingId) {
                        const entry = _approvedMedia.get(String(payload.approvedLoadingId));
                        if (!entry || entry.kind !== 'loading' || entry.isVideo) {
                            return { ok: false, error: 'Invalid or expired loading image selection' };
                        }
                        storedLoad = builder.storeDedupedMediaFile(mediaDir, { sourcePath: entry.path, ext: entry.ext, prefix: 'loading' });
                    } else {
                        const lName = String(payload.loadingFileName || 'loading.png');
                        const lExt = _agwPath.extname(lName).toLowerCase();
                        if (!builder.IMAGE_MIME_MAP[lExt]) {
                            return { ok: false, error: `Unsupported loading image extension: ${lExt}` };
                        }
                        const lB64 = String(payload.loadingBase64).replace(/^data:[^;]+;base64,/, '');
                        if (Math.floor((lB64.length * 3) / 4) > _MAX_IMAGE_BYTES) {
                            return { ok: false, error: `Loading image exceeds ${Math.round(_MAX_IMAGE_BYTES / (1024 * 1024))} MB limit` };
                        }
                        const lBuf = Buffer.from(lB64, 'base64');
                        if (lBuf.length > _MAX_IMAGE_BYTES) {
                            return { ok: false, error: `Loading image exceeds ${Math.round(_MAX_IMAGE_BYTES / (1024 * 1024))} MB limit` };
                        }
                        storedLoad = builder.storeDedupedMediaFile(mediaDir, { buffer: lBuf, ext: lExt, prefix: 'loading' });
                    }
                    rawCfg.loadingImageFile = storedLoad.relPath;
                }

                const written = builder.buildAndWriteThemeFiles(dir, rawCfg, {
                    presets,
                    uiBarTemplate,
                    cliPath: _agwPath.join(dir, 'engine', 'cli.js')
                });
                if (typeof builder.pruneOrphanMedia === 'function') {
                    builder.pruneOrphanMedia(dir, written.config);
                }
                delete _agwCache['current.css'];
                delete _agwCache['current.js'];
                return { ok: true, config: written.config, bytes: written.bytes };
            });
        }
    } catch (_e) {}

    let _agwNavSeq = 1;
    let _agwInjectedNav = 0;
    let _agwCssKey = null;

    const _agwInject = () => {
        try {
            if (!win || win.isDestroyed?.() || win.webContents?.isDestroyed?.()) return;
            if (_agwInjectedNav === _agwNavSeq) return;
            _agwInjectedNav = _agwNavSeq;
            const nav = _agwNavSeq;
            const css = _agwReadFile('current.css');
            const js = _agwReadFile('current.js');
            const oldKey = _agwCssKey;
            _agwCssKey = null;
            if (oldKey && typeof win.webContents.removeInsertedCSS === 'function') {
                win.webContents.removeInsertedCSS(oldKey).catch(() => {});
            }
            if (css && css.trim()) {
                win.webContents
                    .insertCSS(css)
                    .then((key) => {
                        if (_agwNavSeq === nav) _agwCssKey = key;
                    })
                    .catch(() => {});
            }
            if (js && js.trim()) {
                win.webContents.executeJavaScript(js, true).catch(() => {});
            }
        } catch (_e) {}
    };

    win.webContents.on('did-start-navigation', (ev, _u, inPlace, isMain) => {
        const mainFrame = ev && typeof ev === 'object' && 'isMainFrame' in ev ? ev.isMainFrame : isMain;
        const sameDoc = ev && typeof ev === 'object'
            ? ('isSameDocument' in ev ? ev.isSameDocument : ('isInPlace' in ev ? ev.isInPlace : inPlace))
            : inPlace;
        if (mainFrame !== false && !sameDoc) {
            _agwNavSeq++;
            _agwInjectedNav = 0;
            _agwCssKey = null;
        }
    });
    win.webContents.on('dom-ready', _agwInject);
} catch (_e) {}
/* === End Antigravity Static Wallpaper Hook === */
