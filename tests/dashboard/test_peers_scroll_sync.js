#!/usr/bin/env node
// The Peers list renders only the rows around its scroller's position. That window must follow where the
// scroller really is, with no scroll event: a hidden view's scroller loses its place, and the list can
// shrink under it. On the old code the list showed its title and an empty area until a scroll.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const js = name => fs.readFileSync(path.join(root, 'static', 'js', name), 'utf8');
const peersSource = js('peers.js');
const stateSource = js('state.js');
const navSource = js('nav.js');
const constantsSource = js('constants.js');

function slice(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
function between(source, from, to) {
    const start = source.indexOf(from);
    assert(start >= 0, from);
    const end = source.indexOf(to, start);
    assert(end >= 0, to);
    return source.slice(start, end + to.length);
}

// --- A scroller and list laid out from the rendered markup: heights, the flex gap, the scroll clamp.
const GAP = 2;
const rowHeights = { header: 32, base: 48, status: 60, note: 64 };
const viewport = { width: 390, height: 700 };
let viewShown = true;

function parseChildren(html) {
    const children = [];
    const re = /<(div|button)\b([^>]*?)style="height:([\d.]+)px"/g;
    let m;
    while ((m = re.exec(html))) {
        const attrs = m[2];
        const cls = (attrs.match(/class="([^"]*)"/) || [])[1] || '';
        const index = (attrs.match(/data-peer-index="(\d+)"/) || [])[1];
        children.push({ cls, index: index === undefined ? null : Number(index), height: Number(m[3]) });
    }
    let top = 0;
    children.forEach((c, i) => { c.top = top; top += c.height + (i < children.length - 1 ? GAP : 0); });
    return { children, height: top };
}

const list = {
    html: '',
    layout: { children: [], height: 0 },
    get clientWidth() { return viewShown ? viewport.width : 0; },
    render(html) { this.html = html; this.layout = parseChildren(html); scroller.clamp(); },
    set innerHTML(html) { this.render(html); },
    get innerHTML() { return this.html; },
    addEventListener() {},
    appendChild() {},
    querySelectorAll(selector) {
        assert.equal(selector, '[data-peer-index]:not(.is-pinned)');
        return this.layout.children
            .filter(c => c.index !== null && !/\bis-pinned\b/.test(c.cls))
            .map(c => ({ dataset: { peerIndex: String(c.index) }, offsetTop: viewShown ? c.top : 0, offsetHeight: viewShown ? c.height : 0 }));
    }
};

const pendingScrollEvents = [];
const scroller = {
    top: 0,
    listeners: [],
    _ptrAttached: false,
    get clientHeight() { return viewShown ? viewport.height : 0; },
    get scrollTop() { return viewShown ? this.top : 0; },
    set scrollTop(value) {
        if (!viewShown) return;
        const before = this.top;
        this.top = value;
        this.clamp();
        if (this.top !== before) pendingScrollEvents.push(true);
    },
    // Layout clamps silently, as a hidden or shrunk scroller does.
    clamp() { this.top = Math.max(0, Math.min(this.top, list.layout.height - viewport.height)); },
    addEventListener(type, fn) { if (type === 'scroll') this.listeners.push(fn); }
};

function userScroll(to) {
    scroller.top = to;
    scroller.clamp();
    scroller.listeners.forEach(fn => fn.call(scroller));
}

// --- The page around peers.js.
let rafQueue = [];
const docListeners = {};
const winListeners = {};
const viewPeers = { classList: { contains: name => name === 'active' && viewShown } };
let peers = [];
let ptrRefresh = null;

function probe() {
    const kid = h => ({ getBoundingClientRect: () => ({ height: h }) });
    return {
        className: '', style: {}, setAttribute() {}, remove() {},
        set innerHTML(_) {},
        children: [kid(rowHeights.header), kid(rowHeights.base), kid(rowHeights.status), kid(rowHeights.note)]
    };
}

const document = {
    hidden: false,
    documentElement: {},
    getElementById(id) {
        return { 'peers-list-body': list, 'peers-list-scroll': scroller, 'view-peers': viewPeers }[id] || null;
    },
    createElement: () => probe(),
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    querySelector: () => null,
    querySelectorAll: () => []
};
const getComputedStyle = () => ({ fontSize: '16px', rowGap: GAP + 'px', marginTop: '0px', marginBottom: '0px' });
const window = {
    get innerWidth() { return viewport.width; },
    getComputedStyle,
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); }
};

const RS = {
    windowShown: () => true,
    listen() {},
    eachHostReady() {},
    diag() {},
    gestures: { attachPullToRefresh(el, opts) { ptrRefresh = opts.onRefresh; } },
    kit: {
        icon: () => '', avatar: () => '', mark: () => '', rowPresence: () => '',
        hash: { short: h => h.slice(0, 8) },
        morph(el, html) { el.render(html); }
    }
};
window.RS = RS;

const context = {
    console, Math, JSON, Number, String, Object, Array,
    window, document, RS, getComputedStyle,
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
    PeersCache: {
        enriched: () => peers,
        compareByLastSeen: (a, b) => b.last_seen - a.last_seen,
        loadFailed: () => false
    },
    isCompactLayout: () => true,
    escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    personRowTrail: () => '',
    personModel: () => ({ peer: null }),
    lxmfConversations: []
};
vm.createContext(context);
vm.runInContext(between(constantsSource, 'RS.PEERS_OLDER_DISPLAY_CAP', 'return flatItems;\n};'), context);
vm.runInContext(['var _viewDirty = {};', slice(stateSource, 'markViewDirty'), slice(stateSource, 'clearViewDirty'),
    slice(stateSource, 'isViewActive'), slice(stateSource, 'watchViewLayout')].join('\n'), context);
vm.runInContext('var peersLifecycle = ' + between(navSource, 'peers: function(dirty) {', '\n    }').replace(/^peers: /, '') + ';', context);
vm.runInContext(peersSource, context, { filename: 'peers.js' });

// One frame: scroll events from programmatic scrolls, then animation frames.
function frame() {
    while (pendingScrollEvents.length) {
        pendingScrollEvents.shift();
        scroller.listeners.forEach(fn => fn.call(scroller));
    }
    const queue = rafQueue;
    rafQueue = [];
    queue.forEach(fn => fn());
}
function settle() { for (let i = 0; i < 4; i++) frame(); }

// Off screen the scroller loses its place; it comes back at the top.
function hide() { viewShown = false; scroller.top = 0; }
function show() {
    viewShown = true;
    const dirty = !!context._viewDirty.peers;
    context.clearViewDirty('peers');
    context.peersLifecycle(dirty);
    settle();
}

function rendered() { return list.layout.children.filter(c => c.index !== null).map(c => c.index); }
// Every pixel of the viewport that holds content holds a rendered item, never a spacer.
function assertViewportFilled(label) {
    const top = scroller.top;
    const bottom = Math.min(top + viewport.height, list.layout.height);
    assert(bottom > top, label + ': the list has content');
    for (const c of list.layout.children) {
        if (c.index !== null) continue;
        const overlap = Math.min(bottom, c.top + c.height) - Math.max(top, c.top);
        assert(overlap <= GAP, label + ': a spacer fills ' + overlap + ' px of the viewport at scrollTop ' + top +
            ' (rendered ' + rendered()[0] + '…' + rendered().slice(-1)[0] + ')');
    }
}
function assertTopShown(label) {
    assert.equal(scroller.top, 0, label + ': the scroller is at the top');
    const shown = rendered();
    // Contacts' caption, its contact, Active's caption and its first rows.
    [0, 1, 2, 3, 4].forEach(i => assert(shown.includes(i), label + ': item ' + i + ' is rendered (window starts at ' + shown[0] + ')'));
    assert.equal(list.layout.children[0].index, 0, label + ': nothing above the first caption');
    assertViewportFilled(label);
}
function itemAtTop() {
    return list.layout.children.find(c => c.index !== null && !/\bis-pinned\b/.test(c.cls) && c.top + c.height > scroller.top);
}

const now = 1_000_000;
function peer(i, status, extra) {
    const hash = i.toString(16).padStart(32, '0');
    return Object.assign({ hash, display_name: 'Peer ' + i, status, last_seen: now - i, hops: 1 }, extra || {});
}
function world(active) {
    const out = [peer(0, 'direct', { is_contact: true, display_name: 'Contact' })];
    for (let i = 1; i <= active; i++) out.push(peer(i, 'reachable'));
    for (let i = 0; i < 3000; i++) out.push(peer(10_000 + i, 'unknown'));
    return out;
}

// A long list: Contacts 1, Active 422, and thousands older (collapsed).
peers = world(422);
context.initPeersView();
settle();
assert.equal(typeof ptrRefresh, 'function', 'pull to refresh stays attached');
assertTopShown('first paint');

// 1. Scrolled deep, then away: the hidden scroller loses its place, and the list moved on while hidden.
userScroll(15_000);
settle();
assertViewportFilled('scrolled deep');
assert(!rendered().includes(0), 'deep in the list, the top is not rendered');
hide();
peers = world(380);
context.updatePeersFromStats();
settle();
show();
assertTopShown('shown again after the list changed while hidden');

// 2. The same with no data change: showing the view alone re-windows.
userScroll(12_000);
settle();
hide();
show();
assertTopShown('shown again with nothing new');

// 3. A relayout while hidden (width or text size) anchors to where the scroller really is, not to stale rows.
userScroll(12_000);
settle();
hide();
viewport.width = 412;
rowHeights.base = 52;
(winListeners.resize || []).forEach(fn => fn());
assert(context._viewDirty.peers, 'a width change while hidden marks the view');
show();
assertTopShown('shown again after a relayout while hidden');

// 4. A refresh (pull to refresh, the timer) after the place was lost follows the scroller too.
userScroll(9_000);
settle();
hide();
viewShown = true;
ptrRefresh();
settle();
assertTopShown('refreshed after the place was lost');

// 5. Coming back to the app on Peers re-windows as well.
userScroll(9_000);
settle();
scroller.top = 0;
document.hidden = true;
(docListeners.visibilitychange || []).forEach(fn => fn());
document.hidden = false;
(docListeners.visibilitychange || []).forEach(fn => fn());
settle();
assertTopShown('back from the background');

// 6. The list shrinks under a deep scroller with no scroll event: the window covers where it lands.
userScroll(18_000);
settle();
peers = world(40);
context.updatePeersFromStats();
frame();
assert(scroller.top > 0 && scroller.top < 18_000, 'the scroller is clamped into the shorter list');
assertViewportFilled('the list shrank under the scroller');

// 7. A relayout on screen keeps the row at the top where it was.
peers = world(422);
context.updatePeersFromStats();
settle();
userScroll(10_003);
settle();
const before = itemAtTop();
const beforeRatio = (scroller.top - before.top) / before.height;
viewport.width = 430;
rowHeights.base = 56;
(winListeners.resize || []).forEach(fn => fn());
settle();
const after = itemAtTop();
assert.equal(after.index, before.index, 'the same row stays at the top through a relayout');
assert(Math.abs((scroller.top - after.top) / after.height - beforeRatio) < 0.05, 'at the same place in it');
assertViewportFilled('after a relayout on screen');

// The count beside the title is gone; the captions keep theirs.
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert(!/peers-count/.test(indexHtml) && !/peers-count/.test(peersSource), 'no count beside the Peers title');
assert(/<header class="ui-pane-head"><h2 class="ui-pane-title" id="peers-title">Peers<\/h2><\/header>/.test(indexHtml),
    'the Peers head is its title');
assert(/Active <span class="n">422<\/span>/.test(list.html), 'captions keep their counts');

console.log('peers scroll sync: ok');
