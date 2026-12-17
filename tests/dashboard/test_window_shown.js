#!/usr/bin/env node
// A hidden desktop window: the shell's word (host_state's window_shown, then each window_shown
// event) marks the page, CSS pauses every animation, and showing it again announces itself
// (rs-window-shown) so periodic refreshes catch up.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..', 'dashboard', 'static');
const state = fs.readFileSync(path.join(root, 'js', 'state.js'), 'utf8');
const block = state.slice(state.indexOf("// This app's window shown or hidden"));
const css = fs.readFileSync(path.join(root, 'css', '12-animations.css'), 'utf8');

async function page(desktop, initial, focused) {
    const attrs = new Set();
    const shownEvents = [];
    let listener = null;
    const domListeners = {};
    const context = {
        Promise, Event: function(type) { this.type = type; },
        document: {
            hidden: false,
            hasFocus: () => !!focused,
            documentElement: {
                hasAttribute: name => attrs.has(name),
                toggleAttribute: (name, on) => { if (on) attrs.add(name); else attrs.delete(name); }
            }
        },
        __RATSPEAK_DESKTOP__: desktop,
        __TAURI_INTERNALS__: { invoke: name => Promise.resolve(name === 'host_state' ? { state: 'ready', window_shown: initial } : null) },
        dispatchEvent: e => shownEvents.push(e.type),
        addEventListener: (type, fn) => { (domListeners[type] = domListeners[type] || []).push(fn); },
        RS: { listen: (name, fn) => { if (name === 'window_shown') listener = fn; return Promise.resolve(); } }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(block, context);
    await new Promise(r => setTimeout(r, 0));
    const fire = type => (domListeners[type] || []).forEach(fn => fn());
    return { context, attrs, shownEvents, emit: shown => listener({ shown }), fire };
}

(async () => {
    const p = await page(true, false);
    assert.equal(p.context.RS.windowShown(), false, 'a window that starts hidden at sign-in reads hidden at once');
    assert(p.attrs.has('data-window-hidden'));
    p.emit(true);
    assert.equal(p.context.RS.windowShown(), true);
    assert.deepEqual(p.shownEvents, ['rs-window-shown'], 'showing it again announces it once');
    p.emit(true);
    assert.deepEqual(p.shownEvents, ['rs-window-shown'], 'not again while it stays shown');
    p.emit(false);
    assert.equal(p.context.RS.windowShown(), false);

    // A window read as hidden at launch, then focused, is on screen: its dialogs must draw.
    const focused = await page(true, false);
    assert.equal(focused.context.RS.windowShown(), false);
    focused.fire('focus');
    assert.equal(focused.context.RS.windowShown(), true, 'focus clears a stale hidden mark');
    assert.deepEqual(focused.shownEvents, ['rs-window-shown']);

    // A reload while focused can leave the link unseen; a focused window still reads shown.
    const reloaded = await page(true, false, true);
    assert.equal(reloaded.context.RS.windowShown(), true, 'a focused window is shown despite a stale read');

    const web = await page(false, false);
    assert.equal(web.context.RS.windowShown(), true, 'a browser page has no shell word to wait for');

    assert(/html\[data-window-hidden\] \*,\nhtml\[data-window-hidden\] \*::before,\nhtml\[data-window-hidden\] \*::after \{ animation-play-state: paused !important; \}/.test(css),
        'every animation pauses while hidden');
    console.log('Window shown checks passed');
})().catch(e => { console.error(e); process.exit(1); });
