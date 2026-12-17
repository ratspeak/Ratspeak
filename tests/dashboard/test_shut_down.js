#!/usr/bin/env node
// Stopping Ratspeak. The desktop's Quit Ratspeak closes only this app, with
// "Also turn off Ratspeak Core" as the second choice; a phone's Shut down
// turns the network off too. Both name the other apps that go offline, as the
// host names them. Not on iOS or in a browser.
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

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
const text = html => html.replace(/<[^>]+>/g, '');

function fakeButton(attrs) {
    return {
        attrs, disabled: false, innerHTML: '', textContent: '', listeners: {},
        setAttribute(name, value) { this.attrs[name] = value; },
        removeAttribute(name) { delete this.attrs[name]; },
        addEventListener(type, fn) { this.listeners[type] = fn; }
    };
}

// API 0.7: every entry has a name and attached (absent on an older host: true);
// installed apps not connected now are known-<kind> entries.
const CLIENTS = [
    { id: '1', kind: 'messenger', name: 'Ratspeak', attached: true },
    { id: '2', kind: 'network_app', name: 'Ratspeak Core', attached: true },
    { id: '3', kind: 'browser', name: 'Ratspeak Browser', attached: true },
    { id: '4', kind: 'cli', name: 'Terminal', attached: true },
    { id: '5', kind: 'third_party', name: 'Nomad Relay' },
    { id: 'known-third_party', kind: 'third_party', name: 'Sideband Bridge', attached: false, visible: false },
    { id: '6', kind: 'third_party', attached: true }
];

function load({ desktop = true, ios = false, web = false, clients = CLIENTS, refuse = null, clientsFail = false } = {}) {
    const seen = { invoked: [], dialogs: [], toasts: [], closed: [] };
    const buttons = [0, 1].map(() => {
        const group = { hidden: false };
        const label = { textContent: 'Quit Ratspeak' };
        const nav = { innerHTML: 'Quit Ratspeak<small>Ratspeak Core keeps running</small>' };
        return {
            group, label, nav, listeners: {},
            closest: selector => (selector === '.settings-shut-down-group' ? group : null),
            querySelector: selector => (selector === '.ui-prop-label' ? label : selector === '.lbl' ? nav : null),
            addEventListener(type, fn) { this.listeners[type] = fn; }
        };
    });
    const context = {
        window: { __RATSPEAK_DESKTOP__: desktop },
        document: { querySelectorAll: selector => (selector === '[data-settings-action="shut-down"]' ? buttons : []) },
        isIOS: () => ios,
        escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
        showToast(...args) { seen.toasts.push(args); },
        RS: {
            isWeb: () => web,
            invoke(name) {
                seen.invoked.push(name);
                if (name === 'host_clients') return clientsFail ? Promise.reject(new Error('gone')) : Promise.resolve(clients);
                return refuse ? Promise.reject(refuse) : Promise.resolve();
            },
            kit: {
                dialog(opts) {
                    const controls = {};
                    for (const match of opts.foot.matchAll(/data-stop-action="(\d)"/g)) controls[match[1]] = fakeButton({});
                    const cancel = fakeButton({ close: true });
                    const built = {
                        opts, controls, cancel,
                        dialog: { querySelectorAll: () => Object.values(controls).concat(cancel) },
                        q: selector => controls[(selector.match(/"(\d)"/) || [])[1]] || null,
                        close: value => seen.closed.push(value)
                    };
                    seen.dialogs.push(built);
                    return built;
                }
            }
        }
    };
    vm.runInNewContext(['settingsStopKind', 'initShutDownAction', 'settingsListNames', 'settingsOtherAppNames',
        '_settingsStopDialog', 'confirmQuit', 'confirmShutDown'].map(functionSource).join('\n'), context);
    context.initShutDownAction();
    return { context, seen, buttons };
}

(async () => {
    // Desktop: Quit Ratspeak asks, naming the other apps from the host.
    let h = load();
    h.buttons[0].listeners.click();
    await settle();
    assert.equal(h.seen.invoked[0], 'host_clients', 'the names come from the host');
    const quit = h.seen.dialogs[0];
    assert.equal(quit.opts.title, 'Quit Ratspeak?');
    assert.equal(quit.opts.size, 'md');
    assert.equal(quit.opts.closeButton, false);
    assert.deepEqual(quit.opts.body.split('</p>').filter(Boolean).map(text), [
        'Ratspeak Core keeps running, so messages still arrive. You won’t get alerts until you open Ratspeak again.',
        'Turning off Ratspeak Core also takes Ratspeak Browser and Nomad Relay offline.'
    ], 'connected apps only: never this app, Ratspeak Core itself, the CLI, or an unnamed app');
    // Three actions, the default last in the foot and focused.
    const order = [...quit.opts.foot.matchAll(/<button[^>]*class="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(m => [m[2], m[1]]);
    assert.deepEqual(order, [
        ['Cancel', 'ui-btn ui-btn--quiet ui-desk-only'],
        ['Also turn off Ratspeak Core', 'ui-btn ui-btn--danger'],
        ['Quit Ratspeak', 'ui-btn ui-btn--primary']
    ]);
    assert(/data-ui-close>Cancel</.test(quit.opts.foot), 'Cancel (and Escape) close it');
    const focused = quit.opts.foot.match(new RegExp('data-stop-action="' + quit.opts.focus.match(/"(\d)"/)[1] + '">([^<]+)<'))[1];
    assert.equal(focused, 'Quit Ratspeak', 'focus starts on Quit Ratspeak');

    // Quit Ratspeak quits only this app.
    quit.controls[0].listeners.click();
    assert.equal(quit.controls[0].attrs['aria-busy'], 'true');
    assert.match(quit.controls[0].innerHTML, /Quitting…$/);
    assert(quit.controls[1].disabled && quit.cancel.disabled, 'nothing else runs meanwhile');
    assert.equal(quit.opts.canClose(), false, 'and it stays open');
    await settle();
    assert.deepEqual(h.seen.invoked, ['host_clients', 'quit_app']);
    assert.deepEqual(h.seen.closed, ['Quit Ratspeak']);

    // Also turn off Ratspeak Core stops it for every app, then closes.
    h = load();
    h.buttons[1].listeners.click();
    await settle();
    h.seen.dialogs[0].controls[1].listeners.click();
    assert.match(h.seen.dialogs[0].controls[1].innerHTML, /Turning off…$/);
    await settle();
    assert.deepEqual(h.seen.invoked, ['host_clients', 'shut_down_app']);

    // A host that does not stop keeps Ratspeak open and says why.
    h = load({ refuse: Object.assign(new Error("Ratspeak Core isn't answering. Quit it from its own menu."), { code: 'host_unavailable' }) });
    h.buttons[0].listeners.click();
    await settle();
    const failed = h.seen.dialogs[0];
    failed.controls[1].listeners.click();
    await settle();
    assert.equal(h.seen.toasts.length, 1);
    assert.match(h.seen.toasts[0][0], /isn't answering/);
    assert.deepEqual(h.seen.closed, [], 'the dialog stays');
    assert.equal(failed.controls[1].textContent, 'Also turn off Ratspeak Core');
    assert(!failed.controls[0].disabled && failed.opts.canClose());

    // No other app, or no answer: one paragraph.
    for (const options of [{ clients: CLIENTS.slice(0, 2).concat(CLIENTS[3], CLIENTS[5]) }, { clientsFail: true }]) {
        h = load(options);
        h.buttons[0].listeners.click();
        await settle();
        assert.equal(h.seen.dialogs[0].opts.body.split('</p>').filter(Boolean).length, 1);
    }

    // A phone keeps Shut down: the network turns off too.
    h = load({ desktop: false });
    assert.equal(h.buttons[1].label.textContent, 'Shut down');
    assert.equal(h.buttons[0].nav.innerHTML, 'Shut down<small>Turns off Ratspeak Core too</small>');
    h.buttons[1].listeners.click();
    await settle();
    const shut = h.seen.dialogs[0];
    assert.equal(shut.opts.title, 'Shut down Ratspeak?');
    assert.deepEqual(shut.opts.body.split('</p>').filter(Boolean).map(text), [
        'Ratspeak closes and Ratspeak Core turns off. Messages wait until you open Ratspeak again.',
        'Ratspeak Browser and Nomad Relay go offline too.'
    ]);
    assert.deepEqual([...shut.opts.foot.matchAll(/>([^<]+)<\/button>/g)].map(m => m[1]), ['Cancel', 'Shut down']);
    assert(/class="ui-btn ui-btn--danger ui-btn--primary" data-stop-action="0">Shut down</.test(shut.opts.foot));
    shut.controls[0].listeners.click();
    await settle();
    assert.deepEqual(h.seen.invoked, ['host_clients', 'shut_down_app']);
    h = load({ desktop: false, clients: CLIENTS.slice(0, 3) });
    h.buttons[0].listeners.click();
    await settle();
    assert.match(h.seen.dialogs[0].opts.body, /<p>Ratspeak Browser goes offline too\.<\/p>$/);
    assert.equal(h.context.settingsListNames(['A', 'B', 'C']), 'A, B, and C');

    // iOS suspends apps itself; a browser has no app to close.
    for (const options of [{ ios: true }, { web: true }]) {
        h = load(options);
        assert(h.buttons.every(button => button.group.hidden && !button.listeners.click));
    }

    // Both Settings lists offer it; the window answers both commands itself.
    const html = read('index.html');
    assert.match(html, /<button type="button" class="ui-nav-item settings-shut-down-nav" data-settings-action="shut-down"><span class="lbl">Quit Ratspeak<small>Ratspeak Core keeps running<\/small><\/span><\/button>/);
    assert.match(html, /<div class="ui-group settings-shut-down-group"><button type="button" class="ui-prop" data-settings-action="shut-down">/);
    const state = read('static/js/state.js');
    assert(state.includes("'shut_down_app'") && state.includes("'quit_app'"), 'both are local commands');
    console.log('quit and shut down: ok');
})().catch(error => { console.error(error); process.exit(1); });
