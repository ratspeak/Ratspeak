#!/usr/bin/env node
// While the announce tip shows, a refused announce (already queued, too soon,
// no connection) tells the tip instead of a toast, so a held bottom bar never
// fails silently. Without the tip, the toasts stay.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const settings = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'settings.js'), 'utf8');

function functionSource(name) {
    const start = settings.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let index = settings.indexOf('{', start); index < settings.length; index++) {
        if (settings[index] === '{') depth++;
        if (settings[index] === '}' && --depth === 0) return settings.slice(start, index + 1);
    }
    throw new Error('unterminated ' + name);
}

function page({ tip, pending = false, recent = false, online = true }) {
    const told = [];
    const toasts = [];
    const invoked = [];
    const context = {
        Date,
        CustomEvent: function(type, init) { this.type = type; this.detail = init && init.detail; },
        window: { dispatchEvent(event) { told.push(event); } },
        showToast(text) { toasts.push(text); },
        showRateLimitedToast() { toasts.push('rate limited'); },
        RS: {
            firstRun: { showing: () => tip },
            invoke(name) { invoked.push(name); return new Promise(() => {}); }
        },
        _announcePending: pending,
        _lastAnnounceTime: recent ? Date.now() : 0,
        ANNOUNCE_COOLDOWN: 5000,
        _anyInterfaceOnline: online
    };
    vm.runInNewContext(functionSource('tryTriggerAnnounce'), context, { filename: 'settings.js' });
    return { context, told, toasts, invoked };
}

const cases = [
    [{ pending: true }, { success: true, error: 'already_queued' }],
    [{ recent: true }, { success: false, error: 'cooldown' }],
    [{ online: false }, { success: false, error: 'no_interfaces' }],
];

for (const [state, expected] of cases) {
    const shown = page(Object.assign({ tip: true }, state));
    assert.equal(shown.context.tryTriggerAnnounce(), false);
    assert.equal(shown.told.length, 1, JSON.stringify(state) + ' tells the tip');
    assert.equal(shown.told[0].type, 'ratspeak-manual-announce-result');
    assert.deepEqual(JSON.parse(JSON.stringify(shown.told[0].detail)), expected);
    assert.deepEqual(shown.toasts, [], 'no toast while the tip carries the result');

    const hidden = page(Object.assign({ tip: false }, state));
    assert.equal(hidden.context.tryTriggerAnnounce(), false);
    assert.equal(hidden.told.length, 0);
    assert.equal(hidden.toasts.length, 1, 'without the tip, a toast says why');
}

const offline = page({ tip: false, online: false });
offline.context.tryTriggerAnnounce();
assert.equal(offline.toasts[0], 'Connect to a server first.');

const fires = page({ tip: true });
assert.equal(fires.context.tryTriggerAnnounce(), true);
assert.deepEqual(fires.invoked, ['trigger_announce']);
assert.equal(fires.told.length, 0, 'an announce that goes reports through its own result');

console.log('test_announce_refusal_tip: ok');
