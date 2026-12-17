#!/usr/bin/env node
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var jsRoot = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
function read(name) {
    return fs.readFileSync(path.join(jsRoot, name), 'utf8');
}
function functionSource(source, name) {
    var start = source.indexOf('function ' + name + '(');
    assert.notStrictEqual(start, -1, name + ' must exist');
    var brace = source.indexOf('{', start);
    var depth = 0;
    for (var index = brace; index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}') {
            depth--;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error('unterminated function ' + name);
}

var source = read('peer_details.js');
var stateSource = read('state.js');
var lxmfSource = read('lxmf.js');

var stored = {};
var clickHandler = null;
var detailBoxes = [];
var copied = [];
var toasts = [];
var invoked = [];
var voice = { available: true, label: 'Call' };
var context = {
    console: console,
    Date: Date,
    Promise: Promise,
    _use12Hour: true,
    localStorage: {
        getItem: function(key) { return Object.prototype.hasOwnProperty.call(stored, key) ? stored[key] : null; },
        setItem: function(key, value) { stored[key] = String(value); }
    },
    document: {
        addEventListener: function(type, handler) { if (type === 'click') clickHandler = handler; },
        querySelectorAll: function() { return detailBoxes; },
        getElementById: function() { return null; }
    },
    RS: {
        copyText: function(value) { copied.push(value); return Promise.resolve(true); },
        invokeOrToast: function(name, args) { invoked.push({ name: name, args: args }); return Promise.resolve(null); }
    },
    showCopyConfirmationToast: function(noun) { toasts.push(noun + ' copied'); },
    voiceActionButtonHtml: function(id) {
        return voice.available ? '<button id="' + id + '"><span>' + voice.label + '</span></button>' : '';
    }
};
vm.createContext(context);
['escapeHtml', 'shortHash', '_formatClockMinute', 'formatLastHeard'].forEach(function(name) {
    vm.runInContext(functionSource(stateSource, name), context);
});
vm.runInContext(source, context, { filename: 'peer_details.js' });
assert.strictEqual(typeof clickHandler, 'function', 'copy and Details share one delegated click listener');

function labels(html) {
    return (html.match(/<span class="about-row-label">[^<]+/g) || []).map(function(m) {
        return m.replace('<span class="about-row-label">', '');
    });
}
function rowValue(html, label) {
    var start = html.indexOf('<span class="about-row-label">' + label + '</span>');
    assert.notStrictEqual(start, -1, label + ' row must exist');
    var end = html.indexOf('</div>', start);
    return html.slice(start, end);
}

var now = Date.now() / 1000;
var LXMF = 'ea42d51e624133cdb3787d4c7806524d';
var IDENTITY = '5c0e9a7b31f84d26a1b7c93e08d4f6a2';
var RELAY = 'd5b39297a04c41e8b6f20c5e7a91d1d2';
var relayed = {
    hash: LXMF, route_hash: LXMF, identity_hash: IDENTITY, status: 'reachable', activity_label: 'Last heard recently',
    in_path: true, hops: 2, via: RELAY, iface: 'Ruby', iface_is_live: true, path_updated: now - 12 * 60,
    last_seen: now - 12 * 60, first_seen: now - 3 * 86400
};

// Technical rows: who, how it reaches you, when.
var rows = context.peerDetailRowsHtml(relayed, { trust: 'trusted' });
assert.deepStrictEqual(labels(rows), [
    'Identity hash', 'Route', 'Relayed by', 'Connection', 'Path updated', 'Last heard', 'First heard', 'Trust'
]);
assert(rowValue(rows, 'Identity hash').includes('>' + IDENTITY + '<'), 'the identity hash is shown in full');
assert(rowValue(rows, 'Identity hash').includes('aria-label="Copy identity hash"'));
assert(rowValue(rows, 'Route').includes('Relayed · 2 hops'));
var relayRow = rowValue(rows, 'Relayed by');
assert(relayRow.includes('>d5b39297…d1d2<'), 'the relay ID is shortened on screen');
assert(relayRow.includes('data-peer-copy="' + RELAY + '"'), 'the relay button copies the full ID');
assert(relayRow.includes('aria-label="Copy relay ID"'));
assert(!relayRow.includes('<a '), 'a relay is not a peer and links nowhere');
assert(rowValue(rows, 'Connection').includes('>Ruby<'));
assert(rowValue(rows, 'Path updated').includes('12 minutes ago'));
assert(rowValue(rows, 'Last heard').includes('12 minutes ago'));
assert(!/>Via<|Path age|Hops</.test(rows));

var direct = Object.assign({}, relayed, { hops: 1, via: LXMF, iface: 'ble_peer_1', iface_is_live: false });
var directRows = context.peerDetailRowsHtml(direct);
assert.deepStrictEqual(labels(directRows), [
    'Identity hash', 'Route', 'Connection', 'Path updated', 'Last heard', 'First heard'
]);
assert(rowValue(directRows, 'Route').includes('>Direct<'));
assert(rowValue(directRows, 'Connection').includes('>Bluetooth Peer · last known<'));

var unseen = { hash: LXMF, identity_hash: '', status: 'unreachable', in_path: false, last_seen: null, first_seen: null };
var unseenRows = context.peerDetailRowsHtml(unseen);
assert.deepStrictEqual(labels(unseenRows), ['Identity hash', 'Route', 'Last heard']);
assert(rowValue(unseenRows, 'Identity hash').includes('Not known yet'));
assert(rowValue(unseenRows, 'Route').includes('No current path'));
assert(rowValue(unseenRows, 'Last heard').includes('Not heard yet'));
assert.deepStrictEqual(labels(context.peerDetailRowsHtml(null)), ['Identity hash', 'Route', 'Last heard'],
    'a peer missing from the cache still renders the always-on rows');

// Identity header pieces.
assert(context.peerNameHtml('peers-detail-name', '').includes('peer-name-placeholder">Unnamed peer<'));
assert(!context.peerNameHtml('peers-detail-name', '<bdi>Ada</bdi>').includes('Unnamed peer'));
var address = context.peerAddressButtonHtml(LXMF);
assert(address.indexOf('<button class="peers-detail-hash"') === 0, 'the address is a semantic copy control');
assert(address.includes('aria-label="Copy LXMF address"') && !address.includes('identity hash'));
assert.strictEqual(address.split(LXMF).length - 1, 2, 'the address appears once on screen and once as the copy value');
// Presence: green when heard recently, red when never heard and no path, orange otherwise.
assert.strictEqual(context.peerPresenceTone(relayed), 'online');
assert.strictEqual(context.peerPresenceTone(Object.assign({}, relayed, { status: 'stale' })), 'away');
assert.strictEqual(context.peerPresenceTone(Object.assign({}, relayed, { status: 'offline' })), 'away');
assert.strictEqual(context.peerPresenceTone({ status: 'unreachable', last_seen: null, in_path: true }), 'away',
    'a peer with a path has been reachable');
assert.strictEqual(context.peerPresenceTone({ status: 'unreachable', last_seen: null, in_path: false }), 'never');
assert.strictEqual(context.peerPresenceTone(null), 'never');
var avatar = context.peerAvatarHtml('peers-detail-avatar', LXMF, 64, relayed);
assert(avatar.indexOf('<div class="peers-detail-avatar peer-avatar">') === 0);
assert(avatar.includes('peer-presence--online') && avatar.includes('aria-label="Last heard recently"'));
assert(context.peerAvatarHtml('about-hero-avatar', LXMF, 56, null).includes('aria-label="Not heard yet"'));

// Actions: a pair of buttons, then two rows, in every state.
function rowLabels(html) {
    return (html.match(/action-popover-item-label">[^<]+/g) || []).map(function(m) { return m.split('>')[1]; });
}
var unknownRows = context.peerActionRowsHtml(false);
var savedRows = context.peerActionRowsHtml(true);
assert.deepStrictEqual(rowLabels(unknownRows), ['Add to contacts', 'Block']);
assert.deepStrictEqual(rowLabels(savedRows), ['Remove from contacts', 'Block']);
[unknownRows, savedRows].forEach(function(html) {
    assert.strictEqual((html.match(/action-popover-item--danger/g) || []).length, 1);
    assert(html.lastIndexOf('action-popover-item--danger') > html.indexOf('action-popover-item-label'),
        'Block is the last row and the only red one');
});
var pair = context.peerActionPairHtml('entity-action-grid', 'x', LXMF);
assert.strictEqual((pair.match(/<button/g) || []).length, 2);
assert(pair.indexOf('id="x-call-btn"') < pair.indexOf('id="x-message-btn"'));
voice.label = 'Hang up';
assert(context.peerActionPairHtml('entity-action-grid', 'x', LXMF).includes('Hang up'));
voice.available = false;
var messageOnly = context.peerActionPairHtml('entity-action-grid', 'x', LXMF);
assert.strictEqual((messageOnly.match(/<button/g) || []).length, 1, 'Message stands alone when calls are unavailable');
['add_contact', 'remove_contact', 'block_contact'].forEach(function(action) {
    assert(!source.includes("RS.invoke('" + action + "'"), action + ' must go through RS.invokeOrToast');
    assert(source.includes("RS.invokeOrToast('" + action + "'"));
});

// Details: closed by default, one button, state remembered on this device.
var details = context.peerDetailsHtml('rows', relayed);
assert(details.includes('aria-controls="rows"') && details.includes('id="rows"'));
assert(details.includes('data-open="false"') && details.includes('aria-expanded="false"'));
assert(/class="peer-details-region"[^>]* inert>/.test(details), 'closed rows stay out of the tab order');
assert.strictEqual((details.match(/class="peer-details-toggle"/g) || []).length, 1);
assert(details.includes('<span>Details</span>'));

function fakeBox() {
    var box = { attrs: {}, toggle: { attrs: {} }, region: { inert: true } };
    box.setAttribute = function(name, value) { box.attrs[name] = String(value); };
    box.toggle.setAttribute = function(name, value) { box.toggle.attrs[name] = String(value); };
    box.querySelector = function(selector) {
        return selector === '.peer-details-toggle' ? box.toggle : box.region;
    };
    return box;
}
function click(match) {
    clickHandler({ target: { closest: function(selector) { return match(selector); } } });
}
detailBoxes = [fakeBox(), fakeBox()];
click(function(selector) { return selector === '.peer-details-toggle' ? {} : null; });
detailBoxes.forEach(function(box) {
    assert.strictEqual(box.attrs['data-open'], 'true');
    assert.strictEqual(box.toggle.attrs['aria-expanded'], 'true');
    assert.strictEqual(box.region.inert, false);
});
assert.strictEqual(stored['rs-peer-details-open'], '1');
assert.strictEqual(context.peerDetailsHtml('rows', relayed), details,
    'markup carries no open state, so an unchanged panel is not rebuilt');
var later = fakeBox();
context.syncPeerDetails({ querySelectorAll: function() { return [later]; } });
assert.strictEqual(later.attrs['data-open'], 'true', 'a later render opens in the remembered state');
assert.strictEqual(later.region.inert, false);
click(function(selector) { return selector === '.peer-details-toggle' ? {} : null; });
assert.strictEqual(stored['rs-peer-details-open'], '0');

// Copy: the toast names what was copied.
click(function(selector) {
    return selector === '[data-peer-copy]' ? { dataset: { peerCopy: RELAY, copyNoun: 'Relay ID' } } : null;
});
assert.deepStrictEqual(copied, [RELAY]);
Promise.resolve().then(function() {
    assert.deepStrictEqual(toasts, ['Relay ID copied']);
    assert.strictEqual(stored['rs-peer-details-open'], '0', 'copying must not toggle Details');

    // The person sheet (Peers, Contacts) is one shared detail with its own actions.
    [
        ['peers.js', 'renderPeersDetailPanel'],
        ['contacts.js', 'renderContactDetail']
    ].forEach(function(entry) {
        var body = functionSource(read(entry[0]), entry[1]);
        assert(body.includes('personDetailHtml(') && body.includes('wirePersonActions('),
            entry[1] + ' must use the shared person detail');
    });
    // Conversation About keeps the shared action rows and Details rows.
    var about = functionSource(read('lxmf.js'), 'showContactAbout');
    assert(about.includes('peerActionRowsHtml(') && about.includes('wirePeerActionRows('),
        'showContactAbout must use the shared action rows');
    assert(about.includes('peerDetailsHtml(') && about.includes('syncPeerDetails('),
        'showContactAbout must use the shared Details rows');
    assert(!about.includes('Unverified') && !/>Via<|Path age|Path Age|>Saved</.test(about));
    var index = fs.readFileSync(path.join(jsRoot, '..', '..', 'index.html'), 'utf8');
    assert(index.indexOf('/static/js/peer_details.js') !== -1);

    console.log('Peer details tests passed');
}).catch(function(err) {
    console.error(err);
    process.exit(1);
});
