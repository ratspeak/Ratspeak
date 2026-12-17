#!/usr/bin/env node
'use strict';

// A person's relationship reads the same in the conversation's menu, its About, the person sheet,
// Peers and Settings' blocked list: contacts load with the identity's views (a page starts with
// none and the host sends them only on a change), About and the person sheet offer Unblock for
// someone blocked, and one unblock shows one toast.

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var jsRoot = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
function read(name) { return fs.readFileSync(path.join(jsRoot, name), 'utf8'); }
function functionSource(source, name) {
    var start = source.indexOf('function ' + name + '(');
    assert.notStrictEqual(start, -1, name + ' must exist');
    var depth = 0;
    for (var index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated function ' + name);
}
function listenerSource(source, event) {
    var start = source.indexOf("RS.listen('" + event + "', function(");
    assert.notStrictEqual(start, -1, event + ' listener must exist');
    return source.slice(start, source.indexOf('\n});\n', start) + 4);
}
function settle() { return new Promise(function(resolve) { setImmediate(resolve); }); }

var lxmf = read('lxmf.js');
var details = read('peer_details.js');
var contacts = read('contacts.js');
var settings = read('settings.js');
var events = read('tauri_events.js');

var PIXEL = 'aa11bb22cc33dd44ee55ff6600112233';
var OTHER = '99887766554433221100ffeeddccbbaa';

function page(responses) {
    var h = { invokes: [], toasts: [], listeners: {}, confirms: [], responses: responses || {} };
    var RS = {
        invoke: function(name, args) {
            h.invokes.push([name, args]);
            var answer = h.responses[name];
            return typeof answer === 'function' ? answer(args) : Promise.resolve(answer === undefined ? null : answer);
        },
        invokeOrToast: function(name, args) { return RS.invoke(name, args); },
        listen: function(name, fn) { (h.listeners[name] = h.listeners[name] || []).push(fn); return Promise.resolve(function() {}); },
        isWeb: function() { return false; },
        kit: { icon: function(name) { return '<i data-icon="' + name + '"></i>'; } }
    };
    var context = {
        console: console, Promise: Promise, Object: Object, Array: Array, setTimeout: setTimeout,
        RS: RS,
        lxmfContacts: [],
        showToast: function(text, tone) { h.toasts.push([text, tone]); },
        rsConfirmWithCheckbox: function(options) { h.confirms.push(options); return Promise.resolve({ confirmed: true, checked: true }); },
        renderStandaloneContactList: function() {},
        refreshPeersList: function() {},
        normalizeContactRecord: function(c) { return c && c.hash ? { hash: c.hash, display_name: c.display_name || '' } : null; },
        _lookupAnnounceName: function() { return ''; },
        shortHash: function(value) { return value.slice(0, 8) + '…'; },
        escapeHtml: function(value) { return String(value); }
    };
    vm.createContext(context);
    vm.runInContext([
        'var _contactsLoading = false, _contactsLoadFailed = false, lxmfConversations = [];',
        functionSource(contacts, 'contactsViewActivated'),
        functionSource(contacts, 'loadContacts'),
        functionSource(lxmf, 'normalizeContactList'),
        functionSource(lxmf, '_lookupContactRecord'),
        functionSource(lxmf, '_hashFallbackName'),
        functionSource(lxmf, '_conversationPayloadForHash'),
        functionSource(lxmf, '_conversationNameInfo'),
        functionSource(lxmf, '_blockedPersonName'),
        details.slice(details.indexOf('var blockedPeople = '), details.indexOf('// The person a hash names')),
        functionSource(details, '_peerActionRowHtml'),
        'var PEER_ICON_ADD = "", PEER_ICON_REMOVE = "", PEER_ICON_BLOCK = "";',
        functionSource(details, 'peerActionRowsHtml'),
        functionSource(details, 'personRelationHtml'),
        functionSource(details, 'peerUnblock'),
        listenerSource(lxmf, 'contact_blocked'),
        listenerSource(lxmf, 'contact_unblocked')
    ].join('\n'), context);
    h.context = context;
    h.emit = function(name, payload) { (h.listeners[name] || []).forEach(function(fn) { fn(payload); }); };
    return h;
}

function rowLabels(html) {
    return (html.match(/(action-popover-item-label|lbl)">[^<]+/g) || []).map(function(m) { return m.split('>')[1]; });
}

(async function main() {
    // Contacts load with the identity's views, so a contact's conversation reads as one at once.
    var load = functionSource(events, '_rsLoadIdentityViews');
    assert(load.includes("if (typeof loadContacts === 'function') loadContacts();"),
        'the identity\'s views load its contacts, as they load its conversations and peers');
    var p = page({ api_contacts: [{ hash: PIXEL, display_name: 'Pixel Eleven' }] });
    assert.strictEqual(p.context._lookupContactRecord(PIXEL), null, 'a page starts with no contacts');
    p.context.loadContacts();
    await settle();
    assert.deepStrictEqual(p.invokes.map(function(call) { return call[0]; }), ['api_contacts']);
    assert.strictEqual(p.context._lookupContactRecord(PIXEL).display_name, 'Pixel Eleven',
        'the conversation\'s menu offers Rename contact, not Add contact');
    var menu = functionSource(lxmf, 'openChatHeaderDropdown');
    assert(menu.includes("var contact = _lookupContactRecord(hash);") && menu.includes("contact ? 'Rename contact' : 'Add contact'"));
    var about = functionSource(lxmf, 'showContactAbout');
    assert(about.includes("peerActionRowsHtml(!!contact || !!(reach && reach.is_contact), typeof blockedPeople !== 'undefined' && blockedPeople.has(hash))"),
        'About reads a contact as Peers does, and the block state');
    // The chat header names a stranger as the conversation list does, before any announce is heard.
    var named = page({});
    assert.strictEqual(named.context._conversationNameInfo(OTHER, null, false).isHash, true, 'no name anywhere: the short address');
    vm.runInContext('lxmfConversations = [{ hash: "' + OTHER + '", display_name: "boooonb", is_contact: false }];', named.context);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(named.context._conversationNameInfo(OTHER, null, false))),
        { name: 'boooonb', isHash: false }, 'the header reads the name the list shows');
    var late = page({ api_contacts: [{ hash: OTHER }] });
    late.context.loadContacts();
    late.context.lxmfContacts = [{ hash: PIXEL }];
    await settle();
    assert.strictEqual(late.context.lxmfContacts[0].hash, PIXEL, 'a contacts_update that came first is kept');

    // Someone blocked is offered Unblock in About and on the person sheet; Block stays for anyone else.
    var b = page({ api_blocked_contacts: [] });
    var c = b.context;
    assert.deepStrictEqual(rowLabels(c.peerActionRowsHtml(true, false)), ['Remove from contacts', 'Block']);
    assert.deepStrictEqual(rowLabels(c.peerActionRowsHtml(true, true)), ['Remove from contacts', 'Unblock']);
    assert(!c.peerActionRowsHtml(true, true).includes('action-popover-item--danger'), 'Unblock is not a destructive row');
    assert.deepStrictEqual(rowLabels(c.personRelationHtml({ isContact: true, blocked: true })), ['Remove from contacts', 'Unblock']);
    assert.deepStrictEqual(rowLabels(c.personRelationHtml({ isContact: false, blocked: false })), ['Add to contacts', 'Block']);
    assert(details.includes('        blocked: blockedPeople.has(hash),'), 'the person model carries the block');
    assert(functionSource(details, 'wirePersonActions').includes("else if (action === 'unblock') peerUnblock(hash, model.name);"));
    assert(functionSource(details, 'wirePeerActionRows').includes("else if (action === 'unblock') peerUnblock(hash, opts.name);"));

    // The set follows the list Settings reads and the host's events, by the same LXMF address.
    assert(functionSource(settings, 'updateBlockedCount').includes('blockedPeople.apply(list);'));
    c.blockedPeople.apply([{ hash: OTHER, display_name: 'Other' }]);
    assert(c.blockedPeople.has(OTHER) && !c.blockedPeople.has(PIXEL));
    b.emit('contact_blocked', { hash: PIXEL, display_name: 'Pixel Eleven', blackholed: false, blackhole_pending: false });
    assert(c.blockedPeople.has(PIXEL), 'a block in any app reaches About at once');
    assert.deepStrictEqual(b.toasts, [['Blocked Pixel Eleven', 'toast-success']]);
    b.toasts.length = 0;
    b.emit('contact_blocked', { hash: OTHER, display_name: 'Other', blackholed: false, blackhole_pending: true });
    assert.deepStrictEqual(b.toasts, [['Blocked. Network filtering starts after their next announce.', 'toast-warning']],
        'a pending network block says so, in its one toast');
    assert(!functionSource(details, 'peerConfirmBlock').includes('showToast('), 'Block leaves the toast to the event');

    // One unblock, one toast: the host's contact_unblocked names the person; the caller adds none.
    b.toasts.length = 0;
    var ok = await c.peerUnblock(PIXEL, 'Pixel Eleven');
    assert.strictEqual(ok, true);
    assert.strictEqual(JSON.stringify(b.invokes[b.invokes.length - 1]), JSON.stringify(['unblock_contact', { args: { hash: PIXEL } }]));
    assert.deepStrictEqual(b.toasts, [], 'the request shows nothing itself');
    b.emit('contact_unblocked', { hash: PIXEL, unblackholed: false, pending_cleared: false });
    assert.deepStrictEqual(b.toasts, [['Unblocked Pixel Eleven', 'toast-success']]);
    assert(!c.blockedPeople.has(PIXEL), 'About offers Block again');
    var list = functionSource(settings, 'openBlockListModal');
    assert(list.includes('peerUnblock(h, nameOf(entry))'), 'Settings\' list unblocks through the shared flow');
    assert(!/showToast\('Unblocked/.test(list), 'Settings\' list adds no toast of its own');
    assert(!lxmf.includes("'User unblocked'") && !lxmf.includes("'User blocked'"));

    // A network block asks whether it goes too, from any of the three places.
    b.toasts.length = 0;
    await c.peerUnblock(OTHER, 'Other');
    assert.strictEqual(b.confirms.length, 1);
    assert.strictEqual(JSON.stringify(b.invokes[b.invokes.length - 1]), JSON.stringify(['unblock_contact', { args: { hash: OTHER, also_remove_blackhole: true } }]));
    var failing = page({ unblock_contact: function() { return Promise.reject(new Error('no')); } });
    assert.strictEqual(await failing.context.peerUnblock(PIXEL, 'Pixel Eleven'), false);
    assert.deepStrictEqual(failing.toasts, [['Could not unblock Pixel Eleven', 'toast-error']]);

    console.log('Person relations tests passed');
})().catch(function(error) {
    console.error(error);
    process.exitCode = 1;
});
