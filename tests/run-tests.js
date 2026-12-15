'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const {
    HOOK_START_MARKER,
    HOOK_END_MARKER,
    parseAsar,
    getAsarStatus,
    patchAsar,
    restoreAsar
} = require('../src/asar-patcher');
const {
    buildCss,
    normalizeConfig,
    sanitizeRelPath,
    storeDedupedMediaFile,
    pruneOrphanMedia,
    MAX_VIDEO_DURATION_SEC
} = require('../src/css-builder');
const { runCli, syncEngineFiles, runRepatch, getWindowsAutoRepatchPaths } = require('../src/cli');

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function buildMockAsar(outPath, filesMap) {
    const tree = { files: {} };
    const chunks = [];
    let offset = 0;

    function insertPath(parts, buf) {
        let cur = tree;
        for (let i = 0; i < parts.length - 1; i++) {
            const dir = parts[i];
            if (!cur.files[dir]) cur.files[dir] = { files: {} };
            cur = cur.files[dir];
        }
        const fileName = parts[parts.length - 1];
        cur.files[fileName] = {
            size: buf.length,
            offset: String(offset),
            integrity: {
                algorithm: 'SHA256',
                hash: sha256(buf),
                blockSize: 4194304,
                blocks: buf.length === 0 ? [] : [sha256(buf)]
            }
        };
        chunks.push(buf);
        offset += buf.length;
    }

    for (const [relPath, content] of Object.entries(filesMap)) {
        insertPath(relPath.split('/'), Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));
    }

    const jsonBuf = Buffer.from(JSON.stringify(tree), 'utf8');
    const pad = (4 - (jsonBuf.length % 4)) % 4;
    const payloadSize = 4 + jsonBuf.length + pad;
    const headerSizeField = 8 + jsonBuf.length + pad;
    const headerBuf = Buffer.alloc(16 + jsonBuf.length + pad, 0);
    headerBuf.writeUInt32LE(4, 0);
    headerBuf.writeUInt32LE(headerSizeField, 4);
    headerBuf.writeUInt32LE(payloadSize, 8);
    headerBuf.writeUInt32LE(jsonBuf.length, 12);
    jsonBuf.copy(headerBuf, 16);

    fs.writeFileSync(outPath, Buffer.concat([headerBuf, ...chunks]));
}

function readAsarEntry(asarPath, relPath) {
    const parsed = parseAsar(asarPath);
    let node = parsed.tree;
    for (const part of relPath.split('/')) {
        node = node.files[part];
    }
    const fd = fs.openSync(asarPath, 'r');
    try {
        const size = Number(node.size);
        const offset = Number(node.offset);
        const buf = Buffer.alloc(size);
        fs.readSync(fd, buf, 0, size, parsed.dataStart + offset);
        return { buf, node };
    } finally {
        fs.closeSync(fd);
    }
}

test('ASAR patcher patches v3 hook, preserves trailing hashes, re-patches idempotently, and restores byte-exact', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-asar-'));
    try {
        const asarPath = path.join(tmp, 'app.asar');
        const utilsOriginal = [
            '"use strict";',
            'function createHub(win, url) {',
            '    void loadHubWindowUrl(win, url, { skipBootstrapMint });',
            '    return win;',
            '}'
        ].join('\n');
        const tailContent = 'console.log("trailing file integrity check");\n';

        buildMockAsar(asarPath, {
            'dist/a-before.js': 'exports.a = 1;\n',
            'dist/utils.js': utilsOriginal,
            'dist/z-after.js': tailContent,
            'package.json': '{"name":"antigravity","version":"2.38.0"}\n'
        });
        const originalAsarBuf = fs.readFileSync(asarPath);

        const patchRes = patchAsar(asarPath);
        assert.equal(patchRes.alreadyPatched, false);
        assert.equal(getAsarStatus(asarPath).patched, true);

        const patchedUtils = readAsarEntry(asarPath, 'dist/utils.js');
        assert.match(patchedUtils.buf.toString('utf8'), /Antigravity Static Wallpaper Hook v3/);
        assert.equal(patchedUtils.node.integrity.hash, sha256(patchedUtils.buf));

        const tailEntry = readAsarEntry(asarPath, 'dist/z-after.js');
        assert.equal(tailEntry.buf.toString('utf8'), tailContent);
        assert.equal(tailEntry.node.integrity.hash, sha256(tailEntry.buf));

        // Idempotent re-patch
        patchAsar(asarPath);
        const repatchedText = readAsarEntry(asarPath, 'dist/utils.js').buf.toString('utf8');
        assert.equal(repatchedText.split(HOOK_START_MARKER).length - 1, 1);
        assert.equal(repatchedText.split(HOOK_END_MARKER).length - 1, 1);

        // Lossless restore
        const restoreRes = restoreAsar(asarPath);
        assert.equal(restoreRes.restoredFromBackup, true);
        assert.deepEqual(fs.readFileSync(asarPath), originalAsarBuf);
        assert.equal(fs.existsSync(`${asarPath}.stock`), false);
        assert.equal(fs.existsSync(`${asarPath}.stock.meta.json`), false);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('ASAR patcher refreshes .stock after app update and skips stale backup on restore', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-asar-stale-'));
    try {
        const asarPath = path.join(tmp, 'app.asar');
        const utilsV1 = 'function createHub(win, url) { void loadHubWindowUrl(win, url, { skipBootstrapMint }); /* v1 */ }\n';
        const utilsV2 = 'function createHub(win, url) { void loadHubWindowUrl(win, url, { skipBootstrapMint }); /* v2 */ }\n';

        // 1. Patch v1 -> creates .stock for v1
        buildMockAsar(asarPath, {
            'dist/utils.js': utilsV1,
            'package.json': '{"name":"antigravity","version":"2.38.0"}\n'
        });
        patchAsar(asarPath);
        assert.equal(getAsarStatus(asarPath).appVersion, '2.38.0');

        // 2. Simulate Antigravity auto-update overwriting app.asar with clean v2 while v1 .stock remains
        buildMockAsar(asarPath, {
            'dist/utils.js': utilsV2,
            'package.json': '{"name":"antigravity","version":"2.40.0"}\n'
        });
        const cleanV2Bytes = fs.readFileSync(asarPath);

        // Re-running install on clean v2 MUST refresh .stock to v2
        patchAsar(asarPath);
        const restoredV2 = restoreAsar(asarPath);
        assert.equal(restoredV2.restoredFromBackup, true);
        assert.deepEqual(fs.readFileSync(asarPath), cleanV2Bytes);

        // 3. Simulate corrupted/stale .stock metadata mismatch -> restore strips hook in-place instead of downgrading
        patchAsar(asarPath);
        fs.writeFileSync(`${asarPath}.stock`, Buffer.from('corrupted-old-stock'));
        const safeRestore = restoreAsar(asarPath);
        assert.equal(safeRestore.restoredFromBackup, false);
        assert.equal(safeRestore.staleBackupSkipped, true);
        assert.equal(getAsarStatus(asarPath).patched, false);
        assert.equal(readAsarEntry(asarPath, 'dist/utils.js').buf.toString('utf8'), utilsV2);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('Hook v3 enforces sender trust, native picker approval, 3m video limit, dedup, orphan cleanup, and path boundaries', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-hook-'));
    const prevGlobal = global.__agwIpcRegistered;
    const prevTrusted = global.__agwTrustedWebContents;
    delete global.__agwIpcRegistered;
    delete global.__agwTrustedWebContents;
    try {
        const themeDir = path.join(tmp, 'custom-theme');
        syncEngineFiles(themeDir);
        fs.writeFileSync(path.join(themeDir, 'current.css'), 'html { background-color: #111; }', 'utf8');
        fs.writeFileSync(path.join(themeDir, 'current.js'), 'window.__ok = true;', 'utf8');
        fs.writeFileSync(path.join(tmp, 'outside.txt'), 'secret', 'utf8');

        const pickedVideoPath = path.join(tmp, 'picked-video.mp4');
        fs.writeFileSync(pickedVideoPath, Buffer.from('native-picked-mp4-bytes'));
        const pickedLoadingPath = path.join(tmp, 'picked-loader.png');
        fs.writeFileSync(pickedLoadingPath, Buffer.from('native-picked-png-bytes'));
        let nextPickedFile = pickedVideoPath;

        const hookCode = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'hook-body.js'), 'utf8');
        const listeners = {};
        const ipcHandlers = {};
        const preloads = [];
        const inserted = [];
        const executed = [];
        const mainFrame = { url: 'https://127.0.0.1:53265/c/session' };
        const subFrame = { url: 'https://evil.example/embed' };
        const win = {
            isDestroyed: () => false,
            webContents: {
                isDestroyed: () => false,
                mainFrame,
                session: {
                    getPreloadScripts: () => preloads,
                    registerPreloadScript: (entry) => preloads.push(entry)
                },
                on: (ev, fn) => { listeners[ev] = fn; },
                insertCSS: async (css) => { inserted.push(css); return `key-${inserted.length}`; },
                executeJavaScript: async (js) => { executed.push(js); },
                removeInsertedCSS: async () => {}
            }
        };
        const trustedEv = { sender: win.webContents, senderFrame: mainFrame };
        const subframeEv = { sender: win.webContents, senderFrame: subFrame };
        const alienEv = { sender: { mainFrame }, senderFrame: mainFrame };
        const badOriginEv = { sender: win.webContents, senderFrame: { url: 'https://attacker.invalid/' } };
        const electron_1 = {
            app: { getPath: () => tmp },
            dialog: {
                showOpenDialog: async () => ({ canceled: false, filePaths: [nextPickedFile] })
            },
            BrowserWindow: {
                fromWebContents: () => win
            },
            ipcMain: {
                handle: (channel, fn) => { ipcHandlers[channel] = fn; }
            }
        };

        const fn = new Function('require', 'process', 'electron_1', 'win', hookCode);
        fn(require, process, electron_1, win);

        // Preload bridge registered
        assert.equal(preloads.length, 1);
        assert.equal(preloads[0].id, 'agw-bridge');

        // Untrusted senders (subframe, alien webContents, external origin) MUST be rejected
        assert.equal((await ipcHandlers['agw:get-status'](subframeEv)).ok, false);
        assert.equal((await ipcHandlers['agw:get-status'](alienEv)).ok, false);
        assert.equal((await ipcHandlers['agw:get-status'](badOriginEv)).ok, false);
        assert.equal((await ipcHandlers['agw:load-studio'](subframeEv)).ok, false);
        assert.equal((await ipcHandlers['agw:load-studio'](alienEv)).ok, false);
        assert.equal(await ipcHandlers['agw:read-media'](subframeEv, 'media/kivotos-halo.jpg'), null);
        assert.equal((await ipcHandlers['agw:save-theme'](alienEv, { config: { mode: 'none' } })).ok, false);

        // Trusted agw:load-studio injects presets + ui-studio.js via executeJavaScript (CSP-safe)
        const loadStudioRes = await ipcHandlers['agw:load-studio'](trustedEv);
        assert.equal(loadStudioRes.ok, true);
        assert.equal(executed.length, 1);
        assert.match(executed[0], /window\.__AGW_PRESETS__/);
        assert.match(executed[0], /__AGW_STUDIO_TOGGLE__/);
        new Function(executed[0]);

        // Raw filesystem mediaSourcePath MUST be rejected over IPC
        const rawPathReject = await ipcHandlers['agw:save-theme'](trustedEv, {
            config: { mode: 'video' },
            mediaSourcePath: pickedVideoPath
        });
        assert.equal(rawPathReject.ok, false);
        assert.match(rawPathReject.error, /not permitted/i);

        // Native picker approves file -> readApprovedMedia works -> save-theme stores it
        const pickRes = await ipcHandlers['agw:pick-media'](trustedEv, 'video');
        assert.equal(pickRes.ok, true);
        assert.equal(pickRes.isVideo, true);
        const previewBuf = await ipcHandlers['agw:read-approved-media'](trustedEv, pickRes.approvedId);
        assert.equal(Buffer.from(previewBuf.bytes).toString('utf8'), 'native-picked-mp4-bytes');

        nextPickedFile = pickedLoadingPath;
        const pickLoad = await ipcHandlers['agw:pick-media'](trustedEv, 'loading');
        assert.equal(pickLoad.ok, true);

        // Reject video > 180s
        const rejected = await ipcHandlers['agw:save-theme'](trustedEv, {
            config: { mode: 'video', dimDark: 0.45 },
            durationSec: MAX_VIDEO_DURATION_SEC + 1,
            approvedMediaId: pickRes.approvedId
        });
        assert.equal(rejected.ok, false);
        assert.match(rejected.error, /180s/);

        // Save valid <= 3m video + custom loading image via approved IDs
        const savedVideo = await ipcHandlers['agw:save-theme'](trustedEv, {
            config: { mode: 'video', dimDark: 0.45, bubbleStyle: 'cyan-frost', composerStyle: 'translucent', loadingStyle: 'solar', loadingReveal: 'split' },
            durationSec: 42,
            approvedMediaId: pickRes.approvedId,
            approvedLoadingId: pickLoad.approvedId
        });
        assert.equal(savedVideo.ok, true);
        assert.equal(savedVideo.config.mode, 'video');
        assert.equal(savedVideo.config.loadingStyle, 'solar');
        assert.match(savedVideo.config.videoFile, /^media\/media-\d+-[0-9a-f]{8}\.mp4$/);
        assert.match(savedVideo.config.loadingImageFile, /^media\/loading-\d+-[0-9a-f]{8}\.png$/);
        assert.equal(savedVideo.config.savedItems.length, 1);
        assert.equal(fs.existsSync(path.join(themeDir, savedVideo.config.videoFile)), true);
        assert.equal(fs.existsSync(path.join(themeDir, savedVideo.config.loadingImageFile)), true);

        // Duplicate save reuses the exact same deduplicated file on disk
        const savedDup = await ipcHandlers['agw:save-theme'](trustedEv, {
            config: savedVideo.config,
            durationSec: 42,
            approvedMediaId: pickRes.approvedId
        });
        assert.equal(savedDup.ok, true);
        assert.equal(savedDup.config.videoFile, savedVideo.config.videoFile);

        // Read media back & enforce strict media/ and fonts/ allowlist (block config.json, engine/*, traversal)
        const readOk = await ipcHandlers['agw:read-media'](trustedEv, savedVideo.config.videoFile);
        assert.equal(readOk.mime, 'video/mp4');
        assert.equal(Buffer.from(readOk.bytes).toString('utf8'), 'native-picked-mp4-bytes');
        assert.equal(await ipcHandlers['agw:read-media'](trustedEv, '../outside.txt'), null);
        assert.equal(await ipcHandlers['agw:read-media'](trustedEv, 'config.json'), null);
        assert.equal(await ipcHandlers['agw:read-media'](trustedEv, 'engine/cli.js'), null);
        const fontOk = await ipcHandlers['agw:read-media'](trustedEv, 'fonts/noto-sans-normal-latin.woff2');
        assert.ok(fontOk && fontOk.bytes.length > 0);

        // DOM ready injection (executed[0] was lazy Studio above, executed[1] is current.js)
        listeners['dom-ready']();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(inserted.length, 1);
        assert.equal(executed.length, 2);
    } finally {
        if (prevGlobal === undefined) delete global.__agwIpcRegistered;
        else global.__agwIpcRegistered = prevGlobal;
        if (prevTrusted === undefined) delete global.__agwTrustedWebContents;
        else global.__agwTrustedWebContents = prevTrusted;
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('Zero :has() CSS, strict path sanitization, SHA-256 dedup, orphan prune, and XSS-safe ui-bar', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-hardening-'));
    try {
        // normalizeConfig strips traversal & absolute paths on wallpaperFile / videoFile
        const norm = normalizeConfig({
            mode: 'image',
            wallpaperFile: '../../etc/passwd',
            videoFile: 'C:\\Windows\\system.ini',
            loadingImageFile: '../secret.png'
        });
        assert.equal(norm.wallpaperFile, null);
        assert.equal(norm.videoFile, null);
        assert.equal(norm.loadingImageFile, null);
        assert.equal(sanitizeRelPath('media/ok.mp4'), 'media/ok.mp4');

        // Zero :has( in generated CSS and ui-bar.js
        const cssAll = buildCss({
            mode: 'video',
            videoFile: 'media/clip.mp4',
            bubbleStyle: 'amber-cosmic',
            composerStyle: 'translucent',
            textContrast: 'max',
            textShadow: 1,
            chatScrim: 0.3
        });
        assert.equal(cssAll.includes(':has('), false, 'Generated CSS must contain zero :has() selectors');
        assert.equal(/^\s*\*\s*,/m.test(cssAll), false, 'Generated CSS must not use universal * blur reset');
        assert.equal(cssAll.includes('agw-ba-flash'), false, 'Generated CSS must not contain white flash overlay');

        const uiBarSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'ui-bar.js'), 'utf8');
        const uiStudioSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'ui-studio.js'), 'utf8');
        assert.equal(uiBarSrc.includes('agw-ba-flash'), false, 'ui-bar.js must not trigger white flash overlay');
        assert.equal(uiBarSrc.includes(':has('), false, 'ui-bar.js must contain zero :has() selectors');
        assert.equal(uiStudioSrc.includes(':has('), false, 'ui-studio.js must contain zero :has() selectors');
        assert.equal(uiBarSrc.includes('${item.label}'), false, 'ui-bar.js must not interpolate item.label into innerHTML');
        assert.equal(uiStudioSrc.includes('${item.label}'), false, 'ui-studio.js must not interpolate item.label into innerHTML');
        assert.equal(uiBarSrc.includes('mediaSourcePath'), false, 'ui-bar.js must not send raw mediaSourcePath');
        assert.equal(uiStudioSrc.includes('mediaSourcePath'), false, 'ui-studio.js must not send raw mediaSourcePath');
        assert.ok(Buffer.byteLength(uiBarSrc, 'utf8') < 60 * 1024, 'Split startup ui-bar.js must stay slim (< 60 KB)');
        assert.equal(uiStudioSrc.includes('Custom Studio'), false, 'Merged ui-studio.js must not split into separate Custom Studio tab');
        assert.equal(uiStudioSrc.includes('grid-auto-rows:78px'), true, 'Preset grid must enforce fixed card row height');
        assert.equal(uiStudioSrc.includes('flex:0 0 auto;flex-shrink:0;'), true, 'Accordion & grid children must not shrink inside scroll container');
        assert.equal(uiStudioSrc.includes("flow.id = 'agw-panel-flow'"), true, 'Studio scroll body must wrap children in block-contained flow');
        assert.equal(uiStudioSrc.includes('window.innerHeight - top - 16'), true, 'Studio panel maxHeight must clamp to viewport height');
        assert.equal(uiBarSrc.includes('#FB97A8'), true, 'Toolbar button must use MomoTalk accent icon');
        assert.equal(uiStudioSrc.includes('agw-momo-header'), true, 'Studio panel must render MomoTalk header');
        assert.equal(uiStudioSrc.includes('agw-skin-btn'), true, 'Studio panel must include Dark/Light MomoTalk skin toggle');
        assert.equal(normalizeConfig({}).loadingEnabled, false);
        assert.equal(normalizeConfig({}).loadingPressToStart, false);

        // Verify all presets in presets/presets.json reference existing bundled assets & thumbs
        const presetsJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'presets', 'presets.json'), 'utf8'));
        const presetEntries = Object.entries(presetsJson);
        assert.equal(presetEntries.length, 14);
        assert.equal(Boolean(presetsJson['ba-arona-sunset-flower']), false);
        assert.equal(Boolean(presetsJson['ba-mutsuki-live']), false);
        assert.equal(Boolean(presetsJson['ba-shiroko-terror']), false);
        assert.equal(Boolean(presetsJson['ba-noa-starlight']), true);
        const assetsPresetsDir = path.resolve(__dirname, '..', 'assets', 'presets');
        for (const [key, p] of presetEntries) {
            if (p.thumb) {
                assert.equal(p.thumb.startsWith('media/presets/'), true, `${key} thumb must live under media/presets/`);
                const diskThumb = path.join(assetsPresetsDir, p.thumb.slice('media/presets/'.length));
                assert.equal(fs.existsSync(diskThumb), true, `Missing preset thumb on disk: ${diskThumb}`);
            }
            if (p.mode === 'image' && p.wallpaperFile) {
                const diskImg = path.join(assetsPresetsDir, p.wallpaperFile.slice('media/presets/'.length));
                assert.equal(fs.existsSync(diskImg), true, `Missing preset image on disk: ${diskImg}`);
            }
            if (p.mode === 'video' && p.videoFile) {
                assert.equal(p.videoFile.startsWith('media/presets/'), true, `${key} video must live under media/presets/`);
                const diskVid = path.join(assetsPresetsDir, p.videoFile.slice('media/presets/'.length));
                if (fs.existsSync(diskVid)) {
                    assert.ok(fs.statSync(diskVid).size > 0, `Preset video must not be empty: ${diskVid}`);
                }
            }
        }

        // SHA-256 dedup + orphan cleanup
        const mediaDir = path.join(tmp, 'media');
        const f1 = storeDedupedMediaFile(mediaDir, { buffer: Buffer.from('same-bytes'), ext: '.png', prefix: 'media' });
        const f2 = storeDedupedMediaFile(mediaDir, { buffer: Buffer.from('same-bytes'), ext: '.png', prefix: 'media' });
        assert.equal(f1.relPath, f2.relPath);
        assert.equal(f2.deduplicated, true);

        const orphan = storeDedupedMediaFile(mediaDir, { buffer: Buffer.from('orphan-bytes'), ext: '.png', prefix: 'media' });
        fs.writeFileSync(path.join(mediaDir, 'kivotos-halo.jpg'), Buffer.from('keep-bundled'));
        const pruned = pruneOrphanMedia(tmp, { wallpaperFile: f1.relPath, savedItems: [] });
        assert.equal(pruned, 1);
        assert.equal(fs.existsSync(orphan.absPath), false);
        assert.equal(fs.existsSync(f1.absPath), true);
        assert.equal(fs.existsSync(path.join(mediaDir, 'kivotos-halo.jpg')), true);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('CSS builder generates image, video, gradient, solid, bubble, and composer styles', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-css-'));
    try {
        const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const imgPath = path.join(tmp, 'wallpaper.png');
        fs.writeFileSync(imgPath, Buffer.from(pngBase64, 'base64'));

        const cssImg = buildCss({ mode: 'image', wallpaperFile: 'wallpaper.png', dimDark: 0.5, bubbleStyle: 'indigo-glow', composerStyle: 'amber-double' }, { baseDir: tmp });
        assert.equal(cssImg.includes('@layer ag-static, properties, theme, base, components, utilities;'), true);
        assert.equal(cssImg.includes(`data:image/png;base64,${pngBase64}`), true);
        assert.equal(cssImg.includes('rgba(167, 139, 250, 0.50)'), true);
        assert.equal(cssImg.includes('outline: 1px solid rgba(245, 158, 11, 0.24)'), true);

        const cssVideo = buildCss({ mode: 'video', videoFile: 'media/clip.mp4', dimDark: 0.48 });
        assert.equal(cssVideo.includes('#agw-bg-video'), true);
        assert.equal(cssVideo.includes('rgba(11, 13, 18, 0.48)'), true);

        assert.equal(buildCss({ mode: 'none' }), '');
        assert.equal(normalizeConfig({ dimDark: 5 }).dimDark, 1);

        const cssReadable = buildCss({
            mode: 'video',
            videoFile: 'media/clip.mp4',
            fontFamily: 'blue-archive',
            textContrast: 'max',
            textShadow: 0.9,
            chatScrim: 0.28,
            textWeight: 'medium'
        });
        assert.equal(cssReadable.includes("'AGW Blue Archive', 'Noto Sans'"), true);
        assert.equal(cssReadable.includes('--muted-foreground: #f1f5f9 !important;'), true);
        assert.equal(cssReadable.includes('rgba(9, 12, 20, 0.28)'), true);
        assert.equal(cssReadable.includes('text-shadow:'), true);
        assert.equal(cssReadable.includes('font-weight: 500 !important;'), true);

        const cssDefaultFontOff = buildCss({
            mode: 'solid',
            solidColor: '#000000',
            fontFamily: 'default',
            textContrast: 'off',
            textShadow: 0,
            chatScrim: 0,
            textWeight: 'normal'
        });
        assert.equal(cssDefaultFontOff.includes('AGW Blue Archive'), true); // splash font stack still references it
        assert.equal(cssDefaultFontOff.includes('--font-sans:'), false);
        assert.equal(cssDefaultFontOff.includes('--muted-foreground:'), false);
        assert.equal(cssDefaultFontOff.includes('rgba(9, 12, 20,'), false);

        assert.equal(normalizeConfig({ chatScrim: 0.99 }).chatScrim, 0.75);
        assert.equal(normalizeConfig({ fontFamily: 'invalid' }).fontFamily, 'blue-archive');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('CLI end-to-end install bundles engine, sets image/video/preset, and uninstalls cleanly', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-cli-'));
    try {
        const asarPath = path.join(tmp, 'app.asar');
        const themeDir = path.join(tmp, 'theme-data');
        const imgPath = path.join(tmp, 'bg.png');
        const vidPath = path.join(tmp, 'bg.mp4');
        const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        fs.writeFileSync(imgPath, Buffer.from(pngBase64, 'base64'));
        fs.writeFileSync(vidPath, Buffer.from('mock-mp4'));
        buildMockAsar(asarPath, {
            'dist/utils.js': 'void loadHubWindowUrl(win, url, { skipBootstrapMint });\n'
        });

        assert.equal(runCli(['install', imgPath, '--asar', asarPath, '--theme-dir', themeDir, '--dim', '0.45', '--font', 'blue-archive-tech', '--text-contrast', 'max', '--text-shadow', '0.9', '--chat-scrim', '0.25', '--text-weight', 'medium']), 0);
        assert.equal(getAsarStatus(asarPath).patched, true);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'css-builder.js')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'ui-studio.js')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'bridge-preload.js')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'fonts', 'noto-sans-normal-latin.woff2')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'fonts', 'noto-sans-normal-vietnamese.woff2')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'fonts', 'exo-2-italic-latin.woff2')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'current.js')), true);
        assert.match(fs.readFileSync(path.join(themeDir, 'current.css'), 'utf8'), /AGW Blue Archive Display/);
        new Function(fs.readFileSync(path.join(themeDir, 'current.js'), 'utf8'));
        new Function(fs.readFileSync(path.join(themeDir, 'engine', 'ui-studio.js'), 'utf8'));
        assert.equal(fs.existsSync(path.join(themeDir, 'media', 'presets', 'ba-shiroko-dusk.jpg')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'media', 'presets', 'thumbs', 'ba-hina-piano.jpg')), true);
        assert.equal(runCli(['verify', '--asar', asarPath, '--theme-dir', themeDir]), 0);

        const hasLocalHinaVideo = fs.existsSync(path.resolve(__dirname, '..', 'assets', 'presets', 'ba-hina-piano.mp4'));
        if (hasLocalHinaVideo) {
            assert.equal(runCli(['set', 'ba-hina-piano', '--theme-dir', themeDir]), 0);
            assert.match(fs.readFileSync(path.join(themeDir, 'current.css'), 'utf8'), /#agw-bg-video/);
            assert.equal(runCli(['verify', '--asar', asarPath, '--theme-dir', themeDir]), 0);
        } else {
            const syncedPresets = JSON.parse(fs.readFileSync(path.join(themeDir, 'engine', 'presets.json'), 'utf8'));
            assert.equal(syncedPresets['ba-hina-piano'].missingAsset, true);
        }

        assert.equal(runCli(['set', 'ba-shiroko-dusk', '--theme-dir', themeDir]), 0);
        assert.equal(runCli(['verify', '--asar', asarPath, '--theme-dir', themeDir]), 0);

        assert.equal(runCli(['set', 'clean-light', '--theme-dir', themeDir]), 0);
        assert.match(fs.readFileSync(path.join(themeDir, 'current.css'), 'utf8'), /linear-gradient/);

        assert.equal(runCli(['set', vidPath, '--theme-dir', themeDir]), 0);
        assert.match(fs.readFileSync(path.join(themeDir, 'current.css'), 'utf8'), /#agw-bg-video/);

        assert.equal(runCli(['set', 'none', '--theme-dir', themeDir]), 0);
        assert.equal(fs.existsSync(path.join(themeDir, 'current.css')), false);

        assert.equal(runCli(['uninstall', '--asar', asarPath, '--theme-dir', themeDir]), 0);
        assert.equal(getAsarStatus(asarPath).patched, false);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('Self-contained engine repatch survives Antigravity app.asar updates while preserving config', () => {
    const { spawnSync } = require('child_process');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agw-repatch-'));
    try {
        const asarPath = path.join(tmp, 'app.asar');
        const themeDir = path.join(tmp, 'theme-data');
        buildMockAsar(asarPath, {
            'package.json': JSON.stringify({ name: 'antigravity', version: '2.40.0' }),
            'dist/utils.js': 'void loadHubWindowUrl(win, url, { skipBootstrapMint });\n'
        });

        assert.equal(runCli(['install', 'ba-shiroko-dusk', '--asar', asarPath, '--theme-dir', themeDir, '--dim', '0.46']), 0);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'asar-patcher.js')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'hook-body.js')), true);
        assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'cli.js')), true);
        if (process.platform === 'win32') {
            assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'launch-antigravity.vbs')), true);
            assert.equal(fs.existsSync(path.join(themeDir, 'engine', 'repatch-silent.vbs')), true);
            const winPaths = getWindowsAutoRepatchPaths();
            assert.equal(fs.existsSync(path.dirname(winPaths.desktopShortcut)), true, `Resolved Desktop folder must exist: ${winPaths.desktopShortcut}`);
            assert.equal(fs.existsSync(path.dirname(winPaths.startupShortcut)), true, `Resolved Startup folder must exist: ${winPaths.startupShortcut}`);
        }

        // Simulate Antigravity auto-update replacing app.asar and clearing .stock backup
        fs.rmSync(`${asarPath}.stock`, { force: true });
        fs.rmSync(`${asarPath}.stock.meta.json`, { force: true });
        buildMockAsar(asarPath, {
            'package.json': JSON.stringify({ name: 'antigravity', version: '2.41.1' }),
            'dist/utils.js': '// updated 2.41.1\nvoid loadHubWindowUrl(win, url, { skipBootstrapMint });\n'
        });
        assert.equal(getAsarStatus(asarPath).patched, false);

        // Run the copied standalone engine/cli.js (independent of repo dir!)
        const engineCli = path.join(themeDir, 'engine', 'cli.js');
        const res = spawnSync(process.execPath, [engineCli, 'repatch', '--asar', asarPath, '--theme-dir', themeDir], { encoding: 'utf8' });
        assert.equal(res.status, 0, res.stderr || res.stdout);
        const stAfter = getAsarStatus(asarPath);
        assert.equal(stAfter.patched, true);
        assert.equal(stAfter.hasBackup, true);
        assert.equal(stAfter.appVersion, '2.41.1');

        // User config preserved untouched
        const savedCfg = JSON.parse(fs.readFileSync(path.join(themeDir, 'config.json'), 'utf8'));
        assert.equal(savedCfg.dimDark, 0.46);
        assert.equal(savedCfg.wallpaperFile, 'media/presets/ba-shiroko-dusk.jpg');

        // Second repatch is an instant no-op
        const second = runRepatch(asarPath, themeDir, { quiet: true });
        assert.equal(second.action, 'already-patched');

        // Missing anchor on hypothetical future update exits gracefully in quiet mode
        buildMockAsar(asarPath, {
            'package.json': JSON.stringify({ name: 'antigravity', version: '9.9.9' }),
            'dist/utils.js': '// completely different entry'
        });
        assert.equal(runCli(['repatch', '--asar', asarPath, '--theme-dir', themeDir, '--quiet']), 0);
        assert.equal(getAsarStatus(asarPath).patched, false);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
