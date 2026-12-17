#!/usr/bin/env node
// The call screen:
// lxmf.js's call state, the kit's ui-call-btn, and the strip's markup from index.html on the suites' DOM.
// Each state's markup, labels that say state, the address rule (8…4 for a name, 8…8 for a stranger,
// never all 32), a real spinner (never a letter), the controls' actions, the Audio route, how a call
// ends, Message with the call kept in its strip, and desktop's ringing dialog.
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
    const state = { now: 1795023660000, timers: [], calls: [], toasts: [], opened: [], route: [], phone: opts.phone !== false, outputs: opts.outputs || null };
    const listeners = {};
    const win = {
        addEventListener() {},
        matchMedia: () => ({ get matches() { return state.phone; }, addEventListener() {} })
    };
    const RS = {
        invoke(name, payload) {
            state.calls.push([name, payload && payload.args !== undefined ? payload.args : payload]);
            if (name === 'voice_call_audio_outputs') return state.outputs ? Promise.resolve(state.outputs) : Promise.reject(new Error('unknown command'));
            if (name === 'voice_set_microphone_muted') return Promise.resolve({ microphone_muted: payload.args.muted });
            if (name === 'voice_answer') return Promise.resolve({ status: 'connecting' });
            if (name === 'voice_call') return Promise.resolve({ requested_hash: payload.args.hash });
            if (name === 'voice_status' && opts.voiceStatus) return opts.voiceStatus();
            // As a host does: the call it last reported, or none.
            if (name === 'voice_status') return Promise.resolve({ running: true, snapshot: state.host || null });
            return Promise.resolve({ ok: true });
        },
        hostState: opts.whenReady ? { whenReady: () => opts.whenReady } : undefined,
        listen(name, fn) { listeners[name] = fn; return Promise.resolve(); },
        diag() {}
    };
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
    vm.runInContext(voice + '\n' + (wiring + routeListener).replace(/^ {4}/gm, ''), context, { filename: 'lxmf.js' });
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

test('A contact rings: the face, one status line, the 8…4 address, Decline and Answer', async () => {
    const h = page();
    await h.update(incoming(JO));
    const screen = h.screen();
    assert(screen, 'the screen shows');
    const dialog = screen.querySelector('[role="dialog"]');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(h.doc.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'Jo Lindqvist', 'the dialog is named by the person');
    assert(screen.querySelector('.ui-avatar.ui-avatar--112 svg'), 'the 112 px face');
    assert.equal(h.status(), 'Incoming call');
    assert.equal(screen.querySelector('.call-addr').textContent, 'f19a07c3…4f28');
    assert(!screen.querySelector('.call-note'), 'no caution for a contact');
    assert(!screen.querySelector('.ui-hash-copy, .ui-hash-btn'), 'no copy control on a call');
    assert.deepEqual(h.labels(), ['Decline', 'Answer']);
    assert(h.btn('decline').classList.contains('ui-call-btn--end'));
    assert(h.btn('answer').classList.contains('ui-call-btn--answer'));
    assert(!h.btn('minimise'), 'no Back to Ratspeak while ringing');
    assert(screen.querySelector('.call-row').classList.contains('call-pair'));
    assert.equal(screen.querySelector('.call-end').children.length, 0);
    assert(!screen.innerHTML.includes(JO), 'never the full address');
    assert.equal(h.doc.activeElement, dialog, 'focus moves into the dialog');
    assert(h.doc.body.classList.contains('call-screen-open'));
});

test('A stranger rings: Unknown caller, the 8…8 address, and one line of caution', async () => {
    const h = page();
    await h.update(incoming(STRANGER));
    const screen = h.screen();
    assert.equal(screen.querySelector('.call-name').textContent, 'Unknown caller');
    assert.equal(screen.querySelector('.call-addr').textContent, '2b9f40e6…6a1d8e03');
    assert.equal(screen.querySelector('.call-note').textContent, 'Not in your contacts. Answer only if you expect this call.');
    assert(!screen.innerHTML.includes(STRANGER));
    // The strip never prints the full address either.
    assert.equal(h.doc.getElementById('lxst-call-strip-title').textContent, 'Unknown caller');
});

test('Answer connects with a real spinner, and Escape declines a ringing call', async () => {
    const h = page();
    await h.update(incoming(JO));
    h.btn('answer').click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_answer'), [{ link_id: LINK }]);
    assert.equal(h.screen().getAttribute('data-call-phase'), 'connecting');
    const status = h.screen().querySelector('.call-status');
    assert.equal(status.textContent, 'Connecting…', 'no stray letter before the words');
    const spin = status.querySelector('.ui-spin');
    assert(spin && spin.classList.contains('ui-spin--ring') && spin.getAttribute('aria-hidden') === 'true', 'the kit’s ring spinner');
    assert.equal(spin.textContent, '');
    assert.deepEqual(h.labels(), ['Mute', 'Message', 'End']);
    assert(!h.btn('mute').disabled, 'Mute works from the first moment');
    assert(!h.btn('message').disabled, 'Message works at once');
    assert(h.btn('minimise'), 'Back to Ratspeak');
    assert.equal(h.btn('minimise').getAttribute('aria-label'), 'Back to Ratspeak');

    const g = page();
    await g.update(incoming(JO));
    g.screen().querySelector('[role="dialog"]').dispatchEvent(makeEvent('keydown', { key: 'Escape' }));
    await g.flush();
    assert.equal(g.invoked('voice_reject').length, 1);
    await g.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(!g.screen(), 'declining closes at once, with no Missed call');
});

test('Calling: Calling…, Ringing…, and Connecting… with the spinner; Message and End work', async () => {
    const h = page();
    h.run("_voiceStartCall('" + JO + "')");
    await h.flush();
    assert.deepEqual(h.invoked('voice_call'), [{ hash: JO }]);
    assert.equal(h.status(), 'Calling…');
    assert(h.screen().querySelector('.call-status .ui-spin'));
    await h.update(snapshot('ringing'));
    assert.equal(h.status(), 'Ringing…');
    await h.update(snapshot('connecting'));
    assert.equal(h.status(), 'Connecting…');
    assert.deepEqual(h.labels(), ['Mute', 'Message', 'End']);
    h.btn('end').click();
    await h.flush();
    assert.equal(h.invoked('voice_hangup').length, 1);
    assert.equal(h.status(), 'Ending…');
    assert(!h.screen().querySelector('.call-status .ui-spin'));
    await h.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(!h.screen(), 'a call this person cancels closes at once');
});

test('In a call: the timer, Mute → Muted on the same button, and the status region says each change once', async () => {
    const h = page();
    const live = h.doc.getElementById('lxst-call-status-live');
    await h.update(incoming(JO));
    assert.equal(h.doc.getElementById('lxst-call-announce').textContent, 'Incoming call');
    await inCall(h);
    assert.equal(h.status(), '4:12');
    assert.equal(h.doc.getElementById('lxst-call-announce').textContent, 'Connected');
    h.state.now += 1000;
    h.run('renderVoiceUi()');
    assert.equal(h.status(), '4:13');
    assert.equal(h.doc.getElementById('lxst-call-announce').textContent, 'Connected', 'the timer is never live');
    assert.equal(live.textContent, '', 'the modal screen speaks for itself');
    const mute = h.btn('mute');
    assert.equal(mute.getAttribute('aria-pressed'), 'false');
    assert.equal(mute.querySelector('.lbl').textContent, 'Mute');
    mute.focus();
    mute.click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_set_microphone_muted'), [{ muted: true }]);
    assert.equal(h.btn('mute'), mute, 'the same button, so focus stays');
    assert.equal(h.doc.activeElement, mute);
    assert.equal(mute.getAttribute('aria-pressed'), 'true');
    assert.equal(mute.querySelector('.lbl').textContent, 'Muted');
    assert(mute.querySelector('.disc .ui-ico'), 'the kit’s mic-off glyph');
    assert(!h.btn('speaker') && !h.btn('route'), 'no route where the shell holds none');
});

test('An audio problem rides on the timer, and Mute stays tappable without a microphone', async () => {
    const h = page();
    await inCall(h, null, { microphone: false });
    assert.equal(h.status(), '4:12 · No microphone');
    assert(!h.btn('mute').disabled, 'a missing microphone is shown as itself, never as a dead Mute');
    const g = page();
    await inCall(g, null, { speaker: false });
    assert.equal(g.status(), '4:12 · No sound');
});

test('The device says when the call has no microphone, for that call only', async () => {
    const h = page();
    await inCall(h);
    assert.equal(h.status(), '4:12');
    h.listeners.call_microphone_changed({ available: false });
    await h.flush();
    assert.equal(h.status(), '4:12 · No microphone', 'the host records, the iPhone does not');
    assert(!h.btn('mute').disabled);
    h.listeners.call_microphone_changed({ available: true });
    await h.flush();
    assert.equal(h.status(), '4:12');
    assert(!h.btn('mute').disabled);
    h.listeners.call_microphone_changed({ available: false });
    await h.update(established({ link_id: 'aa'.repeat(16) }));
    assert(!/No microphone/.test(h.status()), 'another call starts without the last one’s word');
});

test('Call shows in a conversation once a host answers, and again after the host comes back', async () => {
    let attached = false;
    let ready;
    const h = page({
        whenReady: new Promise(resolve => { ready = resolve; }),
        voiceStatus: () => (attached ? Promise.resolve({ running: true, snapshot: null })
            : Promise.reject(Object.assign(new Error('Ratspeak Core is not running'), { code: 'host_unavailable' })))
    });
    const call = () => h.doc.getElementById('lxst-call-btn');
    h.run('lxstVoiceState.available = false');
    h.run("lxmfActiveContact = '" + JO + "'");
    h.run('_voiceWatchHost(); renderVoiceUi()');
    await h.flush();
    assert.equal(h.invoked('voice_status').length, 0, 'nothing asked before a host answers (the iPhone’s link attaches after the page)');
    assert.equal(call().hidden, true);
    attached = true;
    ready();
    await h.flush();
    assert.equal(call().hidden, false, 'Call beside Options');
    assert.equal(call().getAttribute('aria-label'), 'Call Jo');
    attached = false;
    h.listeners.host_state({ state: 'ready' });
    await h.flush();
    assert.equal(call().hidden, true, 'a host that does not answer hides it');
    attached = true;
    h.listeners.host_state({ state: 'connecting' });
    await h.flush();
    assert.equal(call().hidden, true);
    h.listeners.host_state({ state: 'ready' });
    await h.flush();
    assert.equal(call().hidden, false, 'its return shows it again');
});

test('With nothing connected the route is a Speaker switch', async () => {
    const h = page({ bridge: true, outputs: { outputs: [{ id: 'receiver', kind: 'receiver', name: 'iPhone' }, { id: 'speaker', kind: 'speaker', name: 'Speaker' }], current: 'receiver' } });
    await inCall(h);
    assert.deepEqual(h.labels(), ['Mute', 'Speaker', 'Message', 'End']);
    const speaker = h.btn('speaker');
    assert.equal(speaker.getAttribute('aria-pressed'), 'false');
    assert(!speaker.hasAttribute('aria-haspopup'));
    speaker.click();
    await h.flush();
    assert.equal(h.run('lxstVoiceState.audioRoute'), 'speaker');
    assert.equal(h.btn('speaker').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(h.state.route[h.state.route.length - 1], ['start', 'speaker', LINK], 'the shell takes the speaker');
    await h.advance(300);
    assert.deepEqual(h.invoked('voice_restart_speaker'), [{ speakerphone: true }]);
    h.btn('speaker').click();
    await h.flush();
    assert.equal(h.run('lxstVoiceState.audioRoute'), 'earpiece');
    assert.deepEqual(h.state.route[h.state.route.length - 1], ['start', 'earpiece', LINK]);
});

test('With a headset the route names it and opens the Audio sheet; a choice routes there', async () => {
    const h = page({ bridge: true, outputs: AIRPODS });
    await inCall(h);
    const route = h.btn('route');
    assert(route, 'the route control');
    assert.equal(route.querySelector('.lbl').textContent, 'AirPods Pro');
    assert.equal(route.getAttribute('aria-label'), 'Audio: AirPods Pro');
    assert.equal(route.getAttribute('aria-haspopup'), 'menu');
    assert(!route.hasAttribute('aria-pressed'), 'the route is a menu, not a switch');
    route.click();
    await h.flush();
    const sheet = h.doc.querySelector('.ui-modal .ui-dialog.call-route-sheet');
    assert(sheet, 'the kit’s bottom sheet');
    assert.equal(sheet.querySelector('.ui-dialog-title').textContent, 'Audio');
    const items = Array.from(sheet.querySelectorAll('.ui-menu--sheet [role="menuitemradio"]'));
    assert.deepEqual(items.map(i => i.querySelector('.lbl').textContent), ['iPhone', 'Speaker', 'AirPods Pro']);
    assert.deepEqual(items.map(i => i.getAttribute('aria-checked')), ['false', 'false', 'true']);
    items[0].click();
    await h.flush();
    assert.equal(h.run('lxstVoiceState.audioRoute'), 'receiver', 'the iPhone over the headset');
    assert.deepEqual(h.state.route[h.state.route.length - 1], ['start', 'receiver', LINK]);
    // The shell now says the iPhone is in use; the control follows it.
    h.state.outputs = Object.assign({}, AIRPODS, { current: 'receiver' });
    await h.advance(300);
    assert.equal(h.btn('route').querySelector('.lbl').textContent, 'iPhone');
    assert.equal(h.btn('route').getAttribute('aria-label'), 'Audio: iPhone');
    // A chosen device that went away hands the call back to the default route.
    h.run("_voiceSetRoute('A1:B2')");
    await h.advance(300);
    h.state.outputs = { outputs: AIRPODS.outputs.slice(0, 2), current: 'receiver' };
    h.listeners.call_audio_route_changed();
    await h.flush();
    assert.equal(h.run('lxstVoiceState.audioRoute'), 'earpiece');
    assert(h.btn('speaker'), 'back to the Speaker switch');
});

test('Push to talk: Hold to talk takes Mute’s place, with the reason in one line', async () => {
    const h = page({ bridge: true, outputs: { outputs: [], current: null } });
    await inCall(h, { push_to_talk: true });
    assert.deepEqual(h.labels(), ['Speaker', 'Hold to talkUp to 10 seconds', 'Message', 'End']);
    const hold = h.btn('talk');
    assert(hold.classList.contains('ui-call-btn--hold'));
    assert.equal(hold.getAttribute('aria-pressed'), 'false');
    assert.equal(h.screen().querySelector('.call-note').textContent, 'The connection is slow, so one person talks at a time.');
    assert(h.screen().querySelector('.call-row').classList.contains('is-ptt'));
    hold.dispatchEvent(makeEvent('keydown', { key: ' ' }));
    await h.flush();
    assert.deepEqual(h.invoked('voice_set_talk')[0], { link_id: LINK, serial: 1, pressed: true });
    assert.equal(h.btn('talk'), hold, 'the held button is never replaced');
    assert.equal(hold.getAttribute('aria-pressed'), 'true');
    assert.equal(hold.querySelector('.lbl').textContent, 'TalkingRelease to stop');
    hold.dispatchEvent(makeEvent('keyup', { key: ' ' }));
    await h.flush();
    assert.equal(hold.getAttribute('aria-pressed'), 'false');
});

test('Message opens the conversation with the call in its strip; the strip brings the screen back', async () => {
    const h = page();
    await inCall(h);
    h.btn('message').click();
    await h.flush();
    assert.deepEqual(h.state.opened, [JO]);
    assert(!h.screen(), 'minimised');
    const strip = h.doc.getElementById('lxst-call-strip');
    assert(!strip.hidden);
    assert.equal(h.doc.getElementById('lxst-call-strip-title').textContent, 'Jo Lindqvist');
    assert.equal(h.doc.getElementById('lxst-call-strip-status').textContent, '4:12');
    const stripButtons = Array.from(strip.querySelectorAll('.ui-call-btn'), b => [b.getAttribute('data-call-act'), b.querySelector('.lbl').textContent]);
    assert.deepEqual(stripButtons, [['mute', 'Mute'], ['end', 'End']], 'the strip’s toggles are the kit’s call buttons');
    const main = strip.querySelector('.lxst-call-strip-main');
    assert.equal(main.getAttribute('role'), 'button');
    assert.equal(main.getAttribute('aria-label'), 'Back to the call with Jo Lindqvist');
    strip.querySelector('[data-call-act="mute"]').click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_set_microphone_muted'), [{ muted: true }]);
    assert(!h.screen(), 'a strip control acts in place');
    main.click();
    await h.flush();
    assert(h.screen(), 'a tap on the strip brings the screen back');
    h.btn('minimise').click();
    await h.flush();
    assert(!h.screen());
    main.dispatchEvent(makeEvent('keydown', { key: 'Enter' }));
    await h.flush();
    assert(h.screen(), 'and Enter on it');
});

test('A call that ends normally shows Call ended with its length, then closes', async () => {
    const h = page();
    await inCall(h);
    h.btn('end').click();
    await h.flush();
    await h.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(h.status(), 'Call ended · 4:12');
    assert.deepEqual(h.labels(), [], 'nothing to press');
    assert(!h.btn('minimise'));
    assert.equal(h.doc.getElementById('lxst-call-announce').textContent, 'Call ended');
    await h.advance(1400);
    assert(h.screen());
    await h.advance(200);
    assert(!h.screen(), 'held 1.5 s');

    const g = page();
    await inCall(g);
    g.btn('message').click();
    await g.flush();
    await g.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(!g.screen(), 'a minimised call that ends normally does not come back');
    const strip = g.doc.getElementById('lxst-call-strip');
    assert(!strip.hidden, 'the strip says it');
    assert(strip.classList.contains('is-ended'));
    assert.equal(g.doc.getElementById('lxst-call-strip-status').textContent, 'Call ended · 4:12');
    assert.equal(g.doc.getElementById('lxst-call-strip-title').textContent, 'Jo Lindqvist');
    assert.equal(strip.querySelectorAll('.ui-call-btn').length, 0, 'nothing to press');
    assert.deepEqual(g.state.toasts, [], 'no toast');
    await g.advance(1400);
    assert(!strip.hidden);
    await g.advance(200);
    assert(strip.hidden, 'held 1.5 s');
    assert(!g.screen());
});

test('A call that failed says how and waits for Close, Message, or Call again', async () => {
    const cases = [
        ['ringing', 'rejected', 'Declined'],
        ['ringing', 'busy', 'Busy'],
        ['ringing', null, 'No answer'],
        ['calling', null, 'No answer'],
        ['connecting', null, 'Could not connect']
    ];
    for (const [status, reason, word] of cases) {
        const h = page();
        h.run("_voiceStartCall('" + JO + "')");
        await h.flush();
        await h.update(snapshot(status));
        await h.update({ type: 'terminated', link_id: LINK, reason });
        assert.equal(h.status(), word, status + '/' + reason);
        assert.deepEqual(h.labels(), ['Close', 'Message', 'Call again'], word);
        assert(h.btn('again').classList.contains('ui-call-btn--answer'));
        await h.advance(5000);
        assert(h.screen(), word + ' is held');
    }
    const h = page();
    h.run("_voiceStartCall('" + JO + "')");
    await h.flush();
    await h.update(snapshot('ringing'));
    await h.update({ type: 'terminated', link_id: LINK, reason: 'rejected' });
    h.btn('again').click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_call'), [{ hash: JO }, { hash: JO }], 'Call again dials the same person');
    assert.equal(h.status(), 'Calling…');
    await h.update({ type: 'outgoing_failed', remote_identity: JO, remote_lxmf_destination: JO, message: 'No path to the destination' });
    assert.equal(h.status(), 'Could not connect');
    assert.deepEqual(h.state.toasts, [], 'the screen says it, not a toast');
    h.btn('message').click();
    await h.flush();
    assert.deepEqual(h.state.opened, [JO]);
    assert(!h.screen());

    const g = page();
    await g.update(incoming(JO));
    await g.update({ type: 'terminated', link_id: LINK, reason: null });
    assert.equal(g.status(), 'Missed call');
    g.btn('close').click();
    await g.flush();
    assert(!g.screen());

    const t = page();
    t.run("_voiceStartCall('" + JO + "')");
    await t.flush();
    t.run('_voiceHandleRingtoneTimeout()');
    await t.flush();
    assert.equal(t.status(), 'No answer', 'the outgoing ring timing out');
});

test('Desktop: a ringing call is a dialog with the same controls; the call itself stays in the strip', async () => {
    const h = page({ phone: false });
    await h.update(incoming(JO));
    const screen = h.screen();
    assert(screen.classList.contains('call-screen--dialog'));
    assert.deepEqual(h.labels(), ['Decline', 'Answer']);
    const strip = h.doc.getElementById('lxst-call-strip');
    assert.deepEqual(Array.from(strip.querySelectorAll('.ui-call-btn'), b => b.getAttribute('data-call-act')), ['decline', 'answer']);
    assert(!strip.querySelector('.lxst-call-strip-main').hasAttribute('role'), 'the strip is no button on desktop');
    h.btn('answer').click();
    await h.flush();
    assert(!h.screen(), 'answered: the strip holds the call');
    assert.equal(h.doc.getElementById('lxst-call-status-live').textContent, 'Connecting', 'the page’s region says it');
    await inCall(h);
    assert.deepEqual(Array.from(strip.querySelectorAll('.ui-call-btn'), b => b.getAttribute('data-call-act')), ['mute', 'end']);
    // A Mac's Mute is the host's (its microphone); its output is the system's, so no Speaker.
    strip.querySelector('[data-call-act="mute"]').click();
    await h.flush();
    assert.deepEqual(h.invoked('voice_set_microphone_muted'), [{ muted: true }]);
    assert.equal(strip.querySelector('[data-call-act="mute"]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(h.invoked('voice_call_audio_route'), []);
    await h.update({ type: 'terminated', link_id: LINK, reason: null });
    assert(!h.screen(), 'no ended screen on desktop');

    const g = page({ phone: false });
    g.run("_voiceStartCall('" + JO + "')");
    await g.flush();
    assert(!g.screen());
    await g.update({ type: 'outgoing_failed', remote_identity: JO, remote_lxmf_destination: JO, message: 'No path to the destination' });
    assert.deepEqual(g.state.toasts, ['Couldn’t start the call'], 'desktop keeps its toast, in our words');
});

test('The kit draws every control; the old call buttons and glyphs are gone', () => {
    assert(!/lxst-call-action|lxst-call-toggle|lxst-incoming-call|_voiceIcon\(/.test(lxmf + index), 'the old call buttons');
    const css = read('static/css/09-messaging.css');
    assert(!/lxst-call-action|lxst-call-toggle|lxst-incoming-call/.test(css));
    assert(!/<svg width=/.test(range(lxmf, 'var lxstVoiceState = {', 'function normalizeContactRecord(')), 'glyphs come from the kit');
    assert.match(css, /\.call-status \.ui-spin \{ width: 16px; height: 16px; \}/);
    assert.match(css, /\.lxst-call-strip-actions \.ui-call-btn \{ --d: 44px;/, '44 px targets in the strip');
    assert.match(css, /html\[data-text-scale-tier="xlarge"\] \.call-who \.ui-avatar--112 \{ --s: 64px; \}/, 'the face steps down at the largest text');
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.call-screen, \.call-screen--dialog \{ animation: none; \} \}/);
    assert.match(css, /\.call-who \{[^}]*overflow-y: auto;/, 'the face scrolls before the controls leave the screen');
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
    console.log('Call screen tests passed (' + tests.length + ')');
})();
