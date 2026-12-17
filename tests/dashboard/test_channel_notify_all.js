#!/usr/bin/env node
// Every channel alerts only when someone @-mentions you; a room's "Notify for all
// messages" switch, off by default, in its settings and its menu, alerts for every post. Kit components only.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/channels.js'), 'utf8');
const range = (from, to) => {
    const a = source.indexOf('function ' + from + '('), b = source.indexOf('function ' + to + '(', a);
    assert(a >= 0 && b > a, from);
    return source.slice(a, b);
};
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function element(tag) {
    const el = {
        tagName: tag.toUpperCase(), children: [], attributes: {}, listeners: {}, className: '', textContent: '',
        checked: false, disabled: false, id: '',
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        addEventListener(type, fn) { this.listeners[type] = fn; }
    };
    return el;
}

function harness(level, refuse) {
    const calls = [], toasts = [];
    const ctx = {
        _channelsFieldSeq: 0,
        document: { createElement: element },
        showToast: (text, tone) => toasts.push([text, tone]),
        channelsRefreshUnread: () => { calls.push(['refresh']); return Promise.resolve(); },
        RS: { invoke: (name, args) => {
            calls.push([name, JSON.parse(JSON.stringify(args))]);
            return refuse ? Promise.reject(new Error('Hub unreachable')) : Promise.resolve({});
        } }
    };
    vm.createContext(ctx);
    vm.runInContext(range('_channelsNotifiesAll', 'channelsOpenRoomOptions'), ctx);
    const unread = { notification_level: level };
    const context = { hub_destination_hash: 'ab'.repeat(16), room_name: '#ops' };
    return { ctx, calls, toasts, unread, context };
}

(async () => {
    // Off by default; a room Muted in Ratspeak 1.x reads as off too.
    for (const [level, on] of [['mentions', false], ['mute', false], ['all', true], [undefined, false]]) {
        const h = harness(level);
        const row = h.ctx._channelsNotifyAllRow(h.context, h.unread);
        assert.equal(row.input.checked, on, String(level));
    }

    // The kit's group, prop and switch, labelled and described.
    let h = harness('mentions');
    let row = h.ctx._channelsNotifyAllRow(h.context, h.unread);
    assert.equal(row.group.className, 'ui-group channel-room-notify');
    const prop = row.group.children[0];
    assert.equal(prop.className, 'ui-prop');
    const [text, toggle] = prop.children;
    assert.equal(text.children[0].textContent, 'Notify for all messages');
    assert.equal(text.children[1].textContent, 'When this is off, you’re notified only when someone @-mentions you.');
    assert.equal(toggle.className, 'ui-switch');
    assert.equal(toggle.children[1].className, 'track');
    assert.equal(row.input.attributes.role, 'switch');
    assert.equal(row.input.attributes['aria-labelledby'], text.children[0].id);
    assert.equal(row.input.attributes['aria-describedby'], text.children[1].id);

    // On: every post alerts; off: mentions only. The host keeps it for every app.
    row.input.checked = true;
    row.input.listeners.change();
    assert.equal(row.input.disabled, true, 'one change at a time');
    await flush();
    assert.deepEqual(h.calls[0], ['set_channel_room_notification_level', { args: {
        hub_destination_hash: 'ab'.repeat(16), room: '#ops', notification_level: 'all' } }]);
    assert.deepEqual(h.calls[1], ['refresh']);
    assert.equal(h.unread.notification_level, 'all');
    assert.equal(row.input.disabled, false);
    row.input.checked = false;
    row.input.listeners.change();
    await flush();
    assert.equal(h.calls[2][1].args.notification_level, 'mentions');

    // A refused change goes back, with the reason.
    h = harness('mentions', true);
    row = h.ctx._channelsNotifyAllRow(h.context, h.unread);
    row.input.checked = true;
    row.input.listeners.change();
    await flush();
    assert.equal(row.input.checked, false);
    assert.equal(h.unread.notification_level, 'mentions');
    assert.deepEqual(h.toasts, [['Hub unreachable', 'toast-error']]);

    // The room's menu carries the same switch as a checked item, and its settings sheet the row.
    const menu = source.slice(source.indexOf('function channelsOpenRoomOptions('), source.indexOf('function _channelsConfirmForgetRoom('));
    assert.match(menu, /label: 'Notify for all messages',\n            icon: 'bell',\n            checked: _channelsNotifiesAll\(unread\),/);
    assert.match(menu, /_channelsSetNotifyAll\(context, unread, !_channelsNotifiesAll\(unread\)\)/);
    const details = source.slice(source.indexOf('function channelsOpenRoomDetails('));
    assert.match(details, /var notifyAll = _channelsNotifyAllRow\(context, unread\);\n    built\.body\.appendChild\(notifyAll\.group\);/);
    assert(!source.includes("['mute', 'Muted']"), 'no third choice');
    console.log('Channel Notify for all messages passed');
})().catch(error => { console.error(error); process.exit(1); });
