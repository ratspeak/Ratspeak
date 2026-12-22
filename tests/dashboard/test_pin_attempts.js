#!/usr/bin/env node
'use strict';

// A hardware key's own PIN: the sheet says how many tries the key has left,
// and sends a locked key to Ratspeak Core.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const identity = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'identity.js'), 'utf8');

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

function load(reply) {
    const elements = new Map();
    const seen = { alerts: [], removed: 0, reloads: 0 };
    const get = id => {
        if (!elements.has(id)) {
            elements.set(id, {
                id, value: '', textContent: '', disabled: false, style: {},
                remove() { seen.removed++; elements.delete(id); }
            });
        }
        return elements.get(id);
    };
    const context = {
        window: { location: { reload() { seen.reloads++; } } },
        document: { getElementById: get },
        RS: { invoke: () => reply() },
        rsAlert(opts) { seen.alerts.push(opts); }
    };
    vm.runInNewContext(functionSource(identity, '_hwDoUnlock'),
        context, { filename: 'identity.js' });
    get('hw-unlock-overlay');
    get('hw-unlock-pin').value = '1234567';
    return { context, get, seen };
}

const failure = (remaining, locked) =>
    () => Promise.resolve({ ok: false, kind: 'hardware', error: 'Wrong PIN', locked, remaining });

(async () => {
    let h = load(failure(2, false));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.get('hw-unlock-error').textContent, 'Incorrect PIN — 2 attempts left.');
    assert.equal(h.get('hw-unlock-btn').disabled, false);

    h = load(failure(0, true));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.get('hw-unlock-error').textContent, 'This key is locked after too many wrong PINs. Reset it in Ratspeak Core.');
    assert.equal(h.get('hw-unlock-btn').disabled, true);

    h = load(() => Promise.resolve({ ok: true }));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.seen.reloads, 1);

    console.log('PIN attempt tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
