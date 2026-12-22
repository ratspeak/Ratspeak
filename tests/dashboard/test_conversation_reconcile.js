#!/usr/bin/env node
// A resume reads the open conversation from the host and takes its rows, as a
// load merges them: the host's copy of a send replaces the optimistic row, rows
// that came while away appear, the scroll and selection stay, and nothing draws
// again when nothing changed.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const lxmf = fs.readFileSync(path.join(js, 'lxmf.js'), 'utf8');
const state = fs.readFileSync(path.join(js, 'state.js'), 'utf8');
const events = fs.readFileSync(path.join(js, 'tauri_events.js'), 'utf8');

function functionSource(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}

function constant(name) {
    const match = lxmf.match(new RegExp('var ' + name + ' = [^;]+;'));
    assert(match, name + ' must exist');
    return match[0];
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const PEER = 'bb'.repeat(16);
const NOW = 1795023660;

function load(rows, reply) {
    const seen = { invoked: [], renders: [] };
    const host = { reply: reply || { messages: [] }, gate: null, failures: 0, waits: [] };
    const context = {
        JSON, Math, Number, String, Object, Array, Promise, Blob,
        Date: { now: () => NOW * 1000 },
        window: {},
        document: { hidden: false },
        lxmfActiveContact: PEER, lxmfActiveThread: '', lxmfActiveThreads: null,
        lxmfConversation: rows,
        _conversationEpoch: 1, _conversationIdentityGeneration: 1, _messagesClearedCount: 0,
        _conversationCache: {}, _conversationCacheSizes: {}, _conversationCacheBytes: 0, _cacheLru: [],
        _cacheMax: 8, _conversationCacheMaxBytes: 2 * 1024 * 1024,
        renderConversation(options) { seen.renders.push(options); },
        loadIdentities() {}, loadConversations() {},
        _openingUnreadCount: () => 0, _clearMessageSelection() {},
        setTimeout(fn, ms) { host.waits.push(ms); setImmediate(fn); },
        RS: {
            invoke(name, args) {
                seen.invoked.push([name, args]);
                if (host.failures-- > 0) return Promise.reject(Object.assign(new Error('away'), { code: 'host_unavailable' }));
                const answer = () => JSON.parse(JSON.stringify(host.reply));
                return host.gate ? host.gate.then(answer) : Promise.resolve(answer());
            },
        },
    };
    vm.createContext(context);
    vm.runInContext([
        constant('LXMF_OUTBOUND_STATES'), constant('_unreadConversationKey'), constant('_unreadMarker'),
        ...['_isTerminalMessageState', '_isUnsettledMessageState', '_isInFlightStep', '_messageStateAfterStep',
            '_canonicalConversationHash', '_canonicalConversationThread', '_conversationKey', '_activeConversationKey',
            '_conversationOwnerSnapshot', '_conversationOwnerIsCurrent', '_utf8ByteLength', 'cacheGet', 'cacheSet',
            'cacheDel', '_cacheActiveConversation', '_mergeConversationMessages', 'reconcileActiveConversation',
            '_loadConversation', '_resolveConversationThread', '_readConversation', '_rereadConversationWhenReady', '_conversationRowIds',
            '_keepLateRows', '_unreadMarkerFor']
            .map(name => functionSource(lxmf, name)),
        functionSource(state, '_refreshAfterResume'),
        functionSource(events, '_rsLoadIdentityViews'),
    ].join('\n'), context);
    context._cacheActiveConversation();
    return { context, seen, host };
}

const optimistic = () => ({ id: 'ab'.repeat(32), direction: 'outbound', state: 'sending', timestamp: NOW - 30,
    content: '', image: { filename: 'IMG_1.jpg', preview_url: 'data:image/jpeg;base64,AA==' } });
const hostCopy = () => ({ id: 'ab'.repeat(32), client_msg_id: 'out_1', direction: 'outbound', state: 'delivered',
    timestamp: NOW - 30, content: '', image: { filename: 'IMG_1.jpg', stored_name: 'IMG_1_a1b2.jpg' } });
const earlier = () => ({ id: 'e1', direction: 'inbound', state: 'delivered', timestamp: NOW - 100, content: 'hi' });
const away = () => ({ id: 'n1', direction: 'inbound', state: 'delivered', timestamp: NOW - 10, content: 'while you were away' });

(async () => {
    // A resume: the host's rows replace the open conversation's, once each, in order, kept in the cache.
    {
        const t = load([earlier(), optimistic()], { messages: [earlier(), hostCopy(), away()], threads: { items: [] } });
        t.context._refreshAfterResume();
        await settle();
        assert.deepEqual(t.seen.invoked.map(call => call[0]), ['get_conversation']);
        assert.deepEqual(JSON.parse(JSON.stringify(t.seen.invoked[0][1])), { hash: PEER, thread: null });
        const rows = t.context.lxmfConversation;
        assert.deepEqual(rows.map(row => row.id), ['e1', 'ab'.repeat(32), 'n1'], 'one row per message, in order');
        assert.equal(rows[1].image.stored_name, 'IMG_1_a1b2.jpg', 'the host\'s copy replaces the optimistic row');
        assert.equal(rows[1].state, 'delivered');
        assert.equal(t.seen.renders.length, 1);
        assert.equal(t.seen.renders[0], undefined, 'drawn keeping the scroll: never forced to the bottom');
        assert.deepEqual(t.context.cacheGet(PEER).map(row => row.id), ['e1', 'ab'.repeat(32), 'n1']);
        assert.deepEqual(JSON.parse(JSON.stringify(t.context.lxmfActiveThreads)), { items: [] });
    }

    // Nothing changed: nothing is drawn again.
    {
        const t = load([earlier(), hostCopy()], { messages: [earlier(), hostCopy()] });
        assert.equal(await t.context.reconcileActiveConversation(), false);
        assert.equal(t.seen.renders.length, 0, 'no redraw, so no flicker');
    }

    // A message that arrives while the host answers stays; a send still on its way stays once.
    {
        const sending = { id: 'cd'.repeat(32), direction: 'outbound', state: 'sending', timestamp: NOW - 5, content: 'on its way' };
        const t = load([earlier(), sending], { messages: [earlier()] });
        let open; t.host.gate = new Promise(resolve => { open = resolve; });
        const done = t.context.reconcileActiveConversation();
        t.context.lxmfConversation.push(away());
        t.context._cacheActiveConversation();
        open(); await done;
        assert.deepEqual(t.context.lxmfConversation.map(row => row.id), ['e1', 'n1', 'cd'.repeat(32)], 'in time order');
    }

    // One that arrives while the host answers and is in its answer shows once.
    {
        const t = load([earlier()], { messages: [earlier(), away()] });
        let open; t.host.gate = new Promise(resolve => { open = resolve; });
        const done = t.context.reconcileActiveConversation();
        t.context.lxmfConversation.push(away());
        t.context._cacheActiveConversation();
        open(); await done;
        assert.deepEqual(t.context.lxmfConversation.map(row => row.id), ['e1', 'n1']);
    }

    // A send on its way survives a cache memory pressure emptied while the window was away.
    {
        const sending = { id: 'cd'.repeat(32), direction: 'outbound', state: 'sending', timestamp: NOW - 5, content: 'on its way' };
        const t = load([earlier(), sending], { messages: [earlier()] });
        t.context._conversationCache = {}; t.context._conversationCacheSizes = {}; t.context._cacheLru = [];
        t.context._refreshAfterResume();
        await settle();
        assert.deepEqual(t.context.lxmfConversation.map(row => row.id), ['e1', 'cd'.repeat(32)]);
    }

    // Opening a chat keeps what arrives before its rows do, in the cache too.
    {
        const t = load([earlier()], { messages: [earlier()] });
        let open; t.host.gate = new Promise(resolve => { open = resolve; });
        const done = t.context._loadConversation(PEER);
        t.context.lxmfConversation.push(away());
        t.context._cacheActiveConversation();
        open(); await done;
        assert.deepEqual(t.context.lxmfConversation.map(row => row.id), ['e1', 'n1']);
        assert.deepEqual(t.context.cacheGet(PEER).map(row => row.id), ['e1', 'n1']);
    }

    // The New messages line waits for the read: the rows shown until then are older.
    {
        const t = load([earlier()], { messages: [earlier(), away()] });
        const lines = [];
        t.context._openingUnreadCount = () => 1;
        t.context.renderConversation = () => lines.push(t.context._unreadMarkerFor(t.context.lxmfConversation));
        await t.context._loadConversation(PEER);
        assert.deepEqual(lines, [null, 'n1']);

        const gone = load([earlier()], { messages: [earlier(), away()] });
        lines.length = 0;
        gone.context._openingUnreadCount = () => 1;
        gone.context.renderConversation = () => lines.push(gone.context._unreadMarkerFor(gone.context.lxmfConversation));
        gone.host.failures = 3;
        await gone.context._loadConversation(PEER);
        gone.context._rereadConversationWhenReady();
        await settle();
        assert.deepEqual(lines, [null, 'n1'], 'also when the host was gone');
    }

    // The host is out of reach as the window returns: both reads ask again, then stop.
    for (const read of ['_loadConversation', 'reconcileActiveConversation']) {
        const t = load([earlier()], { messages: [earlier(), away()] });
        t.host.failures = 2;
        await t.context[read](PEER);
        assert.deepEqual(t.context.lxmfConversation.map(row => row.id), ['e1', 'n1'], read);
        assert.deepEqual(t.host.waits, [1000, 2000]);

        const gone = load([earlier()], { messages: [earlier(), away()] });
        gone.host.failures = 9;
        await gone.context[read](PEER);
        assert.equal(gone.seen.invoked.length, 3);
        assert.deepEqual(gone.context.lxmfConversation.map(row => row.id), ['e1'], 'the rows it had stay');

        // However long the host was gone, its return reads the chat, once.
        gone.host.failures = 0;
        gone.context._rereadConversationWhenReady();
        await settle();
        assert.deepEqual(gone.context.lxmfConversation.map(row => row.id), ['e1', 'n1'], read + ' again on the host\'s return');
        gone.context._rereadConversationWhenReady();
        await settle();
        assert.equal(gone.seen.invoked.length, 4, 'a chat that was read is left alone');
    }

    // Another conversation opened, or the history cleared, before the answer: it changes nothing.
    {
        const t = load([earlier()], { messages: [earlier(), away()] });
        let open; t.host.gate = new Promise(resolve => { open = resolve; });
        const done = t.context.reconcileActiveConversation();
        t.context.lxmfActiveContact = 'cc'.repeat(16);
        t.context.lxmfConversation = [];
        open(); assert.equal(await done, false);
        assert.deepEqual(t.context.lxmfConversation, []);
        assert.equal(t.seen.renders.length, 0);

        const cleared = load([earlier()], { messages: [earlier(), away()] });
        let release; cleared.host.gate = new Promise(resolve => { release = resolve; });
        const pending = cleared.context.reconcileActiveConversation();
        cleared.context._messagesClearedCount++;
        release(); assert.equal(await pending, false);
        assert.deepEqual(cleared.context.lxmfConversation.map(row => row.id), ['e1']);
    }

    // A side conversation reads its own rows.
    {
        const t = load([earlier()], { messages: [earlier(), away()] });
        t.context.lxmfActiveThread = 'a1b2';
        t.context._cacheActiveConversation();
        assert.equal(await t.context.reconcileActiveConversation(), true);
        assert.deepEqual(JSON.parse(JSON.stringify(t.seen.invoked[0][1])), { hash: PEER, thread: 'a1b2' });
        assert.deepEqual(t.context.cacheGet(PEER + '~a1b2').map(row => row.id), ['e1', 'n1']);
    }

    // No conversation open: nothing is asked.
    {
        const t = load([], { messages: [] });
        t.context.lxmfActiveContact = null;
        t.context._refreshAfterResume();
        await settle();
        assert.deepEqual(t.seen.invoked, []);
    }

    // The identity's views loading again reconcile the open conversation the same way.
    {
        const t = load([earlier(), optimistic()], { messages: [earlier(), hostCopy()] });
        Object.assign(t.context, { document: { getElementById: () => null }, PeersCache: undefined });
        t.context._rsLoadIdentityViews();
        await settle();
        assert.equal(t.context.lxmfConversation[1].image.stored_name, 'IMG_1_a1b2.jpg');
    }

    console.log('test_conversation_reconcile: ok');
})().catch(error => { console.error(error); process.exit(1); });
