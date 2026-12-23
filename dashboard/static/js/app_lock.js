// The one passcode of Ratspeak and Ratspeak Core: the screen that takes it, and its settings.
// The same file in both apps. The host enforces the lock; this only draws it.
(function() {
    'use strict';

    var MIN_LENGTH = 6;
    var IN_USE_EVERY_MS = 30000;
    var OWN_REPLY_MS = 1000;
    var ASK_AGAIN_MS = 300;
    var ASKS = 10;
    var MINUTES = [0, 5, 10, 20, 30, 60, null];
    // What the page that loads after an unlock still has to say.
    var FOLDED = 'ratspeak_pin_folded';
    var ENDED = 'ratspeak_passcode_ended';
    // Lock now was tapped here: whoever is looking at the phone just locked it.
    var LOCKED_HERE = 'ratspeak_locked_here';
    // Whether the passcode is digits alone, kept for the lock before a host runs.
    var DIGITS = 'ratspeak_passcode_digits';

    var info = null;
    var biometry = null;
    var screen = null;
    var cover = null;
    var making = false;
    var settingsRoot = null;
    var inert = [];
    var lastUse = 0;

    // Ratspeak beside Ratspeak Core leaves the passcode's settings to it.
    function manages() {
        return typeof profileAlone !== 'function' || profileAlone();
    }

    // What the one lock covers here.
    function covers() {
        return typeof profileAlone === 'function' && profileAlone() ? 'Ratspeak' : 'Ratspeak and Ratspeak Core';
    }

    function mark(key) { try { sessionStorage.setItem(key, '1'); } catch (_) {} }

    function take(key) {
        try {
            var set = sessionStorage.getItem(key) === '1';
            sessionStorage.removeItem(key);
            return set;
        } catch (_) { return false; }
    }

    function allDigits(text) { return /^[0-9]+$/.test(text); }

    function keepDigits(digits) {
        try {
            if (typeof digits === 'boolean') localStorage.setItem(DIGITS, digits ? '1' : '0');
            else localStorage.removeItem(DIGITS);
        } catch (_) {}
    }

    // Digits get a phone's number pad. One whose kind was never noted gets every key, until it is typed once.
    function digits() {
        if (info && typeof info.digits === 'boolean') return info.digits;
        try { return localStorage.getItem(DIGITS) === '1'; } catch (_) { return false; }
    }

    function keys(numbers) { return numbers ? 'numeric' : 'text'; }

    function adopt(reply) {
        info = reply && typeof reply.passcode === 'boolean' ? reply : null;
        if (info && !info.passcode) keepDigits(null);
        else if (info && typeof info.digits === 'boolean') keepDigits(info.digits);
        paintSettings();
        // The app switcher shows a plain cover while there is a passcode.
        RS.invoke('cover_in_switcher', { on: !!(info && info.passcode) }).catch(function() {});
        if (typeof identityList !== 'undefined' && identityList.length) renderIdentityPage();
        return info;
    }

    function refresh() {
        return RS.invoke('api_app_lock').then(adopt, function() { return adopt(null); });
    }

    // Face ID, Touch ID, or a fingerprint, on a device that has one set up.
    function lookAtBiometry() {
        return RS.invoke('biometry').then(function(reply) {
            biometry = reply && reply.kind ? reply : null;
        }, function() { biometry = null; }).then(paintSettings);
    }

    function biometryName() {
        return { face_id: 'Face ID', touch_id: 'Touch ID', optic_id: 'Optic ID', face_unlock: 'Face Unlock' }[biometry && biometry.kind] || 'fingerprint';
    }

    function biometryLabel() {
        var name = biometryName();
        return name === 'fingerprint' ? 'Fingerprint' : name;
    }

    function biometryIcon() {
        return RS.kit.icon(biometry && /^face/.test(biometry.kind) ? 'face' : 'fingerprint');
    }

    function message(error, fallback) {
        return String((error && error.message) || fallback);
    }

    // ---- The screen ----

    var COPY = {
        app: { title: '', label: 'Passcode', command: 'unlock_identity', arg: 'secret', recover: 'recover_app_lock' },
        restart: { title: 'Enter your passcode', label: 'Passcode', command: 'host_unlock', arg: 'passcode', recover: 'host_recover' },
        // An identity's own PIN from before there was one passcode; it opens this once and folds in.
        pin: { title: 'Enter your PIN', label: 'PIN', command: 'unlock_identity', arg: 'secret', recover: '' }
    };

    function lead(mode) {
        if (mode === 'restart') return 'This ' + RS.lockedData.device() + ' restarted. Messages arrive once you unlock.';
        if (mode === 'pin' && info && info.passcode) return 'This identity still has its own PIN. After this, your passcode opens it.';
        return '';
    }

    function markup(mode) {
        var copy = COPY[mode];
        var logo = document.querySelector('.solo-mark');
        var title = copy.title || (typeof profileAlone === 'function' ? 'Ratspeak' : 'Ratspeak Core') + ' is locked';
        var text = lead(mode);
        return '<div class="solo ui-scroll"><form class="ui-card solo-card" novalidate>' +
            '<span class="solo-mark" aria-hidden="true">' + (logo ? logo.innerHTML : '') + '</span>' +
            '<h1 class="solo-title" id="app-lock-title">' + title + '</h1>' +
            (text ? '<p class="solo-lead">' + escapeHtml(text) + '</p>' : '') +
            '<div class="solo-actions" id="app-lock-actions">' +
                '<button type="button" class="ui-btn ui-btn--primary ui-btn--lg ui-btn--block" id="app-lock-biometry" hidden></button>' +
                '<button type="button" class="ui-link" id="app-lock-type" hidden>Use passcode</button>' +
                '<div class="ui-field app-lock-field" id="app-lock-field"><input class="ui-input" id="app-lock-input" type="password" maxlength="128" autocomplete="off" ' +
                    'placeholder="' + copy.label + '" aria-label="' + copy.label + '" aria-describedby="app-lock-error">' +
                    '<p class="ui-help app-lock-error" id="app-lock-error" role="alert" hidden></p></div>' +
                '<button type="submit" class="ui-btn ui-btn--primary ui-btn--lg ui-btn--block" id="app-lock-go" disabled>Unlock</button>' +
                '<button type="button" class="ui-link" id="app-lock-instead" hidden></button>' +
                (copy.recover ? '<button type="button" class="ui-link" id="app-lock-forgot">Forgot passcode?</button>' : '') +
                (mode === 'pin' && typeof _hwUnlockCancel === 'function'
                    ? '<button type="button" class="ui-link" id="app-lock-other">Use a different identity</button>' : '') +
            '</div></form></div>';
    }

    function part(id) { return screen && screen.root.querySelector('#app-lock-' + id); }

    function say(text) {
        var error = part('error');
        if (!error) return;
        error.textContent = text;
        error.hidden = !text;
    }

    function takesBiometry() {
        return !!(screen && screen.mode === 'app' && biometry && biometry.key && info && info.biometrics_ready);
    }

    // A face or finger is the one way shown while it opens the lock; the passcode is a tap away.
    function sync() {
        if (!screen) return;
        var held = screen.busy || !!screen.waitUntil;
        var ready = takesBiometry();
        var typing = !ready || screen.typing;
        // Just locked: the page that loads next knows how it opens.
        part('actions').hidden = screen.mode === 'app' && !!info && !info.locked;
        part('biometry').hidden = part('type').hidden = typing;
        part('field').hidden = part('go').hidden = !typing;
        if (part('forgot')) part('forgot').hidden = !typing;
        part('instead').hidden = !(ready && typing);
        part('biometry').disabled = part('type').disabled = part('instead').disabled = screen.busy;
        if (ready && !part('biometry').innerHTML) {
            part('biometry').innerHTML = biometryIcon() + 'Use ' + escapeHtml(biometryName());
            part('instead').textContent = 'Use ' + biometryName();
        }
        part('input').setAttribute('inputmode', keys(screen.mode !== 'pin' && digits()));
        part('input').disabled = !!screen.waitUntil;
        // Read-only, so a phone keeps its keyboard up for another try.
        part('input').readOnly = screen.busy;
        part('go').disabled = held || Array.from(part('input').value).length < MIN_LENGTH;
        part('go').textContent = screen.busy ? 'Unlocking…' : 'Unlock';
    }

    function typePasscode() {
        screen.typing = true;
        sync();
        part('input').focus();
    }

    function waitWords(ms) {
        var minutes = Math.max(1, Math.ceil(ms / 60000));
        var parts = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.ceil(minutes / 60), 'hour'] : [Math.ceil(minutes / 1440), 'day'];
        return parts[0] + ' ' + parts[1] + (parts[0] === 1 ? '' : 's');
    }

    // Holds the field for the host's wait, and counts it down in the words already there.
    function hold(seconds, text) {
        var held = screen;
        clearInterval(held.timer);
        held.waitUntil = seconds > 0 ? Date.now() + seconds * 1000 : 0;
        if (!held.waitUntil) { sync(); return; }
        var opening = text || 'Too many wrong passcodes.';
        function tick() {
            if (screen !== held) { clearInterval(held.timer); return; }
            var left = held.waitUntil - Date.now();
            if (left > 0) { say(opening + ' Try again in ' + waitWords(left) + '.'); return; }
            clearInterval(held.timer);
            held.waitUntil = 0;
            say('');
            sync();
        }
        held.timer = setInterval(tick, 15000);
        tick();
        sync();
    }

    function refused(text, seconds) {
        screen.busy = false;
        part('input').value = '';
        if (seconds > 0) hold(seconds, String(text).split(' Try again in')[0]);
        else {
            say(text);
            sync();
            if (!isMobile()) part('input').focus();
        }
    }

    function submit(event) {
        event.preventDefault();
        var typed = part('input').value;
        if (part('go').disabled) return;
        var here = screen;
        var copy = COPY[here.mode];
        var args = {};
        args[copy.arg] = typed;
        here.busy = true;
        say('');
        sync();
        RS.invoke(copy.command, args).then(function(reply) {
            if (here !== screen) return;
            if (here.mode !== 'restart' && !(reply && reply.ok)) {
                refused((reply && reply.error) || 'Wrong ' + copy.label.toLowerCase() + '.', (reply && reply.wait_secs) || 0);
                return;
            }
            if (here.mode !== 'pin') keepDigits(allDigits(typed));
            if (here.folds) mark(FOLDED);
            opened(here);
        }, function(error) {
            if (here === screen) refused(message(error, 'Couldn’t unlock. Try again.'), 0);
        });
    }

    // Every view reads its data from the host at load, so an unlocked page starts over.
    function opened(here) {
        if (here.mode === 'restart') {
            here.done();
            return;
        }
        window.location.reload();
    }

    // The system's prompt, and what it signs.
    function askForIt() {
        return RS.invoke('app_lock_challenge').then(function(reply) {
            return RS.invoke('biometry_sign', { challenge: reply.challenge });
        });
    }

    function useBiometry() {
        var here = screen;
        if (!here || here.busy) return;
        here.busy = true;
        say('');
        sync();
        askForIt().then(function(proof) {
            return RS.invoke('unlock_app', { key: proof.key, signature: proof.signature });
        }).then(function() { opened(here); }, function(error) {
            if (here !== screen) return;
            here.busy = false;
            // A cancelled prompt says nothing; anything else leaves the passcode.
            if (error && error.code === 'biometry_changed') biometry.key = null;
            if (!error || error.code !== 'cancelled') here.typing = true;
            if (error && error.code !== 'cancelled') say(message(error, 'Couldn’t use ' + biometryName() + '. Enter your passcode.'));
            sync();
        });
    }

    // Asks by itself each time a phone comes to the lock. A computer waits for the button: it locks with nobody there.
    function askOnce() {
        if (window.__RATSPEAK_DESKTOP__ || document.hidden || !screen || screen.asked || !takesBiometry()) return;
        screen.asked = true;
        useBiometry();
    }

    // Back at the lock. A host that stopped with the app may still be starting, and takes no face until it answers.
    function askAgain(asks) {
        var here = screen;
        if (!here || here.mode !== 'app' || here.busy || document.hidden) return;
        RS.invoke('api_app_lock').then(function(reply) {
            if (here !== screen || here.busy || document.hidden) return;
            // Opened meanwhile, in the other app.
            if (reply && reply.locked === false) { window.location.reload(); return; }
            adopt(reply);
            sync();
            askOnce();
        }, function() {
            if (asks > 1) setTimeout(function() { if (here === screen) askAgain(asks - 1); }, ASK_AGAIN_MS);
        });
    }

    // A phone stops the page while the app is away, so it hears of the lock only once it is back. What was open is
    // covered on the way out, and shown again only when the host says there is no lock.
    function coverPage() {
        if (window.__RATSPEAK_DESKTOP__ || cover || screen || !info || !info.passcode) return;
        cover = document.createElement('div');
        cover.className = 'app-lock app-lock-cover';
        cover.setAttribute('aria-hidden', 'true');
        document.body.appendChild(cover);
    }

    function comeBack(asks) {
        var here = cover;
        if (window.__RATSPEAK_DESKTOP__ || screen || document.hidden) return;
        RS.invoke('api_app_lock').then(function(reply) {
            if (here !== cover || document.hidden) return;
            if (reply && reply.locked === false) {
                if (here) here.remove();
                cover = null;
                adopt(reply);
                ownKey();
                return;
            }
            if (here || (reply && reply.locked)) window.location.reload();
        }, function() {
            if (!here || here !== cover || document.hidden) return;
            // Nothing answers: a page that starts over has nothing to hide.
            if (asks <= 1) window.location.reload();
            else setTimeout(function() { if (here === cover) comeBack(asks - 1); }, ASK_AGAIN_MS);
        });
    }

    document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
            coverPage();
            if (screen && !screen.busy) screen.asked = false;
            return;
        }
        comeBack(ASKS);
        askAgain(3 * ASKS);
    });

    function forgot() {
        var here = screen;
        var command = COPY[here.mode].recover;
        RS.lockedData.waysIn('Forgot passcode?', 'Your recovery phrase or a backup opens Ratspeak. You then choose a new passcode.', command, function() {
            mark(ENDED);
            opened(here);
        });
    }

    function draw(mode, done) {
        if (screen && screen.mode === mode) return;
        close();
        var root = document.createElement('div');
        root.className = 'app-lock';
        root.id = 'app-lock';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-labelledby', 'app-lock-title');
        root.innerHTML = markup(mode);
        document.body.appendChild(root);
        screen = { mode: mode, root: root, busy: false, asked: false, typing: false, folds: false, waitUntil: 0, timer: null, done: done || function() {} };
        // Nothing behind the lock takes focus or is read out; a call's own screen stays above it.
        Array.prototype.forEach.call(document.body.children, function(element) {
            if (element === root || element.inert || element.tagName === 'SCRIPT' || element.id === 'toast-container' ||
                element.id === 'rs-web-bar' || element.classList.contains('call-screen')) return;
            element.inert = true;
            inert.push(element);
        });
        root.querySelector('form').addEventListener('submit', submit);
        part('input').addEventListener('input', function() { say(''); sync(); });
        part('biometry').addEventListener('click', useBiometry);
        part('instead').addEventListener('click', useBiometry);
        part('type').addEventListener('click', typePasscode);
        if (part('forgot')) part('forgot').addEventListener('click', forgot);
        if (part('other')) part('other').addEventListener('click', function() { _hwUnlockCancel(say); });
        sync();
        setTimeout(function() {
            if (screen && !isMobile()) part(part('field').hidden ? 'biometry' : 'input').focus();
        }, 120);
    }

    function close() {
        if (!screen) return;
        clearInterval(screen.timer);
        screen.root.remove();
        screen = null;
        inert.forEach(function(element) { element.inert = false; });
        inert = [];
    }

    // The host says it is locked: by the app's passcode, or by an identity's PIN from before it.
    function show() {
        return Promise.all([refresh(), lookAtBiometry()]).then(function() {
            var mode = info && !info.locked ? 'pin' : 'app';
            draw(mode);
            if (take(LOCKED_HERE)) screen.asked = true;
            screen.folds = mode === 'pin' && !!info && !info.passcode;
            if (mode === 'app' && info && info.wait_secs > 0) hold(info.wait_secs);
            sync();
            askOnce();
        });
    }

    // Before the first unlock since the device started no host runs: `done` runs once it opened.
    function showRestart(done) { draw('restart', done); }

    // Takes the screen away once there is nothing to unlock; whether there was one.
    function clear(mode) {
        if (!screen || (mode && screen.mode !== mode)) return false;
        close();
        return true;
    }

    // ---- Setting, changing, and ending it ----

    // opts: numbers (the number pad), help, and turn (the button to the other keys).
    function field(id, label, opts) {
        opts = opts || {};
        var input = '<input class="ui-input" id="' + id + '" type="password" inputmode="' + keys(opts.numbers) + '" maxlength="128" autocomplete="off"' +
            (opts.help ? ' aria-describedby="' + id + '-help"' : '') + '>';
        return '<div class="ui-field"><label class="ui-label" for="' + id + '">' + label + '</label>' +
            (opts.turn ? '<div class="ui-input-wrap">' + input + '<button type="button" class="ui-input-action" data-lock="keys"></button></div>' : input) +
            (opts.help ? '<p class="ui-help" id="' + id + '-help">' + opts.help + '</p>' : '') + '</div>';
    }

    function form(opts) {
        var working = false;
        var handle = RS.kit.dialog({
            title: opts.title,
            className: 'locked-sheet',
            body: '<div class="locked-sheet-body">' + opts.body +
                '<div class="ui-notice ui-notice--error" role="alert" data-lock="error" hidden><div class="ui-notice-body"></div></div></div>',
            foot: '<button type="button" class="ui-btn ui-btn--quiet ui-desk-only" data-ui-close>Cancel</button>' +
                '<button type="button" class="ui-btn ui-btn--primary" data-lock="go">' + opts.action + '</button>',
            canClose: function() { return !working; }
        });
        var go = handle.q('[data-lock="go"]');
        var error = handle.q('[data-lock="error"]');
        function tell(text) {
            error.firstElementChild.textContent = text;
            error.hidden = !text;
        }
        function run() {
            if (working) return;
            tell('');
            var work = opts.run(function(id) { return handle.q('#' + id).value; }, tell);
            if (!work) return;
            working = go.disabled = true;
            work.then(function(reply) {
                working = false;
                handle.close(null);
                adopt(reply);
                opts.done();
            }, function(refusal) {
                working = go.disabled = false;
                tell(message(refusal, 'Couldn’t change the passcode. Try again.'));
            });
        }
        go.addEventListener('click', run);
        handle.dialog.addEventListener('keydown', function(event) {
            if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
            event.preventDefault();
            var fields = Array.from(handle.dialog.querySelectorAll('input'));
            var next = fields[fields.indexOf(event.target) + 1];
            if (next && !next.value) next.focus();
            else run();
        });
        return handle;
    }

    function choosePasscode() {
        var changing = !!(info && info.passcode);
        // A computer has every key at once.
        var phone = !window.__RATSPEAK_DESKTOP__;
        var known = info && typeof info.digits === 'boolean';
        var numbers = phone && !(changing && known && !info.digits);
        var handle = form({
            title: changing ? 'Change passcode' : 'Set a passcode',
            body: (changing ? field('app-lock-current', 'Current passcode', { numbers: digits() }) : '') +
                field('app-lock-new', changing ? 'New passcode' : 'Passcode', { numbers: numbers, help: 'At least 6 letters or numbers.', turn: phone }) +
                field('app-lock-again', changing ? 'New passcode again' : 'Passcode again', { numbers: numbers }) +
                '<p>If you forget it, only your recovery phrase or a backup file opens your messages.</p>',
            action: changing ? 'Change passcode' : 'Set passcode',
            run: function(value, tell) {
                var chosen = value('app-lock-new');
                if (changing && !value('app-lock-current')) { tell('Enter your current passcode.'); return null; }
                if (Array.from(chosen).length < MIN_LENGTH) { tell(numbers ? 'Use at least 6 digits.' : 'Use at least 6 characters.'); return null; }
                if (chosen !== value('app-lock-again')) { tell('The passcodes don’t match.'); return null; }
                return RS.invoke('set_app_passcode', { passcode: chosen, current: changing ? value('app-lock-current') : null });
            },
            done: function() {
                showToast(changing ? 'Passcode changed' : 'Passcode set for ' + covers(), 'toast-success', 3000);
                if (typeof loadIdentities === 'function') loadIdentities();
                if (!changing) offerBiometry();
            }
        });
        if (phone) turnKeys(handle, numbers, function(now) { numbers = now; });
    }

    // The number pad or every key for a new passcode. What was typed stays: the kind is read from the passcode itself.
    function turnKeys(handle, numbers, turned) {
        var button = handle.q('[data-lock="keys"]');
        var fields = [handle.q('#app-lock-new'), handle.q('#app-lock-again')];
        function paint() {
            button.textContent = numbers ? 'ABC' : '123';
            button.setAttribute('aria-label', numbers ? 'ABC, use letters' : '123, use numbers');
            handle.q('#app-lock-new-help').textContent = numbers ? 'At least 6 digits.' : 'At least 6 characters.';
            fields.forEach(function(input) { input.setAttribute('inputmode', keys(numbers)); });
        }
        // The field keeps focus, so the keys change in place.
        button.addEventListener('pointerdown', function(event) { event.preventDefault(); });
        button.addEventListener('mousedown', function(event) { event.preventDefault(); });
        button.addEventListener('click', function() {
            numbers = !numbers;
            turned(numbers);
            paint();
            if (fields.indexOf(document.activeElement) === -1) fields[0].focus();
        });
        paint();
    }

    function endPasscode() {
        form({
            title: 'Turn off the passcode?',
            body: '<p>Anyone holding this ' + RS.lockedData.device() + ' unlocked can open Ratspeak.</p>' + field('app-lock-current', 'Passcode', { numbers: digits() }),
            action: 'Turn off',
            run: function(value, tell) {
                if (!value('app-lock-current')) { tell('Enter your passcode.'); return null; }
                return RS.invoke('remove_app_passcode', { current: value('app-lock-current') });
            },
            done: function() {
                RS.invoke('biometry_forget').catch(function() {}).then(lookAtBiometry);
                if (typeof loadIdentities === 'function') loadIdentities();
            }
        });
    }

    // One switch covers both apps. On an iPhone they share a key; elsewhere the other app makes its own once it hears.
    function setBiometrics(on) {
        making = true;
        return RS.invoke('set_app_lock_biometrics', { enabled: on }).then(adopt).then(function() {
            // Tried at once, so the phone asks to allow it here, and not at the first lock.
            return on ? enroll().then(askForIt) : RS.invoke('biometry_forget');
        }).then(function() { making = false; return lookAtBiometry(); }, function(error) {
            making = false;
            if (!error || error.code !== 'cancelled') showToast('Couldn’t turn ' + (on ? 'on ' : 'off ') + (biometryName() === 'fingerprint' ? 'fingerprint unlock' : biometryName()), 'toast-error', 5000);
            // Until it has worked once, the switch would claim what it can't do.
            return on ? RS.invoke('set_app_lock_biometrics', { enabled: false }).then(adopt, refresh) : refresh();
        });
    }

    function register(made) { return RS.invoke('add_app_lock_key', { key: made.key }).then(adopt); }

    function enroll() { return RS.invoke('biometry_enroll').then(register); }

    function offer(title, paragraphs) {
        var handle = RS.kit.dialog({
            title: title,
            body: paragraphs.map(function(text) { return '<p>' + escapeHtml(text) + '</p>'; }).join(''),
            foot: biometry
                ? '<button type="button" class="ui-btn ui-btn--quiet" data-ui-close>Not now</button>' +
                    '<button type="button" class="ui-btn ui-btn--primary" data-lock="use">Use ' + escapeHtml(biometryName()) + '</button>'
                : '<button type="button" class="ui-btn ui-btn--primary" data-ui-close>Got it</button>'
        });
        var use = handle.q('[data-lock="use"]');
        if (use) use.addEventListener('click', function() {
            handle.close(null);
            setBiometrics(true).then(function() {
                if (info && info.biometrics) showToast(biometryLabel() + ' now opens ' + covers(), 'toast-success', 4000);
            });
        });
    }

    function offerBiometry() {
        lookAtBiometry().then(function() {
            if (!biometry || (info && info.biometrics)) return;
            offer('Unlock with ' + (biometryName() === 'fingerprint' ? 'your fingerprint' : biometryName()) + '?', [
                'It opens ' + covers() + '.' + (biometry.kind === 'face_id' && covers() !== 'Ratspeak' ? ' Each app asks to use Face ID the first time.' : ''),
                'You’ll still need your passcode after this ' + RS.lockedData.device() + ' restarts.'
            ]);
        });
    }

    function sayFolded() {
        lookAtBiometry().then(function() {
            var text = ['The PIN you just entered now unlocks Ratspeak and Ratspeak Core, with every identity in them.'];
            if (biometry) text.push('Use ' + biometryName() + ' so you don’t have to type it each time. You’ll still need your PIN after this ' + RS.lockedData.device() + ' restarts.');
            offer('One PIN for all of Ratspeak', text);
        });
    }

    // This app's key, where a face or finger is on: made if it has none, and told to the host, which may have
    // forgotten it since.
    function ownKey() {
        if (!info || !info.passcode || info.locked) return Promise.resolve();
        return lookAtBiometry().then(function() {
            if (!biometry || !info || !info.biometrics || making) return;
            making = true;
            var done = function() { making = false; };
            return (biometry.key ? register(biometry) : enroll().then(lookAtBiometry)).then(done, done);
        });
    }

    // The app is open and its page is up: what the unlock left to say, and this app's own key.
    function arrived() {
        return refresh().then(function() {
            if (!info || info.locked) return;
            if (take(FOLDED) && info.passcode) { sayFolded(); return; }
            if (take(ENDED) && !info.passcode && manages()) { choosePasscode(); return; }
            return ownKey();
        });
    }

    // ---- Settings ----

    function prop(label, desc, control) {
        return '<div class="ui-prop"><span class="ui-prop-text"><span class="ui-prop-label">' + label + '</span>' +
            (desc ? '<span class="ui-prop-desc">' + desc + '</span>' : '') + '</span>' + control + '</div>';
    }

    function row(action, label, value) {
        return '<button type="button" class="ui-prop" data-app-lock="' + action + '"><span class="ui-prop-text"><span class="ui-prop-label">' + label + '</span></span>' +
            (value ? '<span class="ui-prop-value">' + value + '</span>' + RS.kit.icon('chevron-right') : '') + '</button>';
    }

    function minutesLabel(minutes) {
        if (minutes === null) return 'Only after a restart';
        if (minutes === 0) return 'Right away';
        return minutes === 60 ? '1 hour away' : minutes + ' minutes away';
    }

    function settingsHtml() {
        var small = function(action, label) { return '<button type="button" class="ui-btn ui-btn--sm" data-app-lock="' + action + '">' + label + '</button>'; };
        if (!manages()) return row('core', 'Passcode', info.passcode ? 'On' : 'Off') + (info.passcode ? row('now', 'Lock now') : '');
        if (!info.passcode) return prop('Passcode', 'Locks ' + covers() + '. You stay connected.', small('choose', 'Set passcode'));
        return prop('Passcode', 'Locks ' + covers() + '.', small('choose', 'Change')) +
            (biometry ? prop(biometryLabel(), '', '<label class="ui-switch"><input type="checkbox" role="switch" data-app-lock="biometrics" aria-label="' +
                biometryLabel() + '"' + (info.biometrics ? ' checked' : '') + '><span class="track"></span></label>') : '') +
            prop('Lock after', '', '<button type="button" class="ui-select ui-select--inline" data-app-lock="minutes" aria-haspopup="menu" aria-label="Lock after: ' +
                minutesLabel(info.minutes) + '"><span class="v">' + minutesLabel(info.minutes) + '</span>' + RS.kit.icon('chevron-down') + '</button>') +
            row('now', 'Lock now') + row('end', 'Turn off passcode');
    }

    function paintSettings() {
        if (!settingsRoot) return;
        settingsRoot.hidden = !info || info.locked || (!info.available && !info.passcode);
        settingsRoot.innerHTML = settingsRoot.hidden ? '' : '<h3 class="ui-section-title">Lock</h3><div class="ui-group">' + settingsHtml() + '</div>';
    }

    function chooseMinutes(trigger) {
        RS.kit.menu(trigger, {
            title: 'Lock after',
            // A computer's window stays open while other apps are used, so there the wait is never none.
            items: MINUTES.filter(function(minutes) { return minutes !== 0 || !window.__RATSPEAK_DESKTOP__; }).map(function(minutes) {
                return {
                    label: minutesLabel(minutes),
                    checked: info.minutes === minutes,
                    onSelect: function() {
                        RS.invoke('set_app_lock_minutes', { minutes: minutes }).then(adopt, function(error) {
                            showToast(message(error, 'Couldn’t change when it locks'), 'toast-error', 5000);
                        });
                    }
                };
            })
        });
    }

    function lockNow() {
        mark(LOCKED_HERE);
        RS.invoke('lock_app').catch(function(error) { take(LOCKED_HERE); showToast(message(error, 'Couldn’t lock'), 'toast-error', 5000); });
    }

    function initSettings() {
        settingsRoot = document.getElementById('settings-app-lock');
        if (!settingsRoot) return;
        settingsRoot.addEventListener('click', function(event) {
            var control = event.target.closest('button[data-app-lock]');
            if (!control) return;
            switch (control.getAttribute('data-app-lock')) {
            case 'choose': choosePasscode(); break;
            case 'end': endPasscode(); break;
            case 'minutes': chooseMinutes(control); break;
            case 'now': lockNow(); break;
            case 'core': RS.openNetworkRoute('settings', 'privacy'); break;
            }
        });
        settingsRoot.addEventListener('change', function(event) {
            if (event.target.getAttribute('data-app-lock') === 'biometrics') setBiometrics(event.target.checked);
        });
        paintSettings();
    }

    // On a computer a window stays open with nobody there; the host counts from the last use.
    function used() {
        if (!info || !info.passcode || info.locked || Date.now() - lastUse < IN_USE_EVERY_MS) return;
        lastUse = Date.now();
        RS.invoke('app_in_use').catch(function() {});
    }

    if (window.__RATSPEAK_DESKTOP__) {
        ['pointerdown', 'keydown', 'wheel'].forEach(function(name) {
            document.addEventListener(name, used, { capture: true, passive: true });
        });
    }

    // Locked or unlocked, here or in the other app: the page starts over, so nothing stays behind the lock.
    RS.listen('app_lock_changed', function(change) {
        if (!change) return;
        var was = !!(info && info.locked) || !!(screen && screen.mode === 'app');
        if (change.locked === was) {
            // The app that was just switched on makes its key first; on an iPhone this one uses the same.
            refresh();
            setTimeout(ownKey, OWN_REPLY_MS);
            return;
        }
        if (change.locked) {
            draw('app');
            window.location.reload();
            return;
        }
        // What this page did itself is answered first, and starts it over with what it still has to say.
        setTimeout(function() { window.location.reload(); }, OWN_REPLY_MS);
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSettings);
    else initSettings();

    RS.appLock = {
        show: show,
        showRestart: showRestart,
        clear: clear,
        arrived: arrived,
        shown: function() { return !!screen; },
        // What releases a key: the app's passcode, or an identity's PIN from before it.
        word: function() { return info && info.passcode ? 'passcode' : 'PIN'; },
        // Only a profile this device could not encrypt still has a PIN per identity.
        identityPins: function() { return !!info && !info.available && !info.passcode; }
    };
})();
