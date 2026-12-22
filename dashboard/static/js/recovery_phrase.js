// An identity's recovery phrase: its words on screen, and the note that they were saved.
// The same file in Ratspeak and Ratspeak Core; each brings `authorizeIdentityKey`.
(function() {
    'use strict';

    var PHRASE_WORDS = 12;

    function words(mnemonic) {
        return String(mnemonic || '').trim().split(/\s+/).filter(Boolean);
    }

    // The twelve words in the kit's phrase component; covered until shown when asked.
    function phraseHtml(list, covered, id) {
        return '<div class="ui-phrase' + (covered ? ' is-covered' : '') + '"' + (id ? ' id="' + id + '"' : '') + '><ol' + (covered ? ' aria-hidden="true"' : '') + '>' +
            (list || []).map(function(word) { return '<li>' + escapeHtml(word) + '</li>'; }).join('') + '</ol>' +
            (covered ? '<button type="button" class="ui-phrase-cover">' + RS.kit.icon('lock') + 'Show the ' + PHRASE_WORDS + ' words</button>' : '') + '</div>';
    }

    // Saving it (opts.requireConfirm, the default): the phrase in full and an acknowledgement.
    // Viewing again (requireConfirm false): covered until shown.
    // opts: { name, requireConfirm, closable, button, title, onSaved }
    function show(mnemonic, onDone, opts) {
        opts = opts || {};
        var list = words(mnemonic);
        if (list.length !== PHRASE_WORDS) {
            if (typeof onDone === 'function') onDone();
            return;
        }
        var name = opts.name || 'this identity';
        var requireConfirm = opts.requireConfirm !== false;
        // Only where the clipboard is known to treat it as a secret.
        var copyBtn = typeof RS.copySecret === 'function'
            ? '<button type="button" class="ui-btn ui-btn--quiet ui-btn--sm identity-phrase-copy" id="recovery-backup-copy"' + (requireConfirm ? '' : ' hidden') + '>' + RS.kit.icon('copy') + 'Copy phrase</button>'
            : '';
        var body = requireConfirm
            ? '<p>These ' + PHRASE_WORDS + ' words are the only way back into ' + escapeHtml(name) + ' if this device is lost. Write them down in order and keep them offline.</p>' +
                phraseHtml(list, false) + copyBtn +
                '<label class="ui-check-row"><input type="checkbox" id="recovery-backup-confirm"><span class="ui-check">' + RS.kit.icon('check') + '</span><span>I’ve written down the ' + PHRASE_WORDS + ' words and stored them safely.</span></label>'
            : '<p>These ' + PHRASE_WORDS + ' words restore ' + escapeHtml(name) + ' on any device. Write them down in order and keep them offline.</p>' +
                phraseHtml(list, true, 'recovery-backup-shell') + copyBtn;
        var done = false;
        function finish() {
            if (done) return;
            done = true;
            if (typeof onDone === 'function') onDone();
        }
        var built = RS.kit.dialog({
            title: opts.title || (requireConfirm ? 'Write down your recovery phrase' : 'Recovery phrase'),
            size: 'md',
            locked: requireConfirm && !opts.closable,
            body: body,
            foot: '<button type="button" class="ui-btn ui-btn--primary" id="recovery-backup-done"' + (requireConfirm ? ' disabled' : '') + '>' + escapeHtml(opts.button || (requireConfirm && !opts.closable ? 'Continue' : 'Done')) + '</button>',
            onClose: finish
        });
        RS.lockedData.placeOverGate(built);
        var cover = built.q('.ui-phrase-cover');
        var copy = built.q('#recovery-backup-copy');
        if (cover) {
            cover.addEventListener('click', function() {
                var shell = built.q('#recovery-backup-shell');
                shell.classList.remove('is-covered');
                shell.querySelector('ol').removeAttribute('aria-hidden');
                cover.remove();
                if (copy) copy.hidden = false;
            });
            cover.focus();
        }
        if (copy) copy.addEventListener('click', function() {
            RS.copySecret(mnemonic).then(function(ok) {
                if (ok) showSecretCopiedToast('Recovery phrase');
                else showToast('Could not copy the recovery phrase', 'toast-error', 2000);
            });
        });
        var confirm = built.q('#recovery-backup-confirm');
        var doneBtn = built.q('#recovery-backup-done');
        if (confirm) confirm.addEventListener('change', function() { doneBtn.disabled = !confirm.checked; });
        doneBtn.addEventListener('click', function() {
            if (doneBtn.disabled) return;
            if (requireConfirm && typeof opts.onSaved === 'function') opts.onSaved();
            built.close(true);
        });
    }

    // Whether neither the phrase nor a backup was saved. An older host keeps no record: false.
    function unsaved(ident) {
        return !!ident && !ident.is_hardware && (ident.backup === 'unsaved' || ident.backup === 'dismissed');
    }

    // The identity page's one reminder, until the phrase or a backup is saved, or its X is pressed.
    function reminder(ident) {
        if (!unsaved(ident) || ident.backup === 'dismissed' || !ident.is_active) return '';
        var phrase = ident.has_mnemonic === true;
        return '<div class="ui-notice ui-notice--warning phrase-reminder" role="status">' + RS.kit.icon('key') + '<div class="ui-notice-body"><b>' +
            (phrase ? 'Save your recovery phrase.' : 'Save a backup.') + '</b> Without it, you could lose ' + escapeHtml(identityDisplayName(ident)) + ' and your messages.</div>' +
            '<button type="button" class="ui-btn ui-btn--sm" data-identity-action="' + (phrase ? 'reminder-phrase">Save phrase' : 'reminder-export">Save backup') + '</button>' +
            '<button type="button" class="ui-icon-btn ui-icon-btn--sm" data-identity-action="reminder-dismiss" aria-label="Dismiss" title="Dismiss">' + RS.kit.icon('x') + '</button></div>';
    }

    // `backup` is 'saved', or 'dismissed' for no more reminders.
    function note(hash, backup) {
        if (!hash) return Promise.resolve();
        return RS.invoke('set_identity_backup', { hash: hash, backup: backup }).then(function() {
            loadIdentities();
        }, function(error) {
            window.RS.diag('error', '[Identity] Backup not noted:', error && error.message);
        });
    }

    function reveal(hash, auth) {
        return RS.invoke('reveal_identity_mnemonic', { args: Object.assign({ hash: hash }, auth) });
    }

    function refused(err) {
        showToast((err && err.message) || 'Could not reveal phrase', 'toast-error', 3000);
    }

    // A new identity's phrase, before it has a PIN; the tap that asks for it is the confirmation.
    function save(target, onSaved) {
        return reveal(target.hash, { confirmed: true }).then(function(data) {
            show(data.mnemonic, null, {
                name: identityDisplayName(target),
                closable: true,
                onSaved: function() { note(target.hash, 'saved'); onSaved(); }
            });
        }).catch(refused);
    }

    // The active software identity's phrase, with its PIN or after a confirmation: to save the first time, then to view.
    function view(target) {
        if (!target || target.is_hardware) return;
        var name = identityDisplayName(target);
        var saving = unsaved(target);
        authorizeIdentityKey(target, {
            title: 'Show the recovery phrase?',
            message: 'Anyone who sees these ' + PHRASE_WORDS + ' words can take over ' + name + '. Check that no one can see your screen.',
            confirmText: 'Show phrase',
            pinLabel: name + '’s PIN',
            pinHelp: 'This identity is locked with a PIN.'
        }, function(auth) { return reveal(target.hash, auth); }).then(function(data) {
            if (data) show(data.mnemonic, null, {
                name: name,
                requireConfirm: saving,
                closable: true,
                onSaved: function() { note(target.hash, 'saved'); }
            });
        }).catch(refused);
    }

    window.RS = window.RS || {};
    RS.recoveryPhrase = { words: words, html: phraseHtml, show: show, save: save, view: view, unsaved: unsaved, reminder: reminder, note: note };
})();
