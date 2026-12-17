function openSettings() {
    switchView('settings');
    initSettingsSectionNav();
    showSettingsMobileSectionIndex({ restoreFocus: false });
    initHapticsToggle();
    initHideKnownSpamPeersToggle();
    initPaperMessagesToggle();
    initWindowDecorationsToggle();
    initTrayIconToggle();
    initCloseButtonToggle();
    initLoginItemToggle();
    initFirstRunSettings();
    renderSettingsNetStatus();
    syncSettingsIdentityActions();
    renderSettingsVersion();
}

var _settingsVersionLabel = '';
var _settingsVersionLine = '';
var _settingsVersionValue = '';
var _settingsUpdateCheckInFlight = false;
var _settingsDeveloperModeEnabled = false;
var _settingsChannelHostingEnabled = false;
var _settingsHideKnownSpamPeersBound = false;
var _settingsHideKnownSpamPeersBusy = false;
var _settingsHideKnownSpamPeersEnabled = true;
var RATSPEAK_RELEASE_LATEST_URL = 'https://api.github.com/repos/ratspeak/Ratspeak/releases/latest';
var RATSPEAK_RELEASES_URL = 'https://github.com/ratspeak/Ratspeak/releases';
// Ratspeak Core releases from its own repository, each tagged v<version>.
var RATSPEAK_CORE_RELEASE_LATEST_URL = 'https://api.github.com/repos/ratspeak/ratspeak-core/releases/latest';
var RATSPEAK_CORE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
var RATSPEAK_RELEASE_TAG_RE = /^v?\d+(\.\d+){1,3}[0-9A-Za-z.-]*$/;

window.ratspeakChannelHostingEnabled = function() {
    return !!_settingsChannelHostingEnabled;
};

// A kit switch: the input carries the state, its label spins while a change is saving.
function _settingsSyncSwitch(input, checked, busy, disabled) {
    if (!input) return;
    input.checked = !!checked;
    input.disabled = !!busy || !!disabled;
    var track = input.closest && input.closest('.ui-switch');
    if (track && track.classList) track.classList.toggle('is-busy', !!busy);
    input.setAttribute('aria-busy', busy ? 'true' : 'false');
}

// A kit segmented control: aria-checked on the chosen button.
function _settingsSyncSeg(group, value, disabled) {
    if (!group) return;
    Array.prototype.forEach.call(group.querySelectorAll('[role="radio"]'), function(btn) {
        btn.setAttribute('aria-checked', btn.getAttribute('data-value') === value ? 'true' : 'false');
        btn.disabled = !!disabled;
    });
}

function _settingsBindSeg(group, onPick) {
    if (!group || group._ratspeakSegBound) return;
    group._ratspeakSegBound = true;
    group.addEventListener('click', function(event) {
        var btn = event.target.closest && event.target.closest('[role="radio"]');
        if (!btn || btn.disabled || btn.getAttribute('aria-checked') === 'true') return;
        onPick(btn.getAttribute('data-value'));
    });
    group.addEventListener('keydown', function(event) {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(event.key) === -1) return;
        var buttons = Array.prototype.slice.call(group.querySelectorAll('[role="radio"]:not(:disabled)'));
        var at = buttons.indexOf(document.activeElement);
        if (at === -1) return;
        event.preventDefault();
        var step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        var next = buttons[(at + step + buttons.length) % buttons.length];
        next.focus();
        onPick(next.getAttribute('data-value'));
    });
}

// Ratspeak Core owns the hosting preference. Mirroring it keeps the
// Channels hosting card visible only while hosting is turned on there.
function adoptChannelHostingFromBackend(enabled) {
    _settingsChannelHostingEnabled = !!enabled;
    if (document.documentElement) {
        document.documentElement.dataset.channelHosting = _settingsChannelHostingEnabled ? 'on' : 'off';
    }
    var value = document.getElementById('settings-channel-hosting-value');
    if (value) value.textContent = _settingsChannelHostingEnabled ? 'On' : 'Off';
    if (typeof channelHubOverview !== 'undefined' && channelHubOverview) {
        channelHubOverview.hosting_enabled = _settingsChannelHostingEnabled;
    }
    if (typeof channelHubRenderHome === 'function') channelHubRenderHome(channelHubOverview);
}

function syncHideKnownSpamPeersToggleState() {
    _settingsSyncSwitch(document.getElementById('settings-hide-known-spam-peers-toggle'),
        _settingsHideKnownSpamPeersEnabled, _settingsHideKnownSpamPeersBusy);
}

function adoptHideKnownSpamPeersFromBackend(enabled) {
    _settingsHideKnownSpamPeersEnabled = enabled !== false;
    syncHideKnownSpamPeersToggleState();
    if (typeof PeersCache !== 'undefined' && PeersCache &&
        typeof PeersCache.setHideKnownSpamPeers === 'function') {
        PeersCache.setHideKnownSpamPeers(_settingsHideKnownSpamPeersEnabled);
    }
    // Home and Peers both read PeersCache.enriched(); repaint Home now so a
    // preference change is visible without waiting for the next stats tick.
    if (typeof renderDashboardPeersList === 'function') renderDashboardPeersList();
    if (typeof scheduleRenderPeersList === 'function') {
        if (typeof _peersLastDirtyKey !== 'undefined') _peersLastDirtyKey = '';
        scheduleRenderPeersList();
    }
}

function setHideKnownSpamPeersEnabled(enabled) {
    if (_settingsHideKnownSpamPeersBusy) return;
    var previous = _settingsHideKnownSpamPeersEnabled;
    _settingsHideKnownSpamPeersEnabled = !!enabled;
    _settingsHideKnownSpamPeersBusy = true;
    adoptHideKnownSpamPeersFromBackend(_settingsHideKnownSpamPeersEnabled);
    syncHideKnownSpamPeersToggleState();
    RS.invoke('set_hide_known_spam_peers', { enabled: _settingsHideKnownSpamPeersEnabled })
        .then(function(result) {
            adoptHideKnownSpamPeersFromBackend(
                result && result.enabled !== undefined ? result.enabled : enabled
            );
        })
        .catch(function(error) {
            adoptHideKnownSpamPeersFromBackend(previous);
            if (typeof showToast === 'function') {
                showToast((error && error.message) || 'Could not update peer visibility', 'toast-error', 4000);
            }
        })
        .then(function() {
            _settingsHideKnownSpamPeersBusy = false;
            syncHideKnownSpamPeersToggleState();
        });
}

function initHideKnownSpamPeersToggle() {
    var toggle = document.getElementById('settings-hide-known-spam-peers-toggle');
    if (!toggle) return;
    syncHideKnownSpamPeersToggleState();
    if (_settingsHideKnownSpamPeersBound) return;
    _settingsHideKnownSpamPeersBound = true;
    toggle.addEventListener('change', function() {
        setHideKnownSpamPeersEnabled(!!toggle.checked);
    });
}

window.ratspeakHideKnownSpamPeersEnabled = function() {
    return !!_settingsHideKnownSpamPeersEnabled;
};

var _settingsPaperMessagesBound = false;
var _settingsPaperMessagesBusy = false;
var _settingsPaperMessagesEnabled = false;

// Gates only the manual decoder entry points; sending, scanning, and links always work.
function syncPaperMessagesToggleState() {
    if (document.documentElement) {
        document.documentElement.dataset.paperMessages = _settingsPaperMessagesEnabled ? 'on' : 'off';
    }
    _settingsSyncSwitch(document.getElementById('settings-paper-messages-toggle'),
        _settingsPaperMessagesEnabled, _settingsPaperMessagesBusy);
}

function adoptPaperMessagesFromBackend(enabled) {
    _settingsPaperMessagesEnabled = enabled === true;
    syncPaperMessagesToggleState();
}

function setPaperMessagesEnabled(enabled) {
    if (_settingsPaperMessagesBusy) return;
    var previous = _settingsPaperMessagesEnabled;
    _settingsPaperMessagesEnabled = !!enabled;
    _settingsPaperMessagesBusy = true;
    syncPaperMessagesToggleState();
    RS.invoke('set_paper_messages_enabled', { enabled: _settingsPaperMessagesEnabled })
        .then(function(result) {
            var next = result && result.enabled !== undefined ? result.enabled
                : (result && result.paper_messages_enabled !== undefined ? result.paper_messages_enabled : enabled);
            adoptPaperMessagesFromBackend(!!next);
        })
        .catch(function(error) {
            adoptPaperMessagesFromBackend(previous);
            if (typeof showToast === 'function') {
                showToast((error && error.message) || 'Could not update paper messages', 'toast-error', 4000);
            }
        })
        .then(function() {
            _settingsPaperMessagesBusy = false;
            syncPaperMessagesToggleState();
        });
}

function initPaperMessagesToggle() {
    var toggle = document.getElementById('settings-paper-messages-toggle');
    syncPaperMessagesToggleState();
    if (!toggle || _settingsPaperMessagesBound) return;
    _settingsPaperMessagesBound = true;
    toggle.addEventListener('change', function() {
        setPaperMessagesEnabled(!!toggle.checked);
    });
}

window.ratspeakPaperMessagesEnabled = function() {
    return !!_settingsPaperMessagesEnabled;
};

// Stopping. The desktop's Quit Ratspeak closes this app and leaves Ratspeak
// Network running, with turning it off as a second choice; a phone has no tray,
// so its Shut down turns the network off too. iOS suspends apps itself and
// can't close one; a browser has no app to close.
function settingsStopKind() {
    if ((typeof isIOS === 'function' && isIOS()) || !!(RS.isWeb && RS.isWeb())) return null;
    return window.__RATSPEAK_DESKTOP__ ? 'quit' : 'shut-down';
}

function initShutDownAction() {
    var kind = settingsStopKind();
    document.querySelectorAll('[data-settings-action="shut-down"]').forEach(function(button) {
        if (button._shutDownBound) return;
        button._shutDownBound = true;
        var row = button.closest('.settings-shut-down-group') || button;
        if (!kind) { row.hidden = true; return; }
        if (kind === 'shut-down') {
            var nav = button.querySelector('.lbl');
            if (nav) nav.innerHTML = 'Shut down<small>Turns off Ratspeak Core too</small>';
            var label = button.querySelector('.ui-prop-label');
            if (label) label.textContent = 'Shut down';
        }
        button.addEventListener('click', kind === 'quit' ? confirmQuit : confirmShutDown);
    });
}

// "A", "A and B", "A, B, and C".
function settingsListNames(names) {
    if (names.length < 3) return names.join(' and ');
    return names.slice(0, -1).join(', ') + ', and ' + names[names.length - 1];
}

// The other apps connected to Ratspeak Core now, as the host names them:
// never this app, Ratspeak Core itself, or the CLI. An older host leaves
// out `attached`, and lists only connected apps.
function settingsOtherAppNames() {
    return Promise.resolve(RS.invoke('host_clients')).then(function(clients) {
        var names = [];
        (Array.isArray(clients) ? clients : []).forEach(function(client) {
            if (!client || client.attached === false) return;
            if (client.kind === 'messenger' || client.kind === 'network_app' || client.kind === 'cli') return;
            var name = typeof client.name === 'string' ? client.name.trim() : '';
            if (name && names.indexOf(name) === -1) names.push(name);
        });
        return names;
    }, function() { return []; });
}

// One dialog for both: each action is busy while it runs, and a failure keeps it open.
function _settingsStopDialog(opts) {
    var busy = false;
    var built = RS.kit.dialog({
        title: opts.title,
        size: opts.size,
        closeButton: false,
        body: opts.paragraphs.map(function(text) { return '<p>' + escapeHtml(text) + '</p>'; }).join(''),
        // The first action is the default: focused, and last in the foot.
        foot: '<button type="button" class="ui-btn ui-btn--quiet ui-desk-only" data-ui-close>Cancel</button>' +
            opts.actions.map(function(action, index) {
                return '<button type="button" class="ui-btn ' + action.cls + '" data-stop-action="' + index + '">' + escapeHtml(action.label) + '</button>';
            }).reverse().join(''),
        focus: '[data-stop-action="0"]',
        canClose: function() { return !busy; }
    });
    var buttons = Array.prototype.slice.call(built.dialog.querySelectorAll('[data-stop-action], [data-ui-close]'));
    opts.actions.forEach(function(action, index) {
        var button = built.q('[data-stop-action="' + index + '"]');
        button.addEventListener('click', function() {
            if (busy) return;
            busy = true;
            buttons.forEach(function(b) { b.disabled = true; });
            button.setAttribute('aria-busy', 'true');
            button.innerHTML = '<span class="ui-spin" aria-hidden="true"></span>' + escapeHtml(action.busy);
            Promise.resolve(action.run()).then(function() {
                busy = false;
                built.close(action.label);
            }, function(error) {
                busy = false;
                buttons.forEach(function(b) { b.disabled = false; });
                button.removeAttribute('aria-busy');
                button.textContent = action.label;
                showToast((error && error.message) || action.failed, 'toast-error', 5000);
            });
        });
    });
    return built;
}

function confirmQuit() {
    return settingsOtherAppNames().then(function(names) {
        var paragraphs = ['Ratspeak Core keeps running, so messages still arrive. You won’t get alerts until you open Ratspeak again.'];
        if (names.length) paragraphs.push('Turning off Ratspeak Core also takes ' + settingsListNames(names) + ' offline.');
        return _settingsStopDialog({
            title: 'Quit Ratspeak?',
            size: 'md',
            paragraphs: paragraphs,
            actions: [
                { label: 'Quit Ratspeak', busy: 'Quitting…', cls: 'ui-btn--primary', failed: 'Could not quit',
                    run: function() { return RS.invoke('quit_app'); } },
                { label: 'Also turn off Ratspeak Core', busy: 'Turning off…', cls: 'ui-btn--danger', failed: 'Could not turn off Ratspeak Core',
                    run: function() { return RS.invoke('shut_down_app'); } }
            ]
        });
    });
}

function confirmShutDown() {
    return settingsOtherAppNames().then(function(names) {
        var paragraphs = ['Ratspeak closes and Ratspeak Core turns off. Messages wait until you open Ratspeak again.'];
        if (names.length) paragraphs.push(settingsListNames(names) + (names.length === 1 ? ' goes' : ' go') + ' offline too.');
        return _settingsStopDialog({
            title: 'Shut down Ratspeak?',
            paragraphs: paragraphs,
            actions: [
                { label: 'Shut down', busy: 'Shutting down…', cls: 'ui-btn--danger ui-btn--primary', failed: 'Could not shut down',
                    run: function() { return RS.invoke('shut_down_app'); } }
            ]
        });
    });
}

// App UI state the host keeps (set_ui_state); each screen takes the keys it owns.
var _uiStateListeners = RS.uiStateListeners = RS.uiStateListeners || [];
RS.adoptUiState = function(data) {
    _uiStateListeners.forEach(function(fn) { try { fn(data || {}); } catch (_) {} });
};

// Message titles: the composer's Title line, kept with the app's other UI state.
var _settingsMessageTitlesBound = false;

function initMessageTitlesToggle() {
    var toggle = document.getElementById('settings-message-titles-toggle');
    if (!toggle || _settingsMessageTitlesBound) return;
    _settingsMessageTitlesBound = true;
    (RS.uiStateListeners = RS.uiStateListeners || []).push(function(data) {
        if (data.message_titles !== undefined) toggle.checked = !!data.message_titles;
    });
    toggle.addEventListener('change', function() {
        var on = !!toggle.checked;
        if (typeof RS.adoptUiState === 'function') RS.adoptUiState({ message_titles: on });
        RS.invoke('set_ui_state', { key: 'message_titles', value: on }).catch(function(error) {
            if (typeof RS.adoptUiState === 'function') RS.adoptUiState({ message_titles: !on });
            if (typeof showToast === 'function') showToast((error && error.message) || 'Could not change message titles', 'toast-error', 4000);
        });
    });
}

// Developer mode is set in Ratspeak Core; toasts and connection details read it here.
function adoptDeveloperModeFromBackend(enabled) {
    enabled = !!enabled;
    if (enabled === _settingsDeveloperModeEnabled) return;
    _settingsDeveloperModeEnabled = enabled;
    window.dispatchEvent(new CustomEvent('ratspeak-developer-mode-changed', {
        detail: { enabled: _settingsDeveloperModeEnabled }
    }));
}

window.ratspeakDeveloperModeEnabled = function() {
    return !!_settingsDeveloperModeEnabled;
};

var _settingsWindowDecorationsBound = false;
var _settingsWindowDecorationsMode = 'auto';

// Linux desktop only: GTK is the only backend that draws its own title bar
// (tao WlHeader on Wayland); macOS/Windows decorations are native.
function windowDecorationsRowApplies() {
    return !!window.__RATSPEAK_DESKTOP__ && /linux/i.test(navigator.userAgent);
}

// The Window group shows when one of its rows applies on this platform.
function syncSettingsWindowBlock() {
    var block = document.getElementById('settings-window-block');
    if (!block) return;
    var decorations = windowDecorationsRowApplies();
    var close = closeButtonRowApplies();
    var notice = document.getElementById('settings-window-decorations-notice');
    if (notice) notice.hidden = !decorations;
    block.hidden = !(decorations || close || _settingsTrayIconAvailable);
}

function syncWindowDecorationsToggleState() {
    _settingsSyncSeg(document.getElementById('settings-window-decorations-seg'), _settingsWindowDecorationsMode);
}

function setWindowDecorationsMode(mode) {
    if (['auto', 'on', 'off'].indexOf(mode) === -1) return;
    _settingsWindowDecorationsMode = mode;
    syncWindowDecorationsToggleState();
    RS.invoke('set_window_decorations', { mode: mode }).then(function(result) {
        if (result && result.restart_required) {
            showToast('Restart Ratspeak to apply the title bar change', 'toast-info', 4000);
        }
    }).catch(function() {
        showToast('Could not update window decorations', 'toast-error', 4000);
    });
}

function adoptWindowDecorationsFromBackend(mode) {
    if (['auto', 'on', 'off'].indexOf(mode) === -1) mode = 'auto';
    if (mode === _settingsWindowDecorationsMode) return;
    _settingsWindowDecorationsMode = mode;
    syncWindowDecorationsToggleState();
}

function initWindowDecorationsToggle() {
    var row = document.getElementById('settings-window-decorations-row');
    syncSettingsWindowBlock();
    if (!row || !windowDecorationsRowApplies()) return;
    row.hidden = false;
    syncWindowDecorationsToggleState();
    if (_settingsWindowDecorationsBound) return;
    _settingsWindowDecorationsBound = true;
    _settingsBindSeg(document.getElementById('settings-window-decorations-seg'), setWindowDecorationsMode);
}

// Linux: the tray icon, shown or hidden at once. Without it, closing the window
// quits. It is this window's own icon, so the window answers for it.
var _settingsTrayIconShown = true;
var _settingsTrayIconAvailable = false;
var _settingsTrayIconBound = false;

function syncTrayIconToggleState() {
    var toggle = document.getElementById('settings-tray-icon-toggle');
    var group = document.getElementById('settings-tray-icon-group');
    if (toggle) toggle.checked = _settingsTrayIconShown;
    if (group) group.hidden = !_settingsTrayIconAvailable;
    syncSettingsWindowBlock();
}

function adoptTrayIconState(reply) {
    _settingsTrayIconAvailable = !!(reply && reply.available);
    _settingsTrayIconShown = !(reply && reply.shown === false);
    syncTrayIconToggleState();
}

function initTrayIconToggle() {
    var toggle = document.getElementById('settings-tray-icon-toggle');
    syncSettingsWindowBlock();
    if (!toggle || !window.__RATSPEAK_DESKTOP__) return;
    RS.invoke('tray_icon_state').then(adoptTrayIconState).catch(function() {});
    if (_settingsTrayIconBound) return;
    _settingsTrayIconBound = true;
    toggle.addEventListener('change', function() {
        var previous = _settingsTrayIconShown;
        _settingsTrayIconShown = !!toggle.checked;
        RS.invoke('set_tray_icon', { shown: _settingsTrayIconShown }).then(function(reply) {
            if (reply && typeof reply === 'object') adoptTrayIconState(reply);
        }).catch(function(error) {
            _settingsTrayIconShown = previous;
            syncTrayIconToggleState();
            showToast((error && error.message) || 'Could not change the tray icon', 'toast-error', 4000);
        });
    });
}

var _settingsCloseButtonBound = false;
var _settingsCloseButtonAction = 'ask';
var _CLOSE_BUTTON_ACTIONS = ['ask', 'tray', 'quit'];

// Windows only: the tray menu always quits, so only the close button needs a choice.
// This window keeps the choice itself, so it holds while Ratspeak Core is stopped.
function closeButtonRowApplies() {
    return !!window.__RATSPEAK_DESKTOP__ && /windows/i.test(navigator.userAgent);
}

function syncCloseButtonToggleState() {
    _settingsSyncSeg(document.getElementById('settings-close-button-seg'), _settingsCloseButtonAction);
}

function setCloseButtonAction(action) {
    if (_CLOSE_BUTTON_ACTIONS.indexOf(action) === -1) return;
    var previous = _settingsCloseButtonAction;
    _settingsCloseButtonAction = action;
    syncCloseButtonToggleState();
    RS.invoke('set_close_button_action', { mode: action }).catch(function() {
        _settingsCloseButtonAction = previous;
        syncCloseButtonToggleState();
        showToast('Could not update the close button', 'toast-error', 4000);
    });
}

function adoptCloseButtonActionFromBackend(action) {
    if (_CLOSE_BUTTON_ACTIONS.indexOf(action) === -1) action = 'ask';
    _settingsCloseButtonAction = action;
    syncCloseButtonToggleState();
}

function initCloseButtonToggle() {
    var row = document.getElementById('settings-close-button-row');
    syncSettingsWindowBlock();
    if (!row || !closeButtonRowApplies()) return;
    row.hidden = false;
    syncCloseButtonToggleState();
    RS.invoke('close_button_action').then(function(result) {
        adoptCloseButtonActionFromBackend(result && result.close_button_action);
    }).catch(function() {});
    if (_settingsCloseButtonBound) return;
    _settingsCloseButtonBound = true;
    _settingsBindSeg(document.getElementById('settings-close-button-seg'), setCloseButtonAction);
}

// Starting up shows when one of its rows applies on this device.
var _settingsStartRows = { login: false, autostart: false };

function syncSettingsStartBlock() {
    var block = document.getElementById('settings-start-block');
    if (block) block.hidden = !(_settingsStartRows.login || _settingsStartRows.autostart);
}

var LOGIN_ITEM_STATES = ['on', 'off', 'approval', 'move', 'unsupported'];
var _settingsLoginItem = 'unsupported';
var _settingsLoginItemBusy = false;
var _settingsLoginItemBound = false;

// The app's own shell answers from the system; `approval` and `move` are the
// cases the switch cannot change from here.
function loginItemModel(state) {
    var known = LOGIN_ITEM_STATES.indexOf(state) !== -1 ? state : 'unsupported';
    var description = 'Starts Ratspeak in the background when you sign in, so messages and calls arrive without opening it.';
    if (known === 'approval') {
        description = 'Turned off in System Settings. Allow Ratspeak in Login Items to start it at login.';
    } else if (known === 'move') {
        description = 'Move Ratspeak to your Applications folder to start it at login.';
    }
    return {
        hidden: known === 'unsupported',
        checked: known === 'on',
        locked: known === 'approval' || known === 'move',
        openSettings: known === 'approval',
        description: description
    };
}

function renderLoginItem() {
    var model = loginItemModel(_settingsLoginItem);
    _settingsStartRows.login = !model.hidden;
    syncSettingsStartBlock();
    var row = document.getElementById('settings-row-login-item');
    var toggle = document.getElementById('settings-login-item-toggle');
    var desc = document.getElementById('settings-login-item-desc');
    var open = document.getElementById('settings-login-item-open');
    if (row) row.hidden = model.hidden;
    if (toggle) {
        toggle.checked = model.checked;
        toggle.disabled = model.locked || _settingsLoginItemBusy;
    }
    if (desc) desc.textContent = model.description;
    if (open) open.hidden = !model.openSettings;
}

function adoptLoginItem(reply) {
    _settingsLoginItem = reply && typeof reply.state === 'string' ? reply.state : 'unsupported';
    renderLoginItem();
}

function refreshLoginItem() {
    if (_settingsLoginItemBusy) return Promise.resolve();
    return RS.invoke('login_item_state').then(adoptLoginItem).catch(function() {});
}

function saveLoginItem(enabled) {
    if (_settingsLoginItemBusy) return Promise.resolve();
    var previous = _settingsLoginItem;
    _settingsLoginItem = enabled ? 'on' : 'off';
    _settingsLoginItemBusy = true;
    renderLoginItem();
    return RS.invoke('set_login_item', { enabled: !!enabled }).then(adoptLoginItem, function(error) {
        _settingsLoginItem = previous;
        showToast((error && error.message) || 'Could not change Start at login', 'toast-error', 4000);
        return RS.invoke('login_item_state').then(adoptLoginItem).catch(function() {});
    }).then(function() {
        _settingsLoginItemBusy = false;
        renderLoginItem();
    });
}

function initLoginItemToggle() {
    var toggle = document.getElementById('settings-login-item-toggle');
    var open = document.getElementById('settings-login-item-open');
    if (!toggle || !open) return;
    refreshLoginItem();
    if (_settingsLoginItemBound) return;
    _settingsLoginItemBound = true;
    toggle.addEventListener('change', function() {
        saveLoginItem(toggle.checked);
    });
    open.addEventListener('click', function() {
        RS.invoke('open_login_items').catch(function(error) {
            showToast((error && error.message) || 'Could not open Login Items', 'toast-error', 4000);
        });
    });
    // System Settings may have changed it while this window was in the background.
    window.addEventListener('focus', refreshLoginItem);
}

// Settings › Start Ratspeak Core automatically: this window's own
// choice, desktop only, for the default profile.
var _settingsNetworkAutostartBound = false;

function adoptNetworkAutostart(reply) {
    var row = document.getElementById('settings-row-network-autostart');
    var toggle = document.getElementById('settings-network-autostart-toggle');
    if (row) row.hidden = !(reply && reply.available);
    _settingsStartRows.autostart = !!(reply && reply.available);
    syncSettingsStartBlock();
    if (toggle && reply) toggle.checked = reply.enabled !== false;
}

function initNetworkAutostartToggle() {
    var toggle = document.getElementById('settings-network-autostart-toggle');
    if (!toggle || !window.__RATSPEAK_DESKTOP__) return;
    RS.invoke('network_autostart_state').then(adoptNetworkAutostart).catch(function() {});
    if (_settingsNetworkAutostartBound) return;
    _settingsNetworkAutostartBound = true;
    toggle.addEventListener('change', function() {
        var enabled = toggle.checked;
        toggle.disabled = true;
        RS.invoke('set_network_autostart', { enabled: enabled }).then(adoptNetworkAutostart, function() {
            toggle.checked = !enabled;
            showToast('Couldn’t change this setting. Try again.', 'toast-error', 4000);
        }).then(function() { toggle.disabled = false; });
    });
}

var _settingsWelcomeTourBound = false;

function initFirstRunSettings() {
    initNetworkAutostartToggle();
    // A browser has no Ratspeak Core to tour.
    var help = document.getElementById('settings-help-block');
    if (help && RS.isWeb && RS.isWeb()) help.hidden = true;
    var tour = document.getElementById('settings-welcome-tour');
    if (!tour || _settingsWelcomeTourBound) return;
    _settingsWelcomeTourBound = true;
    tour.addEventListener('click', function() {
        if (RS.welcome && RS.welcome.replay) RS.welcome.replay();
    });
}

// About: the version, and one update row. By default the row says when Ratspeak
// last checked; after a check it shows only the result until About is left.
var _settingsUpdateState = 'idle';
var _settingsUpdateRelease = null;
var _settingsHostVersion = '';
var _settingsNetworkRelease = null;
var _settingsUpdateReason = '';
var _settingsLastChecked = 0;

function renderSettingsVersion() {
    var versionEl = document.getElementById('settings-about-version');
    renderSettingsUpdateRow();
    // The host is read every time: it can restart into another version.
    var own = _settingsVersionValue
        ? Promise.resolve(null)
        : RS.invoke('app_info').then(function(data) {
            var version = (data && data.version) || '';
            if (!version) return;
            _settingsVersionValue = version;
            _settingsVersionLabel = ((data && data.name) || 'Ratspeak') + ' ' + version;
        });
    var host = RS.invoke('api_version').catch(function() { return null; });
    Promise.all([own, host]).then(function(results) {
        var data = results[1] || {};
        var hostVersion = data.version ? String(data.version) : '';
        _settingsHostVersion = hostVersion;
        renderSettingsNetworkUpdate();
        _settingsVersionLine = [
            _settingsVersionValue ? 'Version ' + _settingsVersionValue : '',
            _settingsHostVersionNote(hostVersion),
            data.reticulum ? 'Reticulum ' + data.reticulum : '',
            data.lxmf ? 'LXMF ' + data.lxmf : ''
        ].filter(Boolean).join(' · ');
        if (versionEl && _settingsVersionLine) versionEl.textContent = _settingsVersionLine;
        renderSettingsUpdateRow();
    }).catch(function() {});
}

// Ratspeak Core has its own version, so it is always shown beside this app's.
function _settingsHostVersionNote(hostVersion) {
    return hostVersion ? 'Ratspeak Core v.' + hostVersion : '';
}

function _settingsLastCheckedText() {
    if (!_settingsLastChecked) return 'Last checked: never';
    var full = RS.kit && RS.kit.time ? RS.kit.time.full(_settingsLastChecked) : new Date(_settingsLastChecked * 1000).toLocaleString();
    return 'Last checked: ' + full;
}

// Only computers check: phones and tablets update from their store, or by hand from a download.
function _settingsUpdatesOffered() {
    return !((typeof isIOS === 'function' && isIOS()) || (typeof isAndroid === 'function' && isAndroid()));
}

function renderSettingsUpdateRow() {
    var label = document.getElementById('settings-update-label');
    var btn = document.getElementById('settings-update-btn');
    if (!label || !btn) return;
    var row = document.getElementById('settings-update-row');
    var group = row && row.closest ? row.closest('.ui-group') : null;
    if (group) group.hidden = !_settingsUpdatesOffered();
    if (!_settingsUpdatesOffered()) return;
    var state = _settingsUpdateState;
    btn.hidden = state === 'current';
    btn.disabled = state === 'checking';
    btn.removeAttribute('aria-busy');
    btn.className = 'ui-btn ui-btn--sm' + (state === 'update' ? ' ui-btn--primary' : '');
    label.title = state === 'failed' ? _settingsUpdateReason : '';
    if (state === 'current') {
        label.textContent = 'You’re up to date.';
    } else if (state === 'update' && _settingsUpdateRelease) {
        label.textContent = 'Version ' + _settingsUpdateRelease.version + ' is available';
        btn.textContent = 'Update';
    } else if (state === 'failed') {
        label.textContent = 'Couldn’t check for updates';
        btn.textContent = 'Try again';
    } else {
        label.textContent = _settingsLastCheckedText();
        if (state === 'checking') {
            btn.setAttribute('aria-busy', 'true');
            btn.innerHTML = '<span class="ui-spin" aria-hidden="true"></span>Checking…';
        } else {
            btn.textContent = 'Check for updates';
        }
    }
}

function _settingsSetUpdateState(state) {
    _settingsUpdateState = state;
    _settingsUpdateCheckInFlight = state === 'checking';
    renderSettingsUpdateRow();
}

// Leaving About forgets the last result; coming back shows when it last checked.
function _settingsResetUpdateRow() {
    if (_settingsUpdateState === 'checking') return;
    _settingsUpdateRelease = null;
    _settingsSetUpdateState('idle');
}

// Each app keeps its own "Last checked"; Ratspeak Core keeps its own beside it.
var SETTINGS_UPDATE_CHECKED_KEY = 'ratspeak_update_last_checked';

function _settingsReadLastChecked() {
    try { return Number(localStorage.getItem(SETTINGS_UPDATE_CHECKED_KEY)) || 0; } catch (_) { return 0; }
}

function _settingsRecordUpdateCheck() {
    _settingsLastChecked = Math.floor(Date.now() / 1000);
    try { localStorage.setItem(SETTINGS_UPDATE_CHECKED_KEY, String(_settingsLastChecked)); } catch (_) {}
}

_settingsLastChecked = _settingsReadLastChecked();

(function() {
    var btn = document.getElementById('settings-update-btn');
    if (!btn) return;
    btn.addEventListener('click', function() {
        if (_settingsUpdateState === 'update' && _settingsUpdateRelease) {
            _settingsShowUpdateAvailable(_settingsUpdateRelease, _settingsNormalizeVersion(_settingsVersionValue));
            return;
        }
        promptRatspeakUpdateCheck(_settingsVersionValue);
    });
})();

function _settingsNormalizeVersion(version) {
    return String(version || '')
        .trim()
        .replace(/^ratspeak\s+/i, '')
        .replace(/^v/i, '')
        .split(/[+\s]/)[0];
}

// A trailing letter is the legacy patch suffix (1.0.34a > 1.0.34); a hyphen starts a pre-release.
function _settingsVersionParts(version) {
    var normalized = _settingsNormalizeVersion(version);
    var dash = normalized.indexOf('-');
    var core = dash < 0 ? normalized : normalized.slice(0, dash);
    return {
        core: core.split('.').map(function(part) {
            var match = String(part || '').match(/^(\d+)([a-z]*)/i);
            return {
                number: match ? parseInt(match[1], 10) : 0,
                suffix: match ? _settingsVersionSuffixRank(match[2]) : 0
            };
        }),
        pre: dash < 0 ? [] : normalized.slice(dash + 1).split('.')
    };
}

function _settingsVersionSuffixRank(suffix) {
    suffix = String(suffix || '').toLowerCase();
    var rank = 0;
    for (var i = 0; i < suffix.length; i++) {
        var code = suffix.charCodeAt(i);
        if (code < 97 || code > 122) continue;
        rank = (rank * 27) + (code - 96);
    }
    return rank;
}

// SemVer 2.0.0 precedence, except digit runs inside an identifier also compare numerically (rc2 < rc10).
function _settingsComparePrerelease(a, b) {
    if (!a.length || !b.length) return a.length === b.length ? 0 : (a.length ? -1 : 1);
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
        if (i >= a.length) return -1;
        if (i >= b.length) return 1;
        var x = a[i].match(/\d+|\D+/g) || [];
        var y = b[i].match(/\d+|\D+/g) || [];
        for (var j = 0; j < Math.max(x.length, y.length); j++) {
            if (j >= x.length) return -1;
            if (j >= y.length) return 1;
            var xn = /^\d/.test(x[j]);
            var yn = /^\d/.test(y[j]);
            if (xn !== yn) return xn ? -1 : 1;
            var xv = xn ? parseInt(x[j], 10) : x[j];
            var yv = yn ? parseInt(y[j], 10) : y[j];
            if (xv > yv) return 1;
            if (xv < yv) return -1;
        }
    }
    return 0;
}

function _settingsCompareVersions(left, right) {
    var a = _settingsVersionParts(left);
    var b = _settingsVersionParts(right);
    var len = Math.max(a.core.length, b.core.length, 3);
    for (var i = 0; i < len; i++) {
        var av = a.core[i] || { number: 0, suffix: 0 };
        var bv = b.core[i] || { number: 0, suffix: 0 };
        if (av.number > bv.number) return 1;
        if (av.number < bv.number) return -1;
        if (av.suffix > bv.suffix) return 1;
        if (av.suffix < bv.suffix) return -1;
    }
    return _settingsComparePrerelease(a.pre, b.pre);
}

// The busy state disables (and so blurs) the button, so dialogs can't restore focus to it themselves.
function _settingsFocusUpdateButton() {
    if (RS.ui && typeof RS.ui.prefersKeyboardFocus === 'function' && !RS.ui.prefersKeyboardFocus()) return;
    var btn = document.getElementById('settings-update-btn');
    if (btn && !btn.disabled && !btn.hidden) btn.focus();
}

function _settingsUpdateError(kind, status) {
    var error = new Error(kind === 'http' ? 'GitHub returned ' + status : 'Unexpected release response');
    error.kind = kind;
    error.status = status;
    return error;
}

function _settingsLatestRelease(signal, url) {
    return fetch(url || RATSPEAK_RELEASE_LATEST_URL, {
        method: 'GET',
        cache: 'no-store',
        signal: signal,
        headers: {
            'Accept': 'application/vnd.github+json'
        }
    }).then(function(resp) {
        if (!resp.ok) throw _settingsUpdateError('http', resp.status);
        return resp.json().catch(function() { throw _settingsUpdateError('bad-response'); });
    }).then(function(data) {
        var latest = _settingsNormalizeVersion(data && (data.tag_name || data.name));
        if (!latest) throw _settingsUpdateError('bad-response');
        return {
            version: latest,
            tag: data && typeof data.tag_name === 'string' ? data.tag_name : '',
            publishedAt: data && typeof data.published_at === 'string' ? data.published_at : '',
            body: data && typeof data.body === 'string' ? data.body : '',
        };
    });
}

// Release notes arrive as Markdown; drop a leading heading that only repeats the version.
function _settingsReleaseNotesBody(body, latestVersion) {
    var text = String(body || '').replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    var heading = i < lines.length ? /^#{1,6}[ \t]+(.+?)[ \t#]*$/.exec(lines[i]) : null;
    if (heading && _settingsNormalizeVersion(heading[1]) === latestVersion) {
        i++;
        while (i < lines.length && !lines[i].trim()) i++;
        text = lines.slice(i).join('\n');
    }
    return text.trim();
}

function _settingsReleaseUrl(tag) {
    return RATSPEAK_RELEASE_TAG_RE.test(tag || '')
        ? RATSPEAK_RELEASES_URL + '/tag/' + encodeURIComponent(tag)
        : RATSPEAK_RELEASES_URL;
}

function _settingsElement(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
}

// The notes are untrusted remote text: they reach the page only through the
// escaping Markdown renderer, and their links get the leaving-app warning.
function _settingsRenderReleaseNotes(notes, body) {
    if (!body) {
        notes.appendChild(_settingsElement('p', 'rs-update-notes-empty', 'No release notes for this version.'));
        return;
    }
    if (!(window.RS && RS.markdown)) {
        notes.classList.add('rs-release-notes-plain');
        notes.textContent = body;
        return;
    }
    var html = RS.markdown.render(body, { links: typeof _messageLinkRanges === 'function' ? _messageLinkRanges : null });
    if (html == null) {
        notes.appendChild(_settingsElement('p', 'rs-update-notes-empty',
            'These notes are too long to show here. Get Update opens them on GitHub.'));
        return;
    }
    notes.innerHTML = html;
    notes.querySelectorAll('.md-spoiler').forEach(function(spoiler) {
        if (typeof _revealMessageSpoiler === 'function') _revealMessageSpoiler(spoiler, true);
    });
    notes.addEventListener('click', function(e) {
        var link = e.target.closest('.rs-message-link[data-url]');
        if (link) {
            e.preventDefault();
            e.stopPropagation();
            if (typeof _confirmExternalLink === 'function') _confirmExternalLink(link.getAttribute('data-url'), link);
            return;
        }
        var copy = e.target.closest('.md-code-copy');
        if (!copy) return;
        e.preventDefault();
        var pre = copy.closest('.md-codeblock') && copy.closest('.md-codeblock').querySelector('.md-pre');
        Promise.resolve(RS.copyText(pre ? pre.textContent : '')).then(function() {
            showToast('Code copied', 'toast-success', 1800);
        }).catch(function() {
            showToast('Could not copy', 'toast-error', 1800);
        });
    });
    notes.addEventListener('mousedown', function(e) {
        if (e.button === 1 && e.target.closest('.rs-message-link')) e.preventDefault();
    });
    notes.addEventListener('auxclick', function(e) {
        var link = e.button === 1 && e.target.closest('.rs-message-link[data-url]');
        if (!link) return;
        e.preventDefault();
        if (typeof _confirmExternalLink === 'function') _confirmExternalLink(link.getAttribute('data-url'), link);
    });
}

function _settingsShowUpdateAvailable(release, currentVersion) {
    return new Promise(function(resolve) {
        var observer = null;
        var built = _rsBuildSheet({
            title: 'Update available',
            ariaLabel: 'Update available',
            size: 'md',
            sheetClass: 'rs-update-sheet',
            nativeBackValue: null,
        }, function() {
            if (observer) observer.disconnect();
            _settingsFocusUpdateButton();
            resolve();
        });
        built.sheet.tabIndex = -1;
        built.overlay.addEventListener('click', function(e) {
            if (e.target === built.overlay) built.dismiss(null);
        });
        built.sheet.setAttribute('aria-describedby', 'rs-update-summary');

        var summary = _settingsElement('div', 'rs-update-summary');
        summary.id = 'rs-update-summary';
        summary.tabIndex = -1;
        summary.appendChild(_settingsElement('div', 'rs-update-version', 'Ratspeak ' + release.version));
        var meta = _settingsElement('div', 'rs-update-meta');
        var published = release.publishedAt ? new Date(release.publishedAt) : null;
        if (published && !isNaN(published.getTime())) {
            var time = _settingsElement('time', null,
                'Released ' + published.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));
            time.setAttribute('datetime', release.publishedAt);
            meta.appendChild(time);
            meta.appendChild(document.createTextNode(' · '));
        }
        meta.appendChild(document.createTextNode("You're on " + currentVersion));
        summary.appendChild(meta);
        built.body.appendChild(summary);

        var section = _settingsElement('section', 'rs-update-notes');
        section.setAttribute('aria-labelledby', 'rs-update-notes-label');
        var label = _settingsElement('h2', 'rs-update-notes-label', "What's new");
        label.id = 'rs-update-notes-label';
        var notes = _settingsElement('div', 'rs-release-notes md');
        section.appendChild(label);
        section.appendChild(notes);
        built.body.appendChild(section);
        _settingsRenderReleaseNotes(notes, _settingsReleaseNotesBody(release.body, release.version));

        built.footer.appendChild(_settingsElement('p', 'rs-update-footnote',
            "For privacy, Ratspeak doesn't update itself. Get Update opens the release on GitHub."));
        var closeBtn = _settingsElement('button', 'rs-dialog-cancel', 'Close');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', function() { built.dismiss(null); });
        var getBtn = _settingsElement('button', 'rs-dialog-confirm', 'Get Update');
        getBtn.type = 'button';
        getBtn.addEventListener('click', function() {
            var failure = 'Could not open GitHub';
            RS.openExternalUrl(_settingsReleaseUrl(release.tag)).then(function(opened) {
                if (opened) built.dismiss(null);
                else showToast(failure, 'toast-error', 3500);
            }).catch(function() {
                showToast(failure, 'toast-error', 3500);
            });
        });
        built.footer.appendChild(closeBtn);
        built.footer.appendChild(getBtn);

        // The body is the only scroller; it becomes a labelled tab stop only when it scrolls.
        function syncScroller() {
            var body = built.body;
            if (body.scrollHeight > body.clientHeight + 1) {
                body.setAttribute('tabindex', '0');
                body.setAttribute('role', 'region');
                body.setAttribute('aria-label', "What's new in " + release.version);
            } else {
                body.removeAttribute('tabindex');
                body.removeAttribute('role');
                body.removeAttribute('aria-label');
            }
            notes.querySelectorAll('.md-pre').forEach(function(pre) {
                if (typeof _syncCodeBlockFocus === 'function') _syncCodeBlockFocus(pre);
            });
        }

        built.sheet.addEventListener('keydown', function(e) {
            if (e.key === 'Escape') {
                e.stopPropagation();
                built.dismiss(null);
                return;
            }
            if (e.key !== 'Tab') return;
            var focusable = Array.prototype.filter.call(
                built.sheet.querySelectorAll('a[href], button:not(:disabled), [tabindex="0"]'),
                function(el) { return el.offsetParent !== null || el === built.body; }
            );
            if (!focusable.length) return;
            var first = focusable[0];
            var last = focusable[focusable.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === summary)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        });

        RS.gestures.attachDragDismiss(built.sheet, {
            axis: 'y',
            blockIfScrolled: true,
            skipIf: function(e) {
                return !!(e.target.closest('button') || e.target.closest('a') || e.target.closest('.md-pre'));
            },
            parallaxOverlay: built.overlay,
            onCommit: function() { built.dismiss(null); }
        });

        built.present();
        syncScroller();
        if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(syncScroller);
            observer.observe(built.body);
            observer.observe(notes);
        }
        summary.focus({ preventScroll: true });
    });
}

function _settingsUpdateFailureReason(err) {
    if (err && err.kind === 'bad-response') return 'GitHub sent an unexpected response. Try again later.';
    if (err && err.kind === 'http' && (err.status === 403 || err.status === 429)) {
        return 'GitHub is limiting requests right now. Try again in a few minutes.';
    }
    return 'Check your internet connection and try again.';
}

// About says when Ratspeak Core's latest release is newer than the one running; it updates
// itself, so the notice opens it. Its check failing leaves Ratspeak's result alone.
function _settingsCheckNetworkUpdate(signal) {
    if (!_settingsHostVersion) return Promise.resolve();
    return _settingsLatestRelease(signal, RATSPEAK_CORE_RELEASE_LATEST_URL).then(function(release) {
        _settingsNetworkRelease = RATSPEAK_CORE_TAG_RE.test(release.tag) ? { version: release.version } : null;
        renderSettingsNetworkUpdate();
    }, function(err) {
        window.RS.diag('warn', '[settings] Ratspeak Core update check failed:', err);
    });
}

function renderSettingsNetworkUpdate() {
    var notice = document.getElementById('settings-network-update');
    var text = document.getElementById('settings-network-update-text');
    if (!notice || !text) return;
    var release = _settingsNetworkRelease;
    var current = _settingsNormalizeVersion(_settingsHostVersion);
    var newer = !!(release && current && _settingsCompareVersions(release.version, current) > 0);
    notice.hidden = !newer;
    text.textContent = newer ? 'Ratspeak Core ' + release.version + ' is available. You have ' + current + '.' : '';
}

function checkRatspeakUpdate(currentVersion) {
    currentVersion = _settingsNormalizeVersion(currentVersion || _settingsVersionValue);
    if (!currentVersion) {
        _settingsUpdateReason = "Ratspeak couldn't read its own version. Restart the app and try again.";
        _settingsSetUpdateState('failed');
        return Promise.resolve();
    }

    _settingsSetUpdateState('checking');
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timeoutId = setTimeout(function() {
        if (controller) controller.abort();
    }, 12000);
    var signal = controller ? controller.signal : undefined;
    var network = _settingsCheckNetworkUpdate(signal);

    var own = _settingsLatestRelease(signal).then(function(release) {
        _settingsRecordUpdateCheck();
        if (_settingsCompareVersions(release.version, currentVersion) > 0) {
            _settingsUpdateRelease = release;
            _settingsSetUpdateState('update');
        } else {
            // "You're up to date": the row says it in place of a dialog.
            _settingsSetUpdateState('current');
        }
        _settingsFocusUpdateButton();
    }, function(err) {
        window.RS.diag('warn', '[settings] update check failed:', err);
        _settingsUpdateReason = _settingsUpdateFailureReason(err);
        _settingsSetUpdateState('failed');
        _settingsFocusUpdateButton();
    });
    return Promise.all([own, network]).then(function() { clearTimeout(timeoutId); });
}

function promptRatspeakUpdateCheck(currentVersion) {
    if (_settingsUpdateCheckInFlight || !_settingsUpdatesOffered()) return;
    rsConfirm({
        title: 'Check for updates?',
        message: 'Checking for the latest version requires an internet connection and will compare your version with the current available version.',
        confirmText: 'Continue',
        cancelText: 'Cancel'
    }).then(function(ok) {
        if (!ok) return;
        return checkRatspeakUpdate(currentVersion);
    });
}

var SETTINGS_DEFAULT_PANEL_ID = 'panel-settings-general';
var _settingsSectionNavBound = false;
var _settingsSectionResizeBound = false;
var _settingsMobileBackBound = false;
var _settingsMobileDetailActive = false;
var _settingsShownPanelId = '';

function _settingsDetailModeActive() {
    return !!(window.matchMedia && window.matchMedia('(min-width: 769px)').matches);
}

function _settingsMobileModeActive() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 768px)').matches);
}

function _settingsPanelAvailable(panel) {
    return !!(panel && !panel.hidden && panel.style.display !== 'none');
}

function _settingsNavItems() {
    return document.querySelectorAll('#view-settings .settings-nav-item[data-settings-panel]');
}

function _settingsFirstAvailablePanelId() {
    var items = document.querySelectorAll('#settings-section-nav [data-settings-panel]');
    for (var i = 0; i < items.length; i++) {
        var panelId = items[i].dataset.settingsPanel;
        if (_settingsPanelAvailable(document.getElementById(panelId))) return panelId;
    }
    return SETTINGS_DEFAULT_PANEL_ID;
}

function syncSettingsNavVisibility() {
    var activeHidden = false;
    _settingsNavItems().forEach(function(item) {
        var available = _settingsPanelAvailable(document.getElementById(item.dataset.settingsPanel));
        item.hidden = !available;
        if (!available && item.getAttribute('aria-current') === 'page') activeHidden = true;
    });
    if (activeHidden) {
        selectSettingsSection(_settingsFirstAvailablePanelId(), { skipStore: true });
    }
}

function selectSettingsSection(panelId, opts) {
    opts = opts || {};
    var panel = document.getElementById(panelId);
    if (!_settingsPanelAvailable(panel)) {
        panelId = _settingsFirstAvailablePanelId();
        panel = document.getElementById(panelId);
    }
    if (!panel) return;

    var changed = _settingsShownPanelId !== panelId;
    if (changed && panelId === 'panel-settings-about') _settingsResetUpdateRow();
    _settingsShownPanelId = panelId;

    document.querySelectorAll('#view-settings .settings-panel').forEach(function(el) {
        el.classList.toggle('settings-panel-selected', el.id === panelId);
    });

    var activeItem = null;
    document.querySelectorAll('#settings-section-nav [data-settings-panel]').forEach(function(item) {
        var selected = item.dataset.settingsPanel === panelId;
        if (selected) {
            item.setAttribute('aria-current', 'page');
            activeItem = item;
        } else {
            item.removeAttribute('aria-current');
        }
    });

    var title = document.getElementById('settings-detail-title');
    var mobileTitle = document.getElementById('settings-mobile-detail-title');
    if (activeItem) {
        var settingsTitle = activeItem.dataset.settingsTitle || activeItem.textContent.trim();
        if (title) title.textContent = settingsTitle;
        if (mobileTitle) mobileTitle.textContent = settingsTitle;
    }

    if (changed) {
        var pane = document.querySelector('#view-settings .settings-detail-pane');
        if (pane) pane.scrollTop = 0;
    }

    if (!opts.skipStore) {
        try { localStorage.setItem('ratspeak_settings_section', panelId); } catch(e) {}
    }

    if (opts.showMobileDetail) _settingsMobileDetailActive = true;
    syncSettingsMobileLayout();
}

function initSettingsSectionNav() {
    var view = document.getElementById('view-settings');
    if (!view) return;

    if (!_settingsSectionNavBound) {
        _settingsNavItems().forEach(function(item) {
            item.addEventListener('click', function() {
                selectSettingsSection(item.dataset.settingsPanel, { showMobileDetail: _settingsMobileModeActive() });
            });
        });
        _settingsSectionNavBound = true;
    }

    if (!_settingsMobileBackBound) {
        var backBtn = document.getElementById('settings-mobile-back-btn');
        if (backBtn) {
            backBtn.addEventListener('click', showSettingsMobileSectionIndex);
            _settingsMobileBackBound = true;
        }
    }

    // Only width selects the section layout; entering Settings re-syncs it.
    if (!_settingsSectionResizeBound) {
        watchViewLayout('settings', function() {
            var active = document.querySelector('#settings-section-nav [aria-current="page"]');
            selectSettingsSection(active ? active.dataset.settingsPanel : _settingsFirstAvailablePanelId(), { skipStore: true });
        });
        _settingsSectionResizeBound = true;
    }

    syncSettingsNavVisibility();
    var selected = SETTINGS_DEFAULT_PANEL_ID;
    try {
        selected = localStorage.getItem('ratspeak_settings_section') || selected;
    } catch(e) {}
    // Sections that moved in 1.1 land on their new home.
    if (selected === 'panel-settings-system') selected = 'panel-settings-storage';
    if (selected === 'panel-settings-channels') selected = 'panel-settings-general';
    if (selected === 'panel-settings-identity') selected = 'panel-settings-general';
    // The messenger's Data is Storage; Developer is in Ratspeak Core.
    if (selected === 'panel-settings-data') selected = 'panel-settings-storage';
    if (selected === 'panel-settings-developer') selected = 'panel-settings-network';
    selectSettingsSection(selected, { skipStore: true });
    if (_settingsMobileModeActive()) _settingsMobileDetailActive = false;
    syncSettingsMobileLayout();
}

function syncSettingsMobileLayout() {
    var page = document.getElementById('settings-page');
    if (!page) return;
    var mobile = _settingsMobileModeActive();
    var open = mobile && _settingsMobileDetailActive;
    page.classList.toggle('settings-mobile-detail-active', open);
    var detail = page.querySelector('.settings-detail-pane');
    var pane = page.querySelector('.settings-nav-pane');
    if (detail) detail.classList.toggle('is-open', open);
    if (pane) pane.classList.toggle('is-covered', open);
}

function isSettingsMobileDetailActive() {
    return _settingsMobileModeActive() && _settingsMobileDetailActive;
}

function showSettingsMobileSectionIndex(opts) {
    opts = opts || {};
    _settingsMobileDetailActive = false;
    syncSettingsMobileLayout();
    if (_settingsMobileModeActive()) {
        var scroller = document.querySelector('#view-settings .settings-nav-pane .ui-pane-scroll');
        if (scroller) scroller.scrollTop = 0;
        if (opts.restoreFocus !== false) {
            var activeItem = document.querySelector('#view-settings .settings-index [data-settings-panel="' + _settingsShownPanelId + '"]');
            if (activeItem) requestAnimationFrame(function() { activeItem.focus({ preventScroll: true }); });
        }
    }
}

// Settings › Network: the network's status from the shell's store, then where
// its settings are. Its own toggles mark their way busy until they land.
var _settingsNet = { listening: false, bound: false, busy: {} };

function _settingsNetModel() {
    var m = typeof RS.netStatusModel === 'function' ? RS.netStatusModel() : null;
    if (m) m.ways.forEach(function(w) { if (_settingsNet.busy[w.kind]) w.busy = true; });
    return m;
}

function _settingsNetListen() {
    if (_settingsNet.listening) return;
    _settingsNet.listening = true;
    if (typeof RS.onNetStatus === 'function') { RS.onNetStatus(renderSettingsNetStatus); return; }
    // The store reads the same event; repaint once it has.
    Promise.resolve(RS.listen('network_status', function() { setTimeout(renderSettingsNetStatus, 0); })).catch(function() {});
}

function renderSettingsNetStatus() {
    var group = document.getElementById('settings-net-status');
    var ns = RS.kit && RS.kit.netStatus;
    if (!group || !ns) return;
    _settingsNetListen();
    var m = _settingsNetModel();
    if (!m || (typeof isViewActive === 'function' && !isViewActive('settings'))) return;
    var opts = { form: 'inline' };
    if (group.querySelector('.ui-netstatus')) ns.update(group, m, opts);
    else group.insertAdjacentHTML('afterbegin', ns.render(m, opts));
    if (_settingsNet.bound) return;
    _settingsNet.bound = true;
    ns.bind(group, {
        model: function() { return _settingsNetModel() || ns.model(null); },
        open: function(route, arg) {
            if (route === 'app') return RS.openNetworkApp ? RS.openNetworkApp() : null;
            return settingsOpenNetwork(route, arg);
        },
        announce: function() { if (typeof tryTriggerAnnounce === 'function') tryTriggerAnnounce(); },
        busy: function(kind, on) {
            if (on) _settingsNet.busy[kind] = true;
            else delete _settingsNet.busy[kind];
            renderSettingsNetStatus();
        }
    });
}

// Ratspeak Core opens at the place that owns a setting.
function settingsOpenNetwork(route, arg) {
    if (RS.openNetworkRoute) return RS.openNetworkRoute(route, arg || null);
    return RS.openNetworkApp ? RS.openNetworkApp() : Promise.resolve();
}

document.addEventListener('click', function(event) {
    var trigger = event.target && event.target.closest ? event.target.closest('#view-settings [data-network-route]') : null;
    if (!trigger || trigger.disabled) return;
    event.preventDefault();
    settingsOpenNetwork(trigger.getAttribute('data-network-route'), trigger.getAttribute('data-network-arg'));
});

// Loads before identity.js — cross-file calls MUST use typeof guards.
// opts.onClose: the card has gone (your face in the phone heads keeps aria-expanded with it).
function openActiveIdentityContactCard(opts) {
    var identityHash = null;
    if (typeof activeIdentityHash !== 'undefined' && activeIdentityHash) {
        identityHash = activeIdentityHash;
    } else if (typeof activeIdentity === 'function') {
        var active = activeIdentity();
        identityHash = active && active.hash ? active.hash : null;
    }
    if (typeof openIdentityShareScreen === 'function') {
        openIdentityShareScreen(identityHash, opts);
    } else if (window.RSContactCard && typeof window.RSContactCard.openIdentityShareScreen === 'function') {
        window.RSContactCard.openIdentityShareScreen(identityHash, opts);
    } else if (typeof showToast === 'function') {
        showToast('Contact card is not ready yet', 'toast-warning', 2500);
    }
}

function settingsCurrentActiveIdentity() {
    if (typeof activeIdentity === 'function') {
        var active = activeIdentity();
        if (active) return active;
    }
    if (typeof activeIdentityHash !== 'undefined' && activeIdentityHash && typeof identityByHash === 'function') {
        return identityByHash(activeIdentityHash);
    }
    return null;
}

function syncSettingsIdentityActions() {
    var active = settingsCurrentActiveIdentity();
    var value = document.getElementById('settings-identity-value');
    if (!value) return;
    var activeName = active && typeof identityDisplayName === 'function'
        ? identityDisplayName(active)
        : (active && (active.display_name || active.nickname || ''));
    value.textContent = active ? (activeName || 'Unnamed') : '';
}
window.syncSettingsIdentityActions = syncSettingsIdentityActions;

function settingsCurrentStatusValue() {
    if (typeof resolveActiveProfileStatus === 'function') {
        return String(resolveActiveProfileStatus() || '').trim();
    }
    return '';
}

function syncSettingsIdentityStatus() {
    syncSettingsIdentityActions();
}

(function() {
    var row = document.getElementById('settings-open-identity');
    if (row) row.addEventListener('click', function() {
        if (typeof openIdentityPage === 'function') openIdentityPage();
        else switchView('identity');
    });
})();

var PROFILE_STATUS_MAX_BYTES = 50;
var _activeProfileStatus = '';

function profileStatusFromPayload(data) {
    if (!data || typeof data !== 'object') return null;
    if (Object.prototype.hasOwnProperty.call(data, 'status')) {
        return data.status == null ? '' : String(data.status);
    }
    if (Object.prototype.hasOwnProperty.call(data, 'profile_status')) {
        return data.profile_status == null ? '' : String(data.profile_status);
    }
    return null;
}

function profileStatusByteLength(value) {
    value = value || '';
    if (typeof RS !== 'undefined' && RS.text && typeof RS.text.utf8Length === 'function') {
        return RS.text.utf8Length(value);
    }
    if (window.TextEncoder) return new TextEncoder().encode(value).length;
    return new Blob([value]).size;
}

function trimProfileStatusToByteLimit(value, limit) {
    value = String(value || '');
    limit = limit || PROFILE_STATUS_MAX_BYTES;
    if (profileStatusByteLength(value) <= limit) return value;
    if (typeof RS !== 'undefined' && RS.text && typeof RS.text.truncateUtf8 === 'function') {
        return RS.text.truncateUtf8(value, limit);
    }

    var out = '';
    var bytes = 0;
    for (var i = 0; i < value.length;) {
        var code = value.charCodeAt(i);
        var ch = value.charAt(i);
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < value.length) {
            var next = value.charCodeAt(i + 1);
            if (next >= 0xDC00 && next <= 0xDFFF) {
                ch = value.substring(i, i + 2);
                i += 2;
            } else {
                i++;
            }
        } else {
            i++;
        }
        var chBytes = profileStatusByteLength(ch);
        if (bytes + chBytes > limit) break;
        out += ch;
        bytes += chBytes;
    }
    return out;
}

function resolveActiveProfileStatus(explicitStatus) {
    if (typeof explicitStatus === 'string') return trimProfileStatusToByteLimit(explicitStatus, PROFILE_STATUS_MAX_BYTES);
    if (typeof activeIdentity === 'function') {
        var active = activeIdentity();
        var activeStatus = profileStatusFromPayload(active);
        if (activeStatus !== null) return trimProfileStatusToByteLimit(activeStatus, PROFILE_STATUS_MAX_BYTES);
    }
    if (typeof lxmfIdentity !== 'undefined' && lxmfIdentity) {
        var lxmfStatus = profileStatusFromPayload(lxmfIdentity);
        if (lxmfStatus !== null) return trimProfileStatusToByteLimit(lxmfStatus, PROFILE_STATUS_MAX_BYTES);
    }
    return _activeProfileStatus || '';
}

function renderActiveProfileStatus(status) {
    syncSettingsIdentityStatus();
}

function setActiveProfileStatus(status) {
    _activeProfileStatus = trimProfileStatusToByteLimit(status || '', PROFILE_STATUS_MAX_BYTES);
    renderActiveProfileStatus(_activeProfileStatus);

    if (typeof activeIdentity === 'function') {
        var active = activeIdentity();
        if (active) active.status = _activeProfileStatus;
    }
    if (typeof lxmfIdentity !== 'undefined' && lxmfIdentity) {
        lxmfIdentity.status = _activeProfileStatus;
    }
}

function syncActiveProfileStatusFromPayload(data) {
    var status = profileStatusFromPayload(data);
    if (status !== null) setActiveProfileStatus(status);
    else renderActiveProfileStatus(_activeProfileStatus);
}

function updateHeaderIdentity(hash, displayName, status) {
    setActiveProfileStatus(resolveActiveProfileStatus(status));
    if (hash && window.RS && RS.shell) {
        RS.shell.setIdentity(hash, displayName || RS.privateStorage.getItem('ratspeak_identity_name') || 'Unnamed');
    }
}

if (_cachedIdentityHash) updateHeaderIdentity(_cachedIdentityHash);

RS.invoke('api_identity').then(function(data) {
    if (data.exists === false) return;

    try {
        if (data.display_name) {
            RS.privateStorage.setItem('ratspeak_identity_name', data.display_name);
        }
        if (data.lxmf_destination) {
            updateHeaderIdentity(data.lxmf_destination, data.display_name, profileStatusFromPayload(data));
            RS.privateStorage.setItem('ratspeak_identity_hash', data.lxmf_destination);
        }
        if (data.hash) {
            lxmfIdentityHash = data.hash;
        }
    } catch(e) {
        window.RS.diag('error', '[Settings] Error processing identity data:', e);
    }
}).catch(function(err) {
    window.RS.diag('error', '[Settings] Failed to load identity:', err);
});

var portEl = document.getElementById('settings-port');
if (portEl) {
    portEl.textContent = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
}

// Identity switches reload conversations themselves; skip the duplicate here.
RS.listen('lxmf_identity', function(data) {
    var h = data.lxmf_hash || data.hash;
    if (h) {
        if (data.display_name) RS.privateStorage.setItem('ratspeak_identity_name', data.display_name);
        updateHeaderIdentity(h, data.display_name, profileStatusFromPayload(data));
        RS.privateStorage.setItem('ratspeak_identity_hash', h);
        if (!window._identitySwitchInProgress && typeof loadConversations === 'function') {
            loadConversations();
        }
    } else {
        syncActiveProfileStatusFromPayload(data);
    }
});

var _announceLabels = {
    0: 'Never',
    900: '15 minutes',
    1800: '30 minutes',
    3600: '1 hour'
};

function _announceLabel(secs) {
    secs = parseInt(secs, 10) || 0;
    if (_announceLabels[secs] !== undefined) return _announceLabels[secs];
    if (secs <= 0) return 'Never';
    var hours = secs / 3600;
    if (hours >= 1 && hours === Math.floor(hours)) return hours + ' hours';
    return Math.round(secs / 60) + ' minutes';
}

// An inline select's value: the visible words and the stored value.
function _settingsSetSelectValue(select, text, value) {
    if (!select) return;
    var v = select.querySelector('.v');
    if (v) v.textContent = text;
    else select.textContent = text;
    if (value !== undefined) select.setAttribute('data-value', value);
    var label = select.getAttribute('data-label') || (select.getAttribute('aria-label') || '').split(':')[0];
    select.setAttribute('data-label', label);
    select.setAttribute('aria-label', label + ': ' + text);
}

// One menu for every inline select: a trailing check on the current value.
function _settingsOpenSelect(select, title, choices, current, onPick) {
    if (!select || !RS.kit || typeof RS.kit.menu !== 'function') return;
    RS.kit.menu(select, {
        title: title,
        items: choices.map(function(choice) {
            if (choice.separator) return { separator: true };
            return {
                label: choice.label,
                hint: choice.hint,
                checked: String(choice.value) === String(current),
                onSelect: function() { onPick(choice.value); }
            };
        })
    });
}

// Privacy › Announces: how often you announce, and whether announces say you run Ratspeak.
function settingsPickAutoAnnounce(select) {
    var current = parseInt(select.getAttribute('data-value'), 10);
    if (isNaN(current)) current = 3600;
    var preset = [0, 900, 1800, 3600].indexOf(current) !== -1;
    _settingsOpenSelect(select, 'Auto-announce', [
        { label: 'Never', value: '0', hint: 'Announce only when you choose.' },
        { label: '15 minutes', value: '900' },
        { label: '30 minutes', value: '1800' },
        { label: '1 hour', value: '3600' },
        { separator: true },
        { label: preset ? 'Custom…' : 'Custom: ' + _announceLabel(current), value: 'custom', hint: 'Between 1 and 48 hours.' }
    ], preset ? String(current) : 'custom', function(val) {
        var pending = val === 'custom'
            ? rsPrompt({
                title: 'Custom interval',
                message: 'Hours between announces, from 1 to 48.',
                placeholder: 'e.g. 2',
                confirmText: 'Set'
            }).then(function(input) {
                if (input === null || String(input).trim() === '') return null;
                var hours = parseInt(input, 10);
                if (isNaN(hours) || hours < 1) hours = 1;
                if (hours > 48) hours = 48;
                return hours * 3600;
            })
            : Promise.resolve(parseInt(val, 10));
        return pending.then(function(interval) {
            if (interval === null || interval === undefined || interval === current) return;
            _settingsSetSelectValue(select, _announceLabel(interval), interval);
            return RS.invoke('set_auto_announce', { interval: interval }).catch(function(err) {
                _settingsSetSelectValue(select, _announceLabel(current), current);
                showToast((err && err.message) || 'Could not change Auto-announce', 'toast-error', 5000);
            });
        });
    });
}

function initAnnounceSettings() {
    var select = document.getElementById('auto-announce-select');
    if (select && !select._announceBound) {
        select._announceBound = true;
        select.addEventListener('click', function() { settingsPickAutoAnnounce(select); });
    }
    var usage = document.getElementById('announce-ratspeak-usage-toggle');
    if (usage && !usage._announceBound) {
        usage._announceBound = true;
        usage.addEventListener('change', function() {
            var enabled = !!usage.checked;
            RS.invoke('set_announce_ratspeak_usage', { enabled: enabled }).then(function(data) {
                if (data && data.enabled !== undefined) usage.checked = !!data.enabled;
            }, function(err) {
                usage.checked = !enabled;
                showToast((err && err.message) || 'Could not change Announce Ratspeak features', 'toast-error', 5000);
            });
        });
    }
}

RS.listen('auto_announce_updated', function(data) {
    applyAppSettingsPayload({ auto_announce_interval: data && data.interval });
});

function applyAppSettingsPayload(data) {
    if (!data) return;
    var interval = data.auto_announce_interval !== undefined ? data.auto_announce_interval : data.interval;
    var announce = document.getElementById('auto-announce-select');
    if (announce && interval !== undefined) {
        var secs = parseInt(interval, 10) || 0;
        _settingsSetSelectValue(announce, _announceLabel(secs), secs);
    }
    var usageToggle = document.getElementById('announce-ratspeak-usage-toggle');
    if (usageToggle && data.announce_ratspeak_usage !== undefined) usageToggle.checked = !!data.announce_ratspeak_usage;
    if (data.haptics_enabled !== undefined) {
        adoptHapticsEnabled(data.haptics_enabled);
        var hapticsToggle = document.getElementById('haptics-enabled-toggle');
        if (hapticsToggle) hapticsToggle.checked = getHapticsEnabled();
    }
    if (data.hide_known_spam_peers !== undefined) {
        adoptHideKnownSpamPeersFromBackend(data.hide_known_spam_peers);
    }
    if (data.paper_messages_enabled !== undefined) {
        adoptPaperMessagesFromBackend(data.paper_messages_enabled);
    }
    var lxmfLimitToggle = document.getElementById('lxmf-limit-1mb-toggle');
    if (lxmfLimitToggle && data.lxmf_limit_1mb !== undefined) {
        lxmfLimitToggle.checked = !!data.lxmf_limit_1mb;
    }
    var keepTryingToggle = document.getElementById('lxmf-keep-trying-toggle');
    if (keepTryingToggle && data.lxmf_keep_trying !== undefined) {
        keepTryingToggle.checked = !!data.lxmf_keep_trying;
    }
    if (data.text_scale_percent !== undefined && RS.textScale) {
        RS.textScale.commit(data.text_scale_percent);
    }
    if (RS.appearance && data.conversation_background !== undefined) {
        RS.appearance.commitBackground(data.conversation_background);
    }
    if (RS.appearance && (data.theme_family !== undefined || data.theme_mode !== undefined)) {
        var appearance = RS.appearance.get();
        RS.appearance.commit(
            data.theme_family !== undefined ? data.theme_family : appearance.family,
            data.theme_mode !== undefined ? data.theme_mode : appearance.preference
        );
        syncAppearanceControls();
    }
    if (data.developer_mode !== undefined) {
        adoptDeveloperModeFromBackend(data.developer_mode);
    }
    if (data.window_decorations !== undefined) {
        adoptWindowDecorationsFromBackend(data.window_decorations);
    }
    if (data.channel_hosting_enabled !== undefined) {
        adoptChannelHostingFromBackend(data.channel_hosting_enabled);
    }
    if (typeof RS.adoptUiState === 'function') RS.adoptUiState(data);
}

function loadAppSettings() {
    return RS.invoke('api_app_settings').then(applyAppSettingsPayload).catch(function() {});
}

(function() {
    var lxmfLimitToggle = document.getElementById('lxmf-limit-1mb-toggle');
    var keepTryingToggle = document.getElementById('lxmf-keep-trying-toggle');
    initHideKnownSpamPeersToggle();
    initPaperMessagesToggle();
    initMessageTitlesToggle();
    initAnnounceSettings();
    initShutDownAction();
    RS.invoke('api_app_settings').then(applyAppSettingsPayload).catch(function() {});
    if (lxmfLimitToggle) {
        lxmfLimitToggle.addEventListener('change', function() {
            var enabled = !!lxmfLimitToggle.checked;
            RS.invoke('set_lxmf_limit_1mb', { enabled: enabled })
                .then(applyAppSettingsPayload)
                .catch(function(error) {
                    lxmfLimitToggle.checked = !enabled;
                    showToast((error && error.message) || 'Could not update the message limit', 'toast-error', 8000);
                });
        });
    }
    if (keepTryingToggle) {
        keepTryingToggle.addEventListener('change', function() {
            var enabled = !!keepTryingToggle.checked;
            RS.invoke('set_lxmf_keep_trying', { enabled: enabled })
                .then(applyAppSettingsPayload)
                .catch(function(error) {
                    keepTryingToggle.checked = !enabled;
                    showToast((error && error.message) || 'Could not update Keep trying to send', 'toast-error', 8000);
                });
        });
    }
})();

RS.listen('app_settings_updated', applyAppSettingsPayload);

function _settingsNotificationActionForState(state) {
    if (state === 'granted') return { hidden: false, disabled: false, label: 'Review' };
    if (state === 'prompt') return { hidden: false, disabled: false, label: 'Allow' };
    if (state === 'denied') return { hidden: false, disabled: false, label: 'Open Settings' };
    return { hidden: false, disabled: true, label: 'Unavailable' };
}

function _settingsNotificationPresentation(enabled, state) {
    if (!enabled) return { hidden: true, disabled: true, label: 'Allow' };
    return _settingsNotificationActionForState(state);
}

var NOTIFICATION_PREVIEW_LABELS = {
    name_and_message: 'Name and message',
    name_only: 'Name only',
    neither: 'Neither'
};

// What message alerts show. The host stores it; Ratspeak
// applies it to every alert it posts. Returns the row's controls.
// Previews, the same on every platform: Neither, the default, is one counted alert
// naming no one; Name only counts per conversation under the sender's name; Name and message shows the
// text, so choosing it asks first.
var NOTIFICATION_PREVIEW_WARNING = 'Message text will show on your lock screen and in notifications, where anyone holding your device can read it.';

// Resolves true once the person confirms showing message text, false if they cancel.
function _confirmMessageText() {
    return new Promise(function(resolve) {
        var answered = false;
        var built = RS.kit.dialog({
            title: 'Show message text?',
            className: 'notification-preview-warning',
            body: '<p>' + RS.kit.esc(NOTIFICATION_PREVIEW_WARNING) + '</p>',
            foot: '<button type="button" class="ui-btn ui-btn--quiet" data-ui-close>Cancel</button>' +
                '<button type="button" class="ui-btn ui-btn--primary" data-preview-confirm>Show messages</button>',
            focus: '[data-preview-confirm]',
            onClose: function() { if (!answered) resolve(false); }
        });
        built.q('[data-preview-confirm]').addEventListener('click', function() {
            answered = true;
            resolve(true);
            built.close(true);
        });
    });
}

function _initNotificationPreview(row, badge) {
    function show(value) {
        var known = Object.prototype.hasOwnProperty.call(NOTIFICATION_PREVIEW_LABELS, value);
        var preview = known ? value : 'neither';
        _settingsSetSelectValue(badge, NOTIFICATION_PREVIEW_LABELS[preview], preview);
    }
    badge.addEventListener('click', function() {
        var previous = badge.getAttribute('data-value') || 'neither';
        _settingsOpenSelect(badge, 'Previews', [
            { label: 'Name and message', value: 'name_and_message' },
            { label: 'Name only', value: 'name_only', hint: '“Message from Alice.” without the text.' },
            { label: 'Neither', value: 'neither', hint: 'Just “New message received.” A call always shows who is calling.' }
        ], previous, function(value) {
            if (!value || value === previous) return;
            var confirmed = value === 'name_and_message' ? _confirmMessageText() : Promise.resolve(true);
            return confirmed.then(function(yes) {
                if (!yes) {
                    show(previous);
                    return;
                }
                show(value);
                return RS.invoke('set_notification_preview', { preview: value }).then(function(settings) {
                    show(settings && settings.preview);
                }, function(err) {
                    show(previous);
                    showToast(toastErrorCopy(err, 'Could not change previews'), 'toast-error', 4000);
                });
            });
        });
    });
    return {
        show: show,
        visible: function(enabled) { row.hidden = !enabled; }
    };
}

// Hide callers (off by default): a call's alert says only that someone calls, on every platform and in
// every app. The host keeps it beside Previews, so the terminal Ratspeak follows it too.
function _initHideCallers(row, toggle) {
    // Shown while alerts are on, once the host answers.
    var known = false;
    var shown = false;
    function paint() { row.hidden = !(known && shown); }
    toggle.addEventListener('change', function() {
        var wanted = !!toggle.checked;
        RS.invoke('set_hide_callers', { enabled: wanted }).then(function(settings) {
            toggle.checked = !!(settings && settings.hide_callers);
        }, function(err) {
            toggle.checked = !wanted;
            showToast(toastErrorCopy(err, 'Could not change Hide callers'), 'toast-error', 4000);
        });
    });
    return {
        show: function(hidden) {
            toggle.checked = !!hidden;
            known = true;
            paint();
        },
        visible: function(enabled) {
            shown = !!enabled;
            paint();
        }
    };
}

// iPhone and iPad: Ratspeak Core posts Ratspeak's alerts, so when iOS keeps it from posting, Ratspeak says
// where to turn them on. Core tells the host what iOS decided.
function _initCoreAlerts(row, open) {
    var off = false;
    var shown = false;
    function paint() { row.hidden = !(off && shown); }
    open.addEventListener('click', function() {
        if (RS.openNetworkApp) RS.openNetworkApp();
    });
    return {
        show: function(settings) {
            off = !!settings && settings.core_alerts === false;
            paint();
        },
        visible: function(enabled) {
            shown = !!enabled;
            paint();
        }
    };
}

// Android 14+ grants the lock-screen ring (a call's full-screen intent) only to calling and alarm apps,
// and the person may withhold it: without it a call rings as a pop-up for 60 s. Ratspeak asks once, here,
// while alerts are on; Allow opens Android's setting, Not now stops asking. A return re-reads it.
var CALL_LOCK_SCREEN_ASKED = 'ratspeak_call_lock_screen_asked';

function _initCallLockScreen(row, allow, later) {
    var bridge = window.RatspeakAndroid;
    if (!bridge || typeof bridge.fullScreenCallsAllowed !== 'function') return { visible: function() {} };
    var shown = false;
    function dismissed() {
        try { return localStorage.getItem(CALL_LOCK_SCREEN_ASKED) === '1'; } catch (_) { return false; }
    }
    function paint() {
        var allowed = true;
        try { allowed = bridge.fullScreenCallsAllowed() !== false; } catch (_) {}
        row.hidden = !(shown && !allowed && !dismissed());
    }
    allow.addEventListener('click', function() {
        try { bridge.openFullScreenCallSettings(); } catch (_) {}
    });
    later.addEventListener('click', function() {
        try { localStorage.setItem(CALL_LOCK_SCREEN_ASKED, '1'); } catch (_) {}
        paint();
    });
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible') paint();
    });
    return {
        visible: function(enabled) {
            shown = !!enabled;
            paint();
        }
    };
}

// Existing installs get the same one-time, visible OS prompt as new ones. On iPhone, Ratspeak
// Network posts Ratspeak's alerts, so Ratspeak never asks.
function requestNotificationPermissionIfEnabled() {
    if (typeof isTauriMobile !== 'function' || !isTauriMobile()) return;
    if (window.__RATSPEAK_IOS__ === true) return;
    if (typeof rsNotify === 'undefined' || !rsNotify.available()) return;
    RS.invoke('api_notification_settings').then(function(data) {
        if (!data || data.enabled !== true) return;
        rsNotify.setEnabled(true);
        return rsNotify.permissionState().then(function(state) {
            if (state === 'prompt') return rsNotify.requestPermission();
        });
    }).catch(function() {});
}

(function() {
    var _notifRow = document.getElementById('settings-row-notifications');
    var _notifToggle = document.getElementById('desktop-notifications-toggle');
    var _notifAction = document.getElementById('settings-notification-action');
    if (!_notifRow || !_notifToggle) return;
    var _isMobile = typeof isTauriMobile === 'function'
        ? isTauriMobile()
        : !!window.__RATSPEAK_MOBILE__;
    var _android = typeof hasAndroidBridge === 'function' && hasAndroidBridge();
    var _notifAuthorization = 'unavailable';
    var _notifPreferenceEnabled = true;
    _notifRow.hidden = false;
    var _previewRow = document.getElementById('settings-row-notification-preview');
    var _previewBadge = document.getElementById('notification-preview-select');
    var _preview = _previewRow && _previewBadge
        ? _initNotificationPreview(_previewRow, _previewBadge)
        : { show: function() {}, visible: function() {} };
    var _hideCallersRow = document.getElementById('settings-row-hide-callers');
    var _hideCallersToggle = document.getElementById('settings-hide-callers-toggle');
    var _hideCallers = _hideCallersRow && _hideCallersToggle && !(RS.isWeb && RS.isWeb())
        ? _initHideCallers(_hideCallersRow, _hideCallersToggle)
        : { show: function() {}, visible: function() {} };
    var _ios = window.__RATSPEAK_IOS__ === true;
    var _coreAlertsRow = document.getElementById('settings-row-core-alerts');
    var _coreAlertsOpen = document.getElementById('settings-core-alerts-open');
    var _coreAlerts = _ios && _coreAlertsRow && _coreAlertsOpen
        ? _initCoreAlerts(_coreAlertsRow, _coreAlertsOpen)
        : { show: function() {}, visible: function() {} };
    var _lockRow = document.getElementById('settings-row-call-lock-screen');
    var _lockAllow = document.getElementById('settings-call-lock-screen-allow');
    var _lockLater = document.getElementById('settings-call-lock-screen-later');
    var _callLockScreen = _lockRow && _lockAllow && _lockLater
        ? _initCallLockScreen(_lockRow, _lockAllow, _lockLater)
        : { visible: function() {} };

    function _refreshNotificationAuthorization() {
        if (!_isMobile || _ios || typeof rsNotify === 'undefined') return;
        if (!_notifPreferenceEnabled) {
            if (_notifAction) _notifAction.hidden = true;
            return;
        }
        rsNotify.permissionState().then(function(state) {
            _notifAuthorization = state;
            if (_notifAction) {
                var action = _settingsNotificationPresentation(_notifPreferenceEnabled, state);
                _notifAction.hidden = !!action.hidden;
                _notifAction.disabled = action.disabled;
                _notifAction.textContent = action.label;
            }
        });
    }

    // Previews, Hide callers and Core's alerts, as the host has them; again whenever any app changes one.
    function _adoptNotificationSettings(data) {
        _preview.show(data.preview);
        _hideCallers.show(data.hide_callers);
        _coreAlerts.show(data);
    }
    RS.listen('notification_preview_updated', function(data) {
        if (data && typeof data === 'object') _adoptNotificationSettings(data);
    });

    RS.eachHostReady(function() { RS.invoke('api_notification_settings').then(function(data) {
        if (!data || data.enabled === undefined) return;
        _notifPreferenceEnabled = !!data.enabled;
        _notifToggle.checked = _notifPreferenceEnabled;
        _adoptNotificationSettings(data);
        _preview.visible(_notifPreferenceEnabled);
        _hideCallers.visible(_notifPreferenceEnabled);
        _coreAlerts.visible(_notifPreferenceEnabled);
        _callLockScreen.visible(_notifPreferenceEnabled);
        if (typeof rsNotify !== 'undefined') rsNotify.setEnabled(_notifPreferenceEnabled);
        if (_notifPreferenceEnabled && typeof rsNotify !== 'undefined' && rsNotify.available()) {
            _refreshNotificationAuthorization();
        } else if (_notifAction) {
            _notifAction.hidden = true;
        }
    }).catch(function() {}); });

    _notifToggle.addEventListener('change', function() {
        var enabled = !!_notifToggle.checked;
        _notifPreferenceEnabled = enabled;
        _preview.visible(enabled);
        _hideCallers.visible(enabled);
        _coreAlerts.visible(enabled);
        _callLockScreen.visible(enabled);
        if (typeof rsNotify !== 'undefined') rsNotify.setEnabled(enabled);
        RS.invoke('set_desktop_notifications', { enabled: enabled }).catch(function() {});
        if (enabled && !_ios && typeof rsNotify !== 'undefined' && rsNotify.available()) {
            rsNotify.requestPermission().then(function() {
                setTimeout(_refreshNotificationAuthorization, 350);
            });
        } else if (_notifAction) {
            _notifAction.hidden = true;
        }
    });

    if (_notifAction) _notifAction.addEventListener('click', function() {
        if (_notifAuthorization === 'prompt' && typeof rsNotify !== 'undefined') {
            rsNotify.requestPermission().then(function() {
                setTimeout(_refreshNotificationAuthorization, 350);
            });
            return;
        }
        if (_android && typeof window.RatspeakAndroid.openNotificationSettings === 'function') {
            try { window.RatspeakAndroid.openNotificationSettings(); } catch (_) {}
        } else {
            RS.invoke('open_mobile_app_settings').catch(function() {
                showToast('Could not open notification settings', 'toast-error', 4000);
            });
        }
    });

    document.addEventListener('visibilitychange', function() {
        if (!document.hidden) _refreshNotificationAuthorization();
    });
    document.addEventListener('rs-notification-permission-changed', _refreshNotificationAuthorization);
    window.addEventListener('focus', _refreshNotificationAuthorization);
    _refreshNotificationAuthorization();
})();

RS.listen('desktop_notifications_updated', function(data) {
    var toggle = document.getElementById('desktop-notifications-toggle');
    if (!toggle || !data || data.enabled === undefined) return;
    toggle.checked = !!data.enabled;
    if (typeof rsNotify !== 'undefined') rsNotify.setEnabled(!!data.enabled);
});

syncSettingsIdentityActions();

function _showBulkDeleteFailure(err, failMsg) {
    if (err && err.code === 'files_not_removed') {
        showToast('Messages deleted. Some files could not be removed yet; Ratspeak will retry.',
            'toast-warning', 5000);
        return true;
    }
    showToast(failMsg, 'toast-error', 3000);
    return false;
}

function clearAtOnce(commandName, successMsg, failMsg) {
    RS.invoke(commandName).then(function() {
        showToast(successMsg, 'toast-success', 3000);
    }).catch(function(err) {
        _showBulkDeleteFailure(err, failMsg);
    });
}

function deleteWithConfirm(commandName, title, message, confirmText, successMsg, failMsg) {
    rsConfirm({ title: title, message: message, danger: true, confirmText: confirmText }).then(function(ok) {
        if (!ok) return;
        RS.invoke(commandName).then(function() {
            if (typeof haptic === 'function') haptic('success');
            showToast(successMsg, 'toast-success', 3000);
            updateBlockedCount();
        }).catch(function(err) {
            var partial = _showBulkDeleteFailure(err, failMsg);
            if (partial) updateBlockedCount();
            if (typeof haptic === 'function') haptic(partial ? 'warning' : 'error');
        });
    });
}

var clearMessagesBtn = document.getElementById('settings-clear-messages');
if (clearMessagesBtn) {
    clearMessagesBtn.addEventListener('click', function() {
        deleteWithConfirm('api_clear_messages', 'Delete all messages?',
            'Every conversation for this identity is deleted. This can’t be undone.',
            'Delete messages', 'All messages deleted', 'Could not delete messages');
    });
}

var clearContactsBtn = document.getElementById('settings-clear-contacts');
if (clearContactsBtn) {
    clearContactsBtn.addEventListener('click', function() {
        deleteWithConfirm('api_clear_contacts', 'Delete all contacts?',
            'This identity’s saved contacts are deleted. Blocked people stay blocked. This can’t be undone.',
            'Delete contacts', 'All contacts deleted', 'Could not delete contacts');
    });
}

var resetDatabaseBtn = document.getElementById('settings-reset-database');
if (resetDatabaseBtn) {
    resetDatabaseBtn.addEventListener('click', function() {
        deleteWithConfirm('api_reset_database', 'Delete messages and contacts?',
            'Every conversation and saved contact for this identity is deleted. Blocked people stay blocked. This can’t be undone.',
            'Delete both', 'All messages and contacts deleted', 'Could not delete messages and contacts');
    });
}

var _lastAnnounceTime = 0;
var ANNOUNCE_COOLDOWN = 5000;
var _announcePending = false;
var ANNOUNCE_STAMP_TOAST = 'Announce queued. It goes out once your stamp is ready.';

// Whether the announce stamp is still being made; a queued announce waits for it.
function announceStampWorking() {
    return !!(window._announceStamp && window._announceStamp.state === 'working');
}

// Returns true if IPC fired, false if rate-limited or no online interface.
function tryTriggerAnnounce() {
    // While the announce tip shows, it says what happened instead of a toast.
    var tip = !!(RS.firstRun && RS.firstRun.showing());
    function tell(detail) {
        window.dispatchEvent(new CustomEvent('ratspeak-manual-announce-result', { detail: detail }));
    }
    // Announces need the network: off while Ratspeak Core is.
    if (window.RS && RS.coreOff && RS.coreOff.active()) {
        if (tip) tell({ success: false, error: 'core_off', message: RS.coreOff.needsText });
        else showToast(RS.coreOff.needsText, 'toast-warning', 3000);
        return false;
    }
    if (_announcePending) {
        if (tip) tell({ success: true, error: 'already_queued' });
        else showToast('Announce already queued', 'toast-info', 2500);
        return false;
    }
    if (Date.now() - _lastAnnounceTime < ANNOUNCE_COOLDOWN) {
        if (tip) tell({ success: false, error: 'cooldown' });
        else showRateLimitedToast();
        return false;
    }
    if (_anyInterfaceOnline === false) {
        if (tip) tell({ success: false, error: 'no_interfaces' });
        else showToast('Connect to a server first.', 'toast-warning', 3000);
        return false;
    }
    // Set the shared guard before IPC. Every manual entry point calls this
    // function, so two UI surfaces cannot cross the native boundary together.
    _announcePending = true;
    RS.invoke('trigger_announce').then(function(data) {
        handleManualAnnounceResult(data || { success: false, error: 'invalid_response' });
    }).catch(function(err) {
        handleManualAnnounceResult({
            success: false,
            error: 'ipc_error',
            message: (err && err.message) || 'Could not send the announce'
        });
    });
    return true;
}

// The originating IPC response is the single completion owner. A WebView can
// miss a broadcast while suspending; tying this guard to a second event left
// the visible button reset while `_announcePending` remained stuck forever.
function handleManualAnnounceResult(data) {
    data = data || { success: false, error: 'invalid_response' };
    _announcePending = false;
    // Pop the long-press origin (nav.js _holdLoop); ignore if stale (>5s).
    var origin = (typeof _pendingAnnounceOrigin !== 'undefined') ? _pendingAnnounceOrigin : null;
    if (origin && Date.now() - origin.t > 5000) origin = null;
    if (typeof _pendingAnnounceOrigin !== 'undefined') _pendingAnnounceOrigin = null;
    // While the announce tip shows, it carries the result; no toast as well.
    var tip = !!(RS.firstRun && RS.firstRun.showing());
    var toast = tip ? function() {} : showToast;
    window.dispatchEvent(new CustomEvent('ratspeak-manual-announce-result', { detail: data }));

    if (data.success) {
        _lastAnnounceTime = Date.now();
        var alreadyQueued = data.disposition === 'already_queued' || data.disposition === 'deferred';
        // A stamp still being made holds the announce: no success until it leaves.
        var held = announceStampWorking();
        if (typeof haptic === 'function') haptic(alreadyQueued || held ? 'light' : 'success');
        if (held) {
            toast(ANNOUNCE_STAMP_TOAST, 'toast-info', 5000);
        } else {
            toast(
                alreadyQueued ? 'Announce already queued' : 'Announce queued',
                alreadyQueued ? 'toast-info' : 'toast-success',
                4000
            );
        }
        // The request is admitted by the presence coordinator. Component
        // queueing and interface-specific transmission continue asynchronously.
        if (!alreadyQueued && !held && origin && typeof showAnnounceAnimation === 'function') {
            showAnnounceAnimation(origin.el, origin.cx, origin.cy);
        }
    } else if (data.error === 'no_interfaces') {
        if (typeof haptic === 'function') haptic('warning');
        toast('Connect to a server first.', 'toast-warning', 3000);
        // Frontend cache disagreed with backend; play dampened animation for closure.
        if (origin && typeof showAnnounceFailAnimation === 'function') {
            showAnnounceFailAnimation(origin.el, origin.cx, origin.cy);
        }
    } else if (data.error === 'not_ready') {
        if (typeof haptic === 'function') haptic('error');
        toast('Ratspeak is still starting. Try again in a moment.', 'toast-warning', 4000);
        if (origin && typeof showAnnounceFailAnimation === 'function') {
            showAnnounceFailAnimation(origin.el, origin.cx, origin.cy);
        }
    } else {
        if (typeof haptic === 'function') haptic('error');
        var failureMessage = data.error === 'busy'
            ? 'Ratspeak is busy. Try Announce again in a moment.'
            : (data.message || 'Could not send the announce');
        toast(failureMessage, data.error === 'busy' ? 'toast-warning' : 'toast-error', 5000);
        if (origin && typeof showAnnounceFailAnimation === 'function') {
            showAnnounceFailAnimation(origin.el, origin.cx, origin.cy);
        }
    }
}

var _appearanceControlsInitialized = false;
var _appearanceSaving = false;
var _hapticsToggleInitialized = false;
var _textScaleInitialized = false;
var _textScaleSaving = false;

function _appearanceFamily(id) {
    var families = RS.appearance.families;
    return families.filter(function(family) { return family.id === id; })[0] || families[0];
}

// Appearance: Color mode, and the Theme row with the current family's swatch and name.
function syncAppearanceControls() {
    var toggle = document.getElementById('theme-toggle');
    var select = document.getElementById('theme-family-select');
    if (!toggle || !select || !RS.appearance) return;

    var current = RS.appearance.get();
    var family = _appearanceFamily(current.family);
    if (select.getAttribute('data-value') !== family.id && RS.kit) {
        select.innerHTML = RS.kit.swatch(family) + '<span class="v"></span>' + RS.kit.icon('chevron-down');
        select.querySelector('.v').textContent = family.name;
        select.setAttribute('data-value', family.id);
    }
    select.setAttribute('aria-label', 'Theme: ' + family.name);
    select.disabled = _appearanceSaving;
    _settingsSyncSeg(toggle, current.preference, _appearanceSaving);
    var group = select.closest('.ui-group');
    if (group) group.setAttribute('aria-busy', _appearanceSaving ? 'true' : 'false');
}

function saveAppearance(family, preference) {
    if (_appearanceSaving || !RS.appearance) return;
    var previous = RS.appearance.get();
    var next = RS.appearance.commit(family, preference);
    _appearanceSaving = true;
    syncAppearanceControls();

    RS.invoke('set_appearance', {
        family: next.family,
        mode: next.preference
    }).then(function(result) {
        RS.appearance.commit(
            result && result.theme_family !== undefined ? result.theme_family : next.family,
            result && result.theme_mode !== undefined ? result.theme_mode : next.preference
        );
    }).catch(function(error) {
        RS.appearance.commit(previous.family, previous.preference);
        if (typeof showToast === 'function') {
            showToast((error && error.message) || 'Could not save appearance', 'toast-error', 4000);
        }
    }).then(function() {
        _appearanceSaving = false;
        syncAppearanceControls();
    });
}

// The theme list: a menu under the row on desktop, a sheet on a phone. Picking applies at once.
function openThemeMenu(select) {
    if (_appearanceSaving || !RS.kit || !RS.appearance) return null;
    var current = RS.appearance.get().family;
    return RS.kit.menu(select, {
        title: 'Theme',
        hints: true,
        items: RS.appearance.families.map(function(family) {
            return {
                label: family.name,
                hint: family.id === RS.appearance.DEFAULT_FAMILY ? 'Default' : '',
                icon: RS.kit.swatch(family),
                checked: family.id === current,
                onSelect: function() {
                    if (family.id !== RS.appearance.get().family) saveAppearance(family.id, RS.appearance.get().preference);
                }
            };
        })
    });
}

function initThemeToggle() {
    var toggle = document.getElementById('theme-toggle');
    var select = document.getElementById('theme-family-select');
    if (!toggle || !select || !RS.appearance) return;

    syncAppearanceControls();

    if (_appearanceControlsInitialized) return;
    _appearanceControlsInitialized = true;

    select.addEventListener('click', function() { openThemeMenu(select); });
    _settingsBindSeg(toggle, function(mode) {
        saveAppearance(RS.appearance.get().family, mode);
    });
    window.addEventListener('ratspeak-theme-changed', syncAppearanceControls);
}

// Conversations › Background (messenger only): one host setting, mirrored before paint by theme.js.
var _backgroundSaving = false;
var _backgroundPicker = null;

function _backgroundName(id) {
    var entry = RS.appearance.backgrounds.filter(function(background) { return background.id === id; })[0];
    return entry ? entry.name : RS.appearance.backgrounds[0].name;
}

// The picker's tiles: the selection fill and a check, one tab stop on the chosen tile.
function _syncBackgroundTiles(root) {
    if (!root || !RS.appearance) return;
    var current = RS.appearance.background();
    Array.prototype.forEach.call(root.querySelectorAll('.settings-choice[data-bg-choice]'), function(tile) {
        var id = tile.getAttribute('data-bg-choice');
        var selected = id === current;
        tile.setAttribute('aria-checked', selected ? 'true' : 'false');
        tile.setAttribute('tabindex', selected ? '0' : '-1');
        tile.disabled = _backgroundSaving;
        var name = tile.querySelector('.settings-choice-name');
        if (name) name.innerHTML = RS.kit.esc(_backgroundName(id)) + (selected ? RS.kit.icon('check') : '');
    });
    var group = root.querySelector('.settings-bg-choices');
    if (group) group.setAttribute('aria-busy', _backgroundSaving ? 'true' : 'false');
}

function syncBackgroundControls() {
    var select = document.getElementById('conv-bg-select');
    if (!select || !RS.appearance) return;
    var current = RS.appearance.background();
    var name = _backgroundName(current);
    select.querySelector('.v').textContent = name;
    select.setAttribute('data-value', current);
    select.setAttribute('aria-label', 'Background: ' + name);
    select.disabled = _backgroundSaving;
    var group = select.closest('.ui-group');
    if (group) group.setAttribute('aria-busy', _backgroundSaving ? 'true' : 'false');
    if (_backgroundPicker && _backgroundPicker.isOpen()) _syncBackgroundTiles(_backgroundPicker.el);
}

function saveBackground(id) {
    if (_backgroundSaving || !RS.appearance) return;
    var previous = RS.appearance.background();
    if (RS.appearance.normalizeBackground(id) === previous) return;
    var next = RS.appearance.commitBackground(id);
    _backgroundSaving = true;
    syncBackgroundControls();

    RS.invoke('set_conversation_background', { background: next }).then(function(result) {
        RS.appearance.commitBackground(result && result.background !== undefined ? result.background : next);
    }).catch(function(error) {
        RS.appearance.commitBackground(previous);
        if (typeof showToast === 'function') {
            showToast((error && error.message) || 'Could not save the background', 'toast-error', 4000);
        }
    }).then(function() {
        _backgroundSaving = false;
        syncBackgroundControls();
    });
}

// A panel under the row on desktop, a sheet on a phone. It stays open while you compare.
function openBackgroundPicker(select) {
    if (!RS.kit || !RS.appearance) return null;
    var phone = RS.kit.compact();
    var contrast = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-contrast: more)').matches;
    var tiles = RS.appearance.backgrounds.map(function(background) {
        return '<button type="button" class="settings-choice" role="radio" aria-checked="false" data-bg-choice="' + RS.kit.esc(background.id) + '">' +
            '<span class="settings-bg-thumb" data-bg="' + RS.kit.esc(background.id) + '" aria-hidden="true"><i></i><i></i></span>' +
            '<span class="settings-choice-name"></span></button>';
    }).join('');
    var handle = RS.kit.popover(select, {
        label: 'Background',
        className: 'settings-bg-pop',
        sheetClass: 'settings-bg-sheet',
        align: 'end',
        placement: 'below',
        html: (phone ? '' : '<h2 class="settings-bg-pop-title">Background</h2>') +
            '<div class="settings-choices settings-bg-choices" role="radiogroup" aria-labelledby="settings-conv-bg-label">' + tiles + '</div>' +
            '<p class="settings-bg-foot">' + (contrast ? 'Backgrounds are hidden while Increase Contrast is on.' : 'Each background takes its colors from your theme.') + '</p>',
        focus: '.settings-choice[data-bg-choice="' + RS.appearance.background() + '"]',
        onClose: function() { if (_backgroundPicker === handle) _backgroundPicker = null; }
    });
    if (!handle) return null;
    _backgroundPicker = handle;
    _syncBackgroundTiles(handle.el);
    handle.el.addEventListener('click', function(event) {
        var tile = event.target.closest && event.target.closest('.settings-choice[data-bg-choice]');
        if (tile && !tile.disabled) saveBackground(tile.getAttribute('data-bg-choice'));
    });
    handle.el.addEventListener('keydown', function(event) {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(event.key) === -1) return;
        var buttons = Array.prototype.slice.call(handle.el.querySelectorAll('.settings-choice[data-bg-choice]'));
        var at = buttons.indexOf(document.activeElement);
        if (at === -1) return;
        event.preventDefault();
        var next = buttons[(at + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length];
        next.focus();
        if (!next.disabled) saveBackground(next.getAttribute('data-bg-choice'));
    });
    return handle;
}

function initConversationBackground() {
    var select = document.getElementById('conv-bg-select');
    if (!select || !RS.appearance || select._backgroundBound) return;
    select._backgroundBound = true;
    syncBackgroundControls();
    select.addEventListener('click', function() { openBackgroundPicker(select); });
    window.addEventListener('ratspeak-chat-background-changed', syncBackgroundControls);
}

function initHapticsToggle() {
    var toggle = document.getElementById('haptics-enabled-toggle');
    if (!toggle) return;
    // Vibration means something only on a phone or tablet.
    var block = document.getElementById('settings-device-block');
    if (block) block.hidden = !((typeof isTauriMobile === 'function' && isTauriMobile()) || !!window.__RATSPEAK_MOBILE__);

    toggle.checked = typeof getHapticsEnabled === 'function' ? getHapticsEnabled() : false;

    if (!_hapticsToggleInitialized) {
        _hapticsToggleInitialized = true;
        toggle.addEventListener('change', function() {
            var enabled = !!this.checked;
            if (typeof setHapticsEnabled === 'function') setHapticsEnabled(enabled);
            if (enabled && typeof haptic === 'function') haptic('selection');
        });
    }
}

function initTextScaleControl() {
    var group = document.getElementById('settings-text-scale-tiles');
    if (!group || !RS.textScale) return;
    var tiles = group.querySelectorAll('.settings-choice[data-scale]');

    function sync(value) {
        var percent = RS.textScale.normalize(value);
        tiles.forEach(function(tile) {
            tile.setAttribute('aria-checked', Number(tile.getAttribute('data-scale')) === percent ? 'true' : 'false');
            tile.disabled = _textScaleSaving;
        });
        group.setAttribute('aria-busy', _textScaleSaving ? 'true' : 'false');
    }

    function save(value) {
        if (_textScaleSaving) return;
        var previous = RS.textScale.get();
        var percent = RS.textScale.commit(value);
        _textScaleSaving = true;
        sync(percent);
        RS.invoke('set_text_scale', { percent: percent }).then(function(result) {
            RS.textScale.commit(result && result.percent !== undefined ? result.percent : percent);
        }).catch(function(error) {
            RS.textScale.commit(previous);
            if (typeof showToast === 'function') {
                showToast((error && error.message) || 'Could not save text size', 'toast-error', 4000);
            }
        }).then(function() {
            _textScaleSaving = false;
            sync(RS.textScale.get());
        });
    }

    sync(RS.textScale.get());
    if (_textScaleInitialized) return;
    _textScaleInitialized = true;

    group.addEventListener('click', function(event) {
        var tile = event.target.closest('.settings-choice[data-scale]');
        if (!tile || tile.disabled || tile.getAttribute('aria-checked') === 'true') return;
        save(Number(tile.getAttribute('data-scale')));
    });
    window.addEventListener('ratspeak-text-scale-changed', function(event) {
        if (event.detail) sync(event.detail.percent);
    });
}

document.addEventListener('DOMContentLoaded', function() {
    initThemeToggle();
    initConversationBackground();
    initHapticsToggle();
    initTextScaleControl();
    initSettingsSectionNav();
    RS.eachHostReady(renderSettingsVersion);
});

function updateBlockedCount() {
    RS.invoke('api_blocked_contacts').then(function(list) {
        if (typeof blockedPeople !== 'undefined') blockedPeople.apply(list);
        var value = document.getElementById('settings-blocked-value');
        var n = Array.isArray(list) ? list.length : 0;
        if (value) value.textContent = n ? String(n) : 'None';
    }).catch(function() {});
}

function openBlockListModal() {
    if (!RS.kit || typeof RS.kit.dialog !== 'function') return;
    var allBlocked = [];
    var unlistenPromise = null;
    var built = RS.kit.dialog({
        title: 'Blocked people',
        size: 'md',
        className: 'block-list-sheet',
        focus: '#block-list-search',
        body: '<div class="ui-search" role="search">' + RS.kit.icon('search') +
                '<input type="search" id="block-list-search" placeholder="Search blocked people" aria-label="Search blocked people" autocomplete="off" autocapitalize="none" spellcheck="false"></div>' +
            '<div id="block-list-container" aria-live="polite"><div class="ui-empty ui-empty--inline" role="status"><span class="ui-spin" aria-hidden="true"></span><span>Loading</span></div></div>' +
            '<p class="ui-help">Blocked people can’t message you, call you, or see your status.</p>',
        onClose: function() {
            if (unlistenPromise) unlistenPromise.then(function(unlisten) { if (typeof unlisten === 'function') unlisten(); });
        }
    });
    var search = built.dialog.querySelector('#block-list-search');
    var container = built.dialog.querySelector('#block-list-container');

    function query() { return search ? search.value.toLowerCase().trim() : ''; }
    function refreshFromServer() {
        RS.invoke('api_blocked_contacts').then(function(list) {
            allBlocked = Array.isArray(list) ? list : [];
            renderBlockList(allBlocked, query());
            updateBlockedCount();
        }).catch(function() {
            container.innerHTML = '<p class="ui-help">Couldn’t load blocked people.</p>';
        });
    }
    unlistenPromise = RS.listen('blackhole_update', refreshFromServer);
    if (search) search.addEventListener('input', function() { renderBlockList(allBlocked, query()); });
    refreshFromServer();

    function nameOf(b) {
        return b.display_name || (RS.kit ? RS.kit.hash.short(b.hash) : b.hash);
    }

    function renderBlockList(list, q) {
        var filtered = q ? list.filter(function(b) {
            return (b.display_name || '').toLowerCase().indexOf(q) !== -1 ||
                (b.hash || '').toLowerCase().indexOf(q) !== -1;
        }) : list;
        if (!filtered.length) {
            container.innerHTML = '<div class="ui-empty ui-empty--inline"><span>' +
                (q ? 'No blocked people match.' : 'Nobody is blocked.') + '</span></div>';
            return;
        }
        container.innerHTML = '<div class="ui-group">' + filtered.map(function(b) {
            var note = b.is_blackhole_pending
                ? 'Network block starts at their next announce.'
                : (b.is_network_blocked ? 'Also blocked on the network.' : '');
            return '<div class="block-list-row" data-hash="' + escapeHtml(b.hash) + '">' + RS.kit.avatar(b.hash, 'row') +
                '<span class="block-list-row-text"><b>' + escapeHtml(nameOf(b)) + '</b>' +
                RS.kit.hash.copy(b.hash, { noun: 'LXMF address' }) +
                (note ? '<small>' + escapeHtml(note) + '</small>' : '') + '</span>' +
                '<button type="button" class="ui-btn ui-btn--sm" data-unblock="' + escapeHtml(b.hash) + '" aria-label="Unblock ' + escapeHtml(nameOf(b)) + '">Unblock</button></div>';
        }).join('') + '</div>';
    }

    container.addEventListener('click', function(e) {
        var btn = e.target.closest && e.target.closest('[data-unblock]');
        if (!btn) return;
        var h = btn.getAttribute('data-unblock');
        var entry = allBlocked.find(function(b) { return b.hash === h; }) || { hash: h };
        if (typeof blockedPeople !== 'undefined') blockedPeople.add(entry);
        // The host's contact_unblocked shows the one toast (lxmf.js).
        peerUnblock(h, nameOf(entry)).then(function(ok) {
            if (!ok) return;
            allBlocked = allBlocked.filter(function(b) { return b.hash !== h; });
            renderBlockList(allBlocked, query());
            updateBlockedCount();
        });
    });
}

// Under the policies: when this app's agreement was accepted (a browser's, in that browser).
function renderSettingsAgreement() {
    var foot = document.getElementById('settings-agreement-foot');
    if (!foot || !RS.kit || !RS.kit.agreement) return Promise.resolve();
    return Promise.resolve(RS.invoke('agreement_state')).then(function(reply) {
        var line = RS.kit.agreement.agreedLine(reply && reply.accepted);
        foot.textContent = line;
        foot.hidden = !line;
    }, function() {});
}

document.addEventListener('DOMContentLoaded', function() {
    var row = document.getElementById('settings-blocked-count');
    if (row) row.addEventListener('click', openBlockListModal);
    updateBlockedCount();
    renderSettingsAgreement();
    // About: policies open in the app; the web links open in the browser.
    document.querySelectorAll('#panel-settings-about [data-about-document]').forEach(function(btn) {
        btn.addEventListener('click', function() {
            if (RS.legal && typeof RS.legal.open === 'function') RS.legal.open(btn.getAttribute('data-about-document'));
        });
    });
    document.querySelectorAll('#panel-settings-about [data-external-url]').forEach(function(btn) {
        btn.addEventListener('click', function() {
            RS.openExternalUrl(btn.getAttribute('data-external-url')).catch(function() {
                showToast('Could not open the link', 'toast-error', 3000);
            });
        });
    });
});

function updateTrustedLinksButton(hosts) {
    var value = document.getElementById('settings-trusted-links-value');
    if (!value) return;
    var n = hosts.length;
    value.textContent = n ? String(n) : 'None';
}

function openTrustedLinksSheet() {
    var built = _rsBuildSheet({ title: 'Trusted websites' }, function() {});
    built.sheet.classList.add('trusted-links-sheet');
    built.overlay.addEventListener('click', function(e) {
        if (e.target === built.overlay) built.dismiss();
    });
    var list = document.createElement('div');
    list.className = 'trusted-links-list';
    built.body.appendChild(list);
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'rs-dialog-cancel trusted-links-clear';
    clearBtn.textContent = 'Remove All';
    built.footer.appendChild(clearBtn);
    var doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'rs-dialog-confirm';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', function() { built.dismiss(); });
    built.footer.appendChild(doneBtn);
    built.sheet.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') { e.stopPropagation(); built.dismiss(); }
        if (e.key === 'Tab') {
            var focusable = Array.prototype.filter.call(built.sheet.querySelectorAll('button'), function(b) { return !b.hidden; });
            if (!focusable.length) return;
            var first = focusable[0], last = focusable[focusable.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    });

    function render(hosts) {
        updateTrustedLinksButton(hosts);
        list.textContent = '';
        clearBtn.hidden = hosts.length === 0;
        if (!hosts.length) {
            var empty = document.createElement('p');
            empty.className = 'trusted-links-empty';
            empty.textContent = 'No trusted websites. When you open a link, you can choose not to be asked again for that website.';
            list.appendChild(empty);
            return;
        }
        hosts.forEach(function(host) {
            var row = document.createElement('div');
            row.className = 'trusted-links-row';
            var name = document.createElement('span');
            name.className = 'trusted-links-host';
            name.textContent = host;
            var remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'selector-badge selector-badge-no-caret';
            remove.textContent = 'Remove';
            remove.setAttribute('aria-label', 'Remove ' + host);
            remove.addEventListener('click', function() {
                RS.linkTrust.remove(host).then(function(next) {
                    render(next);
                    showToast('Removed ' + host, 'toast-success', 1800);
                }).catch(function() {
                    showToast('Could not remove ' + host, 'toast-error', 2500);
                });
            });
            row.appendChild(name);
            row.appendChild(remove);
            list.appendChild(row);
        });
    }

    clearBtn.addEventListener('click', function() {
        rsConfirm({
            title: 'Remove all trusted websites?',
            message: 'Links to these websites will ask again before opening.',
            confirmText: 'Remove All',
            danger: true,
        }).then(function(ok) {
            if (!ok) return;
            RS.linkTrust.clear().then(render).catch(function() {
                showToast('Could not remove websites', 'toast-error', 2500);
            });
        });
    });

    render(RS.linkTrust.list());
    built.present();
    doneBtn.focus();
    RS.linkTrust.load().then(render);
}

document.addEventListener('DOMContentLoaded', function() {
    var btn = document.getElementById('settings-trusted-links-btn');
    if (!btn || !(RS.linkTrust)) return;
    btn.addEventListener('click', openTrustedLinksSheet);
    RS.linkTrust.load().then(updateTrustedLinksButton);
});

RS.listen('contact_blocked', function() { updateBlockedCount(); });
RS.listen('contact_unblocked', function() { updateBlockedCount(); });
// Block-list modal listens for `blackhole_update` itself (line 822) so the
// "pending" pill swaps for the active shield in place when the announce-handler
// promotes a queued entry. Here we only refresh the count badge.
RS.listen('blackhole_promoted', function() { updateBlockedCount(); });
