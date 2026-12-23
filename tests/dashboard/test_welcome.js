#!/usr/bin/env node
// Ratspeak's welcome: setup in the host gate, an optional name (blank
// gets the host's Verb Animal), creation through api_setup_create, the start screen that ends on
// the announce stamp, W5's server joins, W6's first person, and the hand-offs to Ratspeak Core.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const source = fs.readFileSync(path.join(root, 'static/js/welcome.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
// Objects from the script's realm compare by value.
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

// Enough of the DOM for the welcome's markup: elements by id and by
// data-welcome, titles, and text content.
function fakeElement(attrs = {}) {
    const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
    return {
        attrs, hidden: attrs.hidden !== undefined, disabled: false, value: '', textContent: attrs.text || '',
        dataset: {}, listeners: {}, focused: 0,
        classList: {
            add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
            toggle: (c, on) => (on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c)
        },
        setAttribute(name, value) { this.attrs[name] = String(value); },
        removeAttribute(name) { delete this.attrs[name]; },
        getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        focus() { this.focused++; },
        click() { if (this.onClickRoute) this.onClickRoute(this); },
        get offsetWidth() { return 100; }
    };
}

function harness(options = {}) {
    const byId = {};
    const stored = Object.assign({}, options.stored || {});
    const calls = { invoke: [], opened: 0, over: [], views: [], refreshed: 0 };
    const listeners = {};
    const timers = [];
    let readyResolvers = [];
    let delivered = options.delivered === undefined ? true : options.delivered;
    const clock = { now: 0 };

    const welcomeRoot = fakeElement({ hidden: '' });
    welcomeRoot.hidden = true;
    let markup = '';
    let parts = [];
    Object.defineProperty(welcomeRoot, 'innerHTML', {
        get() { return markup; },
        set(html) {
            markup = html;
            parts = [];
            Object.keys(byId).forEach(id => { if (byId[id].inWelcome) delete byId[id]; });
            const tag = /<(button|input|h1|p|div|li)\b([^>]*)>([^<]*)/g;
            let match;
            while ((match = tag.exec(html))) {
                const attrs = {};
                match[2].replace(/([\w-]+)(?:="([^"]*)")?/g, (_, key, value) => { attrs[key] = value === undefined ? '' : value; });
                attrs.text = match[3];
                const el = fakeElement(attrs);
                el.tagName = match[1].toUpperCase();
                el.inWelcome = true;
                if (attrs['data-welcome']) el.dataset.welcome = attrs['data-welcome'];
                // A W5 row: its trailing state is the markup up to the row's end.
                if (attrs['data-server']) {
                    const rest = html.slice(match.index);
                    el.trailHtml = (/<span class="trail[^]*?<\/button>/.exec(rest) || [''])[0];
                    el.html = rest.slice(0, rest.indexOf('</button>'));
                    el.querySelector = sel => (sel === '.trail' ? { set outerHTML(value) { el.trailHtml = value; } } : null);
                }
                el.onClickRoute = target => welcomeRoot.listeners.click({ target, preventDefault() {} });
                el.closest = () => (el.dataset.welcome ? el : null);
                if (attrs.id) byId[attrs.id] = el;
                parts.push(el);
            }
        }
    });
    welcomeRoot.querySelector = selector => {
        if (selector === '.welcome-title') return parts.find(p => p.tagName === 'H1') || null;
        const data = /^\[([\w-]+)="([^"]+)"\]$/.exec(selector);
        if (data) return parts.find(p => p.attrs[data[1]] === data[2]) || null;
        return null;
    };
    welcomeRoot.querySelectorAll = () => parts.filter(p => p.tagName === 'BUTTON' || p.tagName === 'INPUT');
    welcomeRoot.contains = el => parts.indexOf(el) !== -1;
    byId['host-gate-welcome'] = welcomeRoot;
    const gate = fakeElement();
    gate.children = [];
    gate.appendChild = child => { gate.children.push(child); child.parent = gate; };
    // No document sheet open over the gate here; test_agreement.js covers one.
    gate.querySelector = () => null;
    gate.querySelectorAll = () => gate.children.filter(child => child._ratspeakDismiss);
    byId['host-gate'] = gate;
    const dialogs = [];
    byId['host-gate-status'] = fakeElement();

    const context = {
        console, Promise, Array, Object, String, Math, isFinite,
        Date: { now: () => clock.now },
        setTimeout: (fn, ms) => { timers.push({ fn, ms, at: clock.now + (ms || 0), id: timers.length + 1 + clock.now * 1000 }); return timers[timers.length - 1].id; },
        clearTimeout(id) { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
        navigator: { userAgent: options.userAgent || 'Macintosh' },
        localStorage: {
            getItem: key => (Object.hasOwn(stored, key) ? stored[key] : null),
            setItem: (key, value) => { stored[key] = String(value); },
            removeItem: key => { delete stored[key]; }
        },
        document: {
            getElementById: id => byId[id] || null,
            addEventListener(type, fn) { listeners['doc:' + type] = fn; }
        },
        escapeHtml: text => String(text).replace(/</g, '&lt;'),
        isTouchDevice: () => !!options.touch,
        isAndroid: () => !!options.android,
        haptic() {},
        RS: {
            invoke(name, args) {
                calls.invoke.push([name, args]);
                if (options.invoke && options.invoke[name]) return options.invoke[name](args, calls);
                if (name === 'request_app_route') return Promise.resolve({ delivered });
                if (name === 'api_setup_create') return Promise.resolve({ ok: true, display_name: args.displayName, identity_hash: 'aa' });
                if (name === 'api_startup_progress') return Promise.resolve({ stage: 'ready', stamp: { state: options.stamp || 'ready' } });
                return Promise.resolve();
            },
            listen(name, fn) { listeners[name] = fn; return Promise.resolve(() => {}); },
            kit: {
                icon: name => '<i:' + name + '>',
                // Accepted already; test_agreement.js covers the step between W1 and W2.
                agreement: { plan: () => ({ variant: null, required: [], updated: [] }) },
                // A kit dialog: its options, a modal that can move, the foot's Join, and close(value).
                dialog(opts) {
                    const classes = new Set();
                    let join = null;
                    const handle = {
                        opts, open: true,
                        modal: { classList: { add: c => classes.add(c), contains: c => classes.has(c) } },
                        dialog: fakeElement(),
                        foot: { querySelector: () => (join = join || Object.assign(fakeElement(), { addEventListener(type, fn) { this.onClick = fn; } })) },
                        close(value) { if (!handle.open) return; handle.open = false; if (opts.onClose) opts.onClose(value); }
                    };
                    handle.join = () => handle.foot.querySelector().onClick();
                    dialogs.push(handle);
                    return handle;
                }
            },
            openNetworkApp() { calls.opened++; delivered = options.deliverAfterOpen !== false; return Promise.resolve(); },
            hostState: {
                current: () => options.current || null,
                engage() { calls.engaged = (calls.engaged || 0) + 1; },
                whenReady: () => new Promise(resolve => readyResolvers.push(resolve)),
                refresh() { calls.refreshed++; }
            }
        },
        isTauriMobile: () => !!options.phone,
        isCompactLayout: () => !!options.phone,
        switchView(view) { calls.views.push(view); },
        openActiveIdentityContactCard() { calls.over.push('card'); },
        openContactQrScanner() { calls.over.push('scanner'); },
        openAddContactDialog() { calls.over.push('address'); }
    };
    context.window = context;
    vm.runInNewContext(source, context, { filename: 'welcome.js' });
    return {
        context, calls, byId, stored, listeners, timers, dialogs, gate,
        welcome: context.RS.welcome,
        ready() { const pending = readyResolvers; readyResolvers = []; pending.forEach(r => r()); },
        runTimers() { const due = timers.splice(0); due.forEach(t => t.fn()); },
        // Lets the clock pass in steps, running what came due, as the start screen's rows tick.
        async pass(ms) {
            const end = clock.now + ms;
            while (clock.now < end) {
                clock.now = Math.min(end, clock.now + 100);
                const due = timers.filter(t => t.at <= clock.now);
                due.forEach(t => timers.splice(timers.indexOf(t), 1));
                due.forEach(t => t.fn());
                await flush();
            }
        },
        rowState(row) { const el = byId['welcome-start-' + row]; return el ? (el.className || el.attrs.class) : null; },
        title() { const h2 = welcomeRoot.querySelector('.welcome-title'); return h2 ? h2.attrs.text : null; },
        press(action) { const el = welcomeRoot.querySelector('[data-welcome="' + action + '"]'); assert(el, 'no ' + action); el.click(); },
        type(text) { const input = byId['welcome-name']; input.value = text; input.listeners.input(); },
        control(action) { return welcomeRoot.querySelector('[data-welcome="' + action + '"]'); },
        server(id) { return welcomeRoot.querySelector('[data-server="ratspeak-' + id + '"]'); },
        trail(id) {
            const html = this.server(id).trailHtml;
            return /is-up/.test(html) ? 'up' : /is-failed/.test(html) ? 'failed' : /is-join/.test(html) ? 'idle' : /Joining/.test(html) ? 'joining' : html;
        },
        joins() { return calls.invoke.filter(([name]) => name === 'join_official_server').map(([, args]) => JSON.parse(JSON.stringify(args))); },
        key(key, target) { const e = { key, target: target || null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; listeners['doc:keydown'](e); return e; },
        root: welcomeRoot
    };
}

test('the welcome opens on W1 and lives in the gate', () => {
    const h = harness();
    h.welcome.enter();
    assert.equal(h.title(), 'Welcome to Ratspeak');
    assert.equal(h.root.hidden, false);
    assert(h.byId['host-gate'].classList.contains('host-gate--welcome'));
    assert(h.control('start') && h.control('restore'));
    assert(h.welcome.holds('starting') && h.welcome.holds('ready') && !h.welcome.holds('absent'));
});

test('a gate that met an identity-less host before this script loaded hands over', () => {
    const h = harness({ current: 'identity_needed' });
    assert.equal(h.title(), 'Welcome to Ratspeak');
    assert.equal(h.calls.engaged, 1);
    assert.equal(harness({ current: 'ready' }).title(), null);
});

test('a blank name creates, and the host picks one', async () => {
    const h = harness({ invoke: { api_setup_create: () => Promise.resolve({ ok: true, display_name: 'Leaping Frog', identity_hash: 'aa' }) } });
    h.welcome.enter();
    h.press('start');
    assert.equal(h.title(), 'What’s your name?');
    assert.equal(h.control('create').getAttribute('aria-disabled'), null, 'Create never waits for a name');
    h.type('   ');
    h.press('create');
    await flush();
    assert.equal(h.title(), 'Starting Ratspeak');
    same(h.calls.invoke.find(([name]) => name === 'api_setup_create')[1], { displayName: '' });
    h.ready();
    await flush();
    await h.pass(3000);
    assert.equal(h.title(), 'You’re all set, Leaping Frog', 'the host’s name, not the blank');
});

test('create runs api_setup_create, ticks the start rows, then says all set', async () => {
    const h = harness();
    h.welcome.enter();
    h.press('start');
    h.type('  Ada ');
    h.press('create');
    await flush();
    assert.equal(h.title(), 'Starting Ratspeak');
    same(h.calls.invoke.find(([name]) => name === 'api_setup_create')[1], { displayName: 'Ada' });
    assert(h.calls.invoke.some(([name]) => name === 'api_setup_restart'));
    assert(!h.calls.invoke.some(([name]) => name === 'api_setup_complete'));
    assert(h.welcome.holds('switching'));
    h.welcome.leave();
    assert.equal(h.welcome.active(), true, 'creating cannot be left');
    // The identity is made at once, yet its row still runs its minimum before it is Done.
    await h.pass(300);
    assert.equal(h.rowState('identity'), 'progress-step is-active');
    await h.pass(400);
    assert.equal(h.rowState('identity'), 'progress-step is-done');
    assert.equal(h.rowState('network'), 'progress-step is-active', 'one row at a time');
    assert.equal(h.rowState('stamp'), 'progress-step', 'later rows wait');
    h.ready();
    await flush();
    await h.pass(700);
    assert.equal(h.rowState('network'), 'progress-step is-done');
    assert.equal(h.rowState('stamp'), 'progress-step is-active');
    assert.equal(h.title(), 'Starting Ratspeak', 'the stamp row runs too');
    await h.pass(1400);
    assert.equal(h.title(), 'You’re all set, Ada');
    assert(h.control('continue') && h.control('phrase'));
    assert.equal(h.stored.ratspeak_welcome_tour, 'offered');
});

test('a stamp still being made offers Continue, and the stamp finishes in the background', async () => {
    const h = harness({ stamp: 'working' });
    h.welcome.enter();
    h.press('start');
    h.type('Ada');
    h.press('create');
    await flush();
    await h.pass(700);
    h.ready();
    await flush();
    await h.pass(700);
    assert.equal(h.rowState('stamp'), 'progress-step is-active');
    assert.equal(h.byId['welcome-start-wait'].hidden, true, 'no Continue before it runs long');
    await h.pass(3000);
    assert.equal(h.byId['welcome-start-wait'].hidden, false, 'Continue once it runs long');
    assert.equal(h.byId['welcome-start-note'].hidden, false);
    assert.equal(h.title(), 'Starting Ratspeak');
    h.press('stamp-continue');
    await flush();
    assert.equal(h.title(), 'You’re all set, Ada');
});

test('the stamp row follows the host’s announce_stamp', async () => {
    const h = harness({ stamp: 'working' });
    h.welcome.enter();
    h.press('start');
    h.type('Ada');
    h.press('create');
    await flush();
    await h.pass(700);
    h.ready();
    await flush();
    await h.pass(800);
    assert.equal(h.rowState('stamp'), 'progress-step is-active');
    h.welcome.stampChanged({ state: 'ready', elapsed_ms: 4100 });
    await h.pass(1400);
    assert.equal(h.title(), 'You’re all set, Ada');
});

test('a refused or failed create returns to the name with the error', async () => {
    const refused = Object.assign(new Error('Name contains unsupported characters'), { code: 'bad_request' });
    const h = harness({ invoke: { api_setup_create: () => Promise.reject(refused) } });
    h.welcome.enter();
    h.press('start');
    h.type('Ada');
    h.press('create');
    await flush();
    assert.equal(h.title(), 'What’s your name?');
    assert.equal(h.byId['welcome-name'].value, 'Ada', 'the name is kept');
    assert.equal(h.byId['welcome-name-error'].textContent, 'Name contains unsupported characters');

    const failed = harness({ invoke: { api_setup_create: () => Promise.resolve({ ok: false, error: 'disk' }) } });
    failed.welcome.enter();
    failed.press('start');
    failed.type('Ada');
    failed.press('create');
    await flush();
    assert.equal(failed.byId['welcome-name-error'].textContent, 'Couldn’t create your identity. Try again.');
});

test('restore and the recovery phrase open Ratspeak Core at their place', async () => {
    const h = harness({ delivered: false });
    h.welcome.enter();
    h.press('restore');
    await flush();
    const route = h.calls.invoke.find(([name]) => name === 'request_app_route');
    same(route[1], { args: { app: 'network_app', route: 'setup', arg: 'restore' } });
    assert.equal(h.calls.opened, 1, 'an unattached network app is opened');
    assert.equal(h.byId['welcome-restore-note'].hidden, false);
    // Identity restored there: the tour's two steps, with no app in between.
    h.welcome.hostChanged('ready', { identity: { active: 'aa' } });
    await flush();
    assert.equal(h.title(), 'Connect via internet');
});

// W1 to W4 for Ada, with the host ready.
async function toAllSet(h) {
    h.welcome.enter();
    h.press('start');
    h.type('Ada');
    h.press('create');
    await flush();
    await h.pass(700);
    h.ready();
    await flush();
    await h.pass(2200);
    assert.equal(h.title(), 'You’re all set, Ada');
}

// network_status with these official servers (id → state), as the host sends it.
function status(servers) {
    return {
        connected: Object.values(servers).some(v => v === 'up'), reach_count: 0, paused_all: false, paused_count: 0,
        ways: [{ kind: 'tcp', items: Object.keys(servers).map(id => {
            const [state, trouble] = String(servers[id]).split(':');
            return Object.assign({ id: id, iface_type: 'tcp_client', name: id, public_server_id: 'ratspeak-' + id, state }, trouble ? { trouble_code: trouble } : {});
        }) }],
        ble: { available: false, on: false }, local: { available: true }
    };
}

test('W4: the recovery phrase opens Ratspeak Core, and Connect via internet opens W5 in place', async () => {
    const h = harness({ invoke: { api_network_status: () => Promise.resolve(status({ emerald: 'off' })) } });
    await toAllSet(h);
    assert(/<i:external><span>Show recovery phrase<\/span>/.test(h.root.innerHTML), 'Show recovery phrase leads with external');
    h.press('phrase');
    await flush();
    assert(h.calls.invoke.some(([name, args]) => name === 'request_app_route' &&
        args.args.route === 'identity' && args.args.arg === 'backup'));
    h.press('continue');
    await flush();
    assert.equal(h.title(), 'Connect via internet');
    assert.equal(h.welcome.active(), true, 'the gate stays: W5 is part of the welcome');
    assert(!h.calls.invoke.some(([name, args]) => name === 'request_app_route' && args.args.route === 'tour_connect'),
        'no hand-off to Ratspeak Core’s tour');
    assert(h.root.innerHTML.startsWith('<p class="welcome-counter">1 of 2</p>'));
    assert(h.root.innerHTML.includes('Pick a Ratspeak server to reach people anywhere. You can change it later from your name, bottom left.'));
    assert(h.root.innerHTML.includes('role="group" aria-label="Ratspeak servers"><div class="ui-menu-caption">Run by Ratspeak</div>'));
    same(['ruby', 'emerald', 'diamond'].map(id => h.server(id).getAttribute('aria-label')), ['Join Ruby', 'Join Emerald', 'Join Diamond']);
    assert(['ruby', 'emerald', 'diamond'].every(id => h.trail(id) === 'idle'));
    assert(/class="ui-menu-item public-server-card--emerald"[^>]*><span class="net-mark is-gem" aria-hidden="true"><i:gem><\/span>/.test(h.root.innerHTML),
        'each row is a gem in its server tone');
    assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), 'true', 'Continue waits for a join');
    assert(h.calls.invoke.some(([name]) => name === 'api_network_status'), 'the rows read the host’s status');
    assert.equal(h.stored.ratspeak_welcome_tour, 'connect');
});

test('W5: a join shows Joining…, then the host’s Connected; Continue opens as soon as a join starts', async () => {
    const h = harness({ invoke: { api_network_status: () => Promise.resolve(status({})) } });
    await toAllSet(h);
    h.press('continue');
    await flush();
    // Continue and Enter do nothing before a join.
    h.press('connect-continue');
    h.key('Enter');
    await flush();
    assert.equal(h.welcome.active(), true);
    assert.equal(h.title(), 'Connect via internet');
    h.server('ruby').click();
    await flush();
    same(h.joins(), [{ id: 'ratspeak-ruby' }]);
    assert.equal(h.server('ruby').getAttribute('aria-label'), 'Joining Ruby');
    assert.equal(h.trail('ruby'), 'joining');
    assert(/<span class="ui-spin" aria-hidden="true"><\/span>Joining…/.test(h.server('ruby').trailHtml));
    assert.equal(h.byId['host-gate-status'].textContent, 'Joining Ruby', 'the row’s state is announced with its name');
    assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), 'false');
    // Pressing a row that is joining joins nothing more; another row joins a second server.
    h.server('ruby').click();
    h.listeners.network_status(status({ ruby: 'pending' }));
    assert.equal(h.trail('ruby'), 'joining');
    h.listeners.network_status(status({ ruby: 'up' }));
    assert.equal(h.trail('ruby'), 'up');
    assert(/<span class="trail is-up"><i:check>Connected<\/span>/.test(h.server('ruby').trailHtml));
    assert.equal(h.server('ruby').getAttribute('aria-label'), 'Connected to Ruby');
    assert.equal(h.byId['host-gate-status'].textContent, 'Connected to Ruby');
    same(h.joins(), [{ id: 'ratspeak-ruby' }]);
    h.server('emerald').click();
    await flush();
    same(h.joins(), [{ id: 'ratspeak-ruby' }, { id: 'ratspeak-emerald' }]);
    h.key('Enter');
    await flush();
    assert.equal(h.title(), 'Add someone you know', 'the gate stays for W6');
    assert.equal(h.stored.ratspeak_welcome_tour, 'add');
});

test('W6: codes to show and scan on a phone, an address on a computer; Go to Messages ends the tour', async () => {
    const phone = harness({ phone: true });
    await toAllSet(phone);
    phone.press('continue');
    assert(phone.root.innerHTML.includes('You can change it later in Menu.'));
    phone.server('ruby').click();
    phone.press('connect-continue');
    assert(phone.root.innerHTML.startsWith('<p class="welcome-counter">2 of 2</p>'));
    assert.equal(phone.control('add-address'), null);
    phone.press('show-code');
    phone.press('scan-code');
    assert.deepEqual(phone.calls.over, ['card', 'scanner']);
    assert.equal(phone.context.RS.kit.dialogHost(), phone.gate, 'what W6 opens sits in the gate');
    let dismissed = 0;
    phone.gate.appendChild({ _ratspeakDismiss() { dismissed++; } });
    const refreshed = phone.calls.refreshed;
    phone.press('tour-done');
    assert.equal(dismissed, 1, 'and goes with it');
    assert.equal(phone.welcome.active(), false);
    assert.equal(phone.context.RS.kit.dialogHost(), null);
    assert.deepEqual(phone.calls.views, ['message']);
    assert.equal(phone.stored.ratspeak_welcome_tour, 'done');
    assert.equal(phone.calls.refreshed - refreshed, 1);

    const desktop = harness();
    await toAllSet(desktop);
    desktop.press('continue');
    desktop.server('ruby').click();
    desktop.press('connect-continue');
    assert.equal(desktop.control('scan-code'), null, 'no camera asked of a computer');
    desktop.press('add-address');
    assert.deepEqual(desktop.calls.over, ['address']);
});

test('W5: a radio or a server of their own opens Continue too; Bluetooth and Local Network do not', async () => {
    for (const [kind, ready] of [['lora', true], ['tcp', true], ['local', false], ['ble', false]]) {
        const h = harness({ invoke: { api_network_status: () => Promise.resolve({ ways: [{ kind, items: [{ state: 'up' }] }] }) } });
        h.welcome.replay();
        await flush();
        assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), ready ? 'false' : 'true', kind);
    }
});

test('W5: a server that cannot be reached says so and names it', async () => {
    const h = harness({ invoke: { join_official_server: args => (args.id === 'ratspeak-ruby' ? Promise.reject(new Error('refused')) : Promise.resolve({ queued: true })) } });
    await toAllSet(h);
    h.press('continue');
    await flush();
    assert.equal(h.byId['welcome-connect-error'].hidden, true);
    h.server('ruby').click();
    await flush();
    assert.equal(h.trail('ruby'), 'failed');
    assert(h.server('ruby').trailHtml.includes('Couldn’t connect'));
    assert.equal(h.byId['welcome-connect-error'].textContent, 'Couldn’t reach Ruby. Try another server.');
    assert.equal(h.byId['welcome-connect-error'].hidden, false);
    assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), 'false', 'a join was started');
    // The host's trouble on a pending server is the same failure; Emerald coming up clears neither.
    h.server('emerald').click();
    await flush();
    h.listeners.network_status(status({ emerald: 'pending:timed_out' }));
    assert.equal(h.trail('emerald'), 'failed');
    assert.equal(h.byId['welcome-connect-error'].textContent, 'Couldn’t reach Emerald. Try another server.', 'the latest failure is named');
    h.listeners.network_status(status({ emerald: 'up' }));
    assert.equal(h.trail('emerald'), 'up');
    assert.equal(h.byId['welcome-connect-error'].textContent, 'Couldn’t reach Ruby. Try another server.');
    // Ruby again: a retry clears its failure while it joins.
    h.server('ruby').click();
    assert.equal(h.trail('ruby'), 'joining');
    // Emerald's trouble too, until the host next reports.
    h.listeners.network_status(status({ emerald: 'pending:refused' }));
    assert.equal(h.trail('emerald'), 'failed');
    h.server('emerald').click();
    assert.equal(h.trail('emerald'), 'joining', 'pressed again, it joins again');
    await flush();
    assert.equal(h.trail('emerald'), 'joining', 'the read right after the join does not undo it');
    h.listeners.network_status(status({ emerald: 'pending:refused' }));
    assert.equal(h.trail('emerald'), 'failed', 'the host’s next word decides');
});

test('W5: Diamond’s first join shows its limits above the gate, and Join accepts them', async () => {
    const h = harness();
    await toAllSet(h);
    h.press('continue');
    await flush();
    h.server('diamond').click();
    assert.equal(h.dialogs.length, 1);
    const d = h.dialogs[0];
    assert.equal(d.opts.title, 'Join Diamond?');
    assert.equal(d.opts.closeButton, false);
    assert(d.opts.body.includes('<p>Diamond has stricter protection than Ruby and Emerald. It bans you if you have:</p>'));
    assert(d.opts.body.includes('<ul class="ui-dialog-points"><li>50 remote peers connected through you</li><li>More than 20 connections from the same IP address</li></ul>'));
    assert(d.opts.body.includes('<p>The first ban is 24 hours, the next is 7 days, and every one after that is 30 days. Staying within these limits brings it back down.</p>'));
    assert(/data-ui-close>Cancel<\/button><button type="button" class="ui-btn ui-btn--primary" data-diamond="join">Join</.test(d.opts.foot), 'Cancel, then Join');
    assert(d.modal.classList.contains('is-over-gate') && h.gate.children[0] === d.modal, 'the confirm sits in and above the gate');
    same(h.joins(), [], 'nothing joins before the confirm');
    // Enter is the dialog's while it is open.
    h.key('Enter');
    d.close(null);
    same(h.joins(), []);
    assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), 'true', 'a cancelled confirm starts nothing');
    h.server('diamond').click();
    assert.equal(h.dialogs.length, 2, 'cancelled, so it asks again');
    h.dialogs[1].join();
    await flush();
    same(h.joins(), [{ id: 'ratspeak-diamond', acceptLimits: true }]);
    assert.equal(h.trail('diamond'), 'joining');
    // Once saved, Diamond resumes without asking.
    h.listeners.network_status(status({ diamond: 'off' }));
    const again = harness({ invoke: { api_network_status: () => Promise.resolve(status({ diamond: 'off' })) } });
    again.welcome.replay();
    await flush();
    again.server('diamond').click();
    await flush();
    assert.equal(again.dialogs.length, 0, 'a saved Diamond has been accepted before');
    same(again.joins(), [{ id: 'ratspeak-diamond', acceptLimits: true }]);
});

test('W5 replay: saved servers show Connected and Continue is open; other ways and Close', async () => {
    const h = harness({ invoke: { api_network_status: () => Promise.resolve(status({ ruby: 'up', emerald: 'paused' })) } });
    h.welcome.replay();
    await flush();
    assert.equal(h.title(), 'Connect via internet');
    assert.equal(h.calls.engaged, 1, 'the gate comes back over the app');
    assert.equal(h.trail('ruby'), 'up');
    assert.equal(h.trail('emerald'), 'idle', 'a paused server joins again from its row');
    assert.equal(h.control('connect-continue').getAttribute('aria-disabled'), 'false');
    assert(!h.calls.invoke.some(([name]) => name === 'api_setup_create'), 'nothing is created');
    assert(/data-welcome="other"><i:external><span>Other ways to connect in Ratspeak Core<\/span><\/button><p class="ui-help">Radio, Bluetooth, or your own server<\/p>/.test(h.root.innerHTML));
    h.press('other');
    await flush();
    same(h.calls.invoke.find(([name]) => name === 'request_app_route')[1], { args: { app: 'network_app', route: 'connections', arg: null } });
    assert.equal(h.welcome.active(), true, 'other ways leave W5 where it is');
    assert.equal(h.control('skip').textContent, 'Close');
    h.press('connect-continue');
    assert.equal(h.control('tour-done').textContent, 'Done');
    h.press('tour-done');
    assert.deepEqual(h.calls.views, [], 'back where they were');
    assert.equal(h.welcome.active(), false);
    assert.equal(h.stored.ratspeak_welcome_tour, 'done');
    // A late status for a closed step changes nothing.
    h.listeners.network_status(status({ ruby: 'up' }));
});

test('joining a server from the network status shows W5 alone', async () => {
    const h = harness();
    h.welcome.replay('alone');
    await flush();
    assert(!h.root.innerHTML.includes('welcome-counter'));
    assert.equal(h.control('connect-continue').textContent, 'Done');
    h.server('ruby').click();
    h.press('connect-continue');
    assert.equal(h.welcome.active(), false);
    assert.equal(h.stored.ratspeak_welcome_tour, undefined, 'not the tour');
});

test('Ratspeak Core’s own connect step comes back to W6, or ends when skipped', () => {
    const h = harness();
    h.listeners.app_route({ app: 'messenger', route: 'elsewhere', arg: 'x' });
    assert.equal(h.stored.ratspeak_welcome_tour, undefined);
    h.listeners.app_route({ app: 'messenger', route: 'tour', arg: 'skipped' });
    assert.equal(h.welcome.active(), false);
    assert.equal(h.stored.ratspeak_welcome_tour, 'done');
    h.listeners.app_route({ app: 'messenger', route: 'tour', arg: 'announce' });
    assert.equal(h.title(), 'Add someone you know');
    assert.equal(h.calls.engaged, 1);
});

test('W4 can skip the tour', async () => {
    const h = harness();
    h.welcome.enter();
    h.press('start');
    h.type('Ada');
    h.press('create');
    await flush();
    await h.pass(700);
    h.ready();
    await flush();
    await h.pass(2200);
    assert.equal(h.control('continue').textContent, 'Connect via internet');
    h.press('skip');
    await flush();
    assert.equal(h.welcome.active(), false);
    assert.equal(h.stored.ratspeak_welcome_tour, 'done');
    assert(!h.calls.invoke.some(([name, args]) => name === 'request_app_route' && args.args.route === 'tour_connect'),
        'skipping opens nothing in Ratspeak Core');
});

test('the dialog is named by the step on screen while the welcome shows', () => {
    const h = harness();
    h.welcome.enter();
    assert.equal(h.byId['host-gate'].getAttribute('aria-labelledby'), 'welcome-step-title');
    assert.equal(h.byId['host-gate'].getAttribute('aria-describedby'), null);
});

test('Back to Ratspeak from Ratspeak Core’s restore puts W1 back without its note', () => {
    const h = harness();
    h.welcome.enter();
    h.press('restore');
    const note = h.byId['welcome-restore-note'];
    assert.equal(note.hidden, false);
    h.listeners.app_route({ app: 'messenger', route: 'welcome', arg: 'back' });
    assert.equal(note.hidden, true);
    assert.equal(h.welcome.active(), true);
    assert.equal(h.title(), 'Welcome to Ratspeak', 'nothing of the tour starts');
});

test('set up in Ratspeak Core first: the tour once, only for a window that never ran and holds nobody', async () => {
    const open = async options => {
        const h = harness(options);
        h.ready();
        await flush();
        return h;
    };
    const fresh = await open({});
    assert.equal(fresh.title(), 'Connect via internet');
    assert.equal(fresh.calls.engaged, 1);
    fresh.press('skip');
    assert.equal(fresh.stored.ratspeak_welcome_tour, 'done');

    const connected = await open({ invoke: { api_network_status: () => Promise.resolve(status({ ruby: 'up' })) } });
    assert.equal(connected.title(), 'Add someone you know', 'connected already');
    assert(!connected.root.innerHTML.includes('welcome-counter'), 'one step has no count');

    for (const stored of [{ ratspeak_companion_note: 'done' }, { ratspeak_welcome_tour: 'connect' }]) {
        assert.equal((await open({ stored })).welcome.active(), false, 'ran before, or left part way');
    }
    for (const name of ['api_contacts', 'api_lxmf_conversations']) {
        const h = await open({ invoke: { [name]: () => Promise.resolve([{ hash: 'aa' }]) } });
        assert.equal(h.welcome.active(), false, name);
        assert.equal(h.stored.ratspeak_welcome_tour, 'done', 'and not later, once they are gone');
    }
    const locked = await open({ invoke: { api_contacts: () => Promise.reject(new Error('locked')) } });
    assert.equal(locked.welcome.active(), false);
    assert.equal(locked.stored.ratspeak_welcome_tour, undefined, 'asked again next time');
});

test('markup: the welcome lives inside the gate card and loads after it', () => {
    const gate = indexSource.slice(indexSource.indexOf('id="host-gate"'), indexSource.indexOf('id="toast-container"'));
    assert(gate.includes('id="host-gate-welcome"'));
    assert(indexSource.indexOf('static/js/host_state.js') < indexSource.indexOf('static/js/welcome.js'));
    assert(/<section class="ui-card solo-card host-gate-card">[\s\S]*?id="host-gate-welcome"/.test(gate),
        'the welcome is the kit solo card');
    assert(/class="ui-btn ui-btn--primary ui-btn--lg ui-btn--block" data-welcome="start"/.test(source.replace(/' \+ '|' \+\s*'/g, '')) ||
        source.includes("kind === 'primary' ? 'ui-btn ui-btn--primary ui-btn--lg ui-btn--block'"), 'kit buttons');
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
    console.log('all ' + tests.length + ' welcome checks passed');
})();
