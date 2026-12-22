#!/usr/bin/env node
'use strict';

// Saving and viewing a recovery phrase, and the note that it was saved. The same test in both apps.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'recovery_phrase.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const WORDS = 'orbit lantern maple river candle quiet harbor window silver meadow copper violet';
const HASH = 'ab'.repeat(16);

function load(options = {}) {
    const calls = { invoke: [], toasts: [], loads: 0, asked: [], placed: 0, diag: 0 };
    const h = { calls, dialog: null };
    function part(opts, selector) {
        const id = selector.replace(/^[#.]/, '');
        if (!opts.body.includes(id) && !opts.foot.includes(id)) return null;
        const classes = new Set(['is-covered']);
        return {
            listeners: {}, checked: false, hidden: /id="recovery-backup-copy" hidden/.test(opts.body),
            disabled: id === 'recovery-backup-done' && / disabled>/.test(opts.foot), removed: false,
            classList: { remove: name => classes.delete(name), contains: name => classes.has(name) },
            addEventListener(type, fn) { this.listeners[type] = fn; },
            querySelector: () => ({ removeAttribute() {} }),
            focus() {}, remove() { this.removed = true; }
        };
    }
    const RS = {
        kit: {
            icon: () => '',
            dialog(opts) {
                const parts = {};
                h.dialog = {
                    opts, open: true,
                    q: selector => (selector in parts ? parts[selector] : (parts[selector] = part(opts, selector))),
                    close() { this.open = false; opts.onClose(); }
                };
                return h.dialog;
            }
        },
        lockedData: { placeOverGate: () => { calls.placed++; } },
        diag() { calls.diag++; },
        invoke(name, args) {
            calls.invoke.push([name, JSON.parse(JSON.stringify(args))]);
            if (options.refuse === name) return Promise.reject(new Error('Not now'));
            return Promise.resolve(name === 'reveal_identity_mnemonic' ? { mnemonic: WORDS } : { ok: true });
        }
    };
    const context = {
        RS,
        escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
        identityDisplayName: ident => ident.display_name,
        loadIdentities: () => { calls.loads++; },
        showToast: message => calls.toasts.push(message),
        authorizeIdentityKey(target, opts, send) { calls.asked.push(opts); return options.decline ? Promise.resolve(null) : send({ confirmed: true }); }
    };
    context.window = context;
    vm.runInNewContext(source, context, { filename: 'recovery_phrase.js' });
    h.phrase = RS.recoveryPhrase;
    h.words = () => [...h.dialog.opts.body.matchAll(/<li>(\w+)<\/li>/g)].map(match => match[1]).join(' ');
    return h;
}

const ident = extra => Object.assign({ hash: HASH, display_name: 'Rat <One>', has_mnemonic: true, backup: 'unsaved' }, extra);
const NOTED = ['set_identity_backup', { hash: HASH, backup: 'saved' }];

const tests = {
    'saving shows the words and is noted only once they are confirmed': async () => {
        const h = load();
        h.phrase.view(ident());
        await flush();
        assert.match(h.calls.asked[0].message, /Rat <One>/);
        assert.equal(h.words(), WORDS);
        assert.equal(h.dialog.opts.locked, false, 'it can wait');
        assert.match(h.dialog.opts.body, /Rat &lt;One>/);
        const done = h.dialog.q('#recovery-backup-done'), confirm = h.dialog.q('#recovery-backup-confirm');
        assert.equal(done.disabled, true);
        done.listeners.click();
        assert.equal(h.dialog.open, true);
        confirm.checked = true;
        confirm.listeners.change();
        done.listeners.click();
        await flush();
        assert.equal(h.dialog.open, false);
        assert.deepEqual(h.calls.invoke.slice(1), [NOTED]);
        assert.equal(h.calls.loads, 1, 'the pages follow');
    },
    'closing without confirming leaves it unsaved': async () => {
        const h = load();
        h.phrase.view(ident());
        await flush();
        h.dialog.close();
        await flush();
        assert.equal(h.calls.invoke.length, 1);
    },
    'viewing a saved one, or one from an older host, is covered and notes nothing': async () => {
        for (const backup of ['saved', undefined]) {
            const h = load();
            h.phrase.view(ident({ backup }));
            await flush();
            assert.match(h.dialog.opts.body, /is-covered/);
            assert.equal(h.dialog.q('#recovery-backup-confirm'), null);
            h.dialog.q('.ui-phrase-cover').listeners.click();
            assert.equal(h.dialog.q('#recovery-backup-shell').classList.contains('is-covered'), false);
            h.dialog.q('#recovery-backup-done').listeners.click();
            assert.equal(h.calls.invoke.length, 1);
        }
    },
    'declining, a refusal, and a hardware key show nothing': async () => {
        const declined = load({ decline: true });
        declined.phrase.view(ident());
        await flush();
        assert.deepEqual([declined.dialog, declined.calls.invoke], [null, []]);
        const refused = load({ refuse: 'reveal_identity_mnemonic' });
        refused.phrase.view(ident());
        await flush();
        assert.deepEqual([refused.dialog, refused.calls.toasts], [null, ['Not now']]);
        const hardware = load();
        hardware.phrase.view(ident({ is_hardware: true }));
        await flush();
        assert.deepEqual(hardware.calls.asked, []);
    },
    'a new identity saves straight from the tap': async () => {
        const h = load();
        let saved = 0;
        h.phrase.save(ident(), () => { saved++; });
        await flush();
        assert.deepEqual([h.calls.asked, h.calls.placed], [[], 1]);
        h.dialog.q('#recovery-backup-confirm').checked = true;
        h.dialog.q('#recovery-backup-confirm').listeners.change();
        h.dialog.q('#recovery-backup-done').listeners.click();
        await flush();
        assert.deepEqual([saved, h.calls.invoke[1]], [1, NOTED]);
    },
    'the reminder shows for the identity in use until it is saved or closed': () => {
        const { phrase } = load();
        const html = extra => phrase.reminder(ident(Object.assign({ is_active: true }, extra)));
        assert(html().includes('<b>Save your recovery phrase.</b> Without it, you could lose Rat &lt;One> and your messages.'));
        assert(html().includes('data-identity-action="reminder-phrase">Save phrase<'));
        assert(html().includes('data-identity-action="reminder-dismiss" aria-label="Dismiss"'));
        assert(html({ has_mnemonic: false }).includes('data-identity-action="reminder-export">Save backup<'));
        for (const quiet of [{ backup: 'dismissed' }, { backup: 'saved' }, { backup: undefined }, { is_hardware: true }, { is_active: false }]) {
            assert.equal(html(quiet), '', JSON.stringify(quiet));
        }
        assert.equal(phrase.reminder(null), '');
    },
    'what counts as unsaved': async () => {
        const { phrase } = load();
        assert.deepEqual(['unsaved', 'dismissed', 'saved', undefined].map(backup => phrase.unsaved(ident({ backup }))), [true, true, false, false]);
        assert.equal(phrase.unsaved(ident({ is_hardware: true })), false);
        assert.equal(phrase.unsaved(null), false);
        const h = load({ refuse: 'set_identity_backup' });
        await h.phrase.note(HASH, 'dismissed');
        assert.deepEqual([h.calls.loads, h.calls.diag], [0, 1]);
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
    process.exit(failed ? 1 : 0);
})();
