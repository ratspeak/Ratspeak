#!/usr/bin/env node
// The media permission broker: on desktop the host records calls and voice
// messages, so the microphone is asked of the host and never of this window.

'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'state.js'), 'utf8');
var start = source.indexOf('var _rsAndroidMediaPermissionWaiters = {};');
var end = source.indexOf('var _rsAudioPlaybackContext = null;');
assert(start !== -1 && end > start, 'permission broker markers must exist');
var broker = source.slice(start, end);

function load(platform, hostReply, android) {
    var invoked = [];
    var captured = [];
    var context = {
        window: {
            RatspeakAndroid: android,
            RS: {
                diag: function() {},
                invoke: function(command) {
                    invoked.push(command);
                    if (command === 'voice_microphone_access' || command === 'request_microphone_permission') {
                        return hostReply instanceof Error
                            ? Promise.reject(hostReply)
                            : Promise.resolve(hostReply);
                    }
                    return Promise.resolve(true);
                }
            }
        },
        navigator: {
            mediaDevices: {
                getUserMedia: function(constraints) {
                    captured.push(constraints);
                    return Promise.resolve({ getTracks: function() { return []; } });
                }
            }
        },
        hasAndroidBridge: function() { return !!android; },
        isTauriDesktop: function() { return platform === 'desktop'; },
        isTauriMobile: function() { return platform === 'ios'; },
        isIOS: function() { return platform === 'ios'; },
        setTimeout: setTimeout,
        Date: Date,
        _rsAndroidMediaPermissionSeq: 0,
        Promise: Promise
    };
    context.RS = context.window.RS;
    vm.runInNewContext(broker, context);
    return {
        ensure: context.window.RS.mediaPermissions.ensure,
        request: context.window.RS.mediaPermissions.request,
        invoked: invoked,
        captured: captured,
        context: context,
    };
}

function androidBridge(has) {
    var bridge = {
        requested: [],
        hasMediaPermissions: function() { return has; },
        requestMediaPermissions: function(audio, camera, id) { bridge.requested.push(id); },
    };
    return bridge;
}

var cases = [
    ['desktop asks the host and opens no microphone here', function() {
        var page = load('desktop', { granted: true });
        return page.ensure({ audio: true }).then(function(granted) {
            assert.strictEqual(granted, true);
            assert.strictEqual(page.invoked.join(), 'voice_microphone_access');
            assert.strictEqual(page.captured.length, 0);
        });
    }],
    ['desktop takes the host\'s refusal', function() {
        var page = load('desktop', { granted: false });
        return page.ensure({ audio: true }).then(function(granted) {
            assert.strictEqual(granted, false);
            assert.strictEqual(page.captured.length, 0);
        });
    }],
    ['a host that cannot answer refuses, never this window\'s microphone', function() {
        var page = load('desktop', new Error('host_unavailable'));
        return page.ensure({ audio: true }).then(function(granted) {
            assert.strictEqual(granted, false);
            assert.strictEqual(page.captured.length, 0);
        });
    }],
    ['desktop video asks the host for sound and this window only for the camera', function() {
        var page = load('desktop', { granted: true });
        return page.ensure({ audio: true, camera: true }).then(function(granted) {
            assert.strictEqual(granted, true);
            assert.strictEqual(JSON.stringify(page.captured), JSON.stringify([{ video: true }]));
        });
    }],
    ['iOS still asks in its own process', function() {
        var page = load('ios', { granted: true, asked: false });
        return page.ensure({ audio: true }).then(function(granted) {
            assert.strictEqual(granted, true);
            assert.strictEqual(page.invoked.join(), 'request_microphone_permission');
            assert.strictEqual(page.captured.length, 0);
        });
    }],
    ['iOS refusal stays a refusal', function() {
        var page = load('ios', { granted: false, asked: false });
        return page.ensure({ audio: true }).then(function(granted) {
            assert.strictEqual(granted, false);
        });
    }],
    ['a request says when the system asked, on every platform', function() {
        var ios = load('ios', { granted: true, asked: true });
        var mac = load('desktop', { granted: true, asked: true });
        var older = load('desktop', { granted: true });
        return Promise.all([
            ios.request({ audio: true }),
            mac.request({ audio: true }),
            older.request({ audio: true }),
        ]).then(function(answers) {
            assert.deepStrictEqual(JSON.parse(JSON.stringify(answers)), [
                { granted: true, asked: true },
                { granted: true, asked: true },
                { granted: true, asked: false },
            ]);
        });
    }],
    ['Android asks only when it has no permission yet', function() {
        var granted = load('android', null, androidBridge(true));
        var asking = load('android', null, androidBridge(false));
        var answer = asking.request({ audio: true });
        var id = asking.context.window.RatspeakAndroid.requested[0];
        asking.context.window._onAndroidMediaPermissionResult({ request_id: id, granted: true });
        return Promise.all([granted.request({ audio: true }), answer]).then(function(answers) {
            assert.deepStrictEqual(JSON.parse(JSON.stringify(answers)), [
                { granted: true, asked: false },
                { granted: true, asked: true },
            ]);
        });
    }]
];

cases.reduce(function(chain, entry) {
    return chain.then(function() {
        return entry[1]().then(function() {
            console.log('ok - ' + entry[0]);
        });
    });
}, Promise.resolve()).catch(function(error) {
    console.error(error);
    process.exit(1);
});
