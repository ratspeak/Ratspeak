#!/usr/bin/env node
// Delivery details over the design frames' fixture: Alice, a direct message,
// the network off while it waits (r3-desk-waiting-network-off), not delivered after five tries with
// no route (r3-desk-not-delivered), and delivered over Ruby in three hops (r3-phone-delivered).
'use strict';

process.env.TZ = 'UTC';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const kitSource = fs.readFileSync(path.join(js, 'ui_kit.js'), 'utf8');
const lxmfSource = fs.readFileSync(path.join(js, 'lxmf.js'), 'utf8');
const source = fs.readFileSync(path.join(js, 'delivery_details.js'), 'utf8');

// 12-hour times, as the frames show them.
const RealDTF = Intl.DateTimeFormat;
const intl = Object.assign(Object.create(Intl), {
    DateTimeFormat: function(locale, opts) { return new RealDTF('en-US', opts); }
});
const calls = [];
const listeners = {};
let compact = false;
let reply = () => Promise.resolve(null);
const context = {
    window: { matchMedia: () => ({ matches: compact }), innerWidth: 1280, innerHeight: 800 },
    document: { readyState: 'loading', addEventListener() {}, body: null, querySelectorAll: () => [], getElementById: () => null, activeElement: null, querySelector: () => null,
        createElement: tag => ({ tag, attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; } }) },
    MutationObserver: function() { this.observe = () => {}; },
    Intl: intl, Date, Math, console, Promise, setTimeout, clearTimeout,
    escapeHtml: v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
};
context.window.window = context.window;
vm.createContext(context);
vm.runInContext(kitSource + '\nthis.RS = window.RS;', context);
vm.runInContext(lxmfSource.slice(lxmfSource.indexOf('var MSG_MARKS = {'), lxmfSource.indexOf('function _messageMarkSvg(')) + '\nthis.MSG_MARKS = MSG_MARKS;', context);
const RS = context.RS;
RS.invoke = (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args || {}))]); return name === 'api_message_delivery' ? reply(args) : Promise.resolve(null); };
RS.listen = (name, fn) => { listeners[name] = fn; return Promise.resolve(() => {}); };
RS.openNetworkRoute = (route, arg) => { calls.push(['route', { route, arg }]); return Promise.resolve(true); };
vm.runInContext(source, context);
const DD = RS.deliveryDetails;
const NS = RS.kit.netStatus;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const plain = v => JSON.parse(JSON.stringify(v));

const NOW = Date.UTC(2026, 10, 20, 9, 42);
const at = (h, m, dayOffset) => Date.UTC(2026, 10, 20 + (dayOffset || 0), h, m) / 1000;
const ID = 'ab'.repeat(32);
const msg = over => Object.assign({ id: ID, direction: 'outbound', state: 'waiting', delivery_method: 'direct', timestamp: at(9, 40) }, over || {});
const view = (m, d, net, opts) => DD.model(m, d, net, Object.assign({ name: 'Alice', now: NOW }, opts || {}));
function item(name, state, extra) { return Object.assign({ id: name, iface_type: 'tcp_client', name, state }, extra || {}); }
function status(over) {
    return Object.assign({
        connected: false, reach_count: 0, last_announce_at: null, paused_all: false, paused_count: 0,
        ways: [{ kind: 'tcp', items: [item('Ruby', 'off', { public_server_id: 'ratspeak-ruby' })] },
            { kind: 'local', items: [item('Home Wi-Fi', 'off', { iface_type: 'auto' })] }],
        ble: { available: true, on: false, paused: false, state: 'off', expires_at: 0, duration: 1800, peer_count: 0, peers: [] },
        local: { available: true }
    }, over || {});
}
const net = s => NS.model(s, { now: NOW });
const OFF = net(status());
const ONLINE = net(status({ connected: true, ways: [{ kind: 'tcp', items: [item('Ruby', 'up', { public_server_id: 'ratspeak-ruby' })] }] }));
const facts = m => plain(m.facts.map(f => f.filter(Boolean).join(' | ')));
const DIRECT = 'Method | Direct | Opens a link first. Best for long text and files.';

// r3-desk-waiting-network-off: nothing can send, so Try now hides, the footnote changes, and the
// facts fold; no Last error repeats the notice.
let d = { state: 'waiting', method: 'direct', attempts: 3, last_error_code: 'network_off', next_try_at: at(9, 44),
    gives_up_at: at(9, 40, 1), route: {}, network: { can_send: false, reason: 'off' } };
let m = view(msg(), d, OFF);
assert.deepEqual([m.tone, m.mark, m.title, m.line], ['warning', 'waiting', 'Waiting to send', 'Ratspeak keeps trying for up to 24 hours.']);
assert.equal(m.foot, 'Sends as soon as a connection is up · Stops trying tomorrow at 9:40 AM');
assert.deepEqual(plain(m.actions.map(a => [a.id, a.label, a.kind])), [['stop', 'Stop trying', 'quiet']]);
assert.deepEqual(facts(m), [DIRECT, 'Attempts | 3', 'Route | Not known yet | Ratspeak asks the network for a route before each try.']);
assert.equal(m.blocked, 'off');
assert.equal(m.fold, true);
let html = DD.body(m, OFF);
assert(html.includes('<span class="ui-tile ui-tile--warning"><svg class="ui-ico" viewBox="0 0 16 16" aria-hidden="true">' + context.MSG_MARKS.waiting[1] + '</svg></span>'),
    'the status tile carries the message’s own mark');
assert(html.includes('<p class="dd-status-line" id="dd-line">Ratspeak keeps trying for up to 24 hours.</p>'), 'the sentence describes the dialog');
assert(html.includes('<div class="ui-notice ui-notice--warning">') && html.includes('<b>The network is off.</b> Turn a connection on and Ratspeak sends it.'));
assert(/<div class="ui-group" data-dd-fix><div class="ui-netstatus ui-netstatus--fix"[^>]*>/.test(html), 'the component’s fix form');
assert(/input type="checkbox" role="switch" data-ns-way="tcp"/.test(html) && /data-ns-way="local"/.test(html) && /data-ns-way="ble"/.test(html),
    'a switch for every way');
assert(/data-dd="details" aria-expanded="false" aria-controls="dd-facts">[^]*<span class="t">Details<\/span><\/button><div id="dd-facts" hidden><dl class="ui-dl">/.test(html),
    'the facts fold under a closed Details');
assert(html.indexOf('data-dd="activity"') > html.indexOf('dd-facts') && /Open in Ratspeak Core<\/span><\/span><svg[^]*<\/button><\/div>$/.test(html),
    'the hand-off is last, with the external glyph');
assert(!html.includes('Try now') && !html.includes('Last error'));

// The same message once a way is up: Try now and the next try return, the facts unfold.
m = view(msg(), Object.assign({}, d, { last_error_code: 'no_path', network: { can_send: true } }), ONLINE);
assert.equal(m.foot, 'Next try in 2 min · Stops trying tomorrow at 9:40 AM');
assert.deepEqual(plain(m.actions.map(a => a.id)), ['try', 'stop']);
assert.equal(m.fold, false);
assert.deepEqual(facts(m), [DIRECT, 'Attempts | 3', 'Last error | No route to Alice yet.'], 'no Route row while there is none and no_path says so');
assert(!DD.body(m, ONLINE).includes('dd-fix'), 'nothing to fix');
// A way coming up: the notice says Connecting… before it leaves.
m = view(msg(), d, Object.assign({}, OFF, { key: 'connecting' }));
assert(/<div class="ui-notice ui-notice--warning"><span class="ui-spin" aria-hidden="true"><\/span><div class="ui-notice-body">Connecting…<\/div>/.test(DD.body(m, OFF)));

// r3-desk-not-delivered.
d = { state: 'failed', method: 'direct', attempts: 5, last_error_code: 'no_path', last_try_at: at(10, 12), route: {}, network: { can_send: true } };
m = view(msg({ state: 'failed' }), d, ONLINE, { canRetry: true });
assert.deepEqual([m.tone, m.mark, m.title, m.line, m.foot], ['error', 'failed', 'Not delivered', 'Ratspeak stopped trying after 5 attempts.', 'Last try at 10:12 AM']);
assert.deepEqual(plain(m.actions.map(a => [a.id, a.label, a.kind])), [['retry', 'Retry…', 'primary']]);
assert.deepEqual(facts(m), [DIRECT, 'Attempts | 5', 'Last error | No route to Alice yet.']);
html = DD.body(m, ONLINE);
assert(html.includes('<div class="dd-actions"><button type="button" class="ui-btn ui-btn--primary" data-dd="retry" aria-haspopup="menu">Retry…</button></div>'));
assert(html.includes('<dl class="ui-dl"><dt>Method</dt><dd>Direct<span class="ui-dl-hint">Opens a link first. Best for long text and files.</span></dd>'));
assert(!html.includes('dd-details'), 'unfolded while something can send');

// r3-phone-delivered: stacked facts; one attempt, so no Attempts row.
compact = true;
d = { state: 'delivered', method: 'direct', attempts: 1, delivered_at: at(9, 41), rtt_ms: 1200, route: { kind: 'tcp', interface_name: 'Ruby', hops: 3, direct: false }, network: { can_send: true } };
m = view(msg({ state: 'delivered' }), d, ONLINE);
assert.deepEqual([m.tone, m.title, m.line, m.foot], ['online', 'Delivered', 'Alice’s device confirmed it.', 'Delivered at 9:41 AM']);
assert.deepEqual(facts(m), [DIRECT, 'Route | Internet · Ruby | Relayed · 3 hops', 'Round trip | 1.2 s']);
assert(DD.body(m, ONLINE).includes('<dl class="ui-dl ui-dl--stack">'));
compact = false;
assert.deepEqual(facts(view(msg({ state: 'delivered' }), Object.assign({}, d, { attempts: 2, route: { kind: 'ble', interface_name: 'Bluetooth Peer', hops: 1 } }), ONLINE)),
    [DIRECT, 'Attempts | 2', 'Route | Bluetooth Peer | Direct', 'Round trip | 1.2 s'], 'Attempts when more than one; Peers’ route words');
assert.deepEqual(facts(view(msg({ state: 'sent' }), { state: 'sent', method: 'opportunistic', attempts: 1, route: { kind: 'lora', interface_name: 'RNode', direct: true } }, ONLINE)),
    ['Method | Opportunistic | Single packets. Best for short text.', 'Route | Radio · RNode | Direct']);

// Every state's words.
const states = [
    [{ state: 'sending', progress: 0.55 }, { canCancel: true }, 'neutral', 'Sending', 'On its way to Alice. 50% sent.', 'Started at 9:40 AM', ['cancel:danger']],
    [{ state: 'sending' }, {}, 'neutral', 'Sending', 'On its way to Alice.', 'Started at 9:40 AM', []],
    [{ state: 'sent', sent_at: at(9, 40) }, {}, 'neutral', 'Sent', 'It left this device. Alice’s device hasn’t confirmed it yet.', 'Sent at 9:40 AM', []],
    [{ state: 'propagated', inbox_name: 'Juniper', sent_at: at(9, 40) }, {}, 'info', 'In the Offline Inbox', 'Juniper’s Offline Inbox holds it until Alice collects it.', 'Left at 9:40 AM', []],
    [{ state: 'rejected', last_try_at: at(9, 41) }, { canRetry: true }, 'error', 'Rejected', 'Alice’s device refused it.', 'At 9:41 AM', ['retry:primary']],
    [{ state: 'rejected', last_try_at: at(9, 41) }, {}, 'error', 'Rejected', 'Alice’s device refused it.', 'At 9:41 AM', []],
    [{ state: 'cancelled', last_try_at: at(9, 41) }, { canRetry: true }, 'neutral', 'Sending cancelled', 'You stopped sending it.', 'At 9:41 AM', ['retry:primary']]
];
states.forEach(([delivery, opts, tone, title, line, foot, actions]) => {
    const v = view(msg({ state: delivery.state }), Object.assign({ attempts: 1, route: {}, network: { can_send: true } }, delivery), ONLINE, opts);
    assert.deepEqual(plain([v.tone, v.title, v.line, v.foot, v.actions.map(a => a.id + ':' + a.kind)]), [tone, title, line, foot, actions], title);
    assert.equal(v.mark, v.state, 'the tile is the message’s own mark');
});
// An old host has no delivery read: the message row says what it can, and the network model says whether anything sends.
m = view(msg({ state: 'timeout', rtt: 900 }), null, OFF, { canRetry: true });
assert.deepEqual([m.title, m.line, m.blocked, m.fold], ['Not delivered', 'Ratspeak stopped trying.', 'off', true]);
assert.deepEqual(facts(m), [DIRECT, 'Route | Not known yet | Ratspeak asks the network for a route before each try.']);
assert.equal(view(msg({ state: 'sending', copy_sent: true }), null, ONLINE).title, 'Sent', 'a copy that left is Sent');

// Last error in plain words; the conversation's name, or "their device".
const words = {
    no_path: ['No route to Alice yet.', 'No route to their device yet.'],
    link_failed: ['Couldn’t open a link to Alice.', 'Couldn’t open a link to their device.'],
    no_proof: ['Alice’s device didn’t confirm it in time.', 'Their device didn’t confirm it in time.'],
    rejected: ['Alice’s device refused it.', 'Their device refused it.'],
    too_large: ['It’s larger than Alice accepts.', 'It’s larger than their device accepts.'],
    network_off: ['The network is off.', 'The network is off.'],
    inbox_unreachable: ['Couldn’t reach your Offline Inbox.', 'Couldn’t reach your Offline Inbox.'],
    attachment_failed: ['The attachment couldn’t be prepared.', 'The attachment couldn’t be prepared.'],
    something_new: ['Something went wrong. Ratspeak Core’s Activity has the details.', 'Something went wrong. Ratspeak Core’s Activity has the details.']
};
Object.keys(words).forEach(code => {
    [['Alice', 0], [undefined, 1]].forEach(([name, i]) => {
        const v = DD.model(msg({ state: 'failed' }), { state: 'failed', attempts: 2, last_error_code: code, network: { can_send: true } }, ONLINE, { name, now: NOW });
        assert.equal(v.facts.find(f => f[0] === 'Last error')[1], words[code][i], code);
    });
});

// The fix block per network reason, only while waiting or not delivered.
const fixOf = (reason, model, state) => {
    const v = view(msg({ state: state || 'waiting' }), { state: state || 'waiting', attempts: 2, network: { can_send: false, reason } }, model);
    const b = DD.body(v, model);
    return b.includes('dd-fix') ? b.slice(b.indexOf('<div class="dd-fix">'), b.indexOf('<div class="dd-details">')) : '';
};
let fix = fixOf('off', OFF);
assert(fix.includes('<b>The network is off.</b> Turn a connection on and Ratspeak sends it.') && fix.includes('data-ns-way="tcp"'));
const PAUSED = net(status({ paused_all: true, paused_count: 2, ways: [{ kind: 'tcp', items: [item('Ruby', 'paused')] }] }));
fix = fixOf('paused', PAUSED, 'failed');
assert(fix.includes('<b>Your connections are paused.</b> Resume them and Ratspeak sends it.') && fix.includes('data-ns-act="resume"') && !fix.includes('data-ns-way'),
    'paused: Resume all, no switches');
assert(fix.includes('<div data-dd-fix><div class="ui-netstatus ui-netstatus--fix"'), 'Resume all stands alone, out of a card');
// The host says whether anything can send; the status model, which draws the switches, says why.
fix = fixOf('off', PAUSED);
assert(fix.includes('<b>Your connections are paused.</b>') && fix.includes('data-ns-act="resume"'), 'the notice matches the fix under it');
fix = fixOf('paused', ONLINE);
assert(fix.includes('<b>Your connections are paused.</b>') && !fix.includes('data-dd-fix'), 'a stale model leaves the host’s reason, with nothing to switch');
const TROUBLE = net(status({ ways: [{ kind: 'tcp', items: [item('Ruby', 'pending', { trouble_code: 'refused' })] }] }));
fix = fixOf('none_up', TROUBLE);
assert(fix.includes('<b>No connection is up.</b> Ratspeak sends it when one is.') && fix.includes('data-ns-way="tcp"'));
const NOTCONN = net(status({ ways: [] }));
fix = fixOf('not_connected', NOTCONN);
assert(fix.includes('<b>You’re not connected yet.</b></div>') && /data-dd="connect"><svg[^]*<span>Connect in Ratspeak Core<\/span>/.test(fix) && !fix.includes('data-ns-way="tcp"'),
    'not connected: Connect in Ratspeak Core');
assert.equal(fixOf('off', OFF, 'sending'), '', 'a message on its way has nothing to fix');
assert.equal(fixOf('off', OFF, 'delivered'), '');

// The sheet: a stub dialog whose body keeps its markup; clicks reach its handler.
function stubBody() {
    let markup = '';
    let cache = {};
    const body = {
        listeners: {},
        get innerHTML() { return markup; },
        set innerHTML(v) { markup = v; cache = {}; },
        contains: () => false,
        addEventListener(type, fn) { body.listeners[type] = fn; },
        querySelector(sel) {
            if (cache[sel]) return cache[sel];
            const attr = /^\[([\w-]+)(?:="([^"]+)")?\]$/.exec(sel);
            const pattern = attr ? (attr[2] ? attr[1] + '="' + attr[2] + '"' : attr[1]) : sel === '#dd-facts' ? 'id="dd-facts"' : null;
            const at = pattern ? markup.indexOf(pattern) : -1;
            if (at === -1) return null;
            const open = markup.lastIndexOf('<', at);
            const tag = markup.slice(open, markup.indexOf('>', at) + 1);
            const attrs = {};
            tag.replace(/([\w-]+)(?:="([^"]*)")?/g, (_, k, v) => { attrs[k] = v === undefined ? '' : v; });
            const el = {
                attrs, hidden: 'hidden' in attrs, textContent: '',
                getAttribute: k => (k in attrs ? attrs[k] : null), setAttribute(k, v) { attrs[k] = String(v); },
                addEventListener() {}, closest: s => (/data-dd/.test(s) && 'data-dd' in attrs ? el : null)
            };
            return (cache[sel] = el);
        }
    };
    return body;
}
let dialogs = [];
RS.kit.dialog = opts => {
    const body = stubBody();
    body.innerHTML = opts.body;
    let open = true;
    const handle = { opts, body, dialog: { attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); } }, isOpen: () => open,
        close(value) { if (!open) return; open = false; if (opts.onClose) opts.onClose(value); } };
    dialogs.push(handle);
    return handle;
};
const click = (h, key) => h.body.listeners.click({ target: h.body.querySelector('[data-dd="' + key + '"]') });
const wait = async () => { await new Promise(r => setTimeout(r, 140)); await flush(); };

(async () => {
    // Opens on the row's words, then the host's read; the mark gets focus back on close.
    RS.netStatusModel = () => OFF;
    reply = () => Promise.resolve({ state: 'waiting', method: 'direct', attempts: 3, gives_up_at: at(9, 40, 1), route: {}, network: { can_send: false, reason: 'off' } });
    const mark = { focused: 0, isConnected: true, classList: { contains: c => c === 'msg-mark' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { this.focused++; } };
    const message = msg();
    const h = DD.open(message, { returnFocus: mark });
    assert.equal(h.opts.title, 'Delivery details');
    assert.equal(h.opts.className, 'delivery-details');
    assert.equal(h.dialog.attrs['aria-describedby'], 'dd-line');
    await flush();
    assert.deepEqual(calls.filter(c => c[0] === 'api_message_delivery'), [['api_message_delivery', { msgId: ID }]], 'the host’s delivery read');
    assert(h.body.innerHTML.includes('Sends as soon as a connection is up'));
    assert(DD.isOpen());
    // Details opens and stays open through a redraw.
    click(h, 'details');
    assert.equal(h.body.querySelector('[data-dd="details"]').getAttribute('aria-expanded'), 'true');
    assert.equal(h.body.querySelector('#dd-facts').hidden, false);
    // Live: the network comes back, the message sends; the change is announced politely.
    RS.netStatusModel = () => ONLINE;
    reply = () => Promise.resolve({ state: 'delivered', method: 'direct', attempts: 3, delivered_at: at(9, 43), rtt_ms: 800, route: { kind: 'tcp', interface_name: 'Ruby', hops: 2 }, network: { can_send: true } });
    listeners.lxmf_step({ msg_id: 'cd'.repeat(32), step: 'delivered' });
    await wait();
    assert.equal(calls.filter(c => c[0] === 'api_message_delivery').length, 1, 'another message’s step reads nothing');
    listeners.network_status(status({ connected: true }));
    listeners.lxmf_step({ msg_id: ID, step: 'delivered' });
    await wait();
    assert.equal(calls.filter(c => c[0] === 'api_message_delivery').length, 2, 'one read for a burst of changes');
    assert(h.body.innerHTML.includes('Their device confirmed it.'), 'no conversation header: their device');
    assert(!h.body.innerHTML.includes('dd-fix') && !h.body.innerHTML.includes('dd-details'), 'the notice and the fold leave');
    const live = h.dialog.children[0];
    assert.deepEqual(plain([live.className, live.attrs.role, live.attrs['aria-live'], live.textContent]), ['ui-sr', 'status', 'polite', 'Delivered'],
        'the change is announced politely, from outside the redrawn body');
    // Open in Ratspeak Core: Activity at this message.
    click(h, 'activity');
    assert.deepEqual(plain(calls.filter(c => c[0] === 'route').pop()), ['route', { route: 'message_activity', arg: ID }]);
    h.close(null);
    assert.equal(mark.focused, 1, 'focus returns to the mark');
    assert.equal(mark.attrs['aria-expanded'], 'false');
    assert(!DD.isOpen());

    // An older host without the read: the row's own words, and nothing breaks.
    reply = () => Promise.reject(Object.assign(new Error('unknown command'), { code: 'unknown_command' }));
    RS.netStatusModel = () => NOTCONN;
    const old = DD.open(msg({ state: 'failed' }), {});
    await flush();
    assert(old.body.innerHTML.includes('Ratspeak stopped trying.'));
    assert(old.body.innerHTML.includes('<b>You’re not connected yet.</b>'));
    click(old, 'connect');
    assert.deepEqual(plain(calls.filter(c => c[0] === 'route').pop()), ['route', { route: 'connections_new', arg: 'tcp' }]);
    old.close(null);

    // Without the shell's store, the sheet reads the status itself.
    delete RS.netStatusModel;
    const before = calls.length;
    DD.open(msg({ state: 'waiting' }), {});
    await flush();
    assert(calls.slice(before).some(c => c[0] === 'api_network_status'));
    console.log('delivery details checks passed');
})().catch(err => { console.error(err); process.exit(1); });
