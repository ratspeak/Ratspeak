#!/usr/bin/env node
'use strict';

// A muted conversation stays silent in the page (no toast) while its row still
// counts unread; Mute and Unmute go to the host, and its event updates the row.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const lxmf = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'lxmf.js'), 'utf8');

function block(source, marker) {
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, marker);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) {
            const end = source[i + 1] === ')' ? source.indexOf(';', i) + 1 : i + 1;
            return source.slice(start, end);
        }
    }
    throw new Error('unterminated ' + marker);
}
const fn = name => block(lxmf, 'function ' + name + '(');
const listener = event => block(lxmf, "RS.listen('" + event + "', function(");

const PEER = 'ab'.repeat(16);
const OTHER = 'cd'.repeat(16);
const toasts = [];
const invokes = [];
const handlers = {};
let rendered = 0;
const context = {
    window: { __TAURI_INTERNALS__: {} },
    RS: {
        listen: (name, handler) => { handlers[name] = handler; },
        invoke: (name, args) => { invokes.push([name, args]); return context.reply(); },
    },
    reply: () => Promise.resolve({}),
    document: { getElementById: () => null },
    lxmfConversations: [{ hash: PEER, unread: 3, muted: true }, { hash: OTHER, unread: 1, muted: false }],
    lxmfConversation: [],
    lxmfActiveContact: null,
    lxmfActiveThread: '',
    _lxmfAttentionForeground: () => true,
    _isConversationActivelyVisible: () => false,
    _canonicalConversationThread: value => String(value || ''),
    _messageIsPaper: () => false,
    _messageIsNote: () => false,
    _messageSourceName: msg => msg.source.slice(0, 4),
    _refreshActiveConversationThreads: () => {},
    _renderConversationsFromCache: () => { rendered++; },
    _renderChatHeaderName: () => {},
    showToast: (message, kind) => toasts.push([message, kind]),
};
vm.createContext(context);
vm.runInContext([
    fn('_canonicalConversationHash'),
    fn('_conversationIsMuted'),
    fn('_setConversationMutedLocally'),
    fn('_setConversationMuted'),
    fn('_conversationMuteItem'),
    listener('lxmf_message'),
    listener('conversation_muted'),
].join('\n'), context);

const settle = () => new Promise(resolve => setImmediate(resolve));

(async function() {
    handlers.lxmf_message({ id: 'm1', source: PEER.toUpperCase(), destination: 'me', thread: '', direction: 'inbound' });
    assert.deepEqual(toasts, [], 'a muted chat shows no toast');
    assert.equal(context.lxmfConversations[0].unread, 3, 'and its row keeps its unread count');
    handlers.lxmf_message({ id: 'm2', source: OTHER, destination: 'me', thread: '', direction: 'inbound' });
    assert.equal(toasts.length, 1, 'an unmuted chat still shows its toast');

    const unmute = context._conversationMuteItem(PEER);
    assert.equal(unmute.label, 'Unmute');
    unmute.onSelect();
    assert.deepEqual(JSON.parse(JSON.stringify(invokes.at(-1))), ['set_conversation_muted', { hash: PEER, muted: false }]);
    assert.equal(context.lxmfConversations[0].muted, false, 'the row changes at once');
    await settle();

    context.reply = () => Promise.reject(new Error('Could not mute'));
    context._conversationMuteItem(OTHER).onSelect();
    await settle();
    assert.equal(context.lxmfConversations[1].muted, false, 'a refused mute goes back');
    assert.deepEqual(toasts.at(-1), ['Could not mute', 'toast-error']);

    const before = rendered;
    handlers.conversation_muted({ hash: OTHER, muted: true });
    assert.equal(context.lxmfConversations[1].muted, true, 'another app muting it updates the row');
    assert.equal(rendered, before + 1);
    handlers.conversation_muted({ hash: OTHER, muted: true });
    assert.equal(rendered, before + 1, 'an event that changes nothing renders nothing');

    console.log('Muted conversation tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
