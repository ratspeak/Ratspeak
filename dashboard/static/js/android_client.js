// Android: what the shell says of where this window's host runs (`android_client.rs`),
// and what Ratspeak without Ratspeak Core offers: the get screens' skip and its warning, and the one
// "Get Ratspeak Core" sheet every crossing opens in standalone. The gate (`host_state.js`) and the
// welcome (`welcome.js`) read it through RS.androidClient.
(function() {
    'use strict';

    if (window.__RATSPEAK_MOBILE__ !== true || window.__RATSPEAK_IOS__ === true) return;

    // Ratspeak Core's Android APK is on its own GitHub releases.
    var RELEASES_URL = 'https://github.com/ratspeak/ratspeak-core/releases/latest';
    var STORE_FAILED = 'Couldn’t open the store. Try again.';
    var CROSS_BODY = 'It keeps Ratspeak connected while it’s closed, adds radios and nearby devices, and backs up your identity. Your messages and contacts are migrated automatically.';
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
                'Can’t make backup files. If you lose this phone, only your recovery phrase restores your identity.'
            ],
            last: 'You can get Ratspeak Core later. Your identity, messages, and contacts are migrated automatically.',
            secondary: 'Use without it'
        },
        existing: {
            title: 'Keep using Ratspeak for now?',
            intro: 'Everything stays on this phone. Until you get Ratspeak Core:',
            points: [
                'Messages arrive while Ratspeak is open. Others wait in your Offline Inbox.',
                'Bluetooth, radios, and local Wi-Fi pause. Internet connections stay up.',
                'Backup files, PINs, and other identities wait for Ratspeak Core.'
            ],
            last: 'When you get it, everything moves to it by itself.',
            secondary: 'Keep using Ratspeak'
        }
    };

    var state = null;
    var waiters = [];
    var sheet = null;

    function esc(text) {
        return typeof escapeHtml === 'function' ? escapeHtml(text) : String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    }

    function mode() { return state && state.mode; }
    function standalone() { return mode() === 'standalone'; }

    function adopt(next) {
        if (!next || typeof next !== 'object' || !next.mode) return;
        var before = JSON.stringify(state);
        state = next;
        waiters.splice(0).forEach(function(resolve) { resolve(state); });
        if (JSON.stringify(state) === before) return;
        RS.standaloneOffers.paintSettings(standalone());
        if (RS.hostState && RS.hostState.refresh) RS.hostState.refresh();
    }

    function read() {
        return Promise.resolve(RS.invoke('android_client_state')).then(adopt, function() {});
    }

    // The store listing for a Play install, Ratspeak Core's releases otherwise (`RatspeakWindowPolicy`).
    function downloadUrl() {
        var bridge = window.RatspeakAndroid;
        try {
            var url = bridge && typeof bridge.networkAppDownloadUrl === 'function' ? String(bridge.networkAppDownloadUrl()) : '';
            if (/^https:\/\//.test(url)) return url;
        } catch (_) {}
        return RELEASES_URL;
    }

    function open(url) {
        return Promise.resolve(RS.openExternalUrl(url)).then(function(opened) {
            if (opened === false) throw new Error('not opened');
        }).catch(function() {
            if (typeof showToast === 'function') showToast(STORE_FAILED, 'toast-error', 4000);
        });
    }

    function getNetwork() { return open(downloadUrl()); }
    function getFromReleases() { return open(RELEASES_URL); }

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
            foot: '<button type="button" class="ui-btn' + (options.secondaryQuiet ? ' ui-btn--quiet' : '') + '" data-android-sheet="secondary">' + esc(options.secondary) + '</button>' +
                '<button type="button" class="ui-btn ui-btn--primary" data-android-sheet="primary">' + esc(options.primary) + '</button>',
            onClose: function(value) {
                if (sheet === handle) sheet = null;
                if (value === 'primary' && onPrimary) onPrimary();
                if (value === 'secondary' && onSecondary) onSecondary();
            }
        });
        handle.foot.querySelector('[data-android-sheet="primary"]').addEventListener('click', function() { handle.close('primary'); });
        handle.foot.querySelector('[data-android-sheet="secondary"]').addEventListener('click', function() { handle.close('secondary'); });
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

    // The get screen's skip: what Ratspeak without Ratspeak Core lacks, Get still first.
    function warning(existing) {
        var copy = WARNINGS[existing ? 'existing' : 'fresh'];
        dialog({
            title: copy.title,
            body: '<p>' + esc(copy.intro) + '</p><ul class="ui-dialog-points">' +
                copy.points.map(function(point) { return '<li>' + esc(point) + '</li>'; }).join('') + '</ul>' +
                '<p>' + esc(copy.last) + '</p>',
            primary: 'Get Ratspeak Core',
            secondary: copy.secondary
        }, getNetwork, chooseStandalone);
    }

    function chooseStandalone() {
        return Promise.resolve(RS.invoke('android_choose_standalone')).then(adopt, function() {
            if (typeof showToast === 'function') showToast('Couldn’t start Ratspeak. Try again.', 'toast-error', 4000);
        });
    }

    // Ratspeak Core's start again (a-space, the move's failure), or the own host's.
    function retry() {
        var asked = standalone() ? RS.invoke('android_standalone_retry') : RS.invoke('android_core_retry');
        return Promise.resolve(asked).then(adopt, function() {});
    }

    // The gate's key for Android's mode, ahead of the host's own state; null when that shows.
    function gate(payload) {
        if (!state) return null;
        var blocked = payload && typeof payload === 'object' ? payload.blocked : null;
        var failure = payload && payload.failure;
        switch (mode()) {
            case 'get': return state.existing ? 'android_update' : 'android_new';
            case 'missing': return 'android_missing';
            // Installed, its agreement not yet accepted: Ratspeak Core never runs for Ratspeak until then.
            case 'setup': return state.outdated ? 'android_update_core' : 'android_setup';
            case 'standalone':
                if (blocked === 'adopt_failed') {
                    return state.failure && state.failure.reason === 'no_space' ? 'standalone_space' : 'standalone_adopt_failed';
                }
                return null;
            case 'client':
                if (state.profile !== 'holding' || !state.installed) return null;
                // Ratspeak Core is taking the profile (a-moving), or says why it can't.
                if (blocked === 'adopt_failed') return failure && failure.reason === 'no_space' ? 'android_space' : 'android_move_failed';
                if (blocked === 'storage' || blocked === 'handover') return 'android_move_failed';
                if (blocked === 'moving') return 'android_moving';
                if (blocked) return null;
                return 'android_moving';
        }
        return null;
    }

    // The move's three steps, as far as the host has come: Ratspeak Core copies while it is not yet
    // up, checks while its host starts on the copy, then removes this copy once it serves.
    var MOVING_LABELS = ['Copy messages, identities, and media', 'Check them in Ratspeak Core', 'Remove Ratspeak’s old copy'];
    function movingSteps(hostState) {
        var bytes = state && typeof state.bytes === 'number' ? state.bytes : 0;
        var at = hostState === 'ready' ? 2 : hostState === 'starting' || hostState === 'switching' ? 1 : 0;
        return MOVING_LABELS.map(function(label, index) {
            return { label: label, state: index < at ? 'done' : index === at ? 'running' : 'pending', meta: index === 0 && bytes ? bytes : '' };
        });
    }

    // Quick controls and the panel's hand-off say what standalone has.
    function adaptNetStatus(root, model) {
        if (standalone()) RS.standaloneOffers.adaptNetStatus(root, model);
    }

    document.addEventListener('click', function(event) {
        var target = event.target && event.target.closest ? event.target.closest('[data-get-network]') : null;
        if (!target) return;
        event.preventDefault();
        getNetwork();
    });

    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible') read();
    });
    Promise.resolve(RS.listen('android_client_state', adopt)).then(read, read);

    window.RS = window.RS || {};
    RS.androidClient = {
        state: function() { return state; },
        ready: function() { return state ? Promise.resolve(state) : new Promise(function(resolve) { waiters.push(resolve); }); },
        standalone: standalone,
        gate: gate,
        crossing: crossing,
        warning: warning,
        retry: retry,
        getNetwork: getNetwork,
        getFromReleases: getFromReleases,
        adaptNetStatus: adaptNetStatus,
        // A Play install's primary link is the store; the releases are offered beside it.
        fromStore: function() { return downloadUrl() !== RELEASES_URL; },
        movingSteps: movingSteps
    };
})();
