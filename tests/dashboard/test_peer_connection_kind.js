#!/usr/bin/env node
// A peer's connection kind (Peers rows, the person sheet, the signal line) comes from Ratspeak
// Network's `network_status.interface_types`, keyed by the interface name a path carries; a
// spawned interface (a hosted server's client, a Local Network peer) takes its listener's type.
// Before a status names the types, the name still stands in.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const details = fs.readFileSync(path.join(js, 'peer_details.js'), 'utf8');
const netStatus = fs.readFileSync(path.join(js, 'net_status.js'), 'utf8');
const peers = fs.readFileSync(path.join(js, 'peers.js'), 'utf8');

function slice(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
function decl(source, name) {
    const start = source.indexOf('var ' + name + ' = ');
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('};', start) + 2);
}

let status = null;
const context = { window: {}, RS: { netShell: { status: () => status } } };
context.window.RS = context.RS;
vm.createContext(context);
vm.runInContext([
    decl(details, 'PERSON_CONNECTION_KINDS'), decl(details, 'PERSON_INTERFACE_TYPE_KINDS'),
    slice(details, '_personInterfaceTypes'), slice(details, 'personConnectionKind'),
    slice(details, '_personSavedConnectionKind'), slice(details, 'personConnectionName'),
    slice(details, 'personRowTrail')
].join('\n'), context);
const kind = name => context.personConnectionKind(name);

// Before any status: the name stands in.
assert.equal(kind('RNode 2.4'), 'Radio');
assert.equal(kind('BLE Peer 3F'), 'Bluetooth');
assert.equal(kind('Valley Commons'), '', 'a name says nothing');
assert.equal(context.personConnectionName('BLE Peer 3F'), 'Bluetooth Peer');

// A status from an older host, without the types: the same, plus its ways.
status = { ways: [{ kind: 'lora', items: [{ name: 'Valley Commons' }] }] };
assert.equal(kind('Valley Commons'), 'Radio');

// The types decide, and override a misleading name.
status = { ways: [], interface_types: {
    'Valley Commons': 'tcp_server', 'Valley Commons Client 10.0.0.4': 'tcp_server', 'Ruby': 'tcp_client',
    'Backbone 1': 'backbone_client', 'Home Wi-Fi': 'auto', 'Home Wi-Fi Peer fe80::1': 'auto',
    'rnode-ish server': 'backbone_server', 'Kitchen radio': 'rnode', 'Peers nearby': 'ble_peer'
} };
const cases = [
    ['Valley Commons Client 10.0.0.4', 'Internet', 'a hosted server\'s client takes its listener\'s type'],
    ['Ruby', 'Internet'], ['Backbone 1', 'Internet'], ['rnode-ish server', 'Internet', 'the type beats the name'],
    ['Home Wi-Fi Peer fe80::1', 'Local', 'a Local Network peer'], ['Kitchen radio', 'Radio'], ['Peers nearby', 'Bluetooth']
];
for (const [name, want, why] of cases) assert.equal(kind(name), want, why || name);
assert.equal(kind('RNode 2.4'), '', 'once the types are known, an unnamed interface is not guessed');
assert.equal(context.personConnectionName('Peers nearby'), 'Bluetooth Peer');
assert.equal(context.personConnectionName('BLE Peer 3F'), 'BLE Peer 3F', 'not a Bluetooth Peer by its type');
assert.equal(context.personRowTrail({ iface_is_live: true, iface: 'Kitchen radio' }), 'Radio');
assert.equal(context.personRowTrail({ iface_is_live: false, iface: 'Kitchen radio' }), '');

// A status that changes the types redraws the rows.
assert.match(netStatus, /var types = JSON\.stringify\(status\.interface_types \|\| null\);\n\s*if \(types !== state\.types\) \{\n\s*state\.types = types;\n\s*if \(typeof peersConnectionKindsChanged === 'function'\) peersConnectionKindsChanged\(\);/);
assert.match(slice(peers, 'peersConnectionKindsChanged'), /scheduleRenderPeersList\(\);/);

console.log('test_peer_connection_kind: ok');
