#!/usr/bin/env node
// Wording from the iPhone round: a photo-only message previews as Photo, the contact toast names the person,
// and the conversation's Add contact and Rename use the same dialogs as Contacts and Peers.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/lxmf.js'), 'utf8');
function extract(name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw Error('unterminated ' + name);
}

const calls = [];
const peers = { ab12cd34ef56ab12cd34ef56ab12cd34: 'Pixel Eleven' };
const ctx = {
    _stripMessageMarkdown: text => String(text).replace(/\*\*/g, ''),
    _messageIsMarkdown: message => Number(message.renderer) === 2,
    _messagePlainContent: message => message.content,
    _conversationNameInfo: hash => peers[hash]
        ? { name: peers[hash], isHash: false }
        : { name: hash.substring(0, 8) + '…', isHash: true },
    openAddContactDialog: opts => calls.push(['add', opts]),
    openRenameContactDialog: (hash, name) => calls.push(['rename', hash, name]),
    rsPrompt: () => { calls.push(['prompt']); return Promise.resolve(null); },
};
vm.createContext(ctx);
for (const name of ['_attachmentFallbackPreview', '_conversationListPreview', '_conversationPreviewForMessage',
    '_contactAddedToast', '_promptContactName']) {
    vm.runInContext(extract(name), ctx);
}

// The list's preview, from the host's last message.
assert.equal(ctx._conversationListPreview({ last_message: '[File: IMG_4849.jpg]' }), 'Photo');
assert.equal(ctx._conversationListPreview({ last_message: '[File: IMG_0001.HEIC]' }), 'Photo');
assert.equal(ctx._conversationListPreview({ last_message: '[File: field-notes.pdf]' }), 'field-notes.pdf');
assert.equal(ctx._conversationListPreview({ last_message: 'Look at this\n[File: IMG_4849.jpg]' }), 'Look at this');
assert.equal(ctx._conversationListPreview({ last_message: 'Plain words' }), 'Plain words');
assert.equal(ctx._conversationListPreview({ last_message: 'See [File: x] inside' }), 'See [File: x] inside');
assert.equal(ctx._conversationListPreview({ last_message: '**[File: IMG_1.png]**', preview_renderer: 2 }), 'Photo');
assert.equal(ctx._conversationListPreview({ last_message: '' }), '');

// The same from a message the window holds.
assert.equal(ctx._conversationPreviewForMessage({ content: '[File: IMG_4849.jpg]', image: { name: 'IMG_4849.jpg' } }), 'Photo');
assert.equal(ctx._conversationPreviewForMessage({ content: '[File: notes.pdf]', attachments: [{ filename: 'notes.pdf' }] }), 'notes.pdf');
assert.equal(ctx._conversationPreviewForMessage({ content: 'Caption\n[File: IMG_2.jpg]', image: {} }), 'Caption');

// The toast names the person, never the host's 12-character fallback.
const hash = 'ab12cd34ef56ab12cd34ef56ab12cd34';
assert.equal(ctx._contactAddedToast({ hash, display_name: hash.substring(0, 12) }), 'Contact added: Pixel Eleven');
assert.equal(ctx._contactAddedToast({ hash, display_name: 'Sam' }), 'Contact added: Sam');
const unknown = '00112233445566778899aabbccddeeff';
assert.equal(ctx._contactAddedToast({ hash: unknown, display_name: unknown.substring(0, 12) }), 'Contact added');
assert.equal(ctx._contactAddedToast(null), 'Contact added');

// The conversation's Add contact and Rename open the shared dialogs, not a generic prompt.
ctx._promptContactName(hash, null);
ctx._promptContactName(hash, { display_name: 'Sam' });
assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['add', { hash }], ['rename', hash, 'Sam']]);

console.log('Conversation wording passed');
