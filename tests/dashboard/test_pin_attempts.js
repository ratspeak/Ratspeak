#!/usr/bin/env node
'use strict';

// Wrong PINs in Ratspeak's PIN sheet: from three tries left it shows Ratspeak
// Core's warning, and the PIN that erases the identity closes the sheet for a
// notice that says what restores it.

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
    vm.runInNewContext("var _hwLockedKind = 'passcode';\n" + functionSource(identity, '_hwDoUnlock'),
        context, { filename: 'identity.js' });
    get('hw-unlock-overlay');
    get('hw-unlock-pin').value = 'wrong-pin';
    return { context, get, seen };
}

const failure = (error, remaining) =>
    () => Promise.resolve({ ok: false, kind: 'passcode', error, locked: false, remaining });

(async () => {
    let h = load(failure('Incorrect PIN', undefined));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.get('hw-unlock-error').textContent, 'Incorrect PIN.');

    const warning = 'Incorrect PIN. 3 tries left before this identity is erased. It has no recovery phrase, so only a backup restores it.';
    h = load(failure(warning, 3));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.get('hw-unlock-error').textContent, warning);
    assert.equal(h.get('hw-unlock-btn').disabled, false);

    const erased = 'Too many wrong PINs, so this identity was erased. Its recovery phrase restores it.';
    h = load(() => Promise.reject(Object.assign(new Error(erased), { code: 'identity_erased' })));
    h.context._hwDoUnlock();
    await settle();
    assert.equal(h.seen.removed, 1, 'the sheet of an erased identity goes');
    assert.deepEqual(h.seen.alerts.map(a => [a.title, a.message]), [['Identity erased', erased]]);
    assert.equal(h.seen.reloads, 0);

    console.log('PIN attempt tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
