#!/usr/bin/env node
// Sends outlive Ratspeak Core going away: after `host_unavailable` (or
// while the first attempt still runs) the same client id goes again once the
// host is back, within a window, never across identities, and the optimistic
// row becomes the host's message once.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'lxmf.js'),
    'utf8'
);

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

function constant(name) {
    const match = source.match(new RegExp('var ' + name + ' = [^;]+;'));
    assert(match, name + ' must exist');
    return match[0];
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const unavailable = { code: 'host_unavailable', message: 'Ratspeak Core is not running' };

function load({ replies, identityHash = 'aa'.repeat(16), whenReady = () => Promise.resolve() }) {
    const seen = { invoked: [], failed: [], waits: 0 };
    const clock = { now: 1000 };
    // The pause between attempts runs at once; the window's timer waits for
    // the test to close it.
    const windows = [];
    const context = {
        Promise, Object, Math, Error,
        Date: { now: () => clock.now },
        setTimeout(fn, ms) {
            const timer = { cleared: false, fn };
            if (ms > 1000) windows.push(timer);
            else setImmediate(() => timer.cleared || fn());
            return timer;
        },
        clearTimeout(timer) { if (timer) timer.cleared = true; },
        lxmfIdentity: identityHash ? { hash: 'lxmf', identity_hash: identityHash } : null,
        activeIdentity: () => null,
        _conversationIdentityGeneration: 1,
        RS: {
            invoke(name, payload) {
                seen.invoked.push([name, JSON.parse(JSON.stringify(payload))]);
                const reply = replies.shift();
                return reply instanceof Error || (reply && reply.code) ? Promise.reject(reply) : Promise.resolve(reply);
            },
            hostState: {
                whenReady() {
                    seen.waits++;
                    return whenReady();
                }
            }
        },
        _markOptimisticMessageFailed(id, error, hash) { seen.failed.push([id, error.code, hash]); },
        _canonicalConversationHash: hash => hash,
        cacheGet: () => context.cached,
        cached: []
    };
    vm.runInNewContext([
        constant('LXMF_OUTBOUND_STATES'),
        functionSource('_isUnsettledMessageState'),
        constant('SEND_RETRY_WINDOW_MS'),
        constant('SEND_RETRY_PAUSE_MS'),
        functionSource('_conversationOwnerIdentityIsCurrent'),
        functionSource('_sendIdentityHash'),
        functionSource('_untilHostReady'),
        functionSource('_invokeSend'),
        functionSource('_adoptCanonicalMessageId'),
        functionSource('_markUnreachedSendFailed'),
        functionSource('_mergeConversationMessages'),
    ].join('\n'), context);
    const closeWindows = () => windows.splice(0).forEach(timer => timer.cleared || timer.fn());
    return { context, seen, clock, closeWindows };
}

const owner = { identityGeneration: 1 };
const args = { dest_hash: 'bb'.repeat(16), content: 'hi', client_msg_id: 'out_' + '01'.repeat(16) };

(async () => {
    // A send the host never answered goes again, unchanged, once it is back.
    let h = load({ replies: [unavailable, { msg_id: 'm1', client_msg_id: args.client_msg_id }] });
    const reply = await h.context._invokeSend('send_lxmf_message', args, owner);
    assert.equal(reply.msg_id, 'm1');
    assert.equal(h.seen.invoked.length, 2);
    assert.deepEqual(h.seen.invoked[0], h.seen.invoked[1], 'the retry is the same send');
    assert.deepEqual(h.seen.invoked[0], ['send_lxmf_message', {
        args: Object.assign({ identity_hash: 'aa'.repeat(16) }, args)
    }]);
    assert.equal(h.seen.waits, 1, 'it waits for the host');

    // A first attempt still running is asked again.
    h = load({ replies: [{ code: 'send_in_progress', message: 'Message is already being prepared' }, { msg_id: 'm1' }] });
    assert.equal((await h.context._invokeSend('send_lxmf_message', args, owner)).msg_id, 'm1');
    assert.equal(h.seen.invoked.length, 2);

    // The identity the message was written under goes with it.
    h = load({ replies: [{ msg_id: 'm1' }], identityHash: null });
    h.context.activeIdentity = () => ({ hash: 'cc'.repeat(16) });
    await h.context._invokeSend('send_lxmf_reply', args, owner);
    assert.equal(h.seen.invoked[0][1].args.identity_hash, 'cc'.repeat(16));

    // No retry for another error, a send without a client id, or one written
    // under an identity that has since moved on.
    h = load({ replies: [{ code: 'conflict', message: 'no' }, { msg_id: 'late' }] });
    await assert.rejects(h.context._invokeSend('send_lxmf_message', args, owner));
    assert.equal(h.seen.invoked.length, 1, 'another error');

    h = load({ replies: [unavailable, { msg_id: 'late' }] });
    await assert.rejects(h.context._invokeSend('send_lxmf_message',
        { dest_hash: args.dest_hash, content: 'hi' }, owner));
    assert.equal(h.seen.invoked.length, 1, 'no client id');

    h = load({ replies: [unavailable, { msg_id: 'late' }] });
    h.context._conversationIdentityGeneration = 2;
    await assert.rejects(h.context._invokeSend('send_lxmf_message', args, owner));
    assert.equal(h.seen.invoked.length, 1, 'the identity moved');
    assert.equal(h.seen.waits, 0, 'without waiting for the host');

    // Past the window, or with a host that never returns, the send fails.
    h = load({ replies: [unavailable, { msg_id: 'late' }] });
    const late = h.context._invokeSend('send_lxmf_message', args, owner);
    h.clock.now += 1000000;
    await assert.rejects(late, error => error.code === 'host_unavailable');
    assert.equal(h.seen.invoked.length, 1, 'past the window');

    h = load({ replies: [unavailable, { msg_id: 'late' }], whenReady: () => new Promise(() => {}) });
    const away = h.context._invokeSend('send_lxmf_message', args, owner);
    const outcome = assert.rejects(away, error => error.code === 'host_unavailable');
    await settle();
    h.closeWindows();
    await outcome;
    assert.equal(h.seen.invoked.length, 1, 'never back');

    // A switch while the host is away stops the retry.
    let back;
    h = load({
        replies: [unavailable, { msg_id: 'late' }],
        whenReady: () => new Promise(resolve => { back = resolve; })
    });
    const switching = h.context._invokeSend('send_lxmf_message', args, owner);
    await settle();
    h.context._conversationIdentityGeneration = 2;
    back();
    await assert.rejects(switching);
    assert.equal(h.seen.invoked.length, 1, 'switched while away');

    // The optimistic row becomes the host's message, once.
    h = load({ replies: [] });
    const rows = [{ id: 'out_1', state: 'sending' }];
    assert.equal(h.context._adoptCanonicalMessageId(rows, 'out_1', 'm1'), true);
    assert.deepEqual(rows, [{ id: 'm1', state: 'sending' }]);
    const reloaded = [{ id: 'm1', state: 'sent' }, { id: 'out_1', state: 'sending' }];
    h.context._adoptCanonicalMessageId(reloaded, 'out_1', 'm1');
    assert.deepEqual(reloaded, [{ id: 'm1', state: 'sent' }], 'a reload already brought it in');
    assert.equal(h.context._adoptCanonicalMessageId(reloaded, 'out_2', 'm2'), false);

    // A reload that brings the host's copy of a send in drops the optimistic
    // row it came from, and keeps one the host does not have yet.
    h.context.cached = [
        { id: 'out_1', direction: 'outbound', state: 'sending', timestamp: 0 },
        { id: 'out_2', direction: 'outbound', state: 'sending', timestamp: 0 }
    ];
    const merged = h.context._mergeConversationMessages('bb', [
        { id: 'm1', client_msg_id: 'out_1', direction: 'outbound', state: 'sent', timestamp: 1 }
    ]);
    assert.deepEqual(merged.map(message => message.id), ['out_2', 'm1']);

    // Only a send the host never ran fails here; the host reports the rest.
    h.context._markUnreachedSendFailed('out_1', { code: 'conflict' }, 'bb', owner);
    h.context._markUnreachedSendFailed('out_1', unavailable, 'bb', { identityGeneration: 0 });
    assert.deepEqual(h.seen.failed, []);
    h.context._markUnreachedSendFailed('out_1', unavailable, 'bb', owner);
    assert.deepEqual(h.seen.failed, [['out_1', 'host_unavailable', 'bb']]);

    await settle();
    console.log('Send retry tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
