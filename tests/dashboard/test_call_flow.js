#!/usr/bin/env node
// The call flow on lxmf.js's
// call state and the call screen's real markup: on iPhone, in front, A rings the call named with Ratspeak's
// ring; behind, CallKit rings it and the page draws nothing (never two at once); an alert's link opens A
// first, before the host; answered from CallKit or an alert, A opens on Connecting…; Focus keeps the page's
// ring quiet. On Android the window shows over the lock screen with its call screen, `:alerts` alone rings,
// and the call service hears the call, its mute and who ended it. Mute and Speaker work from the first
// moment; a call's end and the host's errors are never toasts; ringback plays only while the far phone
// rings. A caller gives up after 30 s; Settings asks once for Android's lock-screen ring.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument, makeEvent } = require('./fixtures/mini_dom');

const root = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const lxmf = read('static/js/lxmf.js');
const index = read('index.html');
function range(source, start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert(from >= 0 && to > from, 'missing ' + start);
    return source.slice(from, to);
}
const voice = range(lxmf, 'var lxstVoiceState = {', 'function normalizeContactRecord(');
const wiring = range(lxmf, "    ['lxst-call-strip', 'lxst-call-global', 'lxst-call-side', 'calls-live'].forEach(function(id) {", '    // iOS: the system call screen answered');
const routeListener = range(lxmf, '    // iOS: a headset or Bluetooth device came or went', '    _voiceWatchHost();');
const ringListener = range(lxmf, '    // iOS: who rings a call, CallKit or this page', '    // iOS: a headset or Bluetooth device came or went');
const hangupListener = range(lxmf, '    // iOS: the system call screen answered', '    // iOS: who rings a call, CallKit or this page');
const markup = range(index, '<p class="ui-sr" role="status" aria-live="polite" id="lxst-call-status-live">', '\n\n    <div class="ui-modal shell-more-modal"') +
    '<div id="lxmf-chat">' + range(index, '<div class="lxst-call-strip" id="lxst-call-strip" hidden>', '<div class="msg-log-wrap">') + '</div>' +
    range(index, '<button type="button" class="ui-icon-btn" id="lxst-call-btn"', '</button>') + '</button>';

const JO = 'f19a07c3d84e2b6a7c51e09d3a6b4f28';
const STRANGER = '2b9f40e6c1a83d75f0e29b4c6a1d8e03';
const LINK = '7d1e0c55aa20447f9c3b81e6d2f04a19';
const AIRPODS = { outputs: [{ id: 'receiver', kind: 'receiver', name: 'iPhone' }, { id: 'speaker', kind: 'speaker', name: 'Speaker' },
    { id: 'A1:B2', kind: 'bluetooth', name: 'AirPods Pro' }], current: 'A1:B2' };

// The stub host's own view of the call, which `voice_status` answers.
function hostSees(state, data) {
    if (data.type === 'snapshot') state.host = data;
    if (data.type === 'incoming') state.host = { type: 'snapshot', active_call: { link_id: data.link_id, remote_identity: data.remote_identity, role: 'incoming', status: 'ringing' } };
    if (data.type === 'terminated' || data.type === 'outgoing_failed') state.host = { type: 'snapshot', active_call: null };
}

function page(opts = {}) {
    const doc = createDocument(markup);
    doc.visibilityState = opts.hidden ? 'hidden' : 'visible';
    if (opts.bootHold) doc.documentElement.classList.add('rs-boot-hold');
    const state = { now: 1795023660000, timers: [], calls: [], toasts: [], opened: [], route: [], phone: opts.phone !== false, outputs: opts.outputs || null };
    const listeners = {};
    const win = {
        addEventListener() {},
        matchMedia: () => ({ get matches() { return state.phone; }, addEventListener() {} }),
        __RATSPEAK_IOS__: !!opts.ios
    };
    state.rang = [];
    state.android = [];
    if (opts.android) {
        win.RatspeakAndroid = {
            callScreenShown: shown => state.android.push(['shown', shown]),
            callState: json => state.android.push(['state', json ? JSON.parse(json) : null])
        };
    }
    const RS = {
        invoke(name, payload) {
            state.calls.push([name, payload && payload.args !== undefined ? payload.args : payload]);
            if (opts.fail && opts.fail[name]) return Promise.reject(new Error(opts.fail[name]));
            if (name === 'voice_call_audio_outputs') return state.outputs ? Promise.resolve(state.outputs) : Promise.reject(new Error('unknown command'));
            if (name === 'voice_set_microphone_muted') return Promise.resolve({ microphone_muted: payload.args.muted });
            if (name === 'voice_answer' || name === 'ios_call_answer') return Promise.resolve({ status: 'connecting' });
            if (name === 'voice_call') return Promise.resolve({ requested_hash: payload.args.hash });
            if (name === 'voice_status' && opts.voiceStatus) return opts.voiceStatus();
            // As a host does: the call it last reported, or none.
            if (name === 'voice_status') return Promise.resolve({ running: true, snapshot: state.host || null });
            if (name === 'ios_call_ring_state') return Promise.resolve(opts.ring || null);
            if (name === 'ios_call_launch') return Promise.resolve(opts.launch || null);
            return Promise.resolve({ ok: true });
        },
        hostState: opts.whenReady ? { whenReady: () => opts.whenReady } : undefined,
        listen(name, fn) { listeners[name] = fn; return Promise.resolve(); },
        ringtones: { sync: s => state.rang.push(s.incoming ? 'incoming' : (s.active && s.active.role === 'outgoing' && s.active.status !== 'established' ? 'outgoing' : 'none')), stop() {} },
        diag() {}
    };
    if (opts.standalone !== undefined) RS.androidClient = { standalone: () => opts.standalone };
    if (opts.bridge) {
        RS.androidCallAudio = {
            primeCallAudioRoute: role => state.route.push(['prime', String(role)]),
            startCallAudioRoute: (role, link) => state.route.push(['start', String(role), String(link)]),
            stopCallAudioRoute: () => state.route.push(['stop'])
        };
    }
    win.RS = RS;
    win.window = win;
    const context = {
        window: win, document: doc, RS, console, Promise, Math, JSON, Object, Array, String, Number, Intl,
        Date: { now: () => state.now },
        setTimeout: (fn, ms) => { state.timers.push({ fn, at: state.now + (ms || 0) }); return state.timers.length; },
        clearTimeout: id => { if (state.timers[id - 1]) state.timers[id - 1].fn = () => {}; },
        setInterval: () => 1, clearInterval() {},
        requestAnimationFrame: fn => fn(),
        lxmfActiveContact: null,
        _conversationNameInfo: hash => (hash === JO ? { name: 'Jo Lindqvist', isHash: false } : { name: hash, isHash: true }),
        _applyChatHeaderPresence() {},
        showToast: message => state.toasts.push(message),
        openConversationWith: hash => state.opened.push(hash)
    };
    vm.createContext(context);
    vm.runInContext(read('static/js/ui_kit.js'), context, { filename: 'ui_kit.js' });
    vm.runInContext(voice + '\n' + (wiring + hangupListener + ringListener + routeListener).replace(/^ {4}/gm, ''), context, { filename: 'lxmf.js' });
    const run = expr => vm.runInContext(expr, context);
    run('lxstVoiceState.available = true');
    // Microtasks, then whatever was due by now (a paint's zero-delay timeout), until settled.
    const flush = async () => {
        for (let round = 0; round < 10; round++) {
            for (let i = 0; i < 20; i++) await Promise.resolve();
            const due = state.timers.filter(t => t.at <= state.now);
            if (!due.length) return;
            due.forEach(t => { state.timers.splice(state.timers.indexOf(t), 1); t.fn(); });
        }
    };
    const h = {
        doc, state, context, run, flush, listeners,
        ring: async data => { listeners.ios_call_ring(data); await flush(); },
        launch: async data => { listeners.ios_call_launch(data); await flush(); },
        update: async data => { hostSees(state, data); run('_voiceHandleUpdate(' + JSON.stringify(data) + ')'); await flush(); },
        advance: async ms => {
            const until = state.now + ms;
            for (;;) {
                const due = state.timers.filter(t => t.at <= until).sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                state.timers.splice(state.timers.indexOf(due), 1);
                state.now = due.at;
                due.fn();
                await flush();
            }
            state.now = until;
            await flush();
        },
        screen: () => doc.getElementById('lxst-call-screen'),
        btn: act => doc.querySelector('#lxst-call-screen [data-call-act="' + act + '"]'),
        labels: () => Array.from(doc.querySelectorAll('#lxst-call-screen .ui-call-btn .lbl'), l => l.textContent),
        status: () => doc.querySelector('#lxst-call-screen .call-status').textContent,
        invoked: name => JSON.parse(JSON.stringify(state.calls.filter(c => c[0] === name).map(c => c[1] === undefined ? null : c[1])))
    };
    return h;
}
const incoming = peer => ({ type: 'incoming', link_id: LINK, remote_identity: peer, remote_lxmf_destination: peer });
const snapshot = (status, extra) => ({ type: 'snapshot', active_call: Object.assign({ link_id: LINK, remote_identity: JO, remote_lxmf_destination: JO,
    role: 'outgoing', status, push_to_talk: false, ptt_input_serial: 0 }, extra || {}),
    audio: { running: true, microphone: true, speaker: true, microphone_muted: false } });
const established = extra => snapshot('established', Object.assign({ role: 'incoming' }, extra || {}));
async function inCall(h, extra, audio) {
    const snap = established(extra);
    if (audio) Object.assign(snap.audio, audio);
    await h.update(snap);
    h.state.now += 251000;
    h.run('renderVoiceUi()');
    await h.flush();
}


const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const callkit = { link_id: LINK, by: 'callkit', answering: false };
const page_ = (reason, answering) => ({ link_id: LINK, by: 'page', reason, answering: !!answering });

test('iPhone behind or locked: a ringing call draws nothing of ours; CallKit rings it', async () => {
    const h = page({ ios: true, hidden: true });
    await h.update(incoming(JO));
    assert(!h.screen(), 'no ringing screen before CallKit’s verdict');
    assert(!h.doc.body.classList.contains('call-screen-open'));
    assert.equal(h.state.rang.at(-1), 'none', 'no ring of ours either');
    assert(h.doc.getElementById('lxst-call-strip').hidden, 'nor a strip with Answer under CallKit');
    assert(h.doc.getElementById('lxst-call-global').hidden, 'nor the floating bar');
    await h.ring(callkit);
    assert(!h.screen(), 'CallKit rings it: never two at once');
    assert(h.doc.getElementById('lxst-call-strip').hidden);
    assert.equal(h.state.rang.at(-1), 'none');
    // The page's first look on load finds the same.
    const g = page({ ios: true, hidden: true, ring: callkit, voiceStatus: () => Promise.resolve({ running: true, snapshot: snapshot('ringing', { role: 'incoming' }) }) });
    g.run('_voiceProbeStatus()');
    await g.flush();
    assert(!g.screen());
});

test('iPhone in front: A rings the call, named, with Ratspeak’s ring, whatever CallKit holds; Focus keeps it silent', async () => {
    for (const verdict of [null, callkit, page_('failed')]) {
        const h = page({ ios: true });
        await h.update(incoming(JO));
        if (verdict) await h.ring(verdict);
        assert(h.screen(), 'CallKit draws nothing over an app in front');
        assert.equal(h.screen().getAttribute('data-call-phase'), 'ringing');
        assert.equal(h.doc.getElementById('lxst-call-name').textContent, 'Jo Lindqvist');
        assert.deepEqual(h.labels(), ['Decline', 'Answer']);
        assert.equal(h.state.rang.at(-1), 'incoming', 'one ring, Ratspeak’s');
    }
    const quiet = page({ ios: true });
    await quiet.update(incoming(JO));
    await quiet.ring(page_('filtered'));
    assert(quiet.screen());
    assert.equal(quiet.state.rang.at(-1), 'none', 'Focus filtered it: silent');
    // Leaving the front hands the ring to CallKit; coming back takes it again.
    const h = page({ ios: true });
    await h.update(incoming(JO));
    await h.ring(callkit);
    h.doc.visibilityState = 'hidden';
    h.run('renderVoiceUi()');
    assert(!h.screen());
    assert.equal(h.state.rang.at(-1), 'none');
    h.doc.visibilityState = 'visible';
    h.run('renderVoiceUi()');
    assert(h.screen());
    assert.equal(h.state.rang.at(-1), 'incoming');
    // A stranger the host names by their announce: named too.
    const s = page({ ios: true });
    await s.update(Object.assign(incoming(STRANGER), { remote_name: 'Sam' }));
    assert.equal(s.doc.getElementById('lxst-call-name').textContent, 'Sam');
    const u = page({ ios: true });
    await u.update(Object.assign(incoming(STRANGER), { remote_name: '2b9f40..1d8e03' }));
    assert.equal(u.doc.getElementById('lxst-call-name').textContent, 'Unknown caller', 'a short address is no name');
});

test('iPhone: an alert’s call link paints A first, ringing and named, before the host; the host’s call takes over', async () => {
    const h = page({ ios: true, bootHold: true, launch: { link_id: LINK, name: 'Jo Lindqvist', from: JO, answer: false } });
    await h.flush();
    assert(h.screen(), 'the first paint is A');
    assert(!h.doc.documentElement.classList.contains('rs-boot-hold'), 'the hold lifts once A is drawn');
    assert.equal(h.screen().getAttribute('data-call-phase'), 'ringing');
    assert.equal(h.doc.getElementById('lxst-call-name').textContent, 'Jo Lindqvist');
    assert(h.screen().classList.contains('is-over-gate'), 'above the host gate');
    const css = read('static/css/09-messaging.css');
    assert.match(css, /\.call-screen\.is-over-gate \{ z-index: calc\(var\(--z-host-gate\) \+ 2\); \}/);
    assert.match(css, /html\.rs-boot-hold body > :not\(\.call-screen\) \{ visibility: hidden; animation: rs-boot-reveal 0s linear 1\.5s forwards; \}/,
        'only A paints under the hold, which lifts by itself after 1.5 s');
    assert.equal(h.state.rang.at(-1), 'incoming');
    await h.update(incoming(JO));
    assert.equal(h.screen().getAttribute('data-call-phase'), 'ringing');
    assert(!h.run('lxstVoiceState.incoming.seeded'), 'the host’s call now');
    // Answer from the alert: Connecting…; Hide callers: no one is named.
    const a = page({ ios: true, launch: { link_id: LINK, name: null, from: null, answer: true } });
    await a.flush();
    assert.equal(a.screen().getAttribute('data-call-phase'), 'connecting');
    assert.equal(a.doc.getElementById('lxst-call-name').textContent, 'Ratspeak call');
    assert(!a.screen().querySelector('.call-note'), 'no stranger’s caution for a hidden caller');
    // A link that rang out before the host showed it goes with its event.
    const g = page({ ios: true });
    await g.launch({ link_id: LINK, name: 'Jo Lindqvist', from: JO, answer: false });
    assert(g.screen());
    await g.launch(null);
    assert(!g.screen());
    // No link: the hold lifts on the page as it is.
    const n = page({ ios: true, bootHold: true });
    await n.flush();
    assert(!n.screen());
    assert(!n.doc.documentElement.classList.contains('rs-boot-hold'));
    // Answering before the host attached waits for it.
    let attach;
    const w = page({ ios: true, whenReady: new Promise(resolve => { attach = resolve; }), launch: { link_id: LINK, name: 'Jo Lindqvist', from: JO, answer: false } });
    await w.flush();
    w.btn('answer').click();
    await w.flush();
    assert.deepEqual(w.invoked('ios_call_answer'), [], 'not before the host');
    attach();
    await w.flush();
    assert.deepEqual(w.invoked('ios_call_answer'), [{ link_id: LINK }], 'through the shell, which starts it as CallKit’s');
    assert.deepEqual(w.invoked('voice_answer'), [], 'never straight to the host on iOS');
    // Refused: our words, and it rings again.
    const r = page({ ios: true, fail: { ios_call_answer: 'host_unavailable' }, launch: { link_id: LINK, name: 'Jo Lindqvist', from: JO, answer: false } });
    await r.flush();
    r.btn('answer').click();
    await r.flush();
    assert.deepEqual(r.state.toasts, ['Couldn’t answer']);
    assert.equal(r.screen().getAttribute('data-call-phase'), 'ringing');
    // Android and desktop answer at the host.
    const d = page({ launch: null });
    await d.update(incoming(JO));
    d.btn('answer').click();
    await d.flush();
    assert.deepEqual(d.invoked('voice_answer').map(a => a.link_id).length, 1);
    assert.deepEqual(d.invoked('ios_call_answer'), []);
});

test('iPhone: the route has one owner: CallKit’s speaker button, a headset or a tap here move it, the page shows what it says and never sends its copy back', async () => {
    const PHONE = { outputs: [{ id: 'receiver', kind: 'receiver', name: 'iPhone' }, { id: 'speaker', kind: 'speaker', name: 'Speaker' }] };
    const said = (role, extra) => Object.assign({ current: role === 'speaker' ? 'speaker' : 'receiver', role, volume: 80 }, PHONE, extra || {});
    const h = page({ ios: true, bridge: true, outputs: said('earpiece') });
    await inCall(h);
    const sent = () => h.invoked('voice_call_audio_route').map(a => a.action + ':' + a.role);
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'false');
    // CallKit's own speaker button moved it, in the background: the push alone shows it, with no read.
    const reads = h.invoked('voice_call_audio_outputs').length;
    h.listeners.call_audio_route_changed(said('speaker'));
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true', 'Speaker follows CallKit');
    assert.equal(h.invoked('voice_call_audio_outputs').length, reads, 'the push is the truth');
    assert.deepEqual(sent(), [], 'CallKit’s choice is never sent back');
    assert.deepEqual(h.state.route, [], 'nor through the bridge');
    // Renders for a minute, as the timer ticks: nothing is set again from the page’s copy.
    for (let i = 0; i < 6; i++) { h.state.now += 11000; h.run('renderVoiceUi()'); await h.flush(); }
    assert.deepEqual(sent(), []);
    assert.deepEqual(h.state.route, []);
    // The tap turns off what is shown: the opposite of the speaker, to the route's owner.
    const invoke = h.context.RS.invoke;
    let chosen;
    h.context.RS.invoke = (name, payload) => name === 'voice_call_audio_route'
        ? (h.state.calls.push([name, payload.args]), new Promise(resolve => { chosen = resolve; }))
        : invoke(name, payload);
    h.btn('speaker').click();
    await h.flush();
    assert.deepEqual(sent(), ['start:earpiece'], 'the toggle reads the truth');
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'false');
    // A word from before the choice, landing before the owner answers, is not shown; its answer is.
    h.listeners.call_audio_route_changed(said('speaker'));
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'false', 'an older word never undoes a tap');
    h.state.outputs = said('earpiece');
    chosen({ applied: true });
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'false');
    h.context.RS.invoke = invoke;
    // A read that started before the tap is dropped too.
    const pending = [];
    h.context.RS.invoke = (name, payload) => {
        h.state.calls.push([name, payload && payload.args]);
        if (name === 'voice_call_audio_outputs') return new Promise(resolve => { pending.push(resolve); });
        return Promise.resolve({ ok: true });
    };
    h.listeners.call_audio_route_changed();
    h.btn('speaker').click();
    await h.flush();
    pending[0](said('earpiece'));
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true', 'the stale list is dropped');
    pending.at(-1)(said('speaker'));
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true');
    // A headset arriving moves it off the speaker, as iOS routes a call.
    h.listeners.call_audio_route_changed(said('earpiece'));
    await h.flush();
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'false');
    // Android's button is the page's choice, as before (Telecom's endpoint is routed to it).
    const a = page({ android: true, bridge: true, outputs: said('speaker') });
    await inCall(a);
    assert.equal(a.btn('speaker').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(a.invoked('voice_call_audio_route'), [], 'Android routes through its bridge');
});

test('iPhone: a failed choice goes back and says so; the speaker at its lowest step says Volume low', async () => {
    const PHONE = { outputs: [{ id: 'receiver', kind: 'receiver', name: 'iPhone' }, { id: 'speaker', kind: 'speaker', name: 'Speaker' }] };
    const f = page({ ios: true, bridge: true, outputs: Object.assign({ current: 'receiver', role: 'earpiece', volume: 80 }, PHONE),
        fail: { voice_call_audio_route: 'boom' } });
    await inCall(f);
    f.btn('speaker').click();
    await f.flush();
    assert.equal(f.btn('speaker').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(f.state.toasts, ['Couldn’t switch to Speaker']);
    const h = page({ ios: true, bridge: true, outputs: Object.assign({ current: 'receiver', role: 'earpiece', volume: 80 }, PHONE) });
    await inCall(h);
    assert(!/Volume low/.test(h.status()));
    h.listeners.call_audio_route_changed(Object.assign({ current: 'speaker', role: 'speaker', volume: 6 }, PHONE));
    await h.flush();
    assert(/· Volume low$/.test(h.status()), h.status());
    h.listeners.call_audio_route_changed(Object.assign({ current: 'speaker', role: 'speaker', volume: 50 }, PHONE));
    await h.flush();
    assert(!/Volume low/.test(h.status()), 'gone once the volume is up');
});

test('iPhone behind: where CallKit cannot ring, A’s ringing screen shows, silent when Focus filtered it', async () => {
    for (const reason of ['unavailable', 'failed']) {
        const h = page({ ios: true, hidden: true });
        await h.update(incoming(JO));
        await h.ring(page_(reason));
        assert(h.screen(), reason);
        assert.equal(h.screen().getAttribute('data-call-phase'), 'ringing');
        assert.deepEqual(h.labels(), ['Decline', 'Answer']);
        assert.equal(h.state.rang.at(-1), 'incoming', reason + ' rings with Ratspeak’s tone');
        assert(!h.doc.getElementById('lxst-call-strip').hidden, 'the strip too');
    }
    const quiet = page({ ios: true, hidden: true });
    await quiet.update(incoming(JO));
    await quiet.ring(page_('filtered'));
    assert(quiet.screen(), 'Focus: the screen shows');
    assert.equal(quiet.state.rang.at(-1), 'none', 'and stays silent');
    // Another call's verdict decides nothing for this one.
    const other = page({ ios: true, hidden: true });
    await other.update(incoming(JO));
    await other.ring(Object.assign(page_('failed'), { link_id: 'ff'.repeat(16) }));
    assert(!other.screen());
});

test('iPhone: answered from CallKit or an alert, A opens on Connecting…, never ringing', async () => {
    const h = page({ ios: true });
    await h.update(incoming(JO));
    await h.ring(Object.assign({}, callkit, { answering: true }));
    assert(h.screen());
    assert.equal(h.screen().getAttribute('data-call-phase'), 'connecting');
    assert.equal(h.status(), 'Connecting…');
    // A host snapshot still saying ringing keeps it connecting.
    await h.update(snapshot('ringing', { role: 'incoming' }));
    assert.equal(h.screen().getAttribute('data-call-phase'), 'connecting');
    await h.update(established());
    assert.equal(h.screen().getAttribute('data-call-phase'), 'call');
    // Answered from an alert before the page loaded: its first look shows Connecting….
    const g = page({ ios: true, ring: Object.assign({}, callkit, { answering: true }),
        voiceStatus: () => Promise.resolve({ running: true, snapshot: snapshot('ringing', { role: 'incoming' }) }) });
    g.run('_voiceProbeStatus()');
    await g.flush();
    assert.equal(g.screen().getAttribute('data-call-phase'), 'connecting');
});

test('iPhone: a call CallKit rang behind ends where it rang; one the page rang shows Missed call', async () => {
    const h = page({ ios: true, hidden: true });
    await h.update(incoming(JO));
    await h.ring(callkit);
    await h.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(!h.screen(), 'Ratspeak Core’s missed alert and Calls say it');
    const g = page({ ios: true, hidden: true });
    await g.update(incoming(JO));
    await g.ring(page_('failed'));
    await g.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(g.screen());
    assert.equal(g.status(), 'Missed call');
    const f = page({ ios: true });
    await f.update(incoming(JO));
    await f.ring(callkit);
    await f.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(f.status(), 'Missed call', 'in front, A rang it');
    // Elsewhere the page always rang it.
    const a = page();
    await a.update(incoming(JO));
    assert(a.screen(), 'Android and desktop ring on the page');
    await a.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(a.status(), 'Missed call');
});

test('Android: over the lock screen with the call screen, and the call service hears the call', async () => {
    const h = page({ android: true });
    await h.update(incoming(JO));
    assert.deepEqual(h.state.android, [['shown', true]], 'ringing: over the lock screen, no service yet');
    assert.equal(h.state.rang.at(-1), 'none', '`:alerts` alone rings, the window showing it or not');
    // Without Ratspeak Core nothing binds `:alerts`, so the page rings.
    const s = page({ android: true, standalone: true });
    await s.update(incoming(JO));
    assert.equal(s.state.rang.at(-1), 'incoming', 'standalone rings on the page');
    const c = page({ android: true, standalone: false });
    await c.update(incoming(JO));
    assert.equal(c.state.rang.at(-1), 'none', 'with Ratspeak Core `:alerts` rings');
    h.btn('answer').click();
    await h.flush();
    assert.deepEqual(h.state.android.at(-1), ['state', { link: LINK, name: 'Jo Lindqvist', address: JO, incoming: true, since: 0, muted: false, ending: false }]);
    await inCall(h);
    const live = h.state.android.filter(e => e[0] === 'state').at(-1)[1];
    assert.equal(live.since, 1795023660000, 'the timer from the answer');
    const before = h.state.android.length;
    h.run('renderVoiceUi()');
    assert.equal(h.state.android.length, before, 'told only on a change');
    h.btn('mute').click();
    await h.flush();
    assert.equal(h.state.android.filter(e => e[0] === 'state').at(-1)[1].muted, true, 'Telecom mirrors the host’s mute');
    assert.equal(h.state.android.filter(e => e[0] === 'state').at(-1)[1].ending, false, 'the other side may end it');
    await h.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.deepEqual(h.state.android.filter(e => e[0] === 'state').at(-1), ['state', null]);
    await h.advance(1600);
    assert.deepEqual(h.state.android.filter(e => e[0] === 'shown').at(-1), ['shown', false], 'the lock screen back once it closed');
    // Calling: the service holds it from the dial, without a timer.
    const g = page({ android: true });
    g.run("_voiceStartCall('" + JO + "')");
    await g.flush();
    const dial = g.state.android.filter(e => e[0] === 'state').at(-1)[1];
    assert.equal(dial.incoming, false);
    assert.equal(dial.since, 0);
    g.btn('end').click();
    await g.flush();
    const states = g.state.android.filter(e => e[0] === 'state');
    assert.equal(states.at(-2)[1].ending, true, 'this person ended it: LOCAL');
    assert.deepEqual(states.at(-1), ['state', null], 'and the host, still finding the way, holds no call: it ends');
});

test('Mute and Speaker work from the first moment, and hold once the call connects', async () => {
    const h = page({ android: true, bridge: true });
    h.run("_voiceStartCall('" + JO + "')");
    await h.flush();
    assert.equal(h.status(), 'Calling…');
    assert.deepEqual(h.labels(), ['Mute', 'Speaker', 'Message', 'End']);
    assert(!h.btn('mute').disabled && !h.btn('speaker').disabled, 'live while dialling');
    h.btn('mute').click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_set_microphone_muted'), [{ muted: true }]);
    h.btn('speaker').click();
    await h.advance(300);
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(h.state.route.at(-1).slice(0, 2), ['prime', 'speaker'], 'the route follows before the link');
    const ringing = snapshot('ringing');
    ringing.audio = null;
    await h.update(ringing);
    assert.equal(h.status(), 'Ringing…');
    assert.equal(h.btn('mute').getAttribute('aria-pressed'), 'true', 'the link’s arrival keeps it');
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true');
    await h.update(snapshot('established', { audio: undefined }));
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true', 'Speaker holds once connected');
    assert.equal(h.btn('mute').getAttribute('aria-pressed'), 'false', 'mute follows the host, which holds it');
    const m = page();
    m.run("_voiceStartCall('" + JO + "')");
    await m.flush();
    m.btn('mute').click();
    await m.flush();
    const live = snapshot('established');
    live.audio.microphone_muted = true;
    await m.update(live);
    assert.equal(m.btn('mute').getAttribute('aria-pressed'), 'true', 'a mute set while dialling, held by the host');
    // Answered and connecting: the same.
    const a = page();
    await a.update(incoming(JO));
    a.btn('answer').click();
    await a.flush();
    assert(!a.btn('mute').disabled);
    a.btn('mute').click();
    await a.flush();
    assert.deepEqual(a.invoked('voice_set_microphone_muted'), [{ muted: true }]);
    // A new call starts unmuted.
    await m.update({ type: 'terminated', link_id: LINK, reason: null });
    m.run("_voiceStartCall('" + JO + "')");
    await m.flush();
    assert.equal(m.btn('mute').getAttribute('aria-pressed'), 'false');
});

test('A call’s end and the host’s errors are never toasts; only a tap that failed says so, in our words', async () => {
    const h = page();
    await inCall(h);
    await h.update({ type: 'error', message: 'no active call' });
    await h.update({ type: 'error', message: 'active call is on a different link' });
    assert.deepEqual(h.state.toasts, [], 'the host’s words never show');
    assert.equal(h.run('lxstVoiceState.lastError'), 'active call is on a different link', 'kept for diagnostics');
    const f = page({ fail: { voice_hangup: 'no active call', voice_set_microphone_muted: 'boom' } });
    await inCall(f);
    f.btn('mute').click();
    await f.flush();
    assert.deepEqual(f.state.toasts, ['Couldn’t mute']);
    f.btn('end').click();
    await f.flush();
    assert.deepEqual(f.state.toasts, ['Couldn’t mute', 'Couldn’t end the call'], 'a failed end with the call still on says so');
    assert(!f.btn('end').disabled, 'and End works again');
    await f.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(f.status(), 'Call ended · 4:12');
    for (const [name, act, words] of [['voice_answer', 'answer', 'Couldn’t answer'], ['voice_call', null, 'Couldn’t start the call']]) {
        const g = page({ phone: false, fail: { [name]: 'line is busy' } });
        if (act) {
            await g.update(incoming(JO));
            g.btn(act).click();
        } else {
            g.run("_voiceStartCall('" + JO + "')");
        }
        await g.flush();
        assert.deepEqual(g.state.toasts, [words], name);
    }
});

test('End always ends: iPhone ends through the shell, a host that never answers fails in our words, and every control has a deadline', async () => {
    // iPhone: End and Decline go to the shell, which ends CallKit's call itself if the host cannot.
    const h = page({ ios: true });
    await inCall(h);
    h.btn('end').click();
    await h.flush();
    assert.deepEqual(h.invoked('ios_call_end'), [{ link_id: LINK }]);
    assert.deepEqual(h.invoked('voice_hangup'), [], 'not straight to the host');
    const d = page({ ios: true });
    await d.update(incoming(JO));
    d.btn('decline').click();
    await d.flush();
    assert.deepEqual(d.invoked('ios_call_end'), [{ link_id: LINK }]);
    // Desktop and Android end at the host.
    const a = page({ android: true, bridge: true });
    await inCall(a);
    a.btn('end').click();
    await a.flush();
    assert.equal(a.invoked('voice_hangup').length, 1);
    // A host that never answers: End shows Ending…, then fails in our words and works again.
    const stuck = page({ ios: true });
    await inCall(stuck);
    const invoke = stuck.context.RS.invoke;
    stuck.context.RS.invoke = (name, payload) => name === 'ios_call_end' || name === 'voice_set_microphone_muted'
        ? (stuck.state.calls.push([name, payload && payload.args]), new Promise(() => {}))
        : invoke(name, payload);
    stuck.btn('end').click();
    await stuck.flush();
    assert(stuck.btn('end').disabled, 'Ending…');
    await stuck.advance(7900);
    assert.deepEqual(stuck.state.toasts, [], 'not yet');
    await stuck.advance(200);
    assert.deepEqual(stuck.state.toasts, ['Couldn’t end the call']);
    assert(!stuck.btn('end').disabled, 'End works again');
    stuck.btn('mute').click();
    await stuck.advance(8100);
    assert.deepEqual(stuck.state.toasts, ['Couldn’t end the call', 'Couldn’t mute'], 'Mute has the same deadline');
    assert.equal(stuck.btn('mute').getAttribute('aria-pressed'), 'false', 'and goes back');
    // A failed end after the call already went says nothing.
    const gone = page({ ios: true });
    await inCall(gone);
    let fail;
    gone.context.RS.invoke = (name, payload) => name === 'ios_call_end'
        ? new Promise((_, reject) => { fail = reject; })
        : Promise.resolve({ ok: true });
    gone.btn('end').click();
    await gone.flush();
    await gone.update({ type: 'terminated', link_id: LINK, reason: null });
    fail(new Error('host_unavailable'));
    await gone.flush();
    assert.deepEqual(gone.state.toasts, []);
});

test('Ringback plays only while the far phone rings, keyed by the call', () => {
    const source = read('static/js/voice_ringtones.js');
    const played = [];
    const context = { window: { RS: { diag() {}, androidCallAudio: {
        playCallRingtone: mode => { played.push('play:' + mode); return true; },
        stopCallRingtone: () => played.push('stop')
    } } }, Math, Promise, Float32Array, setTimeout: () => 1, clearTimeout() {} };
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(source, context);
    const rings = context.window.RS.ringtones;
    rings.sync({ active: { link_id: null, remote_identity: JO, remote_lxmf_destination: JO, role: 'outgoing', status: 'calling' } });
    assert.deepEqual(played, [], 'Calling… is silent');
    rings.sync({ active: { link_id: null, remote_identity: JO, remote_lxmf_destination: JO, role: 'outgoing', status: 'ringing' } });
    rings.sync({ active: { link_id: LINK, remote_identity: JO, remote_lxmf_destination: JO, role: 'outgoing', status: 'ringing' } });
    assert.deepEqual(played, ['play:outgoing'], 'the link arriving does not restart it');
    rings.sync({ active: { link_id: LINK, remote_identity: JO, remote_lxmf_destination: JO, role: 'outgoing', status: 'connecting' } });
    assert.equal(played.at(-1), 'stop');
});

test('A caller gives up after 30 s', async () => {
    const source = read('static/js/voice_ringtones.js');
    assert.match(source, /var OUTGOING_TIMEOUT_MS = 30000;/);
    const timers = [];
    let timedOut = 0;
    const context = { window: { RS: { diag() {} } }, Math, Promise, Float32Array, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} };
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(source, context);
    const rings = context.window.RS.ringtones;
    rings.setHandlers({ onOutgoingTimeout: () => { timedOut++; } });
    rings.sync({ active: { link_id: LINK, role: 'outgoing', status: 'ringing' } });
    const timeout = timers.find(t => t.ms >= 1000);
    assert.equal(timeout.ms, 30000);
    timeout.fn();
    assert.equal(timedOut, 1);
});

const pending = peer => ({ type: 'outgoing_pending', remote_identity: peer, remote_lxmf_destination: peer });

test('A dial whose end never comes gives up after 30 s, in our words', async () => {
    // Desktop: the host took the dial and said nothing more (a refused dial, a lost end).
    const d = page({ phone: false });
    d.run("_voiceStartCall('" + JO + "')");
    await d.flush();
    await d.update(pending(JO));
    await d.advance(31900);
    assert(d.run('lxstVoiceState.active'), 'the host gets its 30 s and a moment');
    assert.deepEqual(d.invoked('voice_hangup'), []);
    await d.advance(100);
    assert.equal(d.run('lxstVoiceState.active'), null, 'Calling… is gone');
    assert.deepEqual(d.state.toasts, ['Couldn’t start the call']);
    assert.equal(d.invoked('voice_hangup').length, 1, 'and the host lets it go too');
    // Phone, never reached: Could not connect, which the host's cancel of it leaves alone.
    const n = page();
    n.run("_voiceStartCall('" + JO + "')");
    await n.flush();
    await n.update(pending(JO));
    await n.advance(32000);
    assert.equal(n.status(), 'Could not connect');
    await n.update({ type: 'outgoing_failed', remote_identity: JO, remote_lxmf_destination: JO, message: 'cancelled' });
    assert.equal(n.status(), 'Could not connect', 'held for Close, Message or Call again');
    assert.deepEqual(n.state.toasts, []);
    // Phone, reached and ringing out (a silent rejection looks so): No answer.
    const r = page();
    r.run("_voiceStartCall('" + JO + "')");
    await r.flush();
    await r.update(snapshot('ringing'));
    await r.advance(32000);
    assert.equal(r.status(), 'No answer');
    await r.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(r.status(), 'No answer', 'a late end changes nothing');
    // A call that connected, or one the host already ended, is left alone.
    const c = page();
    c.run("_voiceStartCall('" + JO + "')");
    await c.flush();
    await c.update(snapshot('established'));
    await c.advance(40000);
    assert.equal(c.run('lxstVoiceState.active.status'), 'established');
    assert.deepEqual(c.invoked('voice_hangup'), []);
    const e = page();
    e.run("_voiceStartCall('" + JO + "')");
    await e.flush();
    await e.update(snapshot('ringing'));
    await e.update({ type: 'terminated', link_id: LINK, reason: 'busy' });
    await e.advance(40000);
    assert.equal(e.status(), 'Busy');
    assert.deepEqual(e.invoked('voice_hangup'), []);
});

test('End always finishes: once the host holds no call, the call screen ends without waiting for its word', async () => {
    // A dial the host is still finding a way for, or never took: closes at once.
    for (const phone of [true, false]) {
        const h = page({ phone });
        h.run("_voiceStartCall('" + JO + "')");
        await h.flush();
        await h.update(pending(JO));
        h.run('_voiceHangupCall()');
        await h.flush();
        assert.equal(h.run('lxstVoiceState.active'), null, phone ? 'phone' : 'desktop');
        assert(!h.screen(), 'a call this person cancels closes at once');
        assert.deepEqual(h.invoked('voice_status').length >= 1, true, 'asked the host');
    }
    // A call the host still holds stays Ending… while it does, then ends with it.
    const h = page();
    await inCall(h);
    h.btn('end').click();
    await h.flush();
    assert.equal(h.status(), 'Ending…');
    await h.advance(1500);
    assert.equal(h.status(), 'Ending…', 'the host still has it');
    h.state.host = { type: 'snapshot', active_call: null };
    await h.advance(1500);
    assert.match(h.status(), /^Call ended · 4:\d\d$/);
    // A host that keeps answering with the call: the end stands by the command's deadline.
    const stuck = page();
    await inCall(stuck);
    stuck.btn('end').click();
    await stuck.flush();
    await stuck.advance(7400);
    assert.equal(stuck.status(), 'Ending…');
    await stuck.advance(1600);
    assert.match(stuck.status(), /^Call ended · 4:\d\d$/);
    // The host's own word that it holds none (its answer to a hang-up that met no call) ends it too.
    const told = page();
    await inCall(told);
    told.context.RS.invoke = name => (name === 'voice_hangup' ? new Promise(() => {}) : Promise.resolve({ ok: true }));
    told.btn('end').click();
    await told.flush();
    assert.equal(told.status(), 'Ending…');
    await told.update({ type: 'snapshot', active_call: null, audio: null });
    assert.equal(told.status(), 'Call ended · 4:12', 'it ended, and says so');
    // Decline settles the same way.
    const dec = page();
    await dec.update(incoming(JO));
    dec.state.host = { type: 'snapshot', active_call: null };
    dec.btn('decline').click();
    await dec.flush();
    assert(!dec.screen());
    assert.equal(dec.run('lxstVoiceState.incoming'), null);
});

test('Answer reaches the host however long the audio checks take, and one the host never answers fails in our words', async () => {
    // A microphone or playback check that never settles (a prompt left open) holds nothing back.
    for (const stuck of ['mediaPermissions', 'audioPlayback']) {
        const h = page({ phone: false });
        if (stuck === 'mediaPermissions') h.context.RS.mediaPermissions = { ensure: () => new Promise(() => {}) };
        else h.context.RS.audioPlayback = { ensure: () => new Promise(() => {}) };
        await h.update(incoming(JO));
        h.run('_voiceAnswerCall()');
        await h.flush();
        await h.advance(4900);
        assert.deepEqual(h.invoked('voice_answer'), [], stuck + ': still checking');
        await h.advance(5200);
        assert.deepEqual(h.invoked('voice_answer'), [{ link_id: LINK }], stuck + ': answered all the same');
        // The dial waits no longer either.
        const d = page({ phone: false });
        if (stuck === 'mediaPermissions') d.context.RS.mediaPermissions = { ensure: () => new Promise(() => {}) };
        else d.context.RS.audioPlayback = { ensure: () => new Promise(() => {}) };
        d.run("_voiceStartCall('" + JO + "')");
        await d.flush();
        await d.advance(10100);
        assert.deepEqual(d.invoked('voice_call'), [{ hash: JO }], stuck + ': dialled');
    }
    // A host that takes Answer and never replies: back to ringing with our words, Answer works again.
    const h = page({ phone: false });
    const invoke = h.context.RS.invoke;
    h.context.RS.invoke = (name, payload) => name === 'voice_answer'
        ? (h.state.calls.push([name, payload && payload.args]), new Promise(() => {}))
        : invoke(name, payload);
    await h.update(incoming(JO));
    h.run('_voiceAnswerCall()');
    await h.flush();
    assert.equal(h.run('lxstVoiceState.incoming.status'), 'answering');
    await h.advance(8100);
    assert.equal(h.run('lxstVoiceState.incoming.status'), 'ringing');
    assert.deepEqual(h.state.toasts, ['Couldn’t answer']);
});

test('A call service that stops ends the call on screen', async () => {
    const h = page();
    await inCall(h);
    await h.update({ type: 'service', enabled: true, running: false });
    assert.equal(h.status(), 'Call ended · 4:12');
    assert.equal(h.run('lxstVoiceState.active'), null);
    const d = page();
    d.run("_voiceStartCall('" + JO + "')");
    await d.flush();
    await d.update(snapshot('ringing'));
    await d.update({ type: 'service', enabled: true, running: false });
    assert.equal(d.status(), 'No answer');
});

test('Android Settings asks once for the lock-screen ring, while alerts are on and Android withholds it', () => {
    const settings = read('static/js/settings.js');
    const init = range(settings, "var CALL_LOCK_SCREEN_ASKED = 'ratspeak_call_lock_screen_asked';", '// Existing installs get the same one-time');
    const html = range(index, '<div class="ui-prop settings-prop-stack" id="settings-row-call-lock-screen" hidden>', '</div></div><p class="ui-help" id="settings-notifications-none"') + '</div></div>';
    assert.match(html, /<span class="ui-prop-label" id="settings-call-lock-screen-label">Show calls on the lock screen<\/span>/);
    assert.match(html, /Android needs your permission to ring Ratspeak calls over the lock screen\./);
    const doc = createDocument(html);
    const stored = {};
    let allowed = false;
    let opened = 0;
    const docListeners = {};
    doc.addEventListener = (type, fn) => { docListeners[type] = fn; };
    doc.visibilityState = 'visible';
    const context = {
        window: { RatspeakAndroid: { fullScreenCallsAllowed: () => allowed, openFullScreenCallSettings: () => { opened++; return true; } } },
        document: doc,
        localStorage: { getItem: k => stored[k] || null, setItem: (k, v) => { stored[k] = v; } }
    };
    vm.createContext(context);
    vm.runInContext(init + '\nvar ask = _initCallLockScreen(document.getElementById("settings-row-call-lock-screen"), document.getElementById("settings-call-lock-screen-allow"), document.getElementById("settings-call-lock-screen-later"));', context);
    const row = doc.getElementById('settings-row-call-lock-screen');
    assert(row.hidden, 'hidden until alerts say on');
    vm.runInContext('ask.visible(true)', context);
    assert(!row.hidden);
    doc.getElementById('settings-call-lock-screen-allow').click();
    assert.equal(opened, 1, 'Allow opens Android’s setting');
    allowed = true;
    docListeners.visibilitychange();
    assert(row.hidden, 'granted on the way back');
    allowed = false;
    vm.runInContext('ask.visible(false)', context);
    assert(row.hidden, 'alerts off');
    vm.runInContext('ask.visible(true)', context);
    assert(!row.hidden);
    doc.getElementById('settings-call-lock-screen-later').click();
    assert(row.hidden, 'Not now');
    vm.runInContext('ask.visible(true)', context);
    assert(row.hidden, 'asked once');
    // Elsewhere there is no row to show.
    const none = { window: {}, document: doc, localStorage: context.localStorage };
    vm.createContext(none);
    vm.runInContext(init + '\nvar ask = _initCallLockScreen(null, null, null); ask.visible(true);', none);
});

(async () => {
    for (const { name, fn } of tests) {
        try {
            await fn();
        } catch (error) {
            console.error('FAIL ' + name);
            console.error(error);
            process.exit(1);
        }
    }
    console.log('Call flow tests passed (' + tests.length + ')');
})();

test('Ratspeak Core going away mid-call ends the call screen within 2 s, in our words', async () => {
    // A dial still ringing: Could not connect.
    const h = page();
    h.run('_voiceWatchHost()');
    h.run("_voiceStartCall('" + JO + "')");
    await h.flush();
    await h.update(pending(JO));
    h.listeners.host_state({ state: 'absent' });
    await h.advance(1900);
    assert(h.screen(), 'a moment’s gap keeps the call');
    await h.advance(200);
    assert.equal(h.status(), 'Could not connect');
    // Back in time, nothing ends.
    const back = page();
    back.run('_voiceWatchHost()');
    await inCall(back);
    back.listeners.host_state({ state: 'absent' });
    await back.advance(1000);
    back.listeners.host_state({ state: 'ready' });
    await back.advance(2000);
    assert.match(back.status(), /^\d+:\d\d$/, 'still in the call');
    // Core restarted within the 2 s (Android rebinds a force-stopped Core at once): the new host has no call, so
    // the screen ends it on the host's return instead of counting on.
    const restarted = page();
    restarted.run('_voiceWatchHost()');
    await inCall(restarted);
    restarted.listeners.host_state({ state: 'absent' });
    await restarted.advance(1000);
    restarted.state.host = null;
    restarted.listeners.host_state({ state: 'ready' });
    await restarted.advance(100);
    assert.match(restarted.status(), /^Call ended · 4:\d\d$/, 'a host that came back without the call ends it');
    // A ready that follows no outage (a repeated ready) never ends a call, whatever the host's status says.
    const first = page();
    first.run('_voiceWatchHost()');
    await inCall(first);
    first.state.host = null;
    first.listeners.host_state({ state: 'ready' });
    await first.advance(100);
    assert.match(first.status(), /^\d+:\d\d$/, 'no outage, nothing ends');
    // A connected call that loses Core ends as a call.
    const live = page();
    live.run('_voiceWatchHost()');
    await inCall(live);
    live.listeners.host_state({ state: 'absent' });
    await live.advance(2100);
    assert.match(live.status(), /^Call ended · 4:\d\d$/);
});
