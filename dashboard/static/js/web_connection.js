// Loaded only by the packaged web bundle, before state.js. The native page
// retains its Tauri connection. Credentials and private caches stay in memory.
(function() {
    'use strict';
    window.RS = window.RS || {};
    var listeners = Object.create(null);
    var privateValues = Object.create(null);
    var preferences = Object.create(null);
    var trustedHosts = [];
    var controllers = new Set();
    var meta = null;
    var token = '';
    var socket = null;
    var cursor = null;
    var connecting = false;
    var ended = false;
    var ready = false;
    var retry = null;
    var expiry = null;
    var handshakeDeadline = null;
    var idleUntil = 0;
    var absoluteUntil = 0;
    var lastActivity = 0;
    var waiters = [];
    var eventRevision = Object.create(null);
    var identitySignature = '';
    var endingAccess = false;
    var signoutToken = '';
    var finishingSignout = false;
    var endRetry = null;
    var state = {state:'connecting'};
    var SIGNOUT_KEY = 'ratspeak_web_signout_pending';
    // This browser's first-run agreement, as an app keeps it in its preferences: each document's version and when.
    var AGREEMENT_KEY = 'ratspeak_web_agreement';
    var localNames = ['app_info','host_state','host_reconnect','api_set_foreground','set_native_theme','agreement_state','accept_agreement',
        'set_appearance','set_text_scale','set_peers_sort','set_hide_known_spam_peers','set_paper_messages_enabled',
        'api_notification_settings','voice_status','api_trusted_link_hosts','trust_link_host','untrust_link_host',
        'clear_trusted_link_hosts','open_external_url','open_support_email'];

    function error(code, message) { var value = new Error(message); value.code = code; return value; }
    function emit(name, data) {
        (listeners[name] || []).slice().forEach(function(listener) { try { listener(data); } catch (_) {} });
    }
    function publish(next) { state = next; emit('host_state', next); }
    function markSignout(pending) {
        try { if (pending) localStorage.setItem(SIGNOUT_KEY, '1'); else localStorage.removeItem(SIGNOUT_KEY); } catch (_) {}
    }
    function signoutPending() { try { return localStorage.getItem(SIGNOUT_KEY) === '1'; } catch (_) { return false; } }
    function agreementRecord() {
        try {
            var record = JSON.parse(localStorage.getItem(AGREEMENT_KEY) || 'null');
            return record && record.documents && typeof record.documents === 'object' ? record : null;
        } catch (_) { return null; }
    }
    function acceptAgreement(documents) {
        var ids = documents && typeof documents === 'object' ? Object.keys(documents) : [];
        if (ids.length < 1 || ids.length > 8) throw error('bad_request', 'An agreement names one to eight documents');
        ids.forEach(function(id) {
            if (!/^[a-z_]{1,32}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(String(documents[id]))) {
                throw error('bad_request', 'Unknown document or version: ' + id);
            }
        });
        var record = {documents:{}, at:Math.floor(Date.now() / 1000)};
        ids.forEach(function(id) { record.documents[id] = String(documents[id]); });
        try { localStorage.setItem(AGREEMENT_KEY, JSON.stringify(record)); }
        catch (_) { throw error('storage', 'This browser could not save your agreement'); }
        return record;
    }

    async function finishSignout() {
        if (!endingAccess || finishingSignout) return false;
        finishingSignout = true;
        var controller = new AbortController();
        var deadline = setTimeout(function() { controller.abort(); }, 15000);
        try {
            var options = {credentials:'same-origin', cache:'no-store', signal:controller.signal};
            if (!signoutToken) {
                var session = await fetch('/_gateway/session', options);
                if (session.status === 401) { endingAccess = false; markSignout(false); location.replace('/pair'); return true; }
                if (!session.ok) throw new Error('Host unavailable');
                signoutToken = (await session.json()).csrf;
            }
            if (signoutToken) {
                // Keep the logout bound to the ended grant. A later cookie
                // from a new pairing must not be revoked by an old tab.
                var response = await fetch('/_gateway/logout', Object.assign({}, options, {method:'POST', headers:{'X-Ratspeak-CSRF':signoutToken}}));
                if (!response.ok && response.status !== 401) throw new Error('Host unavailable');
            }
            endingAccess = false; signoutToken = ''; markSignout(false); location.replace('/pair'); return true;
        } catch (_) {
            if (document.body) document.body.textContent = 'This tab is closed. The host is unreachable; revocation will be retried when it reconnects. You can also revoke this browser in Ratspeak Core on the host computer.';
            clearTimeout(endRetry); endRetry = setTimeout(finishSignout, 10000); return false;
        }
        finally { clearTimeout(deadline); finishingSignout = false; }
    }

    async function fetchGateway(path, options, binary) {
        if (ended) throw error('unauthorized', 'This browser session has ended');
        var controller = new AbortController();
        controllers.add(controller);
        var timer = setTimeout(function() { controller.abort(); }, 30000);
        try {
            var response = await fetch('/_gateway/' + path, Object.assign({
                credentials:'same-origin', cache:'no-store', signal:controller.signal,
            }, options || {}));
            if (response.status === 401) {
                endAccess('Pair again on the host computer.');
                throw error('unauthorized', 'This browser session has ended');
            }
            if (!response.ok) {
                var problem = await response.json().catch(function() { return {}; });
                throw error(problem.code || 'request_failed', problem.message || 'The host could not complete this request.');
            }
            var result = response.status === 204 ? {} : binary ? await response.arrayBuffer() : await response.json();
            if (ended) throw error('unauthorized', 'This browser session has ended');
            return result;
        } finally { clearTimeout(timer); controllers.delete(controller); }
    }

    function clearPrivateView() {
        meta = null; cursor = null; preferences = Object.create(null); trustedHosts = [];
        identitySignature = ''; eventRevision = Object.create(null);
        privateValues = Object.create(null);
        controllers.forEach(function(controller) { controller.abort(); }); controllers.clear();
        try { if (typeof _rsIdentityReplacedUnseen === 'function') _rsIdentityReplacedUnseen(); } catch (_) {}
        emit('web_session_ended', {});
        listeners = Object.create(null);
        try { if (typeof handleAttachmentMemoryPressure === 'function') handleAttachmentMemoryPressure(true); } catch (_) {}
        try { if (RS.voiceMemos) RS.voiceMemos.releaseInactiveMedia(true); } catch (_) {}
        try { if (typeof PeersCache !== 'undefined' && PeersCache.clear) PeersCache.clear(); } catch (_) {}
        document.querySelectorAll('audio,video').forEach(function(media) { try { media.pause(); media.removeAttribute('src'); media.load(); } catch (_) {} });
        document.querySelectorAll('input,textarea').forEach(function(input) { input.value = ''; });
        document.querySelectorAll('[src^="blob:"],[href^="blob:"]').forEach(function(element) {
            try { URL.revokeObjectURL(element.src || element.href); } catch (_) {}
        });
        if (document.body) document.body.replaceChildren();
    }

    function endAccess(message, navigate) {
        if (ended) return;
        ended = true; ready = false; token = '';
        clearTimeout(retry); clearTimeout(expiry); clearTimeout(handshakeDeadline);
        if (socket) { socket.onclose = null; socket.onmessage = null; socket.onopen = null; socket.onerror = null; socket.close(); socket = null; }
        waiters.splice(0).forEach(function(waiter) { clearTimeout(waiter.timer); waiter.reject(error('unauthorized', message)); });
        clearPrivateView();
        if (document.body) { var text = document.createElement('p'); text.textContent = message; document.body.appendChild(text); }
        if (navigate !== false) location.replace('/pair');
    }

    function armExpiry(idle, absolute) {
        var now = Date.now();
        idleUntil = now + Math.max(0, Number(idle) || 0) * 1000;
        absoluteUntil = now + Math.max(0, Number(absolute) || 0) * 1000;
        clearTimeout(expiry);
        expiry = setTimeout(function() { endAccess('This browser session expired. Pair again on the host computer.'); }, Math.max(0, Math.min(idleUntil, absoluteUntil) - now));
    }

    function whenReady() {
        if (ended) return Promise.reject(error('unauthorized', 'This browser session has ended'));
        if (ready) return Promise.resolve();
        if (waiters.length >= 64) return Promise.reject(error('busy', 'Too many browser requests; try again'));
        return new Promise(function(resolve, reject) {
            var waiter = {resolve:resolve, reject:reject};
            waiter.timer = setTimeout(function() {
                waiters = waiters.filter(function(item) { return item !== waiter; });
                reject(error('host_unavailable', 'The host is unavailable. Reconnect to its network.'));
            }, 20000);
            waiters.push(waiter);
        });
    }

    function disconnected() {
        if (ended) return;
        ready = false; connecting = false; token = '';
        publish({state:'connecting'});
        emit('web_connection', {connected:false});
        clearTimeout(retry);
        retry = setTimeout(connect, 1500);
    }

    async function connect() {
        if (ended || connecting || ready) return;
        connecting = true;
        try {
            var next = await fetchGateway('session');
            if (endingAccess) { connecting = false; return; }
            if (next.protocol !== 1 || next.api !== '1.1' || !Array.isArray(next.commands) || !Array.isArray(next.events)) {
                throw error('version_mismatch', 'Update the Messenger web bundle and reload this page.');
            }
            if (meta && (meta.epoch !== next.epoch || meta.igen !== next.igen || meta.rgen !== next.rgen ||
                    !meta.identity || !next.identity || meta.identity.active !== next.identity.active)) {
                endAccess('The host identity or session changed. Pair again.'); return;
            }
            meta = next; token = next.csrf;
            armExpiry(next.idle_remaining_seconds, next.absolute_remaining_seconds);
            if (signoutPending()) {
                await fetchGateway('logout', {method:'POST', headers:{'X-Ratspeak-CSRF':token}});
                markSignout(false); endAccess('Browser access ended.'); return;
            }
            var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/_gateway/events';
            var current = new WebSocket(url, ['ratspeak.web.v1', 'csrf.' + token]);
            socket = current;
            var handshake = handshakeDeadline = setTimeout(function() { current.close(); }, 10000);
            current.onopen = function() { current.send(JSON.stringify({type:'hello', protocol:1, api:next.api, after:cursor})); };
            current.onmessage = function(event) {
                if (ended || socket !== current) return;
                var frame;
                try { frame = JSON.parse(event.data); } catch (_) { current.close(1002); return; }
                if (frame.type === 'ready') {
                    if (frame.protocol !== 1 || frame.epoch !== next.epoch || frame.igen !== next.igen || frame.rgen !== next.rgen) {
                        endAccess('The host session changed. Pair again.'); return;
                    }
                    clearTimeout(handshake); connecting = false; ready = true;
                    publish({state:'ready', identity:next.identity, epoch:next.epoch, igen:next.igen, rgen:next.rgen, stage:'ready'});
                    emit('web_connection', {connected:true, insecure_http:next.insecure_http});
                    waiters.splice(0).forEach(function(waiter) { clearTimeout(waiter.timer); waiter.resolve(); });
                } else if (frame.type === 'event' && frame.event) {
                    var item = frame.event;
                    if (item.epoch !== next.epoch || item.igen !== next.igen || item.rgen !== next.rgen) { endAccess('The host session changed. Pair again.'); return; }
                    if (cursor && cursor.epoch === item.epoch && cursor.igen === item.igen && item.seq <= cursor.seq) return;
                    cursor = {epoch:item.epoch, igen:item.igen, seq:item.seq};
                    if (next.events.indexOf(item.name) !== -1) {
                        eventRevision[item.name] = (eventRevision[item.name] || 0) + 1;
                        if (item.name === 'lxmf_identity') identitySignature = JSON.stringify(item.payload);
                        emit(item.name, item.payload);
                    }
                } else if (frame.type === 'resync') { cursor = null; emit('host_resync', {}); }
            };
            current.onerror = function() {};
            current.onclose = function(event) {
                clearTimeout(handshake);
                if (socket !== current || ended) return;
                socket = null;
                if (event.code === 4001) endAccess('This browser session has ended. Pair again on the host computer.');
                else if (event.code === 1002) { ready = false; connecting = false; publish({state:'version_mismatch', update:'app'}); }
                else disconnected();
            };
        } catch (problem) {
            connecting = false;
            if (ended) return;
            if (problem.code === 'version_mismatch') { publish({state:'version_mismatch', update:'app'}); return; }
            disconnected();
        }
    }

    async function invokeRemote(name, args) {
        await whenReady();
        if (meta.commands.indexOf(name) === -1) throw error('forbidden', 'This action is available on the host computer.');
        var contactsRevision = eventRevision.contacts_update || 0;
        var unreadRevision = eventRevision.unread_total || 0;
        var identityRevision = eventRevision.lxmf_identity || 0;
        var result = await fetchGateway('call/' + encodeURIComponent(name), {
            method:'POST', headers:{'Content-Type':'application/json', 'X-Ratspeak-CSRF':token}, body:JSON.stringify(args || {}),
        }, name === 'api_file_read_chunk');
        if ((name === 'api_identity' || name === 'api_list_identities') && identityRevision === (eventRevision.lxmf_identity || 0)) {
            var row = name === 'api_list_identities' ? result.find(function(row) { return row.is_active; }) : result;
            if (row && meta && row.hash === meta.identity.active) {
                var identity = {hash:row.lxmf_destination || row.lxmf_hash, identity_hash:row.hash, display_name:row.display_name || '', status:row.status || ''};
                var signature = JSON.stringify(identity);
                if (identity.hash && signature !== identitySignature) { identitySignature = signature; emit('lxmf_identity', identity); }
            }
        }
        if (name === 'api_contacts' && contactsRevision === (eventRevision.contacts_update || 0)) emit('contacts_update', result);
        if (name === 'api_lxmf_conversations' && unreadRevision === (eventRevision.unread_total || 0)) {
            var count = result.reduce(function(total, row) { return total + Math.max(0, Number(row.unread) || 0); }, 0);
            emit('unread_total', {count:count});
        }
        return result;
    }

    function appearance() {
        var current = RS.appearance && RS.appearance.get ? RS.appearance.get() : {family:'nord', preference:'auto'};
        var background = RS.appearance && RS.appearance.background ? RS.appearance.background() : 'none';
        return {theme_family:current.family, theme_mode:current.preference, conversation_background:background};
    }

    async function invoke(name, args) {
        args = args || {};
        if (ended) throw error('unauthorized', 'This browser session has ended');
        if (name === 'host_state') return state;
        if (name === 'host_reconnect') { connect(); return state; }
        if (name === 'agreement_state') return {accepted:agreementRecord()};
        if (name === 'accept_agreement') return {accepted:acceptAgreement(args.documents)};
        if (name === 'api_set_foreground') return {foreground:!!(args.args && args.args.foreground)};
        if (name === 'app_info') { await whenReady(); return {name:'Ratspeak', version:meta.messenger_version}; }
        if (name === 'set_native_theme') return {};
        if (name === 'voice_status') return {enabled:false, running:false, microphone_muted:true, snapshot:null};
        if (name === 'api_notification_settings') return {enabled:false, ios_stubbed:false, preview:'neither'};
        if (name === 'api_app_settings') {
            var base = await invokeRemote(name, {});
            return Object.assign({}, base, {text_scale_percent:RS.textScale ? RS.textScale.get() : 100}, preferences, appearance());
        }
        var patch = null;
        if (name === 'set_appearance') patch = {theme_family:args.family, theme_mode:args.mode};
        if (name === 'set_conversation_background') {
            if (!RS.appearance || RS.appearance.normalizeBackground(args.background) !== args.background) throw error('bad_request', 'background must be none | polka | radio | ratspeak');
            patch = {conversation_background:args.background};
        }
        if (name === 'set_text_scale') patch = {text_scale_percent:RS.textScale ? RS.textScale.normalize(args.percent) : 100};
        if (name === 'set_peers_sort') patch = {peers_sort:args.sort};
        if (name === 'set_hide_known_spam_peers') patch = {hide_known_spam_peers:!!args.enabled};
        if (name === 'set_paper_messages_enabled') patch = {paper_messages_enabled:!!args.enabled};
        if (patch) {
            Object.assign(preferences, patch); emit('app_settings_updated', patch);
            return Object.assign({enabled:!!args.enabled, percent:patch.text_scale_percent, sort:patch.peers_sort}, patch,
                name === 'set_appearance' ? {theme_family:args.family, theme_mode:args.mode} : {},
                name === 'set_conversation_background' ? {background:args.background} : {});
        }
        if (name === 'api_trusted_link_hosts') return {hosts:trustedHosts.slice()};
        if (name === 'clear_trusted_link_hosts') { trustedHosts = []; return {hosts:[]}; }
        if (name === 'trust_link_host' || name === 'untrust_link_host') {
            var host = String(args.host || '').toLowerCase().replace(/^www\./, '');
            if (!/^[a-z0-9.-]{1,253}$/.test(host)) throw error('bad_request', 'Enter a valid website name');
            trustedHosts = trustedHosts.filter(function(item) { return item !== host; });
            if (name === 'trust_link_host') trustedHosts.push(host);
            trustedHosts = trustedHosts.slice(-200);
            return {hosts:trustedHosts.slice()};
        }
        if (name === 'open_external_url' || name === 'open_support_email') {
            var url = name === 'open_support_email'
                ? 'mailto:mail@ratspeak.org?subject=' + encodeURIComponent(String(args.subject || '')) + '&body=' + encodeURIComponent(String(args.body || ''))
                : String(args.url || '');
            var target = new URL(url);
            if (['https:','http:','mailto:'].indexOf(target.protocol) === -1) throw error('forbidden', 'This link cannot be opened in a browser');
            window.open(target.href, '_blank', 'noopener,noreferrer'); return {};
        }
        return invokeRemote(name, args);
    }

    function activity() {
        if (!ready || ended || document.hidden || Date.now() - lastActivity < 10000) return;
        lastActivity = Date.now();
        fetchGateway('activity', {method:'POST', headers:{'X-Ratspeak-CSRF':token}}).then(function(times) {
            armExpiry(times.idle_remaining_seconds, times.absolute_remaining_seconds);
        }).catch(function() {});
    }

    RS.connection = {
        kind:'web',
        invoke:invoke,
        supports:function(name) { return localNames.indexOf(name) !== -1 || !!(meta && meta.commands.indexOf(name) !== -1); },
        listen:function(name, handler, options) {
            var list = listeners[name] || (listeners[name] = []); list.push(handler);
            if (name === 'host_state') Promise.resolve().then(function() { handler(state); });
            var detach = function() { listeners[name] = (listeners[name] || []).filter(function(item) { return item !== handler; }); };
            if (options && options.required && ['host_state','host_resync','web_connection','web_session_ended','app_settings_updated'].indexOf(name) === -1) {
                return whenReady().then(function() {
                    if (meta.events.indexOf(name) === -1) { detach(); throw error('event_bridge_unavailable', 'This event is unavailable to browser clients'); }
                    return detach;
                });
            }
            return Promise.resolve(detach);
        },
        privateStorage: {
            getItem:function(key) { return Object.prototype.hasOwnProperty.call(privateValues, key) ? privateValues[key] : null; },
            setItem:function(key, value) { privateValues[key] = String(value); },
            removeItem:function(key) { delete privateValues[key]; },
            clear:function() { privateValues = Object.create(null); },
        },
        end:async function() {
            if (ended && !endingAccess) return;
            endingAccess = true; signoutToken = token;
            markSignout(true);
            endAccess('Ending browser access…', false);
            if (!await finishSignout()) throw error('host_unavailable', 'The host is unreachable; revocation will be retried.');
        },
        metadata:function() { return meta && {insecure_http:meta.insecure_http, connected:ready}; },
    };
    document.addEventListener('pointerdown', activity, {passive:true});
    document.addEventListener('keydown', activity, {passive:true});
    window.addEventListener('online', function() { if (endingAccess) { clearTimeout(endRetry); finishSignout(); } else { clearTimeout(retry); connect(); } });
    window.addEventListener('storage', function(event) {
        if (event.key === SIGNOUT_KEY && event.newValue === '1') endAccess('Browser access ended in another tab.', false);
        if (event.key === SIGNOUT_KEY && event.newValue === null && endingAccess) {
            endingAccess = false; signoutToken = ''; clearTimeout(endRetry);
        }
    });
    window.addEventListener('pagehide', function() { endAccess('Browser access is paused.', false); });
    window.addEventListener('pageshow', function(event) { if (event.persisted) location.reload(); });
    document.addEventListener('visibilitychange', function() {
        if (!document.hidden && !ready && !ended) { clearTimeout(retry); connect(); }
    });
    connect();
})();
