// Home: New message, Announce, and Recent peers; Recent messages are lxmf.js's. The network's
// status lives with you in the sidebar foot (net_status.js).

var _lastHomePeersKey = '';
var HOME_PEERS_SHOWN = 6;

function _homeEmpty(tile, tone, title, body, action) {
    return '<div class="ui-empty">' +
        '<span class="ui-tile ui-tile--lg' + (tone ? ' ui-tile--' + tone : '') + '">' + RS.kit.icon(tile) + '</span>' +
        '<h3 class="ui-empty-title">' + title + '</h3>' +
        '<p class="ui-empty-body">' + body + '</p>' +
        '<div class="ui-empty-actions">' + action + '</div></div>';
}

// Home's Recent peers: the most recently heard first, as Peers orders them.
function renderDashboardPeersList() {
    var listEl = document.getElementById('dashboard-peers-list');
    if (!listEl) return;
    if (typeof PeersCache === 'undefined' || !PeersCache) return;

    var peers = PeersCache.enriched();
    peers.sort(PeersCache.compareByLastSeen);
    peers = peers.slice(0, HOME_PEERS_SHOWN);
    // Times move with the clock, so the key includes the minute.
    var key = Math.floor(Date.now() / 60000) + '|' + JSON.stringify(peers);
    if (key === _lastHomePeersKey) return;
    _lastHomePeersKey = key;

    var viewAll = document.getElementById('dash-view-network');
    if (viewAll) viewAll.hidden = peers.length === 0;
    if (peers.length === 0) {
        listEl.innerHTML = _homeEmpty('globe', 'online', 'Listening for peers',
            'People and devices show up here as they announce. Most announce within a few minutes.',
            '<button type="button" class="ui-btn" data-home-announce>' + RS.kit.icon('announce') + 'Announce now</button>');
        return;
    }

    listEl.innerHTML = '<ul class="ui-list">' + peers.map(function(p) {
        var hash = p.hash || '';
        var hasName = p.display_name && p.display_name !== '' && p.display_name !== hash;
        var name = hasName ? p.display_name : RS.kit.hash.short(hash);
        // Under the name: a named peer's short address (an unnamed one shows it as the title), then a Ratspeak status.
        var status = typeof ratspeakProfileStatusText === 'function' ? ratspeakProfileStatusText(p) : '';
        var sub = [hasName ? '<span class="ui-hash">' + escapeHtml(RS.kit.hash.short(hash)) + '</span>' : '', status ? escapeHtml(status) : '']
            .filter(Boolean).join(' · ');
        var heard = p.last_seen ? '<span class="ui-time" title="' + escapeHtml(RS.kit.time.lastHeard(p.last_seen)) + '">' +
            RS.kit.time.row(p.last_seen) + '</span>' : '';
        return '<li><button type="button" class="ui-row" data-hash="' + escapeHtml(hash) + '">' +
            RS.kit.avatar(hash, 'row', RS.kit.rowPresence(p.last_seen), p.last_seen) +
            '<span class="ui-row-main"><span class="ui-row-top"><span class="ui-row-title">' +
                ratspeakDisplayNameHtml(name, p) + '</span>' + heard + '</span>' +
            (sub ? '<span class="ui-row-sub"><span class="t">' + sub + '</span></span>' : '') +
            '</span></button></li>';
    }).join('') + '</ul>';
}

function renderDashboardSummaries(reach) {
    // Announce waits for a connection, as everywhere else.
    var announce = document.getElementById('dash-announce');
    if (announce && reach) announce.disabled = reach.connected !== true;
    renderDashboardPeersList();
}

// A new identity starts with its own peers.
function homeReset() {
    _lastHomePeersKey = '';
}
RS.listen('identity_switching', homeReset);
