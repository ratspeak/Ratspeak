#!/usr/bin/env node
// The iPhone app's WebView cancels a download link, so a QR image saved from
// the paper or contact sheet goes to Photos, and nothing else claims a save.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const slice = (file, from, to) => {
    const source = fs.readFileSync(path.join(js, file), 'utf8');
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${file}: ${from}`);
    return source.slice(start, end);
};
const code = [
    slice('state.js', 'function isIOS()', 'function isTauriMobile()'),
    slice('state.js', 'function _rsNativeIosSavePhoto(', 'function _rsSaveStoredFileNative('),
    slice('identity.js', 'function bytesToBase64(', '// Without Ratspeak Core this app'),
].join('\n');

function load({ ios }) {
    const calls = [];
    const clicks = [];
    const window = {
        __RATSPEAK_IOS__: ios,
        RS: { invoke: (command, args) => { calls.push({ command, args }); return Promise.resolve(); } },
    };
    const context = {
        window,
        navigator: { userAgent: ios ? 'Mozilla/5.0 (iPhone)' : 'Mozilla/5.0 (Macintosh)', platform: 'iPhone', maxTouchPoints: 5 },
        hasAndroidBridge: () => false,
        btoa: value => Buffer.from(value, 'binary').toString('base64'),
        Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts.type; } },
        URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
        setTimeout: () => 0,
        document: {
            createElement: () => ({ style: {}, click() { clicks.push(this.download); }, remove() {} }),
            body: { appendChild() {} },
        },
    };
    vm.createContext(context);
    vm.runInContext(code, context);
    return { save: context.saveBytesToUserFile, calls, clicks };
}

(async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const ios = load({ ios: true });
    const saved = await ios.save(png, 'paper.png', 'image/png');
    assert.equal(saved.method, 'photos');
    assert.deepEqual(ios.clicks, [], 'no download link on iPhone');
    assert.equal(ios.calls.length, 1);
    assert.equal(ios.calls[0].command, 'save_image_to_photos');
    assert.equal(ios.calls[0].args.mime, 'image/png');
    assert.equal(ios.calls[0].args.dataBase64, Buffer.from(png).toString('base64'));

    await assert.rejects(ios.save(png, 'x.bin', 'application/octet-stream'), /isn’t available/);
    assert.deepEqual(ios.clicks, [], 'never a fake save');

    const desktop = load({ ios: false });
    assert.equal((await desktop.save(png, 'paper.png', 'image/png')).method, 'download');
    assert.deepEqual(desktop.clicks, ['paper.png']);
    assert.deepEqual(desktop.calls, []);

    console.log('ios byte save: 3 passed');
})().catch(error => { console.error(error); process.exit(1); });
