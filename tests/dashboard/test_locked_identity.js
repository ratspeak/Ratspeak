#!/usr/bin/env node
// A locked identity's data stays out of the page: the bootstrap waits for the
// unlock to load it, an auto-lock starts the page over, and a refusal while
// locked raises no toast.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const events = fs.readFileSync(path.join(js, 'tauri_events.js'), 'utf8');
const identity = fs.readFileSync(path.join(js, 'identity.js'), 'utf8');
const constants = fs.readFileSync(path.join(js, 'constants.js'), 'utf8');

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

const settle = () => new Promise(resolve => setImmediate(resolve));

function block(source, opening) {
    const start = source.indexOf(opening);
    assert.notEqual(start, -1, opening + ' must exist');
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated ' + opening);
}

async function toastsFor(code) {
    const toasts = [];
    const context = {
        RS: { invoke: () => Promise.reject(Object.assign(new Error('Unlock this identity first.'), { code })) },
        showToast(message) { toasts.push(message); }
    };
    vm.runInNewContext(block(constants, 'RS.invokeOrToast = function(') + ';',
        context, { filename: 'constants.js' });
    await context.RS.invokeOrToast('add_contact', {}, 'Could not add contact');
    return toasts;
}

async function boot(stage, progress = {}) {
    const calls = [];
    const record = name => function() { calls.push(name); return Promise.resolve(); };
    const context = {
        console,
        document: { getElementById: () => null },
        window: {},
        RS: {
            appLock: { arrived() { calls.push('appLock.arrived'); } },
            invoke(name) {
                calls.push(name);
                return name === 'api_startup_progress'
                    ? Promise.resolve({ stage: stage, hw_locked_kind: 'passcode', ...progress })
                    : Promise.resolve([]);
            }
        },
        showHwUnlock: record('showHwUnlock'),
        showToast(message, kind) { calls.push('toast:' + kind + ':' + message); },
        loadAppSettings: record('loadAppSettings'),
        loadIdentities: record('loadIdentities'),
        loadConversations: record('loadConversations'),
        reconcileActiveConversation: record('reconcileActiveConversation'),
        updateBlockedCount: record('updateBlockedCount'),
        loadPropagationStatus: record('loadPropagationStatus'),
        requestNotificationPermissionIfEnabled: record('requestNotificationPermissionIfEnabled'),
        PeersCache: { init: record('PeersCache.init') },
        lxmfActiveContact: 'ab'.repeat(16)
    };
    vm.runInNewContext([
        functionSource(events, '_rsBootstrapOnLoad'),
        functionSource(events, '_rsLoadIdentityViews'),
        '_rsBootstrapOnLoad();'
    ].join('\n'), context, { filename: 'tauri_events.js' });
    await settle();
    return calls;
}

(async () => {
    const identityReads = ['loadConversations', 'updateBlockedCount', 'loadPropagationStatus',
        'PeersCache.init', 'reconcileActiveConversation'];

    const locked = await boot('hw_locked');
    assert(locked.includes('showHwUnlock'), 'the PIN sheet');
    assert(locked.includes('loadAppSettings') && locked.includes('loadIdentities'));
    for (const read of identityReads) {
        assert(!locked.includes(read), read + ' waits for the unlock');
    }

    const ready = await boot('ready');
    assert(!ready.includes('showHwUnlock'));
    assert(ready.includes('appLock.arrived') && !locked.includes('appLock.arrived'));
    assert(!ready.some(call => call.startsWith('toast:')), 'no warning without one');

    // A drive that cannot lock the profile to one host is named at startup.
    const unlockable = await boot('ready', { profile_lock_warning: "This drive can't lock." });
    assert(unlockable.includes("toast:toast-warning:This drive can't lock."));
    for (const read of identityReads) assert(ready.includes(read), read + ' loads when unlocked');

    // The lock event: an auto-lock reloads, a lock at startup shows the sheet.
    const seen = { reloads: 0, sheets: [] };
    const listeners = {};
    vm.runInNewContext(
        identity.slice(identity.lastIndexOf("if (typeof RS !== 'undefined' && RS.listen) {")),
        {
            RS: { listen(name, fn) { listeners[name] = fn; } },
            window: { location: { reload() { seen.reloads++; } } },
            showHwUnlock(kind) { seen.sheets.push(kind); }
        },
        { filename: 'identity.js' }
    );
    listeners.hardware_locked({ kind: 'passcode', reason: 'secret_required' });
    assert.equal(seen.reloads, 0);
    assert.deepEqual(seen.sheets, ['passcode']);
    listeners.hardware_locked({ kind: 'passcode', reason: 'timeout' });
    assert.equal(seen.reloads, 1, 'an auto-lock starts the page over');
    assert.deepEqual(seen.sheets, ['passcode']);

    assert.deepEqual(await toastsFor('locked'), [], 'the PIN sheet answers a locked identity');
    assert.equal((await toastsFor('conflict')).length, 1);

    console.log('Locked identity tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
