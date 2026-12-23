#!/usr/bin/env node
// The conversation list believes the host's first answer: an empty one shows at once, and only a failed
// read is tried again.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/lxmf.js'), 'utf8');
const start = source.indexOf('function _loadConversationsReal(');
const body = source.slice(start, source.indexOf('\nfunction ', start));
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function load(answers) {
    const seen = { accepted: [], timers: [], list: { innerHTML: '', querySelector: () => null } };
    const ctx = vm.createContext({
        _convFetchInFlight: false, _convFetchAgain: false, _conversationsRetryTimer: null, _lastConversationsLoad: 0,
        _conversationsRevision: 0, _conversationsFirstLoadDone: false, lxmfConversations: [],
        _conversationOwnerSnapshot: () => 1, _conversationOwnerIdentityIsCurrent: () => true,
        _conversationListStateHtml: state => state, _acceptConversations: list => seen.accepted.push(list),
        document: { getElementById: () => seen.list }, clearTimeout() {},
        setTimeout: (run, delay) => { seen.timers.push({ run, delay }); return 1; },
        RS: { invoke: async () => { const answer = answers.shift(); if (answer instanceof Error) throw answer; return answer; } }
    });
    vm.runInContext(body, ctx);
    ctx._loadConversationsReal();
    return seen;
}

(async () => {
    const empty = load([[]]);
    await flush();
    assert.equal(empty.accepted.length, 1, 'no conversations is an answer');
    assert.deepEqual(empty.timers, []);

    const failing = load([Error('starting'), [{ hash: 'a' }]]);
    await flush();
    assert.equal(failing.accepted.length, 0);
    assert.equal(failing.timers.length, 1);
    failing.timers[0].run();
    await flush();
    assert.equal(failing.accepted[0].length, 1);
    console.log('Conversation list load passed');
})().catch(error => { console.error(error); process.exit(1); });
