#!/usr/bin/env node
// The announce tip and the companion note: where they point, what
// they say, that they wait for the reader, and how they carry the announce result.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const nav = fs.readFileSync(path.join(root, 'static/js/nav.js'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'static/js/settings.js'), 'utf8');
const start = nav.indexOf("var FIRST_RUN_ANNOUNCE_HINT_KEY = 'ratspeak_first_run';");
const end = nav.indexOf('\n};\n', nav.indexOf('RS.firstRun = {')) + 4;
assert(start > 0 && end > start, 'first-run section found');
const section = nav.slice(start, end);

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function element(tag) {
    const classes = new Set();
    const el = {
        tagName: tag, children: [], style: { setProperty() {} }, dataset: {}, listeners: {}, textContent: '',
        attrs: {}, removed: false,
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)),
            contains: c => classes.has(c)
        },
        set className(value) { classes.clear(); value.split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
        get className() { return Array.from(classes).join(' '); },
        setAttribute(k, v) { this.attrs[k] = v; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        appendChild(child) { this.children.push(child); return child; },
        insertBefore(child, ref) { this.children.unshift(child); return child; },
        remove() { this.removed = true; },
        getBoundingClientRect: () => ({ left: 100, top: 40, width: 80, height: 32, bottom: 72 }),
        get offsetWidth() { return 320; }
    };
    let html = '';
    Object.defineProperty(el, 'innerHTML', {
        get: () => html,
        set(value) {
            html = value;
            el.parts = {};
            ['first-run-hint-icon', 'first-run-hint-text', 'first-run-hint-sub', 'first-run-hint-actions', 'first-run-hint-counter']
                .forEach(name => {
                    if (value.includes('class="' + name + '"')) {
                        const part = element('SPAN');
                        const counter = /class="first-run-hint-counter">([^<]*)</.exec(value);
                        if (name === 'first-run-hint-counter' && counter) part.textContent = counter[1];
                        el.parts[name] = part;
                    }
                });
        }
    });
    el.querySelector = selector => {
        const name = selector.replace(/^\./, '');
        if (el.parts && el.parts[name]) return el.parts[name];
        const action = /^\[data-first-run-action="([^"]+)"\]$/.exec(selector);
        if (action) return el.children.find(c => c.dataset.firstRunAction === action[1]) || null;
        return null;
    };
    return el;
}

function harness(options = {}) {
    const stored = Object.assign({}, options.stored || {});
    const timers = [];
    const appended = [];
    const bar = element('NAV');
    const dashAnnounce = element('BUTTON');
    const live = element('P');
    const trigger = options.trigger === false ? null : element('BUTTON');
    // The phone's Menu tab, at the bar's right end.
    const menuTab = options.trigger === false ? null : element('BUTTON');
    if (menuTab) menuTab.getBoundingClientRect = () => ({ left: 292, top: 760, width: 98, height: 62, bottom: 822 });
    const calls = { announce: 0, replay: 0 };
    const context = {
        console, Math, Number, Array, Object, String, isFinite, Date,
        setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
        clearTimeout() {},
        requestAnimationFrame: fn => fn(),
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }),
        navigator: { userAgent: options.userAgent || 'Macintosh' },
        localStorage: {
            getItem: k => (Object.hasOwn(stored, k) ? stored[k] : null),
            setItem: (k, v) => { stored[k] = String(v); },
            removeItem: k => { delete stored[k]; }
        },
        innerWidth: options.mobile ? 390 : 1200,
        innerHeight: 800,
        document: {
            body: { appendChild(el) { appended.push(el); } },
            querySelector: sel => (sel === '.bottom-bar' ? bar : sel.includes('.ui-detail.is-open') && options.chat ? element('DIV') : null),
            getElementById: id => (id === 'bottom-bar' ? bar : id === 'bb-menu' ? menuTab : id === 'dash-announce' ? dashAnnounce : id === 'first-run-hint-status' ? live : null),
            createElement: element
        },
        isMobile: () => !!options.mobile,
        isCompactLayout: () => !!options.mobile,
        isAndroid: () => !!options.android,
        _isHostGated: () => false,
        _anyInterfaceOnline: options.online === undefined ? true : options.online,
        _pendingAnnounceOrigin: null,
        currentView: options.view || 'dashboard',
        // As settings.js does: a refusal reports itself to the tip.
        tryTriggerAnnounce: () => {
            calls.announce++;
            if (!options.refuse) return true;
            listeners['ratspeak-manual-announce-result']({ detail: { success: false, error: 'cooldown' } });
            return false;
        },
        RS: {
            invoke: () => Promise.resolve({ auto_announce_interval: 1800 }),
            welcome: { replay() { calls.replay++; } },
            // The desktop sidebar foot (net_status.js); on a phone, a head's tag the note never points at.
            netShell: { trigger: () => trigger }
        }
    };
    context.window = context;
    if (options.mobile) context.__RATSPEAK_MOBILE__ = true;
    else context.__RATSPEAK_DESKTOP__ = true;
    vm.runInNewContext(section, context, { filename: 'nav.js#first-run' });
    const listeners = {};
    context.window.addEventListener = (type, fn) => { listeners[type] = fn; };
    vm.runInContext('bindFirstRunAnnounceListener();', context);
    return {
        context, stored, timers, appended, calls, live, trigger, menuTab,
        run: code => vm.runInContext(code, context),
        tip: () => appended.filter(el => !el.removed).slice(-1)[0] || null,
        result: detail => listeners['ratspeak-manual-announce-result']({ detail }),
        fire() { const due = timers.splice(0); due.forEach(t => t.fn()); }
    };
}

function lines(tip) {
    return [tip.parts['first-run-hint-text'].textContent, tip.parts['first-run-hint-sub'].textContent];
}
function actions(tip) {
    return tip.parts['first-run-hint-actions'].children.map(c => c.textContent);
}

test('passive tip waits for a connection, then points at the bottom bar on phones', async () => {
    const offline = harness({ mobile: true, online: false });
    offline.run('updateFirstRunInterfaceHintGate({ ways: [{ kind: \'tcp\', items: [{ name: \'Ruby\', state: \'up\' }] }] }); showFirstRunTooltip();');
    assert.equal(offline.tip(), null, 'nothing before a connection is up');

    const h = harness({ mobile: true });
    h.run('updateFirstRunInterfaceHintGate({ ways: [{ kind: \'tcp\', items: [{ name: \'Ruby\', state: \'up\' }] }] })');
    h.fire();
    const tip = h.tip();
    assert(tip, 'shown once a connection is up');
    assert.equal(lines(tip)[0], 'Tap and hold the bottom bar to announce');
    assert.deepEqual(actions(tip), ['Announce now', 'Got it']);
    assert.equal(tip.attrs.role, 'region');
    await flush();
    assert.match(lines(tip)[1], /so people can find you and message you\. Ratspeak also announces every 30 minutes\.$/);
    // No timer takes it away.
    h.fire();
    assert.equal(tip.removed, false);
});

test('the tour shows step 2 of 2 even before a connection, and desktop points at Announce', () => {
    const h = harness({ online: false });
    h.run('RS.firstRun.startTour()');
    h.fire();
    const tip = h.tip();
    assert(tip, 'the tour does not wait for a connection');
    assert.equal(tip.parts['first-run-hint-counter'].textContent, '2 of 2');
    assert.equal(lines(tip)[0], 'Click Announce to let people find you');
    assert.deepEqual(actions(tip), ['Got it'], 'desktop clicks the real button');
    assert(tip.classList.contains('first-run-hint--below'));
    const away = harness({ view: 'peers' });
    away.run('RS.firstRun.startTour()');
    away.fire();
    assert.equal(away.tip(), null, 'off Home there is nothing to point at');
});

test('the tip carries the announce result', () => {
    const h = harness({ mobile: true });
    h.run('RS.firstRun.startTour()');
    h.fire();
    const tip = h.tip();
    assert.equal(h.run('RS.firstRun.showing()'), true);
    h.result({ success: false, error: 'no_interfaces' });
    assert.equal(lines(tip)[0], 'Connect to a server first.');
    assert.equal(actions(tip)[0], 'Connect');
    tip.parts['first-run-hint-actions'].children[0].listeners.click({ stopPropagation() {} });
    assert.equal(h.calls.replay, 1);
    h.result({ success: false, error: 'not_ready' });
    assert.equal(lines(tip)[0], 'Ratspeak is still starting. Try again in a moment.');
    h.result({ success: true, disposition: 'queued' });
    assert.equal(lines(tip)[0], 'Your announce is on its way.');
    assert.equal(lines(tip)[1], 'People on the network can now find you.');
    assert.equal(h.stored.ratspeak_first_run, 'done');
});

test('Announce now is the one-tap way to announce; a refused tap says why', () => {
    const h = harness({ mobile: true, refuse: true });
    h.run('RS.firstRun.startTour()');
    h.fire();
    const tip = h.tip();
    tip.parts['first-run-hint-actions'].children[0].listeners.click({ stopPropagation() {} });
    assert.equal(h.calls.announce, 1);
    assert.equal(lines(tip)[0], 'You just announced. Try again in a few seconds.');
});

test('Got it ends the tip and brings the companion note once', () => {
    const h = harness({ mobile: true });
    h.run('RS.firstRun.startTour()');
    h.fire();
    const tip = h.tip();
    tip.parts['first-run-hint-actions'].children[1].listeners.click({ stopPropagation() {} });
    assert.equal(h.stored.ratspeak_first_run, 'done');
    h.fire();
    h.fire();
    const note = h.tip();
    assert(note && note !== tip, 'the companion note follows');
    assert.equal(lines(note)[0], 'Your connections live here');
    assert.equal(lines(note)[1], 'Find them in Menu, under Ratspeak Core.');
    assert(note.classList.contains('first-run-hint--above'), 'it points down at the Menu tab');
    assert.equal(note.style.bottom, (h.context.innerHeight - 760 + 12) + 'px', '12 px above the tab');
    assert.equal(note.style.left, (390 - 320 - 16) + 'px', 'kept on screen at the right');
    assert(note.classList.contains('first-run-hint--note'), 'still a note: a view change leaves it be');
    assert.equal(h.run('RS.firstRun.showing()'), false, 'an announce result is not the note’s');
    assert(actions(note).includes('Take the tour'));
    note.parts['first-run-hint-actions'].children[0].listeners.click({ stopPropagation() {} });
    assert.equal(h.stored.ratspeak_companion_note, 'done');
    assert.equal(h.run('showFirstRunCompanionNote()'), false, 'never again');
});

test('the companion note points at your name on a desktop, and never describes mechanics', () => {
    const h = harness();
    assert.equal(h.run('RS.firstRun.companionLine()'), 'Turn them on and off from your name, bottom left.');
    assert.equal(harness({ mobile: true }).run('RS.firstRun.companionLine()'), 'Find them in Menu, under Ratspeak Core.');
    assert.equal(h.run('showFirstRunCompanionNote()'), true);
    const note = h.tip();
    assert.equal(lines(note)[0], 'Your connections live here');
    assert(note.classList.contains('first-run-hint--above'), 'above the sidebar foot, pointing down at it');
    assert.equal(note.style.bottom, (h.context.innerHeight - 40 + 12) + 'px', '12 px above the trigger');
    const lone = harness({ trigger: false });
    lone.run('showFirstRunCompanionNote()');
    assert(!lone.tip(), 'with nothing on screen to point at it waits');
    const auto = s => h.run('RS.firstRun.autoAnnounceText(' + s + ')');
    assert.equal(auto(0), 'Automatic announcing is off.');
    assert.equal(auto(900), 'Ratspeak also announces every 15 minutes.');
    assert.equal(auto(3600), 'Ratspeak also announces every hour.');
    assert.equal(auto(7200), 'Ratspeak also announces every 2 hours.');
    const firstRunSettings = settings.slice(settings.indexOf('// Settings › Start Ratspeak Core automatically'),
        settings.indexOf('function renderSettingsVersion()'));
    assert(firstRunSettings.length > 0);
    assert(!/in the background/i.test(section + firstRunSettings));
});

test('the companion note never sits over an open chat, on a phone or a desktop', () => {
    for (const mobile of [true, false]) {
        const options = { mobile, chat: true };
        const h = harness(options);
        h.run('showFirstRunCompanionNote()');
        assert(!h.tip(), 'it waits while a chat is open');
        options.chat = false;
        h.fire();
        const note = h.tip();
        assert.equal(lines(note)[0], 'Your connections live here');
        h.run('_firstRunCompanionFollow()');
        assert(note.classList.contains('visible'), 'it stays on the main screen');
        options.chat = true;
        h.run('_firstRunCompanionFollow()');
        assert(note.classList.contains('dismissing'), 'a chat opening takes it away');
        assert.equal(h.stored.ratspeak_companion_note, undefined, 'and it is not done');
    }
});

test('a set-up connection is a server, a radio, or Local Network that is not off (network_status)', () => {
    const h = harness();
    const count = s => h.run('_firstRunConfiguredInterfaceCount(' + JSON.stringify(s) + ')');
    assert.equal(count({ ways: [{ kind: 'tcp', items: [{ state: 'pending' }, { state: 'off' }] }, { kind: 'lora', items: [{ state: 'paused' }] }] }), 2);
    assert.equal(count({ ways: [{ kind: 'ble', items: [{ state: 'up' }] }, { kind: 'local', items: [] }] }), 0, 'Bluetooth Peer and an empty Local Network are not set up');
    assert.equal(count(null), 0);
});

test('the announce result reaches the tip without a toast as well', () => {
    assert(settings.includes("var toast = tip ? function() {} : showToast;"));
    assert(settings.includes("window.dispatchEvent(new CustomEvent('ratspeak-manual-announce-result', { detail: data }));"));
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try {
            await fn();
            console.log('  ok  ' + name);
        } catch (error) {
            failures++;
            console.error('FAIL  ' + name);
            console.error(error && error.stack ? error.stack : error);
        }
    }
    if (failures) {
        console.error(failures + ' failure(s)');
        process.exit(1);
    }
    console.log('all ' + tests.length + ' first-run tip checks passed');
})();
