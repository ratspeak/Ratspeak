#!/usr/bin/env node
// iOS: an alert Ratspeak Core posted opens Ratspeak at its link (native_alert_link.js): the page
// opens the route the shell checked once it can navigate, then acknowledges it, and drops a
// malformed one. A call's tap opens the caller's conversation (or Calls) under CallKit's ring, never a
// ringing screen and never an answer; a missed call opens the caller's conversation, or call history
// without one, and its Call back calls them. The system call screen's answer and end reach the page's
// own call state (ios_call_action).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const events = read('static/js/tauri_events.js');
const links = read('static/js/native_alert_link.js');
const lxmf = read('static/js/lxmf.js');
function range(source, start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert(from >= 0 && to > from, start);
    return source.slice(from, to);
}
const routing = range(events, 'function _decodeChannelNotificationRoute', '\n// Android owns the pending route');
const readiness = range(events, 'function _notificationDashboardCanNavigate', '\nfunction _receiveAndroidNotificationRoute');

const hash = 'ab'.repeat(16);
const call = 'cd'.repeat(16);
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function page(opts = {}) {
    const state = { now: 0, timers: [], opens: [], views: [], calls: [], refreshed: 0, listeners: {}, docListeners: {}, gated: !!opts.gated };
    let pending = opts.pending === undefined ? null : opts.pending;
    const context = {
        Uint8Array, TextDecoder, Promise,
        window: {
            __RATSPEAK_IOS__: opts.ios !== false,
            voiceRefreshStatus: () => { state.refreshed++; },
            voiceCallerOf: link => (link === call ? opts.caller || null : null),
            voiceCallBack: (to, current) => { state.callbacks = (state.callbacks || []).concat([to]); return Promise.resolve(current()); },
            voiceAnswerFromAlert: () => { state.answered = (state.answered || 0) + 1; return true; }
        },
        document: {
            readyState: 'complete',
            hidden: false,
            visibilityState: 'visible',
            getElementById: () => null,
            addEventListener: (type, fn) => { state.docListeners[type] = fn; }
        },
        performance: { now: () => state.now },
        setTimeout: (fn, ms) => { state.timers.push({ fn, at: state.now + ms }); },
        _navInitialLoad: false,
        _navTransitioning: false,
        _isHostGated: () => state.gated,
        lxmfConversations: opts.conversations || [],
        openConversationWith: (id, options) => state.opens.push([id, options && options.thread]),
        switchView: view => state.views.push(view),
        RS: {
            listen: (name, handler) => { state.listeners[name] = handler; return Promise.resolve(); },
            invoke: (name, args) => {
                state.calls.push([name, args]);
                if (name === 'peek_native_alert_link') return Promise.resolve(pending);
                if (name === 'ack_native_alert_link') { if (pending && pending.revision === args.revision) pending = null; return Promise.resolve(true); }
                return Promise.resolve(null);
            }
        }
    };
    vm.runInNewContext([routing, readiness, links].join('\n'), context, { filename: 'native_alert_link.js' });
    state.deliver = async delivery => { pending = delivery; state.listeners.native_alert_link_available(); await flush(); };
    state.pending = () => pending;
    state.tick = async ms => {
        state.now += ms;
        const due = state.timers.filter(t => t.at <= state.now);
        state.timers = state.timers.filter(t => t.at > state.now);
        due.forEach(t => t.fn());
        await flush();
    };
    state.acks = () => state.calls.filter(c => c[0] === 'ack_native_alert_link').map(c => c[1].revision);
    state.context = context;
    return state;
}

test('A message alert opens its conversation, Main or a side one, then is acknowledged', async () => {
    const p = page();
    await flush();
    await p.deliver({ revision: '1', route: 'lxmf:' + hash, answer: false });
    assert.deepEqual(p.opens, [[hash, '']]);
    assert.deepEqual(p.acks(), ['1']);
    assert.equal(p.pending(), null);
    await p.deliver({ revision: '2', route: 'lxmf:' + hash + ':0a1b', answer: false });
    assert.deepEqual(p.opens[1], [hash, '0a1b']);
});

test('A link waits behind the gate and opens once it can, within 30 s', async () => {
    const p = page({ gated: true });
    await flush();
    await p.deliver({ revision: '1', route: 'lxmf:' + hash, answer: false });
    assert.deepEqual(p.opens, []);
    assert.deepEqual(p.acks(), [], 'kept until it opens');
    await p.tick(100);
    assert.deepEqual(p.opens, []);
    p.gated = false;
    await p.tick(100);
    assert.deepEqual(p.opens, [[hash, '']]);
    assert.deepEqual(p.acks(), ['1']);
    const late = page({ gated: true });
    await flush();
    await late.deliver({ revision: '9', route: 'lxmf:' + hash, answer: false });
    for (let i = 0; i < 301; i++) await late.tick(100);
    late.gated = false;
    await late.tick(100);
    assert.deepEqual(late.opens, [], 'given up after 30 s');
});

test('A malformed route is dropped without opening anything', async () => {
    const p = page();
    await flush();
    for (const route of ['lxmf:' + hash.toUpperCase(), 'https://example.invalid', 'lxst:' + call + ':00', 'missed:abc', 'lrgp:session']) {
        await p.deliver({ revision: route, route, answer: false });
    }
    assert.deepEqual(p.opens, []);
    assert.deepEqual(p.views, []);
    assert.equal(p.acks().length, 5);
});

test('A call’s tap opens the caller’s conversation under CallKit’s ring, or Calls, and never answers', async () => {
    const p = page({ caller: hash, conversations: [{ hash }] });
    await flush();
    await p.deliver({ revision: '1', route: 'lxst:' + call, answer: false });
    assert.equal(p.refreshed, 1, 'the host’s call state first');
    assert.deepEqual(p.opens, [[hash, '']], 'the caller’s conversation');
    assert.deepEqual(p.views, [], 'never a ringing screen or another view');
    assert.deepEqual(p.calls.filter(c => /^voice_/.test(c[0])), [], 'no answer from the page');
    assert.equal(p.answered, undefined);
    assert.deepEqual(p.acks(), ['1']);
    for (const opts of [{ caller: hash, conversations: [] }, { caller: null }]) {
        const q = page(opts);
        await flush();
        await q.deliver({ revision: '1', route: 'lxst:' + call, answer: true });
        assert.deepEqual(q.opens, [], 'no conversation with this caller');
        assert.deepEqual(q.views, ['calls']);
        assert.equal(q.answered, undefined, 'an Answer is the shell’s, through CallKit');
    }
});

test('A counted message alert across conversations opens the list, closing an open conversation', async () => {
    const p = page();
    let popped = 0;
    p.context.RS.viewStack = { top: () => (popped ? null : { viewId: 'chat-detail' }), pop: () => { popped++; } };
    await flush();
    await p.deliver({ revision: '1', route: 'view:messages', answer: false });
    assert.deepEqual(p.views, ['message']);
    assert.equal(popped, 1);
    assert.deepEqual(p.opens, []);
    assert.deepEqual(p.acks(), ['1']);
    await p.deliver({ revision: '2', route: 'view:settings', answer: false });
    assert.deepEqual(p.views, ['message'], 'no other view');
    // A counted channel or game alert across rooms or games opens that tab.
    await p.deliver({ revision: '3', route: 'view:channels', answer: false });
    await p.deliver({ revision: '4', route: 'view:games', answer: false });
    assert.deepEqual(p.views, ['message', 'channels', 'games']);
});

test('A missed call’s Call back calls the caller; an Answer route answers only off iOS', async () => {
    const p = page();
    await flush();
    await p.deliver({ revision: '1', route: 'callback:' + hash, answer: false });
    assert.deepEqual(p.callbacks, [hash]);
    assert.deepEqual(p.acks(), ['1']);
    await p.deliver({ revision: '2', route: 'callback:' + hash.toUpperCase(), answer: false });
    assert.deepEqual(p.callbacks, [hash], 'a malformed one calls no one');
    // Android's Answer on the call notification (the route is never an iOS link's).
    const routing = page();
    await flush();
    assert.equal(await routing.context._routeNotificationTap({ extra: { route: 'answer:' + call } }), true);
    assert.equal(routing.answered, 1);
});

test('A missed call opens the caller’s conversation, or call history without one', async () => {
    const known = page({ conversations: [{ hash }] });
    await flush();
    await known.deliver({ revision: '1', route: 'missed:' + hash, answer: false });
    assert.deepEqual(known.opens, [[hash, '']]);
    assert.deepEqual(known.views, []);
    const unknown = page({ conversations: [{ hash: call }] });
    await flush();
    await unknown.deliver({ revision: '1', route: 'missed:' + hash, answer: false });
    assert.deepEqual(unknown.opens, []);
    assert.deepEqual(unknown.views, ['calls']);
});

test('Only iOS takes alert links, and a return to the page asks again', async () => {
    const other = page({ ios: false, pending: { revision: '1', route: 'lxmf:' + hash } });
    await flush();
    assert.deepEqual(other.calls, []);
    const p = page({ pending: { revision: '4', route: 'lxmf:' + hash } });
    await flush();
    assert.deepEqual(p.opens, [[hash, '']], 'a cold start’s link');
    await p.deliver({ revision: '5', route: 'lxmf:' + call, answer: false });
    p.docListeners.visibilitychange();
    await flush();
    assert.equal(p.opens.length, 2, 'the same link is opened once');
});

test('The system call screen’s answer and end reach the page’s call state', async () => {
    const listener = range(lxmf, "    RS.listen('ios_call_action', function(data) {", '    _voiceWatchHost();');
    const refresh = range(lxmf, 'function _voiceRefreshStatus() {', '\nwindow.voiceRefreshStatus');
    const state = { stopped: 0, rendered: 0, status: 0, listeners: {} };
    const context = {
        Promise,
        lxstVoiceState: { incoming: { link_id: call, status: 'ringing' } },
        _voiceScreen: { localEnd: false },
        _voiceStopRingtone: () => { state.stopped++; },
        _voiceIncomingIsExact: id => context.lxstVoiceState.incoming && context.lxstVoiceState.incoming.link_id === id,
        renderVoiceUi: () => { state.rendered++; },
        _voiceHandleUpdate: () => {},
        _voiceReadIosLaunch: () => Promise.resolve(false),
        document: { addEventListener() {}, documentElement: { classList: { remove() {} } } },
        RS: {
            listen: (name, fn) => { state.listeners[name] = fn; },
            invoke: name => { if (name === 'voice_status') state.status++; return Promise.resolve({ snapshot: null }); }
        }
    };
    vm.runInNewContext(refresh + '\n' + listener, context);
    state.listeners.ios_call_action({ action: 'mute', link_id: call });
    assert.equal(state.stopped, 0);
    assert.equal(context.lxstVoiceState.incoming.status, 'ringing');
    state.listeners.ios_call_action({ action: 'answer', link_id: 'ff'.repeat(16) });
    assert.equal(context.lxstVoiceState.incoming.status, 'ringing', 'another call stays ringing');
    state.listeners.ios_call_action({ action: 'answer', link_id: call });
    assert.equal(context.lxstVoiceState.incoming.status, 'answering');
    assert.equal(state.stopped, 2);
    assert.equal(context._voiceScreen.localEnd, false);
    state.listeners.ios_call_action({ action: 'end', link_id: call });
    assert.equal(state.stopped, 3);
    assert.equal(context._voiceScreen.localEnd, true, 'an end from the system call screen is this person’s, not a missed call');
    await flush();
    assert.equal(state.status, 4, 'each action reads the host’s state');
});

process.exitCode = 1;
(async () => {
    for (const { name, fn } of tests) {
        try {
            await fn();
        } catch (error) {
            console.error('FAIL ' + name);
            throw error;
        }
    }
    console.log('iOS alert link tests passed (' + tests.length + ')');
    process.exitCode = 0;
})().catch(error => {
    console.error(error);
    process.exit(1);
});
