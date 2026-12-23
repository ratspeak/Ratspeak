// What another app shares to Ratspeak: pick a person, and it waits in their chat until Send.
// The native inbox keeps each item until it is sent, so a lock, a restart, or a call loses nothing.
(function() {
    'use strict';
    var ios = window.__RATSPEAK_IOS__ === true && window.__RATSPEAK_MOBILE__ === true;
    if (!ios && !(typeof isAndroid === 'function' && isAndroid())) return;
    var pendingButton = document.getElementById('text-share-pending');
    var input = document.getElementById('lxmf-input');
    if (!pendingButton || !input) return;
    var RETRY_MS = 1000, RETRIES = 5;
    var items = [], stamp = null, epoch = 0, picker = null, choosing = false;
    var loading = false, again = false, retries = 0, retryTimer = null, offered = Object.create(null);
    var refreshRevision = 0, mutationRevision = 0, editChain = Promise.resolve();
    var drafts = Object.create(null), saveTimer = null;

    function visible() {
        return document.visibilityState === 'visible' && !window._identitySwitchInProgress &&
            !(typeof _isHostGated === 'function' && _isHostGated()) && !(RS.appLock && RS.appLock.shown());
    }
    function recording() {
        return !!(RS.voiceMemos && RS.voiceMemos.hasPendingRecording && RS.voiceMemos.hasPendingRecording());
    }
    function busy(holder) {
        if (_replyTarget || recording()) return true;
        if (holder.reading) return true;
        if (!holder.item.attachment) return !!(lxmfPendingFile && lxmfPendingFile.preparing);
        return !holder.pending || lxmfPendingFile !== holder.pending || holder.pending.preparing;
    }
    function error(message) { showToast(String(message && message.message || message), 'toast-warning', 4200); }
    function current(owner, session) {
        return session === epoch && visible() && RS.conversationOwner.isIdentityCurrent(owner);
    }
    function exact(owner, session) { return current(owner, session) && RS.conversationOwner.isCurrent(owner); }
    function isPhoto(item) { return !!item.attachment && item.attachment.mime.indexOf('image/') === 0; }
    function kind(item) {
        if (item.attachment) return isPhoto(item) ? 'photo' : 'file';
        return /^https?:\/\/\S+$/i.test(item.text.trim()) ? 'link' : 'text';
    }
    function detail(item) { return item.attachment ? item.attachment.name : item.text.trim().slice(0, 200); }
    function recipientName(hash) {
        var row = lxmfContacts.concat(lxmfConversations).find(function(row) { return String(row.hash || '').toLowerCase() === hash; });
        return row && row.display_name || shortHash(hash, 8, 4);
    }
    function unsentLabel(item) {
        return 'Unsent ' + kind(item) + (item.recipient ? ' for ' + recipientName(item.recipient) : '');
    }
    function updateButton() {
        pendingButton.hidden = items.length === 0;
        pendingButton.textContent = items.length === 1 ? unsentLabel(items[0]) : items.length + ' unsent shared items';
    }
    function put(item, id) {
        items = items.filter(function(old) { return old.id !== id; });
        if (item) items.push(item);
        updateButton();
    }
    // The page puts the picker away; its item stays and is offered again on the way back.
    function close() {
        epoch += 1;
        choosing = false;
        if (!picker) return;
        var open = picker;
        picker = null;
        delete offered[open.id];
        open.sheet.close();
    }
    function reset() {
        clearTimeout(saveTimer);
        clearTimeout(retryTimer);
        close();
        drafts = Object.create(null);
        items = []; stamp = null; offered = Object.create(null);
        refreshRevision += 1;
        pendingButton.hidden = true;
    }
    function edit(holder, operation, extra) {
        var identityOwner = RS.conversationOwner.snapshot();
        var capturedStamp = stamp && Object.assign({}, stamp);
        var task = editChain.catch(function() {}).then(function() {
            if (!capturedStamp || !visible() || !RS.conversationOwner.isIdentityCurrent(identityOwner)) {
                throw new Error('The identity changed. Share it again.');
            }
            mutationRevision += 1;
            return RS.invoke('edit_text_share', { args: Object.assign({
                id: holder.item.id, revision: holder.item.revision,
                activity_generation: capturedStamp.activity_generation,
                identity_generation: capturedStamp.identity_generation,
                operation: operation
            }, extra || {}) }).then(function(result) {
                mutationRevision += 1;
                if (!RS.conversationOwner.isIdentityCurrent(identityOwner)) {
                    if (result.stage) RS.invoke('cancel_attachment_stage', { token: result.stage.token }).catch(function() {});
                    throw new Error('The identity changed.');
                }
                put(result.item, holder.item.id);
                if (result.item) holder.item = result.item;
                return result;
            });
        });
        editChain = task;
        return task;
    }
    function discard(holder) {
        Object.keys(drafts).forEach(function(hash) {
            if (drafts[hash].item.id === holder.item.id) delete drafts[hash];
        });
        return edit(holder, 'discard');
    }
    function refresh() {
        clearTimeout(retryTimer);
        if (!visible()) return Promise.resolve(false);
        if (loading) { again = true; return Promise.resolve(false); }
        loading = true;
        var request = ++refreshRevision, owner = RS.conversationOwner.snapshot(), revision = mutationRevision;
        return RS.invoke('list_text_shares').then(function(result) {
            retries = 0;
            if (request !== refreshRevision || !RS.conversationOwner.isIdentityCurrent(owner) || !visible()) return false;
            stamp = result;
            if (revision !== mutationRevision) { again = true; return false; }
            items = result.items || [];
            updateButton();
            // The newest share nobody has picked a person for is what they came to do.
            var fresh = items.filter(function(item) { return !item.recipient; }).pop();
            if (fresh && !offered[fresh.id] && !choosing) open(fresh);
            return true;
        }).catch(function() {
            // Ratspeak Core is still coming up.
            if (++retries <= RETRIES) retryTimer = setTimeout(refresh, RETRY_MS);
            return false;
        }).finally(function() {
            loading = false;
            if (again) { again = false; refresh(); }
        });
    }
    function leadHtml(item) {
        var icon = { photo: 'image', file: 'file', link: 'globe', text: 'message' }[kind(item)];
        return '<div class="msg-picker-lead"><span class="ui-tile">' + RS.kit.icon(icon) + '</span><span class="t">' +
            RS.kit.esc(detail(item)) + '</span></div>';
    }
    function open(item) {
        close();
        // New message may be open from before the share.
        closeFabContactPicker();
        var owner = RS.conversationOwner.snapshot(), session = epoch;
        items.forEach(function(known) { offered[known.id] = true; });
        var sheet = openPersonPicker({
            title: 'Send to', lead: leadHtml(item), scan: false, recentCount: 5,
            emptyHint: 'No contacts yet. Paste an LXMF address to send to anyone.',
            onPick: function(hash) {
                picker = null;
                choose({ item: item }, String(hash).toLowerCase());
            },
            onCancel: function() {
                picker = null;
                if (current(owner, session)) discard({ item: item }).catch(function() {});
            }
        });
        if (!sheet) return;
        picker = { id: item.id, sheet: sheet };
        if (!lxmfContacts.length) {
            var prior = lxmfContacts;
            RS.invoke('api_contacts').then(function(rows) {
                if (!current(owner, session) || lxmfContacts !== prior) return;
                lxmfContacts = normalizeContactList(rows || []);
                recipientsChanged();
            }).catch(function() {});
        }
    }
    // Whatever was open when the share arrived must not cover the chat it goes to.
    function clearTheWay() {
        if (RS.closeImageViewer) RS.closeImageViewer();
        for (var left = 4; left > 0 && RS.ui.dialogShown() && _closeOpenBottomSheet(); left -= 1);
    }
    async function choose(holder, hash) {
        if (choosing || !visible()) return;
        if (recording()) { error('Send or delete your voice message first. What you shared is kept in Messages.'); return; }
        choosing = true;
        var session = epoch, owner = RS.conversationOwner.snapshot();
        try {
            if (holder.item.send_attempted) {
                var retry = await rsChoice({ title: 'This may already be sent',
                    message: 'Ratspeak closed while sending it. Check the chat before you send it again.', choices: [
                        { label: 'Open the chat', value: 'view' }, { label: 'Send it again', value: 'again' }
                    ] });
                if (!exact(owner, session)) return;
                if (retry === 'view') { clearTheWay(); openConversationWith(hash); return; }
                if (retry !== 'again') return;
            }
            await edit(holder, 'assign', { recipient: hash, text: holder.item.text });
            if (!exact(owner, session) || recording()) return;
            clearTheWay();
            openConversationWith(hash);
            if (_replyTarget) clearReplyTarget();
            // An earlier share still waiting in this chat: its text stays in the message, its photo gives way.
            var earlier = drafts[hash];
            if (earlier && earlier.item.id !== holder.item.id) discard(earlier).catch(function() {});
            var shared = holder.item.text, written = input.value;
            var text = !written.trim() || written === shared ? shared
                : written.indexOf(shared) >= 0 ? written : written + '\n\n' + shared;
            input.value = text;
            _lxmfDrafts[hash] = text;
            holder.owner = RS.conversationOwner.snapshot();
            holder.sending = false;
            drafts[hash] = holder;
            if (holder.item.attachment) attach(holder);
            input.dispatchEvent(new Event('input'));
        } catch (err) {
            if (current(owner, session)) error(err);
        } finally {
            if (session === epoch) choosing = false;
        }
    }
    // An iPhone's page prepares the photo itself (`_imagesPreparedHere`), so it reads the kept file.
    function readFile(item) {
        var file = item.attachment, parts = [];
        function next(offset) {
            if (offset >= file.size) return new File(parts, file.name, { type: file.mime });
            return RS.invoke('read_shared_file', { id: item.id, offset: offset }).then(function(bytes) {
                var size = bytes && bytes.byteLength;
                if (!size) throw new Error('What you shared could not be read. Share it again.');
                parts.push(bytes);
                return next(offset + size);
            });
        }
        return Promise.resolve(next(0));
    }
    function attachRead(holder) {
        var owner = holder.owner;
        holder.reading = true;
        readFile(holder.item).then(function(file) {
            holder.reading = false;
            if (!RS.conversationOwner.isCurrent(owner) || drafts[holder.item.recipient] !== holder) return;
            holder.pending = attachFile(file, function() { letGo(holder); });
            // Too large to send: the page has said so.
            if (!holder.pending) letGo(holder);
        }).catch(function(err) {
            holder.reading = false;
            if (RS.conversationOwner.isCurrent(owner)) error(err);
        });
    }
    function letGo(holder) {
        if (RS.conversationOwner.isIdentityCurrent(holder.owner)) discard(holder).catch(function() {});
    }
    function attach(holder) {
        var owner = holder.owner;
        if (ios) { attachRead(holder); return; }
        holder.pending = attachShared(holder.item.attachment, function() {
            return edit(holder, 'stage_attachment').then(function(result) {
                var token = result.stage.token;
                if (!RS.conversationOwner.isCurrent(owner)) {
                    RS.invoke('cancel_attachment_stage', { token: token }).catch(function() {});
                    throw new Error('The chat changed. What you shared is kept in Messages.');
                }
                return token;
            });
        }, function() { letGo(holder); });
    }
    function save(holder, text) {
        if (!text.trim() && !holder.item.attachment) return discard(holder);
        return edit(holder, 'draft', { text: text });
    }
    function interceptSend(deliveryMethod) {
        var hash = lxmfActiveContact, holder = drafts[hash];
        if (!holder) return false;
        if (holder.sending) return true;
        if (holder.item.attachment && !holder.reading && lxmfPendingFile !== holder.pending) { delete drafts[hash]; return false; }
        if (busy(holder)) {
            // A reply or a voice message goes out as itself; what was shared stays in the message.
            if (!holder.reading && !(lxmfPendingFile && lxmfPendingFile.preparing)) { delete drafts[hash]; discard(holder).catch(function() {}); return false; }
            error(isPhoto(holder.item) ? 'Your photo is still getting ready.' : 'Your file is still getting ready.');
            return true;
        }
        var owner = RS.conversationOwner.snapshot(), text = input.value;
        if (!text.trim() && !holder.item.attachment) return true;
        holder.sending = true; clearTimeout(saveTimer);
        save(holder, text).then(function() { return edit(holder, 'sending'); }).then(function() {
            if (!RS.conversationOwner.isCurrent(owner) || !visible() || input.value !== text || busy(holder)) {
                throw new Error('The chat changed, so nothing was sent.');
            }
            sendLxmfMessage(deliveryMethod, holder);
        }).catch(function(err) { holder.sending = false; if (RS.conversationOwner.isIdentityCurrent(owner)) error(err); });
        return true;
    }
    function accepted(holder) {
        if (!RS.conversationOwner.isIdentityCurrent(holder.owner)) return;
        discard(holder).catch(function() {});
    }
    function failed(holder) {
        holder.sending = false;
        if (RS.conversationOwner.isIdentityCurrent(holder.owner)) error('Not sent. What you shared is kept in Messages.');
    }
    // What is left from a share that was never sent: finish it, or let it go.
    async function review() {
        var session = epoch, owner = RS.conversationOwner.snapshot(), item = items[0];
        if (items.length > 1) {
            item = await rsChoice({ title: 'Unsent shared items', choices: items.map(function(row) {
                return { label: unsentLabel(row), hint: detail(row), value: row };
            }) });
        }
        if (!item || !current(owner, session)) return;
        var action = await rsChoice({ title: unsentLabel(item), message: detail(item), choices: [
            { label: item.recipient ? 'Open in chat' : 'Choose a person', value: 'open' },
            { label: 'Delete', value: 'delete', danger: true }
        ] });
        item = items.find(function(row) { return row.id === item.id; });
        if (!item || !action || !current(owner, session)) return;
        if (action === 'delete') discard({ item: item }).catch(error);
        else if (item.recipient) choose({ item: item }, item.recipient);
        else open(item);
    }
    pendingButton.addEventListener('click', review);
    input.addEventListener('input', function() {
        var holder = drafts[lxmfActiveContact];
        clearTimeout(saveTimer);
        if (!holder || holder.sending) return;
        var text = input.value;
        saveTimer = setTimeout(function() { if (!holder.sending) save(holder, text).catch(error); }, 250);
    });
    function arrived() { retries = 0; return refresh(); }
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState !== 'visible') { close(); return; }
        arrived();
    });
    window.addEventListener('pagehide', reset);
    RS.listen('identity_switching', reset).catch(function() {});
    RS.listen('identity_switched', function() { reset(); arrived(); }).catch(function() {});
    RS.listen('identity_reset', reset).catch(function() {});
    RS.listen('text_shares_available', arrived).catch(function() {});
    // Chats that load after the picker opened.
    function recipientsChanged() { if (picker) picker.sheet.refresh(); }
    RS.textShares = { interceptSend: interceptSend, accepted: accepted, failed: failed, refresh: arrived, reset: reset,
        recipientsChanged: recipientsChanged,
        dispatched: function(holder) { if (drafts[holder.item.recipient] === holder) delete drafts[holder.item.recipient]; }
    };
    // Each time Ratspeak Core is ready: a share can start this app, and Core with it.
    if (RS.hostState && RS.hostState.eachReady) RS.hostState.eachReady(arrived);
    else arrived();
})();
