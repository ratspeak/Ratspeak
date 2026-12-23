#!/usr/bin/env node
// Invoke-bridge, event-bridge and lifecycle-fence checks for state.js.
// Plain Node, no browser or network dependencies.

'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var statePath = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'state.js');
var stateSource = fs.readFileSync(statePath, 'utf8');
var tests = [];

function test(name, fn) {
    tests.push({ name: name, fn: fn });
}

function deferred() {
    var resolve;
    var reject;
    var promise = new Promise(function(onResolve, onReject) {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise: promise, resolve: resolve, reject: reject };
}

var LOCAL_COMMANDS = [
    // This app's agreement answers with no host.
    'agreement_state',
    'accept_agreement',
    'app_info',
    'host_state',
    'host_reconnect',
    'host_continue_offline',
    'core_turn_on',
    'quit_old_app',
    'set_native_theme',
    'set_unread_badge',
    'set_window_decorations',
    'open_external_url',
    'open_support_email',
    'open_network_app',
    'login_item_state',
    'set_login_item',
    'close_button_action',
    'set_close_button_action',
    'network_autostart_state',
    'set_network_autostart',
    'network_autostart_retry',
    'open_login_items',
    'shut_down_app',
    'quit_app',
    'tray_icon_state',
    'set_tray_icon',
    'save_stored_attachment_native',
    'save_image_to_photos',
    'read_clipboard_image',
    'request_microphone_permission',
    'peek_native_channel_share',
    'ack_native_channel_share',
    'peek_native_paper_link',
    'ack_native_paper_link',
    'api_channel_share',
    'api_preview_channel_share',
    'list_text_shares',
    'edit_text_share',
    'read_shared_file',
    'open_mobile_app_settings',
    'ios_use_on_its_own',
    'ios_profile_summary',
    'ios_standalone_retry',
    // Android plays call tones and holds the call's route in this window.
    'voice_ringtone_play',
    'voice_ringtone_stop',
    'voice_call_audio_route',
    'voice_call_audio_outputs',
    'ios_client_state',
    'ios_choose_standalone',
    'ios_move_start',
    'android_client_state',
    'android_choose_standalone',
    'android_standalone_retry',
    'android_core_retry',
    'host_recover',
    'host_unlock',
    'biometry',
    'biometry_enroll',
    'biometry_sign',
    'biometry_forget',
    'cover_in_switcher',
    'host_start_over',
    'peek_native_alert_link',
    'ack_native_alert_link',
    'hold_host_link',
    'release_host_link',
    'inspect_image_locally',
    'prepare_image_locally',
    'discard_image_locally',
    'ios_call_ring_state',
    'ios_call_launch',
    'ios_call_answer',
    'ios_call_end'
];

function loadInvokeBridge(reply) {
    var start = stateSource.indexOf('var _RS_LOCAL_COMMANDS');
    var end = stateSource.indexOf('\n};\n', stateSource.indexOf('window.RS.invoke = function', start));
    assert(start !== -1 && end !== -1, 'RS.invoke source markers must exist');
    var calls = [];
    var window = {
        RS: {},
        __TAURI_INTERNALS__: {
            invoke: function(name, args) {
                calls.push({ name: name, args: args });
                return reply(name, args);
            }
        }
    };
    var context = { window: window, Promise: Promise, Error: Error, Object: Object };
    vm.runInNewContext(stateSource.slice(start, end + 3), context, { filename: 'state-invoke.js' });
    return { RS: window.RS, calls: calls, context: context };
}

test('UI-local commands reach this window directly with their own arguments', async function() {
    var bridge = loadInvokeBridge(function(name) { return Promise.resolve('local:' + name); });
    assert.deepStrictEqual(Array.from(bridge.context._RS_LOCAL_COMMANDS), LOCAL_COMMANDS);
    for (var i = 0; i < LOCAL_COMMANDS.length; i++) {
        var args = { marker: i };
        assert.strictEqual(await bridge.RS.invoke(LOCAL_COMMANDS[i], args), 'local:' + LOCAL_COMMANDS[i]);
        assert.strictEqual(bridge.calls[i].name, LOCAL_COMMANDS[i]);
        assert.strictEqual(bridge.calls[i].args, args);
    }
    await bridge.RS.invoke('peek_native_channel_share');
    assert.strictEqual(JSON.stringify(bridge.calls[bridge.calls.length - 1].args), '{}');
});

test('every other command is forwarded to the host by name', async function() {
    var bridge = loadInvokeBridge(function(name, args) {
        return Promise.resolve({ forwarded: args.name });
    });
    var args = { args: { foreground: true } };
    assert.deepStrictEqual(
        JSON.parse(JSON.stringify(await bridge.RS.invoke('api_set_foreground', args))),
        { forwarded: 'api_set_foreground' }
    );
    assert.strictEqual(bridge.calls[0].name, 'host_call');
    assert.strictEqual(bridge.calls[0].args.name, 'api_set_foreground');
    assert.strictEqual(bridge.calls[0].args.args, args);

    await bridge.RS.invoke('api_lxmf_conversations');
    assert.strictEqual(bridge.calls[1].name, 'host_call');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(bridge.calls[1].args)), {
        name: 'api_lxmf_conversations',
        args: {}
    });

    // Plugin and prototype names never pass as UI-local commands.
    for (var name of ['constructor', 'toString', 'plugin:notification|notify', 'host_call']) {
        await bridge.RS.invoke(name);
        assert.strictEqual(bridge.calls[bridge.calls.length - 1].name, 'host_call');
        assert.strictEqual(bridge.calls[bridge.calls.length - 1].args.name, name);
    }
});

test('attachment chunks stay raw bytes through the host bridge', async function() {
    var chunk = new Uint8Array([0, 1, 2, 254, 255]).buffer;
    var bridge = loadInvokeBridge(function() { return Promise.resolve(chunk); });
    var raw = await bridge.RS.invoke('api_file_read_chunk', { storedName: 'a.bin', offset: 0, length: 5 });
    assert.strictEqual(raw, chunk, 'the reply must not be decoded or copied');
    assert.strictEqual(bridge.calls[0].args.name, 'api_file_read_chunk');

    var start = stateSource.indexOf('function _rsRawIpcBytes');
    var end = stateSource.indexOf('\n}\n', start);
    var context = { Uint8Array: Uint8Array, ArrayBuffer: ArrayBuffer, Error: Error };
    vm.runInNewContext(stateSource.slice(start, end + 2), context);
    assert.deepStrictEqual(Array.from(context._rsRawIpcBytes(raw)), [0, 1, 2, 254, 255]);
});

test('host and local errors keep their code; untyped failures read as error', async function() {
    var failures = [
        { code: 'host_unavailable', message: 'Ratspeak Core is not running' },
        { code: 'not_found', message: 'File not found' },
        'Invalid URL',
        null,
        { code: 'unknown_command', message: 'unknown command `api_x`', update: 'network' }
    ];
    var bridge = loadInvokeBridge(function() { return Promise.reject(failures.shift()); });
    await assert.rejects(bridge.RS.invoke('get_conversation', { hash: 'ab' }), function(error) {
        return error instanceof Error && error.code === 'host_unavailable'
            && error.message === 'Ratspeak Core is not running';
    });
    await assert.rejects(bridge.RS.invoke('api_file_metadata'), function(error) {
        return error.code === 'not_found' && error.message === 'File not found';
    });
    await assert.rejects(bridge.RS.invoke('open_external_url', { url: 'x' }), function(error) {
        return error.code === 'error' && error.message === 'Invalid URL';
    });
    await assert.rejects(bridge.RS.invoke('api_version'), function(error) {
        return error.code === 'error' && error.message === 'Request failed' && error.update === undefined;
    });
    await assert.rejects(bridge.RS.invoke('api_x'), function(error) {
        return error.code === 'unknown_command' && error.update === 'network';
    }, 'the app an update fixes reaches the UI');
});

test('RS.listen required mode rejects a static bridge error and legacy mode remains compatible', async function() {
    var start = stateSource.indexOf('window.RS.listen = function');
    var end = stateSource.indexOf('\n};\n\nfunction _rsRawIpcBytes', start);
    assert(start !== -1 && end !== -1, 'RS.listen source markers must exist');
    var intervals = [];
    var window = { RS: { diag: function() {} } };
    var context = {
        window: window,
        Promise: Promise,
        setInterval: function(callback) { intervals.push(callback); return intervals.length; },
        clearInterval: function() {}
    };
    vm.runInNewContext(stateSource.slice(start, end + 3), context, { filename: 'state-listen.js' });

    var required = window.RS.listen('required', function() {}, { required: true });
    for (var i = 0; i < 20; i++) intervals[0]();
    await assert.rejects(required, function(error) {
        return error && error.code === 'event_bridge_unavailable'
            && error.message === 'Required Tauri event bridge is unavailable';
    });

    var legacy = window.RS.listen('legacy', function() {});
    for (var j = 0; j < 20; j++) intervals[1]();
    assert.strictEqual(typeof await legacy, 'function');
});

test('foreground notification fires only after successful backend lifecycle handling, including BFCache metadata', async function() {
    var start = stateSource.indexOf('function _postLifecycleForeground');
    var end = stateSource.indexOf('\nfunction _currentLifecycleForeground', start);
    assert(start !== -1 && end !== -1, 'lifecycle function source markers must exist');
    var calls = [];
    var gates = [];
    var document = {
        dispatchEvent: function(value) { calls.push(value); }
    };
    var context = {
        window: { __RATSPEAK_DESKTOP__: true },
        RS: {
            invoke: function() {
                var gate = deferred();
                gates.push(gate);
                return gate.promise;
            }
        },
        document: document,
        CustomEvent: function(name, options) { this.type = name; this.detail = options.detail; },
        Promise: Promise
    };
    vm.runInNewContext(stateSource.slice(start, end), context, { filename: 'state-lifecycle.js' });

    var success = context._postLifecycleForeground(true, { source: 'pageshow', persisted: true });
    assert.deepStrictEqual(calls, []);
    gates[0].resolve();
    assert.strictEqual(await success, true);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].type, 'rs-lifecycle-foreground-handled');
    assert.strictEqual(calls[0].detail.persisted, true);

    var failure = context._postLifecycleForeground(true, { source: 'lifecycle', persisted: false });
    gates[1].reject(new Error('backend unavailable'));
    assert.strictEqual(await failure, false);
    assert.strictEqual(calls.length, 1, 'a failed lifecycle fence must not announce a foreground');
    assert(stateSource.indexOf('if (handled) _refreshAfterResume();') !== -1);
    assert(stateSource.indexOf("{ source: 'pageshow', persisted: true }") !== -1);
});

(async function run() {
    var failures = 0;
    for (var i = 0; i < tests.length; i++) {
        try {
            await tests[i].fn();
            console.log('  ok  ' + tests[i].name);
        } catch (error) {
            failures++;
            console.error('FAIL  ' + tests[i].name);
            console.error(error && error.stack ? error.stack : error);
        }
    }
    if (failures) {
        console.error(failures + ' failure(s)');
        process.exit(1);
    }
    console.log('all ' + tests.length + ' state bridge checks passed');
})();
