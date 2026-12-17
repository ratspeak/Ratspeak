function ratspeakSupportsFeatures(record) {
    if (!record || typeof record !== 'object') return false;
    if (record.supports_ratspeak === true) return true;
    var services = Array.isArray(record.services) ? record.services : [];
    return services.indexOf('ratspeak.client') !== -1;
}

function ratspeakRecordForHash(hash) {
    if (!hash) return null;
    if (typeof PeersCache !== 'undefined' && PeersCache && typeof PeersCache.get === 'function') {
        var peer = PeersCache.get(hash);
        if (peer) return peer;
    }
    if (typeof lxmfContacts !== 'undefined' && Array.isArray(lxmfContacts)) {
        for (var i = 0; i < lxmfContacts.length; i++) {
            if (lxmfContacts[i] && lxmfContacts[i].hash === hash) return lxmfContacts[i];
        }
    }
    return null;
}

function ratspeakSupportsFeaturesFor(recordOrHash) {
    if (!recordOrHash) return false;
    if (typeof recordOrHash === 'string') {
        return ratspeakSupportsFeatures(ratspeakRecordForHash(recordOrHash));
    }
    if (ratspeakSupportsFeatures(recordOrHash)) return true;
    if (recordOrHash.hash) {
        return ratspeakSupportsFeatures(ratspeakRecordForHash(recordOrHash.hash));
    }
    return false;
}

function ratspeakNameBadgeHtml(recordOrHash) {
    if (!ratspeakSupportsFeaturesFor(recordOrHash)) return '';
    return RS.kit.mark();
}

function ratspeakProfileStatusText(recordOrHash) {
    if (!ratspeakSupportsFeaturesFor(recordOrHash)) return '';
    var record = typeof recordOrHash === 'string' ? ratspeakRecordForHash(recordOrHash) : recordOrHash;
    if (!record || record.profile_status == null) return '';
    return String(record.profile_status).trim();
}

function ratspeakDisplayNameHtml(displayName, recordOrHash) {
    var nameHtml = '<bdi dir="auto">' + escapeHtml(String(displayName || '')) + '</bdi>';
    if (!ratspeakSupportsFeaturesFor(recordOrHash)) return nameHtml;
    return '<span class="ratspeak-name-label"><span class="ratspeak-name-text">' + nameHtml + '</span>' +
        ratspeakNameBadgeHtml(recordOrHash) + '</span>';
}

// PeersCache: single source of truth for peer rows on the JS side.
// Loaded once from `api_get_peers_snapshot`, updated by `peer_updated` /
// `peer_removed` / `peers_removed` events. Status tier is computed from
// `last_seen` alone — path_table presence informs route info but never the
// status dot.
// Tiers: reachable <2h, stale <1d, offline <7d, then culled. `unreachable`
// is a contact-only sentinel for rows where last_seen is null.
var PeersCache = (function() {
    var STALE_AFTER_SECS = 2 * 60 * 60;
    var OFFLINE_AFTER_SECS = 24 * 60 * 60;
    var CULL_AFTER_SECS = 7 * 24 * 60 * 60;
    var RETIER_INTERVAL_MS = 60 * 1000;
    // One ambiguous eight-hex name can be a deliberate username. A cluster is
    // the bridge-noise pattern we actually want to suppress.
    var BARE_HEX_CLUSTER_MIN = 3;

    var _cache = Object.create(null); // hash → entry
    var _subs = [];
    var _initialized = false;
    var _initPromise = null;
    var _loadFailed = false;
    var _retierTimer = null;
    // Product preference, default-on until the durable app-settings payload
    // arrives. This is presentation filtering only; it never creates an RNS
    // transport blackhole or mutates the peer database.
    var _hideKnownSpamPeers = true;

    // Memoized enriched() output; invalidated on cache mutation or when the
    // path_index reference changes. Avoids O(n) realloc on every render.
    var _enrichedCache = null;
    var _enrichedPathIndex = null;
    var _visibilityContextCache = null;

    // Every route, kept from `path_index_delta` events and the
    // `get_path_index` read; `network_reach` carries only its revision. The
    // host sends deltas only while this window is visible, so a hidden window
    // goes stale and reads again once shown.
    var _pathIndex = Object.create(null);
    var _pathIndexRevision = null;
    var _pathIndexSync = null;
    var _pathIndexStale = true;

    function _peerNoiseNameKind(displayName) {
        if (typeof displayName !== 'string') return false;
        var name = displayName.trim();
        if (!name) return false;
        if (/meshtastic/i.test(name) || /^![a-f0-9]{8}$/i.test(name)) return 'explicit';
        if (/^[a-f0-9]{8}$/i.test(name)) return 'bare-hex';
        return '';
    }

    function _isSuppressedPeerDisplayName(displayName) {
        return !!_peerNoiseNameKind(displayName);
    }

    function _normalizeServices(services) {
        if (!Array.isArray(services)) return [];
        var out = [];
        for (var i = 0; i < services.length; i++) {
            if (typeof services[i] !== 'string') continue;
            var s = services[i].trim();
            if (s && out.indexOf(s) === -1) out.push(s);
        }
        return out;
    }

    function _hasSupportedPeerService(entry) {
        if (!entry) return false;
        if (entry.is_contact) return true;
        var services = Array.isArray(entry.services) ? entry.services : [];
        return services.indexOf('lxmf.delivery') !== -1 || services.indexOf('lxst.telephony') !== -1;
    }

    function _supportsRatspeakFeatures(entry) {
        return ratspeakSupportsFeatures(entry);
    }

    function _hasConversationWith(hash) {
        if (!hash || typeof lxmfConversations === 'undefined' || !Array.isArray(lxmfConversations)) {
            return false;
        }
        for (var i = 0; i < lxmfConversations.length; i++) {
            if (lxmfConversations[i] && lxmfConversations[i].hash === hash) return true;
        }
        return false;
    }

    function _hasKnownPeerEvidence(entry) {
        if (!entry) return false;
        if (entry.is_contact || _supportsRatspeakFeatures(entry)) return true;
        if (typeof entry.profile_status === 'string' && entry.profile_status.trim()) return true;
        var services = Array.isArray(entry.services) ? entry.services : [];
        if (services.indexOf('lxst.telephony') !== -1) return true;
        return _hasConversationWith(entry.hash);
    }

    function _visibilityContext() {
        if (_visibilityContextCache) return _visibilityContextCache;
        var bareHexUnknownCount = 0;
        for (var hash in _cache) {
            if (!Object.prototype.hasOwnProperty.call(_cache, hash)) continue;
            var entry = _cache[hash];
            if (!_hasSupportedPeerService(entry) || _hasKnownPeerEvidence(entry)) continue;
            if (_peerNoiseNameKind(entry.display_name) === 'bare-hex') bareHexUnknownCount++;
        }
        _visibilityContextCache = { bareHexUnknownCount: bareHexUnknownCount };
        return _visibilityContextCache;
    }

    function _isSuppressedPeerEntry(entry, context) {
        if (!entry) return false;
        if (!_hasSupportedPeerService(entry)) return true;
        if (!_hideKnownSpamPeers || _hasKnownPeerEvidence(entry)) return false;
        var kind = _peerNoiseNameKind(entry.display_name);
        if (kind === 'explicit') return true;
        return kind === 'bare-hex' &&
            (context || _visibilityContext()).bareHexUnknownCount >= BARE_HEX_CLUSTER_MIN;
    }

    function setHideKnownSpamPeers(enabled) {
        var next = enabled !== false;
        if (next === _hideKnownSpamPeers) return;
        _hideKnownSpamPeers = next;
        _notify();
    }

    function hideKnownSpamPeersEnabled() {
        return _hideKnownSpamPeers;
    }

    function _windowVisible() {
        return typeof document === 'undefined' || !document.hidden;
    }

    function _resyncPathIndex() {
        if (_pathIndexSync) return _pathIndexSync;
        if (!_windowVisible()) return Promise.resolve();
        _pathIndexStale = false;
        _pathIndexSync = RS.invoke('get_path_index').then(function(snapshot) {
            _pathIndexSync = null;
            if (!snapshot || typeof snapshot !== 'object') {
                _pathIndexStale = true;
                return;
            }
            var entries = (snapshot.entries && typeof snapshot.entries === 'object') ? snapshot.entries : {};
            var index = Object.create(null);
            for (var h in entries) {
                if (Object.prototype.hasOwnProperty.call(entries, h)) index[h] = entries[h];
            }
            _pathIndex = index;
            _pathIndexRevision = snapshot.revision;
            _notify();
        }, function() {
            _pathIndexSync = null;
            _pathIndexStale = true;
        });
        return _pathIndexSync;
    }

    function _pathIndexWentStale() {
        _pathIndexStale = true;
        _resyncPathIndex();
    }

    // On attach, a host resync, or an identity change.
    function refreshPathIndex() {
        _pathIndexWentStale();
        return _pathIndexSync || Promise.resolve();
    }

    // A delta applies only on top of the revision it was made from.
    function applyPathIndexDelta(delta) {
        if (!delta || typeof delta !== 'object') return;
        if (_pathIndexSync || delta.base !== _pathIndexRevision) {
            _pathIndexWentStale();
            return;
        }
        var upsert = (delta.upsert && typeof delta.upsert === 'object') ? delta.upsert : {};
        for (var h in upsert) {
            if (Object.prototype.hasOwnProperty.call(upsert, h)) _pathIndex[h] = upsert[h];
        }
        var remove = Array.isArray(delta.remove) ? delta.remove : [];
        for (var i = 0; i < remove.length; i++) delete _pathIndex[remove[i]];
        _pathIndexRevision = delta.revision;
        _notify();
    }

    function syncPathIndex(revision) {
        if (typeof revision !== 'number' || revision === _pathIndexRevision) return;
        _pathIndexWentStale();
    }

    function clearPathIndex() {
        _pathIndex = Object.create(null);
        _pathIndexRevision = null;
        _pathIndexStale = true;
        _notify();
    }

    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', function() {
            if (_pathIndexStale && _windowVisible()) _resyncPathIndex();
        });
    }

    // Presence ages with time alone: a hidden window re-tiers once it shows again.
    var _retierPending = false;
    function _retier() {
        if (window.RS && typeof RS.windowShown === 'function' && !RS.windowShown()) {
            _retierPending = true;
            return;
        }
        _notify();
    }
    window.addEventListener('rs-window-shown', function() {
        if (!_retierPending) return;
        _retierPending = false;
        _notify();
    });

    function _notify() {
        _enrichedCache = null;
        _visibilityContextCache = null;
        for (var i = 0; i < _subs.length; i++) {
            try { _subs[i](); } catch (e) { /* swallow */ }
        }
    }

    function _normalizeRow(r) {
        if (!r || !r.hash) return null;
        var services = _normalizeServices(r.services);
        return {
            hash: r.hash,
            identity_hash: typeof r.identity_hash === 'string' ? r.identity_hash : '',
            telephony_hash: typeof r.telephony_hash === 'string' ? r.telephony_hash : '',
            last_seen: (r.last_seen === undefined || r.last_seen === null) ? null : r.last_seen,
            first_seen: (r.first_seen === undefined || r.first_seen === null) ? null : r.first_seen,
            display_name: typeof r.display_name === 'string' ? r.display_name : '',
            profile_status: typeof r.profile_status === 'string' ? r.profile_status : '',
            is_contact: !!r.is_contact,
            last_interface: typeof r.last_interface === 'string' ? r.last_interface : '',
            services: services,
            supports_ratspeak: services.indexOf('ratspeak.client') !== -1,
            signal: _normalizeSignal(r.signal),
        };
    }

    // The last direct radio packet's reading, as the runtime measured it; null when there is none.
    function _normalizeSignal(signal) {
        if (!signal || typeof signal !== 'object' || typeof signal.rssi !== 'number' || !isFinite(signal.rssi)) return null;
        return {
            rssi: signal.rssi,
            snr: typeof signal.snr === 'number' && isFinite(signal.snr) ? signal.snr : null,
            at: typeof signal.at === 'number' ? signal.at : null,
            interface: typeof signal.interface === 'string' ? signal.interface : '',
        };
    }

    // Idempotent — concurrent callers share the same in-flight Promise.
    function init() {
        if (_initPromise) return _initPromise;
        if (typeof RS === 'undefined' || typeof RS.invoke !== 'function') {
            return Promise.reject(new Error('RS.invoke unavailable'));
        }
        _initPromise = RS.invoke('api_get_peers_snapshot')
            .then(function(rows) {
                var fresh = Object.create(null);
                if (Array.isArray(rows)) {
                    for (var i = 0; i < rows.length; i++) {
                        var n = _normalizeRow(rows[i]);
                        if (n) fresh[n.hash] = n;
                    }
                }
                _cache = fresh;
                _initialized = true;
                _loadFailed = false;
                if (!_retierTimer) {
                    _retierTimer = setInterval(_retier, RETIER_INTERVAL_MS);
                }
                _notify();
            })
            .catch(function(e) {
                window.RS.diag('error', '[PeersCache] init failed:', e);
                _initPromise = null; // allow retry
                _loadFailed = !_initialized;
                _notify();
                throw e;
            });
        return _initPromise;
    }

    function _applyOne(payload) {
        var n = _normalizeRow(payload);
        if (!n) return false;
        var existing = _cache[n.hash];
        if (existing) {
            // last_interface is sticky (empty-string delta preserves the
            // prior value); first_seen is write-once (null preserves).
            if (payload.last_seen !== undefined) existing.last_seen = n.last_seen;
            if (payload.first_seen !== undefined && n.first_seen != null) {
                existing.first_seen = n.first_seen;
            }
            if (payload.display_name !== undefined) existing.display_name = n.display_name;
            if (payload.profile_status !== undefined) existing.profile_status = n.profile_status;
            if (payload.is_contact !== undefined) existing.is_contact = n.is_contact;
            if (payload.last_interface !== undefined && n.last_interface) {
                existing.last_interface = n.last_interface;
            }
            if (payload.identity_hash !== undefined) existing.identity_hash = n.identity_hash;
            if (payload.telephony_hash !== undefined) existing.telephony_hash = n.telephony_hash;
            if (payload.services !== undefined) {
                existing.services = n.services;
                existing.supports_ratspeak = n.supports_ratspeak;
            }
            if (payload.signal !== undefined) existing.signal = n.signal;
        } else {
            _cache[n.hash] = n;
        }
        return true;
    }

    function applyUpdated(payload) {
        if (_applyOne(payload)) _notify();
    }

    // Single notify per batch — N separate emits drained the wry/JNI
    // global-ref pool on busy hubs and SIGABRT'd within ~10 minutes.
    function applyBatch(rows) {
        if (!Array.isArray(rows) || rows.length === 0) return;
        var any = false;
        for (var i = 0; i < rows.length; i++) {
            if (_applyOne(rows[i])) any = true;
        }
        if (any) _notify();
    }

    function applyRemoved(hash) {
        applyRemovedBatch([hash]);
    }

    function applyRemovedBatch(hashes) {
        if (!Array.isArray(hashes)) return;
        var any = false;
        for (var i = 0; i < hashes.length; i++) {
            if (hashes[i] && _cache[hashes[i]]) {
                delete _cache[hashes[i]];
                any = true;
            }
        }
        if (any) _notify();
    }

    function replace(rows) {
        var fresh = Object.create(null);
        if (Array.isArray(rows)) {
            for (var i = 0; i < rows.length; i++) {
                var n = _normalizeRow(rows[i]);
                if (n) fresh[n.hash] = n;
            }
        }
        _cache = fresh;
        _initialized = true;
        _initPromise = null;
        _loadFailed = false;
        if (!_retierTimer) {
            _retierTimer = setInterval(_retier, RETIER_INTERVAL_MS);
        }
        _notify();
    }

    // Called on identity / factory reset so the pre-reset list doesn't
    // briefly paint while the page reload is in flight.
    function clear() {
        _cache = Object.create(null);
        _initialized = false;
        _initPromise = null;
        _pathIndex = Object.create(null);
        _pathIndexRevision = null;
        _pathIndexStale = true;
        _notify();
    }

    function get(hash) {
        var entry = _cache[hash] || null;
        return _isSuppressedPeerEntry(entry, _visibilityContext()) ? null : entry;
    }

    function getAll() {
        var out = [];
        var context = _visibilityContext();
        for (var h in _cache) {
            if (!Object.prototype.hasOwnProperty.call(_cache, h)) continue;
            if (_isSuppressedPeerEntry(_cache[h], context)) continue;
            out.push(_cache[h]);
        }
        return out;
    }

    function size() {
        var n = 0;
        var context = _visibilityContext();
        for (var h in _cache) {
            if (!Object.prototype.hasOwnProperty.call(_cache, h)) continue;
            if (_isSuppressedPeerEntry(_cache[h], context)) continue;
            n++;
        }
        return n;
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return function() {};
        _subs.push(fn);
        return function() {
            var i = _subs.indexOf(fn);
            if (i >= 0) _subs.splice(i, 1);
        };
    }

    // Pure function of last_seen — interface add/remove never moves tiers.
    function computeStatus(entry, nowSecs) {
        if (entry.last_seen == null) {
            return 'unreachable';
        }
        var age = nowSecs - entry.last_seen;
        if (age < STALE_AFTER_SECS) return 'reachable';
        if (age < OFFLINE_AFTER_SECS) return 'stale';
        if (age < CULL_AFTER_SECS) return 'offline';
        return 'offline';
    }

    // One ladder for captions, presence, and headers: Active, Seen recently, then the heard sentence.
    function computeActivity(entry, nowSecs) {
        if (entry.last_seen == null) return { tier: 'never', label: 'Not heard yet' };
        var age = Math.max(0, nowSecs - entry.last_seen);
        if (age < STALE_AFTER_SECS) return { tier: 'recent', label: 'Active' };
        if (age < OFFLINE_AFTER_SECS) return { tier: 'today', label: 'Seen recently' };
        return { tier: 'older', label: RS.kit.time.lastHeard(entry.last_seen) };
    }

    function computeRoute(pi) {
        if (!pi) return { state: 'none', label: 'No current path' };
        var hops = pi.hops != null ? pi.hops : null;
        if (hops === 0) return { state: 'direct', label: 'Direct' };
        if (hops !== null) return { state: 'routed', label: hops + ' hop' + (hops !== 1 ? 's' : '') };
        return { state: 'available', label: 'Available' };
    }

    function pathInfo(hash, service, pathLookup, nowSecs) {
        var pi = hash ? (pathLookup[hash] || null) : null;
        var route = computeRoute(pi);
        return {
            hash: hash || '',
            service: service,
            path: pi,
            hops: pi ? (pi.hops != null ? pi.hops : null) : null,
            via: pi ? (pi.via || null) : null,
            iface: pi ? (pi.interface || null) : null,
            path_age: (pi && pi.timestamp) ? (nowSecs - pi.timestamp) : null,
            path_updated: (pi && pi.timestamp) ? pi.timestamp : null,
            in_path: !!pi,
            route_state: route.state,
            route_label: route.label,
        };
    }

    function primaryRouteInfo(messageInfo, voiceInfo) {
        if (messageInfo.in_path) return messageInfo;
        if (voiceInfo.in_path) return voiceInfo;
        return messageInfo;
    }

    function isInitialized() { return _initialized; }

    // The snapshot never arrived, so an empty list means "didn't load", not "no peers".
    function loadFailed() { return _loadFailed; }

    // Conversation history is durable relationship evidence but is owned by
    // the messaging cache. Invalidate visibility when that cache changes.
    function visibilityContextChanged() {
        _notify();
    }

    // Most recently heard first, then the freshest path; Peers and Home share it.
    function compareByLastSeen(a, b) {
        var lsa = a.last_seen != null ? a.last_seen : -Infinity;
        var lsb = b.last_seen != null ? b.last_seen : -Infinity;
        if (lsa !== lsb) return lsb - lsa;
        var ta = a.path_age != null ? a.path_age : 999999;
        var tb = b.path_age != null ? b.path_age : 999999;
        return ta - tb;
    }

    // Cache rows overlaid with the path index, which covers the full route set
    // once read. Same row shape as lxmf.js/health.js expect.
    function enriched() {
        var pathIndex = _pathIndexRevision !== null ? _pathIndex : null;
        if (_enrichedCache && _enrichedPathIndex === pathIndex) {
            return _enrichedCache;
        }
        var entries = getAll();
        var nowSecs = Date.now() / 1000;
        var pathLookup = Object.create(null);
        if (pathIndex) {
            for (var h in pathIndex) {
                if (Object.prototype.hasOwnProperty.call(pathIndex, h)) pathLookup[h] = pathIndex[h];
            }
        }
        var out = new Array(entries.length);
        for (var j = 0; j < entries.length; j++) {
            var entry = entries[j];
            var messageInfo = pathInfo(entry.hash, 'lxmf.delivery', pathLookup, nowSecs);
            var voiceInfo = pathInfo(entry.telephony_hash || '', 'lxst.telephony', pathLookup, nowSecs);
            var primaryInfo = primaryRouteInfo(messageInfo, voiceInfo);
            var pi = primaryInfo.path;
            var hops = primaryInfo.hops;
            var pathAge = primaryInfo.path_age;
            var activity = computeActivity(entry, nowSecs);
            var routeLabel = primaryInfo.route_label;
            if (primaryInfo.service === 'lxst.telephony' && primaryInfo.in_path) {
                routeLabel = 'Voice: ' + routeLabel;
            }
            // Iface precedence: live path_table > persisted last_interface
            // (so a peer survives a reboot with a route badge).
            var liveIface = pi ? (pi.interface || null) : null;
            var iface = liveIface || (entry.last_interface || null);
            out[j] = {
                hash: entry.hash,
                identity_hash: entry.identity_hash || '',
                telephony_hash: entry.telephony_hash || '',
                display_name: entry.display_name || '',
                profile_status: entry.profile_status || '',
                is_contact: !!entry.is_contact,
                services: Array.isArray(entry.services) ? entry.services.slice() : [],
                supports_ratspeak: _supportsRatspeakFeatures(entry),
                supports_lxst_call: Array.isArray(entry.services) && entry.services.indexOf('lxst.telephony') !== -1,
                last_seen: entry.last_seen,
                first_seen: entry.first_seen,
                last_interface: entry.last_interface || '',
                signal: entry.signal || null,
                hops: hops,
                via: pi ? (pi.via || null) : null,
                iface: iface,
                iface_is_live: !!liveIface,
                path_age: pathAge,
                path_updated: primaryInfo.path_updated,
                in_path: !!pi,
                route_hash: primaryInfo.hash,
                route_service: primaryInfo.service,
                message_route_hash: messageInfo.hash,
                message_route_label: messageInfo.route_label,
                message_route_state: messageInfo.route_state,
                message_in_path: messageInfo.in_path,
                message_hops: messageInfo.hops,
                message_path_age: messageInfo.path_age,
                message_iface: messageInfo.iface,
                message_iface_is_live: messageInfo.in_path,
                voice_route_hash: voiceInfo.hash,
                voice_route_label: voiceInfo.route_label,
                voice_route_state: voiceInfo.route_state,
                voice_in_path: voiceInfo.in_path,
                voice_hops: voiceInfo.hops,
                voice_path_age: voiceInfo.path_age,
                voice_iface: voiceInfo.iface,
                voice_iface_is_live: voiceInfo.in_path,
                status: computeStatus(entry, nowSecs),
                activity_tier: activity.tier,
                activity_label: activity.label,
                route_state: primaryInfo.route_state,
                route_label: routeLabel,
            };
        }
        _enrichedCache = out;
        _enrichedPathIndex = pathIndex;
        return out;
    }

    return {
        init: init,
        applyUpdated: applyUpdated,
        applyBatch: applyBatch,
        applyRemoved: applyRemoved,
        applyRemovedBatch: applyRemovedBatch,
        replace: replace,
        clear: clear,
        get: get,
        getAll: getAll,
        size: size,
        subscribe: subscribe,
        computeStatus: computeStatus,
        supportsRatspeakFeatures: _supportsRatspeakFeatures,
        isSuppressedPeerDisplayName: _isSuppressedPeerDisplayName,
        setHideKnownSpamPeers: setHideKnownSpamPeers,
        hideKnownSpamPeersEnabled: hideKnownSpamPeersEnabled,
        visibilityContextChanged: visibilityContextChanged,
        enriched: enriched,
        applyPathIndexDelta: applyPathIndexDelta,
        syncPathIndex: syncPathIndex,
        refreshPathIndex: refreshPathIndex,
        clearPathIndex: clearPathIndex,
        compareByLastSeen: compareByLastSeen,
        isInitialized: isInitialized,
        loadFailed: loadFailed,
    };
})();
