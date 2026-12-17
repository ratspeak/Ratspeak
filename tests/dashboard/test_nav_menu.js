#!/usr/bin/env node
// The phone's navigation in the real index.html over fixtures/mini_dom.js: tabs Peers,
// Messages, Channels, and Menu; the Menu tab opens the Menu sheet (you, Ratspeak Core, Calls, Contacts, Games,
// Settings) and is current while a Menu destination shows, with that row; the missed-call count on the Menu tab,
// else the games dot, never both; your face in the heads opens your contact card.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const harness = require('./fixtures/touch_harness');
const { Element } = require('./fixtures/mini_dom');

const dashboardRoot = path.join(__dirname, '..', '..', 'dashboard');
const read = name => fs.readFileSync(path.join(dashboardRoot, name), 'utf8');
const navSource = read('static/js/nav.js');

// The heads take their buttons through insertAdjacentHTML, which the small DOM lacks.
Element.prototype.insertAdjacentHTML = function(where, html) {
    const holder = this.ownerDocument.createElement('div');
    holder.innerHTML = html;
    const nodes = holder.childNodes.slice();
    if (where === 'afterbegin') { const first = this.firstChild; nodes.forEach(n => this.insertBefore(n, first)); }
    else if (where === 'beforeend') nodes.forEach(n => this.appendChild(n));
    else throw new Error('insertAdjacentHTML ' + where);
};

function functionSource(name) {
    const start = navSource.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = navSource.indexOf('{', start); i < navSource.length; i++) {
        if (navSource[i] === '{') depth++;
        if (navSource[i] === '}' && --depth === 0) return navSource.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}
const varSource = name => new RegExp('^var ' + name + ' = [^\\n]*$', 'm').exec(navSource)[0];

function phone(opts) {
    opts = opts || {};
    const calls = { switches: [], cards: [], history: 0 };
    const env = harness.load(dashboardRoot, {
        scripts: ['static/js/ui_kit.js'],
        globals: {
            currentView: opts.view || 'peers',
            addEventListener() {}, removeEventListener() {},
            MutationObserver: function() { this.observe = () => {}; this.disconnect = () => {}; },
            isCompactLayout: () => true,
            history: { pushState() { calls.history++; }, replaceState() {} },
            switchView(viewId) { calls.switches.push(viewId); },
            // settings.js: the card opens as a kit dialog and reports its close.
            openActiveIdentityContactCard(cardOpts) {
                const dialog = env.doc.createElement('div');
                dialog.className = 'contact-card-dialog';
                env.doc.body.appendChild(dialog);
                calls.cards.push(() => { dialog.remove(); if (cardOpts && cardOpts.onClose) cardOpts.onClose(); });
            }
        }
    });
    vm.runInContext([
        ...['VIEWS', 'TAB_VIEWS', 'PRIMARY_TAB_VIEWS', 'MORE_VIEWS', 'MOBILE_TAB_SLOTS', 'SHELL_HEAD_VIEWS'].map(varSource),
        'var _mobileNavigationBlockedUntil = 0, _bbDidLongPress = false, _moreTrigger = null, _pendingAnnounceOrigin = null;',
        "var _shellAddress = '" + 'ab'.repeat(16) + "', _shellName = 'Sam Rivera', _shellGamesWaiting = 0, _shellMissedCalls = 0, _prefersReducedMotion = true;",
        ...['_mobileTabSlot', '_markNavigation', '_mobileBlockingOverlayOpen', '_isMobileNavigationBlocked', 'initBottomBar',
            '_openMoreSheet', '_closeMoreSheet', '_renderMoreYou', 'initShellHeads', '_openYourCard', '_renderHeadFaces',
            'initBottomSheet', 'setShellGamesWaiting', 'setShellMissedCalls', '_paintMenuTab'].map(functionSource),
        'initBottomBar(); initShellHeads(); initBottomSheet();'
    ].join('\n'), env.context);
    env.calls = calls;
    env.$ = sel => env.doc.querySelector(sel);
    env.run = code => vm.runInContext(code, env.context);
    env.sheetOpen = () => !env.$('#bottom-sheet-overlay').hidden;
    return env;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('the tab bar and the Menu sheet, in order', () => {
    const env = phone();
    const tabs = env.doc.querySelectorAll('#bottom-bar .ui-tab').map(t => t.getAttribute('aria-label'));
    assert.deepEqual(tabs, ['Peers', 'Messages', 'Channels', 'Menu'], 'always four tabs, Menu in Calls\' old place');
    const sheet = env.$('#bottom-sheet');
    assert.equal(sheet.getAttribute('aria-label'), 'Menu');
    assert.equal(sheet.querySelector('.shell-more-nav').getAttribute('aria-label'), 'Menu');
    const order = sheet.querySelectorAll('.ui-row, .ui-menu-item, .ui-menu-sep')
        .map(n => n.id || n.getAttribute('data-view') || (n.classList.contains('ui-menu-sep') ? '|' : '?'));
    assert.deepEqual(order, ['more-identity', 'more-core', '|', 'calls', 'contacts', 'games', 'settings'],
        'you, Ratspeak Core, then one group: Calls, Contacts, Games, and Settings');
    assert.equal(env.$('#bottom-sheet [data-view="calls"]').hidden, true, 'Calls waits for a host with calls');
    // The kit's network glyph, the same size and place as its neighbours': no tile.
    const core = env.$('#more-core');
    assert(read('index.html').includes('id="more-core" aria-haspopup="dialog" aria-label="Ratspeak Core. Network status">' + env.RS.kit.icon('network') + '<span class="lbl">'),
        'the row leads with the kit\'s network glyph');
    assert.equal(env.$('#bottom-sheet [data-view="settings"]').firstChild.localName, 'svg', 'as Settings leads with its glyph');
    assert.equal(core.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(core.querySelector('.lbl > span').textContent, 'Ratspeak Core');
    assert(core.querySelector('#more-core-state'), 'its state line');
    assert(!core.querySelector('.shell-core, .ui-tile'), 'no square tile behind the mark');
});

test('the Menu tab opens the Menu sheet and never switches the view', () => {
    const env = phone();
    const tab = env.$('#bb-menu');
    assert.equal(tab.getAttribute('aria-expanded'), 'false');
    tab.click();
    assert.equal(env.sheetOpen(), true);
    assert.equal(tab.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(env.calls.switches, []);
    assert.equal(env.calls.history, 1, 'Back closes the sheet first');
    env.run('_closeMoreSheet()');
    assert.equal(tab.getAttribute('aria-expanded'), 'false');
    env.run('_bbDidLongPress = true');
    tab.click();
    assert.equal(env.sheetOpen(), false, 'a hold announces; it does not open the Menu');
    assert.equal(env.run('_bbDidLongPress'), false);
    env.run('_mobileNavigationBlockedUntil = Date.now() + 60000');
    tab.click();
    assert.equal(env.sheetOpen(), false, 'nothing opens while navigation is held');
    env.run('_mobileNavigationBlockedUntil = 0');
    env.run('RS.shell = { openMenu: _openMoreSheet }; RS.shell.openMenu()');
    assert.equal(tab.getAttribute('aria-expanded'), 'true', 'RS.shell.openMenu anchors to the tab');
    env.$('#bottom-sheet [data-view="contacts"]').click();
    assert.equal(env.sheetOpen(), false, 'a row closes the sheet');
});

test('the Menu tab is current in every Menu destination, and so is its row', () => {
    const env = phone();
    const current = () => env.doc.querySelectorAll('#bottom-bar .ui-tab[aria-current="page"]').map(t => t.getAttribute('aria-label'));
    const rows = () => env.doc.querySelectorAll('#bottom-sheet [aria-current="page"]').map(n => n.getAttribute('data-view'));
    for (const view of ['calls', 'contacts', 'identity', 'games', 'settings']) {
        env.run('_markNavigation(' + JSON.stringify(view) + ')');
        assert.deepEqual(current(), ['Menu'], view);
        assert.deepEqual(rows(), [view], view + ': its row is marked in the sheet');
    }
    for (const [view, label] of [['peers', 'Peers'], ['message', 'Messages'], ['channels', 'Channels']]) {
        env.run('_markNavigation(' + JSON.stringify(view) + ')');
        assert.deepEqual(current(), [label], view);
        assert.deepEqual(rows(), [], view + ': no row');
    }
    assert.equal(env.run('MORE_VIEWS.map(_mobileTabSlot).join()'), 'menu,menu,menu,menu,menu');
});

test('badges: the missed count on the Menu tab, else the games dot, never both', () => {
    const env = phone();
    const tab = env.$('#bb-menu'), count = env.$('#bb-menu-count'), dot = env.$('#bb-menu-unread');
    const state = () => [count.hidden ? null : count.textContent, !dot.hidden, tab.getAttribute('aria-label')];
    assert.deepEqual(state(), [null, false, 'Menu']);
    env.run('setShellMissedCalls(1)');
    assert.deepEqual(state(), ['1', false, 'Menu, 1 missed call']);
    env.run('setShellGamesWaiting(2)');
    assert.deepEqual(state(), ['1', false, 'Menu, 1 missed call, Games has updates'], 'the count wins the corner; the label says both');
    assert.equal(env.$('#bs-games-unread').textContent, '2', 'Games keeps its count in the sheet');
    env.run('setShellMissedCalls(0)');
    assert.deepEqual(state(), [null, true, 'Menu, Games has updates'], 'no missed calls: the games dot');
    env.run('setShellMissedCalls(120)');
    assert.deepEqual(state(), ['99+', false, 'Menu, 120 missed calls, Games has updates']);
    env.run('setShellGamesWaiting(0); setShellMissedCalls(0)');
    assert.deepEqual(state(), [null, false, 'Menu']);
});

test('your face in the heads opens your contact card, and says so', () => {
    const env = phone();
    const faces = env.doc.querySelectorAll('.shell-head-you');
    assert.equal(faces.length, 3, 'Peers, Messages, and Channels');
    const face = env.$('#view-message .shell-head-you');
    assert.equal(face.getAttribute('aria-label'), 'Your contact card');
    const plain = env.doc.createElement('span');
    plain.innerHTML = env.run("identityAvatar('" + 'ab'.repeat(16) + "', 32)");
    assert.equal(face.querySelector('.ui-avatar').innerHTML, plain.innerHTML, 'your plain face, 32');
    assert.equal(env.$('#view-calls .shell-head-you'), null, 'Calls is a Menu destination: a plain head');
    face.click();
    assert.equal(env.calls.cards.length, 1);
    assert.equal(face.getAttribute('aria-expanded'), 'true');
    assert.equal(env.sheetOpen(), false, 'the card, never the Menu');
    env.calls.cards[0]();
    assert.equal(face.getAttribute('aria-expanded'), 'false', 'closed: expanded no more');
});

test('the card says when it has gone, from its own Close', () => {
    const env = phone();
    env.RS.invoke = () => new Promise(() => {});
    vm.runInContext(read('static/js/contact_card.js'), env.context, { filename: 'contact_card.js' });
    let closed = 0;
    env.run('openIdentityShareScreen')(null, { onClose: () => { closed++; } });
    const dialog = env.$('.contact-card-dialog');
    assert(dialog, 'the card opens');
    assert.equal(closed, 0);
    env.$('.contact-card-dialog .ui-dialog-close, .contact-card-dialog [aria-label="Close"]').click();
    env.advance(400);
    assert.equal(closed, 1, 'onClose runs once it closes');
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try { await fn(); console.log('  ok  ' + name); } catch (e) { failures++; console.error('FAIL  ' + name); console.error(e); }
    }
    if (failures) { console.error(failures + ' failure(s)'); process.exit(1); }
    console.log('all ' + tests.length + ' Menu navigation checks passed');
})();
