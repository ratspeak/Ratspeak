#!/usr/bin/env node
'use strict';

// The messenger follows a switch Ratspeak Core asked for: the previous
// identity's contacts leave as it begins, the next identity's stay, and one
// that does not finish ends the switching state and says why.

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', '..');
var identity = fs.readFileSync(path.join(root, 'dashboard/static/js/identity.js'), 'utf8');
var lxmf = fs.readFileSync(path.join(root, 'dashboard/static/js/lxmf.js'), 'utf8');

function block(source, start, what) {
    assert(start !== -1, 'missing ' + what);
    var depth = 0;
    for (var i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error('unterminated ' + what);
}

function functionSource(name, source) {
    source = source || identity;
    return block(source, source.indexOf('function ' + name + '('), name);
}

function listenerSource(event, source) {
    source = source || identity;
    var start = source.indexOf("RS.listen('" + event + "', function(");
    var body = block(source, start, 'listener ' + event);
    return body + source.slice(start + body.length, source.indexOf(';', start + body.length) + 1);
}

var handlers = {};
var calls = [];
var toasts = [];
var rendered = 0;
var page = {
    window: {},
    document: { getElementById: function() { return null; } },
    RS: { listen: function(event, handler) { handlers[event] = handler; } },
    showToast: function(message, kind) { toasts.push([message, kind]); },
    loadIdentities: function() { calls.push('loadIdentities'); },
    loadConversations: function() { calls.push('loadConversations'); },
    renderStandaloneContactList: function() { rendered += 1; },
    setTimeout: function() {},
    normalizeContactList: function(data) { return data.slice(); },
    _refreshRenderedConversationNames: function() {},
    renderVoiceUi: function() {},
    lxmfContacts: [],
};
vm.createContext(page);
vm.runInContext(functionSource('resetConversationCaches') + '\n' +
    functionSource('_rsForgetIdentityViews') + '\n' +
    listenerSource('identity_switching') + '\n' +
    listenerSource('identity_switched') + '\n' +
    listenerSource('identity_switch_failed') + '\n' +
    listenerSource('contacts_update', lxmf), page, { filename: 'identity-switch.js' });

var target = 'bb'.repeat(16);

// The previous identity's contacts leave the window when a switch starts,
// not when it ends.
page.lxmfContacts = [{ hash: 'cc'.repeat(16), display_name: 'Previous' }];
handlers.identity_switching({ hash: target, generation: '8' });
assert.strictEqual(page.lxmfContacts.length, 0, 'the previous contacts stay while switching');
assert.strictEqual(rendered, 1, 'the contact list is not redrawn');
assert.strictEqual(page.window._identitySwitchInProgress, true);
// The next identity's start sends its contacts before identity_switched,
// which must keep them.
var next = 'dd'.repeat(16);
handlers.contacts_update([{ hash: next, display_name: 'Next' }]);
handlers.identity_switched({ hash: target, lxmf_hash: '', display_name: 'B' });
assert.strictEqual(page.lxmfContacts.length, 1, 'identity_switched dropped the new contacts');
assert.strictEqual(page.lxmfContacts[0].hash, next);

// A switch that began and failed: its closing event ends it and says why.
toasts = [];
calls = [];
var reason = "Couldn't load this identity's key.";
handlers.identity_switching({ hash: target, generation: '9' });
handlers.identity_switch_failed({ hash: target, generation: '10', error: reason });
assert.strictEqual(page.window._identitySwitchInProgress, false, 'the window stays mid-switch');
assert(calls.indexOf('loadIdentities') !== -1, 'the restored identity is not shown');
assert(calls.indexOf('loadConversations') !== -1, 'the restored identity is not reloaded');
assert.deepStrictEqual(toasts, [[reason, 'toast-error']], 'the reason is swallowed');

console.log('Identity switch tests passed');
