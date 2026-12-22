// Encrypted data this device has no key for: what the screens say, and the ways back in.
// The same file in Ratspeak and Ratspeak Core (`host_recover`, `host_start_over`).
(function() {
    'use strict';

    var PHRASE_WORDS = 12;
    var START_OVER = 'Without your recovery phrase or a backup, nothing can open the messages, contacts, and identities on this device. ' +
        'Starting over deletes them, and Ratspeak begins as new.';
    // iCloud Keychain can bring the key a while after a new iPhone's first launch; the data then opens by itself.
    var ICLOUD_FIRST = 'If you kept the key in iCloud Keychain, give it a few minutes first. It may still bring the key.';
    var FORMATS = {
        ratspeak: {
            noun: 'backup',
            accept: '.rsi,application/octet-stream,application/json',
            wrongFile: 'Choose a Ratspeak backup, a .rsi file.'
        },
        reticulum: {
            noun: 'key',
            accept: '.identity,.key,.bin,.txt,application/octet-stream,text/plain',
            wrongFile: 'Choose an identity key, not a Ratspeak backup.'
        }
    };

    function device() {
        if (isIOS()) return /iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad';
        return isAndroid() ? 'phone' : 'computer';
    }

    function lockedCopy() {
        return {
            title: 'Your data is locked',
            body: 'This ' + device() + ' doesn’t have the key that opens it. That can happen after restoring from a backup. Your recovery phrase opens it.',
            primary: 'Enter recovery phrase',
            secondary: 'Use a backup or key',
            third: 'Start over'
        };
    }

    function keystoreCopy(app) {
        return {
            title: 'Couldn’t open your data',
            body: 'This ' + device() + ' didn’t give ' + app + ' the key. Nothing was changed.',
            primary: 'Try again'
        };
    }

    function refusal(error, noun) {
        switch (error && error.code) {
        case 'no_such_identity':
            return 'This ' + noun + ' belongs to a different identity. Use the ' + noun + ' of any identity that was on this device.';
        case 'not_a_key':
            return noun === 'phrase' ? 'This isn’t a recovery phrase. Check each word.' : 'This file isn’t an identity ' + noun + '.';
        case 'backup_pin':
            return 'That PIN doesn’t open this backup.';
        case 'keystore_unavailable':
            return 'This ' + device() + ' couldn’t save the key. Nothing was changed. Try again.';
        case 'busy':
            return 'Something else is using your data. Try again in a moment.';
        default:
            return 'Your data couldn’t be opened. Nothing was changed.';
        }
    }

    // Ratspeak's gate and the lock make the rest of the page inert, so their sheets sit inside them.
    function placeOverGate(handle) {
        var gate = document.getElementById('app-lock') ||
            (document.body.classList.contains('host-gated') ? document.getElementById('host-gate') : null);
        if (!gate) return;
        handle.modal.classList.add('is-over-gate');
        gate.appendChild(handle.modal);
        try { handle.dialog.focus({ preventScroll: true }); } catch (_) {}
    }

    // One dialog with one action, which holds it open while it works and shows why it didn't.
    function sheet(opts) {
        var working = false;
        var handle = RS.kit.dialog({
            title: opts.title,
            className: 'locked-sheet',
            body: '<div class="locked-sheet-body">' + opts.body +
                '<div class="ui-notice ui-notice--error" role="alert" data-locked="error" hidden><div class="ui-notice-body"></div></div></div>',
            foot: '<button type="button" class="ui-btn ui-btn--quiet ui-desk-only" data-ui-close>Cancel</button>' +
                '<button type="button" class="ui-btn ui-btn--primary' + (opts.danger ? ' ui-btn--danger' : '') + '" data-locked="go">' + escapeHtml(opts.action) + '</button>',
            canClose: function() { return !working; }
        });
        placeOverGate(handle);
        var go = handle.q('[data-locked="go"]');
        var error = handle.q('[data-locked="error"]');
        function say(text) {
            error.firstElementChild.textContent = text;
            error.hidden = !text;
        }
        function run() {
            if (working) return;
            say('');
            var work = opts.run(say, handle);
            if (!work) return;
            working = true;
            go.disabled = true;
            go.textContent = opts.working;
            work.then(function() {
                working = false;
                handle.close(null);
                opts.done();
            }, function(refused) {
                working = false;
                go.disabled = false;
                go.textContent = opts.action;
                say(refusal(refused, opts.noun));
            });
        }
        go.addEventListener('click', run);
        handle.dialog.addEventListener('keydown', function(event) {
            if (event.key !== 'Enter' || event.isComposing || !/^(INPUT|TEXTAREA)$/.test(event.target.tagName)) return;
            event.preventDefault();
            run();
        });
        return handle;
    }

    // `command` takes the secret: `host_recover` with no host to ask, `recover_app_lock` with one.
    function enterPhrase(done, command) {
        var handle = sheet({
            title: 'Enter your recovery phrase',
            body: '<div class="ui-field"><label class="ui-label" for="locked-phrase">Recovery phrase</label>' +
                '<textarea id="locked-phrase" class="ui-input ui-input--mono" rows="3" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-describedby="locked-phrase-count"></textarea>' +
                '<p class="ui-help" id="locked-phrase-count">0 of ' + PHRASE_WORDS + ' words</p></div>',
            action: 'Open my data',
            working: 'Opening…',
            noun: 'phrase',
            run: function(say) {
                var words = typed();
                if (words.length !== PHRASE_WORDS) {
                    say('A recovery phrase is exactly ' + PHRASE_WORDS + ' words.');
                    return null;
                }
                return RS.invoke(command || 'host_recover', { secret: words.join(' '), pin: null });
            },
            done: done
        });
        var input = handle.q('#locked-phrase');
        function typed() { return input.value.trim().split(/\s+/).filter(Boolean); }
        input.addEventListener('input', function() {
            handle.q('#locked-phrase-count').textContent = typed().length + ' of ' + PHRASE_WORDS + ' words';
        });
    }

    // Text as it is; a raw 64-byte key as hex, which the host reads the same.
    function keyText(bytes) {
        if (bytes.length !== 64) {
            try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim(); } catch (_) {}
        }
        return Array.prototype.map.call(bytes, function(byte) { return (byte < 16 ? '0' : '') + byte.toString(16); }).join('');
    }

    function chooseFile(accept) {
        if (typeof hasAndroidIdentityImportBridge === 'function' && hasAndroidIdentityImportBridge()) {
            return openIdentityBackupWithAndroid().then(function(file) {
                var raw = atob(file.backupBase64);
                var bytes = new Uint8Array(raw.length);
                for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                return bytes;
            }, function(error) {
                if (error && error.cancelled) return null;
                throw error;
            });
        }
        return new Promise(function(resolve, reject) {
            var input = document.createElement('input');
            input.type = 'file';
            input.accept = accept;
            input.hidden = true;
            function finish(settle, value) {
                input.remove();
                settle(value);
            }
            input.addEventListener('change', function() {
                var file = input.files && input.files[0];
                if (!file) return finish(resolve, null);
                file.arrayBuffer().then(function(data) { finish(resolve, new Uint8Array(data)); },
                    function(error) { finish(reject, error); });
            });
            input.addEventListener('cancel', function() { finish(resolve, null); });
            document.body.appendChild(input);
            input.click();
        });
    }

    function fail(text) { showToast(text, 'toast-error', 5000); }

    function openFile(name, done, command) {
        var format = FORMATS[name];
        return chooseFile(format.accept).then(function(bytes) {
            if (!bytes) return;
            var secret = keyText(bytes);
            if ((secret.charAt(0) === '{') !== (name === 'ratspeak')) {
                fail(format.wrongFile);
                return;
            }
            if (name === 'ratspeak') {
                enterBackupPin(secret, done, command);
                return;
            }
            return RS.invoke(command || 'host_recover', { secret: secret, pin: null })
                .then(done, function(error) { fail(refusal(error, format.noun)); });
        }, function() { fail('That file couldn’t be read.'); });
    }

    function enterBackupPin(secret, done, command) {
        sheet({
            title: 'Unlock the backup',
            body: '<div class="ui-field"><label class="ui-label" for="locked-pin">Backup PIN</label>' +
                '<input class="ui-input" id="locked-pin" type="password" maxlength="128" autocomplete="off"></div>',
            action: 'Open my data',
            working: 'Opening…',
            noun: 'backup',
            run: function(say, handle) {
                var pin = handle.q('#locked-pin').value;
                if (pin.length < 6) {
                    say('PIN must be at least 6 characters.');
                    return null;
                }
                return RS.invoke(command || 'host_recover', { secret: secret, pin: pin });
            },
            done: done
        });
    }

    var FILES = [
        { name: 'ratspeak', label: 'Ratspeak backup', hint: 'A .rsi file and the backup PIN you set.' },
        { name: 'reticulum', label: 'Reticulum identity key', hint: 'A key file, or the key as base32, base64, or hex text.' }
    ];

    function choose(title, body, choices, done, command) {
        var handle = RS.kit.dialog({
            title: title,
            size: 'md',
            body: body + '<div class="ui-choices" role="menu">' + choices.map(function(choice) {
                return '<button type="button" class="ui-menu-item" role="menuitem" data-locked-file="' + choice.name + '"><span class="lbl"><span>' +
                    escapeHtml(choice.label) + '</span><small>' + escapeHtml(choice.hint) + '</small></span>' + RS.kit.icon('chevron-right', 'trail') + '</button>';
            }).join('') + '</div>'
        });
        placeOverGate(handle);
        handle.dialog.addEventListener('click', function(event) {
            var choice = event.target.closest('[data-locked-file]');
            if (!choice) return;
            handle.close(null);
            var name = choice.getAttribute('data-locked-file');
            if (name === 'phrase') enterPhrase(done, command);
            else openFile(name, done, command);
        });
    }

    function useBackup(done, command) {
        choose('Use a backup or key', '', FILES, done, command);
    }

    // Every way in at once, for a forgotten passcode.
    function waysIn(title, text, command, done) {
        choose(title, '<p>' + escapeHtml(text) + '</p>',
            [{ name: 'phrase', label: 'Recovery phrase', hint: 'The ' + PHRASE_WORDS + ' words you saved.' }].concat(FILES), done, command);
    }

    function startOver(done) {
        sheet({
            title: 'Start over?',
            body: '<p>' + START_OVER + '</p>' + (isIOS() ? '<p>' + ICLOUD_FIRST + '</p>' : ''),
            action: 'Delete and start over',
            working: 'Deleting…',
            danger: true,
            noun: 'key',
            run: function() { return RS.invoke('host_start_over'); },
            done: done
        });
    }

    window.RS = window.RS || {};
    RS.lockedData = {
        device: device,
        lockedCopy: lockedCopy,
        keystoreCopy: keystoreCopy,
        enterPhrase: enterPhrase,
        useBackup: useBackup,
        waysIn: waysIn,
        startOver: startOver,
        placeOverGate: placeOverGate
    };
})();
