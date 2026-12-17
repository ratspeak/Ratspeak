#!/usr/bin/env node
// Real web adapter with in-memory fetch/WebSocket/DOM doubles. No server, app,
// browser, Tauri injection, listener, profile or Network runtime is started.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/web_connection.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const tests = [];
function test(name, run) { tests.push({name, run}); }

function harness(options = {}) {
    const calls = [], sockets = [], events = {}, timers = new Map(), storage = options.storage || new Map();
    let id = 0, cleared = 0, locationTarget = '', allowLogout = options.allowLogout !== false;
    const meta = {protocol:1, api:'1.1', csrf:'c'.repeat(64), epoch:'epoch', igen:2, rgen:3,
        identity:{active:'a'.repeat(32), locked:false}, messenger_version:'1.1.0', insecure_http:false,
        commands:['api_contacts', 'api_file_read_chunk', 'api_app_settings', 'api_identity', 'api_list_identities', 'api_lxmf_conversations'], events:['unread_total', 'storage_error', 'contacts_update', 'lxmf_identity'],
        idle_remaining_seconds:1800, absolute_remaining_seconds:28800};
    const body = {replaceChildren() { cleared++; }, appendChild() {}};
    const document = {hidden:false, body, querySelectorAll() { return []; },
        createElement() { return {}; }, addEventListener(name, fn) { events[name] = fn; }};
    Object.defineProperty(document, 'cookie', {get() { throw new Error('The web adapter must not read HttpOnly credentials'); }});
    class Socket {
        constructor(url, protocols) { this.url = url; this.protocols = protocols; this.sent = []; sockets.push(this); }
        send(value) { this.sent.push(JSON.parse(value)); }
        close(code = 1000) { if (this.onclose) this.onclose({code}); }
        receive(value) { this.onmessage({data:JSON.stringify(value)}); }
    }
    const context = {console, URL, Error, Promise, Object, Map, Set, Date, AbortController,
        document, WebSocket:Socket,
        localStorage:{getItem:key => storage.get(key) || null, setItem:(key, value) => storage.set(key, value), removeItem:key => storage.delete(key)},
        location:{protocol:'https:', host:'127.0.0.1:5050', replace(value) { locationTarget = value; }, reload() { locationTarget = 'reload'; }},
        setTimeout(fn, delay) { timers.set(++id, {fn, delay}); return id; }, clearTimeout(id) { timers.delete(id); },
        async fetch(url, opts) {
            calls.push({url, opts});
            if (url.endsWith('/logout') && !allowLogout) throw new Error('offline');
            let response = url.endsWith('/session') ? {...meta} : url.endsWith('/activity')
                ? {idle_remaining_seconds:1800, absolute_remaining_seconds:27000}
                : url.endsWith('/api_app_settings') ? {paper_messages_enabled:false} : [];
            const name = url.split('/').at(-1);
            if (options.responses && name in options.responses) response = options.responses[name];
            return {ok:true, status:200, json:async () => response, arrayBuffer:async () => new Uint8Array([0, 255]).buffer};
        },
    };
    context.window = context;
    context.RS = {};
    context.addEventListener = (name, fn) => { events[name] = fn; };
    vm.runInNewContext(source, context, {filename:'web_connection.js'});
    return {context, connection:context.RS.connection, calls, sockets, events, meta, timers, storage,
        cleared:() => cleared, target:() => locationTarget, allowLogout:() => { allowLogout = true; },
        async ready() {
            await flush(); const socket = sockets.at(-1); assert(socket); socket.onopen();
            socket.receive({type:'ready', protocol:1, epoch:meta.epoch, igen:meta.igen, rgen:meta.rgen});
            await flush(); return socket;
        }};
}

test('waits for the real web handshake, forwards CSRF and raw bytes, and denies missing capabilities', async () => {
    const h = harness();
    const waiting = h.connection.invoke('api_contacts', {});
    await flush(); assert.equal(h.calls.filter(call => call.url.includes('/call/')).length, 0);
    const socket = await h.ready(); await waiting;
    assert.equal(socket.url, 'wss://127.0.0.1:5050/_gateway/events');
    assert.deepEqual(Array.from(socket.protocols), ['ratspeak.web.v1', 'csrf.' + h.meta.csrf]);
    assert(!socket.url.includes(h.meta.csrf));
    const call = h.calls.find(call => call.url.endsWith('/api_contacts'));
    assert.equal(call.opts.credentials, 'same-origin'); assert.equal(call.opts.cache, 'no-store');
    assert.equal(call.opts.headers['X-Ratspeak-CSRF'], h.meta.csrf);
    assert.deepEqual(Array.from(new Uint8Array(await h.connection.invoke('api_file_read_chunk', {}))), [0, 255]);
    await assert.rejects(h.connection.invoke('api_factory_reset', {}), {code:'forbidden'});
    assert(!h.calls.some(call => call.url.includes('api_factory_reset')));
    assert.equal(h.context.__TAURI_INTERNALS__, undefined);
});

test('private identity and emoji caches stay in memory; native preferences do not change the host', async () => {
    const h = harness(); await h.ready();
    h.connection.privateStorage.setItem('ratspeak_identity_hash', 'private identity');
    h.connection.privateStorage.setItem('emoji_recent', 'private content');
    assert.equal(h.connection.privateStorage.getItem('ratspeak_identity_hash'), 'private identity');
    assert.equal(h.storage.size, 0);
    await h.connection.invoke('set_paper_messages_enabled', {enabled:true});
    assert(!(h.calls.some(call => call.url.includes('set_paper_messages_enabled'))));
    assert.equal((await h.connection.invoke('api_app_settings')).paper_messages_enabled, true);
    h.events.pagehide();
    assert.equal(h.connection.privateStorage.getItem('ratspeak_identity_hash'), null);
    assert.equal(h.cleared(), 1); assert.equal(h.target(), '');
    h.events.pageshow({persisted:true}); assert.equal(h.target(), 'reload');
});

test('replay cursor suppresses duplicates; stale identity events immediately erase the private view', async () => {
    const h = harness(); const socket = await h.ready();
    let delivered = 0;
    await h.connection.listen('unread_total', () => delivered++);
    const event = {epoch:'epoch', igen:2, rgen:3, seq:8, name:'unread_total', payload:{count:1}};
    socket.receive({type:'event', event}); socket.receive({type:'event', event});
    assert.equal(delivered, 1);
    socket.close(1006);
    assert.equal((await h.connection.invoke('host_state')).state, 'connecting');
    h.events.online(); await flush();
    const reconnect = h.sockets.at(-1); reconnect.onopen();
    assert.equal(reconnect.sent[0].after.seq, 8);
    reconnect.receive({type:'ready', protocol:1, epoch:'epoch', igen:2, rgen:3});
    reconnect.receive({type:'event', event:{...event, seq:9, igen:4}});
    assert.equal(h.cleared(), 1); assert.equal(h.target(), '/pair');
    await assert.rejects(h.connection.invoke('api_contacts'), {code:'unauthorized'});
});

test('revocation, offline expiry and protocol mismatch have distinct terminal behavior', async () => {
    const revoked = harness(); const socket = await revoked.ready(); socket.close(4001);
    assert.equal(revoked.cleared(), 1); assert.equal(revoked.target(), '/pair');
    const expiry = harness(); await expiry.ready();
    const timer = [...expiry.timers.values()].find(timer => timer.delay === 1800000); assert(timer); timer.fn();
    assert.equal(expiry.cleared(), 1);
    const mismatch = harness(); const other = await mismatch.ready(); other.close(1002);
    assert.equal((await mismatch.connection.invoke('host_state')).state, 'version_mismatch');
    assert(![...mismatch.timers.values()].some(timer => timer.delay === 1500));
});

test('offline end clears the page and logs out before reattachment when connectivity returns', async () => {
    const first = harness({allowLogout:false}); await first.ready();
    first.connection.privateStorage.setItem('secret', 'message');
    await assert.rejects(first.connection.end(), {code:'host_unavailable'});
    assert.equal(first.cleared(), 1); assert.equal(first.storage.get('ratspeak_web_signout_pending'), '1');
    assert.equal(first.target(), '', 'offline sign-out stays on a cleared public page while revocation retries');
    assert.equal(first.connection.privateStorage.getItem('secret'), null);
    const second = harness({storage:first.storage}); await flush(); await flush();
    assert(second.calls.some(call => call.url.endsWith('/logout')));
    assert.equal(second.sockets.length, 0, 'no private event stream can reopen before logout');
    assert.equal(second.storage.size, 0); assert.equal(second.target(), '/pair');
    first.allowLogout(); first.events.online(); await flush(); await flush();
    assert.equal(first.target(), '/pair');
});

test('ending access in another tab clears this tab even while its event connection is offline', async () => {
    const h = harness(); await h.ready();
    h.connection.privateStorage.setItem('private', 'message');
    h.events.storage({key:'ratspeak_web_signout_pending', newValue:'1'});
    assert.equal(h.cleared(), 1); assert.equal(h.connection.privateStorage.getItem('private'), null);
    await assert.rejects(h.connection.invoke('api_contacts'), {code:'unauthorized'});
});

test('required browser event listeners reject capabilities absent from the handshake', async () => {
    const h = harness(); await h.ready();
    await assert.rejects(h.connection.listen('hardware_signing_required', () => {}, {required:true}), {code:'event_bridge_unavailable'});
    assert.equal(typeof await h.connection.listen('storage_error', () => {}, {required:true}), 'function');
});

test('read bootstrap hydrates own LXMF identity, contacts and unread state without native startup events', async () => {
    const row = {hash:'a'.repeat(32), lxmf_destination:'b'.repeat(32), display_name:'Browser identity', status:'Available'};
    const h = harness({responses:{api_identity:row, api_contacts:[{hash:'c'.repeat(32)}], api_lxmf_conversations:[{unread:3}, {unread:2}]}});
    await h.ready();
    const identities = [], contacts = [], unread = [];
    await h.connection.listen('lxmf_identity', data => identities.push(data));
    await h.connection.listen('contacts_update', data => contacts.push(data));
    await h.connection.listen('unread_total', data => unread.push(data));
    await h.connection.invoke('api_identity'); await h.connection.invoke('api_identity');
    await h.connection.invoke('api_contacts'); await h.connection.invoke('api_lxmf_conversations');
    assert.equal(identities.length, 1); assert.equal(identities[0].hash, row.lxmf_destination);
    assert.equal(identities[0].identity_hash, row.hash);
    assert.equal(contacts[0][0].hash, 'c'.repeat(32)); assert.equal(unread[0].count, 5);
    assert.equal(h.storage.size, 0);
});

test('the first-run agreement is kept in this browser, versioned as the apps keep theirs, and never asks the host', async () => {
    const h = harness();
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepEqual(plain(await h.connection.invoke('agreement_state')), {accepted:null}, 'answered before the handshake');
    assert(h.connection.supports('agreement_state') && h.connection.supports('accept_agreement'));
    const documents = {terms:'2026-11-21', privacy:'2026-11-21', guidelines:'2026-08-15'};
    const accepted = plain((await h.connection.invoke('accept_agreement', {documents})).accepted);
    assert.deepEqual(accepted.documents, documents);
    assert(Number.isInteger(accepted.at) && accepted.at > 1700000000, 'Unix seconds, as the apps record it');
    assert.deepEqual(JSON.parse(h.storage.get('ratspeak_web_agreement')), accepted);
    for (const bad of [{}, {Terms:'2026-11-21'}, {terms:'soon'}, Object.fromEntries('abcdefghi'.split('').map(id => [id, '2026-11-21']))]) {
        await assert.rejects(h.connection.invoke('accept_agreement', {documents:bad}), {code:'bad_request'});
    }
    assert.deepEqual(JSON.parse(h.storage.get('ratspeak_web_agreement')).documents, documents, 'a refused one changes nothing');
    assert(!h.calls.some(call => /agreement/.test(call.url)), 'the host never sees it');
    // Once per browser: a later session reads it, and ending this one keeps it.
    await h.ready(); h.events.pagehide();
    const later = harness({storage:h.storage});
    assert.deepEqual(plain((await later.connection.invoke('agreement_state')).accepted), accepted);
    h.storage.set('ratspeak_web_agreement', '{not json');
    assert.deepEqual(plain(await later.connection.invoke('agreement_state')), {accepted:null}, 'an unreadable record asks again');
});

// A check that stops awaiting fails rather than exiting quietly.
process.exitCode = 1;
(async () => {
    for (const item of tests) { await item.run(); console.log('ok ' + item.name); }
    console.log(`all ${tests.length} web connection checks passed`);
    process.exitCode = 0;
})().catch(error => { console.error(error); process.exitCode = 1; });
