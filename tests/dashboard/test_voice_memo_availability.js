#!/usr/bin/env node
// A first launch loads the page before the host can answer; the record button
// must appear once the host is ready, not only after a reload.
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', '..');
var source = fs.readFileSync(path.join(root, 'dashboard/static/js/voice_memos.js'), 'utf8');
var events = fs.readFileSync(path.join(root, 'dashboard/static/js/tauri_events.js'), 'utf8');

function makeElement() {
    return {
        hidden: false,
        disabled: false,
        value: '',
        textContent: '',
        innerHTML: '',
        dataset: {},
        style: { setProperty: function() {}, removeProperty: function() {} },
        classList: { add: function() {}, remove: function() {}, toggle: function() {} },
        addEventListener: function() {},
        setAttribute: function() {},
        querySelector: function() { return { innerHTML: '' }; },
    };
}

var elements = Object.create(null);
['voice-memo-record-btn', 'lxmf-voice-recorder', 'lxmf-compose-bar', 'lxmf-input',
    'send-msg-btn', 'voice-memo-waveform'].forEach(function(id) { elements[id] = makeElement(); });

var hostReady = false;
var documentHandlers = Object.create(null);
var context = {
    document: {
        readyState: 'loading',
        hidden: false,
        getElementById: function(id) { return elements[id] || null; },
        querySelector: function() { return null; },
        addEventListener: function(name, callback) { documentHandlers[name] = callback; },
    },
    navigator: {},
    Promise: Promise, Object: Object, Array: Array, String: String, Number: Number,
    Math: Math, Date: Date, Error: Error, Uint8Array: Uint8Array, isFinite: isFinite,
    setTimeout: function() { return 1; },
    clearTimeout: function() {},
    isIOS: function() { return false; },
    isAndroid: function() { return true; },
    addEventListener: function() {},
    RS: {
        diag: function() {},
        invoke: function(command) {
            if (command === 'voice_memo_status') {
                return hostReady ? Promise.resolve({ state: 'idle' })
                    : Promise.reject(new Error('Ratspeak Core is not ready'));
            }
            return Promise.reject(new Error('Unexpected command: ' + command));
        },
        listen: function() { return Promise.resolve(function() {}); },
    },
};
context.window = context;
vm.runInNewContext(source, context, { filename: 'voice_memos.js' });

async function flush() {
    for (var i = 0; i < 20; i++) await Promise.resolve();
}

(async function() {
    documentHandlers.DOMContentLoaded();
    await flush();
    assert.strictEqual(elements['voice-memo-record-btn'].hidden, true,
        'no host answer: the composer offers send, not record');
    assert.strictEqual(elements['send-msg-btn'].hidden, false);

    hostReady = true;
    await context.RS.voiceMemos.refreshAvailability();
    assert.strictEqual(elements['voice-memo-record-btn'].hidden, false,
        'a host that becomes ready offers recording without a reload');
    assert.strictEqual(elements['send-msg-btn'].hidden, true);

    var bootstrap = events.slice(events.indexOf('function _rsBootstrapOnLoad'),
        events.indexOf('function _rsLoadIdentityViews'));
    assert(bootstrap.includes('RS.voiceMemos.refreshAvailability()'),
        'the bootstrap the host gate re-runs on ready must ask again');
    console.log('voice memo availability: ok');
})().catch(function(error) {
    console.error(error);
    process.exit(1);
});
