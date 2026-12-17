// Your hosted RRC hub as seen from Channels. Ratspeak Core runs and manages
// the hub; this file owns the hosting card, its read model, and the hand-off.

var channelHubOverview = null;
var _channelHubOverviewLoadedAt = 0;
var _channelHubOverviewPromise = null;
var _channelHubIdentityGeneration = 0;
var _channelHubHomeBusy = false;
var _channelHubSeenReady = false;

function _channelHubPlural(count, singular, plural) {
    return count + ' ' + (count === 1 ? singular : (plural || singular + 's'));
}

function _channelHubHostingEnabled(overview) {
    // The network app's hosting preference is the current UI authority. An
    // overview request that began before hosting was turned off must not
    // resurrect the hosting card.
    if (typeof window.ratspeakChannelHostingEnabled === 'function') {
        return window.ratspeakChannelHostingEnabled();
    }
    // settings.js loads after this module. Until it mirrors the preference,
    // default closed rather than inheriting legacy overview state.
    return false;
}

function _channelHubStatusModel(overview) {
    overview = overview || {};
    var settings = overview.settings || {};
    var status = overview.status || {};
    if (status.running) {
        return {
            label: 'Hosting',
            detail: _channelHubPlural(Number(status.welcomed_sessions) || 0, 'person', 'people') +
                ' here · ' + _channelHubPlural(Number(status.registered_rooms) || 0, 'channel'),
            tone: status.registry_degraded ? 'warning' : 'online',
            action: 'stop',
            actionLabel: 'Stop hosting'
        };
    }
    if (settings.enabled) {
        return {
            label: 'Waiting for network',
            detail: 'Hosting will begin when the network is ready',
            tone: 'warning',
            action: 'stop',
            actionLabel: 'Turn off'
        };
    }
    return {
        label: 'Not running',
        detail: 'Create a place for your community',
        tone: 'offline',
        action: 'start',
        actionLabel: 'Start hosting'
    };
}

function channelHubOwnDestinationHash() {
    if (!channelHubOverview) return '';
    var status = channelHubOverview.status || {};
    return String(status.destination_hash || channelHubOverview.destination_hash || '').toLowerCase();
}

function _channelHubHomeVisible(overview) {
    // Turning hosting on must reveal the first-run entry point, not only hubs
    // that have already been configured. Before a hub runs, the card opens
    // Ratspeak Core to set it up; afterward it joins the live hub.
    return !!(overview && overview.supported && _channelHubHostingEnabled(overview));
}

function _channelHubCurrentDestination() {
    if (typeof channelsSnapshot === 'undefined' || !channelsSnapshot.hub) return '';
    return String(channelsSnapshot.hub.destination_hash || '').toLowerCase();
}

// The Channels first view names this hub while it runs.
function _channelHubSyncFirstView() {
    var ready = typeof _channelsOwnedHubReady === 'function' && _channelsOwnedHubReady();
    if (ready === _channelHubSeenReady) return;
    _channelHubSeenReady = ready;
    if (typeof renderChannels === 'function') renderChannels();
}

function channelHubRenderHome(overview) {
    overview = overview || channelHubOverview;
    _channelHubSyncFirstView();
    var section = document.getElementById('channel-owned-hub');
    if (!section) return;
    var visible = _channelHubHomeVisible(overview);
    section.hidden = !visible;
    if (!visible) return;

    var settings = overview.settings || {};
    var status = overview.status || {};
    var model = _channelHubStatusModel(overview);
    var destination = channelHubOwnDestinationHash();
    var current = !!destination && _channelHubCurrentDestination() === destination;
    var connected = current && typeof _channelsIsConnected === 'function' && _channelsIsConnected();
    var connecting = current && typeof _channelsIsConnecting === 'function' && _channelsIsConnecting();
    var counts = _channelHubPlural(Number(status.welcomed_sessions) || 0, 'person', 'people') +
        ' · ' + _channelHubPlural(Number(status.registered_rooms) || 0, 'channel');
    var statusText = model.label;
    if (status.running) {
        statusText = connected ? 'Connected · ' + counts : (connecting ? 'Connecting…' : counts);
    }

    var card = document.getElementById('channel-owned-hub-card');
    var name = document.getElementById('channel-owned-hub-name');
    var meta = document.getElementById('channel-owned-hub-status');
    var open = document.getElementById('channel-owned-hub-open');
    var manage = document.getElementById('channel-owned-hub-manage');
    var hubName = settings.hub_name || status.hub_name || 'Ratspeak Hub';
    if (name) name.textContent = hubName;
    if (meta) meta.textContent = statusText;
    var tone = status.registry_degraded ? 'warning' : model.tone;
    if (card) {
        card.dataset.tone = tone;
        card.dataset.current = current ? 'true' : 'false';
        var dot = card.querySelector('.ui-dot');
        if (dot) dot.className = 'ui-dot' + (tone === 'online' || tone === 'warning' ? ' ui-dot--' + tone : '');
    }
    if (open) {
        open.disabled = _channelHubHomeBusy;
        open.setAttribute('aria-label', status.running
            ? (connected ? 'Open your hub' : 'Connect to ' + hubName)
            : 'Manage ' + hubName + ' in Ratspeak Core');
        open.title = status.running
            ? (connected ? 'Open your hub' : 'Connect to your hub')
            : 'Manage your hub in Ratspeak Core';
    }
    if (manage) {
        manage.disabled = _channelHubHomeBusy;
        manage.setAttribute('aria-label', 'Manage ' + hubName + ' in Ratspeak Core');
        manage.title = 'Manage ' + hubName + ' in Ratspeak Core';
    }
}

function _channelHubApplyOverview(overview) {
    if (!overview) return channelHubOverview;
    channelHubOverview = overview;
    _channelHubOverviewLoadedAt = Date.now();
    channelHubRenderHome(overview);
    return overview;
}

function channelHubLoad(force) {
    var now = Date.now();
    if (!force && channelHubOverview && now - _channelHubOverviewLoadedAt < 2000) {
        return Promise.resolve(channelHubOverview);
    }
    if (_channelHubOverviewPromise) return _channelHubOverviewPromise;
    var identityGeneration = _channelHubIdentityGeneration;
    var pending = RS.invoke('api_channel_hub').then(function(overview) {
        if (identityGeneration !== _channelHubIdentityGeneration) return null;
        return _channelHubApplyOverview(overview);
    });
    _channelHubOverviewPromise = pending;
    pending.then(function() {
        if (_channelHubOverviewPromise === pending) _channelHubOverviewPromise = null;
    }, function() {
        if (_channelHubOverviewPromise === pending) _channelHubOverviewPromise = null;
    });
    return pending;
}

function channelHubOpenOwnHub() {
    var overview = channelHubOverview;
    var status = overview && overview.status || {};
    var destination = channelHubOwnDestinationHash();
    if (!overview || !status.running || !destination) {
        _channelHubOpenHosting();
        return;
    }

    var currentDestination = _channelHubCurrentDestination();
    var current = currentDestination === destination;
    if (current && typeof _channelsIsConnecting === 'function' && _channelsIsConnecting()) return;
    if (current && typeof _channelsIsConnected === 'function' && _channelsIsConnected()) {
        if (typeof renderChannels === 'function') renderChannels();
        return;
    }

    var proceed = Promise.resolve(true);
    if (currentDestination && currentDestination !== destination &&
            typeof channelsSnapshot !== 'undefined' &&
            channelsSnapshot.phase !== 'offline' && channelsSnapshot.phase !== 'unavailable') {
        var currentName = typeof _channelsHubName === 'function'
            ? _channelsHubName(channelsSnapshot.hub)
            : 'your current hub';
        proceed = rsConfirm({
            title: 'Switch hubs?',
            message: 'This will leave ' + currentName + ' and connect to your hub.',
            confirmText: 'Switch hubs'
        });
    }

    proceed.then(function(confirmed) {
        if (!confirmed) return;
        if (typeof channelsConnectToHub !== 'function') {
            channelsOpenConnectSheet({
                destination_hash: destination,
                announced_name: overview.settings && overview.settings.hub_name
            });
            return;
        }
        _channelHubHomeBusy = true;
        channelHubRenderHome(overview);
        return channelsConnectToHub({
            destination_hash: destination,
            announced_name: overview.settings && overview.settings.hub_name,
            nickname: typeof _channelsDefaultNickname === 'function' ? _channelsDefaultNickname() : ''
        }).catch(function(error) {
            if (typeof showToast === 'function') {
                showToast((error && error.message) || 'Could not open your hub', 'toast-error', 3200);
            }
        }).then(function() {
            _channelHubHomeBusy = false;
            channelHubRenderHome(overview);
        });
    });
}

// Hosting is set up and run in Ratspeak Core, at its hosting view.
function _channelHubOpenHosting() {
    if (typeof RS.openNetworkRoute === 'function') return RS.openNetworkRoute('hosting', null);
    return RS.openNetworkApp();
}

function _channelHubBindHome() {
    var open = document.getElementById('channel-owned-hub-open');
    var manage = document.getElementById('channel-owned-hub-manage');
    if (open && open.dataset.bound !== 'true') {
        open.dataset.bound = 'true';
        open.addEventListener('click', channelHubOpenOwnHub);
    }
    if (manage && manage.dataset.bound !== 'true') {
        manage.dataset.bound = 'true';
        manage.addEventListener('click', _channelHubOpenHosting);
    }
}

RS.listen('channel_hub_snapshot', function(status) {
    if (!channelHubOverview) return;
    channelHubOverview.status = status || {};
    if (status && status.destination_hash) {
        channelHubOverview.created = true;
        channelHubOverview.destination_hash = status.destination_hash;
    }
    _channelHubOverviewLoadedAt = Date.now();
    channelHubRenderHome(channelHubOverview);
});

RS.listen('lxmf_identity', function() {
    _channelHubIdentityGeneration += 1;
    _channelHubOverviewPromise = null;
    channelHubOverview = null;
    _channelHubOverviewLoadedAt = 0;
    channelHubRenderHome(null);
});

_channelHubBindHome();
