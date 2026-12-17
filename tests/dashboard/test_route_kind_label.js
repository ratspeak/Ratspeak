#!/usr/bin/env node
'use strict';

// The contact sheet, the peer sheet and conversation info show hops on their
// own row; their Route row names only the kind of path, so "1 hop" never
// appears twice.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
var details = fs.readFileSync(path.join(js, 'peer_details.js'), 'utf8');
var context = {};
for (var fn of ['_peerIsRelayed', 'peerRouteText', 'personRouteText']) {
    var start = details.indexOf('function ' + fn + '(');
    assert(start >= 0, fn);
    vm.runInNewContext(details.slice(start, details.indexOf('\n}', start) + 2), context);
}
for (var label of [context.peerRouteText, context.personRouteText]) {
    assert.strictEqual(label(null), 'No current path');
    assert.strictEqual(label({ in_path: true, hops: 1 }), 'Direct');
    assert.strictEqual(label({ in_path: true, hops: 3 }), 'Relayed · 3 hops');
    assert.strictEqual(label({ in_path: true, via: 'other' }), 'Relayed');
    assert.strictEqual(label({ in_path: true, via: 'self', hash: 'self' }), 'Direct');
}
// The person sheet (Peers, Contacts) and conversation About share these rows.
assert(details.slice(details.indexOf('function personFactsHtml(')).split('\n}')[0].includes('personRouteText('));
for (var view of ['peers.js', 'contacts.js', 'lxmf.js']) {
    assert(fs.readFileSync(path.join(js, view), 'utf8').includes(view === 'lxmf.js' ? 'peerDetailsHtml(' : 'personDetailHtml('), view);
}
console.log('shared peer route labels passed');
