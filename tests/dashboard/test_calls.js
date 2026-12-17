#!/usr/bin/env node
// Calls over the design frames' call log (mock.js CALLS): grouped by day, the words for
// each outcome, a missed call's name in the danger ink, the missed count on the sidebar item, the phone
// Menu's Calls row and the Menu tab, opening Calls marks them seen, and Calls is in the navigation only
// once the host has calls. On the desktop
// the conversation opens in Calls' own detail area, the newest call's on entry.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const kit = fs.readFileSync(path.join(js, 'ui_kit.js'), 'utf8');
const calls = fs.readFileSync(path.join(js, 'calls.js'), 'utf8');

// Wednesday 18 Nov 2026, 9:41 local, as in the frames.
const NOW = new Date(2026, 10, 18, 9, 41).getTime();
class FixedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(NOW); }
    static now() { return NOW; }
}
const today = new Date(2026, 10, 18).getTime() / 1000;
const at = (day, h, m) => today - day * 86400 + h * 3600 + m * 60;
const peer = name => (name + '0'.repeat(32)).slice(0, 32).replace(/[^0-9a-f]/g, 'a');
const record = (name, day, h, m, direction, outcome, mins) => ({ id: day * 100 + h, peer: peer(name), name, direction, outcome,
    started_at: at(day, h, m), duration_secs: (mins || 0) * 60, seen: outcome !== 'missed' });
const CALLS = [
    record('Alice Moreau', 0, 9, 12, 'incoming', 'answered', 4), record('Kenji Watanabe', 0, 8, 47, 'incoming', 'missed'),
    record('Priya Raman', 0, 7, 58, 'outgoing', 'answered', 12), record('Noor Haddad', 1, 18, 20, 'outgoing', 'no_answer'),
    record('Tomás Herrera', 1, 16, 5, 'incoming', 'answered', 23), record('Lena Fischer', 1, 11, 30, 'incoming', 'declined'),
    record('Juniper', 2, 19, 15, 'outgoing', 'failed')
];

// Just enough of a node tree to move the conversation between the two views.
class Node {
    constructor(id) { this.id = id; this.parentNode = null; this.children = []; }
    insertBefore(node, ref) {
        if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
        const at = ref ? this.children.indexOf(ref) : -1;
        this.children.splice(at === -1 ? this.children.length : at, 0, node);
        node.parentNode = this;
        return node;
    }
    appendChild(node) { return this.insertBefore(node, null); }
    get nextSibling() { const c = this.parentNode.children; return c[c.indexOf(this) + 1] || null; }
    get previousSibling() { const c = this.parentNode.children; return c[c.indexOf(this) - 1] || null; }
}

function el(id) {
    return Object.assign(new Node(id), {
        hidden: false, textContent: '', innerHTML: '', attrs: {},
        setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; }
    });
}

function harness(opts) {
    opts = opts || {};
    const ids = {};
    ['calls-scroll', 'calls-off', 'nav-calls-count', 'bs-calls-count', 'calls-search-wrap', 'calls-search', 'calls-search-clear'].forEach(id => { ids[id] = el(id); });
    // New call: the title's button and the phone's floating one.
    const newButtons = [el('calls-new-btn'), el('calls-fab')];
    // Desktop: Messages' layout holds the conversation; Calls' split holds its own detail area.
    const messages = new Node('lxmf-layout'), callsSplit = new Node('calls-split');
    if (opts.desk) {
        ids['lxmf-chat-area'] = messages.appendChild(el('lxmf-chat-area'));
        messages.appendChild(new Node('after-chat'));
        ids['calls-detail'] = callsSplit.appendChild(el('calls-detail'));
        ids['calls-idle'] = el('calls-idle');
    }
    // The sidebar item and the Menu's Calls row; the Menu tab takes the count from RS.shell (nav.js).
    const navItem = el('nav-calls'), row = el('menu-calls');
    navItem.hidden = row.hidden = true;
    const menuTab = [];
    const listeners = {}, events = {}, invoked = [], pickers = [];
    const stored = Object.assign({}, opts.stored || {});
    let missed = opts.missed == null ? 1 : opts.missed;
    const replies = Object.assign({
        voice_status: () => (opts.voice === false ? Promise.reject(new Error('unknown command')) : { enabled: opts.enabled !== false, running: true }),
        api_call_history: () => ({ calls: opts.calls || CALLS.slice().reverse(), missed_unseen: missed }),
        call_log_mark_seen: () => { missed = 0; return { missed_unseen: 0 }; }
    }, opts.replies || {});
    const state = { view: opts.view || 'peers', opened: [], dialled: [], messages, callsSplit };
    const context = {
        console, Math, Number, Array, Object, String, JSON, Promise, isFinite, Intl, Date: FixedDate,
        setTimeout, clearTimeout,
        window: { matchMedia: () => ({ matches: false }), innerWidth: 1280, innerHeight: 800 },
        document: {
            readyState: 'complete', body: null,
            addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            getElementById: id => ids[id] || null,
            createComment: text => new Node('#' + text),
            querySelector: sel => (sel === '#bottom-sheet [data-view="calls"]' ? row : null),
            querySelectorAll: sel => (sel === '#sidebar [data-view="calls"], #bottom-sheet [data-view="calls"]' ? [navItem, row]
                : sel === '#view-calls [data-call-new]' ? newButtons : [])
        },
        localStorage: { getItem: k => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = String(v); } },
        MutationObserver: function() { this.observe = () => {}; },
        isViewActive: v => v === state.view,
        isCompactLayout: () => !!opts.phone,
        openConversationWith: (hash, options) => state.opened.push(options ? [hash, options] : hash),
        _voiceStartCall: hash => state.dialled.push(hash),
        openPersonPicker: o => pickers.push(o)
    };
    context.window.window = context.window;
    context.window.document = context.document;
    vm.createContext(context);
    vm.runInContext(kit + '\nthis.RS = window.RS; this.identityAvatar = identityAvatar;', context);
    context.RS.invoke = (name, args) => {
        invoked.push([name, args]);
        try { return Promise.resolve(replies[name](args || {})); } catch (e) { return Promise.reject(e); }
    };
    context.RS.listen = (name, fn) => { events[name] = fn; return Promise.resolve(); };
    context.RS.shell = { setMissedCalls: n => menuTab.push(n) };
    vm.runInContext(calls, context, { filename: 'calls.js' });
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    return {
        ids, navItem, row, menuTab, invoked, stored, state, events, settle, context, newButtons, pickers, listeners,
        html: () => ids['calls-scroll'].innerHTML,
        click(target) { listeners.click.forEach(fn => fn({ target })); },
        enter() { state.view = 'calls'; context.RS.calls.enter(); }
    };
}

// A clicked element inside the Calls view, found by its data attribute.
function target(attr, value) {
    const node = {
        closest: sel => (sel === '[' + attr + ']' ? node : null),
        getAttribute: () => value
    };
    return node;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('the log groups by day, newest first, with the frames\' words', async () => {
    const h = harness();
    await h.settle();
    const html = h.html();
    const captions = [...html.matchAll(/<p class="ui-caption" role="presentation">([^<]+)<\/p>/g)].map(m => m[1]);
    assert.deepEqual(captions, ['Today', 'Yesterday', 'Monday'], 'the kit\'s day labels');
    const words = [...html.matchAll(/<span class="t">([^<]+)<\/span>/g)].map(m => m[1]);
    assert.deepEqual(words, ['Incoming · 4 min', 'Missed', 'Outgoing · 12 min', 'No answer', 'Incoming · 23 min', 'Declined', 'Couldn’t connect']);
    const times = [...html.matchAll(/<span class="ui-time"[^>]*>([^<]+)<\/span>/g)].map(m => m[1]);
    assert.deepEqual(times.slice(0, 3).map(t => /^\d{1,2}:\d{2}( [AP]M)?$/.test(t)), [true, true, true], 'today shows the time');
    assert.deepEqual(times.slice(3), ['Yesterday', 'Yesterday', 'Yesterday', 'Mon']);
    assert.equal((html.match(/calls-row is-missed/g) || []).length, 1, 'only the missed call takes the danger ink');
    assert.match(html, /is-missed" data-call-open="[^"]+" data-call-id="[^"]+" aria-label="Kenji Watanabe, Missed, [^"]+\. Open the conversation"/);
    assert.match(html, /aria-label="Call Alice Moreau"/, 'each row has its call-back button');
    for (const glyph of ['phone-incoming', 'phone-outgoing', 'phone-missed']) {
        assert(html.includes(h.context.RS.kit.icon(glyph, 'calls-dir')), glyph + ' marks a direction');
    }
});

test('missed calls badge the sidebar item, the Menu\'s Calls row and the Menu tab; opening Calls marks them seen', async () => {
    const h = harness();
    await h.settle();
    assert.equal(h.navItem.hidden, false, 'a host with calls shows Calls');
    assert.equal(h.row.hidden, false, 'in the sidebar and in the Menu');
    assert.equal(h.stored.ratspeak_calls_seen, '1', 'and remembers it, so Calls stays');
    assert.equal(h.ids['nav-calls-count'].hidden, false);
    assert.equal(h.ids['nav-calls-count'].textContent, '1');
    assert.equal(h.ids['nav-calls-count'].attrs['aria-label'], '1 missed');
    assert.equal(h.ids['bs-calls-count'].hidden, false);
    assert.equal(h.ids['bs-calls-count'].textContent, '1');
    assert.equal(h.row.attrs['aria-label'], 'Calls, 1 missed');
    assert.equal(h.menuTab[h.menuTab.length - 1], 1, 'the Menu tab carries the count');
    assert.equal(h.invoked.filter(c => c[0] === 'call_log_mark_seen').length, 0, 'not seen until opened');
    h.enter();
    await h.settle();
    const seen = h.invoked.filter(c => c[0] === 'call_log_mark_seen');
    assert.equal(seen.length, 1);
    assert.equal(seen[0][1].until, NOW / 1000, 'everything up to now');
    assert.equal(h.ids['nav-calls-count'].hidden, true, 'the badge clears');
    assert.equal(h.ids['bs-calls-count'].hidden, true);
    assert.equal(h.row.attrs['aria-label'], 'Calls');
    assert.equal(h.menuTab[h.menuTab.length - 1], 0, 'and the Menu tab\'s');
});

test('call_log_changed brings the list with the count, wherever Calls is; entering reads it again', async () => {
    // As seen on a Mac: one call listed, then four that rang here while another view showed.
    let rows = [record('Pixel', 0, 8, 47, 'outgoing', 'no_answer')];
    let missed = 0;
    const h = harness({ desk: true, replies: {
        api_call_history: () => ({ calls: rows.slice().reverse(), missed_unseen: missed }),
        call_log_mark_seen: () => { missed = 0; return { missed_unseen: 0 }; }
    } });
    await h.settle();
    const loads = () => h.invoked.filter(c => c[0] === 'api_call_history').length;
    const items = () => (h.html().match(/class="calls-item"/g) || []).length;
    assert.equal(items(), 1);
    for (let i = 0; i < 4; i++) {
        rows = rows.concat([Object.assign(record('Pixel', 0, 9, i, 'incoming', 'missed'), { id: 900 + i })]);
        missed++;
        h.events.call_log_changed({ missed_unseen: missed });
        await h.settle();
    }
    assert.equal(h.ids['nav-calls-count'].textContent, '4');
    assert.equal(items(), 5, 'the list keeps up with its count');
    assert.deepEqual(h.invoked.filter(c => c[0] === 'call_log_mark_seen'), [], 'seen only once Calls shows');
    // A change whose word never came: entering asks the host again.
    rows = rows.concat([Object.assign(record('Pixel', 0, 9, 30, 'incoming', 'answered', 2), { id: 950 })]);
    const before = loads();
    h.enter();
    await h.settle();
    assert.equal(loads(), before + 1);
    assert.equal(items(), 6);
    assert.equal(h.ids['nav-calls-count'].hidden, true, 'and marks them seen');
});

test('a row opens the conversation; the phone button calls back', async () => {
    const h = harness();
    await h.settle();
    h.context.document.getElementById = id => (id === 'view-calls' ? { contains: () => true } : h.ids[id] || null);
    h.click(target('data-call-open', 'aa'));
    assert.deepEqual(h.state.opened, ['aa']);
    assert.deepEqual(h.state.dialled, [], 'a row tap never calls');
    h.click(target('data-call-back', 'bb'));
    assert.deepEqual(h.state.dialled, ['bb']);
});

test('desktop: Calls opens no conversation; its detail area says No active call and offers New call', async () => {
    const h = harness({ desk: true, view: 'calls' });
    h.enter();
    await h.settle();
    assert.deepEqual(h.state.opened, [], 'nothing opens on entry');
    assert.match(h.ids['calls-idle'].innerHTML, /<p class="ui-empty-title">No active call<\/p>/);
    assert.match(h.ids['calls-idle'].innerHTML, /When you’re on a call, it shows here\./);
    assert.match(h.ids['calls-idle'].innerHTML, /data-call-new>/);
    assert.equal(h.ids['lxmf-chat-area'].parentNode, h.state.messages, 'the conversation stays in Messages');
    h.context.document.getElementById = id => (id === 'view-calls' ? { contains: () => true } : h.ids[id] || null);
    h.click(target('data-call-open', 'aa'));
    assert.deepEqual(h.state.opened, ['aa'], 'a row opens the conversation in Messages');
});

test('desktop with no calls: the list says so; New call is the detail area\'s', async () => {
    const h = harness({ desk: true, view: 'calls', calls: [], missed: 0 });
    await h.settle();
    assert.match(h.html(), /<p class="ui-empty-title">No calls yet<\/p>/);
    assert.doesNotMatch(h.html(), /data-call-new/);
    assert.match(h.ids['calls-idle'].innerHTML, /data-call-new>/);
});

test('phone: a row pushes the conversation, as today', async () => {
    const h = harness({ desk: true, phone: true, view: 'calls' });
    await h.settle();
    assert.deepEqual(h.state.opened, [], 'nothing opens on entry');
    h.context.document.getElementById = id => (id === 'view-calls' ? { contains: () => true } : h.ids[id] || null);
    h.click(target('data-call-open', 'aa'));
    assert.deepEqual(h.state.opened, ['aa']);
    assert.equal(h.ids['lxmf-chat-area'].parentNode, h.state.messages);
});

test('the live call fills desktop Calls; away from it, the sidebar card shows it', () => {
    const nav = fs.readFileSync(path.join(js, 'nav.js'), 'utf8');
    const lxmf = fs.readFileSync(path.join(js, 'lxmf.js'), 'utf8');
    const html = fs.readFileSync(path.join(js, '..', '..', 'index.html'), 'utf8');
    assert.doesNotMatch(nav, /releaseChat/, 'Calls no longer borrows the conversation');
    assert.match(lxmf, /var shown = !!model && model\.phase !== 'ringing';/, 'the detail area is the call except while it rings (the dialog)');
    assert.match(lxmf, /if \(_voiceIsPhone\(\) \|\| view === 'calls' \|\| \(view === 'message' && lxmfActiveContact\)\) side\.hidden = true;/);
    assert.match(nav, /currentView = viewId;\n[^\n]*\n\s*if \(typeof renderVoiceUi === 'function'\) renderVoiceUi\(\);/, 'the card follows the view');
    assert(html.includes('<section class="ui-detail calls-detail" id="calls-detail" aria-label="Call"><div class="calls-idle ui-fill" id="calls-idle"></div><div class="call-panel calls-live" id="calls-live" hidden></div></section>'));
    assert(html.indexOf('id="lxst-call-side"') < html.indexOf('<div class="shell-foot">'), 'the card sits above you');
});

test('no calls yet: the empty state', async () => {
    const h = harness({ calls: [], missed: 0, phone: true });
    await h.settle();
    assert.match(h.html(), /<p class="ui-empty-title">No calls yet<\/p>/);
    assert.match(h.html(), /<p class="ui-empty-body">Call a contact, or anyone by their LXMF address\.<\/p>/);
    assert.match(h.html(), /data-call-new>/);
    assert.equal(h.ids['calls-off'].hidden, true);
});

test('a host without calls: no Calls row, unless one had them before (then a notice)', async () => {
    const fresh = harness({ voice: false });
    await fresh.settle();
    assert.equal(fresh.row.hidden, true, 'no Calls in the Menu');
    assert.equal(fresh.navItem.hidden, true);
    const before = harness({ voice: false, stored: { ratspeak_calls_seen: '1' } });
    await before.settle();
    assert.equal(before.row.hidden, false, 'once a build reports calls, Calls stays');
    assert.equal(before.ids['calls-off'].hidden, false, 'Calls are off on this device.');
    const disabled = harness({ enabled: false });
    await disabled.settle();
    assert.equal(disabled.ids['calls-off'].hidden, false, 'a stopped voice service shows the notice too');
});

test('New call: the title, the phone button and the empty state open the picker, recent callers first', async () => {
    const h = harness({ desk: true, view: 'calls' });
    await h.settle();
    h.context.document.getElementById = id => (id === 'view-calls' ? { contains: () => true } : h.ids[id] || null);
    h.click({ closest: sel => (sel === '[data-call-new]' ? {} : null) });
    assert.equal(h.pickers.length, 1);
    const pick = h.pickers[0];
    assert.equal(pick.title, 'New call');
    assert.equal(pick.scan, false, 'no contact-card scan in a call picker');
    assert.equal(pick.recent.map(p => p.name).join(), 'Alice Moreau,Kenji Watanabe,Priya Raman,Noor Haddad,Tomás Herrera,Lena Fischer,Juniper', 'newest callers first, once each');
    pick.onPick('bb');
    assert.deepEqual(h.state.dialled, ['bb'], 'picking someone calls them');
    assert.equal(h.newButtons.every(b => b.disabled === false), true);
});

test('calls off: nothing offers New call', async () => {
    const h = harness({ enabled: false, phone: true, calls: [] });
    await h.settle();
    assert.equal(h.newButtons.every(b => b.disabled === true), true, 'the title and phone buttons are disabled');
    assert.match(h.html(), /data-call-new disabled>/, 'and the empty state\'s');
    h.context.RS.calls.newCall();
    assert.equal(h.pickers.length, 0);
});

test('search filters by name or address, and says when nothing matches', async () => {
    const h = harness({ phone: true, view: 'calls' });
    await h.settle();
    assert.equal(h.ids['calls-search-wrap'].hidden, false);
    const type = value => h.listeners.input.forEach(fn => fn({ target: { id: 'calls-search', value } }));
    type('kenji');
    assert.match(h.html(), /Kenji Watanabe/);
    assert.doesNotMatch(h.html(), /Alice Moreau/);
    assert.equal(h.ids['calls-search-clear'].hidden, false);
    type('zzz');
    assert.match(h.html(), /No calls match “zzz”/);
    type('');
    assert.match(h.html(), /Alice Moreau/);
    assert.equal(h.ids['calls-search-clear'].hidden, true);
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try { await fn(); console.log('  ok  ' + name); } catch (e) { failures++; console.error('FAIL  ' + name); console.error(e); }
    }
    if (failures) { console.error(failures + ' failure(s)'); process.exit(1); }
    console.log('all ' + tests.length + ' Calls checks passed');
})();
