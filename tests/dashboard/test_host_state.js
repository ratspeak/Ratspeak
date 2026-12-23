#!/usr/bin/env node
// Host-state gate: presentation mapping, rendering, modality, resync on
// recovery and on host_resync, snapshot/event ordering, and the Ratspeak
// Network hand-off.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const hostSource = read('static/js/host_state.js');
const androidSource = read('static/js/android_client.js');
const lockedSource = read('static/js/locked_data.js');
const stateSource = read('static/js/state.js');
const eventsSource = read('static/js/tauri_events.js');
const navSource = read('static/js/nav.js');
const indexSource = read('index.html');
const messengerCss = read('static/css/14-messenger.css');
const animationsCss = read('static/css/12-animations.css');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

function loadGate(options = {}) {
    const listeners = {};
    const byId = {};
    const calls = { invoke: [], standaloneSettings: [], bootstrap: 0, forgotten: 0, lifecycle: [], toasts: [], restored: [], foreground: [], opened: [] };
    const windowListeners = {};
    const snapshot = deferred();
    const handlers = {};

    function dispatch(type, init) {
        const event = Object.assign({
            type,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; }
        }, init);
        (listeners[type] || []).forEach(fn => fn(event));
        return event;
    }

    class Element {
        constructor(id, tagName, parent) {
            this.id = id;
            this.tagName = tagName;
            this.attributes = {};
            this.dataset = {};
            this.hidden = false;
            this.disabled = false;
            this.inert = false;
            this.isConnected = true;
            this.textContent = '';
            this.children = [];
            this.parent = null;
            const classes = new Set();
            this.classList = {
                contains: name => classes.has(name),
                add: name => classes.add(name),
                remove: name => classes.delete(name),
                toggle: (name, force) => {
                    const on = force === undefined ? !classes.has(name) : !!force;
                    if (on) classes.add(name); else classes.delete(name);
                    return on;
                }
            };
            this.listeners = {};
            if (id) byId[id] = this;
            if (parent) {
                this.parent = parent;
                parent.children.push(this);
            }
        }
        addEventListener(type, fn) { this.listeners[type] = fn; }
        appendChild(child) { child.parent = this; this.children.push(child); return child; }
        replaceChildren() { this.children = []; }
        remove() {
            if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
            if (byId[this.id] === this) delete byId[this.id];
            this.isConnected = false;
        }
        setAttribute(name, value) { this.attributes[name] = String(value); }
        getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
        removeAttribute(name) { delete this.attributes[name]; }
        hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
        contains(node) {
            for (let current = node; current; current = current.parent) if (current === this) return true;
            return false;
        }
        closest(selector) {
            const attributes = selector.split(/,\s*/).map(part => {
                const attribute = /^\[([a-z-]+)\]$/.exec(part);
                assert(attribute, selector);
                return attribute[1];
            });
            for (let current = this; current; current = current.parent) {
                if (attributes.some(name => current.hasAttribute(name))) return current;
            }
            return null;
        }
        focus() {
            document.activeElement = this;
            dispatch('focusin', { target: this });
        }
        blur() {
            if (document.activeElement === this) document.activeElement = document.body;
        }
    }

    const body = new Element('', 'BODY', null);
    body.classList.add('host-gated');
    const app = new Element('app', 'DIV', body);
    const composer = new Element('composer', 'TEXTAREA', app);
    const handoff = new Element('handoff', 'BUTTON', app);
    handoff.setAttribute('data-open-network-app', '');
    const handoffLabel = new Element('handoff-label', 'SPAN', handoff);
    const alreadyInert = new Element('already-inert', 'DIV', body);
    alreadyInert.inert = true;
    const gate = new Element('host-gate', 'DIV', body);
    const title = new Element('host-gate-title', 'H2', gate);
    const detail = new Element('host-gate-detail', 'P', gate);
    detail.hidden = true;
    const spinner = new Element('host-gate-spinner', 'SPAN', gate);
    const action = new Element('host-gate-action', 'BUTTON', gate);
    action.setAttribute('data-open-network-app', '');
    action.hidden = true;
    const update = new Element('host-gate-update', 'BUTTON', gate);
    update.hidden = true;
    const retry = new Element('host-gate-retry', 'BUTTON', gate);
    retry.hidden = true;
    const skip = new Element('host-gate-skip', 'BUTTON', gate);
    skip.hidden = true;
    const sideload = new Element('host-gate-sideload', 'BUTTON', gate);
    sideload.hidden = true;
    const recovery = ['phrase', 'backup', 'start-over'].map(name => {
        const button = new Element('host-gate-' + name, 'BUTTON', gate);
        button.hidden = true;
        return button;
    });
    const steps = new Element('host-gate-steps', 'OL', gate);
    steps.hidden = true;
    const status = new Element('host-gate-status', 'P', gate);
    const toasts = new Element('toast-container', 'DIV', body);
    const toastButton = new Element('toast-button', 'BUTTON', toasts);
    const script = new Element('', 'SCRIPT', body);

    const document = {
        body,
        activeElement: body,
        getElementById: id => byId[id] || null,
        createElement: tag => new Element('', tag.toUpperCase(), null),
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }
    };
    const context = {
        document,
        Promise,
        RATSPEAK_RELEASES_URL: 'https://releases.example',
        addEventListener(type, fn) { (windowListeners[type] = windowListeners[type] || []).push(fn); },
        currentView: 'messages',
        _rsBootstrapOnLoad() { calls.bootstrap++; },
        _rsIdentityReplacedUnseen() { calls.forgotten++; },
        _fireViewLifecycle(view) { calls.lifecycle.push(view); },
        _currentLifecycleForeground() { return options.foreground !== false; },
        _postLifecycleForeground(foreground, detail) { calls.foreground.push([foreground, detail.source]); },
        showToast(message, kind, duration) { calls.toasts.push([message, kind, duration]); },
        RS: {
            appLock: { shown: () => false, clear: () => false, showRestart() {}, word: () => 'PIN', arrived() {} },
            invoke(command) {
                calls.invoke.push(command);
                if (command === 'host_state') {
                    return options.snapshotFails ? Promise.reject(new Error('host down')) : snapshot.promise;
                }
                if (command === 'network_autostart_state') return Promise.resolve({ phase: options.autostart || 'idle' });
                if (command === 'host_info') return Promise.resolve(options.hostInfo || {});
                if (command === 'host_continue_offline' && options.continueFails) {
                    return Promise.reject(new Error('busy'));
                }
                if (command === 'open_network_app' && options.openFails) {
                    return Promise.reject(new Error('not installed'));
                }
                if (options.android && command.startsWith('android_')) {
                    if (command === 'android_choose_standalone') {
                        options.android.state = Object.assign({}, options.android.state, { mode: 'standalone' });
                    }
                    return Promise.resolve(options.android.state);
                }
                return Promise.resolve();
            },
            listen(name, handler) {
                assert(['host_state', 'host_resync', 'network_autostart', 'android_client_state'].includes(name), name);
                handlers[name] = handler;
                return options.listenFails
                    ? Promise.reject(new Error('bridge unavailable'))
                    : Promise.resolve(() => {});
            },
            openExternalUrl(url) {
                calls.opened.push(url);
                return Promise.resolve(true);
            },
            ui: { focusAfterUpdate(element) { calls.restored.push(element.id); } },
            kit: options.kit,
            standaloneOffers: { paintSettings: on => calls.standaloneSettings.push(on), adaptNetStatus() {} }
        }
    };
    context.window = context;
    context.navigator = { userAgent: options.userAgent || 'Linux' };
    context.setTimeout = (fn, ms) => { (calls.timers = calls.timers || []).push({ fn, ms }); return 1; };
    context.clearTimeout = () => {};
    if (options.clock) context.Date = { now: () => options.clock.now };
    if (options.desktop) context.__RATSPEAK_DESKTOP__ = true;
    if (options.ios) context.__RATSPEAK_IOS__ = true;
    if (options.android) {
        context.__RATSPEAK_MOBILE__ = true;
        context.RatspeakAndroid = {
            networkAppDownloadUrl: () => options.android.url
        };
    }
    vm.createContext(context);
    if (options.android) vm.runInContext(androidSource, context, { filename: 'android_client.js' });
    context.isIOS = () => !!options.ios;
    context.isAndroid = () => !!options.android;
    vm.runInContext(lockedSource, context, { filename: 'locked_data.js' });
    vm.runInContext(hostSource, context, { filename: 'host_state.js' });

    return {
        newElement: (id, tag, parent) => new Element(id, tag, parent),
        RS: context.RS, document, body, app, composer, handoff, handoffLabel, alreadyInert,
        gate, title, detail, spinner, action, update, retry, skip, sideload, recovery, steps, status, toasts, toastButton, script,
        androidEmit: state => handlers.android_client_state(state),
        calls, snapshot, dispatch,
        focusWindow: () => (windowListeners.focus || []).forEach(fn => fn()),
        emit: payload => handlers.host_state(payload),
        autostart: reply => handlers.network_autostart(reply),
        resync: () => handlers.host_resync(),
        gated: () => body.classList.contains('host-gated')
    };
}

async function readyGate() {
    const h = loadGate();
    await flush();
    h.snapshot.resolve({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    return h;
}

test('presentation maps host states and keeps unknown states calm', () => {
    const present = loadGate().RS.hostState.presentation;
    assert.equal(present({ state: 'ready' }), 'ready');
    assert.equal(present({ state: 'ready', identity: { locked: false, active: 'a1' } }), 'ready');
    assert.equal(present({ state: 'ready', identity: { locked: true } }), 'ready',
        'a locked identity is the unlock prompt\'s job, not the gate\'s');
    assert.equal(present({ state: 'ready', identity: { locked: false } }), 'identity_needed');
    assert.equal(present({ state: 'ready', identity: { locked: false, active: null } }), 'identity_needed');
    for (const state of ['absent', 'connecting', 'starting', 'switching']) {
        assert.equal(present({ state }), state);
    }
    // A mismatch names the app to update; without a name, both.
    assert.equal(present({ state: 'version_mismatch', update: 'network' }), 'update_network');
    assert.equal(present({ state: 'version_mismatch', update: 'app' }), 'update_app');
    assert.equal(present({ state: 'version_mismatch', update: 'both' }), 'update_both');
    assert.equal(present({ state: 'version_mismatch' }), 'update_both');
    assert.equal(present({ state: 'version_mismatch', update: 'constructor' }), 'update_both');
    for (const payload of [null, undefined, 'ready', {}, { state: 'upgrading' }, { state: 42 }]) {
        assert.equal(present(payload), 'connecting');
    }
});

test('locked data beside Ratspeak Core opens there', async () => {
    for (const ios of [false, true]) {
        const h = loadGate({ ios });
        await flush();
        h.emit({ state: 'absent', blocked: 'key_lost' });
        assert.equal(h.gate.dataset.state, 'network_key_lost');
        assert.equal(h.detail.textContent, 'Open Ratspeak Core and enter your recovery phrase. Ratspeak continues once it’s open.');
        assert.deepEqual([h.action.hidden, h.action.textContent], [false, 'Open Ratspeak Core']);
        assert(h.recovery.every(button => button.hidden));
        h.emit({ state: 'absent', blocked: 'keystore_unavailable' });
        assert.equal(h.gate.dataset.state, 'network_keystore');
    }
});

test('a quiet start, a missing network app and service blocks have their own gate', async () => {
    const present = loadGate().RS.hostState.presentation;
    assert.equal(present({ state: 'absent', blocked: 'storage' }), 'blocked_storage');
    assert.equal(present({ state: 'absent', blocked: 'incomplete' }), 'blocked_incomplete');
    assert.equal(present({ state: 'absent', blocked: 'stopped' }), 'network_off', 'a Turn off holds');

    const h = loadGate({ desktop: true, userAgent: 'Macintosh' });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'absent');
    h.autostart({ phase: 'launching' });
    assert.equal(h.gate.dataset.state, 'network_starting');
    assert.equal(h.title.textContent, 'Starting Ratspeak Core…');
    assert.equal(h.action.hidden, true, 'no button while it starts');
    h.calls.timers.filter(t => t.ms === 4000).forEach(t => t.fn());
    assert.equal(h.detail.textContent, 'If your Mac asks whether to open Ratspeak Core, choose Open.');
    h.autostart({ phase: 'not_installed' });
    assert.equal(h.gate.dataset.state, 'network_missing');
    assert.equal(h.title.textContent, 'Ratspeak needs Ratspeak Core', 'd-missing');
    assert.equal(h.detail.textContent, 'Ratspeak Core runs your network and keeps your identity and messages. Install it, then come back here.');
    assert.equal(h.update.hidden, false);
    assert.equal(h.update.textContent, 'Get Ratspeak Core');
    h.update.listeners.click();
    assert.equal(h.calls.opened.pop(), 'https://ratspeak.org/download.html');
    // Coming back to the window looks for it again at once.
    h.focusWindow();
    assert.equal(h.calls.invoke.at(-1), 'network_autostart_retry');
    // A computer with Ratspeak 1.x data: Ratspeak Core takes it over once installed.
    h.autostart({ phase: 'not_installed', upgrade: true });
    assert.equal(h.gate.dataset.state, 'network_missing_upgrade');
    assert.equal(h.title.textContent, 'Ratspeak now uses Ratspeak Core');
    assert.equal(h.detail.textContent, 'Install Ratspeak Core to keep messaging. Your messages, contacts, and identities are migrated automatically.');
    assert.equal(h.update.textContent, 'Get Ratspeak Core');
    h.autostart({ phase: 'gave_up' });
    assert.equal(h.gate.dataset.state, 'absent');
    assert.equal(h.action.hidden, false, 'the button is the fallback');
    // Blocked states never become a quiet start.
    h.autostart({ phase: 'launching' });
    h.emit({ state: 'absent', blocked: 'newer_database' });
    assert.equal(h.gate.dataset.state, 'newer_database');
});

test('desktop: Ratspeak Core installed but not set up says so calmly and opens it', async () => {
    const h = loadGate({ desktop: true });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    h.autostart({ phase: 'setup' });
    assert.equal(h.gate.dataset.state, 'network_core_setup');
    assert.equal(h.title.textContent, 'Finish setting up Ratspeak Core');
    assert.equal(h.detail.textContent, 'Agree to its terms in Ratspeak Core, and Ratspeak picks up from there.');
    assert.equal(h.spinner.hidden, true, 'a calm screen, not a wait');
    assert.equal(h.action.hidden, false, 'Open Ratspeak Core, if its window was closed');
    assert.equal(h.update.hidden, true, 'it is installed: nothing to get');
    h.dispatch('click', { target: h.action });
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'open_network_app');
    // Back from Ratspeak Core: look again at once.
    h.focusWindow();
    assert.equal(h.calls.invoke.at(-1), 'network_autostart_retry');
    // Agree started the host: the app.
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gated(), false);
    // A host's own block still outranks it.
    h.emit({ state: 'absent', blocked: 'profile_in_use' });
    assert.equal(h.gate.dataset.state, 'profile_in_use');
});

function androidState(over) {
    return Object.assign({ installed: false, set_up: false, mode: 'get', existing: false, profile: 'none', failure: null, bytes: null }, over);
}

function dialogKit(opened) {
    return {
        icon: () => '',
        dialog(options) {
            const buttons = {};
            const foot = { querySelector: sel => {
                const key = sel.includes('primary') ? 'primary' : 'secondary';
                buttons[key] = buttons[key] || { addEventListener(type, fn) { this.click = fn; } };
                return buttons[key];
            } };
            const handle = {
                options, foot, buttons,
                modal: { classList: { add() {} } },
                dialog: { focus() {} },
                close(value) { options.onClose(value); }
            };
            opened.push(handle);
            return handle;
        }
    };
}

test('Android standalone: Settings › Network offers Ratspeak Core, and Quick controls say what standalone has', async () => {
    const android = { state: androidState({ mode: 'standalone' }), url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    assert.deepEqual(h.calls.standaloneSettings, [true]);
    const get = h.newElement('', 'BUTTON', h.body);
    get.setAttribute('data-get-network', '');
    h.dispatch('click', { target: get });
    await flush();
    assert.equal(h.calls.opened.pop(), 'https://github.com/ratspeak/ratspeak-core/releases/latest', 'Get opens the download');
    const adapted = [];
    h.RS.standaloneOffers.adaptNetStatus = (root, model) => adapted.push([root, model]);
    h.RS.androidClient.adaptNetStatus('root', 'model');
    assert.deepEqual(adapted, [['root', 'model']]);
    h.androidEmit(androidState({ mode: 'client', installed: true, set_up: true }));
    assert.deepEqual(h.calls.standaloneSettings, [true, false], 'the offer goes once Ratspeak Core serves');
    h.RS.androidClient.adaptNetStatus('root', 'model');
    assert.equal(adapted.length, 1, 'a client keeps Quick controls as they are');
});

test('Android: a new person and an updated one see Get Ratspeak Core first, with a way to keep using Ratspeak', async () => {
    const sheets = [];
    const android = { state: androidState(), url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android, kit: dialogKit(sheets) });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    // a-new
    assert.equal(h.gate.dataset.state, 'android_new');
    assert.equal(h.title.textContent, 'Get Ratspeak Core to start');
    assert.equal(h.detail.textContent, 'Ratspeak Core runs your network and keeps your identity. Install it, then come back here.');
    assert.equal(h.update.textContent, 'Get Ratspeak Core');
    assert(h.update.classList.contains('ui-btn--primary'), 'Get is the main path');
    assert.equal(h.skip.hidden, false);
    assert.equal(h.skip.textContent, 'Use Ratspeak without it');
    assert.equal(h.sideload.hidden, true, 'a sideload already gets the releases');
    assert.equal(h.action.hidden, true);
    h.update.listeners.click();
    await flush();
    assert.equal(h.calls.opened.pop(), 'https://github.com/ratspeak/ratspeak-core/releases/latest');

    // a-update from Play: the store first, the releases beside it, and the skip.
    android.url = 'https://play.google.com/store/apps/details?id=org.ratspeak.core';
    h.androidEmit(androidState({ existing: true, profile: 'holding' }));
    assert.equal(h.gate.dataset.state, 'android_update');
    assert.equal(h.title.textContent, 'Ratspeak now uses Ratspeak Core');
    assert.equal(h.detail.textContent,
        'Install Ratspeak Core to keep messaging. Your messages, contacts, and identities are migrated automatically.');
    assert.equal(h.skip.textContent, 'Keep using Ratspeak');
    assert.equal(h.sideload.hidden, false);
    h.update.listeners.click();
    await flush();
    assert.equal(h.calls.opened.pop(), android.url);
    h.sideload.listeners.click();
    await flush();
    assert.equal(h.calls.opened.pop(), 'https://github.com/ratspeak/ratspeak-core/releases/latest');

    // The skip warns first; Get stays the primary; "Keep using Ratspeak" starts the own host.
    h.skip.listeners.click();
    const warning = sheets.pop();
    assert.equal(warning.options.title, 'Keep using Ratspeak for now?');
    assert.match(warning.options.body, /Bluetooth, radios, and local Wi-Fi pause\./);
    warning.close('secondary');
    await flush();
    assert(h.calls.invoke.includes('android_choose_standalone'));
    assert.equal(h.gate.dataset.state, 'standalone_starting', 'the own host starts');
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gated(), false, 'Ratspeak works on its own data');
    // A crossing in standalone opens the Get sheet, never Ratspeak Core.
    h.RS.openNetworkApp();
    assert.equal(sheets.pop().options.title, 'Get Ratspeak Core');
    assert.equal(h.calls.invoke.includes('open_network_app'), false);
});

test('Android: Ratspeak Core takes the profile behind a-moving, a-space names the room it needs', async () => {
    const android = { state: androidState({ installed: true, mode: 'client', profile: 'holding', bytes: 312 * 1024 * 1024 }),
        url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'android_moving');
    assert.equal(h.title.textContent, 'Moving your data to Ratspeak Core');
    assert.equal(h.steps.hidden, false);
    assert.equal(h.steps.children.length, 3);
    assert.equal(h.steps.children[0].children[2].textContent, '312 MB');
    assert.equal(h.action.hidden, true, 'it happens by itself: nothing to press');
    // Ratspeak Core is short of room (its own check, or the one-time update's).
    h.emit({ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'no_space', short_by: 1.4 * 1024 * 1024 * 1024 } });
    assert.equal(h.gate.dataset.state, 'android_space');
    assert.equal(h.title.textContent, 'Not enough space to move your data');
    assert.equal(h.detail.textContent,
        'Ratspeak Core needs 1.4 GB more free on this phone. Free up space, then try again. Your data stays in Ratspeak until then.');
    assert.equal(h.retry.hidden, false);
    h.retry.listeners.click();
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'android_core_retry');
    // Any other failure of the move.
    h.emit({ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'adoption_failed' } });
    assert.equal(h.gate.dataset.state, 'android_move_failed');
    assert.equal(h.retry.hidden, false);
    assert.equal(h.action.hidden, false, 'Open Ratspeak Core beside Try again');
    assert.equal(h.action.classList.contains('ui-btn--primary'), false);
    h.emit({ state: 'absent', blocked: 'storage' });
    assert.equal(h.gate.dataset.state, 'android_move_failed');
    // A newer Ratspeak Core needed: the host's own gate says so.
    h.emit({ state: 'absent', blocked: 'newer_database' });
    assert.equal(h.gate.dataset.state, 'newer_database');
    // Core serves the moved profile: the app.
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gated(), false);
    // Released: Ratspeak is only Core's client, and its gate is the host's.
    h.androidEmit(androidState({ installed: true, mode: 'client', profile: 'handed_over' }));
    h.emit({ state: 'absent' });
    assert.equal(h.gate.dataset.state, 'absent');
});

test('Android: nothing flashes before the mode is known', async () => {
    const android = { state: undefined, url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'connecting', 'never "isn’t running" or a get screen before the mode');
    assert.equal(h.spinner.hidden, false);
    h.androidEmit(androidState({ mode: 'get' }));
    assert.equal(h.gate.dataset.state, 'android_new');
});

test('Android: Ratspeak Core installed but not set up says to open it, over Ratspeak’s own host too', async () => {
    const android = { state: androidState({ installed: true, mode: 'setup' }), url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'android_setup');
    assert.equal(h.title.textContent, 'Open Ratspeak Core to finish setting it up');
    assert.equal(h.detail.textContent, 'Ratspeak continues once it’s set up.');
    assert.equal(h.spinner.hidden, true, 'a calm screen, not a wait');
    assert.equal(h.action.hidden, false);
    assert.equal(h.skip.hidden, true);
    assert.equal(h.update.hidden, true, 'it is installed: nothing to get');
    h.dispatch('click', { target: h.action });
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'open_network_app', 'it opens Ratspeak Core, not the get sheet');
    // Limited mode in use: its host serves underneath, and the screen stays.
    h.androidEmit(androidState({ installed: true, mode: 'setup', existing: true, profile: 'holding' }));
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gated(), true);
    assert.equal(h.gate.dataset.state, 'android_setup');
    assert.match(h.detail.textContent, /are migrated automatically\.$/);
    for (const state of ['starting', 'connecting', 'absent']) {
        h.emit({ state });
        assert.equal(h.gate.dataset.state, 'android_setup', state);
    }
});

test('Android: a Ratspeak Core older than 1.0.1 is updated before it takes the profile', async () => {
    const android = { state: androidState({ installed: true, set_up: true, mode: 'setup', outdated: true, profile: 'holding' }),
        url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'android_update_core');
    assert.equal(h.title.textContent, 'Update Ratspeak Core first');
    assert.equal(h.update.hidden, false);
    assert.equal(h.update.textContent, 'Update Ratspeak Core');
    // Its own host keeps serving underneath; the screen stays until the update.
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gate.dataset.state, 'android_update_core');
});

test('Android: once set up, a-moving holds through Ratspeak Core’s start and long enough to read', async () => {
    const clock = { now: 1000 };
    const android = { state: androidState({ installed: true, set_up: true, mode: 'client', profile: 'holding', bytes: 8 * 1024 * 1024 }),
        url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android, clock });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    const running = () => h.steps.children.map(step => step.className);
    assert.equal(h.gate.dataset.state, 'android_moving');
    assert.deepEqual(running(), ['progress-step is-active', 'progress-step', 'progress-step']);
    h.emit({ state: 'connecting' });
    assert.equal(h.gate.dataset.state, 'android_moving');
    clock.now += 300;
    h.emit({ state: 'starting' });
    assert.equal(h.gate.dataset.state, 'android_moving', 'never "Starting Ratspeak Core…" in between');
    assert.deepEqual(running(), ['progress-step is-done', 'progress-step is-active', 'progress-step']);
    // Ratspeak Core serves before the screen was up long enough: it stays, then the app.
    clock.now += 200;
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gate.dataset.state, 'android_moving');
    assert.equal(h.gated(), true);
    clock.now += 1500;
    h.calls.timers.filter(timer => timer.ms === 1500).forEach(timer => timer.fn());
    assert.equal(h.gated(), false, 'then the app');
    // Released later: nothing comes back.
    h.androidEmit(androidState({ installed: true, set_up: true, mode: 'client', profile: 'handed_over' }));
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.gated(), false);
    // A move that is already done when Ratspeak opens shows nothing of it.
    const done = loadGate({ android: { state: androidState({ installed: true, set_up: true, mode: 'client', profile: 'holding' }) }, clock });
    await flush();
    done.snapshot.resolve({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(done.gated(), false);
});

test('Android: Ratspeak Core removed after the move, and the own host\'s update failing', async () => {
    const android = { state: androidState({ mode: 'missing', profile: 'handed_over' }), url: 'https://github.com/ratspeak/ratspeak-core/releases/latest' };
    const h = loadGate({ android });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'android_missing');
    assert.equal(h.title.textContent, 'Get Ratspeak Core again');
    assert.equal(h.skip.hidden, true, 'no second profile beside the one Core keeps');
    // Only an https link leaves the window.
    android.url = 'javascript:alert(1)';
    h.update.listeners.click();
    await flush();
    assert.equal(h.calls.opened.pop(), 'https://github.com/ratspeak/ratspeak-core/releases/latest');

    // Its own encrypted data without its key: the ways back in are here, and none of them is Ratspeak Core.
    h.androidEmit(androidState({ mode: 'standalone', existing: true, profile: 'holding' }));
    h.emit({ state: 'absent', blocked: 'key_lost' });
    assert.equal(h.gate.dataset.state, 'standalone_key_lost');
    assert.match(h.detail.textContent, /^This phone doesn’t have the key/);
    assert.deepEqual([h.recovery.every(button => !button.hidden), h.action.hidden, h.retry.hidden], [true, true, true]);
    h.emit({ state: 'absent', blocked: 'keystore_unavailable' });
    assert.equal(h.detail.textContent, 'This phone didn’t give Ratspeak the key. Nothing was changed.');
    assert.deepEqual([h.recovery.every(button => button.hidden), h.retry.hidden], [true, false]);

    h.androidEmit(androidState({ mode: 'standalone', existing: true, profile: 'holding', failure: { reason: 'no_space', short_by: 120 * 1024 * 1024 } }));
    h.emit({ state: 'absent', blocked: 'adopt_failed' });
    assert.equal(h.gate.dataset.state, 'standalone_space');
    assert.equal(h.detail.textContent, 'Free up 120 MB on this phone, then try again. Your data wasn’t changed.');
    h.retry.listeners.click();
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'android_standalone_retry');
    h.androidEmit(androidState({ mode: 'standalone', profile: 'holding', failure: { reason: 'adoption_failed' } }));
    assert.equal(h.gate.dataset.state, 'standalone_adopt_failed');
    for (const [blocked, key] of [['storage', 'standalone_storage'], ['newer_database', 'standalone_newer'], ['failed', 'standalone_failed'], [undefined, 'standalone_starting']]) {
        h.emit({ state: 'absent', blocked });
        assert.equal(h.gate.dataset.state, key, String(blocked));
    }
    // Back to the window: the state is read again.
    h.document.visibilityState = 'visible';
    h.dispatch('visibilitychange', {});
    await flush();
    assert(h.calls.invoke.filter(command => command === 'android_client_state').length >= 2);
});

test('iOS says why Ratspeak Core does not serve, from what its tunnel published', () => {
    const present = loadGate({ ios: true }).RS.hostState.presentation;
    const rows = [
        ['not_set_up', 'network_setup'],
        ['not_added', 'network_vpn'],
        ['stopped', 'network_off'],
        ['superseded', 'network_vpn_taken'],
        ['starting', 'starting'],
        ['storage', 'blocked_storage'],
        ['newer_database', 'newer_database'],
        ['failed', 'network_failed'],
        ['profile_in_use', 'network_failed'],
        ['removed', 'network_removed'],
        ['not_installed', 'network_get']
    ];
    for (const state of ['absent', 'connecting']) {
        for (const [blocked, key] of rows) {
            assert.equal(present({ state, blocked }), key, state + ' ' + blocked);
        }
        // Serving with a socket that does not answer yet, or no reading yet: never "isn't running".
        for (const blocked of [undefined, null, 'constructor', 'incomplete', 'update_messenger', 7]) {
            assert.equal(present({ state, blocked }), 'connecting', state + ' ' + blocked);
        }
    }
    for (const payload of [null, undefined, {}, { state: 'upgrading' }]) {
        assert.equal(present(payload), 'connecting');
    }
    // An attached host is never the tunnel's gate.
    assert.equal(present({ state: 'ready', identity: { locked: false, active: 'a1' }, blocked: 'stopped' }), 'ready');
    assert.equal(present({ state: 'version_mismatch', update: 'app', blocked: 'stopped' }), 'update_app');
    assert.equal(present({ state: 'switching', blocked: 'not_set_up' }), 'switching');
    assert.equal(present({ state: 'starting' }), 'starting');

    // Elsewhere these names keep today's gate.
    const desktop = loadGate().RS.hostState.presentation;
    // A computer's `stopped` is Core's off marker.
    assert.equal(desktop({ state: 'absent', blocked: 'stopped' }), 'network_off');
    assert.equal(desktop({ state: 'absent', blocked: 'not_set_up' }), 'absent');
    assert.equal(desktop({ state: 'connecting', blocked: 'removed' }), 'connecting');
    const android = loadGate({ android: { app: 'installed' } });
    android.androidEmit(androidState({ installed: true, set_up: true, mode: 'client', profile: 'handed_over' }));
    assert.equal(android.RS.hostState.presentation({ state: 'absent', blocked: 'failed' }), 'absent');
});

test('each iOS gate shows its copy and opens Ratspeak Core or its download', async () => {
    const h = loadGate({ ios: true });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'not_set_up' });
    await flush();
    const cases = [
        ['not_set_up', 'network_setup', 'Finish setting up Ratspeak Core',
            'Open it and turn it on. Ratspeak continues once it’s on.', true, false],
        ['not_added', 'network_vpn', 'Ratspeak Core is off',
            'iOS needs to add its VPN before it can connect. Open Ratspeak Core and turn it on.', true, false],
        ['stopped', 'network_off', 'Ratspeak Core is off',
            'Turn it on in Ratspeak Core to send and receive messages.', true, false],
        // Another VPN took the one slot iOS gives; said apart from off.
        ['superseded', 'network_vpn_taken', 'Another VPN is on',
            'Turning on Ratspeak Core turns it off. Open Ratspeak Core to turn it on.', true, false],
        ['failed', 'network_failed', 'Ratspeak Core couldn’t start',
            'Open it to see why and try again.', true, false],
        // Ratspeak Core deleted: Ratspeak can run on what it left.
        ['removed', 'network_removed', 'Ratspeak Core was deleted',
            'Your messages and identities are still on this iPhone. Get Ratspeak Core again, or use Ratspeak on its own for now.',
            false, true],
        // i-restored: no state of this iPhone's beside Ratspeak Core's data.
        ['restored', 'network_restored', 'Turn on Ratspeak Core',
            'This iPhone was set up from a backup. Open Ratspeak Core and allow its VPN once, and your messages come back.',
            true, false],
        ['adopt_failed', 'network_adopt_failed', 'Ratspeak Core couldn’t update your data',
            'Your data wasn’t changed. Open Ratspeak Core to see why and try again.', true, false],
        ['legacy_profile', 'network_failed', 'Ratspeak Core couldn’t start',
            'Open it to see why and try again.', true, false],
        ['storage', 'blocked_storage', "Ratspeak Core couldn't start",
            "It couldn't open your data. Free up some space, then try again.", true, false],
        ['newer_database', 'newer_database', 'Ratspeak Core needs an update',
            'Your data was saved by a newer Ratspeak Core. Open it to update.', true, false]
    ];
    for (const [blocked, key, title, detail, action, getNetwork] of cases) {
        h.emit({ state: 'absent', blocked });
        assert(h.gated(), blocked);
        assert.equal(h.gate.dataset.state, key, blocked);
        assert.equal(h.title.textContent, title, blocked);
        assert.equal(h.detail.textContent, detail, blocked);
        assert.equal(h.spinner.hidden, true, blocked);
        assert.equal(h.action.hidden, !action, blocked);
        assert.equal(h.update.hidden, !getNetwork, blocked);
        assert.equal(h.status.textContent, title + ' ' + detail, blocked);
    }
    // Its one action opens Ratspeak Core (`ratspeak-core:`, in the shell).
    h.emit({ state: 'absent', blocked: 'stopped' });
    const opens = () => h.calls.invoke.filter(command => command === 'open_network_app').length;
    h.dispatch('click', { target: h.action });
    assert.equal(opens(), 1);
    h.emit({ state: 'connecting', blocked: 'removed' });
    assert.equal(h.update.textContent, 'Get Ratspeak Core');
    assert(h.update.classList.contains('ui-btn--primary'));
    h.update.listeners.click();
    await flush();
    assert.equal(h.calls.opened.pop(), 'https://ratspeak.org/download.html');
    h.emit({ state: 'absent', blocked: 'starting' });
    assert.equal(h.title.textContent, 'Starting Ratspeak Core…');
    assert.equal(h.spinner.hidden, false);
    assert.equal(h.action.hidden, true);
});

test('back on iOS, a gate re-reads its state and tries the host at once', async () => {
    const h = loadGate({ ios: true });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'stopped' });
    await flush();
    const reconnects = () => h.calls.invoke.filter(command => command === 'host_reconnect').length;
    h.document.visibilityState = 'hidden';
    h.dispatch('visibilitychange', {});
    assert.equal(reconnects(), 0, 'only a return');
    h.document.visibilityState = 'visible';
    h.dispatch('visibilitychange', {});
    assert.equal(reconnects(), 1);
    h.emit({ state: 'connecting' });
    h.dispatch('visibilitychange', {});
    assert.equal(reconnects(), 2, 'connecting too');
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    h.dispatch('visibilitychange', {});
    assert.equal(reconnects(), 2, 'a ready window does not');

    const desktop = loadGate();
    await flush();
    desktop.snapshot.resolve({ state: 'connecting', blocked: 'stopped' });
    await flush();
    assert.equal(desktop.gate.dataset.state, 'connecting');
    desktop.document.visibilityState = 'visible';
    desktop.dispatch('visibilitychange', {});
    assert.equal(desktop.calls.invoke.filter(command => command === 'host_reconnect').length, 0,
        'only iOS and Android gates nudge on a return');
});

test('the window boots gated and subscribes before the snapshot', async () => {
    const h = loadGate();
    assert(h.gated());
    assert.equal(h.gate.getAttribute('aria-modal'), 'true');
    assert.equal(h.app.inert, true);
    assert.equal(h.gate.inert, false);
    assert.equal(h.toasts.inert, false, 'toasts stay reachable');
    assert.equal(h.script.inert, false);
    assert.equal(h.document.activeElement, h.gate);
    assert.equal(h.RS.hostState.current(), null);
    assert.deepEqual(h.calls.invoke, [], 'the snapshot waits for the listener');
    await flush();
    assert.deepEqual(h.calls.invoke, ['host_state']);
});

test('a ready snapshot at boot lifts the gate without re-running the bootstrap', async () => {
    const h = await readyGate();
    assert(!h.gated());
    assert.equal(h.gate.getAttribute('aria-modal'), null, 'an idle gate must not read as an open dialog');
    assert.equal(h.app.inert, false);
    assert.equal(h.alreadyInert.inert, true, 'elements inert before the gate stay inert');
    assert.notEqual(h.document.activeElement, h.gate);
    assert.equal(h.calls.bootstrap, 0);
    assert.deepEqual(h.calls.lifecycle, []);
    assert.equal(h.RS.hostState.current(), 'ready');
});

test('absent offers the hand-off and recovering to ready re-runs the bootstrap once', async () => {
    const h = loadGate();
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(h.gate.dataset.state, 'absent');
    assert.equal(h.title.textContent, "Ratspeak Core isn't running");
    assert.equal(h.detail.hidden, false);
    assert.equal(h.detail.textContent, 'Ratspeak sends and receives messages through it.');
    assert.equal(h.action.hidden, false);
    assert.equal(h.spinner.hidden, true);
    assert.equal(h.gate.getAttribute('aria-busy'), 'false');
    assert.equal(h.status.textContent,
        "Ratspeak Core isn't running Ratspeak sends and receives messages through it.");

    h.emit({ state: 'connecting' });
    assert.equal(h.calls.bootstrap, 0);
    h.emit({ state: 'ready' });
    assert(!h.gated());
    assert.equal(h.calls.bootstrap, 1);
    assert.deepEqual(h.calls.lifecycle, ['messages']);
    assert.deepEqual(h.calls.foreground, [[true, 'host_ready']],
        'a new host connection learns what the user sees');
    h.emit({ state: 'ready' });
    assert.equal(h.calls.bootstrap, 1, 'a repeated ready is not a recovery');
    assert.equal(h.calls.foreground.length, 1);
});

test('recovery reports a background window as background', async () => {
    const h = loadGate({ foreground: false });
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.deepEqual(h.calls.foreground, [], 'nothing is reported while the host is away');
    h.emit({ state: 'ready' });
    assert.deepEqual(h.calls.foreground, [[false, 'host_ready']]);
});

test('whenReady settles once the host is ready, now or on its return', async () => {
    const h = loadGate();
    await flush();
    let settled = 0;
    h.RS.hostState.whenReady().then(() => settled++);
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(settled, 0, 'not while the host is away');
    h.emit({ state: 'starting' });
    await flush();
    assert.equal(settled, 0);
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(settled, 1);
    h.emit({ state: 'absent' });
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(settled, 1, 'each wait settles once');
    await h.RS.hostState.whenReady();
});

test('eachReady reads once a host is ready and again on each return, never per ready update', async () => {
    const h = loadGate();
    await flush();
    let reads = 0;
    h.RS.hostState.eachReady(() => reads++);
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    assert.equal(reads, 0, 'not while the link is down, as on an iPhone at load');
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(reads, 1);
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(reads, 1, 'a ready update is not a return');
    h.emit({ state: 'absent' });
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(reads, 2);
    let late = 0;
    h.RS.hostState.eachReady(() => late++);
    assert.equal(late, 1, 'a follower added while ready reads at once');
});

test('startup reads follow every ready host, not only the page load', () => {
    const js = file => read('static/js/' + file);
    assert.match(js('lxmf.js'), /RS\.eachHostReady\(_loadLxmfLimits\)/, 'message limits (iPhone photos)');
    assert.match(js('settings.js'), /RS\.eachHostReady\(function\(\) \{ RS\.invoke\('api_notification_settings'\)/, 'Notifications rows');
    assert.match(js('settings.js'), /RS\.eachHostReady\(renderSettingsVersion\)/, 'versions and the Core update notice');
    assert.match(js('peers.js'), /RS\.eachHostReady\(hydratePeersSortPreference\)/, 'the saved peers sort');
    const channels = js('channels.js');
    const start = channels.indexOf('RS.eachHostReady(function() {');
    const follow = start < 0 ? '' : channels.slice(start, channels.indexOf('\n    });', start));
    assert(follow.includes('_channelsLoadBlockedContacts()'), 'blocked people in channels');
    assert(follow.includes('channelsRefreshUnread()'), 'channel unread counts');
});

test('host_resync reloads a ready window and leaves a gated one to the ready transition', async () => {
    const h = await readyGate();
    h.resync();
    assert(!h.gated(), 'a resync never re-gates the window');
    assert.equal(h.calls.bootstrap, 1);
    assert.deepEqual(h.calls.lifecycle, ['messages']);

    h.emit({ state: 'connecting' });
    h.resync();
    assert.equal(h.calls.bootstrap, 1, 'a gated window waits for ready');
    h.emit({ state: 'ready' });
    assert.equal(h.calls.bootstrap, 2, 'the recovery reloads exactly once');
    assert.deepEqual(h.calls.lifecycle, ['messages', 'messages']);
});

test('each gated state shows its copy, busy indicator and action', async () => {
    const h = await readyGate();
    const cases = [
        [{ state: 'connecting' }, 'connecting', 'Connecting to Ratspeak Core…', '', true, false],
        [{ state: 'switching' }, 'switching', 'Switching identity…', '', true, false],
        [{ state: 'starting' }, 'starting', 'Starting Ratspeak Core…', '', true, false],
        [{ state: 'version_mismatch', update: 'network' }, 'update_network',
            'Ratspeak Core needs an update',
            'This version of Ratspeak needs a newer Ratspeak Core. Open it to update.', false, true],
        [{ state: 'version_mismatch', update: 'app' }, 'update_app', 'Ratspeak needs an update',
            'Ratspeak Core is newer than this version of Ratspeak.', false, false, true],
        [{ state: 'version_mismatch' }, 'update_both', 'Ratspeak and Ratspeak Core need updates',
            'Update both to their latest versions.', false, true, true],
        [{ state: 'ready', identity: { locked: false } }, 'identity_needed', 'Set up Ratspeak Core',
            'Create or restore your identity there to start messaging.', false, true],
        [{ state: 'absent', blocked: 'profile_in_use' }, 'profile_in_use',
            'Ratspeak 1.1 is still open',
            'Quit it to continue. It may still be running in the tray: choose Quit Ratspeak from its icon.', true, false],
        [{ state: 'absent', blocked: 'profile_in_use', can_quit_old: true }, 'profile_in_use',
            'Ratspeak 1.1 is still open',
            'Quit it to continue. It may still be running in the menu bar.', true, false, true],
        [{ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'adoption_failed' } }, 'adopt_failed',
            'Your data wasn’t changed',
            'Ratspeak couldn’t finish updating it, so everything is as it was, and Ratspeak 1.1 can still open it.',
            false, true],
        [{ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'no_space', short_by: 120 * 1024 * 1024 } },
            'adopt_failed', 'Your data wasn’t changed', 'Free up 120 MB, then try again.', false, true],
        [{ state: 'connecting', blocked: 'newer_database' }, 'newer_database',
            'Ratspeak Core needs an update',
            'Your data was saved by a newer Ratspeak Core. Open it to update.', false, true],
        [{ state: 'absent', blocked: 'elsewhere' }, 'absent', "Ratspeak Core isn't running",
            'Ratspeak sends and receives messages through it.', false, true],
        [{ state: 'upgrading' }, 'connecting', 'Connecting to Ratspeak Core…', '', true, false]
    ];
    for (const [payload, key, title, detail, busy, action, update = false] of cases) {
        h.emit(payload);
        const label = JSON.stringify(payload);
        assert(h.gated(), label);
        assert.equal(h.gate.dataset.state, key, label);
        assert.equal(h.title.textContent, title, label);
        assert.equal(h.detail.textContent, detail, label);
        assert.equal(h.detail.hidden, !detail, label);
        assert.equal(h.spinner.hidden, !busy, label);
        assert.equal(h.gate.getAttribute('aria-busy'), busy ? 'true' : 'false', label);
        assert.equal(h.action.hidden, !action, label);
        assert.equal(h.update.hidden, !update, label);
        assert.equal(h.update.classList.contains('ui-btn--primary'), update && !action,
            label + ': the first offered step is the primary one');
        assert.equal(h.status.textContent, detail ? title + ' ' + detail : title, label);
    }
    assert.equal(h.calls.bootstrap, 0, 'no recovery happened while gated');
});

test('the one-time update shows its steps only past a second, and Quit asks 1.1 to quit', async () => {
    const clock = { now: 10_000 };
    const fresh = loadGate({ clock });
    await flush();
    fresh.emit({ state: 'absent', blocked: 'adopting', adopting: { stage: 'copy', bytes: 0 } });
    assert.equal(fresh.gate.dataset.state, 'starting', 'a quick update stays Starting');
    clock.now += 1000;
    fresh.calls.timers.filter(t => t.ms === 1000).forEach(t => t.fn());
    assert.equal(fresh.gate.dataset.state, 'adopting');
    assert.equal(fresh.title.textContent, 'Updating your data');
    assert.equal(fresh.detail.textContent, 'This happens once and takes a moment.');
    assert.equal(fresh.spinner.hidden, true);
    assert.equal(fresh.steps.hidden, false);
    fresh.emit({ state: 'absent', blocked: 'adopting', adopting: { stage: 'update', bytes: 48 * 1024 * 1024 } });
    assert.deepEqual(fresh.steps.children.map(item => [item.className, item.children[1].textContent, item.children[2].textContent]), [
        ['progress-step is-done', 'Save a copy of your 1.1 data', '48 MB'],
        ['progress-step is-active', 'Update messages and contacts', ''],
        ['progress-step', 'Check everything', '']
    ]);
    fresh.emit({ state: 'absent', blocked: 'adopt_failed' });
    assert.equal(fresh.steps.hidden, true, 'steps only while updating');
    const present = fresh.RS.hostState.presentation;
    clock.now += 10;
    assert.equal(present({ state: 'absent', blocked: 'adopting' }), 'starting', 'a new update waits its second again');

    const quit = loadGate();
    await flush();
    quit.emit({ state: 'absent', blocked: 'profile_in_use', can_quit_old: true });
    assert.equal(quit.update.textContent, 'Quit Ratspeak 1.1');
    quit.update.listeners.click();
    assert.equal(quit.calls.invoke.at(-1), 'quit_old_app');
    assert.equal(quit.calls.opened.length, 0, 'Quit opens no page');
});

test('after Ratspeak Core adopted 1.x data, the desktop says once that Ratspeak is two apps', async () => {
    const dialogs = [];
    const kit = {
        icon: name => '<i>' + name + '</i>',
        agreement: { facts: (rows, label) => '<ul aria-label="' + label + '">' + rows.map(row => '<li>' + row.join(' · ') + '</li>').join('') + '</ul>' },
        dialog(opts) { dialogs.push(opts); return {}; }
    };
    const READY = { state: 'ready', identity: { locked: false, active: 'a1' } };
    const adopted = { adoption: { state: 'done', from_schema: 54, notice: true } };
    const h = loadGate({ desktop: true, kit, hostInfo: adopted, userAgent: 'Macintosh' });
    await flush();
    h.snapshot.resolve(READY);
    await flush();
    assert.equal(dialogs.length, 1);
    assert.equal(dialogs[0].title, 'Ratspeak is now two apps');
    assert.equal(dialogs[0].closeButton, false);
    assert.match(dialogs[0].body, /Ratspeak Core, in the menu bar/);
    assert.match(dialogs[0].body, /Everything came along/);
    assert.doesNotMatch(dialogs[0].body, /Ratspeak 1\.1/, 'no word about the old app');
    assert.match(dialogs[0].body, /^<ul aria-label="Ratspeak and Ratspeak Core">/, 'the kit’s facts list');
    assert.match(dialogs[0].foot, />Got it</);
    dialogs[0].onClose(null);
    assert.equal(h.calls.invoke.at(-1), 'api_adoption_notice_seen', 'seen however it closes');
    h.emit({ state: 'absent' });
    h.emit(READY);
    await flush();
    assert.equal(dialogs.length, 1, 'once');

    for (const [label, options] of [
        ['already seen', { desktop: true, kit, hostInfo: { adoption: { state: 'done', notice: false } } }],
        ['never adopted', { desktop: true, kit, hostInfo: { adoption: { state: 'none' } } }],
        ['a phone', { kit, hostInfo: adopted }]
    ]) {
        const quiet = loadGate(options);
        await flush();
        quiet.snapshot.resolve(READY);
        await flush();
        assert.equal(dialogs.length, 1, label);
    }
    const tray = loadGate({ desktop: true, kit, hostInfo: adopted, userAgent: 'Windows' });
    await flush();
    tray.snapshot.resolve(READY);
    await flush();
    assert.match(dialogs[1].body, /Ratspeak Core, in the tray/);
});

test('a rescued Ratspeak 1.x database says what it lost, on a phone too', async () => {
    const shown = async (rebuilt, desktop) => {
        const dialogs = [];
        const kit = {
            icon: name => '<i>' + name + '</i>',
            esc: text => text,
            agreement: { facts: rows => rows.map(row => row.join(' · ')).join('\n') },
            dialog(opts) { dialogs.push(opts); return {}; }
        };
        const h = loadGate({ desktop, kit, hostInfo: { adoption: { state: 'done', notice: true, rebuilt } }, userAgent: 'Macintosh' });
        await flush();
        h.snapshot.resolve({ state: 'ready', identity: { locked: false, active: 'a1' } });
        await flush();
        return dialogs[0];
    };
    const both = await shown({ lost_messages: 3, lost_contacts: 1 }, true);
    assert.match(both.body, /Almost everything came along · Your old data was damaged, and 3 messages and 1 contact couldn’t be recovered\./);
    assert.match((await shown({ lost_messages: null, lost_contacts: 0 }, true)).body, /some messages or contacts may be missing/);
    assert.match((await shown({ lost_messages: 0, lost_contacts: 0 }, true)).body, /Everything came along/, 'nothing lost, nothing to say');
    const phone = await shown({ lost_messages: 1, lost_contacts: 0 }, false);
    assert.equal(phone.title, 'Almost everything came along');
    assert.match(phone.body, /1 message couldn’t be recovered/);
    assert.equal(await shown({ lost_messages: 0, lost_contacts: 0 }, false), undefined);
});

test('unlocking in any app closes the PIN sheet and reloads on the unlocked identity', async () => {
    const h = loadGate();
    await flush();
    h.snapshot.resolve({ state: 'ready', identity: { locked: true, active: 'a1' } });
    await flush();
    const sheet = h.newElement('hw-unlock-overlay', 'DIV', h.body);
    h.emit({ state: 'ready', identity: { locked: true, active: 'a1' } });
    assert(sheet.isConnected, 'a locked identity keeps its PIN sheet');
    assert.equal(h.calls.bootstrap, 0);
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert(!sheet.isConnected, 'an identity unlocked elsewhere closes the PIN sheet');
    assert.equal(h.calls.bootstrap, 1, 'and the app reloads on it, once');
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.calls.bootstrap, 1);
});

test('a window that missed a switch drops the old identity and reloads on the new one', async () => {
    const h = await readyGate();
    h.emit({ state: 'ready', identity: { locked: false, active: 'a1' } });
    assert.equal(h.calls.forgotten, 0);
    // The link was paused through the switch: only the new identity is seen.
    h.emit({ state: 'ready', identity: { locked: false, active: 'b2' } });
    assert.equal(h.calls.forgotten, 1, "the first identity's views are dropped");
    assert.equal(h.calls.bootstrap, 1, 'and the app reloads on the second');
    // identity_switched already reset the window for this one.
    h.RS.hostState.noteIdentity('c3');
    h.emit({ state: 'ready', identity: { locked: false, active: 'c3' } });
    assert.equal(h.calls.forgotten, 1);
    assert.equal(h.calls.bootstrap, 1);
});

test('an update prompt opens the releases page and retries once the window is back', async () => {
    const h = await readyGate();
    h.focusWindow();
    assert(!h.calls.invoke.includes('host_reconnect'), 'a ready window never nudges the link');
    h.emit({ state: 'version_mismatch', update: 'app' });
    h.update.listeners.click();
    await flush();
    assert.deepEqual(h.calls.opened, ['https://releases.example']);
    h.focusWindow();
    assert.equal(h.calls.invoke.filter(command => command === 'host_reconnect').length, 1,
        'returning from an update tries the host again at once');
    h.emit({ state: 'absent' });
    h.focusWindow();
    assert.equal(h.calls.invoke.filter(command => command === 'host_reconnect').length, 1,
        'only an update prompt nudges; the link retries the rest itself');
});

test('a live event outranks a slower snapshot, and a failed snapshot means absent', async () => {
    const raced = loadGate();
    await flush();
    raced.emit({ state: 'switching' });
    raced.snapshot.resolve({ state: 'ready' });
    await flush();
    assert.equal(raced.RS.hostState.current(), 'switching');
    assert(raced.gated());

    const failed = loadGate({ snapshotFails: true });
    await flush();
    assert.equal(failed.RS.hostState.current(), 'absent');
    assert.equal(failed.action.hidden, false);

    const noBridge = loadGate({ listenFails: true });
    await flush();
    assert.deepEqual(noBridge.calls.invoke, ['host_state'], 'the snapshot still runs without the listener');
    noBridge.snapshot.resolve({ state: 'ready' });
    await flush();
    assert.equal(noBridge.RS.hostState.current(), 'ready');
});

test('regating mid-session restores focus and modality on recovery', async () => {
    const h = await readyGate();
    h.composer.focus();
    h.emit({ state: 'connecting' });
    assert(h.gated());
    assert.equal(h.gate.getAttribute('aria-modal'), 'true');
    assert.equal(h.app.inert, true);
    assert.equal(h.document.activeElement, h.gate);
    h.emit({ state: 'ready' });
    assert.equal(h.app.inert, false);
    assert.deepEqual(h.calls.restored, ['composer']);
    assert.equal(h.calls.bootstrap, 1);

    h.composer.focus();
    h.emit({ state: 'absent' });
    h.composer.isConnected = false;
    h.emit({ state: 'ready' });
    assert.deepEqual(h.calls.restored, ['composer'], 'a detached element is not refocused');
});

test('the welcome keeps focus on its step title, so it is read first', async () => {
    const h = loadGate();
    await flush();
    const welcomeTitle = h.newElement('welcome-step-title', 'h2', h.gate);
    h.RS.welcome = {
        active: () => true, focusables: () => [], holds: () => true,
        leave() {}, hostChanged() {}, enter() {}
    };
    h.snapshot.resolve({ state: 'absent' });
    await flush();
    welcomeTitle.focus();
    h.emit({ state: 'connecting' });
    assert.equal(h.document.activeElement, welcomeTitle, 'engage leaves the title focused');
    h.composer.focus();
    h.emit({ state: 'absent' });
    assert.notEqual(h.document.activeElement, h.composer, 'focus outside the gate is still pulled back');
});

test('Tab and focus stay inside the gate while it is up', async () => {
    const h = loadGate();
    await flush();
    h.snapshot.resolve({ state: 'absent' });
    await flush();

    h.action.focus();
    const forward = h.dispatch('keydown', { key: 'Tab', target: h.action });
    assert(forward.defaultPrevented);
    assert.equal(h.document.activeElement, h.action);
    h.gate.focus();
    const back = h.dispatch('keydown', { key: 'Tab', shiftKey: true, target: h.gate });
    assert(back.defaultPrevented);
    assert.equal(h.document.activeElement, h.action);

    h.composer.focus();
    assert(h.gate.contains(h.document.activeElement), 'focus that escapes to the app is pulled back');
    h.toastButton.focus();
    assert.equal(h.document.activeElement, h.toastButton, 'toast actions stay focusable');

    h.action.focus();
    h.emit({ state: 'connecting' });
    assert.equal(h.document.activeElement, h.gate, 'a hidden action hands focus back to the dialog');
    const busy = h.dispatch('keydown', { key: 'Tab', target: h.gate });
    assert(busy.defaultPrevented);
    assert.equal(h.document.activeElement, h.gate);

    h.emit({ state: 'ready' });
    const free = h.dispatch('keydown', { key: 'Tab', target: h.composer });
    assert(!free.defaultPrevented);
    h.composer.focus();
    assert.equal(h.document.activeElement, h.composer);
});

test('network-app triggers invoke open_network_app and report failures', async () => {
    const h = loadGate();
    const click = h.dispatch('click', { target: h.handoffLabel });
    assert(click.defaultPrevented);
    const opens = () => h.calls.invoke.filter(command => command === 'open_network_app').length;
    assert.equal(opens(), 1);
    h.handoff.disabled = true;
    h.dispatch('click', { target: h.handoffLabel });
    assert.equal(opens(), 1, 'a disabled trigger does nothing');
    const plain = h.dispatch('click', { target: h.composer });
    assert(!plain.defaultPrevented);
    assert.equal(opens(), 1);

    const failing = loadGate({ openFails: true });
    await failing.RS.openNetworkApp();
    assert.deepEqual(failing.calls.toasts, [['Could not open Ratspeak Core', 'toast-error', 4000]]);
});

test('markup, load order and styles keep the gate accessible', () => {
    assert(indexSource.includes('<body class="host-gated">'), 'the gate covers the first paint');
    const gateTag = indexSource.match(/<div class="host-gate" id="host-gate"[^>]*>/);
    assert(gateTag, 'gate markup');
    for (const attribute of ['role="dialog"', 'aria-modal="true"', 'aria-labelledby="host-gate-title"',
        'aria-describedby="host-gate-detail"', 'tabindex="-1"']) {
        assert(gateTag[0].includes(attribute), attribute);
    }
    assert(/id="host-gate-status" role="status" aria-live="polite"/.test(indexSource));
    assert(/id="host-gate-action"[^>]*data-open-network-app/.test(indexSource));
    assert(indexSource.includes('class="ui-spin host-gate-spinner"'));
    assert(/<section class="ui-card solo-card host-gate-card">/.test(indexSource), 'the gate is the kit solo card');

    const order = ['state.js', 'constants.js', 'host_state.js', 'tauri_events.js']
        .map(file => indexSource.indexOf('/static/js/' + file + '?'));
    assert(order.every(index => index > 0), 'all gate scripts load');
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'state.js < constants.js < host_state.js < tauri_events.js');
    assert(/^function _rsBootstrapOnLoad\(\)/m.test(eventsSource), 'the bootstrap the gate re-runs');
    assert(/^function _fireViewLifecycle\(viewId\)/m.test(navSource));

    assert(messengerCss.includes('body.host-gated .host-gate { display: block; }'));
    assert(messengerCss.includes('.host-gate [hidden] { display: none !important; }'));
    assert(messengerCss.includes('body.host-gated .hw-unlock-overlay { visibility: hidden; }'));
    const reduced = messengerCss.slice(messengerCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    assert(/\.host-gate-card, \.host-gate-welcome/.test(reduced), 'the reveal does not move under reduced motion');
    const kitReduced = animationsCss.slice(animationsCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    assert(/animation-duration: 0\.01ms !important/.test(kitReduced), 'motion collapses under reduced motion');
});

test('_isHostGated mirrors the body class', () => {
    const start = stateSource.indexOf('function _isHostGated');
    const end = stateSource.indexOf('\n}\n', start);
    assert(start >= 0 && end > start);
    const classes = new Set(['host-gated']);
    const context = { document: { body: { classList: { contains: name => classes.has(name) } } } };
    vm.runInNewContext(stateSource.slice(start, end + 2), context);
    assert.equal(context._isHostGated(), true);
    classes.clear();
    assert.equal(context._isHostGated(), false);
    context.document.body = null;
    assert.equal(context._isHostGated(), false);
});


// Continue anyway: the line under the gate's button, only where the shell's probe passed.
const CONTINUE = '<span>Continue anyway</span><svg chevron-right></svg>';
const iconKit = () => ({ icon: name => '<svg ' + name + '></svg>' });

test('Continue anyway shows only on the gates that offer it, and only when the shell says it can serve', async () => {
    const offered = [
        [{ ios: true }, { state: 'absent', blocked: 'stopped' }, 'network_off'],
        [{ ios: true }, { state: 'absent', blocked: 'superseded' }, 'network_vpn_taken'],
        [{ ios: true }, { state: 'absent', blocked: 'not_added' }, 'network_vpn'],
        [{ ios: true }, { state: 'absent', blocked: 'failed' }, 'network_failed'],
        [{ android: { state: androidState({ installed: true, set_up: true, mode: 'client' }) } }, { state: 'absent', blocked: 'stopped' }, 'network_off'],
        // The Holding row: Ratspeak still holds the profile, Ratspeak Core stopped before the move.
        [{ android: { state: androidState({ installed: true, set_up: true, mode: 'client', profile: 'holding' }) } }, { state: 'absent', blocked: 'stopped' }, 'network_off'],
        [{}, { state: 'absent', blocked: 'storage' }, 'blocked_storage'],
        [{ desktop: true }, { state: 'absent' }, 'absent']
    ];
    for (const [platform, payload, key] of offered) {
        const h = loadGate(Object.assign({ kit: iconKit() }, platform));
        await flush();
        h.snapshot.resolve(Object.assign({ offline_possible: true }, payload));
        await flush();
        assert.equal(h.gate.dataset.state, key);
        assert.equal(h.skip.hidden, false, key + ': the line');
        assert.equal(h.skip.innerHTML, CONTINUE, key + ': its words and the decorative chevron');
        assert.equal(h.skip.dataset.offline, 'true');
        // Without the probe's word, the gate is as before.
        h.emit(Object.assign({}, payload));
        assert.equal(h.skip.hidden, true, key + ': no line without offline_possible');
    }
    const refused = [
        [{ ios: true }, { state: 'absent', blocked: 'not_set_up' }, 'network_setup'],
        [{ ios: true }, { state: 'absent', blocked: 'restored' }, 'network_restored'],
        [{ ios: true }, { state: 'absent', blocked: 'adopt_failed' }, 'network_adopt_failed'],
        [{}, { state: 'absent', blocked: 'profile_in_use' }, 'profile_in_use'],
        [{}, { state: 'absent', blocked: 'adopting' }, 'starting']
    ];
    for (const [platform, payload, key] of refused) {
        const h = loadGate(Object.assign({ kit: iconKit() }, platform));
        await flush();
        h.snapshot.resolve(Object.assign({ offline_possible: true }, payload));
        await flush();
        assert.equal(h.gate.dataset.state, key);
        assert.equal(h.skip.hidden, true, key + ': never offered');
    }
});

test('Continue anyway opens the app at once, on the offline host, and comes back if the shell cannot', async () => {
    const h = loadGate({ ios: true, kit: iconKit() });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'stopped', offline_possible: true });
    await flush();
    h.skip.listeners.click();
    assert.equal(h.calls.invoke.at(-1), 'host_continue_offline');
    assert.equal(h.gate.dataset.state, 'connecting', 'no sheet: a calm wait while the offline host starts');
    // The offline host serves: the app opens as on any ready host.
    h.emit({ state: 'ready', offline: true, core_off: 'off', identity: { locked: false, active: 'a1' } });
    await flush();
    assert.equal(h.gated(), false);
    // Core off again later: the line is back, as the choice was cleared by a full host.
    h.emit({ state: 'absent', blocked: 'stopped', offline_possible: true });
    assert.equal(h.gate.dataset.state, 'network_off');
    assert.equal(h.skip.hidden, false);

    const failing = loadGate({ ios: true, kit: iconKit(), continueFails: true });
    await flush();
    failing.snapshot.resolve({ state: 'absent', blocked: 'stopped', offline_possible: true });
    await flush();
    failing.skip.listeners.click();
    assert.equal(failing.gate.dataset.state, 'connecting');
    await flush();
    assert.equal(failing.gate.dataset.state, 'network_off', 'the gate again when the shell could not start it');
});

test('a remembered Continue anyway waits calmly instead of asking again', async () => {
    const h = loadGate({ kit: iconKit(), android: { state: androidState({ installed: true, set_up: true, mode: 'client' }) } });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'stopped', offline_possible: true, core_off_continue: true });
    await flush();
    assert.equal(h.gate.dataset.state, 'connecting', 'the shell starts the offline host itself');
    assert.equal(h.skip.hidden, true);
    // A choice the probe no longer allows asks nothing either: the plain gate.
    h.emit({ state: 'absent', blocked: 'stopped', offline_possible: false, core_off_continue: true });
    assert.equal(h.gate.dataset.state, 'network_off');
    assert.equal(h.skip.hidden, true);
});

test('desktop: Turn off holds, and the gate turns Ratspeak Core on', async () => {
    const h = loadGate({ desktop: true, kit: iconKit() });
    await flush();
    h.snapshot.resolve({ state: 'absent', offline_possible: true });
    await flush();
    h.autostart({ phase: 'off' });
    assert.equal(h.gate.dataset.state, 'network_off', 'the marker: no quiet start');
    assert.equal(h.title.textContent, 'Ratspeak Core is off');
    assert.equal(h.detail.textContent, 'Turn it on in Ratspeak Core to send and receive messages.');
    assert.equal(h.action.hidden, false);
    assert.equal(h.action.textContent, 'Turn on');
    assert.equal(h.action.hasAttribute('data-open-network-app'), false);
    assert.equal(h.skip.hidden, false, 'Continue anyway under Turn on');
    h.dispatch('click', { target: h.action });
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'core_turn_on');
    // Elsewhere the button opens Ratspeak Core as before.
    h.autostart({ phase: 'gave_up' });
    assert.equal(h.gate.dataset.state, 'absent');
    assert.equal(h.action.textContent, 'Open Ratspeak Core');
    assert.equal(h.action.hasAttribute('data-core-turn-on'), false);
    h.dispatch('click', { target: h.action });
    await flush();
    assert.equal(h.calls.invoke.at(-1), 'open_network_app');
});

test('desktop: the shell’s own word on a Turn off is the off gate, before the quiet start looks', async () => {
    const h = loadGate({ desktop: true, kit: iconKit() });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'stopped', offline_possible: true });
    await flush();
    assert.equal(h.gate.dataset.state, 'network_off');
    assert.equal(h.title.textContent, 'Ratspeak Core is off');
    assert.equal(h.action.textContent, 'Turn on');
    assert.equal(h.skip.hidden, false, 'Continue anyway');
});

test('iOS: Ratspeak Core off keeps Open Ratspeak Core, since only it starts its VPN', async () => {
    const h = loadGate({ ios: true, kit: iconKit() });
    await flush();
    h.snapshot.resolve({ state: 'absent', blocked: 'stopped', offline_possible: true });
    await flush();
    assert.equal(h.action.textContent, 'Open Ratspeak Core');
    assert.equal(h.action.hasAttribute('data-open-network-app'), true);
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try {
            await fn();
            console.log('  ok  ' + name);
        } catch (error) {
            failures++;
            console.error('FAIL  ' + name);
            console.error(error && error.stack ? error.stack : error);
        }
    }
    if (failures) {
        console.error(failures + ' failure(s)');
        process.exit(1);
    }
    console.log('all ' + tests.length + ' host gate checks passed');
})();
