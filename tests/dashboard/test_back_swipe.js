#!/usr/bin/env node
'use strict';
// The back swipe: the shared recognizer over the real Settings page (fixtures/back_swipe_cases.js),
// then what this app's navigation hands it to close.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const cases = require('./fixtures/back_swipe_cases');
const harness = require('./fixtures/touch_harness');

const dashboardRoot = path.join(__dirname, '..', '..', 'dashboard');
const navSource = fs.readFileSync(path.join(dashboardRoot, 'static', 'js', 'nav.js'), 'utf8');

cases.run(dashboardRoot);
cases.runAndroidEdges(dashboardRoot);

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
function varSource(source, name) {
    const start = source.indexOf('var ' + name + ' = ');
    assert.notStrictEqual(start, -1, name + ' must exist');
    const open = source[start + ('var ' + name + ' = ').length];
    const close = open === '{' ? '\n};\n' : '];\n';
    return source.slice(start, source.indexOf(close, start) + close.length);
}

// This app's navigation: a Settings section closes to its list; a conversation, room or game
// to its list; a Menu destination (Calls, Contacts, Profile, Games, Settings) to where it was opened
// from. Nothing goes back beneath a sheet, a menu or the members pane.
function navEnv(globals) {
    const calls = { switches: [], closes: 0, selectionCleared: 0, chatExits: 0 };
    const env = harness.load(dashboardRoot, {
        scripts: ['static/js/view_stack.js'],
        globals: Object.assign({
            currentView: 'settings',
            isTouchDevice: () => true,
            isAndroid: () => false,
            isMobile: () => true,
            isCompactLayout: () => true,
            _isHostGated: () => false,
            _navTransitioning: false,
            _mobileNavigationBlockedUntil: 0,
            _lastPrimaryView: 'message',
            _viewTrail: [],
            _pushCurrentHistoryAnchor() {},
            settingsDetailOpen: false,
            isSettingsMobileDetailActive() { return env.context.settingsDetailOpen; },
            showSettingsMobileSectionIndex() { calls.closes += 1; env.context.settingsDetailOpen = false; },
            _clearMessageSelection() { calls.selectionCleared += 1; return false; },
            _onChatDetailExit() { calls.chatExits += 1; },
            switchView(viewId, opts) { calls.switches.push([viewId, opts]); env.context.currentView = viewId; }
        }, globals || {})
    });
    vm.runInContext([
        varSource(navSource, 'PRIMARY_TAB_VIEWS'),
        varSource(navSource, 'MORE_VIEWS'),
        varSource(navSource, 'VIEW_DETAIL_LEVELS'),
        ...['_lastPrimaryTabView', '_activeViewDetail', '_mobileBlockingOverlayOpen', '_isMobileNavigationBlocked',
            '_moreBackTarget', '_backFromMoreView', '_backSwipeSurface', '_splitPaneBeside', 'initViewDetailSwipeBack']
            .map(name => functionSource(navSource, name)),
        'initViewDetailSwipeBack();'
    ].join('\n'), env.context);
    env.calls = calls;
    env.switches = () => JSON.parse(JSON.stringify(calls.switches));
    return env;
}

{
    // The Settings menu is a More destination: a swipe on one of its rows goes back to the tab.
    const env = navEnv();
    const row = env.doc.querySelector('#view-settings .settings-index button.ui-prop');
    assert.ok(row, 'the phone\'s Settings menu is chevron rows');
    const surface = env.context._backSwipeSurface();
    assert.strictEqual(surface.top, env.doc.getElementById('view-settings'), 'the Settings menu is the page');
    assert.strictEqual(surface.under, env.doc.getElementById('view-message'), 'over the tab it was opened from');
    const clicks = { n: 0 };
    row.addEventListener('click', () => { clicks.n += 1; });
    env.drag(row, 120, 300, 330, 300);
    env.settle();
    assert.equal(clicks.n, 0, 'the row a swipe starts on is never opened');
    assert.deepEqual(env.switches(), [['message', { back: true, skipHistory: false, detail: null, transition: 'none' }]],
        'back to the tab, without a second slide');
    const tap = env.gesture(env.doc.querySelector('#view-settings .settings-index button.ui-prop'), [[150, 300]], { hold: 60 });
    assert.ok(tap.clicked, 'a tap on a row still opens it');
}

for (const viewId of ['calls', 'contacts', 'identity', 'games', 'settings']) {
    // Every Menu destination goes back with the swipe, to the tab it was opened from.
    const env = navEnv({ currentView: viewId });
    const page = env.doc.getElementById('view-' + viewId);
    assert.ok(page, viewId);
    const surface = env.context._backSwipeSurface();
    assert.strictEqual(surface && surface.top, page, viewId + ' is the page');
    assert.strictEqual(surface.under, env.doc.getElementById('view-message'), viewId + ' over its tab');
    env.drag(page, 120, 300, 330, 300);
    env.settle();
    assert.equal(env.switches()[0][0], 'message', viewId + ' goes back to its tab');
}

{
    // A Menu destination opened from another one goes back there, and the trail moves on.
    const env = navEnv({ currentView: 'games' });
    env.context._viewTrail.push({ view: 'peers', detail: null }, { view: 'contacts', detail: null });
    assert.strictEqual(env.context._backSwipeSurface().under, env.doc.getElementById('view-contacts'));
    env.drag(env.doc.getElementById('view-games'), 120, 300, 330, 300);
    env.settle();
    assert.equal(env.switches()[0][0], 'contacts');
    assert.deepEqual(env.context._viewTrail.map(e => e.view), ['peers'], 'the trail drops what Back used');
}

{
    // An open Settings section closes to the menu first.
    const env = navEnv({ settingsDetailOpen: true });
    const detail = env.doc.querySelector('#settings-page .settings-detail-pane');
    const surface = env.context._backSwipeSurface();
    assert.strictEqual(surface.top, detail);
    assert.strictEqual(surface.under, env.doc.querySelector('#settings-page .settings-nav-pane'));
    env.drag(detail.querySelector('.ui-prop .ui-switch input'), 120, 300, 330, 300);
    env.settle();
    assert.equal(env.calls.closes, 1, 'a swipe that starts on a toggle closes the section');
    assert.equal(env.calls.switches.length, 0, 'and stays in Settings');
}

for (const [viewId, sentinel, layoutSelector, cls, topSelector, underSelector] of [
    ['message', 'chat-detail', '.lxmf-layout', 'view-chat-detail', '#lxmf-chat-area', '.lxmf-sidebar'],
    ['games', 'game-detail', '.games-layout', 'view-game-detail', '#games-detail', '.games-pane'],
    ['channels', 'channel-detail', '.channels-layout', 'view-channel-detail', '.channel-room-pane', '.channels-sidebar']
]) {
    const env = navEnv({ currentView: viewId });
    env.context.RS.viewStack.push(sentinel);
    const layout = env.doc.querySelector(layoutSelector);
    assert.ok(layout.classList.contains(cls), sentinel + ' is open');
    const surface = env.context._backSwipeSurface();
    assert.strictEqual(surface.top, env.doc.querySelector(topSelector), sentinel + ': the detail is the page');
    assert.strictEqual(surface.under, layout.querySelector(underSelector), sentinel + ': over its list');
    // Something to start on inside the page, held like a message bubble.
    const bubble = env.doc.createElement('div');
    surface.top.appendChild(bubble);
    let holds = 0;
    env.context.RS.gestures.attachLongPress(bubble, { duration: 500, moveCancelPx: 12, onFire: () => { holds += 1; } });
    env.gesture(bubble, [[120, 300], [121, 300, 300], [131, 300, 100]], { hold: 300 });
    env.settle();
    assert.equal(holds, 0, sentinel + ': a claimed touch never becomes a hold');
    env.drag(bubble, 120, 300, 330, 300);
    env.settle();
    assert.ok(!layout.classList.contains(cls), sentinel + ': a swipe closes it');
    assert.equal(env.context.RS.viewStack.depth(), 1);
    assert.equal(env.calls.switches.length, 0, sentinel + ': and stays in its view');
    if (sentinel === 'chat-detail') {
        assert.equal(env.calls.selectionCleared, 1, 'a message selection ends with the conversation');
        assert.equal(env.calls.chatExits, 1, 'the conversation saves its draft as it leaves');
    }
}

{
    // A view pushed over another pops to it, without a second slide.
    const env = navEnv({ currentView: 'peers' });
    env.context.RS.viewStack.push('contacts');
    const surface = env.context._backSwipeSurface();
    assert.strictEqual(surface.top, env.doc.getElementById('view-contacts'));
    assert.strictEqual(surface.under, env.doc.getElementById('view-peers'));
    env.drag(env.doc.getElementById('view-contacts'), 120, 300, 330, 300);
    env.settle();
    assert.deepEqual(env.switches().slice(-1), [['peers', { back: true, transition: 'none' }]]);
}

{
    const env = navEnv({ currentView: 'channels' });
    env.context.RS.viewStack.push('channel-detail');
    env.doc.querySelector('.channels-layout').classList.add('members-open');
    assert.equal(env.context._backSwipeSurface(), null, 'the members pane in front: no back swipe');
}
{
    const env = navEnv();
    const sheet = env.doc.createElement('div');
    sheet.className = 'ui-modal';
    env.doc.body.appendChild(sheet);
    assert.equal(env.context._backSwipeSurface(), null, 'a sheet in front: no back swipe');
}
for (const [what, globals] of [['on a wide window', { isCompactLayout: () => false }],
    ['behind the host gate', { _isHostGated: () => true }], ['mid-transition', { _navTransitioning: true }],
    ['on a tab with nothing open', { currentView: 'peers' }]]) {
    assert.equal(navEnv(globals).context._backSwipeSurface(), null, 'no back swipe ' + what);
}

// One back recognizer: the chat's own edge swipe and the edge-only one are gone, and tab swipes
// leave a More destination to it.
assert.ok(!navSource.includes('initDrillDownSwipeBack'), 'one back swipe, not an edge one beside a content one');
const lxmf = fs.readFileSync(path.join(dashboardRoot, 'static', 'js', 'lxmf.js'), 'utf8');
assert.ok(!lxmf.includes('initChatSwipeBack') && !lxmf.includes('attachSwipe('), 'the conversation has no swipe of its own');
assert.ok(functionSource(navSource, 'initTabSwipe').includes("if (slot === 'menu' || _mobileTabSlots().indexOf(slot) === -1) return true;"),
    'a tab swipe never acts as Back on a Menu destination');
assert.ok(navSource.includes("if (_navInitialLoad || transitionType === 'none') {"),
    'a pop the swipe already moved switches views without animating them again');
const constants = fs.readFileSync(path.join(dashboardRoot, 'static', 'js', 'constants.js'), 'utf8');
assert.ok(!/EDGE_ZONE_PX|SWIPE_DISTANCE_DRILLBACK_PX/.test(constants), 'the 40 px edge and 80 px distance are retired');

// Record starts on pointerdown, so a swipe that begins on it never goes back.
const indexHtml = fs.readFileSync(path.join(dashboardRoot, 'index.html'), 'utf8');
assert.ok(indexHtml.includes('id="voice-memo-record-btn" data-swipe-back="off"'), 'the record button keeps its press');

console.log('back swipe tests passed');
