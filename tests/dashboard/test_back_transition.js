#!/usr/bin/env node
'use strict';
// Back from a conversation, room or game on a phone: the page leaves over its list, which waits beneath
// with its title, insets and the tab bar from the first frame, whether a swipe, Back or the system Back
// moves it. The stack pops once the page has gone.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const harness = require('./fixtures/touch_harness');

const dashboardRoot = path.join(__dirname, '..', '..', 'dashboard');
const read = name => fs.readFileSync(path.join(dashboardRoot, 'static', name), 'utf8');
const navSource = read('js/nav.js');

function functionSource(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notStrictEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth += 1;
        if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}

const PAGES = {
    'chat-detail': { layout: '.lxmf-layout', cls: 'view-chat-detail', top: '#lxmf-chat-area', under: '.lxmf-sidebar' },
    'channel-detail': { layout: '.channels-layout', cls: 'view-channel-detail', top: '.channel-room-pane', under: '.channels-sidebar' },
    'game-detail': { layout: '.games-layout', cls: 'view-game-detail', top: '#games-detail', under: '.games-pane' }
};

function stackEnv(sentinel) {
    const calls = { exits: 0 };
    const env = harness.load(dashboardRoot, {
        scripts: ['static/js/view_stack.js'],
        globals: { currentView: 'message', _onChatDetailExit() { calls.exits += 1; } }
    });
    env.calls = calls;
    env.V = env.context.RS.viewStack;
    env.V.push(sentinel);
    const p = PAGES[sentinel];
    env.layout = env.doc.querySelector(p.layout);
    env.top = env.doc.querySelector(p.top);
    env.under = env.doc.querySelector(p.under);
    env.open = () => env.layout.classList.contains(p.cls) && env.doc.body.classList.contains(p.cls);
    env.offset = () => parseFloat(/translate3d\(([-\d.]+)px/.exec(env.top.style.transform || 'translate3d(0px')[1]);
    return env;
}

for (const sentinel of Object.keys(PAGES)) {
    // Back: the pop's first frame keeps the page open over its list; the list is shown beneath.
    const env = stackEnv(sentinel);
    assert.ok(env.open(), sentinel + ' is open');
    assert.strictEqual(env.V.back(), true, sentinel + ': Back is handled');
    assert.strictEqual(env.V.depth(), 2, sentinel + ': the stack waits for the page to leave');
    assert.ok(env.open(), sentinel + ': the page stays open while it leaves (its chrome rules still apply)');
    assert.ok(env.top.classList.contains('rs-pop-top'), sentinel + ': the page is the pop\'s top');
    assert.ok(env.under.classList.contains('rs-pop-under'), sentinel + ': its list is shown beneath from the first frame');
    assert.ok(env.doc.querySelector('.rs-pop-dim'), sentinel + ': under the dim');
    assert.strictEqual(env.offset(), 400, sentinel + ': the page is on its way off');
    assert.ok(/^transform \d+ms /.test(env.top.style.transition), sentinel + ': as a transition from rest');
    env.advance(150);
    assert.strictEqual(env.V.depth(), 2, sentinel + ': still leaving');
    env.settle();
    assert.strictEqual(env.V.depth(), 1, sentinel + ': popped once it has gone');
    assert.ok(!env.open(), sentinel + ': closed');
    assert.ok(!env.top.classList.contains('rs-pop-top') && !env.under.classList.contains('rs-pop-under') &&
        !env.doc.querySelector('.rs-pop-dim') && !env.top.style.transform && !env.under.style.position,
        sentinel + ': nothing of the pop stays behind');
    if (sentinel === 'chat-detail') assert.strictEqual(env.calls.exits, 1, 'the conversation saves its draft as it leaves');
}

{
    // A second Back while the page leaves is handled and pops nothing more.
    const env = stackEnv('chat-detail');
    env.V.back();
    env.advance(100);
    assert.strictEqual(env.V.back(), true, 'a second Back is handled');
    env.settle();
    assert.strictEqual(env.V.depth(), 1);
    assert.strictEqual(env.calls.exits, 1, 'one conversation left, once');
    assert.strictEqual(env.doc.querySelectorAll('.rs-pop-dim').length, 0);
}

{
    // Something else closes the conversation and opens another while the first one leaves: the pop's end
    // leaves the new one open.
    const env = stackEnv('chat-detail');
    env.V.back();
    env.advance(100);
    env.V.pop();
    env.V.push('chat-detail');
    env.settle();
    assert.strictEqual(env.V.depth(), 2, 'the new conversation stays');
    assert.ok(env.open(), 'and stays open');
    assert.ok(!env.top.classList.contains('rs-pop-top') && !env.top.style.transform, 'the pop let go of the page');
}

{
    // Reduce Motion: Back closes at once.
    const env = stackEnv('chat-detail');
    env.reducedMotion = true;
    env.V.back();
    assert.strictEqual(env.V.depth(), 1, 'closed at once');
    assert.ok(!env.open() && !env.under.classList.contains('rs-pop-under') && !env.doc.querySelector('.rs-pop-dim'));
}

{
    // One pop moves at a time.
    const env = stackEnv('chat-detail');
    env.V.back();
    env.advance(50);
    assert.strictEqual(env.context.RS.gestures.popPage({ top: env.top, under: env.under, commit() {} }), false,
        'one pop moves at a time');
    env.settle();
    assert.strictEqual(env.V.depth(), 1);
}

{
    // A swipe during Back's pop leaves it alone.
    const env = stackEnv('chat-detail');
    env.context.RS.gestures.attachBackSwipe({
        resolve: () => env.V.depth() > 1 ? { top: env.top, under: env.under, commit() { env.V.pop({ transition: 'none' }); } } : null
    });
    env.V.back();
    env.advance(50);
    env.drag(env.top, 120, 300, 330, 200);
    env.settle();
    assert.strictEqual(env.V.depth(), 1);
    assert.strictEqual(env.calls.exits, 1);
    assert.ok(!env.doc.querySelector('.rs-pop-dim') && !env.top.classList.contains('rs-pop-top') && !env.top.style.transform,
        'one pop, finished and let go');
}

{
    // A pushed view (not a stack page) still pops through its own view switch.
    const env = harness.load(dashboardRoot, {
        scripts: ['static/js/view_stack.js'],
        globals: { currentView: 'peers', switchView(viewId, opts) { env.switches.push([viewId, opts]); } }
    });
    env.switches = [];
    env.context.RS.viewStack.push('contacts');
    assert.strictEqual(env.context.RS.viewStack.back(), true);
    assert.strictEqual(env.context.RS.viewStack.depth(), 1);
    assert.deepEqual(JSON.parse(JSON.stringify(env.switches.slice(-1))), [['peers', { back: true }]]);
    assert.strictEqual(env.context.RS.viewStack.back(), false, 'nothing left to close');
}

{
    // The system Back (Android) and a history Back run the same pop.
    const env = stackEnv('chat-detail');
    env.context.isCompactLayout = () => true;
    env.context.MORE_VIEWS = [];
    env.context._activeViewDetail = () => null;
    env.context._closeOpenBottomSheet = () => false;
    env.context._pushCurrentHistoryAnchor = () => {};
    vm.runInContext(functionSource(navSource, '_handleAppBackNavigation'), env.context);
    assert.strictEqual(env.context._handleAppBackNavigation({ source: 'android' }), true);
    assert.ok(env.top.classList.contains('rs-pop-top') && env.V.depth() === 2, 'the system Back moves the page off');
    env.settle();
    assert.strictEqual(env.V.depth(), 1);
}

// The Back buttons use it too; leaving a room or ending a game closes at once, as before.
assert.ok(read('js/lxmf.js').includes('if (_clearMessageSelection()) return;\n            RS.viewStack.back();'),
    'the conversation\'s Back button');
assert.ok(read('js/channels.js').includes("RS.viewStack.top().viewId === 'channel-detail') RS.viewStack.back();\n    });"),
    'the room\'s Back button');
assert.ok(read('js/games_tab.js').includes("backBtn.addEventListener('click', function() {\n                RS.viewStack.back();"),
    'the game\'s Back button');

// The chrome the page covers waits beneath it from the pop's first frame: the tab bar (under the dim,
// over the list, taking no taps), the call strip, and the list's insets as clear padding.
const responsive = read('css/13-responsive.css');
const messenger = read('css/14-messenger.css');
const animations = read('css/12-animations.css');
const popRules = messenger.slice(messenger.indexOf("/* A full-screen detail's pop"));
function rule(selector) {
    const at = popRules.indexOf(selector);
    assert.notStrictEqual(at, -1, 'missing: ' + selector);
    return popRules.slice(popRules.indexOf('{', at) + 1, popRules.indexOf('}', at));
}
const dimZ = Number(/\.rs-pop-dim\s*\{[^}]*z-index:\s*(-?\d+)/.exec(animations)[1]);
const underZ = Number(/\.rs-pop-under\s*\{[^}]*z-index:\s*(-?\d+)/.exec(animations)[1]);
for (const sentinel of Object.keys(PAGES)) {
    const p = PAGES[sentinel];
    assert.ok(new RegExp('body\\.' + p.cls + ' \\.shell-tabbar\\s*\\{\\s*display:\\s*none;').test(responsive),
        p.cls + ' hides the tab bar');
    const popping = 'body.' + p.cls + ':has(' + p.top + '.rs-pop-top)';
    const bar = rule(popping + ' .shell-tabbar');
    assert.ok(/display:\s*flex;/.test(bar) && /pointer-events:\s*none;/.test(bar), sentinel + ': the tab bar is there, untappable');
    const barZ = Number(/z-index:\s*(-?\d+)/.exec(bar)[1]);
    assert.ok(barZ > underZ && barZ <= dimZ && dimZ < 2, sentinel + ': over the list, under the dim and the page');
    const under = rule(popping + ' ' + p.under + '.rs-pop-under');
    assert.ok(/padding:\s*var\(--sat\) var\(--sar\) calc\(var\(--tabbar-h\) \+ var\(--sab\)\) var\(--sal\);/.test(under) &&
        /background-clip:\s*content-box;/.test(under), sentinel + ': the list keeps its insets, clear');
}
for (const sentinel of ['chat-detail', 'game-detail']) {
    const p = PAGES[sentinel];
    assert.ok(new RegExp('body\\.' + p.cls + ' \\.lxst-call-global').test(read('css/09-messaging.css')), p.cls + ' hides the call strip');
    const strip = rule('body.' + p.cls + ':not(.call-screen-open):has(' + p.top + '.rs-pop-top) .lxst-call-global:not([hidden])');
    assert.ok(/display:\s*flex;/.test(strip), sentinel + ': the call strip waits beneath too');
}

console.log('back transition tests passed');
