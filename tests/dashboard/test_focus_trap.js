#!/usr/bin/env node
'use strict';

// A sheet's focus trap wraps over the controls a user can reach: a control
// inside an inert region keeps its layout box but is never a Tab stop.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dialogs = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'dialogs.js'), 'utf8');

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

const document = { activeElement: null };
function control(name, inertRegion) {
    return {
        name, disabled: false, tagName: 'BUTTON',
        getClientRects: () => [{}],
        closest: selector => (selector === '[inert]' ? inertRegion : null),
        focus() { document.activeElement = this; },
    };
}
const region = { inert: true };
const first = control('first', null);
const lastLive = control('last live', null);
const behindInert = control('behind inert', region);
const handlers = {};
const sheet = {
    querySelectorAll: () => [first, lastLive, behindInert],
    addEventListener: (type, fn) => { handlers[type] = fn; },
};

const context = {
    document,
    window: { RS: { ui: { prefersKeyboardFocus: () => true } } },
    isMobile: () => false,
};
context.RS = context.window.RS;
vm.runInNewContext('var _modalPreviousFocus = null;\n' + functionSource(dialogs, '_trapFocus') + '\n_trapFocus(sheet);',
    Object.assign(context, { sheet }), { filename: 'dialogs.js' });

assert.equal(document.activeElement, first, 'the sheet focuses its first control');

function tab(shiftKey) {
    const event = { key: 'Tab', shiftKey, prevented: false, preventDefault() { event.prevented = true; } };
    handlers.keydown(event);
    return event;
}

lastLive.focus();
assert.equal(tab(false).prevented, true, 'Tab from the last live control wraps');
assert.equal(document.activeElement, first, 'to the first control, skipping the inert one');

first.focus();
assert.equal(tab(true).prevented, true);
assert.equal(document.activeElement, lastLive, 'Shift+Tab from the first lands on the last live control');

console.log('Focus trap tests passed');
