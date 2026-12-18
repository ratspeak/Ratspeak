#!/usr/bin/env node
// A desktop save reports how it ended: the shell tells the page whether its
// save dialog was cancelled or the file was written, so a QR save says
// "saved" only when it was, says nothing when cancelled, and says so on failure.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const js = path.join(root, 'dashboard', 'static', 'js');
const identitySource = fs.readFileSync(path.join(js, 'identity.js'), 'utf8');
const contactSource = fs.readFileSync(path.join(js, 'contact_card.js'), 'utf8');
const shellSource = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');

function functionSource(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated ' + name);
}

function load({ desktop = true } = {}) {
    const seen = { order: [], toasts: [], handlers: [], unlistened: 0, revoked: [] };
    const context = {
        setTimeout(callback, ms) {
            const timer = setTimeout(callback, ms);
            timer.unref();
            return timer;
        },
        clearTimeout,
        Promise,
        Uint8Array,
        Blob: function Blob() {},
        URL: {
            createObjectURL: () => 'blob:tauri://localhost/1',
            revokeObjectURL(url) { seen.revoked.push(url); }
        },
        document: {
            createElement() {
                return { style: {}, click() { seen.order.push('click:' + this.href); }, remove() {} };
            },
            body: { appendChild() {} }
        },
        navigator: {},
        hasAndroidIdentityDocumentBridge: () => false,
        isTauriDesktop: () => desktop,
        showToast(...args) { seen.toasts.push(args); },
        window: {},
        RS: {
            listen(name, handler) {
                seen.order.push('listen:' + name);
                seen.handlers.push(handler);
                return Promise.resolve(() => { seen.unlistened += 1; });
            }
        }
    };
    context.window.RS = context.RS;
    vm.runInNewContext([
        functionSource(identitySource, 'desktopDownloadResult'),
        functionSource(identitySource, 'saveBytesToUserFile'),
        functionSource(contactSource, 'saveQrBlob'),
        functionSource(contactSource, 'announceQrSave')
    ].join('\n'), context, { filename: 'desktop-save.js' });
    return { context, seen };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const blob = { arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) };

async function saveEndingWith(status) {
    const h = load();
    const saving = h.context.saveQrBlob(blob, 'card.png').then(h.context.announceQrSave);
    await settle();
    // The page listens before the download starts, and says nothing yet.
    assert.deepEqual(h.seen.order, ['listen:download_result', 'click:blob:tauri://localhost/1']);
    h.seen.handlers[0]({ url: 'blob:tauri://localhost/2', status: 'saved' });
    await settle();
    assert.deepEqual(h.seen.toasts, [], 'another download\'s report is not this one\'s');
    h.seen.handlers[0]({ url: 'blob:tauri://localhost/1', status });
    return { saving, h };
}

(async () => {
    let run = await saveEndingWith('saved');
    await run.saving;
    assert.deepEqual(run.h.seen.toasts, [['QR image saved', 'toast-success', 2500]]);
    assert.equal(run.h.seen.unlistened, 1);
    assert.deepEqual(run.h.seen.revoked, ['blob:tauri://localhost/1']);

    run = await saveEndingWith('cancelled');
    await run.saving;
    assert.deepEqual(run.h.seen.toasts, [], 'a cancelled dialog says nothing');

    run = await saveEndingWith('failed');
    await assert.rejects(run.saving, /Couldn't save the QR image/);
    assert.deepEqual(run.h.seen.toasts, [], 'a failed save never says it saved');

    // A browser off the desktop gets no report, so the save starts and resolves at once.
    const web = load({ desktop: false });
    const result = await web.context.saveBytesToUserFile(new Uint8Array([1]), 'card.png', 'image/png');
    assert.deepEqual(web.seen.order, ['click:blob:tauri://localhost/1']);
    assert.equal(result.status, null);

    // The shell reports each ending under the download's URL.
    const start = shellSource.indexOf('window.on_download(');
    assert.notEqual(start, -1, 'the shell handles downloads');
    const shell = shellSource.slice(start, shellSource.indexOf('window.build()', start));
    for (const piece of ['"download_result"', 'report(&url, "cancelled")',
        'report(&url, if success { "saved" } else { "failed" })']) {
        assert(shell.includes(piece), 'the shell must report ' + piece);
    }

    console.log('desktop save result: ok');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
