#!/usr/bin/env node
'use strict';

// Encrypted data this device has no key for: the copy, the phrase, backup, and
// start-over sheets, and what each sends. The same test in both apps.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'locked_data.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const WORDS = 'orbit lantern maple river candle quiet harbor window silver meadow copper violet';

function load(options = {}) {
    const calls = { invoke: [], toasts: [], done: 0, dialogs: [], nested: [] };
    class Node {
        constructor(tagName) {
            this.tagName = tagName;
            this.listeners = {};
            this.dataset = {};
            this.value = '';
            this.textContent = '';
            this.hidden = false;
            this.classes = [];
            this.classList = { add: name => this.classes.push(name), contains: name => this.classes.includes(name) };
        }
        addEventListener(name, fn) { this.listeners[name] = fn; }
        appendChild(child) { calls.nested.push(child); }
        remove() { this.removed = true; }
        focus() {}
        click() { if (options.file !== undefined) this.pick(); }
        pick() {
            this.files = options.file ? [{ arrayBuffer: () => Promise.resolve(Uint8Array.from(options.file).buffer) }] : [];
            this.listeners[options.file ? 'change' : 'cancel']();
        }
    }
    function dialog(opts) {
        const parts = {};
        const handle = {
            opts, modal: new Node('DIV'), dialog: new Node('DIV'), open: true,
            q(selector) {
                if (!parts[selector]) {
                    parts[selector] = new Node(selector === '#locked-phrase' ? 'TEXTAREA' : 'INPUT');
                    parts[selector].firstElementChild = new Node('DIV');
                }
                return parts[selector];
            },
            close() { if (opts.canClose && opts.canClose() === false) return; handle.open = false; }
        };
        calls.dialogs.push(handle);
        return handle;
    }
    const gate = new Node('DIV');
    const body = new Node('BODY');
    if (options.gated) body.classes.push('host-gated');
    const context = {
        navigator: { userAgent: options.userAgent || 'Macintosh' },
        document: {
            body,
            getElementById: id => id === 'host-gate' && options.gated ? gate : null,
            createElement: tag => { const node = new Node(tag.toUpperCase()); calls.input = node; return node; }
        },
        isIOS: () => /iPhone|iPad/.test(options.userAgent || ''),
        isAndroid: () => /Android/.test(options.userAgent || ''),
        escapeHtml: text => String(text),
        showToast: message => calls.toasts.push(message),
        TextDecoder, Uint8Array,
        atob: text => Buffer.from(text, 'base64').toString('latin1'),
        RS: {
            kit: { dialog, icon: () => '' },
            invoke(command, args) {
                calls.invoke.push([command, args && JSON.parse(JSON.stringify(args))]);
                const refused = options.refuse;
                return refused ? Promise.reject({ code: refused }) : Promise.resolve({});
            }
        }
    };
    if (options.android) {
        context.hasAndroidIdentityImportBridge = () => true;
        context.openIdentityBackupWithAndroid = options.android;
    }
    context.window = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'locked_data.js' });
    const last = () => calls.dialogs.at(-1);
    return {
        calls, last, locked: context.RS.lockedData, done: () => { calls.done++; },
        go: async () => { last().q('[data-locked="go"]').listeners.click(); await flush(); },
        error: () => last().q('[data-locked="error"]').hidden ? '' : last().q('[data-locked="error"]').firstElementChild.textContent,
        choose: async name => {
            last().dialog.listeners.click({ target: { closest: () => ({ getAttribute: () => name }) } });
            await flush();
        }
    };
}

const tests = {
    'the copy names the device': () => {
        const body = userAgent => load({ userAgent }).locked.lockedCopy().body.split(' doesn’t')[0];
        assert.deepEqual(['iPhone', 'iPad', 'Linux; Android 15', 'Macintosh'].map(body),
            ['This iPhone', 'This iPad', 'This phone', 'This computer']);
        assert.equal(load({ userAgent: 'iPhone' }).locked.keystoreCopy('Ratspeak').body,
            'This iPhone didn’t give Ratspeak the key. Nothing was changed.');
    },
    'a phrase is sent whole, once it has its words': async () => {
        const h = load();
        h.locked.enterPhrase(h.done);
        h.last().q('#locked-phrase').value = 'orbit lantern';
        h.last().q('#locked-phrase').listeners.input();
        assert.equal(h.last().q('#locked-phrase-count').textContent, '2 of 12 words');
        await h.go();
        assert.deepEqual([h.error(), h.calls.invoke.length], ['A recovery phrase is exactly 12 words.', 0]);
        h.last().q('#locked-phrase').value = '  ' + WORDS.replace(/ /g, '\n ') + ' ';
        await h.go();
        assert.deepEqual(h.calls.invoke, [['host_recover', { secret: WORDS, pin: null }]]);
        assert.deepEqual([h.calls.done, h.last().open], [1, false]);
    },
    'a refusal keeps the sheet and says why': async () => {
        for (const [refuse, said] of [
            ['no_such_identity', 'This phrase belongs to a different identity. Use the phrase of any identity that was on this device.'],
            ['not_a_key', 'This isn’t a recovery phrase. Check each word.'],
            ['busy', 'Something else is using your data. Try again in a moment.'],
            ['recover_failed', 'Your data couldn’t be opened. Nothing was changed.']
        ]) {
            const h = load({ refuse });
            h.locked.enterPhrase(h.done);
            h.last().q('#locked-phrase').value = WORDS;
            await h.go();
            assert.deepEqual([h.error(), h.last().open, h.calls.done], [said, true, 0], refuse);
            assert.equal(h.last().q('[data-locked="go"]').disabled, false);
        }
    },
    'a Ratspeak backup asks for its PIN after the file': async () => {
        const h = load({ file: Buffer.from(' {"format":"ratspeak.identity.v2"}\n') });
        h.locked.useBackup(h.done);
        await h.choose('ratspeak');
        assert.equal(h.last().opts.title, 'Unlock the backup');
        assert.equal(h.calls.input.removed, true);
        h.last().q('#locked-pin').value = '12345';
        await h.go();
        assert.equal(h.error(), 'PIN must be at least 6 characters.');
        h.last().q('#locked-pin').value = '123456';
        await h.go();
        assert.deepEqual(h.calls.invoke, [['host_recover', { secret: '{"format":"ratspeak.identity.v2"}', pin: '123456' }]]);
        assert.equal(h.calls.done, 1);
    },
    'a key file goes as text, or as hex when it is raw': async () => {
        for (const [file, secret] of [
            [Buffer.from('MFRGG===\n'), 'MFRGG==='],
            [Buffer.alloc(64, 0x41), '41'.repeat(64)],
            [Buffer.from([0xff, 0x01]), 'ff01']
        ]) {
            const h = load({ file });
            h.locked.useBackup(h.done);
            await h.choose('reticulum');
            assert.deepEqual(h.calls.invoke, [['host_recover', { secret, pin: null }]]);
            assert.equal(h.calls.done, 1);
        }
        const other = load({ file: Buffer.from('MFRGG==='), refuse: 'no_such_identity' });
        other.locked.useBackup(other.done);
        await other.choose('reticulum');
        assert.deepEqual([other.calls.toasts, other.calls.done],
            [['This key belongs to a different identity. Use the key of any identity that was on this device.'], 0]);
    },
    'the wrong kind of file, or none, sends nothing': async () => {
        for (const [name, file, toasts] of [
            ['ratspeak', Buffer.from('MFRGG==='), ['Choose a Ratspeak backup, a .rsi file.']],
            ['reticulum', Buffer.from('{}'), ['Choose an identity key, not a Ratspeak backup.']],
            ['ratspeak', null, []]
        ]) {
            const h = load({ file });
            h.locked.useBackup(h.done);
            await h.choose(name);
            assert.deepEqual([h.calls.invoke, h.calls.toasts, h.calls.dialogs.length], [[], toasts, 1]);
        }
    },
    'Ratspeak Core on Android reads the file through its own picker': async () => {
        const h = load({ android: () => Promise.resolve({ backupBase64: Buffer.from('MFRGG===').toString('base64') }) });
        h.locked.useBackup(h.done);
        await h.choose('reticulum');
        assert.deepEqual(h.calls.invoke, [['host_recover', { secret: 'MFRGG===', pin: null }]]);
        const cancelled = load({ android: () => Promise.reject(Object.assign(new Error('x'), { cancelled: true })) });
        cancelled.locked.useBackup(cancelled.done);
        await cancelled.choose('reticulum');
        assert.deepEqual([cancelled.calls.invoke, cancelled.calls.toasts], [[], []]);
    },
    'starting over deletes only on its button, and an iPhone waits for iCloud first': async () => {
        const h = load({ userAgent: 'iPhone' });
        h.locked.startOver(h.done);
        assert.match(h.last().opts.body, /iCloud Keychain/);
        assert.deepEqual(h.calls.invoke, []);
        await h.go();
        assert.deepEqual([h.calls.invoke, h.calls.done], [[['host_start_over', undefined]], 1]);
        const phone = load({ userAgent: 'Linux; Android 15' });
        phone.locked.startOver(phone.done);
        assert.doesNotMatch(phone.last().opts.body, /iCloud/);
    },
    'over Ratspeak’s gate the sheets sit inside it': () => {
        const h = load({ gated: true });
        h.locked.enterPhrase(h.done);
        h.locked.useBackup(h.done);
        assert.deepEqual(h.calls.nested, h.calls.dialogs.map(handle => handle.modal));
        assert(h.calls.dialogs.every(handle => handle.modal.classes.includes('is-over-gate')));
    }
};

(async () => {
    let failed = 0;
    for (const [name, run] of Object.entries(tests)) {
        try {
            await run();
            console.log('ok    ' + name);
        } catch (error) {
            failed++;
            console.error('FAIL  ' + name + '\n' + error.stack);
        }
    }
    if (failed) process.exit(1);
})();
