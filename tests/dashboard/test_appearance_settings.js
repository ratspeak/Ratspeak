#!/usr/bin/env node
// Settings › Appearance in Ratspeak: Color mode and the Theme row as in Ratspeak
// Core, then Conversations: a live preview strip, the Background row opening the kit's popover (a panel under the
// row on desktop, a sheet on a phone) with None, Polka dots, Radio and Ratspeak, and the foot. The host setting
// conversation_background (default none, unknown read as none) reaches data-chat-bg. Backgrounds draw behind
// direct conversations only, Funhouse no longer draws dots of its own, and every theme mode's sent bubble is one
// solid colour (--bubble-out-bg). Runs the real index.html panel, theme.js, ui_kit.js and settings.js's
// appearance functions over fixtures/mini_dom.js.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument, Element } = require('./fixtures/mini_dom');

const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const index = read('dashboard/index.html');
const settings = read('dashboard/static/js/settings.js');
const themeSource = read('dashboard/static/js/theme.js');
const kitSource = read('dashboard/static/js/ui_kit.js');
const cssModules = read('dashboard/static/css/modules.txt').split('\n').filter(Boolean);
const css = Object.fromEntries(cssModules.map(name => [name, read('dashboard/static/css/' + name)]));
const allCss = cssModules.map(name => css[name]).join('\n');

const panelHtml = (() => {
    const start = index.indexOf('<div class="settings-panel" id="panel-settings-appearance"');
    assert.notEqual(start, -1);
    return index.slice(start, index.indexOf('<div class="settings-panel"', start + 10));
})();
function functionSource(name) {
    const start = settings.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = settings.indexOf('{', start); i < settings.length; i++) {
        if (settings[i] === '{') depth++;
        if (settings[i] === '}' && --depth === 0) return settings.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}
function blockSource(start, end) {
    const at = settings.indexOf(start);
    assert.notEqual(at, -1, start);
    return settings.slice(at, settings.indexOf(end, at) + end.length);
}

Object.defineProperty(Element.prototype, 'offsetHeight', { configurable: true, get() { return this.classList.contains('ui-pop') ? 260 : 20; } });
Object.defineProperty(Element.prototype, 'offsetWidth', { configurable: true, get() { return this.classList.contains('ui-pop') ? 520 : 100; } });

function page({ phone = false, contrast = false, refuse = null, storage = {} } = {}) {
    const doc = createDocument(panelHtml);
    const listeners = {};
    const seen = { invoked: [], toasts: [], pending: [] };
    const window = {
        innerWidth: phone ? 390 : 1280, innerHeight: 800,
        matchMedia: query => ({ matches: (phone && /max-width/.test(query)) || (contrast && /prefers-contrast/.test(query)), addEventListener() {} }),
        addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
        removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); },
        dispatchEvent: event => { (listeners[event.type] || []).slice().forEach(fn => fn(event)); return true; },
        CustomEvent: function(type, options) { this.type = type; this.detail = options && options.detail; }
    };
    window.window = window;
    const context = {
        window, document: doc, CustomEvent: window.CustomEvent,
        localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: k => { delete storage[k]; } },
        MutationObserver: function() { this.observe = () => {}; this.disconnect = () => {}; },
        setTimeout: () => 0, clearTimeout() {},
        showToast: (...args) => seen.toasts.push(args),
        Intl, Date, Math, console, Promise, JSON
    };
    vm.createContext(context);
    vm.runInContext(themeSource, context, { filename: 'theme.js' });
    vm.runInContext(kitSource + '\nthis.RS = window.RS;', context, { filename: 'ui_kit.js' });
    context.RS.invoke = (name, args) => {
        seen.invoked.push([name, JSON.parse(JSON.stringify(args))]);
        return new Promise((resolve, reject) => seen.pending.push(() => (refuse ? reject(refuse) : resolve(
            name === 'set_conversation_background' ? { background: args.background } : { theme_family: args.family, theme_mode: args.mode }))));
    };
    vm.runInContext([
        'var _appearanceControlsInitialized = false; var _appearanceSaving = false;',
        ...['_settingsSyncSeg', '_settingsBindSeg', '_appearanceFamily', 'syncAppearanceControls', 'saveAppearance', 'openThemeMenu', 'initThemeToggle'].map(functionSource),
        blockSource('var _backgroundSaving = false;', 'var _backgroundPicker = null;'),
        ...['_backgroundName', '_syncBackgroundTiles', 'syncBackgroundControls', 'saveBackground', 'openBackgroundPicker', 'initConversationBackground'].map(functionSource),
        // The host's settings payload, as applyAppSettingsPayload reads it.
        'function applyPayload(data) {' + /if \(RS\.appearance && data\.conversation_background !== undefined\) \{[^}]*\}/.exec(settings)[0] + '}'
    ].join('\n'), context, { filename: 'settings.js' });
    context.initThemeToggle();
    context.initConversationBackground();
    const $ = sel => doc.querySelector(sel);
    return {
        doc, $, seen, context, storage,
        select: () => $('#conv-bg-select'),
        attr: () => doc.documentElement.getAttribute('data-chat-bg'),
        tiles: () => doc.querySelectorAll('.settings-choice[data-bg-choice]'),
        tile: id => doc.querySelector('.settings-choice[data-bg-choice="' + id + '"]'),
        settle: async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
            seen.pending.splice(0).forEach(fn => fn());
            for (let i = 0; i < 10; i++) await Promise.resolve();
        }
    };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const NAMES = ['None', 'Polka dots', 'Radio', 'Ratspeak'];

test('the panel: Color mode and Theme, then Conversations with its preview, Background, and foot, then Text size', () => {
    const p = page();
    const panel = p.$('#panel-settings-appearance');
    const order = ['settings-theme-group', 'settings-conversations-title', 'settings-conversations-group', 'settings-conversations-foot'];
    assert.deepEqual(panel.children.slice(0, 4).map(el => el.id), order);
    assert(panel.children[4].querySelector('#settings-text-scale-tiles'), 'Text size follows, unchanged');
    assert.deepEqual(p.$('#theme-toggle').querySelectorAll('[role="radio"]').map(b => b.textContent), ['Light', 'Auto', 'Dark']);
    assert.equal(p.$('#theme-family-select').getAttribute('aria-label'), 'Theme: Nord');
    assert.equal(p.$('#settings-conversations-title').textContent, 'Conversations');
    const preview = p.$('#settings-conv-preview');
    assert.equal(preview.getAttribute('aria-hidden'), 'true', 'decorative; the rows carry the state');
    assert.deepEqual(preview.querySelectorAll('.msg-row').map(r => r.className), ['msg-row msg-row--in msg-g-first', 'msg-row msg-row--out']);
    assert.equal(preview.querySelector('.msg-row--in .msg-text').textContent, 'At the ridge camp yet?');
    assert(preview.querySelector('.msg-row--out .msg-text').textContent.startsWith('Just got in. Signal’s good9:35 AM'));
    assert(preview.querySelector('.msg-row--out .msg-mark--delivered'));
    assert.equal(p.$('#settings-conv-bg-label').textContent, 'Background');
    assert.equal(p.select().getAttribute('aria-haspopup'), 'dialog');
    assert.equal(p.select().getAttribute('aria-label'), 'Background: None');
    assert.equal(p.$('#settings-conversations-foot').textContent, 'Shows behind your messages in direct conversations.');
    assert(index.includes('<span class="lbl">Appearance<small>Theme, background, and text size</small></span>'));
    assert(!index.includes('Theme, color mode, and text size') && !panelHtml.includes('theme-family-grid') && !panelHtml.includes('System'));
});

test('first run is None: no attribute, the row says None; a cached background paints before the host answers', () => {
    const fresh = page();
    assert.equal(fresh.attr(), null);
    assert.equal(fresh.select().querySelector('.v').textContent, 'None');
    const cached = page({ storage: { 'rs-conversation-background': 'radio' } });
    assert.equal(cached.attr(), 'radio');
    assert.equal(cached.select().getAttribute('aria-label'), 'Background: Radio');
});

test('the host setting reaches data-chat-bg; an unknown value reads as None', () => {
    const p = page();
    p.context.applyPayload({ conversation_background: 'ratspeak' });
    assert.equal(p.attr(), 'ratspeak');
    assert.equal(p.storage['rs-conversation-background'], 'ratspeak');
    assert.equal(p.select().getAttribute('aria-label'), 'Background: Ratspeak');
    p.context.applyPayload({ theme_family: 'nord' });
    assert.equal(p.attr(), 'ratspeak', 'a payload without it leaves it');
    p.context.applyPayload({ conversation_background: 'confetti' });
    assert.equal(p.attr(), null);
    assert.equal(p.storage['rs-conversation-background'], undefined);
    assert.equal(p.select().getAttribute('aria-label'), 'Background: None');
});

test('the picker on desktop: a panel under the row, right edges together, four tiles, the chosen one checked and focused', () => {
    const p = page();
    p.context.applyPayload({ conversation_background: 'radio' });
    p.select().getBoundingClientRect = () => ({ top: 300, bottom: 344, left: 700, right: 1100, width: 400, height: 44 });
    p.select().click();
    const pop = p.doc.querySelector('.ui-pop--panel');
    assert(pop && pop.classList.contains('settings-bg-pop'));
    assert.equal(pop.getAttribute('role'), 'dialog');
    assert.equal(pop.getAttribute('aria-label'), 'Background');
    assert.equal(p.select().getAttribute('aria-expanded'), 'true');
    assert.equal(pop.style.top, '352px', 'under the row');
    assert.equal(pop.style.left, (1100 - 520) + 'px', 'right edges together');
    assert.equal(pop.querySelector('.settings-bg-pop-title').textContent, 'Background');
    const group = pop.querySelector('.settings-bg-choices');
    assert.equal(group.getAttribute('role'), 'radiogroup');
    assert.equal(group.getAttribute('aria-labelledby'), 'settings-conv-bg-label');
    assert.deepEqual(p.tiles().map(t => t.querySelector('.settings-choice-name').textContent), NAMES);
    assert.deepEqual(p.tiles().map(t => t.querySelector('.settings-bg-thumb').getAttribute('data-bg')), ['none', 'polka', 'radio', 'ratspeak']);
    p.tiles().forEach(t => assert.equal(t.querySelector('.settings-bg-thumb').getAttribute('aria-hidden'), 'true'));
    assert.deepEqual(p.tiles().map(t => [t.getAttribute('role'), t.getAttribute('aria-checked'), t.getAttribute('tabindex')]),
        [['radio', 'false', '-1'], ['radio', 'false', '-1'], ['radio', 'true', '0'], ['radio', 'false', '-1']]);
    assert(p.tile('radio').querySelector('.settings-choice-name .ui-ico'), 'the chosen tile has a check');
    assert.equal(p.tiles().filter(t => t.querySelector('.ui-ico')).length, 1);
    assert.equal(p.doc.activeElement, p.tile('radio'));
    assert.equal(pop.querySelector('.settings-bg-foot').textContent, 'Each background takes its colors from your theme.');
});

test('picking applies at once and the picker stays open; tiles wait while it saves', async () => {
    const p = page();
    p.select().click();
    p.tile('polka').click();
    assert.equal(p.attr(), 'polka', 'applied before the host answers');
    assert.deepEqual(p.seen.invoked, [['set_conversation_background', { background: 'polka' }]]);
    assert(p.doc.querySelector('.settings-bg-pop'), 'still open to compare');
    assert(p.tiles().every(t => t.disabled), 'tiles disabled while saving');
    assert(p.select().disabled);
    assert.equal(p.tile('polka').getAttribute('aria-checked'), 'true');
    assert.equal(p.$('#settings-conversations-group').getAttribute('aria-busy'), 'true');
    p.tile('radio').click();
    assert.equal(p.seen.invoked.length, 1, 'one save at a time');
    await p.settle();
    assert(!p.tiles().some(t => t.disabled));
    assert.equal(p.select().getAttribute('aria-label'), 'Background: Polka dots');
    assert.equal(p.storage['rs-conversation-background'], 'polka');
    p.tile('polka').click();
    assert.equal(p.seen.invoked.length, 1, 'the chosen one sends nothing');
    // Arrow keys move and select, as Text size does.
    p.tile('polka').focus();
    p.doc.querySelector('.settings-bg-pop').dispatchEvent(Object.assign(require('./fixtures/mini_dom').makeEvent('keydown'), { key: 'ArrowRight' }));
    assert.equal(p.doc.activeElement, p.tile('radio'));
    assert.equal(p.attr(), 'radio');
    await p.settle();
    // Escape closes it and returns focus to the row.
    p.doc.listeners.filter(l => l.type === 'keydown').forEach(l => l.fn({ key: 'Escape', preventDefault() {} }));
    assert.equal(p.select().getAttribute('aria-expanded'), 'false');
    assert.equal(p.doc.activeElement, p.select());
});

test('a refused save rolls the tile, the row and the conversations back with "Could not save the background"', async () => {
    const p = page({ refuse: {} });
    p.context.applyPayload({ conversation_background: 'radio' });
    p.select().click();
    p.tile('ratspeak').click();
    assert.equal(p.attr(), 'ratspeak');
    await p.settle();
    assert.equal(p.attr(), 'radio');
    assert.equal(p.tile('radio').getAttribute('aria-checked'), 'true');
    assert.equal(p.select().getAttribute('aria-label'), 'Background: Radio');
    assert.deepEqual(p.seen.toasts, [['Could not save the background', 'toast-error', 4000]]);
});

test('on a phone the picker is a sheet titled Background; Increase Contrast changes its note', () => {
    const p = page({ phone: true, contrast: true });
    p.select().click();
    const sheet = p.doc.querySelector('.ui-dialog');
    assert(sheet && sheet.classList.contains('settings-bg-sheet'));
    assert.equal(sheet.querySelector('.ui-dialog-title').textContent, 'Background');
    assert.equal(sheet.querySelector('.settings-bg-pop-title'), null, 'the sheet has its own title');
    assert.equal(sheet.querySelectorAll('.settings-choice[data-bg-choice]').length, 4);
    assert.equal(sheet.querySelector('.settings-bg-foot').textContent, 'Backgrounds are hidden while Increase Contrast is on.');
    p.tile('ratspeak').click();
    assert.equal(p.attr(), 'ratspeak');
    assert(p.doc.querySelector('.settings-bg-sheet'), 'still open');
});

test('Funhouse turns nothing on: the theme and the background are separate choices', async () => {
    const p = page();
    p.$('#theme-family-select').click();
    p.doc.querySelectorAll('.ui-menu-item')[9].click();
    await p.settle();
    assert.equal(p.doc.documentElement.getAttribute('data-theme-family'), 'funhouse');
    assert.equal(p.attr(), null);
    assert.deepEqual(p.seen.invoked.map(c => c[0]), ['set_appearance']);
    assert(!/funhouse[^{]*#lxmf-messages|--fh-dot/.test(allCss), 'Funhouse draws no dots of its own');
});

test('backgrounds draw behind direct conversations only, from same-origin tiles', () => {
    // Every selector that draws the layer names only the direct conversation's log, the preview, and the thumbnails.
    const layer = allCss.match(/[^{}]*::before\s*\{[^}]*mask-image[^}]*\}/g);
    assert(layer && layer.length);
    layer.forEach(rule => {
        const selector = rule.slice(0, rule.indexOf('{'));
        assert(/\.msg-log-wrap|\.settings-conv-preview|\.settings-bg-thumb/.test(selector), selector);
        assert(!/channel|\.ch-|lxmf-messages/.test(selector), selector);
    });
    const opacity = allCss.match(/:root\[data-chat-bg\][^{]*::before\s*\{\s*opacity/g);
    assert.equal(opacity.length, 1);
    assert(opacity[0].includes(':is(.msg-log-wrap, .settings-conv-preview)'));
    // .msg-log-wrap is the direct conversation's transcript and nothing else; Channels' log sits apart.
    assert.equal(index.split('class="msg-log-wrap"').length, 2);
    const messages = index.slice(index.indexOf('<div class="view" id="view-message">'), index.indexOf('<div class="view" id="view-channels">'));
    assert(messages.includes('<div class="msg-log-wrap">\n                            <div class="lxmf-messages ui-scroll" id="lxmf-messages"'));
    const channels = index.slice(index.indexOf('<div class="view" id="view-channels">'), index.indexOf('<div class="view" id="view-calls">'));
    assert(!channels.includes('msg-log-wrap') && !channels.includes('settings-conv-preview'));
    // Tiles ship as small files, the reviewed ones byte for byte, and are masks from this origin.
    const tiles = [
        ['polka', '28px 28px', 'cd0e658e9975708ce64cc13b83fdf549609f7f1b3fd09e709d1e86ed3a528d03'],
        ['radio', '384px 384px', 'c30ae02d057e465ab979d09e913acd79d5de437e3101015e64cfab541bec11c3'],
        ['ratspeak', '384px 384px', 'f6cea5e3038594c7953a237cd853a5d3621e92a1572a7f886253e5ebaa5fbc0d'],
    ];
    for (const [id, size, sha256] of tiles) {
        const shipped = fs.readFileSync(path.join(root, 'dashboard/static/assets/chat-bg', id + '.svg'));
        assert.equal(require('node:crypto').createHash('sha256').update(shipped).digest('hex'), sha256, id + ' is the reviewed tile');
        assert(shipped.length < 16 * 1024);
        assert(css['14-messenger.css'].includes(`:root[data-chat-bg="${id}"] { --chat-bg-tile: url("/static/assets/chat-bg/${id}.svg"); --chat-bg-size: ${size};`));
    }
    assert(!allCss.includes('data:image/svg'), 'no inlined tiles');
    assert(css['14-messenger.css'].includes('-webkit-mask-image: var(--chat-bg-tile, linear-gradient(transparent, transparent)); mask-image: var(--chat-bg-tile,'));
    assert(css['14-messenger.css'].includes(':root[data-theme="light"] { --chat-bg-alpha: .065; }'));
    assert(css['14-messenger.css'].includes(':root[data-theme="dark"] { --chat-bg-alpha: .07; }'));
    assert(/@media \(prefers-contrast: more\) \{ :is\(\.msg-log-wrap, \.settings-conv-preview, \.settings-bg-thumb\)::before \{ display: none; \} \}/.test(allCss));
    assert(css['14-messenger.css'].includes(':root[data-chat-bg] .msg-day > time {'), 'day labels get a pill');
});

test('every theme mode paints its sent bubble one solid colour, stronger in the six weak modes', () => {
    assert(css['09-messaging.css'].includes('.msg-row--out .msg-bubble { background: var(--bubble-out-bg); border-bottom-right-radius: 6px; }'));
    assert(!/msg-row--out[^{]*\.msg-bubble[^{]*\{[^}]*background:[^};]*accent-bg-strong/.test(allCss), 'no see-through sent bubble');
    const families = page().context.RS.appearance.families.map(f => f.id);
    assert.equal(families.length, 10);
    const tokens = {};
    for (const m of css['00-palettes.css'].matchAll(/:root\[data-theme-family="([a-z-]+)"\]\[data-theme="(light|dark)"\] \{ --bubble-out-bg: (#[0-9A-F]{6}); \}/g)) {
        tokens[m[1] + ' ' + m[2]] = m[3];
    }
    for (const family of families) for (const mode of ['light', 'dark']) assert(tokens[family + ' ' + mode], family + ' ' + mode + ' has a solid sent bubble');
    assert.equal(Object.keys(tokens).length, 20);
    assert.deepEqual([tokens['nord light'], tokens['ratspeak light'], tokens['everforest light'], tokens['delft light'], tokens['rose-pine light'], tokens['catppuccin dark']],
        ['#C3CDDA', '#EBD1C6', '#D2D3B6', '#CBD5EF', '#E9D4D5', '#534C6B']);
});

(async () => {
    for (const { name, fn } of tests) {
        try { await fn(); } catch (error) { console.error('FAIL', name); throw error; }
    }
    console.log('Appearance settings tests passed (' + tests.length + ')');
})().catch(error => { console.error(error); process.exit(1); });
