#!/usr/bin/env node
// Settings › General › Close button (Windows): shown only on Windows desktop, read from and
// saved through this window's own shell (never the host), and put back on a refusal.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(dashboard, file), 'utf8');
const settings = read('static/js/settings.js');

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

function varSource(name) {
    const match = settings.match(new RegExp('^var ' + name + ' = [^;]+;', 'm'));
    assert(match, name + ' must exist');
    return match[0];
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function load(userAgent, replies) {
    const seen = { invoked: [], toasts: [] };
    function radio(value) {
        return {
            value, disabled: false, attrs: { role: 'radio', 'data-value': value, 'aria-checked': 'false' },
            getAttribute(name) { return this.attrs[name]; },
            setAttribute(name, v) { this.attrs[name] = String(v); },
            closest(selector) { return selector === '[role="radio"]' ? this : null; }
        };
    }
    const buttons = ['ask', 'tray', 'quit'].map(radio);
    const seg = {
        listeners: {},
        querySelectorAll: () => buttons,
        addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
        pick(value) {
            const target = buttons.find(b => b.value === value);
            (this.listeners.click || []).forEach(fn => fn({ target }));
        }
    };
    const row = { hidden: true };
    const nodes = { 'settings-close-button-row': row, 'settings-close-button-seg': seg };
    const checked = () => buttons.filter(b => b.attrs['aria-checked'] === 'true').map(b => b.value);
    const context = {
        document: { getElementById: id => nodes[id] || null, activeElement: null },
        window: { __RATSPEAK_DESKTOP__: true },
        navigator: { userAgent },
        showToast(...args) { seen.toasts.push(args); },
        RS: {
            invoke(name, args) {
                seen.invoked.push(args === undefined ? [name] : [name, JSON.parse(JSON.stringify(args))]);
                const reply = (replies[name] || []).shift();
                return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
            }
        }
    };
    vm.runInNewContext([
        varSource('_settingsCloseButtonBound'),
        varSource('_settingsCloseButtonAction'),
        varSource('_CLOSE_BUTTON_ACTIONS'),
        functionSource('_settingsSyncSeg'),
        functionSource('_settingsBindSeg'),
        'function syncSettingsWindowBlock() {}',
        functionSource('closeButtonRowApplies'),
        functionSource('syncCloseButtonToggleState'),
        functionSource('setCloseButtonAction'),
        functionSource('adoptCloseButtonActionFromBackend'),
        functionSource('initCloseButtonToggle'),
        'this.init = initCloseButtonToggle;'
    ].join('\n'), context);
    return { context, row, seg, checked, seen };
}

(async () => {
    // Not Windows: no row, no reads.
    {
        const { context, row, seen } = load('Mozilla/5.0 (Macintosh)', {});
        context.init();
        assert.equal(row.hidden, true);
        assert.deepEqual(seen.invoked, []);
    }

    // Windows: the row shows the stored choice, read from this window's shell.
    {
        const { context, row, seg, checked, seen } = load('Mozilla/5.0 (Windows NT 10.0)', {
            close_button_action: [{ close_button_action: 'tray' }],
            set_close_button_action: [{ close_button_action: 'quit' }, new Error('disk')]
        });
        context.init();
        await settle();
        assert.equal(row.hidden, false);
        assert.deepEqual(seen.invoked[0], ['close_button_action']);
        assert.deepEqual(checked(), ['tray']);

        seg.pick('quit');
        await settle();
        assert.deepEqual(seen.invoked[1], ['set_close_button_action', { mode: 'quit' }]);
        assert.deepEqual(checked(), ['quit']);

        // A refused save puts the previous choice back and says so.
        seg.pick('ask');
        await settle();
        assert.deepEqual(seen.invoked[2], ['set_close_button_action', { mode: 'ask' }]);
        assert.deepEqual(checked(), ['quit']);
        assert.equal(seen.toasts.length, 1);

        // Binding happens once.
        context.init();
        await settle();
        assert.equal(seg.listeners.click.length, 1);
    }

    // An unknown stored value reads as Ask.
    {
        const { context, checked } = load('Windows', { close_button_action: [{ close_button_action: 'exit' }] });
        context.init();
        await settle();
        assert.deepEqual(checked(), ['ask']);
    }

    // The window answers these itself, so they work while Ratspeak Core is stopped.
    const state = read('static/js/state.js');
    for (const name of ['close_button_action', 'set_close_button_action']) {
        assert(state.includes(`'${name}'`), `${name} must be a local command`);
    }
    assert(read('static/js/nav.js').includes("initCloseButtonToggle === 'function') initCloseButtonToggle();"));
    console.log('close button: ok');
})().catch(error => { console.error(error); process.exit(1); });
