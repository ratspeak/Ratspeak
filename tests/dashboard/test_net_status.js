#!/usr/bin/env node
// RS.kit.netStatus over the design frames' fixture:
// Sam Rivera; Internet (Ruby and Sam's server), Bluetooth Peer (Marisol Vega, 30 min, 22 min
// left), Local Network (Home Wi-Fi, 3 peers), Radio (RNode, 76%); 48 peers; announced 5 min ago.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'ui_kit.js'), 'utf8');
const context = {
    window: { matchMedia: () => ({ matches: false }), innerWidth: 1280, innerHeight: 800 },
    document: { readyState: 'loading', addEventListener() {}, body: null, querySelectorAll: () => [] },
    MutationObserver: function() { this.observe = () => {}; },
    Intl, Date, Math, console
};
context.window.window = context.window;
vm.createContext(context);
vm.runInContext(source + '\nthis.RS = window.RS; this.identityAvatar = identityAvatar;', context);
const NS = context.RS.kit.netStatus;

const NOW = Date.UTC(2026, 10, 18, 17, 41);
const now = NOW / 1000;
function item(name, state, extra) { return Object.assign({ id: name, iface_type: 'TCPClientInterface', name, state }, extra || {}); }
function status(over) {
    return Object.assign({
        connected: true, reach_count: 48, last_announce_at: now - 300, paused_all: false, paused_count: 0,
        ways: [
            { kind: 'tcp', items: [item('Ruby', 'up', { public_server_id: 'ratspeak-ruby' }), item('Sam’s server', 'up')] },
            { kind: 'local', items: [item('Home Wi-Fi', 'up', { iface_type: 'AutoInterface', peers: 3 })] },
            { kind: 'lora', items: [item('RNode', 'up', { iface_type: 'RNodeInterface', battery: { percent: 76, state: 'discharging' } })] }
        ],
        ble: { available: true, on: true, paused: false, state: 'on', permission: 'granted', expires_at: now + 22 * 60, duration: 1800, peer_count: 1, peers: ['Marisol Vega'] }
    }, over || {});
}
const model = (s, ctx) => NS.model(s, Object.assign({ now: NOW }, ctx || {}));
const way = (m, kind) => m.ways.find(w => w.kind === kind);
const desc = w => [w.t, w.st].filter(Boolean).join(' · ');

// Online.
let m = model(status());
assert.deepEqual(JSON.parse(JSON.stringify(NS.summary(m))), {
    key: 'online', word: 'Online', tone: 'online', title: 'Online',
    line: 'Reaching 48 peers through 5 connections', footnote: 'Announced 5 minutes ago'
});
assert.deepEqual(Array.from(m.ways, w => w.kind), ['tcp', 'ble', 'local', 'lora'], 'desktop order, every way that exists');
assert.equal(desc(way(m, 'tcp')), 'Ruby and Sam’s server', 'names only while every connection is up');
assert.equal(desc(way(m, 'ble')), 'Marisol Vega · 22 min left');
assert.equal(desc(way(m, 'local')), 'Home Wi-Fi · 3 peers');
assert.equal(desc(way(m, 'lora')), 'RNode');
assert.equal(way(m, 'lora').batt, 76);
assert.equal(way(m, 'ble').stay.label, '30 min');
assert.deepEqual([way(m, 'tcp').short, way(m, 'ble').short, way(m, 'local').short, way(m, 'lora').short],
    ['2 servers', '1 peer · 22 min', '3 peers', 'RNode · 76%'], 'Quick controls short forms');
let html = NS.render(m, { form: 'panel', who: { name: 'Sam Rivera', status: 'Home all weekend', hash: 'ab'.repeat(16) } });
assert.match(html, /data-ns-act="pause"/);
assert.match(html, /data-ns-act="announce"(?![^>]*disabled)/, 'Announce works online');
assert.match(html, /Open Ratspeak Core/);
assert.match(html, /shell-reach-ring/, 'the You row wears the ring');
assert.match(html, /aria-checked="true"[^>]*>30 min/, 'Stay on for marks the chosen time');
assert.equal(NS.render(m, { form: 'inline' }).includes('ui-netstatus-handoff'), false, 'Settings carries its own pointer row');
const quick = NS.render(m, { form: 'quick' });
assert.equal((quick.match(/class="ui-qtile"/g) || []).length, 4);
assert.equal((quick.match(/aria-checked="true"/g) || []).length, 4, 'trying tiles are checked');

// Bluetooth only.
m = model(status({ reach_count: 3, last_announce_at: now - 120, ways: [
    { kind: 'tcp', items: [item('Ruby', 'off'), item('Sam’s server', 'off')] },
    { kind: 'local', items: [item('Home Wi-Fi', 'off', { iface_type: 'AutoInterface' })] },
    { kind: 'lora', items: [item('RNode', 'off', { iface_type: 'RNodeInterface' })] }
] }));
assert.equal(m.key, 'bt');
assert.equal(m.word, 'Bluetooth · 22 min', 'the trigger carries the time');
assert.equal(m.title, 'Bluetooth only');
assert.equal(m.line, 'Reaching 3 peers nearby', '§13: the time lives in the row and the trigger');
assert.equal(desc(way(m, 'tcp')), 'Off');
assert.equal(way(m, 'tcp').short, 'Off');
assert.equal(NS.model(Object.assign(status(), { ble: Object.assign(status().ble, { duration: 0, expires_at: null }), ways: m.status.ways, reach_count: 3 }), { now: NOW }).word,
    'Bluetooth only', 'Always: Bluetooth only');

// Connecting: two or more with a state read as a count; only "Connecting…" takes the amber.
m = model(status({ last_announce_at: null, ways: [
    { kind: 'tcp', items: [item('Ruby', 'pending'), item('Sam’s server', 'pending')] },
    { kind: 'local', items: [item('Home Wi-Fi', 'pending', { iface_type: 'AutoInterface' })] },
    { kind: 'lora', items: [item('RNode', 'pending', { iface_type: 'RNodeInterface' })] }
], ble: Object.assign(status().ble, { peer_count: 0, peers: [] }) }));
assert.equal(m.key, 'connecting');
assert.equal(m.word, 'Connecting…');
assert.equal(m.foot, 'Not announced yet');
assert.equal(desc(way(m, 'tcp')), '2 servers · Connecting…');
assert.equal(way(m, 'tcp').stTone, 'warning');
assert.equal(desc(way(m, 'lora')), 'RNode · Connecting…', 'one connection keeps its name');
html = NS.render(m, {});
assert.match(html, /id="ns-tcp-d" title="Ruby and Sam’s server · Connecting…"><span class="ui-netstatus-desc-shown" aria-hidden="true">/,
    'the names stay in the tooltip');
assert.match(html, /<span class="ui-sr">Ruby and Sam’s server · Connecting…<\/span><\/span>/, 'and in the description the switch reads');
assert.match(html, /data-ns-way="tcp" aria-labelledby="ns-tcp-l" aria-describedby="ns-tcp-d"/);
assert.match(html, /id="ns-lora-d"><span class="t">RNode<\/span>/, 'nothing hidden when the row shows it all');
assert.match(NS.render(m, { form: 'quick' }), /<span class="ui-sr" id="ns-qt-tcp-d">Ruby and Sam’s server, Connecting…<\/span>/,
    'a tile names them too');
assert.equal(desc(way(m, 'ble')), 'Looking nearby… · 22 min left');
assert.equal(desc(way(m, 'local')), 'Looking for peers…');
assert.match(NS.render(m, {}), /data-ns-act="announce" disabled title="Connect first"/);

// Paused: switches stay on, descriptions read Paused, Resume all is primary.
m = model(status({ paused_all: true, paused_count: 5, ways: [
    { kind: 'tcp', items: [item('Ruby', 'paused'), item('Sam’s server', 'paused')] },
    { kind: 'local', items: [item('Home Wi-Fi', 'paused', { iface_type: 'AutoInterface' })] },
    { kind: 'lora', items: [item('RNode', 'paused', { iface_type: 'RNodeInterface' })] }
], ble: Object.assign(status().ble, { paused: true }) }));
assert.equal(m.key, 'paused');
assert.equal(m.tone, 'muted', 'a deliberate state stays grey');
assert.equal(m.line, '5 connections paused. Messages wait until you resume.');
assert.ok(m.ways.every(w => w.on && w.st === 'Paused'));
assert.equal(desc(way(m, 'tcp')), '2 servers · Paused');
html = NS.render(m, {});
assert.match(html, /ui-btn--primary" data-ns-act="resume"/);
assert.match(html, /data-ns-act="announce" disabled title="Resume to announce"/);
assert.ok(!/data-ns-stay/.test(NS.render(m, { form: 'quick' })), '§14.8: Stay on for hides while paused');
const pausedTile = NS.render(m, { form: 'quick' }).match(/<button[^>]*data-ns-tile="tcp"[^>]*>/)[0];
assert.match(pausedTile, /aria-checked="false"/, 'a paused tile is not trying');
assert.match(pausedTile, /is-paused/);

// Stay on for shows only while Bluetooth Peer is up or starting, in both forms.
for (const ble of [{ paused: true }, { state: 'bluetooth_off', peer_count: 0 }]) {
    m = model(status({ ble: Object.assign({}, status().ble, ble) }));
    assert.equal(way(m, 'ble').stay, null, JSON.stringify(ble));
    assert.ok(!/data-ns-stay/.test(NS.render(m, {})) && !/data-ns-stay/.test(NS.render(m, { form: 'quick' })), JSON.stringify(ble));
}
m = model(status({ ble: Object.assign({}, status().ble, { peer_count: 0, peers: [] }) }));
assert.ok(/data-ns-stay/.test(NS.render(m, {})) && /data-ns-stay-menu/.test(NS.render(m, { form: 'quick' })), 'starting keeps it');

// Offline with trouble: red; failures in the danger ink, conditions in amber.
m = model(status({ ways: [
    { kind: 'tcp', items: [item('Ruby', 'pending', { trouble_code: 'refused' }), item('Sam’s server', 'pending', { trouble_code: 'timed_out' })] },
    { kind: 'local', items: [item('Home Wi-Fi', 'pending', { iface_type: 'AutoInterface', trouble_code: 'multicast' })] },
    { kind: 'lora', items: [item('RNode', 'pending', { iface_type: 'RNodeInterface', trouble_code: 'usb' })] }
], ble: Object.assign(status().ble, { state: 'bluetooth_off', peer_count: 0 }) }));
assert.equal(m.key, 'trouble');
assert.equal(m.tone, 'error');
assert.equal(desc(way(m, 'tcp')), 'Couldn’t reach the server', 'trouble: the reason alone');
assert.equal(way(m, 'tcp').stTone, 'trouble');
assert.match(NS.render(m, {}), /id="ns-tcp-d" title="Ruby and Sam’s server · Couldn’t reach the server">/);
assert.equal(desc(way(m, 'ble')), 'Bluetooth is off');
assert.equal(way(m, 'ble').stTone, 'warning');
assert.equal(desc(way(m, 'local')), 'Multicast unavailable');
assert.equal(way(m, 'local').stTone, 'warning');
assert.equal(desc(way(m, 'lora')), 'Waiting for USB');
assert.deepEqual([way(m, 'tcp').short, way(m, 'ble').short, way(m, 'local').short, way(m, 'lora').short],
    ['Can’t connect', 'Bluetooth is off', 'Unavailable', 'Waiting for USB']);
assert.match(NS.render(m, { form: 'quick' }), /data-ns-tile="tcp" aria-checked="true"/, 'a tile in trouble is still trying');

// Local Network starting is looking, not trouble; a start that failed says how to retry, and a
// phone off Wi-Fi says what it waits for. Tapping any of them is the switch: it turns it off.
const local = (extra) => way(model(status({ ways: [{ kind: 'local', items: [item('Local Network', 'pending', Object.assign({ iface_type: 'auto' }, extra))] }] })), 'local');
assert.deepEqual([local({}).state, local({}).short], ['pending', 'Looking…']);
assert.deepEqual([local({ trouble_code: 'start' }).st, local({ trouble_code: 'start' }).short, local({ trouble_code: 'start' }).stTone],
    ['Couldn’t start. Turn it off and on to try again.', 'Can’t start', 'trouble']);
assert.deepEqual([local({ trouble_code: 'wifi' }).st, local({ trouble_code: 'wifi' }).short, local({ trouble_code: 'wifi' }).stTone],
    ['Waiting for Wi-Fi', 'Needs Wi-Fi', 'warning']);
m = model(status({ ways: [{ kind: 'local', items: [item('Local Network', 'pending', { iface_type: 'auto', trouble_code: 'start' })] }] }));
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('local', false, m))), [['disable_auto_interface', { name: 'Local Network' }]]);

// Only Bluetooth Peer on, nobody found yet (seen on an iPhone): it is looking, not "starting". A server
// still connecting beside it is.
const btLooking = (extra) => model(status(Object.assign({ ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }],
    ble: Object.assign({}, status().ble, { peer_count: 0, peers: [] }) }, extra || {})));
m = btLooking();
assert.deepEqual([m.key, m.tone, m.word, m.line], ['looking', 'warning', 'Looking nearby…', 'Bluetooth Peer is looking for people nearby.']);
assert.equal(m.acts.announceDisabled, 'Nobody nearby yet');
m = btLooking({ ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }, { kind: 'local', items: [item('Local Network', 'up', { iface_type: 'auto', peers: 0 })] }] });
assert.deepEqual([m.key, m.line], ['looking', 'Looking for people nearby and on this network.']);
m = btLooking({ ways: [{ kind: 'tcp', items: [item('Ruby', 'pending')] }] });
assert.deepEqual([m.key, m.word, m.line], ['connecting', 'Connecting…', 'Your connections are starting.']);

// Bluetooth Peer waiting for a permission only Ratspeak Core holds: its tile hands off there, which asks,
// instead of switching it off. Any other tile in trouble is still the switch.
function tap(m, kind) {
    const listeners = {}, opened = [], sent = [];
    const root = { addEventListener: (type, f) => { listeners[type] = f; } };
    NS.bind(root, { model: () => m, invoke: (name, args) => { sent.push([name, args]); return Promise.resolve(); },
        open: (route, arg) => opened.push([route, arg]), toast() {} });
    const tile = { disabled: false, getAttribute: () => kind };
    const target = { closest: sel => (sel === '[data-ns-tile]' ? tile : null) };
    listeners.click({ target });
    return { opened, sent };
}
m = model(status({ ble: Object.assign({}, status().ble, { permission: 'needed', state: 'permission_needed', peer_count: 0 }) }));
assert.deepEqual([way(m, 'ble').code, way(m, 'ble').short, way(m, 'ble').st],
    ['permission', 'Needs permission', 'Needs Bluetooth permission. Tap to allow it in Ratspeak Core.']);
let tapped = tap(m, 'ble');
assert.deepEqual(JSON.parse(JSON.stringify(tapped.opened)), [['connections_new', 'ble']]);
assert.deepEqual(tapped.sent, [], 'nothing switched off');
m = model(status({ ble: Object.assign({}, status().ble, { state: 'bluetooth_off', peer_count: 0 }) }));
const offTap = tap(m, 'ble');
assert.deepEqual(offTap.opened, []);
setImmediate(() => assert.deepEqual(JSON.parse(JSON.stringify(offTap.sent)), [['disable_ble_peer_interface', {}]]));

// Seen on a Pixel: Bluetooth Peer alone, waiting for its permission, read "Offline" above a tile saying
// it needed permission. The summary says what the tile says, as the host reports it (a pending item with
// the trouble); with Local Network looking or a server connecting beside it, they are what is happening.
const blePermission = { ble: Object.assign({}, status().ble, { permission: 'needed', state: 'permission_needed', peer_count: 0, peers: [] }) };
const blockedBle = { kind: 'ble', items: [item('Bluetooth Peer', 'pending', { iface_type: 'ble_peer', trouble_code: 'permission' })] };
m = model(status(Object.assign({ ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }, blockedBle] }, blePermission)));
assert.deepEqual([m.key, m.tone, m.word, m.line, m.acts.announceDisabled],
    ['permission', 'warning', 'Needs permission', 'Bluetooth Peer needs permission to find people nearby.', 'Needs permission']);
assert.equal(way(m, 'ble').short, 'Needs permission', 'the tile and the summary agree');
assert.doesNotMatch(NS.render(m, { form: 'quick' }), /Offline|Connecting…|Looking nearby…/);
m = model(status(Object.assign({ ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }, blockedBle,
    { kind: 'local', items: [item('Local Network', 'pending', { iface_type: 'auto', peers: 0 })] }] }, blePermission)));
assert.deepEqual([m.key, m.line], ['looking', 'Local Network is looking for devices on this network.']);
m = model(status(Object.assign({ ways: [{ kind: 'tcp', items: [item('Ruby', 'pending')] }, blockedBle] }, blePermission)));
assert.equal(m.key, 'connecting');
m = model(status(Object.assign({ ways: [{ kind: 'tcp', items: [item('Ruby', 'off')] }, blockedBle] },
    { ble: Object.assign({}, blePermission.ble, { state: 'bluetooth_off' }) })));
assert.equal(m.key, 'trouble', 'Bluetooth off is not a permission');

// Some up: the count of connected; every radio up: their names.
m = model(status({ ways: [
    { kind: 'tcp', items: [item('Ruby', 'up'), item('Sam’s server', 'pending')] },
    { kind: 'lora', items: [item('RNode', 'up', { iface_type: 'RNodeInterface' }), item('T-Echo', 'up', { iface_type: 'RNodeInterface' })] }
] }));
assert.equal(desc(way(m, 'tcp')), '1 of 2 connected');
assert.match(NS.render(m, {}), /title="Ruby and Sam’s server · 1 of 2 connected"/);
assert.equal(desc(way(m, 'lora')), 'RNode and T-Echo');
m = model(status({ ways: [{ kind: 'lora', items: [item('RNode', 'paused', { iface_type: 'RNodeInterface' }), item('T-Echo', 'paused', { iface_type: 'RNodeInterface' })] }] }));
assert.equal(desc(way(m, 'lora')), '2 radios · Paused');

// Offline because everything is off: grey, no actions row.
m = model(status({ ways: [
    { kind: 'tcp', items: [item('Ruby', 'off'), item('Sam’s server', 'off')] },
    { kind: 'local', items: [item('Home Wi-Fi', 'off', { iface_type: 'AutoInterface' })] },
    { kind: 'lora', items: [item('RNode', 'off', { iface_type: 'RNodeInterface' })] }
], ble: Object.assign(status().ble, { on: false, peer_count: 0 }) }));
assert.equal(m.key, 'alloff');
assert.equal(m.tone, 'muted');
assert.equal(NS.render(m, {}).includes('ui-netstatus-acts'), false);

// Not connected: the empty state hands off; Nearby keeps the built-in ways; no pinned handoff row.
m = model(status({ ways: [{ kind: 'local', items: [] }], ble: Object.assign(status().ble, { on: false, peer_count: 0 }) }));
assert.equal(m.key, 'notconn');
html = NS.render(m, {});
assert.match(html, /<p class="ui-empty-title" data-ns-title tabindex="-1">Connect to start messaging<\/p>/, '§15.1-7: opening focuses the title, not the panel');
assert.match(html, /data-ns-open="connections_new" data-ns-arg="tcp"/);
assert.match(html, /Nearby/);
assert.equal(html.includes('ui-netstatus-handoff'), false);

// Network is off (no gate covers it): one way out.
m = model(null, { absent: true });
assert.equal(m.word, 'Network is off');
assert.equal(m.tone, 'error');
assert.match(NS.render(m, {}), /<p class="ui-empty-title" data-ns-title tabindex="-1">Ratspeak Core isn’t running/);

// Ratspeak Core is off (the offline host, API 1.1): a grey ring, one line and the banner's action, nothing to switch.
m = model({ core: 'off', ways: [], ble: {}, local: {} }, { coreOffAction: { label: 'Turn on', route: 'core_on' } });
assert.equal(m.key, 'coreoff');
assert.equal(m.tone, 'muted', 'the ring is grey');
assert.equal(m.word, 'Ratspeak Core is off');
assert.equal(NS.summary(m).title, 'Ratspeak Core is off');
for (const form of ['panel', 'quick']) {
    html = NS.render(m, { form, who: { name: 'Sam Rivera', hash: 'ab'.repeat(16) } });
    assert.match(html, /data-ns-open="core_on"[^>]*>.*<span>Turn on<\/span>/, form + ': the banner\'s action');
    assert.doesNotMatch(html, /data-ns-way|data-ns-tile|data-ns-act|ui-switch|ui-qtiles/, form + ': no tiles or switches');
}
assert.match(NS.render(m, { form: 'panel' }), /<p class="ui-empty-title" data-ns-title tabindex="-1">Ratspeak Core is off<\/p>/);
assert.match(NS.quickHead(m), /<span data-ns-title-text>Ratspeak Core is off<\/span><\/h2><p class="ui-netstatus-qline" id="ns-qline" data-ns-line><\/p>/, 'one line in Quick controls');
assert.equal(NS.render(m, { form: 'fix' }), '<div class="ui-netstatus ui-netstatus--fix" data-reach="coreoff"></div>', 'the connection rows say nothing');
// iPhone: only Ratspeak Core starts its VPN; without an action the window opens it.
assert.match(NS.render(model({ core: 'off' }), { form: 'quick' }), /data-ns-open="app"[^>]*>.*<span>Open Ratspeak Core<\/span>/);
assert.equal(model(status({ core: 'off' })).ways.length, 0, 'a stray way is not drawn');

// Reconnecting: last known, everything disabled.
m = model(status(), { reconnecting: true });
assert.equal(m.word, 'Reconnecting…');
assert.match(NS.render(m, {}), /data-ns-way="tcp"[^>]* disabled/);

// The controls run exactly these commands, and never Local Network options or a hosted server.
m = model(status({ ways: [
    { kind: 'tcp', items: [item('Ruby', 'off'), item('Sam’s server', 'paused')] },
    { kind: 'local', items: [] },
    { kind: 'lora', items: [item('RNode', 'up', { iface_type: 'RNodeInterface' })] }
] }));
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('tcp', true, m))), [
    ['resume_interface', { args: { name: 'Ruby', iface_type: 'TCPClientInterface' } }],
    ['resume_interface', { args: { name: 'Sam’s server', iface_type: 'TCPClientInterface' } }]
]);
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('lora', false, m))), [
    ['pause_interface', { args: { name: 'RNode', iface_type: 'RNodeInterface', off: true } }]
]);
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('local', true, m))), [['enable_auto_interface', {}]], 'Local Network turns on with defaults');
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('ble', true, m))), [['enable_ble_peer_interface', { args: { duration: 1800 } }]]);
assert.deepEqual(JSON.parse(JSON.stringify(NS.commands('ble', false, m))), [['disable_ble_peer_interface', {}]]);

console.log('Network status component tests passed');
