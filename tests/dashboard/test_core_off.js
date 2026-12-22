#!/usr/bin/env node
// Ratspeak while Ratspeak Core is off: the banner and its variants, the
// waiting mark and Delivery details, the Calls dialog, the channel line, Offline Inbox and Announce,
// the refusal toast, and the hand-back to a full host taking all of it away without a reload. Runs
// the real index.html, ui_kit.js, host_state.js and core_off.js on fixtures/mini_dom.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument, makeEvent, dispatch } = require('./fixtures/mini_dom');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(dashboard, file), 'utf8');
const sources = ['static/js/ui_kit.js', 'static/js/host_state.js', 'static/js/core_off.js'].map(file => [file, read(file)]);
const indexBody = /<body[^>]*>([^]*)<\/body>/.exec(read('index.html'))[1].replace(/<script[^]*?<\/script>/g, '');
const lxmfSource = read('static/js/lxmf.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const OFFLINE = { state: 'ready', offline: true, core_off: 'off', identity: { locked: false, active: 'a1' } };
const FULL = { state: 'ready', identity: { locked: false, active: 'a1' } };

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

async function page(opts = {}) {
    const doc = createDocument(indexBody);
    // The welcome's agreement holds a first ready; its own suites cover that.
    const welcome = doc.getElementById('host-gate-welcome');
    welcome.parentNode.removeChild(welcome);
    const calls = [];
    const toasts = [];
    const listeners = {};
    const RS = {
        appLock: { shown: () => false, clear: () => false, showRestart() {}, word: () => 'PIN', arrived() {} },
        invoke(name, args) {
            calls.push(name);
            if (name === 'host_state') return Promise.resolve(opts.host || OFFLINE);
            if (name === 'network_autostart_state') return Promise.resolve({ phase: 'idle' });
            return Promise.resolve({});
        },
        listen(name, fn) { (listeners[name] = listeners[name] || []).push(fn); return Promise.resolve(() => {}); }
    };
    const context = {
        window: { RS, matchMedia: () => ({ matches: false }), innerWidth: opts.phone ? 390 : 1280, innerHeight: 800, addEventListener() {} },
        document: doc,
        navigator: { userAgent: 'Macintosh' },
        MutationObserver: function() { this.observe = () => {}; },
        setTimeout: () => 0, clearTimeout() {},
        Intl, Date, Math, console, Promise, JSON,
        showToast(message, kind) { toasts.push([message, kind]); },
        isCompactLayout: () => !!opts.phone,
        refreshed: 0
    };
    context.refreshInboxCard = () => { context.refreshed++; };
    if (opts.ios) context.window.__RATSPEAK_IOS__ = true;
    if (opts.desktop) context.window.__RATSPEAK_DESKTOP__ = true;
    context.window.window = context.window;
    context.RS = RS;
    vm.createContext(context);
    for (const [file, source] of sources) {
        vm.runInContext(source, context, { filename: file });
        await flush();
    }
    // The toast copy, the waiting mark and the call guard, as they ship.
    vm.runInContext(functionSource(read('static/js/toasts.js'), 'toastErrorCopy') + '\nfunction toastDeveloperDetailsEnabled() { return false; }', context);
    vm.runInContext(lxmfSource.slice(lxmfSource.indexOf('var MSG_MARKS = {'), lxmfSource.indexOf('function _messageMarkSvg(')), context);
    ['_messageMarkSvg', '_messageMarkKind', '_messageStateIconHtml', '_voiceStartCall'].forEach(name =>
        vm.runInContext(functionSource(lxmfSource, name), context));
    vm.runInContext('var lxstVoiceState = { available: true }; var _voiceDialToken = 0; function escapeHtml(v) { return String(v); }', context);
    await flush();
    const emit = payload => (listeners.host_state || []).forEach(fn => fn(payload));
    const notice = () => doc.getElementById('core-off-notice');
    const click = el => dispatch(el, makeEvent('click', { bubbles: true }));
    return { doc, calls, toasts, emit, notice, click, context, run: code => vm.runInContext(code, context) };
}

test('the offline host opens the app with the banner, and each variant says why with its action', async () => {
    const desktop = await page({ desktop: true });
    assert.equal(desktop.doc.body.classList.contains('host-gated'), false, 'the app opens on the offline host');
    let slot = desktop.notice();
    assert.equal(slot.hidden, false);
    assert.equal(slot.parentNode.className, 'main-content', 'desktop: the top of the main column');
    assert.equal(slot.querySelector('.ui-notice').className, 'ui-notice ui-notice--warning');
    assert.equal(slot.querySelector('.ui-notice-body').textContent, 'Ratspeak Core is off. Messages you send wait until it’s on.');
    const button = slot.querySelector('button');
    assert.equal(button.textContent, 'Turn on');
    assert.equal(slot.querySelector('[data-ui-close], .ui-icon-btn'), null, 'not dismissable');
    desktop.click(button);
    await flush();
    assert.equal(desktop.calls.at(-1), 'core_turn_on');
    assert.equal(desktop.doc.body.classList.contains('is-core-off'), true);

    const variants = [
        [{ ios: true }, 'off', 'Ratspeak Core is off.', 'Open Ratspeak Core'],
        [{ ios: true }, 'vpn_taken', 'Another VPN is on, so Ratspeak Core is off.', 'Open Ratspeak Core'],
        [{ ios: true }, 'failed', 'Ratspeak Core couldn’t start.', 'Open Ratspeak Core'],
        [{}, 'failed', 'Ratspeak Core couldn’t start.', 'Open Ratspeak Core'],
        [{}, 'off', 'Ratspeak Core is off.', 'Turn on']
    ];
    for (const [platform, variant, title, action] of variants) {
        const p = await page(Object.assign({ host: Object.assign({}, OFFLINE, { core_off: variant }) }, platform));
        slot = p.notice();
        assert.equal(slot.querySelector('b').textContent, title, variant);
        assert.equal(slot.querySelector('button').textContent, action, variant);
        if (action === 'Open Ratspeak Core') {
            p.click(slot.querySelector('button'));
            await flush();
            assert.equal(p.calls.at(-1), 'open_network_app', variant);
        }
    }
    // The shell's word for the action outranks the platform's.
    const asked = await page({ host: Object.assign({}, OFFLINE, { core_off_action: 'open_core' }) });
    assert.equal(asked.notice().querySelector('button').textContent, 'Open Ratspeak Core');
});

test('on a phone the banner sits under the tab’s header', async () => {
    const p = await page({ phone: true });
    const view = p.doc.querySelector('#view-message');
    view.classList.add('active');
    p.emit(FULL);
    p.emit(OFFLINE);
    const slot = p.notice();
    const head = view.querySelector('.ui-pane-head');
    const anchor = head.closest('.ui-scroll-head') || head;
    assert.equal(anchor.nextSibling, slot);
});

test('a send waits with Waiting for Ratspeak Core, and Delivery details say when it goes', async () => {
    const p = await page();
    const waiting = p.run("_messageStateIconHtml({ id: 'm1', state: 'waiting', direction: 'outbound' })");
    assert.match(waiting, /aria-label="Waiting for Ratspeak Core\. Delivery details"/);
    p.emit(FULL);
    assert.match(p.run("_messageStateIconHtml({ id: 'm1', state: 'waiting', direction: 'outbound' })"), /aria-label="Waiting to send\. Delivery details"/,
        'the full host: the mark as before');
    // Delivery details, over the kit's off model.
    const details = { RS: { kit: p.context.RS.kit }, escapeHtml: String, Date, Math };
    details.window = details;
    vm.createContext(details);
    vm.runInContext(read('static/js/delivery_details.js'), details);
    const NS = p.context.RS.kit.netStatus;
    const off = NS.model({ core: 'off' });
    const m = details.RS.deliveryDetails.model({ id: 'a'.repeat(64), state: 'waiting', direction: 'outbound' }, { state: 'waiting' }, off, {});
    assert.equal(m.line, 'It sends when Ratspeak Core is on.');
    assert.equal(m.blocked, null);
    assert.equal(m.actions.length, 0, 'nothing to try: the host would refuse it');
});

test('a call button opens Turn on Ratspeak Core to call instead of dialling', async () => {
    for (const [platform, action] of [[{ desktop: true }, 'Turn on'], [{ ios: true }, 'Open Ratspeak Core']]) {
        const p = await page(platform);
        p.run("_voiceStartCall('" + 'b'.repeat(32) + "')");
        assert.equal(p.calls.includes('voice_call'), false, 'no dial');
        const dialog = p.doc.querySelector('.core-off-call');
        assert(dialog, 'the kit dialog');
        assert.equal(dialog.querySelector('.ui-dialog-title').textContent, 'Turn on Ratspeak Core to call');
        assert.equal(dialog.querySelector('.ui-dialog-body').textContent, 'Calls go through Ratspeak Core.');
        const buttons = dialog.querySelectorAll('.ui-dialog-foot button');
        assert.deepEqual(Array.from(buttons, b => b.textContent), ['Not now', action]);
    }
});

test('channels read, and the room composer and discovery give way to one line; the list has only the banner', async () => {
    const p = await page();
    const line = p.doc.getElementById('channel-core-off');
    assert.equal(line.hidden, false);
    assert.equal(line.textContent, 'Turn on Ratspeak Core to chat in channels. Turn on');
    p.click(line.querySelector('button'));
    await flush();
    assert.equal(p.calls.at(-1), 'core_turn_on');
    const list = p.doc.querySelector('#view-channels .ch-pane-head');
    assert.equal(list.querySelectorAll('.core-off-line, [data-core-turn-on], [data-open-network-app]').length, 0,
        'the Channels list repeats nothing the banner says: one Turn on');
    assert.equal(p.doc.querySelectorAll('#core-off-notice [data-core-off-action]').length, 1);
    const css = read('static/css/14-messenger.css');
    assert.match(css, /body\.is-core-off #channel-composer,\s*body\.is-core-off #channel-hub-strip,\s*body\.is-core-off \[data-needs-core\] \{ display: none !important; \}/);
    assert.match(read('static/js/channels.js'), /'Discover on this hub'\);\n    group\.setAttribute\('data-needs-core', ''\);/);
});

test('Offline Inbox sync and Announce need Ratspeak Core on', async () => {
    const p = await page();
    const button = p.doc.createElement('button');
    button.setAttribute('aria-label', 'Check now');
    button.title = 'Check now';
    assert.equal(p.context.RS.coreOff.needs(button), true);
    assert.equal(button.disabled, true);
    assert.equal(button.title, 'Needs Ratspeak Core on');
    assert.match(read('static/js/propagation.js'), /if \(check && !\(RS\.coreOff && RS\.coreOff\.needs\(check\)\)\) check\.disabled = state\.busy;/);
    assert.match(read('static/js/settings.js'), /RS\.coreOff\.active\(\)\) \{\n\s+if \(tip\) tell\(\{ success: false, error: 'core_off', message: RS\.coreOff\.needsText \}\);\n\s+else showToast\(RS\.coreOff\.needsText/);
    p.emit(FULL);
    p.context.RS.coreOff.needs(button);
    assert.equal(button.title, 'Check now', 'the hint goes with Ratspeak Core on');
});

test('anything else the offline host refuses says to turn Ratspeak Core on', async () => {
    const p = await page();
    assert.equal(p.run("toastErrorCopy({ code: 'core_off', message: 'x' }, 'Could not join')"), 'Turn on Ratspeak Core for this.');
    assert.equal(p.run("toastErrorCopy({ code: 'internal_error', message: 'x' }, 'Could not join')"), 'Could not join');
});

test('the hand-back to a full host takes the banner and the lines away without a reload', async () => {
    const p = await page();
    assert.equal(p.notice().hidden, false);
    const before = p.context.refreshed;
    p.emit({ state: 'connecting' });
    p.emit(FULL);
    assert.equal(p.notice().hidden, true);
    assert.equal(p.notice().innerHTML, '');
    assert.equal(p.doc.body.classList.contains('is-core-off'), false);
    assert.equal(p.doc.getElementById('channel-core-off').hidden, true);
    assert.equal(p.context.RS.coreOff.active(), false);
    assert(p.context.refreshed > before, 'the inbox card redrawn in place');
    // Off again: back without a reload either.
    p.emit(OFFLINE);
    assert.equal(p.notice().hidden, false);
});

test('a narrow phone puts the banner\'s button under its words, never beside a narrow column of them', () => {
    const css = read('static/css/14-messenger.css');
    const narrow = /@media \(max-width: 420px\) \{([^]*?)\n\}/.exec(css);
    assert(narrow, 'a rule below 420 px');
    assert.match(narrow[1], /\.core-off-notice > \.ui-notice \{ flex-wrap: wrap;/, 'the notice wraps');
    assert.match(narrow[1], /\.core-off-notice > \.ui-notice > \.ui-notice-body \{ flex-basis: calc\(100% - 32px\); \}/, 'the words take the row beside the icon');
    assert.match(narrow[1], /\.core-off-notice > \.ui-notice > \.ui-btn \{ margin-left: 32px;/, 'the button lines up under the words');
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
    console.log('all ' + tests.length + ' core-off checks passed');
})();
