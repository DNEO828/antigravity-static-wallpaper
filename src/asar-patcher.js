'use strict';

if (require.main === module) {
    process.noAsar = true;
}

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const HOOK_START_MARKER = '/* === Antigravity Static Wallpaper Hook v3 === */';
const HOOK_END_MARKER = '/* === End Antigravity Static Wallpaper Hook === */';
const ANCHORS = [
    'void loadHubWindowUrl(win, url, { skipBootstrapMint });',
    'void win.loadURL(url);'
];
const ANCHOR_FALLBACK_RE = /void\s+(?:loadHubWindowUrl\s*\(\s*win\s*,[^;]*|win\.loadURL\s*\([^;]*)\)\s*;/;
const HOOK_BLOCK_RE = /\r?\n?\/\* === Antigravity Static Wallpaper Hook v\d+ === \*\/[\s\S]*?\/\* === End Antigravity Static Wallpaper Hook === \*\/\r?\n?/g;

const DEFAULT_HOOK_PATH = path.resolve(__dirname, 'hook-body.js');

/**
 * Return candidate app.asar locations for the current platform.
 * @returns {string[]}
 */
function getCandidateAsarPaths() {
    const candidates = [];
    if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
        candidates.push(
            path.join(localAppData, 'Programs', 'antigravity', 'resources', 'app.asar'),
            path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app.asar'),
            path.join(programFiles, 'Antigravity', 'resources', 'app.asar')
        );
    } else if (process.platform === 'darwin') {
        candidates.push(
            '/Applications/Antigravity.app/Contents/Resources/app.asar',
            path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar')
        );
    } else {
        candidates.push(
            '/opt/Antigravity/resources/app.asar',
            '/usr/lib/antigravity/resources/app.asar',
            '/usr/share/antigravity/resources/app.asar',
            path.join(os.homedir(), '.local', 'share', 'antigravity', 'resources', 'app.asar')
        );
    }
    return candidates;
}

/**
 * Find the first existing Antigravity app.asar path, or null.
 * @param {string | null} [explicitPath]
 * @returns {string | null}
 */
function detectAsarPath(explicitPath = null) {
    if (explicitPath) {
        const resolved = path.resolve(explicitPath);
        return fs.existsSync(resolved) ? resolved : null;
    }
    for (const candidate of getCandidateAsarPaths()) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }
    return null;
}

/**
 * Find the default Antigravity userData custom-theme directory.
 * @returns {string}
 */
function getThemeDataDir() {
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        return path.join(appData, 'Antigravity', 'custom-theme');
    }
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'custom-theme');
    }
    return path.join(os.homedir(), '.config', 'Antigravity', 'custom-theme');
}

function readExact(fd, length, position) {
    const buf = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
        const n = fs.readSync(fd, buf, offset, length - offset, position + offset);
        if (n <= 0) {
            throw new Error(`Unexpected EOF reading ASAR at position ${position + offset}`);
        }
        offset += n;
    }
    return buf;
}

function writeAll(fd, buf) {
    let offset = 0;
    while (offset < buf.length) {
        const n = fs.writeSync(fd, buf, offset, buf.length - offset);
        if (n <= 0) {
            throw new Error('Failed writing bytes to ASAR');
        }
        offset += n;
    }
}

function streamCopyBytes(inFd, outFd, startPos, totalBytes) {
    if (totalBytes <= 0) return;
    const chunkSize = 4 * 1024 * 1024;
    const chunk = Buffer.allocUnsafe(Math.min(chunkSize, totalBytes));
    let remaining = totalBytes;
    let pos = startPos;
    while (remaining > 0) {
        const toRead = Math.min(chunk.length, remaining);
        const n = fs.readSync(inFd, chunk, 0, toRead, pos);
        if (n <= 0) {
            throw new Error(`Unexpected EOF copying ASAR payload at position ${pos}`);
        }
        writeAll(outFd, chunk.subarray(0, n));
        pos += n;
        remaining -= n;
    }
}

function collectUtilsEntries(root) {
    const entries = [];
    function walk(node, relPath) {
        if (!node || typeof node !== 'object' || !node.files) return;
        for (const [name, child] of Object.entries(node.files)) {
            if (!child || typeof child !== 'object') continue;
            const nextRel = relPath ? `${relPath}/${name}` : name;
            if (child.files) {
                if (!nextRel.includes('node_modules')) walk(child, nextRel);
            } else if (name === 'utils.js' && child.offset !== undefined && child.size !== undefined) {
                entries.push({ relPath: nextRel, node: child });
            }
        }
    }
    walk(root, '');
    entries.sort((a, b) => {
        if (a.relPath === 'dist/utils.js') return -1;
        if (b.relPath === 'dist/utils.js') return 1;
        return a.relPath.localeCompare(b.relPath);
    });
    return entries;
}

function findAnchor(text) {
    for (const anchor of ANCHORS) {
        if (text.includes(anchor)) return anchor;
    }
    const match = text.match(ANCHOR_FALLBACK_RE);
    return match ? match[0] : null;
}

/**
 * Parse an ASAR archive header and locate dist/utils.js.
 * @param {string} filePath
 */
function parseAsar(filePath) {
    if (!fs.existsSync(filePath)) {
        throw new Error(`ASAR file not found: ${filePath}`);
    }
    const fd = fs.openSync(filePath, 'r');
    try {
        const stat = fs.fstatSync(fd);
        if (stat.size < 16) {
            throw new Error(`Invalid ASAR file (too small): ${filePath}`);
        }
        const prefix = readExact(fd, 16, 0);
        const u0 = prefix.readUInt32LE(0);
        const headerSizeField = prefix.readUInt32LE(4);
        const jsonLen = prefix.readUInt32LE(12);
        const dataStart = 8 + headerSizeField;
        if (u0 !== 4 || jsonLen === 0 || 16 + jsonLen > stat.size || dataStart > stat.size) {
            throw new Error(`Invalid ASAR header structure in ${filePath}`);
        }
        const headerJsonBuf = readExact(fd, jsonLen, 16);
        const tree = JSON.parse(headerJsonBuf.toString('utf8'));
        const candidates = collectUtilsEntries(tree);
        if (candidates.length === 0) {
            throw new Error('Could not find utils.js inside ASAR archive');
        }

        let selected = null;
        for (const item of candidates) {
            const offset = Number(item.node.offset);
            const size = Number(item.node.size);
            if (!Number.isFinite(offset) || !Number.isFinite(size) || offset < 0 || size <= 0 || dataStart + offset + size > stat.size) {
                continue;
            }
            const buf = readExact(fd, size, dataStart + offset);
            const content = buf.toString('utf8');
            if (findAnchor(content) || content.includes(HOOK_START_MARKER)) {
                selected = { ...item, offset, size, buf, content };
                break;
            }
            if (!selected) {
                selected = { ...item, offset, size, buf, content };
            }
        }
        if (!selected) {
            throw new Error('utils.js entry inside ASAR has invalid offset or size');
        }
        return {
            filePath,
            fileSize: stat.size,
            dataStart,
            tree,
            utilsPath: selected.relPath,
            utilsNode: selected.node,
            offset: selected.offset,
            size: selected.size,
            content: selected.content
        };
    } finally {
        fs.closeSync(fd);
    }
}

function stripHook(text) {
    return text.replace(HOOK_BLOCK_RE, '');
}

function writeRebuiltAsar(parsed, newUtilsStr, outputAsar) {
    const { filePath, fileSize, dataStart, tree, utilsNode, offset: oldOff, size: oldSize } = parsed;
    const newUtilsBuf = Buffer.from(newUtilsStr, 'utf8');
    const delta = newUtilsBuf.length - oldSize;

    utilsNode.size = newUtilsBuf.length;
    const blockSize = (utilsNode.integrity && Number(utilsNode.integrity.blockSize)) || 4194304;
    const blocks = [];
    for (let i = 0; i < newUtilsBuf.length; i += blockSize) {
        blocks.push(
            crypto
                .createHash('sha256')
                .update(newUtilsBuf.subarray(i, Math.min(i + blockSize, newUtilsBuf.length)))
                .digest('hex')
        );
    }
    utilsNode.integrity = {
        algorithm: 'SHA256',
        hash: crypto.createHash('sha256').update(newUtilsBuf).digest('hex'),
        blockSize,
        blocks
    };

    function shiftOffsets(node) {
        if (!node || !node.files) return;
        for (const child of Object.values(node.files)) {
            if (!child || typeof child !== 'object') continue;
            if (child.files) {
                shiftOffsets(child);
            } else if (child.offset !== undefined && Number(child.offset) > oldOff) {
                child.offset = String(Number(child.offset) + delta);
            }
        }
    }
    shiftOffsets(tree);

    const newJsonBuf = Buffer.from(JSON.stringify(tree), 'utf8');
    const pad = (4 - (newJsonBuf.length % 4)) % 4;
    const newPayloadSize = 4 + newJsonBuf.length + pad;
    const newH = 8 + newJsonBuf.length + pad;
    const headerBuf = Buffer.alloc(16 + newJsonBuf.length + pad, 0);
    headerBuf.writeUInt32LE(4, 0);
    headerBuf.writeUInt32LE(newH, 4);
    headerBuf.writeUInt32LE(newPayloadSize, 8);
    headerBuf.writeUInt32LE(newJsonBuf.length, 12);
    newJsonBuf.copy(headerBuf, 16);

    const tmpTarget = path.join(path.dirname(outputAsar), `.${path.basename(outputAsar)}.tmp.${process.pid}.${Date.now()}`);
    const inFd = fs.openSync(filePath, 'r');
    let outFd = fs.openSync(tmpTarget, 'w');
    try {
        writeAll(outFd, headerBuf);
        streamCopyBytes(inFd, outFd, dataStart, oldOff);
        writeAll(outFd, newUtilsBuf);
        const tailStart = dataStart + oldOff + oldSize;
        streamCopyBytes(inFd, outFd, tailStart, fileSize - tailStart);
        fs.fsyncSync(outFd);
        fs.closeSync(outFd);
        outFd = -1;
        fs.closeSync(inFd);
        fs.renameSync(tmpTarget, outputAsar);
    } catch (err) {
        if (outFd !== -1) {
            try { fs.closeSync(outFd); } catch (_e) {}
        }
        try { fs.closeSync(inFd); } catch (_e) {}
        try { fs.rmSync(tmpTarget, { force: true }); } catch (_e) {}
        if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
            const wrapped = new Error(`Cannot overwrite ${outputAsar} (${err.code}). Close Antigravity completely and try again.`);
            wrapped.code = err.code;
            throw wrapped;
        }
        throw err;
    }
}

function hashFileSha256(filePath) {
    const fd = fs.openSync(filePath, 'r');
    try {
        const hash = crypto.createHash('sha256');
        const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
        let pos = 0;
        for (;;) {
            const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
            if (n <= 0) break;
            hash.update(chunk.subarray(0, n));
            pos += n;
        }
        return hash.digest('hex');
    } finally {
        fs.closeSync(fd);
    }
}

function readAsarPackageVersion(parsed) {
    try {
        const pkgNode = parsed.tree && parsed.tree.files && parsed.tree.files['package.json'];
        if (!pkgNode || pkgNode.offset === undefined || pkgNode.size === undefined) return null;
        const offset = Number(pkgNode.offset);
        const size = Number(pkgNode.size);
        if (!Number.isFinite(offset) || !Number.isFinite(size) || offset < 0 || size <= 0 || size > 1024 * 1024) return null;
        const fd = fs.openSync(parsed.filePath, 'r');
        try {
            const raw = readExact(fd, size, parsed.dataStart + offset).toString('utf8');
            const parsedPkg = JSON.parse(raw);
            return typeof parsedPkg.version === 'string' ? parsedPkg.version : null;
        } finally {
            fs.closeSync(fd);
        }
    } catch (_e) {
        return null;
    }
}

function getBackupMetaPath(backupPath) {
    return `${backupPath}.meta.json`;
}

function readBackupMeta(backupPath) {
    const metaPath = getBackupMetaPath(backupPath);
    if (!fs.existsSync(metaPath)) return null;
    try {
        return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch (_e) {
        return null;
    }
}

function writeBackupMeta(backupPath, meta) {
    fs.writeFileSync(getBackupMetaPath(backupPath), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}

function isHookPresent(text) {
    return /\/\* === Antigravity Static Wallpaper Hook v\d+ === \*\//.test(text);
}

/**
 * Inspect whether app.asar is patched and has a stock backup.
 * @param {string} asarPath
 */
function getAsarStatus(asarPath) {
    const resolved = path.resolve(asarPath);
    const backupPath = `${resolved}.stock`;
    if (!fs.existsSync(resolved)) {
        return { exists: false, asarPath: resolved, backupPath, hasBackup: fs.existsSync(backupPath), patched: false, anchorFound: false };
    }
    const parsed = parseAsar(resolved);
    const patched = isHookPresent(parsed.content);
    const anchorFound = Boolean(findAnchor(stripHook(parsed.content)));
    return {
        exists: true,
        asarPath: resolved,
        backupPath,
        hasBackup: fs.existsSync(backupPath),
        patched,
        anchorFound,
        utilsPath: parsed.utilsPath,
        appVersion: readAsarPackageVersion(parsed)
    };
}

/**
 * Patch app.asar with the minimal wallpaper hook while keeping .stock synchronized with updates.
 * @param {string} asarPath
 * @param {string} [hookPath]
 */
function patchAsar(asarPath, hookPath = DEFAULT_HOOK_PATH) {
    const resolved = path.resolve(asarPath);
    const backupPath = `${resolved}.stock`;
    const parsed = parseAsar(resolved);
    const alreadyPatched = isHookPresent(parsed.content);
    const cleanUtils = stripHook(parsed.content);
    const anchor = findAnchor(cleanUtils);
    if (!anchor) {
        throw new Error(`Could not find loadHubWindowUrl anchor in ${parsed.utilsPath}`);
    }

    const appVersion = readAsarPackageVersion(parsed);
    let meta = readBackupMeta(backupPath);

    // Always refresh .stock when patching a clean app.asar (prevents stale backup after app updates)
    if (!alreadyPatched) {
        fs.copyFileSync(resolved, backupPath);
        meta = {
            version: appVersion,
            stockSha256: hashFileSha256(resolved),
            utilsPath: parsed.utilsPath,
            savedAt: new Date().toISOString()
        };
    }

    const hookBody = fs.readFileSync(hookPath, 'utf8').replace(/\r\n/g, '\n').trimEnd();
    const newUtils = cleanUtils.replace(anchor, `${anchor}\n${hookBody}`);
    writeRebuiltAsar(parsed, newUtils, resolved);

    if (meta && fs.existsSync(backupPath)) {
        meta.patchedSha256 = hashFileSha256(resolved);
        meta.updatedAt = new Date().toISOString();
        writeBackupMeta(backupPath, meta);
    }

    return { asarPath: resolved, backupPath, utilsPath: parsed.utilsPath, alreadyPatched };
}

/**
 * Restore app.asar from app.asar.stock if it matches the active version, otherwise strip hook in-place.
 * @param {string} asarPath
 */
function restoreAsar(asarPath) {
    const resolved = path.resolve(asarPath);
    const backupPath = `${resolved}.stock`;
    const metaPath = getBackupMetaPath(backupPath);
    const parsed = parseAsar(resolved);
    const patched = isHookPresent(parsed.content);

    if (!patched) {
        if (fs.existsSync(backupPath)) fs.rmSync(backupPath, { force: true });
        if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
        return { restoredFromBackup: false, alreadyClean: true, asarPath: resolved };
    }

    if (fs.existsSync(backupPath)) {
        const meta = readBackupMeta(backupPath);
        let backupMatchesCurrent = true;
        if (meta && meta.patchedSha256) {
            const currentHash = hashFileSha256(resolved);
            const backupHash = meta.stockSha256 ? hashFileSha256(backupPath) : null;
            if (currentHash !== meta.patchedSha256 || (meta.stockSha256 && backupHash !== meta.stockSha256)) {
                backupMatchesCurrent = false;
            }
        }
        if (backupMatchesCurrent) {
            try {
                fs.copyFileSync(backupPath, resolved);
                fs.rmSync(backupPath, { force: true });
                if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
                return { restoredFromBackup: true, asarPath: resolved };
            } catch (err) {
                if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
                    const wrapped = new Error(`Cannot restore ${resolved} (${err.code}). Close Antigravity completely and try again.`);
                    wrapped.code = err.code;
                    throw wrapped;
                }
                throw err;
            }
        }
        // Stale or tampered .stock backup: strip hook in-place instead of downgrading app.asar
        const cleanUtils = stripHook(parsed.content);
        writeRebuiltAsar(parsed, cleanUtils, resolved);
        fs.rmSync(backupPath, { force: true });
        if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
        return { restoredFromBackup: false, staleBackupSkipped: true, alreadyClean: false, asarPath: resolved };
    }

    const cleanUtils = stripHook(parsed.content);
    writeRebuiltAsar(parsed, cleanUtils, resolved);
    if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
    return { restoredFromBackup: false, alreadyClean: false, asarPath: resolved };
}

module.exports = {
    HOOK_START_MARKER,
    HOOK_END_MARKER,
    getCandidateAsarPaths,
    detectAsarPath,
    getThemeDataDir,
    parseAsar,
    getAsarStatus,
    patchAsar,
    restoreAsar
};
