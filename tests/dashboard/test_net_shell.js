#!/usr/bin/env node
// You and the network in the messenger's shell over the
// frames' fixture: the ringed face in the sidebar foot and its popover beside the sidebar (desktop); the phone
// heads' tag only while the network needs you, and the Menu's Ratspeak Core row, both opening Quick controls;
// live updates in place, the gate, Reconnecting, the polite reach word, no map (Ratspeak Core has it), and where
// each hand-off goes. Then the kit popover's focus and closing, and the shell's navigation: no Network tab; tabs
// Peers, Messages, Channels, and Menu; your face and the tag's slot in the heads.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const js = path.join(root, 'static', 'js');
const read = name => fs.readFileSync(path.join(js, name), 'utf8');
const kit = read('ui_kit.js');
const netStatus = read('net_status.js');
const nav = read('nav.js');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const NOW = Date.UTC(2026, 10, 18, 17, 41);
const now = NOW / 1000;
const SAM = 'ab'.repeat(16);
function item(name, state, extra) { return Object.assign({ id: name, iface_type: 'tcp_client', name, state }, extra || {}); }
function status(over) {
    return Object.assign({
        connected: true, reach_count: 48, last_announce_at: now - 300, paused_all: false, paused_count: 0,
        ways: [
            { kind: 'tcp', items: [item('Ruby', 'up', { public_server_id: 'ratspeak-ruby' }), item('Sam’s server', 'up')] },
            { kind: 'local', items: [item('Home Wi-Fi', 'up', { iface_type: 'auto', peers: 3 })] },
            { kind: 'lora', items: [item('RNode', 'up', { iface_type: 'rnode', battery: { percent: 76 } })] }
        ],
        ble: { available: true, on: true, paused: false, state: 'on', permission: 'granted', expires_at: now + 22 * 60, duration: 1800, peer_count: 1, peers: ['Marisol Vega'] },
        local: { available: true }
    }, over || {});
}
const TROUBLE = status({ connected: false, ways: [
    { kind: 'tcp', items: [item('Ruby', 'pending', { trouble_code: 'refused' })] },
    { kind: 'lora', items: [item('RNode', 'pending', { iface_type: 'rnode', trouble_code: 'usb' })] }
], ble: { available: true, on: true, state: 'bluetooth_off', peer_count: 0, peers: [] } });
const PAUSED = status({ connected: false, paused_all: true, paused_count: 5, ways: status().ways.map(w => ({ kind: w.kind, items: w.items.map(it => Object.assign({}, it, { state: 'paused' })) })) });
const BT = status({ reach_count: 3, ways: status().ways.map(w => ({ kind: w.kind, items: w.items.map(it => Object.assign({}, it, { state: 'off' })) })) });
const CONNECTING = status({ connected: false, ways: [{ kind: 'tcp', items: [item('Ruby', 'connecting')] }], ble: { available: true, on: false } });
const ALLOFF = status({ connected: false, ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }], ble: { available: true, on: false } });
const NOTCONN = status({ connected: false, ways: [], ble: { available: true, on: false } });
const CORE_OFF = { core: 'off' };
const SERVER_OFF = [{ kind: 'tcp', items: [item('Ruby', 'off')] }];
const LOOKING = status({ connected: false, ways: SERVER_OFF, ble: { available: true, on: true, state: 'on', permission: 'granted', peer_count: 0, peers: [] } });
const PERMISSION = status({ connected: false, ways: SERVER_OFF, ble: { available: true, on: true, state: 'permission_needed', permission: 'needed', peer_count: 0, peers: [] } });

// ------------------------------------------------------------------ a small DOM: elements by id and class
function el(opts) {
    opts = opts || {};
    const node = {
        id: opts.id || '', className: opts.className || '', attrs: {}, textContent: '', style: {}, children: [], isConnected: true,
        _html: '',
        get innerHTML() { return this._html; },
        set innerHTML(v) { this._html = String(v); },
        setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); },
        getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
        removeAttribute(k) { delete this.attrs[k]; },
        appendChild(c) { this.children.push(c); return c; },
        addEventListener() {},
        querySelector: sel => (opts.parts && opts.parts[sel]) || null,
        closest: sel => (opts.matches && opts.matches(sel) ? node : null),
        getBoundingClientRect: () => ({ left: 16, top: 740, width: 200, height: 52, bottom: 792 })
    };
    const classes = () => node.className.split(/\s+/).filter(Boolean);
    node.classList = {
        contains: c => classes().includes(c),
        add: c => { if (!classes().includes(c)) node.className = classes().concat(c).join(' '); },
        remove: c => { node.className = classes().filter(x => x !== c).join(' '); },
        toggle() {}
    };
    if ('hidden' in opts) node.hidden = opts.hidden;
    return node;
}

function harness(opts) {
    opts = opts || {};
    const foot = el({ id: 'sidebar-you', className: 'ui-nav-item shell-me shell-me--reach is-reach-muted', matches: s => s.includes('#sidebar-you') });
    const word = el({ id: 'sidebar-you-word' }), tip = el({ id: 'sidebar-you-tip' });
    // A phone head's tag (nav.js puts it there, hidden) and the Menu's Ratspeak Core row.
    const dot = el({ className: 'ui-dot' }), tagWord = el({ className: 'shell-net-tag-word' });
    const tag = el({ className: 'ui-btn ui-btn--sm shell-net-tag is-reach-muted', hidden: true, parts: { '.ui-dot': dot, '.shell-net-tag-word': tagWord },
        matches: s => s.includes('.shell-net-tag') });
    const core = el({ id: 'more-core', matches: s => s === '#more-core' }), coreState = el({ id: 'more-core-state' });
    const ids = { 'sidebar-you': foot, 'sidebar-you-word': word, 'sidebar-you-tip': tip, 'more-core': core, 'more-core-state': coreState };
    const listeners = {}, events = {}, invoked = [], timers = [], stored = Object.assign({}, opts.stored || {});
    const opened = [], bound = [], updated = [], calls = { routes: [], app: 0, views: [], share: 0, announce: 0, gate: [], menuClosed: 0 };
    let current = opts.status || status();
    let clock = NOW;
    const context = {
        console, Math, Number, Array, Object, String, JSON, Promise, isFinite, Intl,
        Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } },
        setTimeout: (fn, ms) => { timers.push({ fn, ms, at: clock + (ms || 0) }); return timers.length; },
        clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = null; },
        setInterval: () => 0,
        window: { matchMedia: q => ({ matches: /reduce/.test(q) ? !!opts.reduced : !!opts.phone }), innerWidth: opts.phone ? 390 : 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
        document: {
            readyState: 'complete', visibilityState: 'visible',
            body: { appendChild(c) { if (c.id) ids[c.id] = c; return c; } },
            createElement: () => el(),
            addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            getElementById: id => ids[id] || null,
            querySelector: sel => (sel === '.view.active .shell-net-tag:not([hidden])' && !tag.hidden ? tag : null),
            querySelectorAll: sel => (sel === '.shell-net-tag' ? [tag] : [])
        },
        localStorage: { getItem: k => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = String(v); } },
        MutationObserver: function() { this.observe = () => {}; },
        isCompactLayout: () => !!opts.phone,
        _isHostGated: () => !!opts.gated,
        _shellAddress: SAM, _shellName: 'Sam Rivera', _activeProfileStatus: 'Home all weekend',
        _firstRunHasConfiguredInterface: false, _anyInterfaceOnline: true,
        updateFirstRunInterfaceHintGate: s => { calls.gate.push(s); },
        switchView: v => calls.views.push(v),
        openActiveIdentityContactCard: () => { calls.share++; },
        tryTriggerAnnounce: () => { calls.announce++; return true; },
        showToast() {}
    };
    context.window.window = context.window;
    context.window.document = context.document;
    vm.createContext(context);
    vm.runInContext(kit + '\nthis.RS = window.RS; this.identityAvatar = identityAvatar;', context);
    const RS = context.RS;
    const NS = RS.kit.netStatus;
    const realUpdate = NS.update;
    RS.invoke = (name, args) => { invoked.push([name, args]); return Promise.resolve(name === 'api_network_status' ? current : null); };
    RS.listen = (name, fn) => { events[name] = fn; return Promise.resolve(); };
    RS.hostState = { presentation: p => p.state, whenReady: () => Promise.resolve() };
    RS.openNetworkRoute = (route, arg) => calls.routes.push([route, arg]);
    RS.openNetworkApp = () => { calls.app++; };
    RS.shell = { closeMore: () => { calls.menuClosed++; } };
    RS.kit.popover = (trigger, popts) => {
        const pop = el();
        pop.querySelector = () => null;
        const handle = { el: pop, open: true, closed: 0, trigger, opts: popts, isOpen() { return this.open; }, close() { this.open = false; this.closed++; } };
        opened.push(handle);
        return handle;
    };
    NS.bind = (node, bopts) => bound.push({ node, opts: bopts });
    NS.update = (node, m, uopts) => updated.push({ node, m, opts: uopts });
    vm.runInContext(netStatus, context, { filename: 'net_status.js' });
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    return {
        context, RS, NS, foot, word, tip, tag, dot, tagWord, core, coreState, ids, invoked, timers, stored, opened, bound, updated, calls, events, settle, realUpdate,
        set status(s) { current = s; },
        live: () => (ids['ns-live'] ? ids['ns-live'].textContent : null),
        click(node) { listeners.click.forEach(fn => fn({ target: node, preventDefault() {} })); },
        emit(name, payload) { events[name](payload); },
        fire(ms) { timers.splice(0).forEach(t => { if (t.fn && (ms == null || t.ms <= ms)) t.fn(); }); },
        // The clock moves; timers run when due, in order.
        advance(ms) {
            clock += ms;
            for (let due; (due = timers.filter(t => t.fn && t.at <= clock).sort((a, b) => a.at - b.at)[0]);) { const fn = due.fn; due.fn = null; fn(); }
        }
    };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('the foot wears your reach: ring tone, word, names', async () => {
    const h = harness();
    await h.settle();
    assert.equal(h.foot.className, 'ui-nav-item shell-me shell-me--reach is-reach-online');
    assert.equal(h.word.textContent, 'Online');
    assert.equal(h.word.className, 'ui-netstatus-word ui-netstatus-word--online');
    assert.equal(h.foot.attrs['aria-label'], 'Sam Rivera, Online. You and the network', '§1.9');
    assert.equal(h.tip.textContent, 'Sam Rivera · Online', 'the collapsed rail\'s tooltip');
    for (const [s, tone, w] of [[TROUBLE, 'error', 'Offline'], [PAUSED, 'muted', 'Paused'], [BT, 'online', 'Bluetooth · 22 min']]) {
        h.emit('network_status', s);
        assert.equal(h.foot.className.split(' ').pop(), 'is-reach-' + tone, w);
        assert.equal(h.word.textContent, w);
    }
});

test('the phone tag: nothing while fine, at once for trouble and what you turned off', async () => {
    const h = harness({ phone: true });
    await h.settle();
    assert.equal(h.tag.hidden, true, 'Online: an empty corner');
    h.emit('network_status', BT);
    assert.equal(h.tag.hidden, true, 'Bluetooth only is fine too');
    for (const [s, tone, w, d] of [[TROUBLE, 'error', 'Offline', 'ui-dot ui-dot--error'], [PAUSED, 'muted', 'Paused', 'ui-dot'],
        [ALLOFF, 'muted', 'Offline', 'ui-dot'], [NOTCONN, 'muted', 'Not connected', 'ui-dot']]) {
        h.emit('network_status', s);
        assert.equal(h.tag.hidden, false, w + ' shows at once');
        assert.equal(h.tag.className, 'ui-btn ui-btn--sm shell-net-tag is-reach-' + tone, w);
        assert.equal(h.tagWord.textContent, w);
        assert.equal(h.dot.className, d, 'a solid dot in the tone');
        assert.equal(h.tag.attrs['aria-label'], 'Network: ' + w);
    }
    h.emit('host_state', { state: 'absent' });
    assert.equal(h.tagWord.textContent, 'Network is off');
    assert.equal(h.tag.className.split(' ').pop(), 'is-reach-error');
    h.emit('host_state', { state: 'ready', identity: { active: 'id' } });
    h.emit('network_status', status());
    assert.equal(h.tag.className.split(' ').includes('is-leaving'), true, 'fine again: it fades out');
    assert.equal(h.tag.hidden, false);
    h.advance(120);
    assert.equal(h.tag.hidden, true, 'and goes after 120 ms');
    assert.equal(h.tag.className.split(' ').includes('is-leaving'), false);
    const still = harness({ phone: true, reduced: true, status: TROUBLE });
    await still.settle();
    still.emit('network_status', status());
    assert.equal(still.tag.hidden, true, 'Reduce Motion: it goes at once');
});

test('the phone tag: Connecting… waits 15 s; Ratspeak Core off shows none (its banner says so)', async () => {
    const h = harness({ phone: true, status: CONNECTING });
    await h.settle();
    assert.equal(h.RS.netShell.model().key, 'connecting');
    assert.equal(h.tag.hidden, true, 'no flash at launch');
    h.advance(14999);
    assert.equal(h.tag.hidden, true, 'a first server often takes 10-20 s');
    h.advance(1);
    assert.equal(h.tag.hidden, false, 'Connecting… after 15 s');
    assert.equal(h.tagWord.textContent, 'Connecting…');
    assert.equal(h.tag.className.split(' ').pop(), 'is-reach-warning');
    assert.equal(h.dot.className, 'ui-dot ui-dot--warning');

    const quick = harness({ phone: true, status: CONNECTING });
    await quick.settle();
    quick.advance(12000);
    quick.emit('network_status', status());
    quick.advance(15000);
    assert.equal(quick.tag.hidden, true, 'connected within 15 s: never shown');
    quick.emit('network_status', CONNECTING);
    quick.advance(14000);
    assert.equal(quick.tag.hidden, true, 'the wait starts again from a fine state');

    const off = harness({ phone: true, status: CORE_OFF });
    await off.settle();
    assert.equal(off.RS.netShell.model().key, 'coreoff');
    off.advance(10000);
    assert.equal(off.tag.hidden, true, 'Ratspeak Core is off: no tag');
    off.emit('network_status', TROUBLE);
    assert.equal(off.tag.hidden, false);
    off.emit('network_status', CORE_OFF);
    off.advance(120);
    assert.equal(off.tag.hidden, true);
});

test('the phone tag: Looking nearby…, Needs permission and Reconnecting… keep 5 s', async () => {
    for (const [name, to, word] of [['looking', h => h.emit('network_status', LOOKING), 'Looking nearby…'],
        ['permission', h => h.emit('network_status', PERMISSION), 'Needs permission'],
        ['reconnecting', h => h.emit('host_state', { state: 'connecting' }), 'Reconnecting…']]) {
        const h = harness({ phone: true });
        await h.settle();
        to(h);
        assert.equal(h.RS.netShell.model().key, name);
        h.advance(4999);
        assert.equal(h.tag.hidden, true, name + ' waits');
        h.advance(1);
        assert.equal(h.tag.hidden, false, name + ' after 5 s');
        assert.equal(h.tagWord.textContent, word);
    }
});

test('the Menu\'s Ratspeak Core row: the reach word in its tone, a short detail, and the sheet', async () => {
    const h = harness({ phone: true });
    await h.settle();
    const line = () => h.coreState.innerHTML;
    assert.equal(line(), '<span class="ui-dot ui-dot--online" aria-hidden="true"></span><span class="ui-netstatus-word ui-netstatus-word--online">Online</span><span class="t"> · Reaching 48 peers</span>');
    assert.equal(h.core.attrs['aria-label'], 'Ratspeak Core, Online. Network status');
    for (const [s, w, d] of [[BT, 'Bluetooth · 22 min', 'Reaching 3 nearby'], [TROUBLE, 'Offline', 'Messages wait to send'],
        [PAUSED, 'Paused', 'Messages wait until you resume'], [ALLOFF, 'Offline', 'Every connection is off'],
        [NOTCONN, 'Not connected', 'Join a server to start'], [CONNECTING, 'Connecting…', 'Starting up'], [status({ reach_count: 1 }), 'Online', 'Reaching 1 peer']]) {
        h.emit('network_status', s);
        assert(line().includes('>' + w + '</span><span class="t"> · ' + d + '</span>'), w + ': ' + line());
        assert.equal(h.core.attrs['aria-label'], 'Ratspeak Core, ' + w + '. Network status');
    }
    h.emit('network_status', CORE_OFF);
    assert.equal(line(), '<span class="ui-dot" aria-hidden="true"></span><span class="ui-netstatus-word">Off</span><span class="t"> · Messages wait until it’s on.</span>',
        'the row names Ratspeak Core, so the line says Off, then the banner\'s lead');
    assert.equal(h.core.attrs['aria-label'], 'Ratspeak Core is off. Network status');

    h.emit('network_status', status());
    h.click(h.core);
    assert.equal(h.calls.menuClosed, 1, 'the Menu closes');
    assert.equal(h.opened.length, 1, 'and the network sheet opens');
    assert.equal(h.opened[0].trigger, null, 'unanchored');
    assert.equal(h.opened[0].opts.sheet, true);
    assert.equal(h.opened[0].opts.label, 'Network');
});

test('the tag\'s dot takes its ink; the Core row\'s line stays one line at any text size', () => {
    const css = fs.readFileSync(path.join(root, 'static', 'css', '14-messenger.css'), 'utf8');
    assert.match(css, /\n\.ui-pane-head \.shell-net-tag \.ui-dot \{ background: currentColor; \}/, 'the warning dot holds on the warning tint');
    const line = /\n\.shell-more-core \.lbl small \{([^}]*)\}/.exec(css);
    assert(line, 'the row\'s state line has its rule');
    for (const decl of ['display: block;', 'overflow: hidden;', 'white-space: nowrap;', 'text-overflow: ellipsis;']) {
        assert(line[1].includes(decl), decl + ': one line, an ellipsis, never a taller row');
    }
});

test('desktop: the foot opens the popover beside the sidebar; the phone tag opens Quick controls', async () => {
    const h = harness();
    await h.settle();
    h.click(h.foot);
    assert.equal(h.opened.length, 1);
    const o = h.opened[0].opts;
    assert.equal(h.opened[0].trigger, h.foot);
    assert.equal(o.sheet, false);
    assert.equal(o.placement, 'side', 'beside the sidebar, bottoms level');
    assert.equal(o.label, 'You and the network');
    assert.equal(o.focus, '[data-ns-title]', 'focus moves to the summary title');
    assert.equal(o.describedBy, 'ns-line');
    assert.match(o.html, /ui-netstatus ui-netstatus--panel/);
    assert.match(o.html, /data-ns-profile aria-label="Sam Rivera, Home all weekend\. Open Profile"/, 'you on top');
    assert.doesNotMatch(o.html, /data-ns-map|Show map|ui-netstatus-map|netmap/, 'no map: Ratspeak Core has it');
    assert.equal(h.bound.length, 1, 'its controls are bound');
    assert.equal(h.bound[0].node, h.opened[0].el);

    const p = harness({ phone: true, status: TROUBLE });
    await p.settle();
    p.click(p.tag);
    const q = p.opened[0].opts;
    assert.equal(p.opened[0].trigger, p.tag);
    assert.equal(q.sheet, true);
    assert.equal(q.label, 'Network', 'the phone sheet never showed you');
    p.emit('network_status', status());
    assert.equal(p.updated[p.updated.length - 1].m.key, 'online', 'the open sheet follows the network');
    assert.equal(q.sheetClass, 'ui-netstatus-sheet');
    assert.equal(q.describedBy, 'ns-qline');
    assert.match(q.html, /ui-netstatus ui-netstatus--quick/);
    assert.equal((q.html.match(/class="ui-qtile"/g) || []).length, 4);
    assert.match(q.head, /ui-netstatus-qhead/);
    assert.match(q.head, /Offline/);
});

test('standalone: either phone\'s client adapts the open card', async () => {
    for (const name of ['iosClient', 'androidClient']) {
        const p = harness({ phone: true });
        await p.settle();
        const adapted = [];
        p.RS[name] = { adaptNetStatus: node => adapted.push(node) };
        p.click(p.core);
        assert.equal(adapted[0], p.opened[0].el, name);
    }
});

test('an open form updates in place from network_status', async () => {
    const h = harness();
    await h.settle();
    h.click(h.foot);
    h.emit('network_status', PAUSED);
    const last = h.updated[h.updated.length - 1];
    assert.equal(last.node, h.opened[0].el, 'the open popover, never a new one');
    assert.equal(last.m.key, 'paused');
    assert.equal(last.opts.form, 'panel');
    assert.equal(h.opened.length, 1);
    const p = harness({ phone: true });
    await p.settle();
    p.click(p.core);
    p.emit('network_status', TROUBLE);
    assert.equal(p.updated[p.updated.length - 1].opts.form, 'quick');
});

test('behind the gate nothing opens; a dropped link reads Reconnecting, then reloads', async () => {
    const g = harness({ gated: true });
    await g.settle();
    g.click(g.foot);
    assert.equal(g.opened.length, 0);

    const h = harness();
    await h.settle();
    h.click(h.foot);
    const loads = () => h.invoked.filter(c => c[0] === 'api_network_status').length;
    const before = loads();
    h.emit('host_state', { state: 'connecting' });
    assert.equal(h.word.textContent, 'Reconnecting…');
    assert.equal(h.foot.className.split(' ').pop(), 'is-reach-warning');
    assert.equal(h.opened[0].isOpen(), false, 'the popover closes under the gate');
    h.emit('host_state', { state: 'ready', identity: { active: 'id' } });
    await h.settle();
    assert.equal(loads(), before + 1, 'the host is read again');
    assert.equal(h.word.textContent, 'Online');

    h.emit('host_state', { state: 'absent' });
    assert.equal(h.word.textContent, 'Network is off', 'a host that is not running is not a dropped link');
    assert.equal(h.foot.className.split(' ').pop(), 'is-reach-error');
    h.emit('host_state', { state: 'connecting' });
    assert.equal(h.word.textContent, 'Reconnecting…');
    h.emit('host_state', { state: 'absent' });
    h.emit('host_state', { state: 'ready', identity: { active: 'id' } });
    assert.equal(h.word.textContent, 'Online', 'ready clears it before the read lands');
});

test('the reach word speaks only on a change of tone that holds 3 s', async () => {
    const h = harness();
    await h.settle();
    assert.equal(h.live(), '', 'nothing on start');
    h.emit('network_status', BT);
    assert.equal(h.timers.filter(t => t.fn && t.ms === 3000).length, 0, 'Online to Bluetooth only keeps its tone: silent');
    h.emit('network_status', TROUBLE);
    h.emit('network_status', status());
    h.fire(3000);
    assert.equal(h.live(), '', 'a flap back within 3 s says nothing');
    h.emit('network_status', TROUBLE);
    assert.equal(h.live(), '', 'not at once');
    h.fire(3000);
    assert.equal(h.live(), 'Offline');
});

test('busy and failed switches, and the one model Delivery details reads', async () => {
    const h = harness({ status: BT });
    await h.settle();
    h.click(h.foot);
    const b = h.bound[0].opts;
    b.busy('tcp', true);
    assert.equal(h.RS.netStatusModel().ways.find(w => w.kind === 'tcp').busy, true);
    b.busy('tcp', false);
    b.failed('tcp', { message: 'Server refused' });
    let tcp = h.RS.netStatusModel().ways.find(w => w.kind === 'tcp');
    assert.equal(tcp.st, 'Couldn’t turn on: Server refused', '§1.6: until the next try');
    assert.equal(tcp.stTone, 'trouble');
    b.busy('tcp', true);
    assert.notEqual(h.RS.netStatusModel().ways.find(w => w.kind === 'tcp').st, 'Couldn’t turn on: Server refused', 'a new try clears it');
    b.busy('tcp', false);
    b.failed('tcp', null);
    h.emit('network_status', status());
    tcp = h.RS.netStatusModel().ways.find(w => w.kind === 'tcp');
    assert.equal(tcp.st, null, 'on again: the words are the host\'s');
    assert.equal(h.RS.netStatusModel().key, 'online');
});

test('hand-offs: Ratspeak Core, Profile, Share; each closes the popover', async () => {
    const h = harness();
    await h.settle();
    h.click(h.foot);
    const b = h.bound[0].opts;
    b.open('connections', null);
    assert.deepEqual(h.calls.routes, [['connections', null]]);
    assert.equal(h.opened[0].isOpen(), false);
    h.click(h.foot);
    h.bound[1].opts.open('app', null);
    assert.equal(h.calls.app, 1, 'Network is off opens the app itself');
    h.click(h.foot);
    h.bound[2].opts.profile();
    assert.deepEqual(h.calls.views, ['identity'], 'Profile is the identity view');
    h.click(h.foot);
    h.bound[3].opts.share();
    assert.equal(h.calls.share, 1);
    h.bound[3].opts.announce({ isConnected: true, classList: { add() {}, remove() {} } });
    assert.equal(h.calls.announce, 1, 'the existing announce path (tip, stamp queue, toasts)');
});

test('no map: a window that kept Show map open opens the card without one', async () => {
    const h = harness({ stored: { ratspeak_ns_map: '1' } });
    await h.settle();
    h.click(h.foot);
    const o = h.opened[0].opts.html;
    assert.match(o, /ui-netstatus ui-netstatus--panel/);
    assert.doesNotMatch(o, /data-ns-map|Hide map|ui-netstatus-map|netmap/);
    assert.match(o, /data-ns-open="connections"[^>]*>[^]*?Open Ratspeak Core/, 'Ratspeak Core is where the map is');
    assert.equal(h.RS.netMap, undefined);
    assert(!index.includes('net_map.js'), 'nothing loads it');
});

test('the visible trigger, and the setting reaching Channels and the first-run tip', async () => {
    const h = harness();
    await h.settle();
    assert.equal(h.RS.netShell.trigger(), h.foot);
    h.RS.netShell.open();
    assert.equal(h.opened[0].trigger, h.foot);
    assert.equal(h.calls.gate.length, 1, 'the first read reaches the first-run tip and Channels');
    assert.equal(h.calls.gate[0].ways[0].items[0].name, 'Ruby');
    h.emit('network_status', PAUSED);
    assert.equal(h.calls.gate.length, 2, 'and so does every event');
    assert.equal(h.RS.netShell.status().paused_all, true, 'the host\'s words, for peer rows');
    const p = harness({ phone: true });
    await p.settle();
    assert.equal(p.RS.netShell.trigger(), null, 'online: no tag, so the sheet opens unanchored');
    p.RS.netShell.open();
    assert.equal(p.opened[0].trigger, null);
    p.emit('network_status', PAUSED);
    assert.equal(p.RS.netShell.trigger(), p.tag);
});

// ------------------------------------------------------------------ RS.kit.popover: focus in, Escape and a second press out
test('the kit popover takes focus to the title and gives it back to the trigger', () => {
    const docListeners = {};
    const document = {
        activeElement: null, body: null,
        addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
        removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter(f => f !== fn); },
        querySelector: () => null, querySelectorAll: () => [],
        createElement: () => {
            const pop = { attrs: {}, style: {}, classes: new Set(), offsetWidth: 360, offsetHeight: 600, parentNode: null, _html: '' };
            pop.classList = { add: c => pop.classes.add(c), contains: c => pop.classes.has(c), remove: c => pop.classes.delete(c) };
            pop.setAttribute = (k, v) => { pop.attrs[k] = v; };
            Object.defineProperty(pop, 'innerHTML', { get: () => pop._html, set: v => { pop._html = v; } });
            pop.title = { focus() { document.activeElement = pop.title; } };
            pop.querySelector = sel => (sel === '[data-ns-title]' && /data-ns-title/.test(pop._html) ? pop.title : null);
            pop.querySelectorAll = () => [];
            pop.contains = n => n === pop || n === pop.title;
            pop.focus = () => { document.activeElement = pop; };
            return pop;
        }
    };
    document.body = { appendChild(c) { c.parentNode = document.body; return c; }, removeChild(c) { c.parentNode = null; } };
    const trigger = { attrs: {}, isConnected: true, setAttribute(k, v) { this.attrs[k] = v; }, contains: n => n === trigger,
        getBoundingClientRect: () => ({ left: 8, top: 740, bottom: 792, width: 200, height: 52 }), focus() { document.activeElement = trigger; } };
    const context = { window: { matchMedia: () => ({ matches: false }), innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
        document, setTimeout: fn => fn(), MutationObserver: function() { this.observe = () => {}; }, Intl, Date, Math, console };
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(kit + '\nthis.RS = window.RS;', context);
    const popover = context.RS.kit.popover;
    let closed = 0;
    const open = () => popover(trigger, { html: '<h2 data-ns-title tabindex="-1">Online</h2>', label: 'You and the network', focus: '[data-ns-title]', onClose: () => closed++ });
    let handle = open();
    assert.equal(trigger.attrs['aria-expanded'], 'true');
    assert.equal(handle.el.attrs.role, 'dialog');
    assert.equal(handle.el.attrs['aria-modal'], 'false', 'non-modal on desktop');
    assert.equal(document.activeElement, handle.el.title, 'focus moves to the summary title');
    docListeners.keydown.forEach(fn => fn({ key: 'Escape', preventDefault() {} }));
    assert.equal(handle.isOpen(), false, 'Escape closes');
    assert.equal(document.activeElement, trigger, 'and focus returns to the trigger');
    assert.equal(trigger.attrs['aria-expanded'], 'false');
    handle = open();
    assert.equal(open(), null, 'a second press on the trigger closes it');
    assert.equal(handle.isOpen(), false);
    assert.equal(document.activeElement, trigger);
    handle = open();
    document.activeElement = null;
    docListeners.pointerdown.forEach(fn => fn({ target: { closest: () => null } }));
    assert.equal(handle.isOpen(), false, 'an outside click closes it');
    assert.equal(closed, 3);
});

// ------------------------------------------------------------------ the shell: no Network tab; tabs and More
test('no Network tab anywhere; Home keeps New message and Announce only', () => {
    assert.equal(fs.existsSync(path.join(js, 'network.js')), false);
    assert.doesNotMatch(index, /id="view-network"|data-view="network"|network\.js/);
    assert.doesNotMatch(index, /id="home-status"|id="dash-add-connection"/, 'Home loses the status card and Add connection');
    assert.match(index, /id="dash-new-message"/);
    assert.match(index, /id="dash-announce"/, 'the first-run tip still anchors there');
    assert.doesNotMatch(nav, /'network'(?!: 'peers')/, 'nav knows no network view, only the old hash');
    assert.match(nav, /'network': 'peers'/, 'an old #network link lands on Peers');
});

test('tabs Peers, Messages, Channels, and Menu; Calls in the sidebar between Channels and Games', () => {
    const bar = index.slice(index.indexOf('id="bottom-bar"'), index.indexOf('</nav>', index.indexOf('id="bottom-bar"')));
    assert.deepEqual([...bar.matchAll(/class="ui-tab" data-view="(\w+)"/g)].map(m => m[1]), ['peers', 'message', 'channels']);
    assert.match(bar, /<button type="button" class="ui-tab shell-tab-menu" id="bb-menu" aria-label="Menu" aria-haspopup="dialog" aria-expanded="false"><svg[^>]*>(<line[^>]*\/>){3}<\/svg><span class="ui-count shell-tab-count" id="bb-menu-count" aria-hidden="true" hidden><\/span><span class="ui-unread" id="bb-menu-unread" aria-hidden="true" hidden><\/span><\/button>\n    $/,
        'Menu last, in Calls\' old place, a button that opens a dialog');
    assert.doesNotMatch(bar, /data-view="calls"|bb-calls-count/, 'Calls left the bar');
    assert.match(bar, /Tap and hold to announce\./, 'hold-to-announce stays on the bar');
    const side = index.slice(index.indexOf('id="sidebar"'), index.indexOf('class="shell-foot"'));
    assert.deepEqual([...side.matchAll(/class="ui-nav-item" data-view="(\w+)"/g)].map(m => m[1]).slice(0, 5),
        ['dashboard', 'message', 'channels', 'calls', 'games']);
    assert.match(nav, /var PRIMARY_TAB_VIEWS = \['peers', 'message', 'channels'\];/, 'a saved last tab of calls falls back to Peers');
    const resolve = nav.slice(nav.indexOf('function _resolveInitialView'), nav.indexOf('function switchView'));
    assert.match(resolve, /appUsesMobileNavigation\(\)\) \{\s*return 'peers';/, 'the phone lands on Peers');
    const foot = index.slice(index.indexOf('id="sidebar-you"'), index.indexOf('</button>', index.indexOf('id="sidebar-you"')));
    assert.match(foot, /<span class="shell-me-more" aria-hidden="true"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><polyline points="9 18 15 12 9 6"\/><\/svg><\/span><span class="ui-tooltip shell-tip"/,
        'the foot ends in a chevron: it opens to the side');
});

test('the heads: your face at the left, the tag\'s slot at the right, on the three tab roots only', () => {
    const heads = {};
    const make = () => {
        const html = ['<h2 class="ui-pane-title">'];
        return { html, insertAdjacentHTML(where, h) { if (where === 'afterbegin') html.unshift(h); else html.push(h); }, querySelector: () => null };
    };
    ['peers', 'message', 'channels', 'calls'].forEach(v => { heads[v] = make(); });
    const context = {
        RS: { kit: { icon: n => '<svg data-icon="' + n + '"></svg>' } },
        document: {
            querySelector: sel => { const m = /^#view-(\w+) \.ui-pane-head$/.exec(sel); return m ? heads[m[1]] || null : null; },
            querySelectorAll: () => [],
            getElementById: () => null
        }
    };
    vm.createContext(context);
    const fn = name => { const s = nav.indexOf('function ' + name + '('); let d = 0, i = nav.indexOf('{', s); for (; i < nav.length; i++) { if (nav[i] === '{') d++; if (nav[i] === '}' && !--d) break; } return nav.slice(s, i + 1); };
    vm.runInContext(/var SHELL_HEAD_VIEWS = [^\n]*\n/.exec(nav)[0] + "var _shellAddress = '';\n" + ['initShellHeads', '_renderHeadFaces', '_paintMenuTab'].map(fn).join('\n'), context);
    context.initShellHeads();
    for (const v of ['peers', 'message', 'channels']) {
        assert.equal(heads[v].html[0], '<button type="button" class="shell-head-you" aria-label="Your contact card" aria-haspopup="dialog" aria-expanded="false">' +
            '<span class="ui-avatar ui-avatar--32" aria-hidden="true"></span></button>', v + ': your plain face first, no ring');
        assert.equal(heads[v].html[1], '<h2 class="ui-pane-title">', v + ': then the title');
        assert.match(heads[v].html[2], /^<div class="ui-pane-actions shell-head-actions shell-head-status"><button type="button" class="ui-btn ui-btn--sm shell-net-tag is-reach-muted" aria-label="Network" aria-haspopup="dialog" aria-expanded="false" hidden>/,
            v + ': the tag last, hidden until the network needs you');
    }
    assert.deepEqual(heads.calls.html, ['<h2 class="ui-pane-title">'], 'Calls is a Menu destination: a plain head');
    assert.doesNotMatch(nav + netStatus, /shell-head-me|shell-head-menu/, 'the old ringed face and More button are gone');
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try { await fn(); console.log('  ok  ' + name); } catch (e) { failures++; console.error('FAIL  ' + name); console.error(e); }
    }
    if (failures) { console.error(failures + ' failure(s)'); process.exit(1); }
    console.log('all ' + tests.length + ' shell network checks passed');
})();
