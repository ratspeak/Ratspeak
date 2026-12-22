// Profile: the identity in use, as people see it. Its name and status are
// edited here; Ratspeak Core creates, switches, and protects identities.
var identityList = [];
var activeIdentityHash = null;

function shareAddress(address, displayName) {
    if (!navigator.share) {
        RS.copyText(address).then(function(ok) {
            if (ok) showCopyConfirmationToast('Address');
        });
        return;
    }
    var title = displayName ? displayName + ' (Ratspeak)' : 'Ratspeak Address';
    navigator.share({
        title: title,
        text: address
    }).catch(function() {});
}

function activeIdentity() {
    for (var i = 0; i < identityList.length; i++) {
        if (identityList[i].is_active) return identityList[i];
    }
    return null;
}

function identityDisplayName(ident) {
    if (!ident) return 'Unnamed';
    return ident.display_name || ident.nickname || 'Unnamed';
}

function identityByHash(hash) {
    for (var i = 0; i < identityList.length; i++) {
        if (identityList[i].hash === hash) return identityList[i];
    }
    return null;
}

function bytesToBase64(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function hasAndroidIdentityDocumentBridge() {
    return typeof hasAndroidBridge === 'function' &&
        hasAndroidBridge() &&
        window.RatspeakAndroid &&
        typeof window.RatspeakAndroid.saveIdentityDocument === 'function';
}

function androidIdentityExportError(message) {
    var err = new Error(message || 'Identity export failed');
    err.cancelled = message === 'Export cancelled';
    return err;
}

function saveIdentityDocumentWithAndroid(fileName, dataBase64, mimeType) {
    if (window._androidIdentityExportPending) {
        return Promise.reject(new Error('Identity export already in progress'));
    }
    return new Promise(function(resolve, reject) {
        window._androidIdentityExportPending = true;
        window._onAndroidIdentityExportResult = function(result) {
            window._androidIdentityExportPending = false;
            window._onAndroidIdentityExportResult = null;
            if (result && result.success) {
                resolve({ method: 'android-document', uri: result.uri || '', fileName: fileName });
            } else {
                reject(androidIdentityExportError((result && result.error) || 'Export failed'));
            }
        };
        try {
            window.RatspeakAndroid.saveIdentityDocument(fileName, dataBase64, mimeType || 'application/octet-stream');
        } catch (err) {
            window._androidIdentityExportPending = false;
            window._onAndroidIdentityExportResult = null;
            reject(err);
        }
    });
}

// How the desktop download of `url` that `start` begins ended, as the save
// dialog and the WebView report it: `saved`, `cancelled` or `failed`. Null
// elsewhere, or when no report comes within the dialog's ten minutes.
function desktopDownloadResult(url, start) {
    if (typeof isTauriDesktop !== 'function' || !isTauriDesktop() ||
            !window.RS || typeof RS.listen !== 'function') {
        start();
        return Promise.resolve(null);
    }
    var report = null;
    var ended = new Promise(function(resolve) { report = resolve; });
    return Promise.resolve(RS.listen('download_result', function(data) {
        if (data && data.url === url) report(data.status || null);
    })).catch(function() { return null; }).then(function(unlisten) {
        if (typeof unlisten !== 'function') {
            start();
            return null;
        }
        var timer = setTimeout(function() { report(null); }, 600000);
        start();
        return ended.then(function(status) {
            clearTimeout(timer);
            unlisten();
            return status;
        });
    });
}

function saveBytesToUserFile(bytes, fileName, mimeType) {
    if (hasAndroidIdentityDocumentBridge()) {
        return saveIdentityDocumentWithAndroid(fileName, bytesToBase64(bytes), mimeType);
    }
    // The iPhone app's WebView cancels a download link: an image goes to Photos, nothing else saves.
    if (window.__RATSPEAK_IOS__ === true) {
        var photo = typeof _rsNativeIosSavePhoto === 'function' ? _rsNativeIosSavePhoto(
            { filename: fileName, mime: mimeType, data_base64: bytesToBase64(bytes) },
            { preferPhotos: true }
        ) : null;
        if (!photo) return Promise.reject(new Error('Saving isn\u2019t available on iPhone'));
        return photo.then(function() { return { method: 'photos', fileName: fileName }; });
    }

    var blob = new Blob([bytes], { type: mimeType || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    return desktopDownloadResult(url, function() {
        var a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
    }).then(function(status) {
        var revoke = function() { try { URL.revokeObjectURL(url); } catch (_) {} };
        if (status) revoke(); else setTimeout(revoke, 60000);
        return { method: 'download', fileName: fileName, status: status };
    });
}

// Without Ratspeak Core this app has its own host, and its phrase is saved here.
function profileAlone() {
    var client = RS.iosClient || RS.androidClient;
    return !!(client && client.standalone());
}

// The phrase is released with the identity's PIN, or after a confirmation when it has none; the host requires the
// same. `send(auth)` resolves its result; null when declined. A wrong PIN stays in its sheet.
function authorizeIdentityKey(target, opts, send) {
    if (!target.passcode_protected) {
        return rsConfirm({ title: opts.title, message: opts.message, confirmText: opts.confirmText })
            .then(function(ok) { return ok ? send({ confirmed: true }) : null; });
    }
    return new Promise(function(resolve) {
        var result = null;
        var working = false;
        var built = RS.kit.dialog({
            title: opts.title,
            body: '<p>' + escapeHtml(opts.message) + '</p><div class="ui-field"><label class="ui-label" for="identity-key-pin">' + escapeHtml(opts.pinLabel) + '</label>' +
                '<input class="ui-input" id="identity-key-pin" type="password" maxlength="128" autocomplete="off" aria-describedby="identity-key-error"></div>' +
                '<div class="ui-notice ui-notice--error" id="identity-key-error" role="alert" hidden><div class="ui-notice-body"></div></div>',
            foot: '<button type="button" class="ui-btn ui-btn--primary" id="identity-key-go">' + escapeHtml(opts.confirmText) + '</button>',
            canClose: function() { return !working; },
            onClose: function() { resolve(result); }
        });
        var input = built.q('#identity-key-pin');
        var go = built.q('#identity-key-go');
        var error = built.q('#identity-key-error');
        function say(text) {
            error.firstElementChild.textContent = text;
            error.hidden = !text;
        }
        function submit() {
            if (working) return;
            if (!input.value) { say('Enter your PIN.'); return; }
            say('');
            working = go.disabled = true;
            send({ passcode: input.value }).then(function(data) {
                working = false;
                result = data;
                built.close(null);
            }, function(err) {
                working = go.disabled = false;
                if (err && err.code === 'identity_erased') {
                    built.close(null);
                    rsAlert({ title: 'Identity erased', message: err.message, closeText: 'OK' });
                    loadIdentities();
                    return;
                }
                input.value = '';
                say(String((err && err.message) || 'PIN failed.').replace(/passcode/g, 'PIN').replace(/Passcode/g, 'PIN'));
            });
        }
        go.addEventListener('click', submit);
        input.addEventListener('keydown', function(event) {
            if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); submit(); }
        });
        input.focus();
    });
}

function profileReminderHtml(ident) {
    return profileAlone() && ident.has_mnemonic ? RS.recoveryPhrase.reminder(ident) : '';
}

function profileBackupHtml(ident) {
    if (!profileAlone() || ident.is_hardware || !ident.has_mnemonic) return '';
    return '<section aria-labelledby="profile-g-backup"><h3 class="ui-section-title" id="profile-g-backup">Backup</h3><div class="ui-group"><div class="ui-prop"><span class="ui-prop-text">' +
        '<span class="ui-prop-label">Recovery phrase</span><span class="ui-prop-desc">' +
        '12 words that restore this identity on any device.</span></span>' +
        '<button type="button" class="ui-btn ui-btn--sm" data-identity-action="phrase">View</button></div></div></section>';
}

// Identities, the PIN, and the recovery phrase open Ratspeak Core's Identity.
function openIdentityInNetwork(arg) {
    if (RS.openNetworkRoute) return RS.openNetworkRoute('identity', arg || null);
    return RS.openNetworkApp ? RS.openNetworkApp() : Promise.resolve();
}

function identityCreatedText(ident) {
    if (!ident.created_at) return '';
    var ms = ident.created_at < 1e11 ? ident.created_at * 1000 : ident.created_at;
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

var PROFILE_NAME_MAX = 32;

function profileName(ident) {
    return String((ident && (ident.display_name || ident.nickname)) || '').trim();
}

function profileStatus() {
    return typeof resolveActiveProfileStatus === 'function' ? String(resolveActiveProfileStatus() || '').trim() : '';
}

function profileKeyText(ident) {
    if (ident.is_hardware) return 'Hardware key';
    return ident.passcode_protected ? 'Kept on this device, locked with a PIN' : 'Kept on this device';
}

function profileHeadHtml(ident, phone) {
    var status = profileStatus();
    var field = function(name, label, text) {
        return '<button type="button" class="profile-field-btn" data-identity-action="edit" data-profile-field="' + name + '" aria-label="' + label + '">' + text + '</button>';
    };
    // A phone's Edit is in the pane head, so Share fills the row.
    var actions = (phone ? '' : '<button type="button" class="ui-btn ui-btn--pair" data-identity-action="edit">' + RS.kit.icon('edit') + 'Edit profile</button>') +
        '<button type="button" class="ui-btn ui-btn--primary ui-btn--pair" data-identity-action="share">' + RS.kit.icon('qr') + 'Share contact card</button>';
    return '<header class="person-head profile-head"><div class="person-wrap">' +
        RS.kit.avatar(ident.lxmf_hash || ident.hash, 64) +
        '<div class="person-id"><div class="person-name-row"><h2 class="ui-detail-title" id="profile-name">' +
            field('name', 'Edit name', escapeHtml(identityDisplayName(ident))) + '</h2></div>' +
        (status ? '<p class="person-quote">' + field('status', 'Edit status', '“' + escapeHtml(status) + '”') + '</p>'
            : '<p class="person-status">' + field('status', 'Edit status', 'No status') + '</p>') + '</div>' +
        '<div class="person-actions">' + actions + '</div></div></header>';
}

function profileBodyHtml(ident) {
    var address = '<section aria-labelledby="profile-g-addr"><h3 class="ui-section-title" id="profile-g-addr">Your address</h3><div class="profile-address">' +
        RS.kit.hash.copy(ident.lxmf_hash || '', { form: 'full', noun: 'LXMF address' }) + '<span class="ui-dl-hint">Share this so people can message you.</span></div></section>';
    var crossing = '<div class="ui-group"><button type="button" class="ui-prop" data-identity-action="network"><span class="ui-prop-text">' +
        '<span class="ui-prop-label">' + (profileAlone() ? 'More identities and a PIN' : 'Identities, PIN, and recovery phrase') + ' in Ratspeak Core</span></span>' + RS.kit.icon('external') + '</button></div>';
    var rows = [['Identity hash', RS.kit.hash.copy(ident.hash, { form: 'full', noun: 'Identity hash' })]];
    var created = identityCreatedText(ident);
    if (created) rows.push(['Created', escapeHtml(created)]);
    rows.push(['Key', profileKeyText(ident)]);
    var details = '<section aria-labelledby="profile-g-det"><h3 class="ui-section-title" id="profile-g-det">Details</h3>' + personDlHtml(rows, true) + '</section>';
    return '<div class="person-wrap person-body"><div class="person-main">' + profileReminderHtml(ident) + address + profileBackupHtml(ident) + crossing + '</div>' +
        '<aside class="person-side" aria-label="Details">' + details + '</aside></div>';
}

var _profileFresh = false;

function renderIdentityPage() {
    var split = document.getElementById('identity-split');
    if (!split) return;
    var ident = activeIdentity();
    var phone = isCompactLayout();
    var inner = ident ? profileHeadHtml(ident, phone) + profileBodyHtml(ident)
        : '<div class="ui-empty ui-empty--quiet ui-empty--center"><p class="ui-empty-body">No identity is loaded.</p></div>';
    var html = phone
        ? '<section class="ui-pane profile-pane" aria-labelledby="profile-title"><header class="ui-pane-head"><h2 class="ui-pane-title" id="profile-title">Profile</h2>' +
            (ident ? '<div class="ui-pane-actions"><button type="button" class="ui-btn ui-btn--sm" data-identity-action="edit" aria-label="Edit profile">Edit</button></div>' : '') +
            '</header><div class="ui-pane-scroll' + (ident ? '' : ' ui-fill') + '">' + inner + '</div></section>'
        : '<section class="ui-detail" id="identity-detail" aria-label="Profile">' + inner + '</section>';
    if (split._rsLastHtml === html) return;
    var scroller = split.querySelector('.ui-detail, .ui-pane-scroll');
    var top = scroller ? scroller.scrollTop : 0;
    var focused = document.activeElement && split.contains(document.activeElement) ? _profileFocusKey(document.activeElement) : null;
    split._rsLastHtml = html;
    split.innerHTML = html;
    scroller = split.querySelector('.ui-detail, .ui-pane-scroll');
    if (scroller && top) scroller.scrollTop = top;
    if (focused) _profileRefocus(focused);
    if (_profileFresh) {
        _profileFresh = false;
        var id = split.querySelector('.profile-head .person-id');
        if (id) id.classList.add('is-fresh');
    }
}

function _profileFocusKey(el) {
    var action = el.closest && el.closest('[data-identity-action]');
    if (!action) return null;
    var field = action.getAttribute('data-profile-field');
    return '[data-identity-action="' + action.getAttribute('data-identity-action') + '"]' +
        (field ? '[data-profile-field="' + field + '"]' : ':not([data-profile-field])');
}

function _profileRefocus(key) {
    var el = key && document.querySelector('#identity-split ' + key);
    if (el) try { el.focus({ preventScroll: true }); } catch (_) {}
}

// Settings' Profile row, the sidebar, and the More sheet open this.
function openIdentityPage() {
    if (typeof switchView === 'function') switchView('identity');
}
window.openIdentityPage = openIdentityPage;

// Edit profile: the name and the status, saved together with one announce.
var _profileEditor = null;

function openProfileEditor(field, trigger) {
    var ident = activeIdentity();
    if (!ident || (_profileEditor && _profileEditor.isOpen())) return null;
    var oldName = profileName(ident);
    var oldStatus = profileStatus();
    var limit = typeof PROFILE_STATUS_MAX_BYTES === 'number' ? PROFILE_STATUS_MAX_BYTES : 50;
    var saving = false;
    var returnKey = trigger ? _profileFocusKey(trigger) : null;
    var body = '<div class="ui-field"><label class="ui-label" for="pe-name">Name</label>' +
            '<input type="text" id="pe-name" class="ui-input" maxlength="' + PROFILE_NAME_MAX + '" autocomplete="off" spellcheck="false" aria-describedby="pe-name-help" value="' + escapeHtml(oldName) + '">' +
            '<p class="ui-error" id="pe-name-error" role="alert" hidden></p>' +
            '<p class="ui-help" id="pe-name-help">Anyone on the network can see it.</p></div>' +
        '<div class="ui-field"><label class="ui-label" for="pe-status">Status</label>' +
            '<textarea id="pe-status" class="ui-input" rows="2" placeholder="Set a status" aria-describedby="pe-status-help pe-status-count">' + escapeHtml(oldStatus) + '</textarea>' +
            '<div class="profile-counter-row"><p class="ui-help" id="pe-status-help">Shared in every announce.</p><span class="ui-help profile-counter" id="pe-status-count"></span></div></div>' +
        '<div class="ui-notice ui-notice--info" id="pe-rename" hidden>' + RS.kit.icon('info') + '<div class="ui-notice-body"></div></div>' +
        '<p class="ui-error" id="pe-error" role="alert" hidden></p>';
    var foot = '<button type="button" class="ui-btn ui-btn--quiet ui-desk-only" data-ui-close>Cancel</button>' +
        '<button type="button" class="ui-btn ui-btn--primary" id="pe-save" disabled>Save</button>';
    var built = RS.kit.dialog({
        title: 'Edit profile',
        className: 'profile-edit',
        body: body,
        foot: foot,
        // The first field on desktop, or the one asked for; a phone leaves focus to the tap.
        focus: !isCompactLayout() && field ? '#pe-' + field : undefined,
        canClose: function() { return !saving; },
        onClose: function() {
            _profileEditor = null;
            _profileRefocus(returnKey);
        }
    });
    _profileEditor = built;
    var nameInput = built.q('#pe-name');
    var statusInput = built.q('#pe-status');
    var counter = built.q('#pe-status-count');
    var rename = built.q('#pe-rename');
    var nameError = built.q('#pe-name-error');
    var error = built.q('#pe-error');
    var save = built.q('#pe-save');

    function values() {
        return { name: nameInput.value.trim(), status: statusInput.value.trim() };
    }
    function sync() {
        var trimmed = trimProfileStatusToByteLimit(statusInput.value, limit);
        if (trimmed !== statusInput.value) statusInput.value = trimmed;
        var bytes = profileStatusByteLength(statusInput.value);
        counter.textContent = bytes + '/' + limit;
        if (bytes >= limit) counter.setAttribute('aria-live', 'polite');
        else counter.removeAttribute('aria-live');
        var v = values();
        var renamed = !!oldName && !!v.name && v.name !== oldName;
        rename.hidden = !renamed;
        rename.querySelector('.ui-notice-body').textContent = renamed
            ? 'Ratspeak announces the new name and stops using “' + oldName + '” everywhere it was shared, including channel nicknames and saved hubs that still use it. Names you set for a single hub stay.'
            : '';
        if (v.name) { nameError.hidden = true; nameInput.classList.remove('is-invalid'); nameInput.removeAttribute('aria-invalid'); }
        if (!saving) save.disabled = v.name === oldName && v.status === oldStatus;
    }
    function busy(on) {
        saving = on;
        save.disabled = on;
        nameInput.disabled = on;
        statusInput.disabled = on;
        if (on) {
            save.setAttribute('aria-busy', 'true');
            save.innerHTML = '<span class="ui-spin" aria-hidden="true"></span>Saving…';
        } else {
            save.removeAttribute('aria-busy');
            save.textContent = 'Save';
            sync();
        }
    }
    function submit() {
        if (saving) return;
        var v = values();
        if (!v.name) {
            nameError.textContent = 'Enter a name.';
            nameError.hidden = false;
            nameInput.classList.add('is-invalid');
            nameInput.setAttribute('aria-invalid', 'true');
            nameInput.focus();
            return;
        }
        if (v.name === oldName && v.status === oldStatus) { built.close(null); return; }
        var args = {};
        if (v.name !== oldName) args.displayName = v.name;
        if (v.status !== oldStatus) args.status = v.status;
        error.hidden = true;
        busy(true);
        Promise.resolve(RS.invoke('set_profile', args)).then(function(saved) {
            saved = saved || {};
            adoptSavedProfile(typeof saved.display_name === 'string' ? saved.display_name : v.name,
                typeof saved.status === 'string' ? saved.status : v.status);
            saving = false;
            built.close(true);
            showToast(saved.announced === false ? 'Profile saved' : 'Profile saved and announced', 'toast-success', 3000);
        }, function(err) {
            busy(false);
            error.textContent = (err && err.message) || 'Could not save your profile.';
            error.hidden = false;
        });
    }
    nameInput.addEventListener('input', sync);
    statusInput.addEventListener('input', sync);
    nameInput.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!save.disabled) submit(); else if (!values().name) submit(); }
    });
    save.addEventListener('click', submit);
    sync();
    return built;
}
window.openProfileEditor = openProfileEditor;

// The host answered: the page, the shell, and Settings show the new name and status.
function adoptSavedProfile(name, status) {
    var ident = activeIdentity();
    if (!ident) return;
    ident.display_name = name;
    if (typeof setActiveProfileStatus === 'function') setActiveProfileStatus(status);
    else ident.status = status;
    try { RS.privateStorage.setItem('ratspeak_identity_name', name); } catch (_) {}
    if (typeof updateHeaderIdentity === 'function') updateHeaderIdentity(ident.lxmf_hash || ident.hash || '', name, status);
    _profileFresh = true;
    renderIdentityPage();
    if (typeof syncSettingsIdentityActions === 'function') syncSettingsIdentityActions();
    if (typeof renderMsgProfileStrip === 'function') renderMsgProfileStrip();
}

function _identityRunAction(action, trigger) {
    if (action === 'network') { openIdentityInNetwork(trigger && trigger.getAttribute('data-network-arg')); return; }
    var ident = activeIdentity();
    if (!ident) return;
    if (action === 'edit') {
        openProfileEditor(trigger && trigger.getAttribute ? trigger.getAttribute('data-profile-field') : null, trigger);
    } else if (action === 'share') {
        if (typeof openIdentityShareScreen === 'function') openIdentityShareScreen(ident.hash);
        else shareAddress(ident.lxmf_hash || ident.hash, identityDisplayName(ident));
    } else if (action === 'phrase' || action === 'reminder-phrase') {
        RS.recoveryPhrase.view(ident);
    } else if (action === 'reminder-dismiss') {
        RS.recoveryPhrase.note(ident.hash, 'dismissed');
    }
}

document.addEventListener('DOMContentLoaded', function() {
    var view = document.getElementById('view-identity');
    if (view) view.addEventListener('click', function(e) {
        var action = e.target.closest('[data-identity-action]');
        if (action && !action.disabled) _identityRunAction(action.getAttribute('data-identity-action'), action);
    });
    if (typeof watchViewLayout === 'function') watchViewLayout('identity', renderIdentityPage);
});

function loadIdentities(retryCount) {
    retryCount = retryCount || 0;
    RS.invoke('api_list_identities').then(function(data) {
        // Only the active identity is ever shown; keep no other identity's data.
        identityList = (data || []).filter(function(identity) { return identity && identity.is_active; });
        var _activeIdent = identityList[0] || null;
        if (_activeIdent) activeIdentityHash = _activeIdent.hash;
        // DB-backed update — survives a race with LXMF init on startup.
        if (_activeIdent && typeof updateHeaderIdentity === 'function') {
            updateHeaderIdentity(
                _activeIdent.lxmf_hash || _activeIdent.hash || '',
                _activeIdent.display_name || _activeIdent.nickname || '',
                typeof profileStatusFromPayload === 'function' ? profileStatusFromPayload(_activeIdent) : null
            );
        }
        // Per-section try/catch — one render failure shouldn't block others.
        try { renderIdentityPage(); }
        catch(e) { window.RS.diag('error', '[Identity] Page render error:', e); }

        try { if (typeof syncSettingsIdentityActions === 'function') syncSettingsIdentityActions(); }
        catch(e) {}

        try { if (typeof renderMsgProfileStrip === 'function') renderMsgProfileStrip(); }
        catch(e) {}
    }).catch(function(err) {
        window.RS.diag('error', '[Identity] Failed to load identities:', err);
        if (retryCount < 3) {
            setTimeout(function() { loadIdentities(retryCount + 1); }, 1000 * (retryCount + 1));
        }
    });
}

RS.listen('identity_switching', function() {
    window._identitySwitchInProgress = true;
    // The previous identity's contacts leave with it; the next start re-sends its own.
    if (typeof lxmfContacts !== 'undefined') {
        lxmfContacts = [];
        if (typeof renderStandaloneContactList === 'function') renderStandaloneContactList();
    }
    if (typeof blockedPeople !== 'undefined') blockedPeople.clear();
});

// A switch that did not finish: the previous identity is back, or none is.
// Ratspeak Core asked for it; this window hears only the event.
RS.listen('identity_switch_failed', function(data) {
    window._identitySwitchInProgress = false;
    if (data && data.error) showToast(data.error, 'toast-error', 4000);
    loadIdentities();
    if (typeof loadConversations === 'function') loadConversations();
});

// Drop every cached conversation: after an identity switch or a bulk delete,
// nothing cached may be merged back into a fresh fetch.
function resetConversationCaches() {
    if (typeof lxmfConversation !== 'undefined') lxmfConversation = [];
    if (typeof _conversationCache !== 'undefined') {
        for (var k in _conversationCache) delete _conversationCache[k];
    }
    if (typeof _conversationCacheSizes !== 'undefined') _conversationCacheSizes = {};
    if (typeof _conversationCacheBytes !== 'undefined') _conversationCacheBytes = 0;
    if (typeof _cacheLru !== 'undefined') _cacheLru = [];
}

// A bulk delete announces what it removed before the host re-sends the lists.
// Events arrive in order, so this drops only what the window held before it.
RS.listen('identity_data_cleared', function(data) {
    if (data && data.messages) {
        if (typeof _messagesClearedCount !== 'undefined') _messagesClearedCount += 1;
        resetConversationCaches();
        if (typeof clearReplyTarget === 'function') clearReplyTarget();
        if (typeof _resetConversationList === 'function') _resetConversationList();
    }
    if (data && data.contacts && typeof lxmfContacts !== 'undefined') {
        lxmfContacts = [];
        if (typeof renderStandaloneContactList === 'function') renderStandaloneContactList();
    }
    if (typeof renderConversation === 'function') renderConversation();
    if (typeof _reloadPeersAfterCacheClear === 'function') _reloadPeersAfterCacheClear(true);
});

// Drop everything the window holds for the identity it showed: lists, the
// open conversation, drafts, a reply or file in progress, reactions, games.
// Runs on identity_switched, and from the host gate when a window that missed
// the switch (a paused link) comes back to another identity.
function _rsForgetIdentityViews() {
    // An open conversation, game or room was the previous identity's: back to
    // its list, before the reset below drops what the exit would keep.
    var stack = RS.viewStack;
    var top = stack && typeof stack.top === 'function' ? stack.top() : null;
    while (top && (top.viewId === 'chat-detail' || top.viewId === 'game-detail' || top.viewId === 'channel-detail')) {
        stack.pop();
        top = stack.top();
    }
    // PeersCache rehydrates from the new snapshot.
    resetConversationCaches();

    if (typeof _resetConversationSession === 'function') _resetConversationSession('identity_replaced');
    else if (typeof lxmfActiveContact !== 'undefined') lxmfActiveContact = null;
    if (typeof lxmfPendingFile !== 'undefined') lxmfPendingFile = null;
    if (typeof lxmfIdentity !== 'undefined') lxmfIdentity = null;
    if (typeof _ghostConversationHash !== 'undefined') _ghostConversationHash = null;
    if (typeof _replyTarget !== 'undefined') _replyTarget = null;
    if (typeof _msgReactions !== 'undefined') _msgReactions = {};
    if (typeof _lxmfDrafts !== 'undefined') _lxmfDrafts = {};

    var msgList = document.getElementById('lxmf-messages');
    if (msgList) msgList.innerHTML = '<div class="lxmf-empty">Select a contact to view conversation.</div>';
    var chatHeader = document.getElementById('lxmf-chat-header');
    if (chatHeader) chatHeader.style.display = 'none';

    if (typeof _resetConversationList === 'function') _resetConversationList();
    if (typeof renderStandaloneContactList === 'function') renderStandaloneContactList();
    if (typeof closeFabContactPicker === 'function') closeFabContactPicker();
    if (typeof gamesTabClear === 'function') gamesTabClear();
    if (RS.textShares && typeof RS.textShares.reset === 'function') RS.textShares.reset();
}

// The host gate saw another identity than the one this window showed: the
// switch happened while its link was paused, so it heard neither event.
function _rsIdentityReplacedUnseen() {
    window._identitySwitchInProgress = false;
    if (typeof lxmfContacts !== 'undefined') lxmfContacts = [];
    _rsForgetIdentityViews();
}

RS.listen('identity_switched', function(data) {
    // Suppress the redundant loadConversations() that lxmf_identity triggers —
    // emit_initial_state fires lxmf_identity right after identity_switched.
    window._identitySwitchInProgress = true;

    activeIdentityHash = data.hash;

    if (data.lxmf_hash && typeof updateHeaderIdentity === 'function') {
        updateHeaderIdentity(
            data.lxmf_hash,
            data.display_name || '',
            typeof profileStatusFromPayload === 'function' ? profileStatusFromPayload(data) : null
        );
    }

    loadIdentities();

    if (RS.hostState && typeof RS.hostState.noteIdentity === 'function') RS.hostState.noteIdentity(data.hash);
    _rsForgetIdentityViews();
    if (typeof lxmfIdentityHash !== 'undefined') lxmfIdentityHash = data.hash;
    if (typeof loadConversations === 'function') loadConversations();

    setTimeout(function() { window._identitySwitchInProgress = false; }, 2000);

    showToast('Identity switched', 'toast-success', 3000);
});

var HW_BADGE_ICON = '<svg class="identity-hardware-badge-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8A6.5 6.5 0 1 0 9.4 10.6z"/><circle cx="16.5" cy="7.5" r="1.5"/></svg>';

// ---- Protected identity unlock (PIN prompt) ----
// Shown when the active identity is hardware-backed or software PIN-protected
// (on boot, or after the auto-lock timeout). Unlocking re-inits the runtime;
// switching, resetting or removing a locked identity happens in Ratspeak Core.

var _hwLockedKind = 'hardware'; // 'hardware' (YubiKey PIN) | 'passcode' (software)

function showHwUnlock(kind) {
    if (kind === 'passcode' || kind === 'hardware') _hwLockedKind = kind;
    var isPass = _hwLockedKind === 'passcode';
    var existing = document.getElementById('hw-unlock-overlay');
    if (existing) existing.remove();
    var overlay = document.createElement('div');
    overlay.id = 'hw-unlock-overlay';
    overlay.className = 'hw-unlock-overlay';
    overlay.style.display = 'flex';
    var title = isPass ? 'Unlock your identity' : 'Unlock your hardware key';
    var sub = isPass
        ? 'Enter your PIN to continue.'
        : 'Enter your YubiKey PIN to continue. Keep the key plugged in.';
    var inputAttrs = isPass
        ? 'type="password" autocomplete="off" maxlength="128" placeholder="PIN"'
        : 'type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN"';
    overlay.innerHTML =
        '<div class="hw-unlock-card">' +
            '<div class="hw-unlock-icon">' + HW_BADGE_ICON + '</div>' +
            '<div class="hw-unlock-title">' + title + '</div>' +
            '<div class="hw-unlock-sub">' + sub + '</div>' +
            '<input id="hw-unlock-pin" class="hw-unlock-input" ' + inputAttrs + '>' +
            '<div id="hw-unlock-error" class="hw-unlock-error" style="display:none"></div>' +
            '<button id="hw-unlock-btn" class="hw-unlock-btn" disabled>Unlock</button>' +
            '<button class="hw-unlock-cancel" type="button" data-open-network-app>Open Ratspeak Core</button>' +
        '</div>';
    document.body.appendChild(overlay);
    var input = overlay.querySelector('#hw-unlock-pin');
    var btn = overlay.querySelector('#hw-unlock-btn');
    var validLen = function(v) { return isPass ? v.length >= 6 : (v.length >= 6 && v.length <= 8); };
    input.addEventListener('input', function() { btn.disabled = !validLen(input.value); });
    input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !btn.disabled) _hwDoUnlock();
    });
    btn.addEventListener('click', _hwDoUnlock);
    setTimeout(function() { if (!isMobile()) input.focus(); }, 120);
}

function _hwDoUnlock() {
    var input = document.getElementById('hw-unlock-pin');
    var btn = document.getElementById('hw-unlock-btn');
    var err = document.getElementById('hw-unlock-error');
    var secret = input ? input.value : '';
    var isPass = _hwLockedKind === 'passcode';
    if (secret.length < 6 || (!isPass && secret.length > 8)) return;
    btn.disabled = true;
    btn.textContent = 'Unlocking…';
    if (err) err.style.display = 'none';
    RS.invoke('unlock_identity', { secret: secret }).then(function(res) {
        res = res || {};
        if (res.ok) {
            // Re-bootstrap the whole app on the now-unlocked identity.
            window.location.reload();
            return;
        }
        btn.disabled = false;
        btn.textContent = 'Unlock';
        if (input) input.value = '';
        var msg;
        if (isPass) {
            // From three tries left the host's words warn of the erase.
            msg = typeof res.remaining === 'number' && res.error ? res.error : 'Incorrect PIN.';
        } else if (res.locked) {
            msg = 'This key is locked after too many wrong PINs. Reset it in Ratspeak Core.';
            btn.disabled = true;
        } else if (typeof res.remaining === 'number') {
            msg = 'Incorrect PIN — ' + res.remaining + ' attempt' + (res.remaining === 1 ? '' : 's') + ' left.';
        } else {
            msg = res.error || 'Could not unlock. Is the key plugged in?';
        }
        if (err) { err.textContent = msg; err.style.display = ''; }
    }).catch(function(e) {
        // The last wrong PIN erased the identity, and the host moved on: the
        // sheet goes, and a notice says what restores it.
        if (e && e.code === 'identity_erased') {
            var sheet = document.getElementById('hw-unlock-overlay');
            if (sheet) sheet.remove();
            rsAlert({ title: 'Identity erased', message: e.message, closeText: 'OK' });
            return;
        }
        btn.disabled = false;
        btn.textContent = 'Unlock';
        if (err) { err.textContent = (e && e.message) || 'Unlock failed.'; err.style.display = ''; }
    });
}

if (typeof RS !== 'undefined' && RS.listen) {
    RS.listen('hardware_locked', function(data) {
        // An auto-lock leaves the locked identity's conversations on the page:
        // start over, and the bootstrap shows the PIN sheet.
        if (data && data.reason === 'timeout') {
            window.location.reload();
            return;
        }
        showHwUnlock(data && data.kind);
    });
}
