// iOS: what the shell says of where this window's host runs (`ios_client.rs`), and the
// parts of Ratspeak that differ without Ratspeak Core: the one "Get Ratspeak Core" sheet
// every crossing opens in standalone, the skip's warning, the move's card, and standalone's offers
// (Settings › Network, Quick controls, and the once-only notice in Messages). The gate
// (`host_state.js`) and the welcome (`welcome.js`) read it through RS.iosClient.
(function() {
    'use strict';

    if (window.__RATSPEAK_IOS__ !== true) return;

    // Until Ratspeak Core has an App Store listing.
    var STORE_URL = 'https://ratspeak.org/download.html';
    var STORE_FAILED = 'Couldn’t open the App Store. Try again.';
    var CROSS_BODY = 'It keeps Ratspeak connected while it’s closed, adds radios and nearby devices, and backs up your identity. Your messages and contacts move to it.';
    var REASONS = {
        identity: 'Backup files, PINs, and more identities are in Ratspeak Core.',
        restore: 'To use an identity you already have, restore it in Ratspeak Core.',
        connections: 'Radios, Bluetooth, and your own servers are set up in Ratspeak Core.',
        hosting: 'Hosting is in Ratspeak Core.',
        message_activity: 'Activity is in Ratspeak Core.',
        background: 'Ratspeak Core keeps you reachable while Ratspeak is closed.'
    };
    var WARNINGS = {
        fresh: {
            title: 'Use Ratspeak without it?',
            intro: 'Without Ratspeak Core, Ratspeak:',
            points: [
                'Works only while it’s open. New messages can wait in an Offline Inbox until you’re back.',
                'Connects only over the internet, with no radios or nearby devices.',
                'Can’t make backup files. If you lose this iPhone, only your recovery phrase restores your identity.'
            ],
            last: 'You can get Ratspeak Core later. Your messages and contacts move to it.'
        },
        existing: {
            title: 'Keep using Ratspeak for now?',
            intro: 'Until you get Ratspeak Core, Ratspeak:',
            points: [
                'Works only while it’s open. New messages can wait in an Offline Inbox until you’re back.',
                'Connects only over the internet. Your radios and Bluetooth stay off.',
                'Can’t make backup files or add identities.'
            ],
            last: 'Everything stays on this iPhone and moves to Ratspeak Core when you get it.'
        }
    };
    var MOVE_REASONS = {
        no_space: 'There isn’t enough free space on this iPhone.',
        other: 'Something unexpected stopped it.'
    };
    var MOVE_SHOW_AFTER_MS = 1000;
    // Once ever, after five minutes away.
    var NOTICE_KEY = 'ratspeak_standalone_waited_notice';
    var AWAY_KEY = 'ratspeak_standalone_hidden_at';
    var AWAY_MS = 5 * 60 * 1000;
    var AWAY_ARMED_MS = 2 * 60 * 1000;

    var state = null;
    var waiters = [];
    var sheet = null;
    var move = { root: null, timer: null, phase: null };
    var armedUntil = 0;

    function esc(text) {
        return typeof escapeHtml === 'function' ? escapeHtml(text) : String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    }
    function stored(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
    function store(key, value) { try { localStorage.setItem(key, value); } catch (_) {} }
    function now() { return Date.now(); }

    function mode() { return state && state.mode; }
    function standalone() { return mode() === 'standalone'; }
    function movePhase() { return state && state.move ? state.move.phase : null; }

    // i-core-older's Not now: Ratspeak keeps working here until the next launch or return.
    var coreOlderLater = false;

    // The gate's key for the iOS mode, before any host state; null when the host's own state shows.
    function gate() {
        if (!state) return null;
        if (standalone() && !(state.standalone && state.standalone.chosen)) return 'ios_get';
        switch (movePhase()) {
            case 'offer': return 'ios_move';
            case 'moving': return 'ios_moving';
            case 'failed': return 'ios_move_failed';
            case 'core_older': return coreOlderLater ? null : 'ios_core_older';
            case 'refused': return 'ios_core_older_staged';
            case 'waiting': return state.installed ? 'network_move' : 'network_removed_staged';
        }
        return null;
    }

    function coreOlderNotNow() {
        coreOlderLater = true;
        if (RS.hostState && RS.hostState.refresh) RS.hostState.refresh();
    }

    // Ratspeak Core deleted, the second choice: Ratspeak's own host on the data Ratspeak Core left.
    function useOnItsOwn() {
        return Promise.resolve(RS.invoke('ios_use_on_its_own')).then(adopt, function() {
            if (typeof showToast === 'function') showToast('Couldn’t start Ratspeak. Try again.', 'toast-error', 4000);
        });
    }

    function retryStandalone() {
        return Promise.resolve(RS.invoke('ios_standalone_retry')).then(adopt, function() {});
    }

    function adopt(next) {
        if (!next || typeof next !== 'object' || !next.mode) return;
        var before = JSON.stringify(state);
        state = next;
        waiters.splice(0).forEach(function(resolve) { resolve(state); });
        if (JSON.stringify(state) === before) return;
        paintSettings();
        if (RS.hostState && RS.hostState.refresh) RS.hostState.refresh();
    }

    function read() {
        return Promise.resolve(RS.invoke('ios_client_state')).then(adopt, function() {});
    }

    // ---- Getting Ratspeak Core ----

    function getNetwork() {
        return Promise.resolve(RS.openExternalUrl(STORE_URL)).then(function(opened) {
            if (opened === false) throw new Error('not opened');
        }).catch(function() {
            if (typeof showToast === 'function') showToast(STORE_FAILED, 'toast-error', 4000);
        });
    }

    // Over the gate when it is up, so its focus guard keeps the sheet.
    function placeOverGate(handle) {
        var hostGate = document.getElementById('host-gate');
        if (hostGate && document.body.classList.contains('host-gated')) {
            handle.modal.classList.add('is-over-gate');
            hostGate.appendChild(handle.modal);
        }
        try { handle.dialog.focus({ preventScroll: true }); } catch (_) {}
    }

    function dialog(options, onPrimary, onSecondary) {
        if (sheet) sheet.close(null);
        var handle = RS.kit.dialog({
            title: options.title,
            body: options.body,
            foot: '<button type="button" class="ui-btn' + (options.secondaryQuiet ? ' ui-btn--quiet' : '') + '" data-ios-sheet="secondary">' + esc(options.secondary) + '</button>' +
                '<button type="button" class="ui-btn ui-btn--primary" data-ios-sheet="primary">' + esc(options.primary) + '</button>',
            onClose: function(value) {
                if (sheet === handle) sheet = null;
                if (value === 'primary' && onPrimary) onPrimary();
                if (value === 'secondary' && onSecondary) onSecondary();
            }
        });
        handle.foot.querySelector('[data-ios-sheet="primary"]').addEventListener('click', function() { handle.close('primary'); });
        handle.foot.querySelector('[data-ios-sheet="secondary"]').addEventListener('click', function() { handle.close('secondary'); });
        placeOverGate(handle);
        sheet = handle;
        return handle;
    }

    // Every "… in Ratspeak Core" crossing in standalone: its reason, then what it adds.
    function crossing(route, arg) {
        var key = route === 'setup' && arg === 'restore' ? 'restore'
            : route === 'connections_new' ? 'connections' : route;
        var reason = Object.prototype.hasOwnProperty.call(REASONS, key) ? REASONS[key] : '';
        dialog({
            title: 'Get Ratspeak Core',
            body: (reason ? '<p>' + esc(reason) + '</p>' : '') + '<p>' + esc(CROSS_BODY) + '</p>',
            primary: 'Get Ratspeak Core',
            secondary: 'Not now',
            secondaryQuiet: true
        }, getNetwork);
        return Promise.resolve(false);
    }

    // "Sam", "Sam and Jo", "Sam, Jo, and Kai".
    function names(list) {
        if (list.length <= 2) return list.join(' and ');
        return list.slice(0, -1).join(', ') + ', and ' + list[list.length - 1];
    }

    // i-update-skip's points, from this Ratspeak's own profile; null when it cannot be read.
    function profilePoints(summary) {
        if (!summary || !Array.isArray(summary.identities) || !summary.identities.length) return null;
        var points = ['Messages arrive while Ratspeak is open. Others wait in your Offline Inbox.'];
        var paused = [];
        (summary.paused || []).forEach(function(item) {
            var label = item.kind === 'auto' ? 'Local Network' : item.kind === 'ble_peer' ? 'Bluetooth Peer' : String(item.name || '');
            if (label && paused.indexOf(label) === -1) paused.push(label);
        });
        var staying = (summary.staying || []).map(String).filter(Boolean);
        var line = [];
        if (paused.length) line.push(names(paused) + (paused.length > 1 ? ' pause.' : ' pauses.'));
        if (staying.length) line.push(names(staying) + (staying.length > 1 ? ' stay connected.' : ' stays connected.'));
        if (line.length) points.push(line.join(' '));
        var inUse = summary.identities.filter(function(identity) { return identity.in_use; })[0] || summary.identities[0];
        var others = summary.identities.filter(function(identity) { return identity !== inUse; })
            .map(function(identity) { return String(identity.name || '').trim() || 'Unnamed'; });
        var current = String(inUse.name || '').trim() || 'Your identity';
        if (others.length) {
            points.push(current + ' is in use. ' + names(others) + (others.length > 1 ? ' stay saved and move with ' : ' stays saved and moves with ') + current + '.');
        }
        return points;
    }

    // i-update-skip: what pauses for this person, from their own profile.
    function profileWarning() {
        return Promise.resolve(RS.invoke('ios_profile_summary')).catch(function() { return null; }).then(function(summary) {
            var points = profilePoints(summary);
            if (!points) return false;
            dialog({
                title: 'Keep using Ratspeak for now?',
                body: '<p>Everything stays on this iPhone. Until you get Ratspeak Core:</p><ul class="ui-dialog-points">' +
                    points.map(function(point) { return '<li>' + esc(point) + '</li>'; }).join('') + '</ul>',
                primary: 'Get Ratspeak Core',
                secondary: 'Keep using Ratspeak',
                secondaryQuiet: true
            }, getNetwork, chooseStandalone);
            return true;
        });
    }

    // The get screen's skip (decision 1a): what standalone lacks, Get still first.
    function warning(existing) {
        if (existing) {
            return profileWarning().then(function(shown) { if (!shown) genericWarning(true); });
        }
        genericWarning(false);
        return Promise.resolve();
    }

    function genericWarning(existing) {
        var copy = WARNINGS[existing ? 'existing' : 'fresh'];
        dialog({
            title: copy.title,
            body: '<p>' + esc(copy.intro) + '</p><ul class="ui-dialog-points">' +
                copy.points.map(function(point) { return '<li>' + esc(point) + '</li>'; }).join('') + '</ul>' +
                '<p>' + esc(copy.last) + '</p>',
            primary: 'Get Ratspeak Core',
            secondary: existing ? 'Keep using Ratspeak' : 'Use without it'
        }, getNetwork, chooseStandalone);
    }

    function chooseStandalone() {
        return Promise.resolve(RS.invoke('ios_choose_standalone')).then(adopt, function() {
            if (typeof showToast === 'function') showToast('Couldn’t start Ratspeak. Try again.', 'toast-error', 4000);
        });
    }

    function startMove() {
        return Promise.resolve(RS.invoke('ios_move_start')).then(adopt, function() {});
    }

    // ---- The move's card: only after a second, as the data-move card ----

    function mark() {
        var el = document.querySelector('#host-gate .solo-mark');
        return el ? el.outerHTML : '';
    }

    function moveMarkup(failed) {
        var reason = state && state.move && MOVE_REASONS[state.move.reason] || MOVE_REASONS.other;
        var title = failed ? 'The move couldn’t finish' : 'Moving to Ratspeak Core';
        var lead = failed ? reason + ' Everything is still safe in Ratspeak.'
            : 'This happens once. Your identities, messages, and contacts aren’t changed.';
        var steps = [
            ['Moving identities, messages, and contacts', failed ? 'failed' : 'active', failed ? 'Stopped' : ''],
            ['Handing them to Ratspeak Core', 'pending', '']
        ].map(function(step, index) {
            return '<li class="progress-step is-' + step[1] + '" id="ios-move-step-' + index + '"><span class="progress-step-dot" aria-hidden="true"></span>' +
                '<span class="progress-step-label">' + esc(step[0]) + '</span><span class="progress-step-meta">' + esc(step[2]) + '</span></li>';
        }).join('');
        return '<div class="solo ui-scroll"><section class="ui-card solo-card" aria-labelledby="ios-move-title" data-state="' + (failed ? 'failed' : 'running') + '">' + mark() +
            '<h1 class="solo-title" id="ios-move-title" tabindex="-1">' + esc(title) + '</h1>' +
            '<p class="solo-lead" id="ios-move-lead">' + esc(lead) + '</p>' +
            '<div class="progress-meter' + (failed ? ' is-failed' : ' is-running') + '">' +
                '<div class="progress-meter-bar" role="progressbar" aria-label="Move progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="' +
                    esc(failed ? 'Stopped' : 'Moving identities, messages, and contacts') + '"><span class="progress-meter-fill" style="width:0%"></span></div></div>' +
            '<ol class="progress-steps' + (failed ? '' : ' is-running') + '">' + steps + '</ol>' +
            (failed
                ? '<div class="solo-actions"><button type="button" class="ui-btn ui-btn--primary ui-btn--lg ui-btn--block" data-ios-move="retry">Try again</button>' +
                    '<button type="button" class="ui-link" data-ios-move="copy">Copy details</button></div>'
                : '<p class="solo-foot">If Ratspeak closes, the move picks up where it left off.</p>') +
            '<div class="ui-sr" role="alert" id="ios-move-alert">' + (failed ? esc(title + '. ' + lead) : '') + '</div>' +
            '</section></div>';
    }

    function showMove(failed) {
        var phase = failed ? 'failed' : 'moving';
        if (move.phase === phase && (move.root || move.timer)) return;
        move.phase = phase;
        clearTimeout(move.timer);
        move.timer = null;
        var draw = function() {
            move.timer = null;
            if (!move.root) {
                move.root = document.createElement('div');
                move.root.className = 'migration-screen';
                move.root.id = 'ios-move-screen';
                document.body.appendChild(move.root);
                document.body.classList.add('migrating-active');
            }
            move.root.innerHTML = moveMarkup(failed);
            var title = move.root.querySelector('.solo-title');
            if (title) try { title.focus({ preventScroll: true }); } catch (_) { title.focus(); }
        };
        if (failed || move.root) draw();
        else move.timer = setTimeout(draw, MOVE_SHOW_AFTER_MS);
    }

    function hideMove() {
        clearTimeout(move.timer);
        move.timer = null;
        move.phase = null;
        if (move.root && move.root.parentNode) move.root.parentNode.removeChild(move.root);
        if (move.root) document.body.classList.remove('migrating-active');
        move.root = null;
    }

    document.addEventListener('click', function(event) {
        var target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        var action = target.closest('[data-ios-move]');
        if (action && move.root && move.root.contains(action)) {
            event.preventDefault();
            if (action.getAttribute('data-ios-move') === 'retry') startMove();
            else Promise.resolve(RS.copyText ? RS.copyText((state && state.move && state.move.detail) || '') : false).then(function(ok) {
                if (ok) action.textContent = 'Copied';
            });
            return;
        }
        if (target.closest('[data-get-network]')) {
            event.preventDefault();
            getNetwork();
            return;
        }
        var notice = target.closest('[data-ios-notice]');
        if (notice) {
            event.preventDefault();
            dismissNotice();
            if (notice.getAttribute('data-ios-notice') === 'get') getNetwork();
        }
    });

    // ---- Standalone's offers ----

    function paintSettings() {
        RS.standaloneOffers.paintSettings(standalone());
    }

    // Quick controls and the panel's hand-off say what standalone has.
    function adaptNetStatus(root, model) {
        if (standalone()) RS.standaloneOffers.adaptNetStatus(root, model);
    }

    function noticeShown() { return !!document.getElementById('ios-waited-notice'); }

    function dismissNotice() {
        store(NOTICE_KEY, 'done');
        var el = document.getElementById('ios-waited-notice');
        if (el) el.remove();
    }

    // The first time the Offline Inbox brings messages in after five minutes away.
    function offlineInboxDelivered(data) {
        if (!standalone() || stored(NOTICE_KEY) || noticeShown() || now() > armedUntil) return;
        if (!(data && (data.success || data.ok) && !data.started && data.downloaded > 0)) return;
        var scroll = document.getElementById('msg-pane-scroll');
        if (!scroll) return;
        var notice = document.createElement('div');
        notice.className = 'ui-notice';
        notice.id = 'ios-waited-notice';
        notice.setAttribute('role', 'status');
        notice.innerHTML = RS.kit.icon('inbox') + '<div class="ui-notice-body"><b>Messages waited while Ratspeak was closed.</b> Ratspeak Core brings them in as they arrive. ' +
            '<button type="button" class="ui-link" data-ios-notice="get">Get Ratspeak Core</button></div>' +
            '<button type="button" class="ui-icon-btn ui-icon-btn--sm" aria-label="Dismiss" title="Dismiss" data-ios-notice="dismiss">' + RS.kit.icon('x') + '</button>';
        scroll.insertBefore(notice, scroll.firstElementChild);
    }

    function away() {
        if (document.visibilityState === 'hidden') {
            store(AWAY_KEY, String(now()));
            return;
        }
        var left = Number(stored(AWAY_KEY));
        if (left && now() - left >= AWAY_MS) armedUntil = now() + AWAY_ARMED_MS;
    }

    document.addEventListener('visibilitychange', function() {
        away();
        if (document.visibilityState === 'visible') read();
    });
    away();
    Promise.resolve(RS.listen('propagation_sync_result', offlineInboxDelivered)).catch(function() {});
    Promise.resolve(RS.listen('ios_client_state', adopt)).then(read, read);

    window.RS = window.RS || {};
    RS.iosClient = {
        state: function() { return state; },
        ready: function() { return state ? Promise.resolve(state) : new Promise(function(resolve) { waiters.push(resolve); }); },
        standalone: standalone,
        gate: gate,
        crossing: crossing,
        warning: warning,
        profilePoints: profilePoints,
        coreOlderNotNow: coreOlderNotNow,
        useOnItsOwn: useOnItsOwn,
        retryStandalone: retryStandalone,
        getNetwork: getNetwork,
        startMove: startMove,
        showMove: showMove,
        hideMove: hideMove,
        adaptNetStatus: adaptNetStatus,
        STORE_URL: STORE_URL
    };
})();
