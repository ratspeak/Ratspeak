#!/usr/bin/env node
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', '..');
function read(file) {
    return fs.readFileSync(path.join(root, file), 'utf8');
}
var settings = read('dashboard/static/js/settings.js');
var identity = read('dashboard/static/js/identity.js');
var lxmf = read('dashboard/static/js/lxmf.js');
var events = read('dashboard/static/js/tauri_events.js');

function functionSource(source, name) {
    var start = source.indexOf('function ' + name + '(');
    assert(start !== -1, 'missing ' + name);
    var depth = 0;
    for (var i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}

function listenerSource(source, event) {
    var marker = "RS.listen('" + event + "', function(";
    var start = source.indexOf(marker);
    assert(start !== -1, 'missing listener ' + event);
    var depth = 0;
    for (var i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, source.indexOf(';', i) + 1);
    }
    throw new Error('unterminated listener ' + event);
}

function settle() {
    return new Promise(function(resolve) { setImmediate(resolve); });
}

// The confirmation of each clear that touches contacts says that blocks survive it.
['api_clear_contacts', 'api_reset_database'].forEach(function(command) {
    var call = settings.slice(settings.indexOf("deleteWithConfirm('" + command + "'"));
    assert(settings.indexOf("deleteWithConfirm('" + command + "'") !== -1, command);
    assert(call.slice(0, call.indexOf(');')).includes('Blocked people stay blocked. This can’t be undone.'), command);
});

// An identity switch and a bulk delete drop the same conversation caches.
var switched = listenerSource(identity, 'identity_switched');
var forget = functionSource(identity, '_rsForgetIdentityViews');
assert(switched.includes('_rsForgetIdentityViews()') && forget.includes('resetConversationCaches()'));
assert(!(switched + forget).includes('_conversationCache'), 'the switch keeps no copy of the reset');

var caches = { RS: { text: { utf8Length: function(value) { return Buffer.byteLength(String(value)); } } } };
vm.createContext(caches);
vm.runInContext(
    lxmf.slice(0, lxmf.indexOf('var _imageBlobUrlCache')) +
        ['_canonicalConversationHash', '_canonicalConversationThread', '_conversationKey', '_activeConversationKey', '_resolveConversationThread', '_utf8ByteLength', 'cacheGet', 'cacheSet', 'cacheDel',
            '_mergeConversationMessages'].map(function(name) {
            return functionSource(lxmf, name);
        }).join('\n') + '\n' + functionSource(identity, 'resetConversationCaches'),
    caches,
    { filename: 'conversation-caches.js' }
);
var peer = 'aa'.repeat(16);
var recentSend = { id: 'sent-1', direction: 'outbound', state: 'sent', timestamp: Date.now() / 1000 };
caches.cacheSet(peer, [recentSend]);
caches.lxmfConversation = [recentSend];
assert.equal(caches._mergeConversationMessages(peer, []).length, 1,
    'a cached recent send survives an empty fetch');
// Only a send on its way, or one just stored in an Offline Inbox, is kept.
var KEPT = ['sending', 'sent', 'routing', 'propagating', 'propagated', 'link_establishing', 'sending_via_link',
    'resource_link_ready', 'resource_advertised', 'resource_transferring', 'resource_waiting_for_proof',
    'reusing_direct_link', 'reusing_backchannel'];
Object.keys(caches.LXMF_OUTBOUND_STATES).concat(['outbound', 'resolving', 'received']).forEach(function(state) {
    caches.cacheSet(peer, [{ id: 'kept-' + state, direction: 'outbound', state: state, timestamp: Date.now() / 1000 }]);
    assert.equal(caches._mergeConversationMessages(peer, []).length, KEPT.indexOf(state) === -1 ? 0 : 1, state);
});
caches.cacheSet(peer, [recentSend]);
caches.resetConversationCaches();
assert.equal(caches._mergeConversationMessages(peer, []).length, 0,
    'a deleted recent send must not come back when its conversation reopens');
assert.equal(caches.lxmfConversation.length, 0);
assert.equal(caches._conversationCacheBytes, 0);

// The host announces a bulk delete before it re-sends the lists, and events
// arrive in order: the window resets on that event, so nothing that arrives
// after it is wiped and no earlier list survives it.
var calls = [];
var handlers = {};
var page = {
    RS: { listen: function(event, handler) { handlers[event] = handler; } },
    lxmfContacts: [{ hash: peer }],
    _messagesClearedCount: 0,
    resetConversationCaches: function() { calls.push('reset'); },
    clearReplyTarget: function() { calls.push('reply'); },
    _resetConversationList: function() { calls.push('list'); },
    renderStandaloneContactList: function() { calls.push('contacts'); },
    renderConversation: function() { calls.push('render'); },
    _reloadPeersAfterCacheClear: function(keepOnFailure) {
        calls.push(keepOnFailure ? 'peers (kept on failure)' : 'peers');
    },
};
vm.createContext(page);
vm.runInContext(listenerSource(identity, 'identity_data_cleared'), page,
    { filename: 'identity-data-cleared.js' });
[
    [{ messages: true, contacts: false },
        ['reset', 'reply', 'list', 'render', 'peers (kept on failure)'], 1],
    [{ messages: false, contacts: true },
        ['contacts', 'render', 'peers (kept on failure)'], 0],
    [{ messages: true, contacts: true },
        ['reset', 'reply', 'list', 'contacts', 'render', 'peers (kept on failure)'], 0],
].forEach(function(entry) {
    calls = [];
    page.lxmfContacts = [{ hash: peer }];
    handlers.identity_data_cleared(entry[0]);
    assert.deepEqual(calls, entry[1], JSON.stringify(entry[0]));
    assert.equal(page.lxmfContacts.length, entry[2],
        'a contacts clear empties the list the Add-contact button reads');
});
assert.equal(page._messagesClearedCount, 2, 'each messages clear advances the count');

// A failed peer reload after a bulk delete keeps the peers the window has.
var peers = [];
var reload = {
    PeersCache: {
        replace: function() { peers.push('replace'); },
        clear: function() { peers.push('clear'); },
    },
    RS: { invoke: function() { return Promise.reject(new Error('offline')); } },
};
vm.createContext(reload);
vm.runInContext(functionSource(events, '_reloadPeersAfterCacheClear'), reload,
    { filename: 'peers-reload.js' });

// Each Settings delete invokes its command once; the event already reset the window.
var replies = [];
var toasts = [];
var reply = function() { return Promise.resolve(null); };
var danger = {
    rsConfirm: function() { return Promise.resolve(true); },
    RS: { invoke: function(name) { replies.push('invoke ' + name); return reply(); } },
    showToast: function(message, kind) { toasts.push([message, kind]); },
    toastErrorCopy: function(_error, fallback) { return fallback; },
    updateBlockedCount: function() {},
};
vm.createContext(danger);
vm.runInContext(
    ['_showBulkDeleteFailure', 'deleteWithConfirm'].map(function(name) {
        return functionSource(settings, name);
    }).join('\n'),
    danger,
    { filename: 'data-deletes.js' }
);

(async function() {
    reload._reloadPeersAfterCacheClear(true);
    await settle();
    assert.deepEqual(peers, [], 'kept on failure');
    reload._reloadPeersAfterCacheClear();
    await settle();
    assert.deepEqual(peers, ['clear'], 'a cleared announce cache still drops its peers');

    var cases = [
        ['deleteWithConfirm', 'api_clear_messages', 'Done'],
        ['deleteWithConfirm', 'api_clear_contacts', 'Done'],
        ['deleteWithConfirm', 'api_reset_database', 'Done'],
    ];
    async function run(entry) {
        replies = [];
        toasts = [];
        danger.deleteWithConfirm(entry[1], 'Delete?', 'Sure?', 'Delete', 'Done', 'Failed');
        await settle();
        await settle();
        assert.equal(replies.length, 1, entry[1] + ': ' + replies.join(', '));
        assert.equal(replies[0].indexOf('invoke '), 0, entry[1]);
    }
    for (var i = 0; i < cases.length; i++) {
        reply = function() { return Promise.resolve(null); };
        await run(cases[i]);
        assert.deepEqual(toasts, [[cases[i][2], 'toast-success']], cases[i][1]);
    }

    // Deleted rows with files the cleanup sweep still has to remove: a
    // success with a caveat, not a failure.
    var leftover = 'Messages deleted. Some files could not be removed yet; Ratspeak will retry.';
    for (var j = 0; j < cases.length; j++) {
        if (cases[j][1].indexOf('contacts') !== -1) continue;
        reply = function() {
            var error = new Error(leftover);
            error.code = 'files_not_removed';
            return Promise.reject(error);
        };
        await run(cases[j]);
        assert.deepEqual(toasts, [[leftover, 'toast-warning']], cases[j][1]);
    }
    reply = function() { return Promise.reject(new Error('locked')); };
    await run(cases[0]);
    assert.deepEqual(toasts, [['Failed', 'toast-error']]);

    // A conversation read that began before a messages clear must not bring
    // the deleted messages back when it lands.
    var answer = null;
    var loadingHandlers = {};
    var loading = {
        RS: {
            text: caches.RS.text,
            listen: function(event, handler) { loadingHandlers[event] = handler; },
            invoke: function() {
                return new Promise(function(resolve) { answer = resolve; });
            },
        },
        renderConversation: function() {},
        _clearMessageSelection: function() { return false; },
        clearReplyTarget: function() {},
        _resetConversationList: function() {},
        _reloadPeersAfterCacheClear: function() {},
    };
    vm.createContext(loading);
    vm.runInContext(
        lxmf.slice(0, lxmf.indexOf('var _imageBlobUrlCache')) +
            ['_canonicalConversationHash', '_canonicalConversationThread', '_conversationKey', '_activeConversationKey', '_resolveConversationThread', '_conversationOwnerSnapshot',
                '_conversationOwnerIsCurrent', '_utf8ByteLength', 'cacheGet', 'cacheSet',
                'cacheDel', '_mergeConversationMessages', '_openingUnreadCount', '_loadConversation',
                '_readConversation', '_conversationRowIds', '_keepLateRows'].map(function(name) {
                return functionSource(lxmf, name);
            }).join('\n') + '\n' + functionSource(identity, 'resetConversationCaches') + '\n' +
            listenerSource(identity, 'identity_data_cleared'),
        loading,
        { filename: 'conversation-load.js' }
    );
    var deleted = { id: 'gone-1', direction: 'inbound', state: 'received', timestamp: 1 };
    loading.lxmfActiveContact = peer;
    loading._loadConversation(peer);
    answer({ messages: [deleted] });
    await settle();
    assert.equal(loading.lxmfConversation.length, 1, 'an undisturbed read lands');
    loading.resetConversationCaches();
    loading._loadConversation(peer);
    loadingHandlers.identity_data_cleared({ messages: true, contacts: false });
    answer({ messages: [deleted] });
    await settle();
    assert.equal(loading.lxmfConversation.length, 0, 'a read from before the clear landed');
    assert.equal((loading.cacheGet(peer) || []).length, 0);
    loading._loadConversation(peer);
    answer({ messages: [] });
    await settle();
    assert.equal(loading.lxmfConversation.length, 0);
    console.log('Bulk delete tests passed');
})().catch(function(error) {
    console.error(error);
    process.exit(1);
});
