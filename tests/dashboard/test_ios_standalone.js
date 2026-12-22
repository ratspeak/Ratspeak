#!/usr/bin/env node
// iOS step 6: the get screen
// before any host, its two variants and the skip's warning; standalone's crossings, W1 restore, W4,
// gate copy, Settings › Network, Quick controls and the once-only Messages notice; the one Move
// card before every host state, its moving and failed cards, and the finish. Runs the real gate,
// welcome, kit and ios_client.js on fixtures/mini_dom.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument } = require('./fixtures/mini_dom');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(dashboard, file), 'utf8');
const sources = ['static/js/ui_kit.js', 'static/js/standalone_offers.js', 'static/js/ios_client.js', 'static/js/locked_data.js', 'static/js/recovery_phrase.js', 'static/js/host_state.js', 'static/js/welcome.js', 'static/js/legal_documents.js']
    .map(file => [file, read(file)]);
const indexBody = /<body[^>]*>([^]*)<\/body>/.exec(read('index.html'))[1].replace(/<script[^]*?<\/script>/g, '');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const NEW_PROFILE = { state: 'ready', identity: { locked: false, active: '' } };
const READY = { state: 'ready', identity: { locked: false, active: 'a1b2' } };
const ABSENT = { state: 'connecting' };
const RAN = { ratspeak_welcome_tour: 'done' };
const mode = {
    fresh: { installed: false, mode: 'standalone', standalone: { chosen: false, existing: false }, move: null },
    existing: { installed: false, mode: 'standalone', standalone: { chosen: false, existing: true }, move: null },
    chosen: { installed: false, mode: 'standalone', standalone: { chosen: true, existing: true }, move: null },
    client: { installed: true, mode: 'client', standalone: null, move: null },
    offer: { installed: true, mode: 'move', standalone: null, move: { phase: 'offer' } },
    moving: { installed: true, mode: 'move', standalone: null, move: { phase: 'moving' } },
    failed: { installed: true, mode: 'move', standalone: null, move: { phase: 'failed', reason: 'no_space', detail: 'StorageFull: no space' } },
    waiting: { installed: true, mode: 'move', standalone: null, move: { phase: 'waiting' } },
    gone: { installed: false, mode: 'move', standalone: null, move: { phase: 'waiting' } }
};

function harness(opts = {}) {
    const time = { now: 10 * 60 * 1000, timers: [], seq: 0 };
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
    doc.visibilityState = 'visible';
    const calls = [];
    const listeners = {};
    const opened = [];
    const storage = Object.assign({}, opts.storage || RAN);
    let ios = opts.ios || mode.fresh;
    const replies = Object.assign({
        agreement_state: () => ({ accepted: opts.firstRun ? null : { documents: context.RS.kit.agreement.record(context.RS.legal.agreement()) } }),
        host_state: () => opts.host || ABSENT,
        ios_client_state: () => ios,
        ios_choose_standalone: () => (ios = Object.assign({}, mode.chosen, { standalone: { chosen: true, existing: ios.standalone.existing } })),
        ios_move_start: () => (ios = mode.moving),
        api_list_identities: () => [{ display_name: 'Jo', is_active: false }, { display_name: 'Sam', is_active: true }],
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
        openExternalUrl(url) { opened.push(url); return Promise.resolve(opts.storeFails ? false : true); },
        copyText() { return Promise.resolve(true); }
    };
    const toasts = [];
    const context = {
        window: { RS, __RATSPEAK_IOS__: true, matchMedia: () => ({ matches: false }), innerWidth: 390, innerHeight: 844, addEventListener() {} },
        document: doc,
        navigator: { userAgent: 'iPhone' },
        MutationObserver: function() { this.observe = () => {}; },
        setTimeout, clearTimeout,
        Intl, Math, console, Promise, JSON,
        Date: { now: () => time.now },
        localStorage: {
            getItem: key => (Object.hasOwn(storage, key) ? storage[key] : null),
            setItem: (key, value) => { storage[key] = String(value); },
            removeItem: key => { delete storage[key]; }
        },
        escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
        isTouchDevice: () => true,
        isIOS: () => true,
        isAndroid: () => false,
        haptic() {},
        identityDisplayName: ident => ident.display_name,
        loadIdentities() {},
        showToast: (text, tone) => toasts.push({ text, tone })
    };
    context.window.window = context.window;
    context.RS = RS;
    vm.createContext(context);
    doc.readyState = 'loading';
    return (async () => {
        for (const [file, source] of sources) {
            vm.runInContext(source, context, { filename: file });
            await flush();
        }
        doc.readyState = 'interactive';
        doc.listeners.filter(l => l.type === 'DOMContentLoaded').forEach(l => l.fn());
        await advance(60);
        const $ = sel => doc.querySelector(sel);
        const h = {
            doc, calls, context, $, advance, flush, opened, toasts, storage,
            names: () => calls.map(c => c.name),
            host: state => listeners.host_state(state),
            ios: async next => { ios = next; listeners.ios_client_state(next); await advance(60); },
            event: (name, payload) => listeners[name](payload),
            visibility: value => {
                doc.visibilityState = value;
                doc.listeners.filter(l => l.type === 'visibilitychange').forEach(l => l.fn({ type: 'visibilitychange' }));
            },
            away: async ms => { h.visibility('hidden'); await advance(ms); h.visibility('visible'); await flush(); },
            gated: () => doc.body.classList.contains('host-gated'),
            title: () => { const t = $('#host-gate-welcome .welcome-title'); return t && !$('#host-gate-welcome').hidden ? t.textContent : null; },
            gateTitle: () => $('#host-gate-title').textContent,
            step: () => (context.RS.welcome.active() ? $('#host-gate-welcome').getAttribute('data-step') : null),
            press: async sel => { $(sel).click(); await advance(60); },
            sheet: () => doc.querySelectorAll('.ui-modal.open').pop() || null,
            sheetText: () => { const s = h.sheet(); return s ? s.textContent : ''; }
        };
        return h;
    })();
}

test('A new iPhone without Ratspeak Core says to get it first, and Get opens its listing', async () => {
    const h = await harness();
    assert.equal(h.step(), 'get');
    assert.equal(h.title(), 'Get Ratspeak Core first');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent, 'A free app that keeps you reachable, even while Ratspeak is closed.');
    const facts = h.doc.querySelectorAll('#host-gate-welcome .ui-agreement-fact-label').map(f => f.textContent);
    assert.deepEqual(facts, ['Messages while it’s closed', 'Radios and nearby devices', 'Backups']);
    assert.equal(h.$('#host-gate-welcome .ui-agreement-facts').getAttribute('aria-label'), 'What Ratspeak Core adds');
    assert.equal(h.$('[data-welcome="get-skip"]').textContent, 'Use Ratspeak without it');
    assert.ok(h.gated());
    assert.equal(h.names().includes('ios_choose_standalone'), false, 'no host until the skip');
    await h.press('[data-welcome="get-network"]');
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html']);
    assert.equal(h.step(), 'get', 'still there on return');
});

test('A listing that does not open says so', async () => {
    const h = await harness({ storeFails: true });
    await h.press('[data-welcome="get-network"]');
    assert.deepEqual(h.toasts.map(t => t.text), ['Couldn’t open the App Store. Try again.']);
});

test('The skip warns, keeps Get first, and only Use without it chooses standalone', async () => {
    const h = await harness();
    await h.press('[data-welcome="get-skip"]');
    const sheet = h.sheet();
    assert.ok(sheet, 'the warning sheet');
    assert.ok(sheet.classList.contains('is-over-gate'));
    assert.equal(sheet.parentNode, h.$('#host-gate'), 'inside the gate, so its focus guard keeps it');
    assert.equal(sheet.querySelector('.ui-dialog-title').textContent, 'Use Ratspeak without it?');
    assert.equal(sheet.querySelectorAll('.ui-dialog-points li').length, 3);
    assert.match(h.sheetText(), /Can’t make backup files\. If you lose this iPhone, only your recovery phrase restores your identity\./);
    assert.ok(sheet.querySelector('[data-ios-sheet="primary"]').classList.contains('ui-btn--primary'));
    assert.equal(sheet.querySelector('[data-ios-sheet="primary"]').textContent, 'Get Ratspeak Core');
    assert.equal(h.doc.activeElement, sheet.querySelector('.ui-dialog'), 'focus on the sheet, never a button');
    sheet.querySelector('[data-ios-sheet="primary"]').click();
    await h.advance(300);
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html']);
    assert.equal(h.names().includes('ios_choose_standalone'), false);
    await h.press('[data-welcome="get-skip"]');
    h.sheet().querySelector('[data-ios-sheet="secondary"]').click();
    await h.advance(300);
    assert.equal(h.names().filter(n => n === 'ios_choose_standalone').length, 1);
    assert.notEqual(h.step(), 'get', 'the get screen never shows again');
    h.host(NEW_PROFILE);
    await h.advance(60);
    assert.equal(h.title(), 'Welcome to Ratspeak', 'a new install goes on to W1');
});

const SUMMARY = {
    identities: [{ name: 'Jo', in_use: false }, { name: 'Sam', in_use: true }],
    paused: [{ kind: 'ble_peer', name: 'Bluetooth Peer' }, { kind: 'auto', name: 'Local' }, { kind: 'auto', name: 'Local 2' }],
    staying: ['Ruby']
};

test('Someone who used Ratspeak before reads i-update, and the skip names their own profile', async () => {
    const h = await harness({ ios: mode.existing, replies: { ios_profile_summary: () => SUMMARY } });
    assert.equal(h.title(), 'Ratspeak now uses Ratspeak Core');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent,
        'Your messages and identities are right here. Ratspeak Core keeps them reachable while Ratspeak is closed.');
    const facts = h.doc.querySelectorAll('#host-gate-welcome .ui-agreement-fact-label').map(f => f.textContent);
    assert.deepEqual(facts, ['Messages while it’s closed', 'Bluetooth, radios, and local Wi-Fi', 'Backups']);
    assert.equal(h.$('[data-welcome="get-skip"]').textContent, 'Keep using Ratspeak');
    await h.press('[data-welcome="get-skip"]');
    const sheet = h.sheet();
    assert.equal(sheet.querySelector('.ui-dialog-title').textContent, 'Keep using Ratspeak for now?');
    assert.equal(sheet.querySelector('.ui-dialog-body p').textContent, 'Everything stays on this iPhone. Until you get Ratspeak Core:');
    assert.deepEqual(sheet.querySelectorAll('.ui-dialog-points li').map(li => li.textContent), [
        'Messages arrive while Ratspeak is open. Others wait in your Offline Inbox.',
        'Bluetooth Peer and Local Network pause. Ruby stays connected.',
        'Sam is in use. Jo stays saved and moves with Sam.'
    ]);
    assert.equal(sheet.querySelector('[data-ios-sheet="secondary"]').textContent, 'Keep using Ratspeak');
    assert.equal(sheet.querySelector('[data-ios-sheet="primary"]').textContent, 'Get Ratspeak Core');
    sheet.querySelector('[data-ios-sheet="secondary"]').click();
    await h.advance(300);
    assert.equal(h.names().filter(n => n === 'ios_choose_standalone').length, 1);
    h.host(READY);
    await h.advance(60);
    assert.equal(h.gated(), false, 'an existing user goes straight to the app');
});

test('The skip’s points follow the profile, and a profile it cannot read gets the general sheet', async () => {
    const profilePoints = (await harness()).context.RS.iosClient.profilePoints;
    const points = summary => JSON.parse(JSON.stringify(profilePoints(summary)));
    assert.deepEqual(points({ identities: [{ name: 'Sam', in_use: true }], paused: [], staying: [] }),
        ['Messages arrive while Ratspeak is open. Others wait in your Offline Inbox.'], 'nothing pauses, nobody waits');
    assert.deepEqual(points({ identities: [{ name: 'Sam', in_use: true }, { name: 'Jo' }, { name: 'Kai' }],
        paused: [{ kind: 'rnode', name: 'Club radio' }], staying: ['Ruby', 'Emerald'] }).slice(1), [
        'Club radio pauses. Ruby and Emerald stay connected.',
        'Sam is in use. Jo and Kai stay saved and move with Sam.'
    ]);
    assert.equal(points(null), null);
    assert.equal(points({ identities: [] }), null);
    const h = await harness({ ios: mode.existing, replies: { ios_profile_summary: () => null } });
    await h.press('[data-welcome="get-skip"]');
    assert.equal(h.sheet().querySelector('.ui-dialog-title').textContent, 'Keep using Ratspeak for now?');
    assert.match(h.sheetText(), /Your radios and Bluetooth stay off\./);
    assert.equal(h.sheet().querySelector('[data-ios-sheet="secondary"]').textContent, 'Keep using Ratspeak');
});

test('i-core-older: an older Ratspeak Core is named before anything moves, and Not now keeps Ratspeak', async () => {
    const older = { installed: true, mode: 'move', standalone: null, move: { phase: 'core_older' } };
    const h = await harness({ ios: older });
    assert.equal(h.gateTitle(), 'Update Ratspeak Core first');
    assert.equal(h.$('#host-gate-detail').textContent,
        'This Ratspeak is newer than your Ratspeak Core. Update it, then move your data. Until then, Ratspeak keeps working here.');
    assert.equal(h.$('#host-gate-update').textContent, 'Update Ratspeak Core');
    assert.equal(h.$('#host-gate-update').hidden, false);
    assert.equal(h.$('#host-gate-skip').textContent, 'Not now');
    assert.equal(h.names().includes('ios_move_start'), false, 'nothing staged');
    await h.press('#host-gate-update');
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html']);
    await h.press('#host-gate-skip');
    h.host(READY);
    await h.advance(60);
    assert.equal(h.gated(), false, 'Ratspeak works on its own host meanwhile');
    // Staged, then refused: no Not now, since the profile is no longer here.
    await h.ios({ installed: true, mode: 'move', standalone: null, move: { phase: 'refused' } });
    assert.equal(h.gateTitle(), 'Update Ratspeak Core first');
    assert.equal(h.$('#host-gate-detail').textContent, 'This Ratspeak is newer than your Ratspeak Core. Update it to finish moving your data.');
    assert.equal(h.$('#host-gate-skip').hidden, true);
});

test('i-removed: Ratspeak Core deleted offers it again or Ratspeak on its own, on the same data', async () => {
    const h = await harness({
        ios: mode.client,
        host: { state: 'connecting', blocked: 'removed' },
        replies: { ios_use_on_its_own: () => ({ installed: false, mode: 'standalone', standalone: { chosen: true, existing: true, fallback: true }, move: null }) }
    });
    h.host({ state: 'connecting', blocked: 'removed' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Ratspeak Core was deleted');
    assert.equal(h.$('#host-gate-detail').textContent,
        'Your messages and identities are still on this iPhone. Get Ratspeak Core again, or use Ratspeak on its own for now.');
    assert.equal(h.$('#host-gate-update').textContent, 'Get Ratspeak Core');
    assert.equal(h.$('#host-gate-skip').textContent, 'Use Ratspeak on its own');
    await h.press('#host-gate-skip');
    assert.equal(h.names().filter(n => n === 'ios_use_on_its_own').length, 1);
    assert.equal(h.context.RS.iosClient.standalone(), true);
    assert.equal(h.step(), null, 'no get screen: it was chosen');
    h.host({ state: 'connecting' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Starting Ratspeak…', 'its own host’s words');
    h.host(READY);
    await h.advance(60);
    assert.equal(h.gated(), false);
    // Staged and then deleted: nothing to run on, so only Get.
    await h.ios(mode.gone);
    assert.equal(h.gateTitle(), 'Get Ratspeak Core again');
    assert.equal(h.$('#host-gate-skip').hidden, true);
});

test('i-restored, and the tunnel’s one-time update failures named as themselves', async () => {
    const h = await harness({ ios: mode.client });
    h.host({ state: 'connecting', blocked: 'restored' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Turn on Ratspeak Core');
    assert.equal(h.$('#host-gate-detail').textContent,
        'This iPhone was set up from a backup. Open Ratspeak Core and allow its VPN once, and your messages come back.');
    assert.equal(h.$('#host-gate-action').hidden, false);
    h.host({ state: 'connecting', blocked: 'adopt_failed' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Ratspeak Core couldn’t update your data');
    h.host({ state: 'connecting', blocked: 'legacy_profile' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Ratspeak Core couldn’t start');
});

test('Standalone’s one-time update: no space says how much, a failure says nothing changed, Try again starts it', async () => {
    const h = await harness({ ios: mode.chosen });
    h.host({ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'no_space', short_by: 120 * 1024 * 1024 } });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Not enough space to update your data');
    assert.equal(h.$('#host-gate-detail').textContent, 'Free up 120 MB on this phone, then try again. Your data wasn’t changed.');
    assert.equal(h.$('#host-gate-retry').hidden, false);
    await h.press('#host-gate-retry');
    assert.equal(h.names().filter(n => n === 'ios_standalone_retry').length, 1);
    h.host({ state: 'absent', blocked: 'adopt_failed', failure: { reason: 'adoption_failed' } });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Your data wasn’t changed');
});

test('Standalone: its own host’s states, never Ratspeak Core’s', async () => {
    const h = await harness({ ios: mode.chosen });
    h.host({ state: 'connecting' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Starting Ratspeak…');
    h.host({ state: 'absent', blocked: 'storage' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Ratspeak couldn’t start');
    assert.match(h.$('#host-gate-detail').textContent, /Free up some space/);
    h.host({ state: 'absent', blocked: 'newer_database' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Ratspeak needs an update');
    h.host({ state: 'absent', blocked: 'key_lost' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Your data is locked');
    assert.deepEqual(['phrase', 'backup', 'start-over'].map(name => h.$('#host-gate-' + name).hidden), [false, false, false]);
    h.host({ state: 'absent' });
    await h.advance(60);
    assert.doesNotMatch(h.gateTitle(), /isn't running|Ratspeak Core/);
    h.host(READY);
    await h.advance(60);
    assert.equal(h.gated(), false);
});

test('Every crossing opens the one sheet in standalone and Ratspeak Core as a client', async () => {
    const h = await harness({ ios: mode.chosen, host: READY });
    const reasons = {
        identity: 'Backup files, PINs, and more identities are in Ratspeak Core.',
        connections_new: 'Radios, Bluetooth, and your own servers are set up in Ratspeak Core.',
        hosting: 'Hosting is in Ratspeak Core.',
        message_activity: 'Activity is in Ratspeak Core.',
        background: 'Ratspeak Core keeps you reachable while Ratspeak is closed.'
    };
    for (const [route, reason] of Object.entries(reasons)) {
        h.context.RS.openNetworkRoute(route, 'x');
        await h.advance(10);
        const sheet = h.sheet();
        assert.equal(sheet.querySelector('.ui-dialog-title').textContent, 'Get Ratspeak Core', route);
        assert.equal(sheet.querySelector('.ui-dialog-body p').textContent, reason, route);
        assert.match(sheet.textContent, /backs up your identity\. Your messages and contacts move to it\./);
        assert.equal(sheet.querySelector('[data-ios-sheet="secondary"]').textContent, 'Not now');
        sheet.querySelector('[data-ios-sheet="secondary"]').click();
        await h.advance(300);
    }
    h.context.RS.openNetworkRoute('settings', 'network');
    await h.advance(10);
    assert.equal(h.sheet().querySelectorAll('.ui-dialog-body p').length, 1, 'no reason for another route');
    h.sheet().querySelector('[data-ios-sheet="primary"]').click();
    await h.advance(300);
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html']);
    h.context.RS.openNetworkApp();
    await h.advance(10);
    assert.ok(h.sheet(), 'Open Ratspeak Core is a crossing too');
    assert.equal(h.names().includes('request_app_route') || h.names().includes('open_network_app'), false);

    const c = await harness({ ios: mode.client, host: READY });
    c.context.RS.openNetworkRoute('identity', 'backup');
    await c.advance(10);
    assert.equal(c.sheet(), null);
    assert.equal(JSON.stringify(c.calls.find(x => x.name === 'request_app_route').args), JSON.stringify({ args: { app: 'network_app', route: 'identity', arg: 'backup' } }));
});

test('Standalone W1’s restore names where it is, and W4 offers Ratspeak Core for a backup', async () => {
    const h = await harness({ ios: mode.chosen, host: NEW_PROFILE, storage: {} });
    assert.equal(h.title(), 'Welcome to Ratspeak');
    h.context.RS.welcome.agreementDue = () => '';
    await h.press('[data-welcome="restore"]');
    // The agreement first, as on every first run.
    if (h.step() === 'agree') {
        for (const id of ['terms', 'privacy', 'guidelines']) {
            h.$('#host-gate-welcome [data-agreement-doc="' + id + '"]').click();
            await h.flush();
            const docSheet = h.doc.querySelectorAll('.ui-modal.open').pop();
            docSheet.querySelector('[data-ui-close]').click();
            await h.advance(300);
        }
        await h.press('#host-gate-welcome [data-agreement-agree]');
    }
    assert.equal(h.sheet().querySelector('.ui-dialog-body p').textContent, 'To use an identity you already have, restore it in Ratspeak Core.');
    assert.equal(h.$('#welcome-restore-note').hidden, true, 'no restore note');
    assert.equal(h.names().includes('request_app_route'), false);
});

test('Standalone W4 says the identity has no backup and gets Ratspeak Core directly', async () => {
    const h = await harness({ ios: mode.chosen, host: NEW_PROFILE });
    vm.runInContext('RS.welcome', h.context);
    // Drive W4 through the start: create, then the host ready with the stamp done.
    const replies = { api_setup_create: { ok: true, display_name: 'Sam' } };
    const invoke = h.context.RS.invoke;
    h.context.RS.invoke = (name, args) => (replies[name] ? (h.calls.push({ name, args }), Promise.resolve(replies[name]))
        : name === 'api_startup_progress' ? Promise.resolve({ stage: 'ready', stamp: { state: 'ready' } }) : invoke(name, args));
    await h.press('[data-welcome="start"]');
    if (h.step() === 'agree') {
        for (const id of ['terms', 'privacy', 'guidelines']) {
            h.$('#host-gate-welcome [data-agreement-doc="' + id + '"]').click();
            await h.flush();
            h.doc.querySelectorAll('.ui-modal.open').pop().querySelector('[data-ui-close]').click();
            await h.advance(300);
        }
        await h.press('#host-gate-welcome [data-agreement-agree]');
    }
    await h.press('[data-welcome="create"]');
    h.host(READY);
    await h.advance(5000);
    assert.equal(h.step(), 'done');
    assert.equal(h.$('#host-gate-welcome .solo-lead').textContent,
        'Your identity is kept only on this device. Save its recovery phrase so you never lose it.');
    assert.equal(h.$('[data-welcome="phrase"]'), null);
    const words = 'orbit lantern maple river candle quiet harbor window silver meadow copper violet';
    replies.api_list_identities = [{ hash: 'a1b2', display_name: 'Sam', is_active: true, has_mnemonic: true, backup: 'unsaved' }];
    replies.reveal_identity_mnemonic = { mnemonic: words };
    replies.set_identity_backup = { ok: true };
    await h.press('[data-welcome="save-phrase"]');
    assert.ok(h.$('#host-gate .ui-phrase'), 'over the gate, not behind it');
    assert.deepEqual(h.doc.querySelectorAll('.ui-phrase li').map(li => li.textContent), words.split(' '));
    const done = h.$('#recovery-backup-done');
    assert.equal(done.disabled, true);
    const confirm = h.$('#recovery-backup-confirm');
    confirm.checked = true;
    confirm.dispatchEvent({ type: 'change', target: confirm });
    done.click();
    await h.advance(600);
    assert.deepEqual(JSON.parse(JSON.stringify(h.calls.filter(c => c.name === 'set_identity_backup').map(c => c.args))), [{ hash: 'a1b2', backup: 'saved' }]);
    assert.equal(h.step(), 'connect');
});

test('The Move card comes before every host state, names what moves, and has no Not now', async () => {
    const h = await harness({ ios: mode.offer, host: READY });
    assert.equal(h.step(), 'move');
    assert.equal(h.title(), 'Move to Ratspeak Core');
    assert.ok(h.gated(), 'even with a ready host');
    assert.equal(h.$('#host-gate-welcome .ui-agreement-fact-label').textContent, 'Sam and Jo', 'the one in use first');
    assert.equal(h.$('#host-gate-welcome .ui-agreement-facts').getAttribute('aria-label'), 'What moves');
    assert.match(h.$('#host-gate-welcome .solo-lead').textContent, /^Your identities stay reachable there/);
    const actions = h.doc.querySelectorAll('#host-gate-welcome .solo-actions button');
    assert.deepEqual(actions.map(b => b.textContent), ['Move to Ratspeak Core'], 'one action');
    for (const state of [{ state: 'starting', host_version: '1' }, { state: 'connecting' }, NEW_PROFILE]) {
        h.host(state);
        await h.advance(60);
        assert.equal(h.step(), 'move', state.state);
    }
    await h.press('[data-welcome="move"]');
    assert.equal(h.names().filter(n => n === 'ios_move_start').length, 1);
    assert.equal(h.$('[data-welcome="move"]').getAttribute('aria-busy'), 'true');
});

test('One identity is named alone and four read as two and more', async () => {
    const one = await harness({ ios: mode.offer, replies: { api_list_identities: () => [{ display_name: 'Sam', is_active: true }] } });
    assert.equal(one.$('#host-gate-welcome .ui-agreement-fact-label').textContent, 'Sam');
    assert.match(one.$('#host-gate-welcome .solo-lead').textContent, /^Your identity stays/);
    assert.equal(one.$('#host-gate-welcome .ui-agreement-fact-desc').textContent, 'With its messages and contacts.');
    const four = await harness({ ios: mode.offer, replies: { api_list_identities: () => ['Sam', 'Jo', 'Club radio', 'Kai'].map((name, i) => ({ display_name: name, is_active: i === 0 })) } });
    assert.equal(four.$('#host-gate-welcome .ui-agreement-fact-label').textContent, 'Sam, Jo, and 2 more');
    const three = await harness({ ios: mode.offer, replies: { api_list_identities: () => ['Sam', 'Jo', 'Club radio'].map(name => ({ display_name: name })) } });
    assert.equal(three.$('#host-gate-welcome .ui-agreement-fact-label').textContent, 'Sam, Jo, and Club radio');
});

test('Moving shows its card only after a second; a failure shows at once with Try again', async () => {
    const h = await harness({ ios: mode.offer });
    await h.ios(mode.moving);
    assert.equal(h.$('#ios-move-screen'), null, 'renames are usually instant');
    assert.equal(h.step(), 'move', 'the card stays until then');
    await h.advance(1000);
    assert.equal(h.$('#ios-move-title').textContent, 'Moving to Ratspeak Core');
    assert.equal(h.$('#ios-move-screen [role="progressbar"]').getAttribute('aria-label'), 'Move progress');
    assert.match(h.$('#ios-move-screen').textContent, /If Ratspeak closes, the move picks up where it left off\./);
    await h.ios(mode.failed);
    assert.equal(h.$('#ios-move-title').textContent, 'The move couldn’t finish');
    assert.equal(h.$('#ios-move-lead').textContent, 'There isn’t enough free space on this iPhone. Everything is still safe in Ratspeak.');
    assert.equal(h.$('#ios-move-alert').textContent, 'The move couldn’t finish. There isn’t enough free space on this iPhone. Everything is still safe in Ratspeak.');
    assert.equal(h.doc.querySelectorAll('#ios-move-screen button').map(b => b.textContent).join('|'), 'Try again|Copy details', 'no Not now');
    await h.press('#ios-move-screen [data-ios-move="retry"]');
    assert.equal(h.names().filter(n => n === 'ios_move_start').length, 1);
    const g = await harness({ ios: mode.failed });
    assert.ok(g.$('#ios-move-screen'), 'a failure found at launch shows at once');
    assert.equal(g.$('#ios-move-lead').textContent.startsWith('There isn’t enough free space'), true);
});

test('Staged, the gate says to open Ratspeak Core to finish; deleted, to get it again; then client', async () => {
    const h = await harness({ ios: mode.waiting });
    assert.equal(h.gateTitle(), 'Open Ratspeak Core to finish moving your data');
    assert.equal(h.$('#host-gate-action').hidden, false);
    assert.equal(h.$('#ios-move-screen'), null);
    await h.ios(mode.gone);
    assert.equal(h.gateTitle(), 'Get Ratspeak Core again');
    await h.ios(mode.client);
    h.host({ state: 'absent', blocked: 'not_set_up' });
    await h.advance(60);
    assert.equal(h.gateTitle(), 'Finish setting up Ratspeak Core');
    h.host(READY);
    await h.advance(60);
    assert.equal(h.gated(), false);
});

test('Settings › Network says Ratspeak Core is not installed only in standalone', async () => {
    const h = await harness({ ios: mode.chosen, host: READY });
    const block = h.$('#settings-standalone-network');
    assert.ok(block);
    assert.equal(h.$('#panel-settings-network').firstElementChild, block, 'the first group');
    assert.match(block.textContent, /Not installed/);
    assert.match(block.textContent, /It keeps Ratspeak connected while it’s closed, with radios and backups\./);
    await h.press('#settings-standalone-network [data-get-network]');
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html'], 'straight to the listing');
    await h.ios(mode.client);
    assert.equal(h.$('#settings-standalone-network'), null);
});

test('Messages say once that messages waited, only after five minutes away', async () => {
    const synced = { ok: true, success: true, started: false, downloaded: 3 };
    const h = await harness({ ios: mode.chosen, host: READY });
    h.event('propagation_sync_result', synced);
    assert.equal(h.$('#ios-waited-notice'), null, 'not without a time away');
    await h.away(4 * 60 * 1000);
    h.event('propagation_sync_result', synced);
    assert.equal(h.$('#ios-waited-notice'), null, 'four minutes is not enough');
    await h.away(6 * 60 * 1000);
    h.event('propagation_sync_result', Object.assign({}, synced, { downloaded: 0 }));
    assert.equal(h.$('#ios-waited-notice'), null, 'only when it brought messages in');
    h.event('propagation_sync_result', synced);
    const notice = h.$('#ios-waited-notice');
    assert.ok(notice);
    assert.equal(h.$('#msg-pane-scroll').firstElementChild, notice);
    assert.equal(notice.getAttribute('role'), 'status');
    assert.match(notice.textContent, /Messages waited while Ratspeak was closed\. Ratspeak Core brings them in as they arrive\./);
    assert.equal(notice.querySelector('[data-ios-notice="dismiss"]').getAttribute('aria-label'), 'Dismiss');
    await h.press('#ios-waited-notice [data-ios-notice="get"]');
    assert.deepEqual(h.opened, ['https://ratspeak.org/download.html']);
    assert.equal(h.$('#ios-waited-notice'), null);
    assert.equal(h.storage.ratspeak_standalone_waited_notice, 'done', 'once ever');
    h.event('propagation_sync_result', synced);
    assert.equal(h.$('#ios-waited-notice'), null);
});

test('Quick controls in standalone: one way, only while open, and Get Ratspeak Core', async () => {
    const h = await harness({ ios: mode.chosen, host: READY });
    const root = h.doc.createElement('div');
    root.innerHTML = '<div class="ui-netstatus-qhead"><p class="ui-netstatus-qline" data-ns-line>Reaching 3 peers</p></div>' +
        '<button type="button" class="ui-link ui-netstatus-qlink" data-ns-open="connections">Open Ratspeak Core</button>' +
        '<button type="button" class="ui-prop ui-netstatus-handoff" data-ns-open="connections"><span class="ui-prop-label">Open Ratspeak Core</span></button>';
    h.context.RS.iosClient.adaptNetStatus(root, { ways: [{ kind: 'tcp', items: [{ state: 'up', name: 'Ruby' }] }] });
    assert.equal(root.querySelector('.ui-netstatus-qlink').getAttribute('data-ns-open'), 'background');
    assert.match(root.querySelector('.ui-netstatus-qlink').textContent, /Get Ratspeak Core$/);
    assert.equal(root.querySelector('.ui-netstatus-handoff .ui-prop-label').textContent, 'Get Ratspeak Core');
    assert.equal(root.querySelector('[data-ns-line]').textContent, 'Through Ruby, only while Ratspeak is open.');
    const empty = h.doc.createElement('div');
    empty.innerHTML = '<p class="ui-empty-body">Join a server</p><button type="button" data-ns-open="connections_new" data-ns-arg="tcp"><span>Connect in Ratspeak Core</span></button>';
    h.context.RS.iosClient.adaptNetStatus(empty, { ways: [] });
    assert.equal(empty.querySelector('button').getAttribute('data-ns-open'), 'join');
    assert.equal(empty.querySelector('button span').textContent, 'Join a Ratspeak server');
    assert.equal(empty.querySelector('.ui-empty-body').textContent, 'Join a Ratspeak server to reach people anywhere.');
    await h.ios(mode.client);
    const client = h.doc.createElement('div');
    client.innerHTML = '<button type="button" class="ui-link ui-netstatus-qlink" data-ns-open="connections">Open Ratspeak Core</button>';
    h.context.RS.iosClient.adaptNetStatus(client, { ways: [] });
    assert.equal(client.querySelector('.ui-netstatus-qlink').textContent, 'Open Ratspeak Core', 'unchanged as a client');
});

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
    console.log('iOS standalone and move tests passed (' + tests.length + ')');
    process.exitCode = 0;
})().catch(error => {
    console.error(error);
    process.exit(1);
});
