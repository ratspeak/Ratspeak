// Web-only presentation. Authorization remains in the gateway command policy.
(function() {
    'use strict';
    if (!RS.isWeb()) return;
    document.documentElement.classList.add('rs-web');
    var bar = document.createElement('aside');
    bar.id = 'rs-web-bar';
    bar.setAttribute('aria-label', 'Browser connection');
    var copy = document.createElement('span');
    copy.className = 'rs-web-connection';
    var insecure = location.protocol === 'http:';
    bar.classList.toggle('rs-web-bar-insecure', insecure);
    copy.textContent = insecure
        ? 'Unencrypted HTTP: people on this network can read or change messages, files, and browser credentials.'
        : 'Ratspeak in your browser';
    bar.appendChild(copy);
    var status = document.createElement('span');
    status.className = 'rs-web-status';
    status.setAttribute('role', 'status');
    var initial = RS.connection.metadata();
    status.textContent = initial && initial.connected ? 'Connected' : 'Connecting…';
    bar.appendChild(status);
    var end = document.createElement('button');
    end.type = 'button';
    end.className = 'nr-btn nr-btn-sm';
    end.textContent = 'End access';
    end.addEventListener('click', function() {
        end.disabled = true;
        RS.connection.end().catch(function() {});
    });
    bar.appendChild(end);
    document.body.prepend(bar);

    function layout() {
        var header = document.querySelector('.header');
        var root = document.documentElement;
        root.style.setProperty('--web-bar-height', bar.offsetHeight + 'px');
        root.style.setProperty('--web-header-height', (header ? header.offsetHeight : 0) + 'px');
        root.style.setProperty('--web-viewport-height', window.innerHeight + 'px');
    }
    if (typeof ResizeObserver === 'function') {
        var observer = new ResizeObserver(layout);
        observer.observe(bar);
        var header = document.querySelector('.header');
        if (header) observer.observe(header);
    }
    window.addEventListener('resize', layout);
    layout();

    // Hide controls that change the host or require its hardware. A CSS class
    // keeps them hidden if their native renderers later update inline styles.
    function hide(selector) {
        document.querySelectorAll(selector).forEach(function(element) {
            element.classList.add('rs-web-unavailable');
        });
    }
    hide('[data-open-network-app], .app-handoff, ' +
        '#rsnode-panel, #rsnode-commands, #rsnode-suggest, #lxmf-rsnode-badge, ' +
        '#lxst-call-btn, #lxst-call-global, #lxst-call-strip, [data-view="calls"], #voice-memo-record-btn, #lxmf-voice-recorder, ' +
        '#settings-window-decorations-row, #settings-close-button-row, #settings-row-login-item, ' +
        '#settings-row-network-autostart, #settings-row-notifications, ' +
        '#settings-row-notification-preview, [data-network-route], [data-identity-action="network"], ' +
        '[data-settings-action="shut-down"], [data-settings-panel="panel-settings-storage"], #panel-settings-storage, ' +
        '[data-settings-panel="panel-settings-network"], #panel-settings-network');
    ['panel-settings-storage', 'panel-settings-network'].forEach(function(id) {
        var panel = document.getElementById(id);
        if (panel) panel.hidden = true;
    });
    ['haptics-enabled-toggle', 'lxmf-keep-trying-toggle', 'lxmf-limit-1mb-toggle', 'settings-welcome-tour'].forEach(function(id) {
        var input = document.getElementById(id);
        var row = input && input.closest('.ui-prop');
        if (row) row.classList.add('rs-web-unavailable');
    });
    var general = document.querySelector('[data-settings-panel="panel-settings-general"]');
    if (general) {
        var desc = general.querySelector('.lbl small');
        if (desc) desc.textContent = 'Appearance and message preferences';
    }
    RS.listen('web_connection', function(data) { status.textContent = data.connected ? 'Connected' : 'Reconnecting…'; });
    RS.listen('host_state', function(data) {
        if (data.state === 'ready') RS.invoke('api_contacts').catch(function() {});
    });
    RS.listen('storage_error', function(data) {
        if (data && data.message && typeof showToast === 'function') showToast(data.message, 'toast-warning', 10000);
    });
    RS.listen('web_session_ended', function() {
        if (typeof identityList !== 'undefined') identityList = [];
        if (typeof activeIdentityHash !== 'undefined') activeIdentityHash = null;
        if (typeof lxmfIdentityHash !== 'undefined') lxmfIdentityHash = null;
        if (typeof _cachedIdentityHash !== 'undefined') _cachedIdentityHash = '';
        if (typeof _cachedIdentityName !== 'undefined') _cachedIdentityName = '';
        if (typeof channelsSnapshot !== 'undefined') channelsSnapshot = {phase:'unavailable', hubs:[], rooms:[], directory:{rooms:[]}, history:{}, durability:{}};
        if (typeof channelsDiscoveredHubs !== 'undefined') channelsDiscoveredHubs = [];
        if (typeof channelsSavedHubs !== 'undefined') channelsSavedHubs = [];
        if (typeof channelsSavedRooms !== 'undefined') channelsSavedRooms = [];
        if (typeof channelsRoomIndex !== 'undefined') channelsRoomIndex = [];
        if (typeof channelsUnread !== 'undefined') channelsUnread = {rooms:[], unread_total:0};
        if (typeof channelsActiveRoom !== 'undefined') channelsActiveRoom = null;
        if (typeof channelsHistorySelection !== 'undefined') channelsHistorySelection = null;
        if (typeof channelsPendingShareJoin !== 'undefined') channelsPendingShareJoin = null;
        if (typeof _channelsHistoryCache !== 'undefined') _channelsHistoryCache = {};
        if (typeof _channelsLocalRoomEvents !== 'undefined') _channelsLocalRoomEvents = {};
        if (typeof _channelsObservedMembersByRoom !== 'undefined') _channelsObservedMembersByRoom = {};
        if (typeof _channelsBlockedAddresses !== 'undefined') _channelsBlockedAddresses = {};
        if (typeof propagationStatus !== 'undefined') propagationStatus = {};
        if (typeof discoveredRelayNodes !== 'undefined') discoveredRelayNodes = [];
    });
})();
