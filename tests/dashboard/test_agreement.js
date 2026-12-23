#!/usr/bin/env node
// Ratspeak's agreement: the kit's step (RS.kit.agreement)
// between W1 and W2 or the restore hand-off for both W1 choices, with Back, Escape and W2's Back;
// Before you continue (Before you start in a window that never ran) and Updated policies in the gate
// at the first ready, with the app inert behind it; documents opening above the gate; the record in
// this app's own preferences, read before the gate lets go; a browser session skipping it. The kit
// itself is tested in Ratspeak Core's suite.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument, makeEvent } = require('./fixtures/mini_dom');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(dashboard, file), 'utf8');
const sources = ['static/js/ui_kit.js', 'static/js/host_state.js', 'static/js/welcome.js', 'static/js/legal_documents.js']
    .map(file => [file, read(file)]);
const indexBody = /<body[^>]*>([^]*)<\/body>/.exec(read('index.html'))[1].replace(/<script[^]*?<\/script>/g, '');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const same = (actual, expected, message) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
const CURRENT = { terms: '2026-11-22', privacy: '2026-11-29', guidelines: '2026-11-22' };
const NEW_PROFILE = { state: 'ready', identity: { locked: false, active: '' } };
const READY = { state: 'ready', identity: { locked: false, active: 'a1b2' } };
// A window that ran before: its tour, or the companion note, was recorded.
const RAN = { ratspeak_welcome_tour: 'done' };

function harness(opts = {}) {
    const time = { now: 0, timers: [], seq: 0 };
    const setTimeout = (fn, ms) => { const id = ++time.seq; time.timers.push({ id, fn, at: time.now + (ms || 0) }); return id; };
    const clearTimeout = id => { time.timers = time.timers.filter(t => t.id !== id); };
    const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
    const advance = async ms => {
        const until = time.now + ms;
        await flush();
        for (;;) {
            time.timers.sort((a, b) => a.at - b.at || a.id - b.id);
            const next = time.timers[0];
            if (!next || next.at > until) break;
            time.timers.shift();
            time.now = next.at;
            next.fn();
            await flush();
        }
        time.now = until;
        await flush();
    };
    const doc = createDocument(indexBody);
    const calls = [];
    const listeners = {};
    const sheets = [];
    let accepted = opts.accepted === undefined ? null : opts.accepted;
    let releaseAgreement = null;
    const replies = Object.assign({
        agreement_state: () => (opts.slowAgreement ? new Promise(resolve => { releaseAgreement = () => resolve({ accepted }); }) : { accepted, elsewhere: opts.core ? opts.core() : null }),
        accept_agreement: args => { accepted = { documents: args.documents, at: 1 }; return { accepted }; },
        host_state: () => opts.host || NEW_PROFILE,
        request_app_route: () => ({ delivered: true })
    }, opts.replies || {});
    const RS = {
        appLock: { shown: () => false, clear: () => false, showRestart() {}, word: () => 'PIN', arrived() {} },
        invoke(name, args) {
            calls.push({ name, args });
            if (!replies[name]) return Promise.resolve({});
            try { return Promise.resolve(replies[name](args)); } catch (error) { return Promise.reject(error); }
        },
        listen(name, fn) { listeners[name] = fn; return Promise.resolve(() => {}); },
        firstRun: { startTour() {}, afterTour() {} },
        openExternalUrl() { return Promise.resolve(true); }
    };
    if (opts.web) {
        RS.connection = { kind: 'web' };
        RS.isWeb = () => true;
    }
    const context = {
        window: { RS, matchMedia: () => ({ matches: false }), innerWidth: 1280, innerHeight: 800, addEventListener() {} },
        document: doc,
        navigator: { userAgent: 'Macintosh' },
        MutationObserver: function() { this.observe = () => {}; },
        setTimeout, clearTimeout,
        Intl, Date, Math, console, Promise, JSON,
        localStorage: {
            getItem: key => (opts.storage && Object.hasOwn(opts.storage, key) ? opts.storage[key] : null),
            setItem() {},
            removeItem() {}
        },
        escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
        isTouchDevice: () => false,
        isAndroid: () => false,
        haptic() {},
        showToast() {},
        _rsBuildSheet(options, onClose) {
            const overlay = doc.createElement('div');
            overlay.className = 'ui-modal rs-sheet-shell open';
            overlay.style.zIndex = 'var(--z-overlay)';
            const box = doc.createElement('div');
            box.className = 'ui-dialog';
            box.setAttribute('tabindex', '-1');
            const title = doc.createElement('h2');
            const body = doc.createElement('div');
            const footer = doc.createElement('div');
            [title, body, footer].forEach(el => box.appendChild(el));
            overlay.appendChild(box);
            doc.body.appendChild(overlay);
            // As the kit dialog does: it takes focus as it opens.
            box.focus();
            const sheet = {
                options, overlay, sheet: box, title, body, footer, closed: false,
                present() {},
                dismiss() {
                    if (sheet.closed) return;
                    sheet.closed = true;
                    overlay.remove();
                    if (onClose) onClose(true);
                }
            };
            sheets.push(sheet);
            return sheet;
        }
    };
    context.window.window = context.window;
    context.RS = RS;
    vm.createContext(context);
    // Scripts run while the page loads, each with its own microtasks after it, as in a browser.
    doc.readyState = 'loading';
    return (async () => {
        for (const [file, source] of sources) {
            vm.runInContext(source, context, { filename: file });
            await flush();
        }
        doc.readyState = 'interactive';
        doc.listeners.filter(l => l.type === 'DOMContentLoaded').forEach(l => l.fn());
        return finish();
    })();
    function finish() {
    const $ = sel => doc.querySelector(sel);
    const h = {
        doc, calls, sheets, context, $, advance, flush,
        names: () => calls.map(c => c.name),
        emit: state => listeners.host_state(state),
        accepted: () => accepted,
        releaseAgreement: () => releaseAgreement(),
        gate: () => $('#host-gate'),
        gated: () => doc.body.classList.contains('host-gated'),
        title: () => { const t = $('#host-gate-welcome .welcome-title'); return t ? t.textContent : null; },
        step: () => (h.context.RS.welcome.active() ? $('#host-gate-welcome').getAttribute('data-step') : null),
        row: id => $('#host-gate-welcome [data-agreement-doc="' + id + '"]'),
        agree: () => $('#host-gate-welcome [data-agreement-agree]'),
        press: async sel => { $('#host-gate-welcome ' + sel).click(); await advance(60); },
        key: async key => {
            doc.body.dispatchEvent(makeEvent('keydown', { key }));
            await advance(60);
        },
        async view(id) {
            h.row(id).click();
            await flush();
            sheets[sheets.length - 1].dismiss();
            await advance(60);
        },
        async viewAll() { for (const id of ['terms', 'privacy', 'guidelines']) await h.view(id); }
    };
    return h;
    }
}

test('Get started passes through the agreement, then W2', async () => {
    const h = await harness();
    await h.advance(60);
    assert.equal(h.title(), 'Welcome to Ratspeak');
    await h.press('[data-welcome="start"]');
    assert.equal(h.step(), 'agree');
    assert.equal(h.title(), 'Before you start');
    assert.equal(h.gate().getAttribute('aria-labelledby'), 'welcome-step-title', 'the gate is named by the step');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent, 'Ratspeak has no account and no tracking. These explain the rest.');
    same(h.doc.querySelectorAll('#host-gate-welcome [data-agreement-doc]').map(b => b.getAttribute('data-agreement-doc')),
        ['terms', 'privacy', 'guidelines'], 'three documents');
    assert.equal(h.$('#host-gate-welcome .ui-agreement-hint').textContent, 'View each one to continue. 0 of 3 viewed.');
    assert.ok(h.$('#host-gate-welcome [data-agreement-back]'), 'Back on Ratspeak’s first run');
    // An early press goes to the first row, and shows it.
    await h.press('[data-agreement-agree]');
    assert.equal(h.doc.activeElement, h.row('terms'));
    assert.ok(h.row('terms').classList.contains('is-focus'));
    assert.equal(h.names().includes('accept_agreement'), false);
    // A document opens above the gate, inside it, so the gate's focus guard keeps it.
    h.row('terms').click();
    await h.flush();
    const sheet = h.sheets[0];
    assert.equal(sheet.overlay.parentNode, h.gate());
    assert.ok(sheet.overlay.classList.contains('is-over-gate'));
    assert.equal(sheet.overlay.style.zIndex, '', 'the gate rule places it');
    assert.equal(sheet.title.textContent, 'Terms of Use');
    assert.ok(sheet.overlay.contains(h.doc.activeElement), 'focus is in the document, not taken back by the gate');
    await h.key('Escape');
    assert.equal(h.title(), 'Before you start', 'Escape belongs to the open document, not Back');
    sheet.dismiss();
    await h.advance(60);
    assert.ok(h.row('terms').classList.contains('is-viewed'));
    await h.view('privacy');
    await h.view('guidelines');
    assert.equal(h.agree().hasAttribute('aria-disabled'), false);
    await h.press('[data-agreement-agree]');
    same(h.calls.find(c => c.name === 'accept_agreement').args, { documents: CURRENT }, 'each document’s effective date');
    assert.equal(h.title(), 'What’s your name?');
});

test('Back and Escape return to W1 and keep the marks; W2’s Back returns to the step', async () => {
    const h = await harness();
    await h.advance(60);
    await h.press('[data-welcome="start"]');
    await h.view('terms');
    await h.press('[data-agreement-back]');
    assert.equal(h.title(), 'Welcome to Ratspeak');
    await h.press('[data-welcome="start"]');
    assert.ok(h.row('terms').classList.contains('is-viewed'), 'marks last for the step');
    assert.equal(h.$('#host-gate-welcome .ui-agreement-hint').textContent, 'View each one to continue. 1 of 3 viewed.');
    await h.key('Escape');
    assert.equal(h.title(), 'Welcome to Ratspeak', 'Escape is Back on the first run');
    await h.press('[data-welcome="start"]');
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.equal(h.title(), 'What’s your name?');
    await h.press('[data-welcome="back"]');
    assert.equal(h.title(), 'Before you start', 'W2’s Back returns to the step');
    assert.equal(h.agree().hasAttribute('aria-disabled'), false, 'still agreed, still ready');
    await h.press('[data-agreement-back]');
    assert.equal(h.title(), 'Welcome to Ratspeak');
});

test('I already have an identity passes through the agreement, then hands off to restore', async () => {
    const h = await harness();
    await h.advance(60);
    await h.press('[data-welcome="restore"]');
    assert.equal(h.title(), 'Before you start');
    assert.equal(h.names().includes('request_app_route'), false, 'nothing opens before Agree');
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.equal(h.title(), 'Welcome to Ratspeak');
    assert.equal(h.$('#welcome-restore-note').hidden, false);
    same(h.calls.find(c => c.name === 'request_app_route').args, { args: { app: 'network_app', route: 'setup', arg: 'restore' } });
});

test('once accepted, W1’s choices go straight on', async () => {
    const h = await harness({ accepted: { documents: CURRENT, at: 1 } });
    await h.advance(60);
    await h.press('[data-welcome="start"]');
    assert.equal(h.title(), 'What’s your name?');
});

test('an identity set up elsewhere while the step waits: Agree goes to the app, not W2', async () => {
    const h = await harness();
    await h.advance(60);
    await h.press('[data-welcome="start"]');
    h.emit(READY);
    await h.advance(60);
    assert.equal(h.step(), 'agree', 'the step stays until agreed');
    assert.ok(h.gated());
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.equal(h.gated(), false);
    assert.equal(h.step(), null);
});

test('a profile in use without an acceptance: Before you continue in the gate, the app inert behind', async () => {
    const h = await harness({ host: READY, storage: RAN });
    await h.advance(60);
    assert.ok(h.gated());
    assert.equal(h.step(), 'agree-gate');
    assert.equal(h.title(), 'Before you continue');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent,
        'Agree once to keep using Ratspeak. Your messages, contacts, and settings stay as they are.');
    assert.equal(h.$('#host-gate-welcome [data-agreement-back]'), null, 'no Back');
    assert.equal(h.$('#toast-container').inert, undefined, 'toasts stay reachable');
    assert.ok(h.doc.body.children.filter(el => el.id !== 'host-gate' && el.id !== 'toast-container' && el.localName !== 'script').every(el => el.inert),
        'the app is inert behind the gate');
    await h.view('privacy');
    assert.ok(h.sheets[0].body.innerHTML.includes('What changed'), 'someone who used Ratspeak before reads what changed');
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.equal(h.gated(), false, 'Agree lets the app in');
    same(h.accepted().documents, CURRENT);
});

test('a window that never ran, on a host set up elsewhere: Before you start, the first-run lead, no Back', async () => {
    for (const storage of [{}, { unrelated: 'x' }]) {
        const h = await harness({ host: READY, storage });
        await h.advance(60);
        assert.ok(h.gated());
        assert.equal(h.step(), 'agree-gate');
        assert.equal(h.title(), 'Before you start');
        assert.equal(h.$('#host-gate-welcome .solo-lead').textContent,
            'Ratspeak has no account and no tracking. These explain the rest.');
        assert.equal(h.$('#host-gate-welcome [data-agreement-back]'), null, 'no Back');
        await h.view('privacy');
        assert.ok(!h.sheets[0].body.innerHTML.includes('What changed'), 'nothing changed for someone new');
        await h.viewAll();
        await h.press('[data-agreement-agree]');
        assert.equal(h.gated(), false);
        same(h.accepted().documents, CURRENT);
    }
    // Either record of an earlier run makes it a window that ran.
    for (const storage of [RAN, { ratspeak_companion_note: 'done' }]) {
        const h = await harness({ host: READY, storage });
        await h.advance(60);
        assert.equal(h.title(), 'Before you continue', JSON.stringify(storage));
    }
});

test('Updated policies: only the changed document is marked and asked for', async () => {
    const h = await harness({ host: READY, accepted: { documents: Object.assign({}, CURRENT, { privacy: '2026-08-15' }), at: 1 } });
    await h.advance(60);
    assert.equal(h.title(), 'Updated policies');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent,
        'The Privacy Policy changed on November 29, 2026. It now covers the camera, the public map, and update checks.');
    assert.ok(h.row('terms').classList.contains('is-viewed'));
    assert.equal(h.row('privacy').querySelector('.ui-tag').textContent, 'Updated');
    await h.press('[data-agreement-agree]');
    assert.equal(h.doc.activeElement, h.row('privacy'));
    await h.view('privacy');
    assert.ok(h.sheets[0].body.innerHTML.includes('<strong>What changed:</strong>'));
    await h.press('[data-agreement-agree]');
    assert.equal(h.gated(), false);
});

test('accepted and current: the first ready lets the app in at once', async () => {
    const h = await harness({ host: READY, accepted: { documents: CURRENT, at: 1 } });
    await h.advance(60);
    assert.equal(h.gated(), false);
    assert.equal(h.step(), null);
});

test('what was agreed to in Ratspeak Core is not asked again, and is kept as this app’s own', async () => {
    const core = { documents: Object.assign({ data: '2026-11-22' }, CURRENT), at: 1 };
    const h = await harness({ host: READY, core: () => core });
    await h.advance(60);
    assert.equal(h.gated(), false);
    assert.equal(h.sheets.length, 0);
    same(h.accepted().documents, CURRENT, 'only the documents this app shows');

    // One Ratspeak Core has only an older version of is asked for, alone.
    const older = await harness({ host: READY, storage: RAN, core: () => ({ documents: Object.assign({}, CURRENT, { privacy: '2026-08-15' }), at: 1 }) });
    await older.advance(60);
    assert.equal(older.title(), 'Updated policies');
    assert.equal(older.accepted(), null);
    await older.view('privacy');
    await older.press('[data-agreement-agree]');
    assert.equal(older.gated(), false);
});

test('Ratspeak Core set up while this window was open: read again before asking', async () => {
    let core = null;
    const h = await harness({ core: () => core });
    await h.advance(3000);
    core = { documents: CURRENT, at: 1 };
    h.context.Date = { now: () => Date.now() + 60000 };
    h.emit(READY);
    await h.advance(60);
    assert.equal(h.gated(), false);
    same(h.accepted().documents, CURRENT);

    // Once it is asked, a word from the host never takes the step away.
    core = null;
    const asked = await harness({ host: READY, core: () => core });
    await asked.advance(60);
    assert.equal(asked.step(), 'agree-gate');
    const row = asked.row('terms');
    asked.context.Date = { now: () => Date.now() + 60000 };
    asked.emit(READY);
    await asked.advance(60);
    assert.equal(asked.step(), 'agree-gate');
    assert.equal(asked.row('terms'), row, 'the same step, not drawn again');

    core = null;
    const w1 = await harness({ core: () => core });
    await w1.advance(60);
    core = { documents: CURRENT, at: 1 };
    w1.context.Date = { now: () => Date.now() + 60000 };
    await w1.press('[data-welcome="start"]');
    assert.equal(w1.step(), 'name', 'straight to the name');
});

test('the gate waits for this app’s record before letting go', async () => {
    const h = await harness({ host: READY, slowAgreement: true, accepted: { documents: CURRENT, at: 1 } });
    await h.advance(60);
    assert.ok(h.gated(), 'not before the record is read');
    assert.equal(h.gate().getAttribute('data-state'), 'connecting');
    h.releaseAgreement();
    await h.advance(60);
    assert.equal(h.gated(), false);
});

test('the step never shows over the host’s own states, and comes back with its marks', async () => {
    const h = await harness({ host: READY, storage: RAN });
    await h.advance(60);
    await h.view('terms');
    h.emit({ state: 'absent' });
    await h.advance(60);
    assert.equal(h.step(), null);
    assert.equal(h.gate().getAttribute('data-state'), 'absent');
    h.emit(READY);
    await h.advance(60);
    assert.equal(h.title(), 'Before you continue');
    assert.ok(h.row('terms').classList.contains('is-viewed'));
});

test('a save that fails keeps the step and says why', async () => {
    const h = await harness({ host: READY, replies: { accept_agreement: () => { throw new Error('Could not save the preference: read-only'); } } });
    await h.advance(60);
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.ok(h.gated());
    assert.equal(h.$('#host-gate-welcome .ui-error').textContent, 'Could not save the preference: read-only');
});

test('a browser (Web access) asks once from its own record, with no first run', async () => {
    const h = await harness({ host: READY, web: true });
    await h.advance(60);
    assert.ok(h.names().includes('agreement_state'), 'the record this browser keeps (web_connection.js)');
    assert.ok(h.gated(), 'the app waits behind the gate');
    assert.equal(h.title(), 'Before you continue');
    same(h.doc.querySelectorAll('#host-gate-welcome [data-agreement-doc]').map(b => b.getAttribute('data-agreement-doc')),
        ['terms', 'privacy', 'guidelines'], 'the same three documents');
    assert.equal(h.$('#host-gate-welcome [data-agreement-back]'), null);
    h.row('privacy').click();
    await h.flush();
    assert.equal(h.sheets[0].overlay.parentNode, h.gate(), 'the same sheet, above the gate');
    h.sheets[0].dismiss();
    await h.advance(60);
    await h.viewAll();
    await h.press('[data-agreement-agree]');
    assert.equal(h.gated(), false);
    same(h.accepted().documents, CURRENT, 'versioned as the apps’ records are');
    const fn = /function renderSettingsAgreement\(\) \{[^]*?\n\}\n/.exec(read('static/js/settings.js'))[0];
    vm.runInContext(fn + '\nthis.renderSettingsAgreement = renderSettingsAgreement;', h.context);
    await h.context.renderSettingsAgreement();
    assert.equal(h.$('#settings-agreement-foot').hidden, false, 'Settings says when, in a browser too');
    h.emit({ state: 'connecting' });
    h.emit(READY);
    await h.advance(60);
    assert.equal(h.gated(), false, 'once per browser');
    // A document that changed asks again with Updated policies.
    const u = await harness({ host: READY, web: true, accepted: { documents: Object.assign({}, CURRENT, { privacy: '2026-08-15' }), at: 1 } });
    await u.advance(60);
    assert.equal(u.title(), 'Updated policies');
    assert.equal(u.$('#host-gate-welcome .ui-agreement-hint').textContent, 'View the updated Privacy Policy to continue.');
    // No first run or tour in a browser: identities are set up in Ratspeak Core.
    const n = await harness({ web: true });
    await n.advance(60);
    assert.equal(n.step(), null, 'no welcome');
    assert.equal(n.$('#host-gate-title').textContent, 'Set up Ratspeak Core');
    for (const name of ['enter', 'replay', 'stampChanged']) assert.equal(n.context.RS.welcome[name], undefined, name);
});

test('Settings says when this app’s agreement was accepted, and Agree in the gate updates it', async () => {
    const at = 1795023660;
    const expected = 'You agreed on ' + new Date(at * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + '.';
    const h = await harness({ host: READY, accepted: { documents: CURRENT, at } });
    const fn = /function renderSettingsAgreement\(\) \{[^]*?\n\}\n/.exec(read('static/js/settings.js'))[0];
    vm.runInContext(fn + '\nthis.renderSettingsAgreement = renderSettingsAgreement;', h.context);
    await h.context.renderSettingsAgreement();
    const foot = h.$('#settings-agreement-foot');
    assert.equal(foot.textContent, expected);
    assert.equal(foot.hidden, false);
    assert.equal(h.$('#panel-settings-about').contains(foot), true, 'under the policies');
    const rows = h.$('#panel-settings-about').querySelectorAll('[data-about-document]');
    same(rows.map(b => b.getAttribute('data-about-document')), ['terms', 'privacy', 'guidelines', 'support', 'licenses'],
        'the agreement’s order');
    same(rows.map(b => b.querySelector('.ui-prop-label').textContent),
        rows.map(b => h.context.RS.legal.documents[b.getAttribute('data-about-document')].title), 'each by its document’s name');
    // A profile in use: no line until Agree, then the line at once.
    const g = await harness({ host: READY });
    vm.runInContext(fn + '\nthis.renderSettingsAgreement = renderSettingsAgreement;', g.context);
    await g.context.renderSettingsAgreement();
    assert.equal(g.$('#settings-agreement-foot').hidden, true);
    await g.viewAll();
    await g.press('[data-agreement-agree]');
    assert.equal(g.$('#settings-agreement-foot').hidden, false);
    assert.match(g.$('#settings-agreement-foot').textContent, /^You agreed on [A-Z][a-z]+ \d{1,2}, \d{4}\.$/);
});

// A run that stops awaiting fails rather than exiting quietly.
process.exitCode = 1;
(async () => {
    for (const { name, fn } of tests) {
        try {
            await fn();
        } catch (error) {
            console.error('FAIL ' + name);
            throw error;
        }
    }
    console.log('Agreement tests passed (' + tests.length + ')');
    process.exitCode = 0;
})().catch(error => {
    console.error(error);
    process.exit(1);
});
