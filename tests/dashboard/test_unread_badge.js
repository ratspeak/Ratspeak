#!/usr/bin/env node
// The app icon's unread count follows the sidebar's dots: direct messages plus Channels' attention total,
// sent to the shell (set_unread_badge) once per change, on a computer only.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const nav = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'nav.js'), 'utf8');
const head = nav.slice(0, nav.indexOf('window.setMessageUnreadSource = setMessageUnreadSource;'));

function page(desktop, fail) {
    const sent = [];
    const context = {
        Number, Promise,
        document: { getElementById: () => null, querySelector: () => null },
        RS: { invoke: (name, args) => { sent.push([name, args.count]); return fail ? Promise.reject(new Error('no')) : Promise.resolve(); } }
    };
    context.window = context;
    context.__RATSPEAK_DESKTOP__ = desktop;
    vm.createContext(context);
    vm.runInContext(head, context);
    return { context, sent };
}

(async () => {
    const p = page(true);
    p.context.setMessageUnreadSource('direct', 3);
    p.context.setMessageUnreadSource('channels', 2);
    p.context.setMessageUnreadSource('channels', 2);
    p.context.setMessageUnreadSource('direct', 0);
    p.context.setMessageUnreadSource('channels', 0);
    assert.deepEqual(JSON.parse(JSON.stringify(p.sent)), [['set_unread_badge', 3], ['set_unread_badge', 5], ['set_unread_badge', 2], ['set_unread_badge', 0]],
        'messages and channel mentions together, once per change, and zero clears it');

    const web = page(false);
    web.context.setMessageUnreadSource('direct', 4);
    assert.equal(web.sent.length, 0, 'a browser has no app icon');

    const failing = page(true, true);
    failing.context.setMessageUnreadSource('direct', 1);
    await new Promise(r => setTimeout(r, 0));
    failing.context.setMessageUnreadSource('direct', 1);
    assert.equal(failing.sent.length, 2, 'a count the shell missed is sent again');
    console.log('Unread badge checks passed');
})().catch(e => { console.error(e); process.exit(1); });
