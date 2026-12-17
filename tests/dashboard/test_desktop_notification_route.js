#!/usr/bin/env node
// Desktop: a tapped alert brings the window forward and names its route. The
// page opens it once it can navigate, and gives up after a few seconds.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const events = fs.readFileSync(path.join(root, 'static/js/tauri_events.js'), 'utf8');
function range(source, start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert(from >= 0 && to > from, start);
    return source.slice(from, to);
}
const routing = range(events, 'function _decodeChannelNotificationRoute', '\n// Android owns the pending route');
const readiness = range(events, 'function _notificationDashboardCanNavigate', '\nfunction _receiveAndroidNotificationRoute');
const desktop = range(events, 'var DESKTOP_NOTIFICATION_ROUTE_WAIT_MS', "\nRS.listen('network_reach'");

function page() {
    const state = { now: 0, hidden: true, timers: [], opens: [], listeners: {} };
    const context = {
        Uint8Array, TextDecoder, Promise,
        document: {
            readyState: 'complete',
            get hidden() { return state.hidden; },
            getElementById: () => null
        },
        performance: { now: () => state.now },
        setTimeout: callback => { state.timers.push(callback); },
        _navInitialLoad: false,
        _navTransitioning: false,
        _isHostGated: () => false,
        openConversationWith: id => state.opens.push(id),
        RS: { listen: (name, handler) => { state.listeners[name] = handler; } }
    };
    vm.runInNewContext([routing, readiness, desktop].join('\n'), context, { filename: 'tauri_events.js' });
    state.tick = () => {
        const timers = state.timers.splice(0);
        timers.forEach(callback => callback());
    };
    return state;
}

const hash = 'ab'.repeat(16);

(async () => {
    // The tap arrives while the window is still coming forward: the route
    // opens as soon as the page can navigate, once.
    let p = page();
    p.listeners.notification_route({ route: 'lxmf:' + hash });
    assert.deepEqual(p.opens, []);
    p.now = 300;
    p.hidden = false;
    p.tick();
    await Promise.resolve();
    assert.deepEqual(p.opens, [hash]);
    p.tick();
    assert.deepEqual(p.opens, [hash], 'opened once');

    // A page that never becomes ready stops retrying at the deadline...
    p = page();
    p.listeners.notification_route({ route: 'lxmf:' + hash });
    assert.equal(p.timers.length, 1, 'retries while the window comes forward');
    p.now = 5001;
    p.tick();
    assert.deepEqual(p.opens, []);
    assert.equal(p.timers.length, 0, 'no retry after the deadline');

    // ...and one ready only after it opens nothing.
    p = page();
    p.listeners.notification_route({ route: 'lxmf:' + hash });
    p.now = 5001;
    p.hidden = false;
    p.tick();
    await Promise.resolve();
    assert.deepEqual(p.opens, []);

    // Anything but a route string is ignored, without waiting for the page.
    p = page();
    for (const payload of [null, {}, { route: 7 }]) p.listeners.notification_route(payload);
    assert.deepEqual(p.opens, []);
    assert.equal(p.timers.length, 0);

    console.log('Desktop notification route tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
