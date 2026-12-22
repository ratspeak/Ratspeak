var _initialConnectDone = false;

// One-shot bootstrap; subsequent updates arrive via push events. The host
// gate re-runs it whenever Ratspeak Core becomes ready again.
function _rsBootstrapOnLoad() {
    // Race-free check for a locked protected identity at boot (the
    // hardware_locked event can fire before this listener attaches). The host
    // refuses a locked identity's data; unlocking reloads the page.
    RS.invoke('api_startup_progress').catch(function() { return null; }).then(function(data) {
        var locked = !!(data && data.stage === 'hw_locked');
        if (data && data.stamp && !window._announceStamp) window._announceStamp = data.stamp;
        if (locked && typeof showHwUnlock === 'function') {
            showHwUnlock(data.hw_locked_kind);
        }
        if (data && data.storage_warning && typeof showToast === 'function') {
            showToast(data.storage_warning, 'toast-warning', 5000);
        }
        if (data && data.profile_lock_warning && typeof showToast === 'function') {
            showToast(data.profile_lock_warning, 'toast-warning', 5000);
        }
        if (!locked) {
            _rsLoadIdentityViews();
            RS.appLock.arrived();
        }
    });
    if (window.RS && RS.audioPlayback && typeof RS.audioPlayback.installUnlock === 'function') {
        RS.audioPlayback.installUnlock();
    }
    if (typeof loadAppSettings === 'function') loadAppSettings();
    if (typeof loadIdentities === 'function') loadIdentities();
    if (window.RS && RS.voiceMemos && typeof RS.voiceMemos.refreshAvailability === 'function') {
        RS.voiceMemos.refreshAvailability();
    }
}

// What the active identity holds: conversations, contacts, peers and the inbox.
function _rsLoadIdentityViews() {
    // Asked over the app's own views once there is something to be told
    // about, never over the blank window of a first launch.
    if (typeof requestNotificationPermissionIfEnabled === 'function') requestNotificationPermissionIfEnabled();
    if (typeof loadConversations === 'function') loadConversations();
    if (typeof loadContacts === 'function') loadContacts();
    if (typeof updateBlockedCount === 'function') updateBlockedCount();
    if (typeof loadPropagationStatus === 'function') loadPropagationStatus();

    // Hydrate from SQLite so the Peers tab paints without waiting on the poll loop.
    if (typeof PeersCache !== 'undefined' && PeersCache && typeof PeersCache.init === 'function') {
        PeersCache.init().catch(function() {});
        if (typeof PeersCache.refreshPathIndex === 'function') PeersCache.refreshPathIndex();
    }

    var peersView = document.getElementById('view-peers');
    if (peersView && peersView.classList.contains('active') && typeof initPeersView === 'function') {
        initPeersView();
    }

    // Wire order matches UI: sidebar list first, then active conversation body.
    // The open conversation takes the host's rows; reading them also marks it read.
    if (typeof reconcileActiveConversation === 'function') reconcileActiveConversation();
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
    _rsBootstrapOnLoad();
} else {
    document.addEventListener('DOMContentLoaded', _rsBootstrapOnLoad);
}

// Native notification tap routing. When the app is backgrounded and the user
// taps a notification, deep-link to the originating conversation/game via the
// `route` extra the backend attaches (lxmf:<hash> / lrgp:<session_id> /
// channels:<hub_hash>:<hex_utf8_room>).
// Desktop notify-rust exposes no tap callback. Android carries the route in
// `extra`; iOS notification 2.3.3 preserves it as `actionTypeId`.
function _decodeChannelNotificationRoute(route) {
    var match = /^channels:([0-9a-f]{32}):([0-9a-f]{2,512})$/.exec(String(route || ''));
    if (!match || match[2].length % 2 !== 0) return null;
    var bytes = new Uint8Array(match[2].length / 2);
    for (var i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(match[2].slice(i * 2, i * 2 + 2), 16);
    }
    var room;
    try {
        if (typeof TextDecoder === 'function') {
            room = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } else {
            var encoded = '';
            for (var j = 0; j < bytes.length; j++) {
                encoded += '%' + bytes[j].toString(16).padStart(2, '0');
            }
            room = decodeURIComponent(encoded);
        }
    } catch (_) {
        return null;
    }
    if (!room || room !== room.trim() || /[\u0000-\u001f\u007f]/.test(room)) return null;
    return { hub_destination_hash: match[1], room_name: room };
}

function _routeNotificationTap(payload, isCurrent) {
    isCurrent = typeof isCurrent === 'function' ? isCurrent : function() { return true; };
    if (!payload || typeof payload !== 'object' || !isCurrent()) return Promise.resolve(false);
    // Android delivers {inputValue, actionId, notification:{...,extra}}; a flat
    // shape (extra at top level) is tolerated for other backends.
    var extra = (payload.notification && payload.notification.extra) || payload.extra;
    var route = extra && extra.route;
    if (typeof route !== 'string') {
        var notification = payload.notification || payload;
        route = notification && notification.actionTypeId;
    }
    if (typeof route !== 'string') return Promise.resolve(false);
    if (route.indexOf('channels:') === 0) {
        var channel = _decodeChannelNotificationRoute(route);
        if (channel && typeof window.channelsOpenNotificationRoute === 'function') {
            return Promise.resolve(window.channelsOpenNotificationRoute(
                channel.hub_destination_hash,
                channel.room_name,
                isCurrent
            )).then(function(applied) { return applied === true; }).catch(function() { return false; });
        }
        return Promise.resolve(false);
    }
    var sep = route.indexOf(':');
    if (sep < 0) return Promise.resolve(false);
    var kind = route.slice(0, sep);
    var id = route.slice(sep + 1);
    if (!id) return Promise.resolve(false);
    if (kind === 'lxmf') {
        // `lxmf:<peer>` is Main; `lxmf:<peer>:<thread>` a side conversation.
        var parts = /^([0-9a-f]{32})(?::((?:[0-9a-f]{2}){1,64}))?$/.exec(id);
        if (!parts) return Promise.resolve(false);
        if (typeof openConversationWith === 'function') {
            openConversationWith(parts[1], { thread: parts[2] || '' });
            return Promise.resolve(true);
        }
    } else if (kind === 'lrgp') {
        if (typeof window.openGameSession === 'function') {
            return Promise.resolve(window.openGameSession(id, isCurrent))
                .then(function(applied) { return applied === true; }).catch(function() { return false; });
        }
    } else if (kind === 'lxst' || kind === 'answer') {
        // The ringing call. On iOS the call screen already shows it from the link (`ios_call_launch`), and
        // the page opens the caller's conversation under it, or Calls without one, where the call ends;
        // elsewhere the call screen shows from the host's state. Only Android's Answer answers here.
        if (!/^[0-9a-f]{32}$/.test(id)) return Promise.resolve(false);
        var refreshed = typeof window.voiceRefreshStatus === 'function'
            ? Promise.resolve(window.voiceRefreshStatus()).catch(function() {}) : Promise.resolve();
        return refreshed.then(function() {
            if (!isCurrent()) return false;
            if (kind === 'answer') {
                return typeof window.voiceAnswerFromAlert === 'function' && window.voiceAnswerFromAlert(id) === true;
            }
            if (window.__RATSPEAK_IOS__ !== true) return true;
            var caller = typeof window.voiceCallerOf === 'function' ? window.voiceCallerOf(id) : null;
            var known = caller && typeof lxmfConversations !== 'undefined' && Array.isArray(lxmfConversations) &&
                lxmfConversations.some(function(c) { return c && c.hash === caller; });
            if (known && typeof openConversationWith === 'function') {
                openConversationWith(caller, { thread: '' });
                return true;
            }
            if (typeof switchView === 'function') {
                switchView('calls');
                return true;
            }
            return false;
        });
    } else if (kind === 'view' && (id === 'channels' || id === 'games')) {
        // A counted channel or game alert across rooms or games (iOS): that tab.
        if (typeof switchView !== 'function') return Promise.resolve(false);
        switchView(id);
        return Promise.resolve(true);
    } else if (kind === 'view' && id === 'messages') {
        // A counted message alert across conversations (iOS): the list of them, no conversation open.
        if (typeof switchView !== 'function') return Promise.resolve(false);
        switchView('message');
        var top = RS.viewStack && typeof RS.viewStack.top === 'function' ? RS.viewStack.top() : null;
        if (top && top.viewId === 'chat-detail') RS.viewStack.pop();
        return Promise.resolve(true);
    } else if (kind === 'callback') {
        // A missed call's Call back: the conversation, and the call from it.
        if (!/^[0-9a-f]{32}$/.test(id) || typeof window.voiceCallBack !== 'function') return Promise.resolve(false);
        return Promise.resolve(window.voiceCallBack(id, isCurrent)).then(function(applied) { return applied === true; })
            .catch(function() { return false; });
    } else if (kind === 'missed') {
        // A call that rang out: the caller's conversation, else call history.
        if (!/^[0-9a-f]{32}$/.test(id)) return Promise.resolve(false);
        var known = typeof lxmfConversations !== 'undefined' && Array.isArray(lxmfConversations) &&
            lxmfConversations.some(function(c) { return c && c.hash === id; });
        if (known && typeof openConversationWith === 'function') {
            openConversationWith(id, { thread: '' });
            return Promise.resolve(true);
        }
        if (typeof switchView === 'function') {
            switchView('calls');
            return Promise.resolve(true);
        }
    }
    return Promise.resolve(false);
}

// Android owns the pending route across document reloads. A parsed page is not
// ready to consume it: the host gate, unlock and the initial navigation must
// settle too.
var _androidNotificationRouteAttempt = null;

function _notificationDashboardCanNavigate() {
    return document.readyState !== 'loading' && !document.hidden &&
        typeof _navInitialLoad !== 'undefined' && !_navInitialLoad &&
        (typeof _navTransitioning === 'undefined' || !_navTransitioning) &&
        !(typeof _isHostGated === 'function' && _isHostGated()) &&
        !document.getElementById('hw-unlock-overlay');
}

function _receiveAndroidNotificationRoute(route, token, remainingMs) {
    if (typeof route !== 'string' || typeof token !== 'string' ||
            !/^[1-9][0-9]{0,18}$/.test(token) ||
            !Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs > 30000) return false;
    var attempt = _androidNotificationRouteAttempt;
    if (!attempt || attempt.token !== token || attempt.route !== route) {
        attempt = { token: token, route: route, pending: false, applied: false,
            deadline: performance.now() + remainingMs };
        _androidNotificationRouteAttempt = attempt;
    }
    if (attempt.applied) return true;
    function current() {
        return _androidNotificationRouteAttempt === attempt &&
            performance.now() < attempt.deadline && _notificationDashboardCanNavigate();
    }
    if (attempt.pending || !current()) return false;
    attempt.pending = true;
    RS.invoke('api_startup_progress')
        .then(function(progress) {
            if (!current() || !progress || progress.stage !== 'ready' || progress.hw_locked) return false;
            return _routeNotificationTap({ extra: { route: route } }, current);
        }).then(function(applied) {
            if (_androidNotificationRouteAttempt === attempt) {
                attempt.applied = applied === true && performance.now() < attempt.deadline;
            }
        }).catch(function() {
            // Keep the native pending route. Never log its destination/content.
        }).finally(function() { attempt.pending = false; });
    return false;
}

function _wakeAndroidNotificationRouting() {
    if (window.RatspeakAndroid && typeof window.RatspeakAndroid.notificationDashboardReady === 'function') {
        window.RatspeakAndroid.notificationDashboardReady();
    }
}

// Unlock reloads the same WebView, so there may be no new native view or
// onResume callback after the previous bounded readiness attempt expired.
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { setTimeout(_wakeAndroidNotificationRouting, 0); });
} else {
    setTimeout(_wakeAndroidNotificationRouting, 0);
}

function _initNotificationTapRouting() {
    var core = window.__TAURI__ && window.__TAURI__.core;
    if (!core || typeof core.addPluginListener !== 'function') return false;
    var p = core.addPluginListener('notification', 'actionPerformed', _routeNotificationTap);
    if (p && typeof p.catch === 'function') {
        p.catch(function(e) { window.RS.diag('warn', '[notif-tap] register failed:', e); });
    }
    return true;
}

(function _armNotificationTapRouting() {
    if (_initNotificationTapRouting()) return;
    // Tauri globals can inject after DOMContentLoaded on iOS WKWebView; poll briefly.
    var attempts = 0;
    var iv = setInterval(function() {
        attempts++;
        if (_initNotificationTapRouting() || attempts >= 20) clearInterval(iv);
    }, 50);
})();

// Desktop: a tapped alert brings the window forward and names its route. The
// page opens it once it can navigate, within a few seconds.
var DESKTOP_NOTIFICATION_ROUTE_WAIT_MS = 5000;

function _receiveDesktopNotificationRoute(payload) {
    var route = payload && payload.route;
    if (typeof route !== 'string') return;
    var deadline = performance.now() + DESKTOP_NOTIFICATION_ROUTE_WAIT_MS;
    function current() { return performance.now() < deadline; }
    (function attempt() {
        if (!current()) return;
        if (!_notificationDashboardCanNavigate()) {
            setTimeout(attempt, 100);
            return;
        }
        _routeNotificationTap({ extra: { route: route } }, current);
    })();
}

RS.listen('notification_route', _receiveDesktopNotificationRoute);

// The full statistics are Ratspeak Core's; the messenger hears whether the
// network is up and its path index's revision, when either changes.
RS.listen('network_reach', function(data) {
    if (!data || typeof data !== 'object') return;
    lastReach = data;
    _anyInterfaceOnline = data.connected === true;
    if (typeof PeersCache !== 'undefined' && PeersCache) PeersCache.syncPathIndex(data.path_index_revision);
    if (typeof channelsNetworkChanged === 'function') channelsNetworkChanged();
    if (_anyInterfaceOnline && typeof scheduleFirstRunTooltip === 'function') {
        scheduleFirstRunTooltip(600);
    }

    // path_age/hops/via change with path_table; renderer dirty-keys dedupe.
    if (typeof renderStandaloneContactList === 'function') renderStandaloneContactList();
    if (typeof updatePeersFromStats === 'function') updatePeersFromStats();

    var dashView = document.getElementById('view-dashboard');
    if (dashView && dashView.classList.contains('active') && typeof renderDashboardSummaries === 'function') {
        renderDashboardSummaries(data);
    }
});

// Single batched event per poll keeps WebView JNI global refs flat.
RS.listen('peers_updated', function(payload) {
    if (typeof PeersCache === 'undefined' || !PeersCache) return;
    var rows = (payload && Array.isArray(payload.peers)) ? payload.peers : null;
    if (rows) PeersCache.applyBatch(rows);
});
RS.listen('peer_removed', function(payload) {
    if (typeof PeersCache !== 'undefined' && PeersCache) {
        var hash = (payload && typeof payload === 'object') ? payload.hash : payload;
        PeersCache.applyRemoved(hash);
    }
});
// The pruner removes peers a batch per event, so the list re-renders once per batch.
RS.listen('peers_removed', function(payload) {
    if (typeof PeersCache === 'undefined' || !PeersCache) return;
    if (payload && Array.isArray(payload.hashes)) PeersCache.applyRemovedBatch(payload.hashes);
});
// Route changes between polls; the stats that follow carry the revision.
RS.listen('path_index_delta', function(delta) {
    if (typeof PeersCache !== 'undefined' && PeersCache) PeersCache.applyPathIndexDelta(delta);
});

function _renderPathCacheCleared() {
    if (typeof PeersCache !== 'undefined' && PeersCache) PeersCache.clearPathIndex();
    if (typeof updatePeersFromStats === 'function') updatePeersFromStats();
    if (typeof renderStandaloneContactList === 'function') renderStandaloneContactList();
}

// keepOnFailure: the peers still exist (a bulk delete changed only their
// flags), so a failed reload must not empty the list.
function _reloadPeersAfterCacheClear(keepOnFailure) {
    if (typeof PeersCache === 'undefined' || !PeersCache) return;
    if (typeof RS === 'undefined' || typeof RS.invoke !== 'function') {
        if (!keepOnFailure && typeof PeersCache.clear === 'function') PeersCache.clear();
        return;
    }
    RS.invoke('api_get_peers_snapshot').then(function(rows) {
        if (typeof PeersCache.replace === 'function') {
            PeersCache.replace(rows);
        } else {
            PeersCache.clear();
            if (typeof PeersCache.init === 'function') PeersCache.init().catch(function() {});
        }
    }).catch(function() {
        if (!keepOnFailure && typeof PeersCache.clear === 'function') PeersCache.clear();
    });
}

RS.listen('paths_cleared', function() {
    _renderPathCacheCleared();
});

RS.listen('announces_cleared', function() {
    _reloadPeersAfterCacheClear();
});


RS.listen('identity_reset', function(data) {
    try {
        if (RS.privateStorage) RS.privateStorage.clear();
        else {
        localStorage.removeItem('ratspeak_identity_hash');
        localStorage.removeItem('ratspeak_identity_name');
        for (var i = localStorage.length - 1; i >= 0; i--) {
            var k = localStorage.key(i);
            if (k && (k.indexOf('ratspeak_identity_') === 0 || k.indexOf('ratspeak_drafts_') === 0)) {
                localStorage.removeItem(k);
            }
        }
        }
    } catch (_) {}
    // Drop cached peers immediately so pre-reset rows don't flash before reload.
    if (typeof PeersCache !== 'undefined' && PeersCache && typeof PeersCache.clear === 'function') {
        PeersCache.clear();
    }
    waitForServerAndReload(20, '/');
});

RS.listen('system_status', function(data) {
    if (!data || typeof data !== 'object') return;
    if (data.status === 'ready') {
        _initialConnectDone = true;
        if (typeof loadConversations === 'function') loadConversations();
        if (typeof loadIdentities === 'function') loadIdentities();
        return;
    }
    if (!_initialConnectDone) _initialConnectDone = true;
});


// Android took the audio from a recording, which the host has ended; the
// page discards the draft.
RS.listen('voice_memo_interrupted', function(payload) {
    var vm = window.RS && window.RS.voiceMemos;
    var token = String(payload && payload.session_token || '');
    if (token && vm && typeof vm.handleAudioInterruption === 'function') vm.handleAudioInterruption(token);
});

// A database write failed; the core sends each operation once per session.
RS.listen('storage_error', function(data) {
    if (!data || !data.details) return;
    var details = String(data.details);
    showToast(String(data.message || "Ratspeak couldn't save some changes."), 'toast-error', 5000, function() {
        Promise.resolve(RS.copyText(details)).then(function(copied) {
            if (copied) showCopyConfirmationToast('Details');
            else showToast('Could not copy details', 'toast-error', 3000);
        });
    }, 'Copy details');
});

// Whether the announce stamp is still being made; a queued announce waits for it.
window._announceStamp = window._announceStamp || null;
RS.listen('announce_stamp', function(data) {
    if (!data || !data.state) return;
    window._announceStamp = data;
    if (RS.welcome && typeof RS.welcome.stampChanged === 'function') RS.welcome.stampChanged(data);
});

// An announce the network refused (too large to relay): said once per name and status.
RS.listen('identity_error', function(data) {
    if (data && data.error) showToast(String(data.error), 'toast-error', 6000);
});
