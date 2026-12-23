#!/usr/bin/env node
'use strict';

// The passcode's screen and settings: what each shows, what it sends, and when
// a face or finger is asked for. The same test in both apps.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'app_lock.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const plain = value => JSON.parse(JSON.stringify(value));
const OPEN = {
    passcode: true, locked: false, minutes: 5, misses: 0, wait_secs: 0,
    available: true, ended: false, biometrics: false, biometrics_ready: false
};

function load(options = {}) {
    const seen = { invoked: [], reloads: 0, dialogs: [], menus: [], toasts: [], waysIn: [], routes: [] };
    const replies = Object.assign({
        api_app_lock: OPEN,
        biometry: { kind: null, key: null },
        app_lock_challenge: { challenge: 'Q0hB' },
        biometry_sign: { key: 'S0VZ', signature: 'U0lH' },
        biometry_enroll: { key: 'TkVX' },
        cover_in_switcher: null
    }, options.replies);
    const listeners = {};
    const documentListeners = {};

    class Node {
        constructor(tag) {
            Object.assign(this, { tagName: tag, listeners: {}, attributes: {}, value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, inert: false, parts: {} });
            this.classList = { contains: name => (this.className || '').split(' ').includes(name) };
        }
        addEventListener(name, fn) { this.listeners[name] = fn; }
        setAttribute(name, value) { this.attributes[name] = value; }
        getAttribute(name) { return this.attributes[name]; }
        focus() { seen.focused = this; }
        remove() { body.children.splice(body.children.indexOf(this), 1); }
        querySelector(selector) {
            const id = selector.replace('#', '');
            if (selector !== 'form' && !this.innerHTML.includes('id="' + id + '"')) return null;
            if (!this.parts[selector]) {
                this.parts[selector] = new Node('DIV');
                const markup = this.innerHTML.match(new RegExp('<[^>]*id="' + id + '"[^>]*>'));
                if (markup) this.parts[selector].hidden = / hidden/.test(markup[0]);
            }
            return this.parts[selector];
        }
    }
    const app = new Node('MAIN');
    const body = { children: [app], appendChild(node) { body.children.push(node); } };
    const settings = new Node('DIV');
    const storage = new Map(options.marks ? options.marks.map(mark => [mark, '1']) : []);
    const kept = new Map(options.kept || []);
    const context = {
        console, Date, Math, String, Array, Promise,
        setTimeout: fn => fn(), setInterval: fn => { seen.tick = fn; return 1; }, clearInterval() {},
        window: { __RATSPEAK_DESKTOP__: options.desktop === true, location: { reload() { seen.reloads++; } } },
        document: {
            readyState: 'complete', hidden: options.hidden === true, body,
            querySelector: () => null, getElementById: id => (id === 'settings-app-lock' ? settings : null),
            createElement: tag => new Node(tag.toUpperCase()),
            addEventListener(name, fn) { documentListeners[name] = fn; }
        },
        sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
        localStorage: { getItem: key => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) },
        escapeHtml: String, isMobile: () => !options.desktop,
        identityList: [], loadIdentities() {}, renderIdentityPage() {}, _hwUnlockCancel() {},
        profileAlone: () => options.beside !== true,
        showToast: text => seen.toasts.push(text),
        RS: {
            listen(name, fn) { listeners[name] = fn; },
            lockedData: { device: () => 'phone', waysIn: (...args) => seen.waysIn.push(args) },
            openNetworkRoute: (...args) => seen.routes.push(args),
            kit: {
                icon: name => '<i data-icon="' + name + '"></i>',
                menu: (trigger, opts) => seen.menus.push(opts),
                dialog(opts) {
                    const parts = {};
                    const handle = {
                        opts, open: true, dialog: new Node('DIV'),
                        q(selector) {
                            const name = selector.replace(/^#|\[data-lock="|"\]/g, '');
                            if (!(opts.body + opts.foot).includes('"' + name + '"')) return null;
                            if (!parts[name]) { parts[name] = new Node('DIV'); parts[name].firstElementChild = new Node('DIV'); }
                            return parts[name];
                        },
                        close() { if (!opts.canClose || opts.canClose()) handle.open = false; }
                    };
                    seen.dialogs.push(handle);
                    return handle;
                }
            },
            invoke(name, args) {
                seen.invoked.push(args === undefined ? [name] : [name, plain(args)]);
                let reply = replies[name];
                if (typeof reply === 'function') reply = reply(args);
                return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
            }
        }
    };
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'app_lock.js' });
    const lock = () => body.children.find(node => node.id === 'app-lock');
    return {
        seen, replies, listeners, documentListeners, context, settings, app, body, storage, kept, lock,
        api: context.RS.appLock,
        part: id => lock().querySelector('#app-lock-' + id),
        async type(text) {
            lock().querySelector('#app-lock-input').value = text;
            lock().querySelector('#app-lock-input').listeners.input();
            lock().querySelector('form').listeners.submit({ preventDefault() {} });
            await flush();
        },
        sent: name => seen.invoked.filter(call => call[0] === name).map(call => call[1])
    };
}

const refusal = (code, message) => Object.assign(new Error(message), { code });
const LOCKED = Object.assign({}, OPEN, { locked: true });
const FACE = { kind: 'face_id', key: 'S0VZ' };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the passcode opens the app, and the page starts over', async () => {
    const h = load({ replies: { api_app_lock: LOCKED, unlock_identity: { ok: true } } });
    await h.api.show();
    assert.equal(h.api.shown(), true);
    assert.equal(h.app.inert, true, 'nothing behind it takes focus');
    assert.equal(h.part('go').disabled, true);
    assert.equal(h.part('biometry').hidden, true);
    await h.type('short');
    assert.deepEqual(h.sent('unlock_identity'), [], 'six characters at least');
    await h.type('a passcode');
    assert.deepEqual(h.sent('unlock_identity'), [{ secret: 'a passcode' }]);
    assert.equal(h.seen.reloads, 1);
    assert.equal(h.storage.size, 0);
});

test('a wrong passcode says so; a wait holds the field and counts down', async () => {
    let reply = { ok: false, error: 'Wrong passcode.', wait_secs: 0 };
    const h = load({ replies: { api_app_lock: LOCKED, unlock_identity: () => reply } });
    await h.api.show();
    await h.type('not this');
    assert.equal(h.part('error').textContent, 'Wrong passcode.');
    assert.equal(h.part('input').disabled, false);
    reply = { ok: false, error: 'Wrong passcode. Try again in 10 minutes.', wait_secs: 600 };
    await h.type('nor this');
    assert.equal(h.part('error').textContent, 'Wrong passcode. Try again in 10 minutes.');
    assert.equal(h.part('input').disabled, true);
    assert.equal(h.seen.reloads, 0);

    const later = load({ replies: { api_app_lock: Object.assign({}, LOCKED, { misses: 5, wait_secs: 86400 }) } });
    await later.api.show();
    assert.equal(later.part('error').textContent, 'Too many wrong passcodes. Try again in 1 day.');
    assert.equal(later.part('go').disabled, true);
});

test('Face ID is asked for once by itself on a phone, and opens it with what it signed', async () => {
    const h = load({ replies: { api_app_lock: Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true }), biometry: FACE } });
    await h.api.show();
    await flush();
    assert.deepEqual(h.sent('biometry_sign'), [{ challenge: 'Q0hB' }]);
    assert.deepEqual(h.sent('unlock_app'), [{ key: 'S0VZ', signature: 'U0lH' }]);
    assert.equal(h.seen.reloads, 1);
});

test('a computer, a hidden page, and a passcode that is due do not ask', async () => {
    const ready = Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true });
    const computer = load({ desktop: true, replies: { api_app_lock: ready, biometry: { kind: 'touch_id', key: 'S0VZ' } } });
    await computer.api.show();
    await flush();
    assert.deepEqual(computer.sent('biometry_sign'), []);
    assert.match(computer.part('biometry').innerHTML, /Use Touch ID/);
    computer.part('biometry').listeners.click();
    await flush();
    assert.equal(computer.seen.reloads, 1);

    const hidden = load({ hidden: true, replies: { api_app_lock: ready, biometry: FACE } });
    await hidden.api.show();
    await flush();
    assert.deepEqual(hidden.sent('biometry_sign'), []);
    hidden.context.document.hidden = false;
    hidden.documentListeners.visibilitychange();
    await flush();
    assert.equal(hidden.sent('biometry_sign').length, 1, 'asked once it is seen');

    const due = load({ replies: { api_app_lock: Object.assign({}, ready, { biometrics_ready: false }), biometry: FACE } });
    await due.api.show();
    await flush();
    assert.equal(due.part('biometry').hidden, true);
    assert.deepEqual(due.sent('biometry_sign'), []);
});

test('a face or finger is the one way shown, and the passcode is a tap away', async () => {
    const ready = Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true });
    const h = load({ marks: ['ratspeak_locked_here'], replies: { api_app_lock: ready, biometry: FACE } });
    const shown = () => ['biometry', 'type', 'field', 'go', 'instead', 'forgot'].filter(id => !h.part(id).hidden);
    await h.api.show();
    assert.match(h.part('biometry').innerHTML, /data-icon="face".*Use Face ID/);
    assert.deepEqual(shown(), ['biometry', 'type']);
    h.part('type').listeners.click();
    assert.deepEqual(shown(), ['field', 'go', 'instead', 'forgot']);
    assert.equal(h.seen.focused, h.part('input'));
    assert.equal(h.part('instead').textContent, 'Use Face ID');
    h.part('instead').listeners.click();
    await flush();
    assert.equal(h.seen.reloads, 1);

    const without = load({ replies: { api_app_lock: LOCKED, biometry: FACE } });
    await without.api.show();
    assert.deepEqual(['biometry', 'type', 'instead'].filter(id => !without.part(id).hidden), []);
    assert.deepEqual(['field', 'go', 'forgot'].filter(id => without.part(id).hidden), []);
});

test('a cancelled prompt says nothing, and a changed face needs the passcode', async () => {
    const ready = Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true });
    const cancelled = load({ replies: { api_app_lock: ready, biometry: FACE, biometry_sign: refusal('cancelled', 'Cancelled.') } });
    await cancelled.api.show();
    await flush();
    assert.equal(cancelled.part('error').textContent, '');
    assert.equal(cancelled.part('biometry').hidden, false);
    cancelled.documentListeners.visibilitychange();
    await flush();
    assert.equal(cancelled.sent('biometry_sign').length, 1, 'no second prompt by itself');

    const changed = load({ replies: { api_app_lock: ready, biometry: Object.assign({}, FACE), biometry_sign: refusal('biometry_changed', 'Your enrolled faces or fingerprints changed. Enter your passcode.') } });
    await changed.api.show();
    await flush();
    assert.match(changed.part('error').textContent, /Enter your passcode/);
    assert.equal(changed.part('biometry').hidden, true);
    assert.equal(changed.part('field').hidden, false);

    const failed = load({ replies: { api_app_lock: ready, biometry: FACE, biometry_sign: refusal('biometry_unavailable', 'That didn’t work. Enter your passcode.') } });
    await failed.api.show();
    await flush();
    assert.equal(failed.part('field').hidden, false, 'the passcode it asks for is there');
    assert.equal(failed.part('instead').hidden, false);
});

test('an identity’s old PIN folds in, and the next page says so', async () => {
    const before = Object.assign({}, OPEN, { passcode: false });
    const h = load({ replies: { api_app_lock: before, unlock_identity: { ok: true } } });
    await h.api.show();
    assert.match(h.lock().innerHTML, /Enter your PIN/);
    assert.equal(h.lock().innerHTML.includes('app-lock-forgot'), false);
    await h.type('246810');
    assert.equal(h.storage.get('ratspeak_pin_folded'), '1');

    const next = load({ marks: ['ratspeak_pin_folded'], replies: { biometry: { kind: 'fingerprint', key: null }, set_app_lock_biometrics: Object.assign({}, OPEN, { biometrics: true }), add_app_lock_key: OPEN } });
    await next.api.arrived();
    await flush();
    assert.equal(next.seen.dialogs[0].opts.title, 'One PIN for all of Ratspeak');
    assert.equal(next.storage.size, 0, 'said once');
    next.seen.dialogs[0].q('[data-lock="use"]').listeners.click();
    await flush();
    assert.deepEqual(next.sent('set_app_lock_biometrics'), [{ enabled: true }]);
    assert.equal(next.sent('biometry_sign').length, 1, 'asked for once, as it is turned on');
    assert.deepEqual(next.sent('add_app_lock_key'), [{ key: 'TkVX' }]);
});

test('a key that cannot be made leaves it off', async () => {
    const none = Object.assign({}, OPEN);
    const h = load({ marks: ['ratspeak_pin_folded'], replies: {
        api_app_lock: none, biometry: { kind: 'face_id', key: null }, biometry_enroll: refusal('biometry_unavailable', 'That didn’t work.'),
        set_app_lock_biometrics: args => Object.assign({}, OPEN, { biometrics: args.enabled })
    } });
    await h.api.arrived();
    await flush();
    h.seen.dialogs[0].q('[data-lock="use"]').listeners.click();
    await flush();
    assert.deepEqual(h.sent('set_app_lock_biometrics'), [{ enabled: true }, { enabled: false }]);
    assert.deepEqual(h.seen.toasts, ['Couldn’t turn on Face ID']);
});

test('each page gives the host this app’s key, and makes one it lacks', async () => {
    const on = Object.assign({}, OPEN, { biometrics: true });
    const has = load({ replies: { api_app_lock: on, biometry: FACE, add_app_lock_key: on } });
    await has.api.arrived();
    assert.deepEqual(has.sent('add_app_lock_key'), [{ key: 'S0VZ' }]);
    assert.deepEqual(has.sent('biometry_enroll'), []);
    const lacks = load({ replies: { api_app_lock: on, biometry: { kind: 'face_id', key: null }, add_app_lock_key: on } });
    await lacks.api.arrived();
    assert.deepEqual(lacks.sent('add_app_lock_key'), [{ key: 'TkVX' }]);
    const off = load({ replies: { biometry: FACE } });
    await off.api.arrived();
    assert.deepEqual(off.sent('add_app_lock_key'), []);
});

test('a cancelled prompt leaves the switch off, and says nothing', async () => {
    const h = load({ replies: {
        biometry: { kind: 'face_id', key: null }, add_app_lock_key: OPEN, biometry_sign: refusal('cancelled', 'Cancelled.'),
        set_app_lock_biometrics: args => Object.assign({}, OPEN, { biometrics: args.enabled })
    } });
    await h.api.arrived();
    h.settings.listeners.change({ target: { checked: true, getAttribute: () => 'biometrics' } });
    await flush();
    assert.deepEqual(h.sent('set_app_lock_biometrics'), [{ enabled: true }, { enabled: false }]);
    assert.deepEqual(h.seen.toasts, []);
});

test('back at the lock, it waits for a host that is still starting', async () => {
    const ready = Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true });
    const h = load({ marks: ['ratspeak_locked_here'], replies: { api_app_lock: ready, biometry: FACE } });
    await h.api.show();
    await flush();
    let asked = 0;
    h.replies.api_app_lock = () => (++asked < 4 ? refusal('unavailable', 'Ratspeak Core is not running') : ready);
    h.context.document.hidden = true;
    h.documentListeners.visibilitychange();
    h.context.document.hidden = false;
    h.documentListeners.visibilitychange();
    await flush();
    assert.equal(asked, 4);
    assert.equal(h.sent('unlock_app').length, 1);
});

test('an app that was open all along gets its key when it is next seen', async () => {
    const h = load({ replies: { biometry: { kind: 'face_id', key: null } } });
    await h.api.arrived();
    assert.match(h.settings.innerHTML, /data-app-lock="biometrics"/, 'the switch is there while it is off');
    const on = Object.assign({}, OPEN, { biometrics: true });
    Object.assign(h.replies, { api_app_lock: on, add_app_lock_key: on });
    h.context.document.hidden = true;
    h.documentListeners.visibilitychange();
    h.context.document.hidden = false;
    h.documentListeners.visibilitychange();
    await flush();
    assert.deepEqual(h.sent('add_app_lock_key'), [{ key: 'TkVX' }]);

    const told = load({ desktop: true, replies: { biometry: { kind: 'touch_id', key: null } } });
    await told.api.arrived();
    Object.assign(told.replies, { api_app_lock: on, add_app_lock_key: on });
    told.listeners.app_lock_changed({ passcode: true, locked: false });
    await flush();
    assert.deepEqual(told.sent('add_app_lock_key'), [{ key: 'TkVX' }]);
});

test('after Lock now the button is there, and it asks by itself once you come back', async () => {
    const ready = Object.assign({}, LOCKED, { biometrics: true, biometrics_ready: true });
    const h = load({ marks: ['ratspeak_locked_here'], replies: { api_app_lock: ready, biometry: FACE, biometry_sign: refusal('cancelled', 'Cancelled.') } });
    await h.api.show();
    await flush();
    assert.equal(h.part('biometry').hidden, false);
    assert.deepEqual(h.sent('biometry_sign'), []);
    assert.equal(h.storage.size, 0);
    h.context.document.hidden = true;
    h.documentListeners.visibilitychange();
    h.context.document.hidden = false;
    h.documentListeners.visibilitychange();
    await flush();
    assert.equal(h.sent('biometry_sign').length, 1);
});

test('after a restart the passcode goes to the app that starts the host', async () => {
    let done = 0;
    let reply = refusal('wrong_passcode', 'Wrong passcode.');
    const h = load({ replies: { host_unlock: () => reply } });
    h.api.showRestart(() => done++);
    assert.match(h.lock().innerHTML, /This phone restarted\. Messages arrive once you unlock\./);
    await h.type('not this');
    assert.equal(h.part('error').textContent, 'Wrong passcode.');
    reply = {};
    await h.type('a passcode');
    assert.deepEqual(h.sent('host_unlock').pop(), { passcode: 'a passcode' });
    assert.equal(done, 1);
    assert.equal(h.api.clear('app'), false);
    assert.equal(h.api.clear('restart'), true);
    assert.equal(h.app.inert, false);
});

test('a forgotten passcode offers the ways in, and then asks for a new one', async () => {
    const h = load({ replies: { api_app_lock: LOCKED } });
    await h.api.show();
    h.part('forgot').listeners.click();
    const [title, , command, done] = h.seen.waysIn[0];
    assert.deepEqual([title, command], ['Forgot passcode?', 'recover_app_lock']);
    done();
    assert.equal(h.seen.reloads, 1);
    const next = load({ marks: ['ratspeak_passcode_ended'], replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false, ended: true }) } });
    await next.api.arrived();
    assert.equal(next.seen.dialogs[0].opts.title, 'Set a passcode');
});

test('setting a passcode checks it here first, then offers the fingerprint', async () => {
    const none = Object.assign({}, OPEN, { passcode: false });
    const h = load({ replies: { api_app_lock: none, set_app_passcode: OPEN, biometry: { kind: 'fingerprint', key: null } } });
    await h.api.arrived();
    assert.match(h.settings.innerHTML, /Set passcode/);
    const button = action => ({ target: { closest: () => ({ getAttribute: () => action }) } });
    h.settings.listeners.click(button('choose'));
    const sheet = h.seen.dialogs[0];
    const said = () => sheet.q('[data-lock="error"]').firstElementChild.textContent;
    const go = async (first, again) => {
        sheet.q('#app-lock-new').value = first;
        sheet.q('#app-lock-again').value = again;
        sheet.q('[data-lock="go"]').listeners.click();
        await flush();
    };
    await go('12345', '12345');
    assert.equal(said(), 'Use at least 6 digits.');
    await go('123456', '123457');
    assert.equal(said(), 'The passcodes don’t match.');
    assert.deepEqual(h.sent('set_app_passcode'), []);
    await go('123456', '123456');
    assert.deepEqual(h.sent('set_app_passcode'), [{ passcode: '123456', current: null }]);
    assert.equal(sheet.open, false);
    assert.equal(h.seen.dialogs[1].opts.title, 'Unlock with your fingerprint?');
    assert.deepEqual(h.seen.toasts, ['Passcode set for Ratspeak']);
});

test('a computer is never offered to lock immediately, and a phone is', async () => {
    for (const desktop of [true, false]) {
        const h = load({ desktop, replies: { api_app_lock: OPEN } });
        await h.api.arrived();
        h.settings.listeners.click({ target: { closest: () => ({ getAttribute: () => 'minutes' }) } });
        const labels = Array.from(h.seen.menus[0].items, item => item.label);
        assert.deepEqual(labels, desktop
            ? ['5 minutes', '15 minutes', '30 minutes', '1 hour', 'Only after a restart']
            : ['Immediately', '1 minute', '5 minutes', '15 minutes', '1 hour', 'Only after a restart']);
    }
});

test('the lock asks with the number pad for digits, in both apps and before a host runs', async () => {
    const keys = h => h.part('input').attributes.inputmode;
    for (const [digits, kept, expected] of [[true, null, 'numeric'], [false, '1', 'text'], [null, '1', 'numeric'], [null, null, 'text']]) {
        const h = load({ kept: kept ? [['ratspeak_passcode_digits', kept]] : [], replies: { api_app_lock: Object.assign({}, LOCKED, { digits }) } });
        await h.api.show();
        assert.equal(keys(h), expected, digits + ' ' + kept);
        if (digits !== null) assert.equal(h.kept.get('ratspeak_passcode_digits'), digits ? '1' : '0');
    }
    // Typed once where nothing was known, it is known from then on.
    const once = load({ replies: { host_unlock: {} } });
    once.api.showRestart(() => {});
    assert.equal(keys(once), 'text');
    await once.type('190274');
    assert.equal(once.kept.get('ratspeak_passcode_digits'), '1');
    // An identity's old PIN may be anything, whatever the passcode is.
    const pin = load({ kept: [['ratspeak_passcode_digits', '1']], replies: { api_app_lock: Object.assign({}, OPEN, { digits: true }) } });
    await pin.api.show();
    assert.equal(keys(pin), 'text');
    const none = load({ kept: [['ratspeak_passcode_digits', '1']], replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false, digits: null }) } });
    await none.api.arrived();
    assert.equal(none.kept.size, 0);
});

test('a phone sets a passcode with the number pad, and ABC gives letters', async () => {
    const choose = async (lock, options) => {
        const h = load(Object.assign({ replies: { api_app_lock: Object.assign({}, OPEN, lock) } }, options));
        await h.api.arrived();
        h.settings.listeners.click({ target: { closest: () => ({ getAttribute: () => 'choose' }) } });
        const sheet = h.seen.dialogs[0];
        return { h, sheet, q: id => sheet.q('#app-lock-' + id), turn: sheet.q('[data-lock="keys"]') };
    };
    const first = await choose({ passcode: false, digits: null });
    const modes = c => [c.q('new').attributes.inputmode, c.q('again').attributes.inputmode];
    assert.deepEqual(modes(first), ['numeric', 'numeric']);
    assert.equal(first.turn.textContent, 'ABC');
    assert.equal(first.q('new-help').textContent, 'At least 6 digits.');
    first.q('new').value = '1902';
    first.turn.listeners.click();
    assert.deepEqual(modes(first), ['text', 'text']);
    assert.equal(first.turn.textContent, '123');
    assert.equal(first.q('new').value, '1902', 'what was typed stays');
    assert.equal(first.h.seen.focused, first.q('new'));
    first.sheet.q('[data-lock="go"]').listeners.click();
    assert.equal(first.sheet.q('[data-lock="error"]').firstElementChild.textContent, 'Use at least 6 characters.');

    const letters = await choose({ digits: false });
    assert.deepEqual(modes(letters), ['text', 'text'], 'changing one starts with the keys it has');
    assert.match(letters.sheet.opts.body, /id="app-lock-current" type="password" inputmode="text"/);
    const numbers = await choose({ digits: true });
    assert.deepEqual(modes(numbers), ['numeric', 'numeric']);
    assert.match(numbers.sheet.opts.body, /id="app-lock-current" type="password" inputmode="numeric"/);

    const computer = await choose({ passcode: false, digits: null }, { desktop: true });
    assert.equal(computer.turn, null);
    assert.match(computer.sheet.opts.body, /At least 6 letters or numbers\./);
});

test('Return goes to the next empty field, then sets the passcode', async () => {
    const h = load({ replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false }), set_app_passcode: OPEN } });
    await h.api.arrived();
    h.settings.listeners.click({ target: { closest: () => ({ getAttribute: () => 'choose' }) } });
    const sheet = h.seen.dialogs[0];
    const fields = [sheet.q('#app-lock-new'), sheet.q('#app-lock-again')];
    fields.forEach(input => { input.tagName = 'INPUT'; });
    sheet.dialog.querySelectorAll = () => fields;
    const enter = target => sheet.dialog.listeners.keydown({ key: 'Enter', target, preventDefault() {} });
    fields[0].value = 'tidal-88';
    enter(fields[0]);
    assert.equal(h.seen.focused, fields[1]);
    assert.deepEqual(h.sent('set_app_passcode'), []);
    fields[1].value = 'tidal-88';
    enter(fields[1]);
    assert.deepEqual(h.sent('set_app_passcode'), [{ passcode: 'tidal-88', current: null }]);
});

test('Settings: the whole section alone, and Ratspeak Core’s own beside it', async () => {
    const alone = load({ replies: { biometry: FACE } });
    await alone.api.arrived();
    await flush();
    for (const text of ['Change', 'Auto-lock', '5 minutes', 'Lock now', 'Turn off passcode']) assert(alone.settings.innerHTML.includes(text), text);
    const beside = load({ beside: true });
    await beside.api.arrived();
    assert.match(beside.settings.innerHTML, /data-app-lock="core"/);
    assert.match(beside.settings.innerHTML, /Lock now/);
    assert.equal(beside.settings.innerHTML.includes('Turn off passcode'), false);
    const cannot = load({ replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false, available: false }) } });
    await cannot.api.arrived();
    assert.equal(cannot.settings.hidden, true, 'nothing to protect it with');
    assert.equal(cannot.api.identityPins(), true);
});

test('a phone covers what was open on the way out, until the host says it is open', async () => {
    const cover = h => h.app && h.body.children.some(node => (node.className || '').includes('app-lock-cover'));
    const leave = async h => { h.context.document.hidden = true; h.documentListeners.visibilitychange(); await flush(); };
    const back = async h => { h.context.document.hidden = false; h.documentListeners.visibilitychange(); await flush(); };

    const h = load();
    await h.api.arrived();
    await leave(h);
    assert.equal(cover(h), true);
    await back(h);
    assert.equal(cover(h), false);
    assert.equal(h.seen.reloads, 0);

    // Locked while it was away, or nothing answers: it starts over, still covered.
    for (const reply of [LOCKED, new Error('host_unavailable')]) {
        await leave(h);
        h.replies.api_app_lock = reply;
        h.seen.reloads = 0;
        await back(h);
        assert.equal(cover(h), true);
        assert.equal(h.seen.reloads, 1);
        h.replies.api_app_lock = OPEN;
        await back(h);
    }

    for (const options of [{ desktop: true }, { replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false }) } }]) {
        const other = load(options);
        await other.api.arrived();
        await leave(other);
        assert.equal(cover(other), false);
    }
});

test('the app switcher is covered only while there is a passcode', async () => {
    const h = load();
    await h.api.arrived();
    assert.deepEqual(h.sent('cover_in_switcher').pop(), { on: true });
    const none = load({ replies: { api_app_lock: Object.assign({}, OPEN, { passcode: false }) } });
    await none.api.arrived();
    assert.deepEqual(none.sent('cover_in_switcher').pop(), { on: false });
});

test('a lock or unlock anywhere starts the page over', async () => {
    const h = load();
    await h.api.arrived();
    h.listeners.app_lock_changed({ passcode: true, locked: false });
    await flush();
    assert.equal(h.seen.reloads, 0);
    h.listeners.app_lock_changed({ passcode: true, locked: true });
    assert.equal(h.seen.reloads, 1);
    assert.equal(h.api.shown(), true, 'covered before it reloads');
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try { await fn(); console.log('  ok  ' + name); } catch (error) { failed++; console.error('FAIL  ' + name + '\n' + error.stack); }
    }
    if (failed) process.exit(1);
    console.log('App lock tests passed');
})();
