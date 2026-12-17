#!/usr/bin/env node
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', '..');
var source = fs.readFileSync(path.join(root, 'dashboard/static/js/lxmf.js'), 'utf8');

function functionSource(name) {
    var start = source.indexOf('function ' + name + '(');
    assert.notStrictEqual(start, -1, name + ' must exist');
    var brace = source.indexOf('{', start);
    var depth = 0;
    var quote = '';
    var escaped = false;
    for (var i = brace; i < source.length; i++) {
        var ch = source[i];
        if (quote) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{') depth++;
        if (ch === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error('unterminated function ' + name);
}

function deferred() {
    var resolve;
    var reject;
    var promise = new Promise(function(onResolve, onReject) {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise: promise, resolve: resolve, reject: reject };
}

var admission = null;
var calls = [];
var appended = [];
var context = {
    window: null,
    SEND_RETRY_WINDOW_MS: 120000,
    SEND_RETRY_PAUSE_MS: 1000,
    lxmfIdentity: { identity_hash: 'identity-a' },
    Object: Object,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    document: {
        getElementById: function() {
            return { value: '', style: {}, scrollTop: 0, blur: function() {} };
        },
        activeElement: null,
    },
    Promise: Promise,
    Error: Error,
    String: String,
    Date: Date,
    lxmfActiveContact: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    _conversationEpoch: 0,
    _conversationIdentityGeneration: 0,
    _notifyConversationOwnerChanged: function() {},
    generateMsgId: function() { return 'client-message'; },
    _deliveryPrefOrAuto: function() { return 'auto'; },
    _optimisticDeliveryMethod: function(value) { return value; },
    _appendConversationMessage: function(hash, message) {
        appended.push({ hash: hash, message: message });
        return false;
    },
    _updateConversationPreview: function() {},
    loadConversations: function() {},
    _finishLxmfComposerSend: function() {},
    renderConversation: function() {},
    RS: {
        voiceMemos: { registerDraft: function() {} },
        invoke: function(command, payload) {
            calls.push({ command: command, payload: payload });
            if (command === 'cancel_attachment_stage') return Promise.resolve({ ok: true });
            if (command === 'send_lxmf_voice_message') return admission.promise;
            return Promise.reject(new Error('Unexpected command: ' + command));
        },
    },
};
context.window = context;
vm.createContext(context);
vm.runInContext("var lxmfActiveThread = ''; var lxmfActiveThreads = null;", context);
[
    '_canonicalConversationHash',
    '_canonicalConversationThread',
    '_conversationKey',
    '_activeConversationKey',
    '_resolveConversationThread',
    '_conversationOwnerSnapshot',
    '_conversationOwnerIsCurrent',
    '_conversationOwnerIdentityIsCurrent',
    '_activateConversation',
    '_resetConversationSession',
    '_staleConversationOperationError',
    '_cancelStagedAttachmentToken',
    '_sendIdentityHash',
    '_untilHostReady',
    '_invokeSend',
    'sendLxmfVoiceMemo',
].forEach(function(name) {
    vm.runInContext(functionSource(name), context, { filename: 'lxmf-' + name + '.js' });
});

function voiceDraft() {
    return {
        staging_token: 'stage-default',
        data_base64: 'T2dnUw==',
        duration_ms: 1200,
        waveform: [1, 2, 3],
        size: 4,
    };
}

async function flush() {
    for (var i = 0; i < 20; i++) await Promise.resolve();
}

(async function() {
    var hashA = context.lxmfActiveContact;
    var ownerA = context._conversationOwnerSnapshot();
    admission = deferred();
    context._activateConversation('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'navigation');
    var staleDraft = voiceDraft();
    staleDraft.staging_token = 'stage-a';
    var staleSend = context.sendLxmfVoiceMemo(staleDraft, hashA, { owner: ownerA });
    await assert.rejects(staleSend, /not sent after changing conversations/);
    assert(calls.some(function(call) {
        return call.command === 'cancel_attachment_stage' && call.payload.token === 'stage-a';
    }), 'navigation before admission must cancel the exact staged payload');
    assert(!calls.some(function(call) { return call.command === 'send_lxmf_voice_message'; }),
        'stale voice staging must never reach native send admission');

    calls.length = 0;
    context._activateConversation(hashA, 'navigation');
    var cancelledOwner = context._conversationOwnerSnapshot();
    admission = deferred();
    var cancelledDraft = voiceDraft();
    cancelledDraft.staging_token = 'stage-cancelled';
    var cancelledSend = context.sendLxmfVoiceMemo(cancelledDraft, hashA, {
        owner: cancelledOwner,
        isCurrent: function() { return false; },
    });
    await assert.rejects(cancelledSend, /not sent after changing conversations/);
    assert(calls.some(function(call) {
        return call.command === 'cancel_attachment_stage' && call.payload.token === 'stage-cancelled';
    }), 'background or explicit retirement before admission must cancel staging even in the same chat');
    assert(!calls.some(function(call) { return call.command === 'send_lxmf_voice_message'; }));

    calls.length = 0;
    var admittedOwner = context._conversationOwnerSnapshot();
    var admissionStarted = false;
    admission = deferred();
    var admittedDraft = voiceDraft();
    admittedDraft.staging_token = 'stage-b';
    var admittedSend = context.sendLxmfVoiceMemo(admittedDraft, hashA, {
        owner: admittedOwner,
        onAdmissionStart: function() { admissionStarted = true; },
    });
    await flush();
    assert(admissionStarted, 'the UI must learn the exact native-admission boundary');
    context._activateConversation('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'navigation');
    admission.resolve({ msg_id: 'accepted-b' });
    await admittedSend;
    assert(appended.some(function(entry) { return entry.hash === hashA && entry.message.id === 'accepted-b'; }),
        'same-identity navigation may reconcile the accepted message only into its original chat');

    var appendedBeforeIdentityReset = appended.length;
    context._activateConversation(hashA, 'navigation');
    var oldIdentityOwner = context._conversationOwnerSnapshot();
    admission = deferred();
    var identityDraft = voiceDraft();
    identityDraft.staging_token = 'stage-c';
    var identityStaleSend = context.sendLxmfVoiceMemo(identityDraft, hashA, { owner: oldIdentityOwner });
    await flush();
    context._resetConversationSession('identity_replaced');
    admission.resolve({ msg_id: 'accepted-c' });
    await identityStaleSend;
    assert.strictEqual(appended.length, appendedBeforeIdentityReset,
        'an old-identity completion must not repopulate the replacement identity cache');

    context._activateConversation(hashA, 'navigation');
    var retryOwner = context._conversationOwnerSnapshot();
    var retryDraft = voiceDraft();
    retryDraft.staging_token = 'stage-retry';
    var rowsBeforeRetry = appended.length;
    calls.length = 0;
    admission = deferred();
    var retrySend = context.sendLxmfVoiceMemo(retryDraft, hashA, { owner: retryOwner });
    admission.reject({ code: 'voice_retryable', message: 'retry' });
    await assert.rejects(retrySend, function(error) { return error.code === 'voice_retryable'; });
    assert(!calls.some(function(call) { return call.command === 'cancel_attachment_stage'; }),
        'definite pre-admission failure must preserve the same native stage for an active conversation');
    assert.strictEqual(appended.length, rowsBeforeRetry, 'failed admission must not add a chat bubble');
    admission = deferred();
    var acceptedRetry = context.sendLxmfVoiceMemo(retryDraft, hashA, { owner: retryOwner });
    admission.resolve({ msg_id: 'accepted-retry' });
    await acceptedRetry;
    assert.strictEqual(appended.length, rowsBeforeRetry + 1, 'explicit retry reconciles exactly one bubble');
    assert.strictEqual(calls.filter(function(call) {
        return call.command === 'send_lxmf_voice_message';
    }).length, 2, 'each press admits one attempt, with no automatic retry loop');

    calls.length = 0;
    admission = deferred();
    var staleRetry = context.sendLxmfVoiceMemo(retryDraft, hashA, { owner: retryOwner });
    context._activateConversation('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'navigation');
    admission.reject({ code: 'voice_retryable', message: 'retry' });
    await assert.rejects(staleRetry, function(error) { return error.code === 'voice_retryable'; });
    assert(calls.some(function(call) {
        return call.command === 'cancel_attachment_stage' && call.payload.token === 'stage-retry';
    }), 'navigation during admission must remove a restored stage from its retired conversation');

    context._activateConversation(hashA, 'navigation');
    calls.length = 0;
    admission = deferred();
    var uncertainSend = context.sendLxmfVoiceMemo(retryDraft, hashA, {
        owner: context._conversationOwnerSnapshot(),
    });
    admission.reject({ code: 'voice_send_uncertain', message: 'uncertain' });
    await assert.rejects(uncertainSend, function(error) { return error.code === 'voice_send_uncertain'; });
    assert(calls.some(function(call) { return call.command === 'cancel_attachment_stage'; }),
        'an ambiguous completion cannot retain a token that permits duplicate submission');

    calls.length = 0;
    admission = deferred();
    var ownerStillActive = true;
    var retiredSend = context.sendLxmfVoiceMemo(retryDraft, hashA, {
        owner: context._conversationOwnerSnapshot(), isCurrent: function() { return ownerStillActive; },
    });
    ownerStillActive = false;
    admission.reject({ code: 'voice_retryable', message: 'retry' });
    await assert.rejects(retiredSend, function(error) { return error.code === 'voice_retryable'; });
    assert(calls.some(function(call) { return call.command === 'cancel_attachment_stage'; }),
        'background retirement within the same conversation must remove a restored clip');

    var rowsBeforeCancel = appended.length;
    admission = deferred();
    var stoppedSend = context.sendLxmfVoiceMemo(retryDraft, hashA, { owner: context._conversationOwnerSnapshot() });
    admission.resolve({ cancelled: true, client_msg_id: 'client-message' });
    await stoppedSend;
    assert.strictEqual(appended.length, rowsBeforeCancel, 'cancelled preparation must never create a phantom sent bubble');

    var attachmentBranch = source.slice(
        source.indexOf('if (lxmfPendingFile)'),
        source.indexOf('if (!text) return;', source.indexOf('if (lxmfPendingFile)'))
    );
    assert(attachmentBranch.includes('_conversationOwnerIsCurrent(sendOwner)'));
    assert(attachmentBranch.includes('_cancelStagedAttachmentToken(stageToken)'));
    assert(attachmentBranch.includes('_conversationOwnerIdentityIsCurrent(sendOwner)'));

    console.log('Voice send ownership tests passed');
})().catch(function(error) {
    console.error(error);
    process.exitCode = 1;
});
