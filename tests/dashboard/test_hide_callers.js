#!/usr/bin/env node
// Hide callers (Settings › Notifications, off by default): the row follows the host's word and
// shows while alerts are on, a refused change goes back; Core's alerts notice on iPhone; and the call's tones and route are this
// window's on iPhone as on Android (the native call-audio bridge), so the page's call UI never asks
// the host for them.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function range(source, start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert(from >= 0 && to > from, start);
    return source.slice(from, to);
}
const settings = read('static/js/settings.js');
const state = read('static/js/state.js');
const init = range(settings, 'function _initHideCallers(row, toggle) {', '\n// Existing installs get the same');
const bridge = range(state, 'function _rsAndroidCallAudio() {', '\nwindow.RS = window.RS || {};\nwindow.RS.androidCallAudio');
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function hideCallers(refuse) {
    const calls = [];
    const toasts = [];
    const row = { hidden: true };
    const listeners = {};
    const toggle = { checked: false, addEventListener: (type, fn) => { listeners[type] = fn; } };
    const context = {
        Promise,
        RS: {
            invoke: (name, args) => {
                calls.push([name, args]);
                if (refuse) return Promise.reject(new Error('no'));
                return Promise.resolve({ enabled: true, preview: 'neither', hide_callers: args.enabled });
            }
        },
        showToast: text => toasts.push(text),
        toastErrorCopy: (err, fallback) => fallback
    };
    vm.runInNewContext(init + '\nthis.handle = _initHideCallers(row, toggle);', Object.assign(context, { row, toggle }));
    return { calls, toasts, row, toggle, change: () => listeners.change(), handle: context.handle };
}

function coreAlerts() {
    const opened = [];
    const row = { hidden: true };
    const listeners = {};
    const open = { addEventListener: (type, fn) => { listeners[type] = fn; } };
    const context = { RS: { openNetworkApp: () => opened.push('core') } };
    vm.runInNewContext(init + '\nthis.handle = _initCoreAlerts(row, open);', Object.assign(context, { row, open }));
    return { row, opened, click: () => listeners.click(), handle: context.handle };
}

(async () => {
    // The host keeps Hide callers beside Previews, so every app, the terminal one included, follows it.
    let h = hideCallers();
    h.handle.visible(true);
    assert.equal(h.row.hidden, true, 'hidden until the host answers');
    h.handle.show(true);
    assert.equal(h.row.hidden, false);
    assert.equal(h.toggle.checked, true);
    h.handle.visible(false);
    assert.equal(h.row.hidden, true, 'hidden with alerts off');
    h.handle.show(false);
    h.handle.visible(true);
    assert.equal(h.toggle.checked, false, 'another app turned it off');

    h = hideCallers();
    h.handle.show(undefined);
    h.handle.visible(true);
    assert.equal(h.row.hidden, false, 'either order');
    assert.equal(h.toggle.checked, false, 'off by default');
    h.toggle.checked = true;
    h.change();
    await flush();
    assert.equal(JSON.stringify(h.calls[0]), JSON.stringify(['set_hide_callers', { enabled: true }]));
    assert.equal(h.toggle.checked, true);

    h = hideCallers(true);
    h.handle.show(false);
    h.toggle.checked = true;
    h.change();
    await flush();
    assert.equal(h.toggle.checked, false, 'a refused change goes back');
    assert.deepEqual(h.toasts, ['Could not change Hide callers']);

    // On iPhone, alerts off in Ratspeak Core say where to turn them on.
    let c = coreAlerts();
    c.handle.visible(true);
    assert.equal(c.row.hidden, true, 'nothing until the host says');
    c.handle.show({ core_alerts: false });
    assert.equal(c.row.hidden, false);
    c.click();
    assert.deepEqual(c.opened, ['core'], 'Open Ratspeak Core');
    c.handle.show({ core_alerts: true });
    assert.equal(c.row.hidden, true, 'allowed');
    c.handle.show({});
    assert.equal(c.row.hidden, true, 'unknown says nothing');
    c.handle.show({ core_alerts: false });
    c.handle.visible(false);
    assert.equal(c.row.hidden, true, 'not with alerts off here');
    assert.match(read('index.html'), /id="settings-row-core-alerts" hidden><span class="ui-prop-text"><span class="ui-prop-label" id="settings-core-alerts-label">Turn on alerts in Ratspeak Core<\/span>/);
    assert.match(read('index.html'), /id="settings-core-alerts-open"[^>]*>Open Ratspeak Core<\/button>/);
    // Previews, Hide callers and Core's alerts follow another app's change at once.
    assert.match(settings, /RS\.listen\('notification_preview_updated', function\(data\) \{\n        if \(data && typeof data === 'object'\) _adoptNotificationSettings\(data\);/);
    assert.match(settings, /function _adoptNotificationSettings\(data\) \{\n        _preview\.show\(data\.preview\);\n        _hideCallers\.show\(data\.hide_callers\);\n        _coreAlerts\.show\(data\);/);
    assert(!state.includes("'hide_callers_state'"), 'no longer the shell\'s own');

    // iPhone: tones and the route are the shell's, with no volume keys to name.
    for (const ios of [true, false]) {
        const asked = [];
        const context = {
            window: { __RATSPEAK_IOS__: ios, RS: { invoke: (name, args) => { asked.push([name, args]); return Promise.resolve({}); }, diag() {} } },
            Promise
        };
        vm.runInNewContext(bridge + '\nthis.audio = _rsAndroidCallAudio();', context);
        if (!ios) {
            assert.equal(context.audio, null, 'no bridge without Android or iOS');
            continue;
        }
        const audio = context.audio;
        assert.equal(audio.playCallRingtone('incoming'), true);
        audio.playCallTimeoutCue();
        audio.stopCallRingtone();
        audio.primeCallAudioRoute('speaker');
        audio.startCallAudioRoute('earpiece', 'ab'.repeat(16));
        audio.stopCallAudioRoute();
        assert.equal(JSON.stringify(asked), JSON.stringify([
            ['voice_ringtone_play', { mode: 'incoming' }],
            ['voice_ringtone_play', { mode: 'timeout' }],
            ['voice_ringtone_stop', {}],
            ['voice_call_audio_route', { args: { action: 'prime', role: 'speaker', session_token: null } }],
            ['voice_call_audio_route', { args: { action: 'start', role: 'earpiece', session_token: 'ab'.repeat(16) } }],
            ['voice_call_audio_route', { args: { action: 'stop', role: null, session_token: null } }]
        ]));
    }
    console.log('Hide callers, Core alerts, live Previews and iOS call audio tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
