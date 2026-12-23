#!/usr/bin/env node
// A refused announce (already queued, too soon, no connection) always says why, so a held
// bottom bar never fails silently.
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

function page({ pending = false, recent = false, online = true }) {
    const toasts = [];
    const invoked = [];
    const context = {
        Date,
        window: {},
        showToast(text) { toasts.push(text); },
        showRateLimitedToast() { toasts.push('rate limited'); },
        RS: {
            invoke(name) { invoked.push(name); return new Promise(() => {}); }
        },
        _announcePending: pending,
        _lastAnnounceTime: recent ? Date.now() : 0,
        ANNOUNCE_COOLDOWN: 5000,
        _anyInterfaceOnline: online
    };
    vm.runInNewContext(functionSource('tryTriggerAnnounce'), context, { filename: 'settings.js' });
    return { context, toasts, invoked };
}

for (const [state, said] of [
    [{ pending: true }, 'Announce already queued'],
    [{ recent: true }, 'rate limited'],
    [{ online: false }, 'Connect to a server first.']
]) {
    const refused = page(state);
    assert.equal(refused.context.tryTriggerAnnounce(), false);
    assert.deepEqual(refused.toasts, [said]);
    assert.deepEqual(refused.invoked, []);
}

const fires = page({});
assert.equal(fires.context.tryTriggerAnnounce(), true);
assert.deepEqual(fires.invoked, ['trigger_announce']);
assert.deepEqual(fires.toasts, [], 'an announce that goes reports through its own result');

console.log('test_announce_refusal: ok');
