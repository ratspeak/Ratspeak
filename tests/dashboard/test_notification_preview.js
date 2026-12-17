#!/usr/bin/env node
// Previews, the same on every platform: the row shows the stored setting (Neither when none), sends
// the one chosen, goes back to the old one when the change is refused, and asks before Name and message
// ("Show messages" or Cancel).
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'settings.js'),
    'utf8'
);

// The row sits with the notification toggle and follows it.
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'index.html'), 'utf8');
assert.match(html, /<div class="ui-prop" id="settings-row-notification-preview" hidden>/);
assert.match(html, /<button type="button" class="ui-select ui-select--inline" id="notification-preview-select" aria-haspopup="menu" aria-expanded="false" aria-label="Previews"><span class="v">Neither<\/span>/);
assert.ok(html.indexOf('id="settings-row-notifications"') < html.indexOf('id="settings-row-notification-preview"'));
assert.match(source, /_preview\.show\(data\.preview\);/);
assert.match(source, /_preview\.visible\(_notifPreferenceEnabled\);/);
assert.match(source, /_preview\.visible\(enabled\);/);

function functionSource(name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated ' + name);
}

function labels() {
    const start = source.indexOf('var NOTIFICATION_PREVIEW_LABELS = {');
    assert.notEqual(start, -1);
    return source.slice(start, source.indexOf('};', start) + 2);
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function load({ choice, reply, confirm }) {
    const seen = { invoked: [], toasts: [], choices: [], dialogs: [] };
    const value = { textContent: '' };
    const badge = {
        attributes: { 'aria-label': 'Previews' }, click: null,
        get textContent() { return value.textContent; },
        querySelector(selector) { return selector === '.v' ? value : null; },
        setAttribute(name, v) { this.attributes[name] = v; },
        getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
        addEventListener(name, fn) { if (name === 'click') this.click = fn; }
    };
    const row = { hidden: true };
    const context = {
        RS: {
            kit: {
                menu(trigger, opts) {
                    seen.choices.push(opts);
                    const pick = opts.items.find(item => labelValue[item.label] === choice);
                    if (pick) pick.onSelect();
                },
                esc: text => String(text),
                // The warning: confirm clicks "Show messages", else the dialog closes unanswered.
                dialog(opts) {
                    seen.dialogs.push(opts);
                    const button = { listeners: [], addEventListener(name, fn) { this.listeners.push(fn); } };
                    const built = { q: () => button, close() {} };
                    Promise.resolve().then(() => {
                        if (confirm) button.listeners.forEach(fn => fn());
                        else opts.onClose(null);
                    });
                    return built;
                }
            },
            invoke(name, args) {
                seen.invoked.push([name, JSON.parse(JSON.stringify(args))]);
                return reply;
            }
        },
        showToast(...args) { seen.toasts.push(args); },
        toastErrorCopy: (error, fallback) => fallback
    };
    const labelValue = { 'Name and message': 'name_and_message', 'Name only': 'name_only', 'Neither': 'neither' };
    const warning = source.slice(source.indexOf('var NOTIFICATION_PREVIEW_WARNING'), source.indexOf('\n', source.indexOf('var NOTIFICATION_PREVIEW_WARNING')));
    context.Promise = Promise;
    vm.runInNewContext(labels() + '\n' + warning + '\n' + functionSource('_settingsSetSelectValue') + '\n' + functionSource('_settingsOpenSelect') +
        '\n' + functionSource('_confirmMessageText') + '\n' + functionSource('_initNotificationPreview') +
        '\nvar controls = _initNotificationPreview(row, badge);', Object.assign(context, { row, badge }));
    return { controls: context.controls, badge, row, seen };
}

(async () => {
    let h = load({ choice: 'name_only', reply: Promise.resolve({ preview: 'name_only' }) });
    h.controls.show(undefined);
    assert.equal(h.badge.textContent, 'Neither', 'no setting means the default, the most private');
    h.controls.show('neither');
    assert.equal(h.badge.textContent, 'Neither');
    h.controls.visible(true);
    assert.equal(h.row.hidden, false);
    h.controls.visible(false);
    assert.equal(h.row.hidden, true, 'no previews to choose with alerts off');

    h.controls.show('name_and_message');
    h.badge.click();
    await settle();
    assert.deepEqual(h.seen.invoked, [['set_notification_preview', { preview: 'name_only' }]]);
    assert.equal(h.badge.textContent, 'Name only');
    assert.deepEqual(h.seen.dialogs, [], 'only Name and message asks');
    assert.equal(h.seen.choices[0].items[1].hint, '“Message from Alice.” without the text.');
    assert.equal(h.seen.choices[0].items[2].hint, 'Just “New message received.” A call always shows who is calling.');
    assert.equal(h.badge.getAttribute('aria-label'), 'Previews: Name only');

    // Name and message asks first: Cancel keeps the level, Show messages sets it.
    h = load({ choice: 'name_and_message', reply: Promise.resolve({ preview: 'name_and_message' }), confirm: false });
    h.controls.show('neither');
    h.badge.click();
    await settle();
    await settle();
    assert.equal(h.seen.dialogs.length, 1);
    assert.match(h.seen.dialogs[0].body, /Message text will show on your lock screen and in notifications, where anyone holding your device can read it\./);
    assert.match(h.seen.dialogs[0].foot, />Show messages<\/button>/);
    assert.match(h.seen.dialogs[0].foot, />Cancel<\/button>/);
    assert.deepEqual(h.seen.invoked, [], 'cancelled: nothing sent');
    assert.equal(h.badge.textContent, 'Neither');
    h = load({ choice: 'name_and_message', reply: Promise.resolve({ preview: 'name_and_message' }), confirm: true });
    h.controls.show('neither');
    h.badge.click();
    await settle();
    await settle();
    assert.deepEqual(h.seen.invoked, [['set_notification_preview', { preview: 'name_and_message' }]]);
    assert.equal(h.badge.textContent, 'Name and message');

    h = load({ choice: 'neither', reply: Promise.reject({ code: 'internal_error', message: 'disk full' }) });
    h.controls.show('name_and_message');
    h.badge.click();
    await settle();
    await settle();
    assert.equal(h.badge.textContent, 'Name and message', 'a refused change goes back');
    assert.deepEqual(h.seen.toasts, [['Could not change previews', 'toast-error', 4000]]);

    h = load({ choice: null, reply: Promise.resolve({}) });
    h.controls.show('name_only');
    h.badge.click();
    await settle();
    assert.deepEqual(h.seen.invoked, [], 'closing the choice changes nothing');
    assert.equal(h.badge.textContent, 'Name only');

    console.log('Notification preview tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
