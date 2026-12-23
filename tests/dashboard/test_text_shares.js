const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('dashboard/static/js/text_shares.js');
const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32), ME = 'd'.repeat(32);
function element(id) {
    return { id, value: '', textContent: '', hidden: false, handlers: {},
        addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
        dispatchEvent(event) { for (const fn of this.handlers[event.type] || []) fn(event); },
        async click() { for (const fn of this.handlers.click || []) await fn({}); await settle(); }
    };
}
async function settle() { for (let i = 0; i < 40; i++) await Promise.resolve(); }
function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
const PHOTO = { name: 'photo.jpg', mime: 'image/jpeg', size: 2_000_000 };
const PDF = { name: 'ticket.pdf', mime: 'application/pdf', size: 90_000 };
function fixture({ android = true, attachment = null, ready = true, items = null } = {}) {
    const nodes = {}, events = {}, timers = new Map(), calls = [], warnings = [], choices = [], asked = [], sent = [];
    const pickers = [], followers = [], opened = [], hooks = {}, page = { gated: !ready, locked: false, host: ready, dialogs: 0 };
    const node = id => nodes[id] ||= element(id);
    const model = { id: A, revision: '1', text: attachment ? '' : '00123\nПривет https://ozon.example', identity: null, recipient: null, send_attempted: false };
    if (attachment) model.attachment = attachment;
    let pending = items || [model], revision = 1, identity = 0, navigation = 0, failWrite = false;
    const context = { console, Promise, Object, String, Number, Error, RegExp,
        Event: function(type) { this.type = type; },
        setTimeout(fn) { const key = {}; timers.set(key, fn); return key; }, clearTimeout(key) { timers.delete(key); },
        isAndroid: () => android, _isHostGated: () => page.gated,
        document: { visibilityState: 'visible', getElementById: node,
            addEventListener(type, fn) { (events[type] ||= []).push(fn); } },
        addEventListener(type, fn) { (events[type] ||= []).push(fn); },
        lxmfPendingFile: null, _replyTarget: null, lxmfActiveContact: null, _lxmfDrafts: {},
        clearReplyTarget() { context._replyTarget = null; },
        lxmfContacts: [{ hash: B, display_name: 'Dad' }, { hash: C, display_name: 'Alice' }], lxmfConversations: [],
        normalizeContactList: x => x, shortHash: x => x.slice(0, 8),
        showToast: text => warnings.push(text), rsChoice: async o => { asked.push(o); return choices.shift() || null; },
        closeFabContactPicker() { const top = pickers.at(-1); if (top && top.open) top.shut(undefined); },
        _closeOpenBottomSheet() { if (!page.dialogs) return false; page.dialogs -= 1; return true; },
        openPersonPicker(opts) {
            const picker = { opts, open: true, refreshed: 0,
                shut(value) { if (!picker.open) return; picker.open = false; if (value === null) opts.onCancel(); } };
            pickers.push(picker);
            return { close: () => picker.shut(undefined), refresh: () => { picker.refreshed += 1; } };
        },
        openConversationWith(hash, options) {
            navigation++; opened.push(options); context.lxmfActiveContact = hash;
            node('lxmf-input').value = context._lxmfDrafts[hash] || '';
        },
        attachShared(file, stage, onRemoved) {
            const wait = { name: file.name, preparing: true, on_removed: onRemoved }; context.lxmfPendingFile = wait;
            wait.stage_promise = Promise.resolve().then(stage).then(token => { wait.preparing = false; return token; })
                .catch(() => { if (context.lxmfPendingFile === wait) context.lxmfPendingFile = null; return null; });
            return wait;
        },
        sendLxmfMessage(method, holder) { sent.push({ method, holder, text: node('lxmf-input').value }); context.RS.textShares.dispatched(holder); }
    };
    context.window = context;
    context.RS = {
        kit: { icon: name => '[' + name + ']', esc: x => x.replace(/</g, '&lt;') },
        ui: { dialogShown: () => page.dialogs > 0 },
        appLock: { shown: () => page.locked },
        hostState: { eachReady(follow) { followers.push(follow); if (page.host) follow(); } },
        voiceMemos: { hasPendingRecording: () => false },
        conversationOwner: {
            snapshot: () => ({ identityGeneration: identity, epoch: navigation, hash: context.lxmfActiveContact }),
            isIdentityCurrent: o => o.identityGeneration === identity,
            isCurrent: o => o.identityGeneration === identity && o.epoch === navigation && o.hash === context.lxmfActiveContact
        },
        listen(name, fn) { (events[name] ||= []).push(fn); return Promise.resolve(); },
        invoke(name, args) {
            calls.push({ name, args });
            // Native commits and their replies are separate events; a hook delays only the reply.
            const reply = value => hooks.reply ? hooks.reply(name, args, value) : Promise.resolve(value);
            if (name === 'list_text_shares') {
                if (hooks.notReady) return Promise.reject(new Error('Wait for identity setup to finish before sharing.'));
                return reply({ items: pending.map(x => ({ ...x })), activity_generation: '1', identity_generation: String(identity) });
            }
            if (name === 'api_contacts') return reply(context.lxmfContacts);
            if (name === 'cancel_attachment_stage') return Promise.resolve({ cancelled: true });
            assert.equal(name, 'edit_text_share');
            if (failWrite) return Promise.reject(new Error('disk full'));
            const a = args.args, item = pending.find(x => x.id === a.id);
            assert(item); assert.equal(a.revision, item.revision);
            assert.equal(a.identity_generation, String(identity));
            if (a.operation === 'stage_attachment') return reply({ item: { ...item }, stage: { token: 'private-token', ...item.attachment } });
            if (a.operation === 'discard') { pending = pending.filter(x => x !== item); return reply({ item: null }); }
            if (a.operation === 'assign') { item.recipient = a.recipient; item.identity = ME; item.send_attempted = false; }
            if (a.text !== undefined) item.text = a.text;
            if (a.operation === 'sending') item.send_attempted = true;
            item.revision = String(++revision);
            return reply({ item: { ...item } });
        }
    };
    vm.runInNewContext(source, context);
    const f = { context, node, sent, model, warnings, calls, choices, asked, hooks, pickers, opened, page,
        input: node('lxmf-input'), button: node('text-share-pending'),
        picker: () => pickers.filter(p => p.open).at(-1) || null,
        ops: name => calls.filter(c => c.args?.args?.operation === name),
        async pick(hash = B) { const top = f.picker(); assert(top, 'a picker is open'); top.open = false; top.opts.onPick(hash); await settle(); },
        async cancel() { f.picker().shut(null); await settle(); },
        async send() { const took = context.RS.textShares.interceptSend('auto'); await settle(); return took; },
        async tick() { const jobs = [...timers.values()]; timers.clear(); jobs.forEach(fn => fn()); await settle(); },
        async event(name) { for (const fn of events[name] || []) fn({}); await settle(); },
        async ready() { page.host = true; page.gated = false; followers.forEach(fn => fn()); await settle(); },
        async hide() { context.document.visibilityState = 'hidden'; await f.event('visibilitychange'); },
        async show() { context.document.visibilityState = 'visible'; await f.event('visibilitychange'); },
        switchIdentity() { identity++; }, failWrites() { failWrite = true; },
        pending: () => pending,
        // What the native inbox does with a new share: it replaces one nobody was picked for.
        async share(extra) {
            pending = pending.filter(x => x.recipient);
            pending.push({ ...model, text: 'new', id: C, revision: String(++revision), identity: null, recipient: null, send_attempted: false, ...extra });
            await f.event('text_shares_available');
        }
    };
    return f;
}
(async () => {
    {
        const f = fixture(); await settle();
        const top = f.picker();
        assert(top, 'a share opens the people picker by itself');
        assert.equal(top.opts.title, 'Send to');
        assert.match(top.opts.lead, /00123/);
        assert.equal(top.opts.scan, false);
        assert.equal(top.opts.recentCount, 5);
        await f.pick();
        assert.equal(f.context.lxmfActiveContact, B, 'one tap opens the chat');
        assert.equal(f.input.value, f.model.text);
        assert.equal(f.opened[0], undefined, 'a phone keeps its keyboard down');
        assert.equal(f.sent.length, 0, 'nothing is sent until Send');
        f.input.value += '\nEdited'; f.input.dispatchEvent({ type: 'input' }); await f.tick();
        assert(f.model.text.endsWith('Edited'), 'edits reach the kept copy');
        assert.equal(await f.send(), true);
        assert.equal(f.sent.length, 1);
        assert(f.model.send_attempted, 'marked before it goes out');
        f.context.RS.textShares.accepted(f.sent[0].holder); await settle();
        assert.equal(f.pending().length, 0);
        assert.equal(f.button.hidden, true);
        assert.equal(f.asked.length, 0, 'and no question on the way');
    }
    {
        const f = fixture(); await settle();
        await f.cancel();
        assert.equal(f.pending().length, 0, 'closing the picker lets the share go');
        assert.equal(f.button.hidden, true);
        await f.share();
        assert(f.picker(), 'the next share opens it again');
    }
    {
        const f = fixture(); f.page.dialogs = 2; await settle();
        assert(f.picker(), 'something left open does not stop a share');
        await f.pick();
        assert.equal(f.page.dialogs, 0, 'nor cover the chat it goes to');
    }
    for (const way of ['hidden', 'pagehide']) {
        const f = fixture(); await settle();
        if (way === 'hidden') await f.hide(); else await f.event('pagehide');
        assert.equal(f.picker(), null);
        assert.equal(f.pending().length, 1, way + ': leaving the app is not a cancel');
        await f.show();
        assert(f.picker(), way + ': and it is offered again');
    }
    {
        const f = fixture({ ready: false }); await settle();
        assert.equal(f.calls.length, 0);
        f.hooks.notReady = true; await f.ready();
        assert.equal(f.picker(), null);
        f.hooks.notReady = false; await f.tick();
        assert(f.picker(), 'a share that starts the app opens once Ratspeak Core answers');
        const never = fixture(); never.hooks.notReady = true; await never.event('text_shares_available');
        for (let i = 0; i < 20; i++) await never.tick();
        assert(never.calls.length < 10, 'and it stops asking');
        const locked = fixture(); locked.page.locked = true; await settle();
        assert.equal(locked.picker(), null, 'nothing opens over the lock screen');
        assert.equal(locked.pending().length, 1);
    }
    {
        const f = fixture(); await settle();
        const first = f.picker();
        await f.share();
        assert.equal(first.open, false); assert.notEqual(f.picker(), first);
        assert.match(f.picker().opts.lead, /new/, 'a share made meanwhile takes over');
        assert.equal(f.pickers.filter(p => p.open).length, 1);
        f.context.RS.textShares.recipientsChanged();
        assert.equal(f.picker().refreshed, 1, 'chats that load late are listed');
    }
    {
        const f = fixture({ attachment: PHOTO }); await settle();
        assert.match(f.picker().opts.lead, /\[image\].*photo\.jpg/);
        await f.pick();
        assert.equal(f.context.lxmfPendingFile.name, 'photo.jpg');
        assert.equal(f.input.value, '');
        assert.equal(await f.send(), true);
        assert.equal(f.sent.length, 1, 'a photo needs no words');
        f.context.RS.textShares.accepted(f.sent[0].holder); await settle();
        assert.equal(f.pending().length, 0);

        const removed = fixture({ attachment: PHOTO }); await settle(); await removed.pick();
        const wait = removed.context.lxmfPendingFile;
        removed.context.lxmfPendingFile = null; wait.on_removed(); await settle();
        assert.equal(removed.pending().length, 0, 'taking the photo off lets the share go');
        assert.equal(await removed.send(), false, 'and the message box works as usual');

        const pdf = fixture({ attachment: PDF }); await settle();
        assert.match(pdf.picker().opts.lead, /\[file\].*ticket\.pdf/);
        await pdf.pick(); assert.equal(await pdf.send(), true); assert.equal(pdf.sent.length, 1);
    }
    {
        const f = fixture({ attachment: PHOTO }); await settle(); await f.pick();
        await f.share({ attachment: { ...PHOTO, name: 'second.jpg' }, text: '' });
        await f.pick();
        assert.equal(f.context.lxmfPendingFile.name, 'second.jpg', 'a second photo for the same chat takes the first one’s place');
        assert.deepEqual(f.pending().map(x => x.id), [C]);
        assert.equal(await f.send(), true); assert.equal(f.sent.length, 1);
        assert.equal(f.sent[0].holder.item.id, C);
    }
    {
        const f = fixture(); f.context._lxmfDrafts[B] = 'Already typed'; await settle(); await f.pick();
        assert.equal(f.input.value, 'Already typed\n\n' + '00123\nПривет https://ozon.example', 'what was typed stays');
        await f.tick(); assert(f.model.text.startsWith('Already typed'), 'and is kept with the share');
        const reply = fixture(); reply.context._replyTarget = { id: 'r' }; await settle(); await reply.pick();
        assert.equal(reply.context._replyTarget, null);
        const emptied = fixture(); await settle(); await emptied.pick();
        emptied.input.value = ''; emptied.input.dispatchEvent({ type: 'input' }); await emptied.tick();
        assert.equal(emptied.pending().length, 0, 'deleting the text deletes the share');
    }
    {
        const f = fixture(); await settle(); f.context.RS.voiceMemos.hasPendingRecording = () => true; await f.pick();
        assert.equal(f.context.lxmfActiveContact, null); assert.equal(f.pending().length, 1);
        assert.match(f.warnings[0], /voice message first/);
        assert.equal(f.button.textContent, 'Unsent text');
        const disk = fixture(); await settle(); disk.failWrites(); await disk.pick();
        assert.equal(disk.context.lxmfActiveContact, null); assert.equal(disk.pending().length, 1);
        assert.deepEqual(disk.warnings, ['disk full']);
    }
    {
        // Left from before: one item, or several, each finished or deleted.
        const left = { id: A, revision: '1', text: 'https://example.org', identity: ME, recipient: B, send_attempted: false };
        const f = fixture({ items: [{ ...left }] }); await settle();
        assert.equal(f.picker(), null, 'an item with a person is not a new share');
        assert.equal(f.button.textContent, 'Unsent link for Dad');
        f.choices.push('open'); await f.button.click();
        assert.equal(f.context.lxmfActiveContact, B); assert.equal(f.input.value, 'https://example.org');
        const gone = fixture({ items: [{ ...left }] }); await settle();
        gone.choices.push('delete'); await gone.button.click();
        assert.equal(gone.pending().length, 0); assert.equal(gone.button.hidden, true);
        const dismissed = fixture({ items: [{ ...left }] }); await settle(); await dismissed.button.click();
        assert.equal(dismissed.pending().length, 1);
        const many = fixture({ items: [{ ...left }, { ...left, id: C, recipient: C, text: 'words' }] }); await settle();
        assert.equal(many.button.textContent, '2 unsent shared items');
        many.choices.push({ ...left }, 'open'); await many.button.click();
        assert.deepEqual(Array.from(many.asked[0].choices, c => c.label), ['Unsent link for Dad', 'Unsent text for Alice']);
        assert.equal(many.context.lxmfActiveContact, B);
        const again = fixture({ items: [{ ...left, send_attempted: true }] }); await settle();
        again.choices.push('open', 'view'); await again.button.click();
        assert.equal(again.context.lxmfActiveContact, B); assert.equal(again.input.value, '');
        assert.equal(again.sent.length, 0, 'never sent again by itself'); assert.equal(again.pending().length, 1);
    }
    assert.equal(fixture({ android: false }).calls.length, 0);
    for (const transition of ['navigate', 'identity', 'hidden', 'voice']) {
        const f = fixture(); await settle();
        const ack = deferred(); let committed;
        f.hooks.reply = (name, args, value) => {
            if (args?.args?.operation === 'assign') { committed = value; return ack.promise; }
            return Promise.resolve(value);
        };
        await f.pick(); assert(committed);
        if (transition === 'navigate') f.context.openConversationWith(C);
        if (transition === 'identity') { f.switchIdentity(); await f.event('identity_switching'); }
        if (transition === 'hidden') await f.hide();
        if (transition === 'voice') f.context.RS.voiceMemos.hasPendingRecording = () => true;
        ack.resolve(committed); await settle();
        assert.equal(f.context.lxmfActiveContact, transition === 'navigate' ? C : null, transition + ': a late reply opens nothing');
        assert.equal(f.input.value, '', transition + ': and pastes nothing');
        assert.equal(f.pending().length, 1, transition + ': the share is kept');
    }
    for (const transition of ['navigate', 'identity']) {
        const f = fixture({ attachment: PHOTO }); await settle();
        const ack = deferred(); let staged;
        f.hooks.reply = (name, args, value) => {
            if (args?.args?.operation === 'stage_attachment') { staged = value; return ack.promise; }
            return Promise.resolve(value);
        };
        await f.pick(); assert(staged);
        assert.equal(await f.send(), true); assert.equal(f.sent.length, 0, 'a photo still getting ready is not sent');
        assert.match(f.warnings[0], /photo is still getting ready/);
        if (transition === 'navigate') f.context.openConversationWith(C);
        else { f.switchIdentity(); await f.event('identity_switching'); }
        ack.resolve(staged); await settle();
        assert(f.calls.some(call => call.name === 'cancel_attachment_stage'), transition + ': the late copy is dropped');
        assert.equal(f.pending().length, 1);
    }
    for (const transition of ['navigate', 'identity', 'hidden', 'voice', 'reply', 'draft']) {
        const f = fixture(); await settle(); await f.pick();
        const ack = deferred(); let committed;
        f.hooks.reply = (name, args, value) => {
            if (args?.args?.operation === 'sending') { committed = value; return ack.promise; }
            return Promise.resolve(value);
        };
        await f.send(); assert(committed);
        assert.equal(await f.send(), true);
        assert.equal(f.ops('sending').length, 1, 'a second tap sends nothing more');
        if (transition === 'navigate') f.context.openConversationWith(C);
        if (transition === 'identity') { f.switchIdentity(); await f.event('identity_switching'); }
        if (transition === 'hidden') await f.hide();
        if (transition === 'voice') f.context.RS.voiceMemos.hasPendingRecording = () => true;
        if (transition === 'reply') f.context._replyTarget = { id: 'reply' };
        if (transition === 'draft') f.input.value = 'Newly typed text';
        const input = f.input.value;
        ack.resolve(committed); await settle();
        assert.equal(f.sent.length, 0, transition + ': a late reply sends nothing');
        assert.equal(f.input.value, input); assert.equal(f.pending().length, 1);
    }
    {
        const f = fixture(); await settle(); await f.pick(); await f.send();
        const holder = f.sent[0].holder;
        f.switchIdentity(); await f.event('identity_switching');
        const before = f.calls.length;
        f.context.RS.textShares.accepted(holder); await settle();
        assert.equal(f.calls.length, before, 'another identity’s store is left alone');
        assert.equal(f.button.hidden, true);
    }
    {
        // Every dialog index.html keeps in the page starts hidden, and none may hold a share or a link back.
        const shared = read('dashboard/static/js/ui_shared.js');
        const start = shared.indexOf('RS.ui.dialogShown = function');
        const context = { RS: { ui: {} }, Array };
        const still = [...read('dashboard/index.html').matchAll(/<div[^>]*role="dialog" aria-modal="true"[^>]*>/g)].map(m => m[0]);
        assert(still.length > 0);
        let rects = 0, open = null;
        context.document = { querySelector: () => open, querySelectorAll: () => still.map(() => ({ getClientRects: () => ({ length: rects }) })) };
        vm.runInNewContext(shared.slice(start, shared.indexOf('\n    };', start) + 7), context);
        assert.equal(context.RS.ui.dialogShown(), false);
        rects = 1; assert.equal(context.RS.ui.dialogShown(), true);
        rects = 0; open = {}; assert.equal(context.RS.ui.dialogShown(), true);
        for (const file of ['text_shares', 'native_channel_share', 'native_paper_link']) {
            const text = read('dashboard/static/js/' + file + '.js');
            assert(text.includes('RS.ui.dialogShown()') && !text.includes('aria-modal'), file);
        }
    }

    // Execute the actual normal send adapter, not only this fixture's sender.
    const lxmf = fs.readFileSync(path.join(root, 'dashboard/static/js/lxmf.js'), 'utf8');
    const sendSource = lxmf.slice(lxmf.indexOf('function sendLxmfMessage('), lxmf.indexOf('function sendLxmfVoiceMemo('));
    // The staged send's one retry after a host restart runs with it.
    const restageSource = lxmf.slice(lxmf.indexOf('function _attachmentStagingExpired('), lxmf.indexOf('// Ratspeak Core\'s iPhone tunnel resizes no photo'));
    for (const attachment of [false,true]) for (const response of [{ msg_id: 'queued' }, { cancelled: true }, { msg_id: 'cancelled', cancelled: true }, null]) {
        const results = [];
        const ctx = {
            lxmfActiveContact: B, lxmfPendingFile: attachment ? {destination:B,stage_promise:Promise.resolve('token'),name:'photo.jpg',inline_image:true} : null, _replyTarget: null, lxmfLimits: {},
            _canonicalConversationHash: x => x, _conversationOwnerIsCurrent: () => true,
            _conversationOwnerIdentityIsCurrent: () => true, clearPendingFile: () => {},
            _markOptimisticMessageFailed: () => {}, _markUnreachedSendFailed: () => {},
            _invokeSend: (command, args) => ctx.RS.invoke(command, { args }),
            document: { getElementById: () => ({ value: '00123' }) },
            _conversationOwnerSnapshot: () => ({ hash: B }), _consumeLxmfSendFocusState: () => false,
            _lxmfTitleValue: () => '',
            _prepareComposedMessage: x => ({ content: x, renderer: null, preview: x }),
            _deliveryPrefOrAuto: () => 'auto', _utf8ByteLength: x => x.length, generateMsgId: () => 'client-id',
            _handleLxmfSendAccepted: () => {}, _appendConversationMessage: () => false,
            _optimisticDeliveryMethod: () => 'auto', _updateConversationPreview: () => {},
            loadConversations: () => {}, _finishLxmfComposerSend: () => {},
            RS: { invoke: () => Promise.resolve(response), textShares: {
                dispatched: () => results.push('dispatched'), accepted: () => results.push('accepted'),
                failed: () => results.push('failed')
            } }
        };
        vm.runInNewContext(restageSource + sendSource, ctx);
        ctx.sendLxmfMessage('auto', {});
        await settle();
        assert.deepEqual(results, ['dispatched', response?.msg_id && !response.cancelled ? 'accepted' : 'failed']);
    }
    console.log('Shares: opens by itself, one tap to the chat, explicit send, kept until sent, lock and late-reply guards passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
