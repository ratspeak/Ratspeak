// The messenger is usable only while Ratspeak Core is ready. Every other
// host state covers the window; recovering to ready re-runs the app bootstrap.
(function() {
    'use strict';

    var GATE_STATES = {
        absent: {
            title: "Ratspeak Core isn't running",
            detail: 'Ratspeak sends and receives messages through it.',
            action: true
        },
        connecting: {
            title: 'Connecting to Ratspeak Core…',
            busy: true
        },
        starting: {
            title: 'Starting Ratspeak Core…',
            busy: true
        },
        // Ratspeak started it quietly; it may ask the Mac's permission first.
        network_starting: {
            title: 'Starting Ratspeak Core…',
            busy: true
        },
        // Desktop: Ratspeak Core is its own download, and not on this computer yet.
        network_missing: {
            title: 'Ratspeak needs Ratspeak Core',
            detail: 'Ratspeak Core runs your network and keeps your identity and messages. Install it, then come back here.',
            getNetwork: true
        },
        // The same, on a computer that has Ratspeak 1.x data for Ratspeak Core to take over.
        network_missing_upgrade: {
            title: 'Ratspeak now uses Ratspeak Core',
            detail: 'Install Ratspeak Core to keep messaging. Your messages, contacts, and identities are migrated automatically.',
            getNetwork: true
        },
        // Installed, its own agreement not yet accepted: no host of Core's runs until then, so
        // Ratspeak opened Core's window on it (once) and waits.
        network_core_setup: {
            title: 'Finish setting up Ratspeak Core',
            detail: 'Agree to its terms in Ratspeak Core, and Ratspeak picks up from there.',
            action: true
        },
        // iOS: Ratspeak Core deleted after it was here.
        network_get: {
            title: 'Ratspeak now uses Ratspeak Core',
            detail: 'Install Ratspeak Core to send and receive messages.',
            getNetwork: true
        },
        // Android (`android_client.js`): a-update, with the skip to Ratspeak's own host.
        android_update: {
            title: 'Ratspeak now uses Ratspeak Core',
            detail: 'Install Ratspeak Core to keep messaging. Your messages, contacts, and identities are migrated automatically.',
            getNetwork: true,
            sideload: true,
            skip: 'Keep using Ratspeak'
        },
        // a-new: nothing here yet.
        android_new: {
            title: 'Get Ratspeak Core to start',
            detail: 'Ratspeak Core runs your network and keeps your identity. Install it, then come back here.',
            getNetwork: true,
            sideload: true,
            skip: 'Use Ratspeak without it'
        },
        // Ratspeak Core is installed but its own agreement is not accepted: it never runs for
        // Ratspeak until then, and Ratspeak's own host keeps serving underneath if it was in use.
        android_setup: {
            title: 'Open Ratspeak Core to finish setting it up',
            detail: 'Ratspeak continues once it’s set up.',
            action: true
        },
        // Ratspeak Core before 1.0.1 would lose part of the move: the profile waits here for its update.
        android_update_core: {
            title: 'Update Ratspeak Core first',
            detail: 'Your messages, contacts, and identities stay in Ratspeak until Ratspeak Core is up to date.',
            updateNetwork: true
        },
        // a-moving: Ratspeak Core takes the profile by itself on its first start.
        android_moving: {
            title: 'Moving your data to Ratspeak Core',
            detail: 'This happens once. It can take a minute with a lot of photos.',
            steps: true
        },
        // a-space: the move needs room first; nothing left Ratspeak.
        android_space: {
            title: 'Not enough space to move your data',
            detail: 'Ratspeak Core needs more free space on this phone. Free up space, then try again. Your data stays in Ratspeak until then.',
            retry: true
        },
        android_move_failed: {
            title: 'Ratspeak Core couldn’t move your data',
            detail: 'Nothing changed, and your data stays in Ratspeak. Try again, or open Ratspeak Core to see why.',
            retry: true,
            action: true
        },
        // Ratspeak Core took the profile and was removed: its data is in Ratspeak Core's keeping.
        android_missing: {
            title: 'Get Ratspeak Core again',
            detail: 'Your identities, messages, and contacts moved to Ratspeak Core. If you kept its data when you removed it, they come back when you reinstall it.',
            getNetwork: true,
            sideload: true
        },
        network_move: {
            title: 'Open Ratspeak Core to finish moving your data',
            detail: 'Your messages, contacts, and identities move to it once, then Ratspeak picks up where you left off.',
            action: true
        },
        // iOS: Ratspeak is a client of the host in Ratspeak Core's tunnel, which only that app can start.
        network_setup: {
            title: 'Finish setting up Ratspeak Core',
            detail: 'Open it and turn it on. Ratspeak continues once it’s on.',
            action: true
        },
        network_vpn: {
            title: 'Ratspeak Core is off',
            detail: 'iOS needs to add its VPN before it can connect. Open Ratspeak Core and turn it on.',
            action: true
        },
        network_off: {
            title: 'Ratspeak Core is off',
            detail: 'Turn it on in Ratspeak Core to send and receive messages.',
            action: true
        },
        // iOS gives one VPN at a time: another app's took the slot.
        network_vpn_taken: {
            title: 'Another VPN is on',
            detail: 'Turning on Ratspeak Core turns it off. Open Ratspeak Core to turn it on.',
            action: true
        },
        network_failed: {
            title: 'Ratspeak Core couldn’t start',
            detail: 'Open it to see why and try again.',
            action: true
        },
        // Ratspeak Core deleted: its data stays in the group, and Ratspeak can run on it meanwhile.
        network_removed: {
            title: 'Ratspeak Core was deleted',
            detail: 'Your messages and identities are still on this iPhone. Get Ratspeak Core again, or use Ratspeak on its own for now.',
            getNetwork: true,
            skip: 'Use Ratspeak on its own'
        },
        // Deleted with Ratspeak's data handed over and not yet taken.
        network_removed_staged: {
            title: 'Get Ratspeak Core again',
            detail: 'Your identities, messages, and contacts are still on this iPhone. They come back when you reinstall it.',
            getNetwork: true
        },
        // i-restored: the data came back with the backup; the VPN does not.
        network_restored: {
            title: 'Turn on Ratspeak Core',
            detail: 'This iPhone was set up from a backup. Open Ratspeak Core and allow its VPN once, and your messages come back.',
            action: true
        },
        // Encrypted, and this device has no key for it, as after a restored backup: Ratspeak Core opens it.
        network_key_lost: {
            title: 'Your data is locked',
            detail: 'Open Ratspeak Core and enter your recovery phrase. Ratspeak continues once it’s open.',
            action: true
        },
        // The passcode, once since the device started, opens Ratspeak Core and Ratspeak together.
        network_passcode: {
            title: 'Ratspeak is locked',
            detail: 'Open Ratspeak Core and enter your passcode. Messages arrive once you do.',
            action: true
        },
        network_keystore: {
            title: 'Ratspeak Core couldn’t open your data',
            detail: 'Nothing was changed. Open Ratspeak Core to try again.',
            action: true
        },
        network_adopt_failed: {
            title: 'Ratspeak Core couldn’t update your data',
            detail: 'Your data wasn’t changed. Open Ratspeak Core to see why and try again.',
            action: true
        },
        // i-core-older: read before anything is staged; Ratspeak keeps working until the update.
        ios_core_older: {
            title: 'Update Ratspeak Core first',
            detail: 'This Ratspeak is newer than your Ratspeak Core. Update it, then move your data. Until then, Ratspeak keeps working here.',
            updateNetwork: true,
            skip: 'Not now'
        },
        // Staged, and the Ratspeak Core here said it is too old to take it.
        ios_core_older_staged: {
            title: 'Update Ratspeak Core first',
            detail: 'This Ratspeak is newer than your Ratspeak Core. Update it to finish moving your data.',
            updateNetwork: true
        },
        // iOS without Ratspeak Core: Ratspeak's own host, in this app.
        standalone_starting: {
            title: 'Starting Ratspeak…',
            busy: true
        },
        standalone_storage: {
            title: 'Ratspeak couldn’t start',
            detail: 'It couldn’t open your data. Free up some space, then try again.'
        },
        standalone_newer: {
            title: 'Ratspeak needs an update',
            detail: 'Your data was saved by a newer version of Ratspeak.',
            update: true
        },
        standalone_failed: {
            title: 'Ratspeak couldn’t start',
            detail: 'Close Ratspeak and open it again.'
        },
        // The same with Ratspeak's own host, so its ways back in are here (`locked_data.js`).
        standalone_key_lost: { copy: 'lockedCopy', recover: true },
        standalone_keystore: { copy: 'keystoreCopy', retry: true },
        // Drawn by the lock itself (`app_lock.js`); this is its fallback.
        standalone_passcode: { title: 'Ratspeak is locked', busy: true },
        // Android without Ratspeak Core: the one-time update of 1.1's data did not finish.
        standalone_space: {
            title: 'Not enough space to update your data',
            detail: 'Ratspeak needs more free space on this phone. Free up space, then try again. Your data wasn’t changed.',
            retry: true
        },
        standalone_adopt_failed: {
            title: 'Your data wasn’t changed',
            detail: 'Ratspeak couldn’t finish updating it, so everything is as it was. Try again.',
            retry: true
        },
        // Drawn by the welcome (the get screen, the move) and the move's card; these are fallbacks.
        ios_get: { title: 'Get Ratspeak Core first', busy: true },
        ios_move: { title: 'Move to Ratspeak Core', busy: true },
        ios_moving: { title: 'Moving to Ratspeak Core', busy: true },
        ios_move_failed: { title: 'The move couldn’t finish' },
        blocked_storage: {
            title: "Ratspeak Core couldn't start",
            detail: "It couldn't open your data. Free up some space, then try again.",
            action: true
        },
        blocked_incomplete: {
            title: 'Ratspeak Core is incomplete',
            detail: 'Part of the app is missing. Reinstall Ratspeak to continue.',
            download: true
        },
        // The apps cannot talk; the host names which one an update fixes.
        update_network: {
            title: 'Ratspeak Core needs an update',
            detail: 'This version of Ratspeak needs a newer Ratspeak Core. Open it to update.',
            action: true
        },
        update_app: {
            title: 'Ratspeak needs an update',
            detail: 'Ratspeak Core is newer than this version of Ratspeak.',
            update: true
        },
        update_both: {
            title: 'Ratspeak and Ratspeak Core need updates',
            detail: 'Update both to their latest versions.',
            action: true,
            update: true
        },
        // Ratspeak 1.1, which runs the network itself, still has the data; Ratspeak Core carries on once it quits.
        profile_in_use: {
            title: 'Ratspeak 1.1 is still open',
            detail: 'Quit it to continue. It may still be running in the tray: choose Quit Ratspeak from its icon.',
            busy: true,
            quitOld: true
        },
        // The one-time update of 1.1's data, shown only once it takes over a second.
        encrypting: {
            title: 'Encrypting your data',
            detail: 'This happens once and takes a moment.',
            busy: true
        },
        adopting: {
            title: 'Updating your data',
            detail: 'This happens once and takes a moment.',
            steps: true
        },
        adopt_failed: {
            title: 'Your data wasn’t changed',
            detail: 'Ratspeak couldn’t finish updating it, so everything is as it was, and Ratspeak 1.1 can still open it.',
            action: true
        },
        newer_database: {
            title: 'Ratspeak Core needs an update',
            detail: 'Your data was saved by a newer Ratspeak Core. Open it to update.',
            action: true
        },
        switching: {
            title: 'Switching identity…',
            busy: true
        },
        // Ratspeak's welcome takes this over; this is its fallback.
        identity_needed: {
            title: 'Set up Ratspeak Core',
            detail: 'Create or restore your identity there to start messaging.',
            action: true
        }
    };
    var DOWNLOAD_URL = 'https://ratspeak.org/download.html';
    if (window.RS && RS.isWeb && RS.isWeb()) {
        GATE_STATES.absent = {title:'The host is unavailable', detail:'Reconnect to its network. This page will reconnect automatically.'};
        GATE_STATES.connecting = {title:'Reconnecting to the host…', busy:true};
    }
    var MAC_PROMPT_HINT = 'If your Mac asks whether to open Ratspeak Core, choose Open.';
    var HOST_STATES = ['absent', 'connecting', 'starting', 'version_mismatch', 'switching'];
    var ATTACHED = ['ready', 'starting', 'switching', 'version_mismatch'];
    // Android's own screens (`android_client.js`); the get screens come before any host state.
    var ANDROID_GATES = ['android_update', 'android_new', 'android_setup', 'android_update_core', 'android_moving', 'android_space',
        'android_move_failed', 'android_missing', 'standalone_space', 'standalone_adopt_failed'];
    // Before any host state; android_setup even over Ratspeak's own host, which keeps serving under it.
    var ANDROID_FIRST = ['android_update', 'android_new', 'android_setup', 'android_update_core', 'android_missing'];
    // a-moving holds through Ratspeak Core's start, and once shown stays long enough to read.
    var MOVING_SHOWN_MS = 1500;
    var movingSince = 0;
    // What iOS says while no host answers, from the shell's reading of the tunnel (`ratspeak_shell::ios_group`).
    var IOS_BLOCKS = {
        not_set_up: 'network_setup',
        not_added: 'network_vpn',
        stopped: 'network_off',
        superseded: 'network_vpn_taken',
        starting: 'starting',
        storage: 'blocked_storage',
        newer_database: 'newer_database',
        failed: 'network_failed',
        profile_in_use: 'network_failed',
        removed: 'network_removed',
        restored: 'network_restored',
        adopt_failed: 'network_adopt_failed',
        key_lost: 'network_key_lost',
        passcode_needed: 'network_passcode',
        keystore_unavailable: 'network_keystore',
        legacy_profile: 'network_failed',
        // Deleted after it was here, its data with it: Ratspeak stays its client (decision 2a).
        not_installed: 'network_get'
    };
    // Ratspeak's own host, as `ios_standalone.rs` reports it.
    var STANDALONE_BLOCKS = {
        starting: 'standalone_starting',
        storage: 'standalone_storage',
        newer_database: 'standalone_newer',
        failed: 'standalone_failed',
        adopt_failed: 'standalone_adopt_failed',
        key_lost: 'standalone_key_lost',
        passcode_needed: 'standalone_passcode',
        keystore_unavailable: 'standalone_keystore',
        legacy_profile: 'standalone_failed'
    };
    // The iOS mode's own steps, ahead of any host state (`ios_client.js`); the welcome draws the first four.
    var IOS_WELCOME_STEPS = ['ios_get', 'ios_move', 'ios_moving', 'ios_move_failed'];
    var IOS_STEPS = IOS_WELCOME_STEPS.concat(['ios_core_older', 'ios_core_older_staged', 'network_removed_staged']);
    var IOS_GATES = Object.keys(IOS_BLOCKS).map(function(key) { return IOS_BLOCKS[key]; })
        .concat(['connecting', 'network_move'], IOS_STEPS);

    var gate = document.getElementById('host-gate');
    var titleEl = document.getElementById('host-gate-title');
    var detailEl = document.getElementById('host-gate-detail');
    var spinner = document.getElementById('host-gate-spinner');
    var stepsEl = document.getElementById('host-gate-steps');
    var action = document.getElementById('host-gate-action');
    var updateButton = document.getElementById('host-gate-update');
    var retryButton = document.getElementById('host-gate-retry');
    var skipButton = document.getElementById('host-gate-skip');
    var sideloadButton = document.getElementById('host-gate-sideload');
    var phraseButton = document.getElementById('host-gate-phrase');
    var backupButton = document.getElementById('host-gate-backup');
    var startOverButton = document.getElementById('host-gate-start-over');
    var recoverButtons = [phraseButton, backupButton, startOverButton];
    var status = document.getElementById('host-gate-status');
    var UPDATES = ['network', 'app', 'both'];
    var BLOCKS = ['profile_in_use', 'newer_database', 'adopting', 'adopt_failed'];
    var ADOPT_STAGES = ['copy', 'update', 'check'];
    var ADOPT_STEPS = ['Save a copy of your 1.1 data', 'Update messages and contacts', 'Check everything'];
    var ADOPTING_SHOWN_AFTER_MS = 1000;
    var adoptingSince = 0;
    // Android reports why its service cannot serve; never a quiet start on these.
    var SERVICE_BLOCKS = {
        storage: 'blocked_storage',
        incomplete: 'blocked_incomplete',
        key_lost: 'network_key_lost',
        passcode_needed: 'network_passcode',
        keystore_unavailable: 'network_keystore'
    };
    // Gates that offer Continue anyway when the shell's probe passed (`offline_possible`).
    var OFFLINE_GATES = ['absent', 'network_off', 'network_vpn', 'network_vpn_taken', 'network_failed',
        'blocked_storage', 'blocked_incomplete', 'newer_database'];
    // Continue anyway was chosen; the gate stays a calm wait until the offline host serves.
    var continuing = false;
    // The quiet start's progress, from this window's own shell.
    var autostartPhase = 'idle';
    var autostartUpgrade = false;
    var lastPayload = null;
    var macHintTimer = null;

    // null until the host first reports; boot loads already cover that case.
    var current = null;
    // The identity this window last showed while ready.
    var shownIdentity = null;
    var readyWaiters = [];
    // Reads a window takes from its host: again on each arrival, since a page can load before its link attaches.
    var readyFollowers = [];
    var eventSeen = false;
    var restoreFocus = null;
    var inertTargets = [];

    function androidBridge(method) {
        var bridge = window.RatspeakAndroid;
        return bridge && typeof bridge[method] === 'function' ? bridge : null;
    }

    function androidClient() {
        return window.RS && RS.androidClient ? RS.androidClient : null;
    }

    function androidStandalone() {
        var client = androidClient();
        return !!(client && client.standalone());
    }

    // Android's link to Ratspeak Core (`RatspeakWindowPolicy`); desktop uses the download page.
    function networkDownloadUrl() {
        var bridge = androidBridge('networkAppDownloadUrl');
        try {
            var url = bridge ? String(bridge.networkAppDownloadUrl()) : '';
            if (/^https:\/\//.test(url)) return url;
        } catch (_) {}
        return DOWNLOAD_URL;
    }

    // Every host that does not answer maps to a reason or to connecting; iOS never says "isn't running".
    function iosNetworkGate(payload) {
        if (window.__RATSPEAK_IOS__ !== true) return null;
        var blocked = payload && typeof payload === 'object' ? payload.blocked : null;
        if (iosStandalone()) {
            var failure = payload && payload.failure;
            if (blocked === 'adopt_failed' && failure && failure.reason === 'no_space') return 'standalone_space';
            return Object.prototype.hasOwnProperty.call(STANDALONE_BLOCKS, blocked) ? STANDALONE_BLOCKS[blocked] : 'standalone_starting';
        }
        return Object.prototype.hasOwnProperty.call(IOS_BLOCKS, blocked) ? IOS_BLOCKS[blocked] : 'connecting';
    }

    function iosClient() {
        return window.__RATSPEAK_IOS__ === true && window.RS && RS.iosClient ? RS.iosClient : null;
    }

    function iosStandalone() {
        var client = iosClient();
        return !!(client && client.standalone());
    }

    function presentation(payload) {
        var key = gateFor(payload);
        if (OFFLINE_GATES.indexOf(key) !== -1 && payload && payload.offline_possible === true &&
                (continuing || payload.core_off_continue === true)) return 'connecting';
        return key;
    }

    function offerOffline(key) {
        return OFFLINE_GATES.indexOf(key) !== -1 && !!lastPayload && lastPayload.offline_possible === true;
    }

    function gateFor(payload) {
        var state = payload && typeof payload === 'object' ? payload.state : null;
        // The get screen and the move come before every host state.
        var step = iosClient() ? iosClient().gate() : null;
        if (step) return step;
        // Until Android's mode is known, nothing but a calm wait: no host state flashes first.
        if (androidClient() && !androidClient().state()) return 'connecting';
        var android = androidClient() ? androidClient().gate(payload) : null;
        if (android && ANDROID_FIRST.indexOf(android) !== -1) return android;
        var moving = androidMoving(android, state);
        if (moving) return moving;
        if (ATTACHED.indexOf(state) === -1) {
            var ios = iosNetworkGate(payload);
            if (ios) return ios;
            if (android) return android;
            // Stopped in Ratspeak Core, or by Ratspeak's Shut down: it is off, as on iOS.
            if (androidClient() && !androidStandalone() && payload && payload.blocked === 'stopped') return 'network_off';
            // Ratspeak's own host on Android says why it doesn't serve, as iOS standalone's does.
            if (androidStandalone()) {
                var blocked = payload && typeof payload === 'object' ? payload.blocked : null;
                return Object.prototype.hasOwnProperty.call(STANDALONE_BLOCKS, blocked) ? STANDALONE_BLOCKS[blocked] : 'standalone_starting';
            }
        }
        if (state === 'ready') {
            // A ready host without an active, unlocked identity still needs the
            // network app's onboarding; the messenger never creates one.
            var identity = payload.identity;
            if (identity && typeof identity === 'object' && identity.locked !== true && !identity.active) {
                return 'identity_needed';
            }
            return 'ready';
        }
        if (state === 'version_mismatch') {
            return 'update_' + (UPDATES.indexOf(payload.update) !== -1 ? payload.update : 'both');
        }
        if (payload && payload.blocked === 'adopting') {
            // A quick update stays "Starting…".
            if (!adoptingSince) {
                adoptingSince = Date.now();
                setTimeout(function() { if (lastPayload) apply(lastPayload); }, ADOPTING_SHOWN_AFTER_MS);
            }
            if (Date.now() - adoptingSince < ADOPTING_SHOWN_AFTER_MS) return 'starting';
            return payload.adopting && payload.adopting.stage === 'encrypt' ? 'encrypting' : 'adopting';
        }
        adoptingSince = 0;
        if (BLOCKS.indexOf(payload && payload.blocked) !== -1) return payload.blocked;
        if (payload && Object.prototype.hasOwnProperty.call(SERVICE_BLOCKS, payload.blocked)) {
            return SERVICE_BLOCKS[payload.blocked];
        }
        if (state === 'absent') {
            // Ratspeak Core turned off on this computer (`.ratspeak-host.off`): it stays off.
            // The shell says so itself (`blocked: stopped`) before the quiet start looks.
            if (autostartPhase === 'off' || (payload && payload.blocked === 'stopped')) return 'network_off';
            if (autostartPhase === 'launching') return 'network_starting';
            if (autostartPhase === 'setup') return 'network_core_setup';
            if (autostartPhase === 'not_installed') return autostartUpgrade ? 'network_missing_upgrade' : 'network_missing';
        }
        // Unknown future states stay calm and non-actionable.
        return HOST_STATES.indexOf(state) !== -1 ? state : 'connecting';
    }

    // a-moving for as long as the move is under way (Ratspeak Core copying, then starting on the copy),
    // never giving way to "Starting Ratspeak Core…" between, and at least MOVING_SHOWN_MS once shown.
    function androidMoving(android, state) {
        if (android === 'android_moving' && state !== 'ready') {
            if (!movingSince) {
                movingSince = Date.now();
                setTimeout(function() { if (lastPayload) apply(lastPayload); }, MOVING_SHOWN_MS);
            }
            return 'android_moving';
        }
        if (movingSince && state === 'ready' && Date.now() - movingSince < MOVING_SHOWN_MS) return 'android_moving';
        movingSince = 0;
        return null;
    }

    function gated() {
        return document.body.classList.contains('host-gated');
    }

    // The network data move's card covers the gate while it runs (migration.js).
    function inGate(element) {
        var move = document.getElementById('migration-screen');
        return gate.contains(element) || !!(move && move.contains(element));
    }

    function welcomeActive() {
        return !!(window.RS && RS.welcome && RS.welcome.active());
    }

    // The welcome's root is in the page but its script has not run yet.
    function welcomePending() {
        return !(window.RS && RS.welcome) && !!document.getElementById('host-gate-welcome');
    }

    function focusables() {
        var controls = welcomeActive() ? RS.welcome.focusables() : [retryButton, action, updateButton].concat(recoverButtons, [skipButton, sideloadButton]);
        if (RS.isWeb && RS.isWeb()) controls = controls.concat(Array.from(document.querySelectorAll('#rs-web-bar button')));
        return controls.filter(function(control) { return control && !control.hidden && !control.disabled; });
    }

    function focusGate() {
        var target = focusables()[0] || gate;
        try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
    }

    function sizeText(bytes) {
        var mb = Math.max(1, Math.ceil(bytes / (1024 * 1024)));
        return mb >= 1024 ? (Math.round(mb / 102.4) / 10) + ' GB' : mb + ' MB';
    }

    // The update's three steps, done up to the host's current stage.
    function adoptionSteps(adopting) {
        var at = ADOPT_STAGES.indexOf(adopting && adopting.stage);
        if (at < 0) at = 0;
        var bytes = adopting && typeof adopting.bytes === 'number' ? adopting.bytes : 0;
        return ADOPT_STEPS.map(function(label, index) {
            return {
                label: label,
                state: index < at ? 'done' : index === at ? 'running' : 'pending',
                meta: index === 0 && index < at && bytes ? sizeText(bytes) : ''
            };
        });
    }

    function renderSteps(steps) {
        if (!stepsEl) return;
        stepsEl.hidden = !steps;
        if (!steps) {
            stepsEl.textContent = '';
            return;
        }
        stepsEl.replaceChildren();
        steps.forEach(function(step) {
            var item = document.createElement('li');
            // The running step is the stylesheet's active one.
            item.className = 'progress-step' + (step.state === 'running' ? ' is-active' : step.state !== 'pending' ? ' is-' + step.state : '');
            var dot = document.createElement('span');
            dot.className = 'progress-step-dot';
            dot.setAttribute('aria-hidden', 'true');
            var label = document.createElement('span');
            label.className = 'progress-step-label';
            label.textContent = step.label;
            var meta = document.createElement('span');
            meta.className = 'progress-step-meta';
            meta.textContent = step.meta;
            item.appendChild(dot);
            item.appendChild(label);
            item.appendChild(meta);
            stepsEl.appendChild(item);
        });
    }

    function render(key) {
        var spec = GATE_STATES[key];
        if (spec.copy) {
            var copy = RS.lockedData[spec.copy]('Ratspeak');
            spec = Object.assign({}, spec, { title: copy.title, detail: copy.body });
        }
        var detail = spec.detail || '';
        var failure = lastPayload && lastPayload.failure;
        if (key === 'adopt_failed' && failure && failure.reason === 'no_space' && failure.short_by > 0) {
            detail = 'Free up ' + sizeText(failure.short_by) + ', then try again.';
        }
        // a-space names what Ratspeak Core needs; Ratspeak's own host, what it does.
        if (key === 'android_space' && failure && failure.short_by > 0) {
            detail = 'Ratspeak Core needs ' + sizeText(failure.short_by) + ' more free on this phone. Free up space, then try again. Your data stays in Ratspeak until then.';
        }
        var ownFailure = androidClient() && androidClient().state() && androidClient().state().failure ||
            (iosStandalone() && failure);
        if (key === 'standalone_space' && ownFailure && ownFailure.short_by > 0) {
            detail = 'Free up ' + sizeText(ownFailure.short_by) + ' on this phone, then try again. Your data wasn’t changed.';
        }
        // With its window closed 1.1 keeps running from its menu bar or tray icon.
        if (key === 'profile_in_use' && lastPayload && lastPayload.can_quit_old) {
            detail = 'Quit it to continue. It may still be running in the menu bar.';
        }
        if (key === 'android_setup' && androidClient() && androidClient().state() && androidClient().state().existing) {
            detail = 'Ratspeak continues once it’s set up, and your messages, contacts, and identities are migrated automatically.';
        }
        var steps = null;
        if (spec.steps && key === 'android_moving') {
            steps = androidClient().movingSteps(lastPayload && lastPayload.state).map(function(step) {
                return { label: step.label, state: step.state, meta: typeof step.meta === 'number' ? sizeText(step.meta) : step.meta };
            });
        } else if (spec.steps) {
            steps = adoptionSteps(lastPayload && lastPayload.adopting);
        }
        renderSteps(steps);
        if (macHintTimer) {
            clearTimeout(macHintTimer);
            macHintTimer = null;
        }
        if (key === 'network_starting' && /Mac OS X|Macintosh/.test(navigator.userAgent || '')) {
            macHintTimer = setTimeout(function() {
                macHintTimer = null;
                if (current !== 'network_starting') return;
                detailEl.textContent = MAC_PROMPT_HINT;
                detailEl.hidden = false;
                status.textContent = spec.title + ' ' + MAC_PROMPT_HINT;
            }, 4000);
        }
        gate.dataset.state = key;
        gate.setAttribute('aria-busy', spec.busy ? 'true' : 'false');
        titleEl.textContent = spec.title;
        detailEl.textContent = detail;
        detailEl.hidden = !detail;
        spinner.hidden = !spec.busy;
        action.hidden = !spec.action;
        // Off on a computer or an Android phone: Ratspeak turns it on. iOS: only Ratspeak Core starts its VPN.
        var turnOn = key === 'network_off' && window.__RATSPEAK_IOS__ !== true;
        action.textContent = turnOn ? 'Turn on' : 'Open Ratspeak Core';
        if (turnOn) {
            action.removeAttribute('data-open-network-app');
            action.setAttribute('data-core-turn-on', '');
        } else {
            action.setAttribute('data-open-network-app', '');
            action.removeAttribute('data-core-turn-on');
        }
        if (retryButton) retryButton.hidden = !spec.retry;
        recoverButtons.forEach(function(button) { if (button) button.hidden = !spec.recover; });
        // Try again is the first step; Open Ratspeak Core beside it is the second.
        action.classList.toggle('ui-btn--primary', !spec.retry);
        if (skipButton) {
            var offline = offerOffline(key);
            skipButton.hidden = !spec.skip && !offline;
            skipButton.dataset.offline = offline ? 'true' : '';
            if (offline) {
                skipButton.innerHTML = '<span>Continue anyway</span>' + (RS.kit && RS.kit.icon ? RS.kit.icon('chevron-right') : '');
            } else {
                skipButton.textContent = spec.skip || '';
            }
        }
        if (sideloadButton) {
            sideloadButton.hidden = !(spec.sideload && androidClient() && androidClient().fromStore());
        }
        if (updateButton) {
            var quitOld = !!(spec.quitOld && lastPayload && lastPayload.can_quit_old === true);
            // The App Store updates Ratspeak on iPhone and iPad, so no link there to a download of it.
            var ownLink = window.__RATSPEAK_IOS__ !== true && !!(spec.update || spec.download);
            var offersLink = ownLink || !!(spec.getNetwork || spec.updateNetwork) || quitOld;
            updateButton.hidden = !offersLink;
            updateButton.textContent = quitOld ? 'Quit Ratspeak 1.1'
                : spec.getNetwork ? 'Get Ratspeak Core'
                : spec.updateNetwork ? 'Update Ratspeak Core'
                : spec.download ? 'Get Ratspeak' : 'Get the update';
            updateButton.dataset.url = quitOld ? '' : spec.getNetwork || spec.updateNetwork ? networkDownloadUrl()
                : spec.download ? DOWNLOAD_URL : '';
            updateButton.dataset.quitOld = quitOld ? 'true' : '';
            // The first offered step is the primary one.
            updateButton.classList.toggle('ui-btn--primary', offersLink && !spec.action);
        }
        status.textContent = detail ? spec.title + ' ' + detail : spec.title;
    }

    // inert keeps assistive technology and the tab order out of the app while
    // the gate is up; sheets appended later are caught on the next state.
    // aria-modal is dropped while hidden so modal-aware deferrals (shared
    // links, text shares) do not treat the idle gate as an open dialog.
    function engage() {
        if (!gated()) {
            restoreFocus = document.activeElement;
            document.body.classList.add('host-gated');
        }
        gate.setAttribute('aria-modal', RS.isWeb && RS.isWeb() ? 'false' : 'true');
        Array.prototype.forEach.call(document.body.children, function(element) {
            if (element === gate || element.id === 'app-lock' || element.id === 'toast-container' || element.id === 'rs-web-bar' || element.tagName === 'SCRIPT' || element.inert) return;
            element.inert = true;
            inertTargets.push(element);
        });
        // Also covers the action being hidden while it holds focus.
        // The welcome keeps focus on its step title, so screen readers read it first.
        var active = document.activeElement;
        if (!(RS.appLock && RS.appLock.shown()) && active !== gate && focusables().indexOf(active) === -1 &&
                !(welcomeActive() && gate.contains(active))) focusGate();
    }

    function release() {
        if (!gated()) return;
        document.body.classList.remove('host-gated');
        gate.removeAttribute('aria-modal');
        inertTargets.forEach(function(element) { element.inert = false; });
        inertTargets = [];
        var previous = restoreFocus;
        restoreFocus = null;
        if (gate.contains(document.activeElement)) document.activeElement.blur();
        if (previous && previous !== document.body && previous.isConnected &&
                window.RS && RS.ui && typeof RS.ui.focusAfterUpdate === 'function') {
            RS.ui.focusAfterUpdate(previous);
        }
    }

    function resync() {
        if (typeof _rsBootstrapOnLoad === 'function') _rsBootstrapOnLoad();
        if (typeof _fireViewLifecycle === 'function' && typeof currentView !== 'undefined') {
            _fireViewLifecycle(currentView);
        }
        // A new host connection starts invisible; report what the user sees.
        if (typeof _postLifecycleForeground === 'function' && typeof _currentLifecycleForeground === 'function') {
            _postLifecycleForeground(_currentLifecycleForeground(), { source: 'host_ready', persisted: false });
        }
    }

    function settleReady(previous) {
        readyWaiters.splice(0).forEach(function(resolve) { resolve(); });
        if (previous === 'ready') return;
        readyFollowers.forEach(function(follow) {
            try { follow(); } catch (_) {}
        });
    }

    function apply(payload) {
        lastPayload = payload;
        if (payload && payload.state === 'ready') continuing = false;
        var key = presentation(payload);
        if (window.RS && RS.coreOff) RS.coreOff.follow(payload, key);
        if (key === 'standalone_passcode') {
            RS.appLock.showRestart(function() {
                RS.invoke('host_state').then(apply, function() {});
            });
        } else if (key !== 'standalone_starting' && window.RS && RS.appLock) RS.appLock.clear('restart');
        var previous = current;
        current = key;
        var client = iosClient();
        if (IOS_STEPS.indexOf(key) !== -1) {
            if (key === 'ios_moving' || key === 'ios_move_failed') client.showMove(key === 'ios_move_failed');
            else client.hideMove();
            if (IOS_WELCOME_STEPS.indexOf(key) !== -1 && RS.welcome && RS.welcome.ios) {
                RS.welcome.ios(key === 'ios_get' ? 'get' : 'move', client.state());
            } else {
                if (RS.welcome && RS.welcome.leaveIos) RS.welcome.leaveIos();
                render(key);
            }
            engage();
            return;
        }
        if (client) client.hideMove();
        // The get screen or the move gave way to the host's own state.
        if (client && RS.welcome && RS.welcome.leaveIos) RS.welcome.leaveIos();
        // This app's agreement holds the gate at the first ready; the app loads behind it, inert.
        // A ready host met before the welcome's script ran waits for it.
        if (key === 'ready' && !welcomeActive() && (welcomePending() || (RS.welcome && RS.welcome.agreementDue))) {
            var due = welcomePending() ? 'loading' : RS.welcome.agreementDue();
            if (due === 'loading') {
                current = previous;
                render('connecting');
                engage();
                return;
            }
            if (due) RS.welcome.agreement();
        }
        // The welcome holds the gate through creating, the identity's first
        // start, and its last screen, so no host state flashes in between.
        if (welcomeActive() && RS.welcome.holds(key)) {
            RS.welcome.hostChanged(key, payload);
            if (key === 'ready') {
                if (previous !== null && previous !== 'ready') resync();
                settleReady(previous);
            }
            engage();
            return;
        }
        // A browser's welcome has no first run (no enter): the gate's own copy says where to set up.
        if (key === 'identity_needed' && window.RS && RS.welcome && RS.welcome.enter) {
            RS.welcome.enter();
            engage();
            return;
        }
        if (welcomeActive()) RS.welcome.leave();
        if (key === 'ready') {
            var active = payload.identity && payload.identity.active;
            var replaced = !!(shownIdentity && active && active !== shownIdentity);
            if (active) shownIdentity = active;
            if (replaced && typeof _rsIdentityReplacedUnseen === 'function') _rsIdentityReplacedUnseen();
            release();
            // Unlocked here or in Ratspeak Core: the lock goes, and the
            // app reloads on what it opened.
            var unlocked = !!(payload.identity && payload.identity.locked === false);
            var sheet = unlocked ? document.getElementById('hw-unlock-overlay') : null;
            if (sheet) sheet.remove();
            if (unlocked && RS.appLock.clear()) sheet = true;
            if (replaced || (previous !== null && previous !== 'ready') || (sheet && previous === 'ready')) resync();
            settleReady(previous);
            showTwoAppsNotice();
            return;
        }
        render(key);
        engage();
    }

    // Once Ratspeak Core has taken over Ratspeak 1.x's data, say so once,
    // in whichever app reaches a ready host first; the host keeps it seen.
    var twoAppsAsked = false;
    // What a damaged Ratspeak 1.x database lost, or nothing to say.
    function lostText(rebuilt) {
        if (!rebuilt) return '';
        if (rebuilt.lost_messages == null || rebuilt.lost_contacts == null) {
            return 'Your old data was damaged, so some messages or contacts may be missing.';
        }
        var lost = [[rebuilt.lost_messages, 'message'], [rebuilt.lost_contacts, 'contact']].filter(function(part) {
            return part[0] > 0;
        }).map(function(part) { return part[0] + ' ' + part[1] + (part[0] === 1 ? '' : 's'); });
        return lost.length ? 'Your old data was damaged, and ' + lost.join(' and ') + ' couldn\u2019t be recovered.' : '';
    }
    function twoAppsFacts(lost) {
        var place = /Mac OS X|Macintosh/.test(navigator.userAgent || '') ? 'in the menu bar' : 'in the tray';
        return [
            ['message', 'Ratspeak', 'Messages, calls, channels, and games.'],
            ['network', 'Ratspeak Core, ' + place,
                'Runs your network, identities, and backups, and keeps you reachable while Ratspeak is closed.'],
            lost ? ['alert', 'Almost everything came along', lost]
                : ['check-circle', 'Everything came along', 'Your identities, messages, contacts, and settings.']
        ];
    }
    function showTwoAppsNotice() {
        if (twoAppsAsked || !RS.kit || !RS.kit.dialog) return;
        twoAppsAsked = true;
        RS.invoke('host_info').then(function(info) {
            var adoption = info && info.adoption;
            if (!adoption || adoption.state !== 'done' || adoption.notice !== true) return;
            var lost = lostText(adoption.rebuilt);
            // A phone installed the second app itself; only a loss is news there.
            if (!window.__RATSPEAK_DESKTOP__ && !lost) return;
            var facts = window.__RATSPEAK_DESKTOP__
                ? RS.kit.agreement.facts(twoAppsFacts(lost), 'Ratspeak and Ratspeak Core')
                : '<p>' + RS.kit.esc(lost) + '</p>';
            RS.kit.dialog({
                title: window.__RATSPEAK_DESKTOP__ ? 'Ratspeak is now two apps' : 'Almost everything came along',
                className: 'two-apps-notice',
                closeButton: false,
                body: facts,
                foot: '<button type="button" class="ui-btn ui-btn--primary" data-ui-close>Got it</button>',
                focus: '[data-ui-close]',
                // However it closes, it was seen.
                onClose: function() { RS.invoke('api_adoption_notice_seen').catch(function() {}); }
            });
        }).catch(function() { twoAppsAsked = false; });
    }

    window.RS = window.RS || {};
    RS.hostState = {
        current: function() { return current; },
        payload: function() { return lastPayload; },
        presentation: presentation,
        // The welcome let go: show what the host is doing now.
        refresh: function() { if (lastPayload) apply(lastPayload); },
        engage: function() { engage(); },
        focus: function() { focusGate(); },
        // identity_switched already reset the window for this identity.
        noteIdentity: function(identity) { if (identity) shownIdentity = identity; },
        // Settles once the host is ready, now or on its return.
        whenReady: function() {
            if (current === 'ready') return Promise.resolve();
            return new Promise(function(resolve) { readyWaiters.push(resolve); });
        },
        // Runs `follow` once a host is ready, now or later, and again each time one comes back.
        eachReady: function(follow) {
            readyFollowers.push(follow);
            if (current === 'ready') follow();
        }
    };

    RS.openNetworkApp = function() {
        if (iosStandalone()) return RS.iosClient.crossing(null, null);
        if (androidStandalone()) return RS.androidClient.crossing(null, null);
        return RS.invoke('open_network_app').catch(function() {
            if (typeof showToast === 'function') {
                showToast('Could not open Ratspeak Core', 'toast-error', 4000);
            }
        });
    };

    // Turn on: Ratspeak starts Ratspeak Core (desktop and Android; the shell's `core_turn_on`).
    RS.turnOnCore = function() {
        return RS.invoke('core_turn_on').catch(function() {
            if (typeof showToast === 'function') {
                showToast('Could not turn on Ratspeak Core', 'toast-error', 4000);
            }
        });
    };

    document.addEventListener('click', function(event) {
        var trigger = event.target && event.target.closest
            ? event.target.closest('[data-open-network-app], [data-core-turn-on]')
            : null;
        if (!trigger || trigger.disabled) return;
        event.preventDefault();
        if (trigger.hasAttribute('data-core-turn-on')) RS.turnOnCore();
        else RS.openNetworkApp();
    });

    if (retryButton) {
        retryButton.addEventListener('click', function() {
            if (androidClient()) androidClient().retry();
            else if (iosClient()) iosClient().retryStandalone();
        });
    }
    [[phraseButton, 'enterPhrase'], [backupButton, 'useBackup'], [startOverButton, 'startOver']].forEach(function(way) {
        if (!way[0]) return;
        way[0].addEventListener('click', function() {
            RS.lockedData[way[1]](function() {
                RS.invoke('host_state').then(apply, function() {});
            });
        });
    });
    // The get screens' skip: what Ratspeak without Ratspeak Core lacks, then its own host.
    if (skipButton) {
        skipButton.addEventListener('click', function() {
            // Continue anyway: the shell starts the offline host and remembers the choice; the app opens on it.
            if (skipButton.dataset.offline === 'true') {
                continuing = true;
                if (lastPayload) apply(lastPayload);
                RS.invoke('host_continue_offline').catch(function() {
                    continuing = false;
                    if (lastPayload) apply(lastPayload);
                });
                return;
            }
            if (androidClient()) androidClient().warning(current === 'android_update');
            else if (iosClient() && current === 'network_removed') iosClient().useOnItsOwn();
            else if (iosClient() && current === 'ios_core_older') iosClient().coreOlderNotNow();
        });
    }
    if (sideloadButton) {
        sideloadButton.addEventListener('click', function() {
            if (androidClient()) androidClient().getFromReleases();
        });
    }

    if (updateButton) {
        updateButton.addEventListener('click', function() {
            if (updateButton.dataset.quitOld) {
                RS.invoke('quit_old_app').catch(function() {});
                return;
            }
            var url = updateButton.dataset.url || RATSPEAK_RELEASES_URL;
            Promise.resolve(RS.openExternalUrl(url)).catch(function() {});
        });
    }

    function adoptAutostart(reply) {
        var phase = reply && typeof reply.phase === 'string' ? reply.phase : 'idle';
        var upgrade = !!(reply && reply.upgrade === true);
        if (phase === autostartPhase && upgrade === autostartUpgrade) return;
        autostartPhase = phase;
        autostartUpgrade = upgrade;
        if (lastPayload) apply(lastPayload);
    }
    // Desktop only; elsewhere the commands are absent and the phase stays idle.
    if (window.__RATSPEAK_DESKTOP__) {
        Promise.resolve(RS.listen('network_autostart', adoptAutostart)).catch(function() {});
        Promise.resolve(RS.invoke('network_autostart_state')).then(adoptAutostart, function() {});
    }

    // Back from updating the other app: try again now, not at the next retry.
    window.addEventListener('focus', function() {
        if (current && current.indexOf('update_') === 0) {
            RS.invoke('host_reconnect').catch(function() {});
        }
        // Installed since, or set up in Ratspeak Core: look again now.
        if (current === 'network_missing' || current === 'network_missing_upgrade' || current === 'network_core_setup') {
            RS.invoke('network_autostart_retry').catch(function() {});
        }
    });

    // Back from installing or opening Ratspeak Core on Android, or from turning it on on iOS.
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState !== 'visible') return;
        var ios = window.__RATSPEAK_IOS__ === true && IOS_GATES.indexOf(current) !== -1;
        if (!ios && ANDROID_GATES.indexOf(current) === -1) return;
        if (lastPayload) apply(lastPayload);
        RS.invoke('host_reconnect').catch(function() {});
    });

    document.addEventListener('keydown', function(event) {
        if (event.key !== 'Tab' || !gated()) return;
        var items = focusables();
        var active = document.activeElement;
        if (document.getElementById('migration-screen')) return;
        if (!items.length || !gate.contains(active)) {
            event.preventDefault();
            focusGate();
            return;
        }
        var first = items[0];
        var last = items[items.length - 1];
        if (event.shiftKey && (active === first || active === gate)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    }, true);

    document.addEventListener('focusin', function(event) {
        if (!gated() || inGate(event.target)) return;
        var toasts = document.getElementById('toast-container');
        if (toasts && toasts.contains(event.target)) return;
        focusGate();
    }, true);

    engage();

    // Subscribe before the snapshot so no transition can fall between them;
    // once an event arrives the stream is newer than any pending snapshot.
    function snapshot() {
        return RS.invoke('host_state').then(function(payload) {
            if (!eventSeen) apply(payload);
        }, function() {
            if (!eventSeen) apply({ state: 'absent' });
        });
    }
    Promise.resolve(RS.listen('host_state', function(payload) {
        eventSeen = true;
        apply(payload);
    })).then(snapshot, snapshot);

    // The host could not replay what this window missed: reload as on
    // recovery. While gated, the return to ready performs that reload.
    Promise.resolve(RS.listen('host_resync', function() {
        if (current === 'ready') resync();
    })).catch(function() {});
})();
