// You and the network in the shell: one status model from the host
// (api_network_status, then network_status), your ringed face in the sidebar foot (desktop), the
// phone heads' tag while the network needs you and the Menu's Ratspeak Core row, and the popover
// (desktop) or Quick controls (phone) they open.
(function() {
    'use strict';

    var NS = RS.kit.netStatus;
    var LIVE_DELAY = 3000;
    // How long a state holds before the tag says so: a first server often takes 10-20 s to connect, so 15 s;
    // trouble and a network you turned off say so at once. Ratspeak Core being off has its own banner.
    var TAG_WAITS = { connecting: 15000, looking: 5000, reconnecting: 5000, permission: 5000 };
    var TAG_AT_ONCE = { trouble: 1, netoff: 1, paused: 1, alloff: 1, notconn: 1 };
    var CORE_DETAIL = { connecting: 'Starting up', looking: 'Looking for peers', trouble: 'Messages wait to send',
        paused: 'Messages wait until you resume', alloff: 'Every connection is off', notconn: 'Join a server to start',
        coreoff: 'Messages wait until it’s on.' };
    var state = { status: null, types: null, reconnecting: false, absent: false, busy: {}, failed: {}, ready: null, identity: null, seq: 0 };
    var open = null;

    function esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function phone() { return typeof isCompactLayout === 'function' ? isCompactLayout() : window.innerWidth <= 768; }

    // ------------------------------------------------------------------ the model
    function current() {
        if (!state.status) return null;
        var m = NS.model(state.status, { now: Date.now(), reconnecting: state.reconnecting, absent: state.absent,
            coreOffAction: RS.coreOff ? RS.coreOff.action() : null });
        m.ways.forEach(function(w) {
            if (state.busy[w.kind]) w.busy = true;
            var why = state.failed[w.kind];
            if (why != null && !w.on) {
                w.t = null;
                w.st = why ? 'Couldn’t turn on: ' + why : 'Couldn’t turn on';
                w.stTone = 'trouble';
                w.full = w.st;
            }
        });
        return m;
    }
    // Before the host first answers: your name and nothing about the network.
    function shown() {
        return current() || { key: '', tone: 'muted', word: '', ways: [] };
    }
    function who() {
        var hash = typeof _shellAddress === 'string' ? _shellAddress : '';
        var name = typeof _shellName === 'string' && _shellName ? _shellName : 'Unnamed';
        var status = typeof _activeProfileStatus === 'string' ? _activeProfileStatus : '';
        return { name: name, status: status, hash: hash, short: hash ? RS.kit.hash.short(hash) : '' };
    }

    function load() {
        var seq = ++state.seq;
        return Promise.resolve(RS.invoke('api_network_status', {})).then(function(status) {
            if (seq !== state.seq || !status) return;
            state.reconnecting = false; state.absent = false;
            adopt(status);
        }, function() {});
    }

    function adopt(status) {
        state.status = status;
        // Peer rows read their connection kind from these types (peer_details.js).
        var types = JSON.stringify(status.interface_types || null);
        if (types !== state.types) {
            state.types = types;
            if (typeof peersConnectionKindsChanged === 'function') peersConnectionKindsChanged();
        }
        Object.keys(state.failed).forEach(function(kind) {
            var way = (status.ways || []).filter(function(w) { return w && w.kind === kind; })[0];
            var on = kind === 'ble' ? !!(status.ble && status.ble.on) : !!(way && way.items.some(function(it) { return it.state !== 'off'; }));
            if (on) delete state.failed[kind];
        });
        // The first-run tip and Channels wait for a connection that is set up.
        if (typeof updateFirstRunInterfaceHintGate === 'function') updateFirstRunInterfaceHintGate(status);
        paint();
    }

    // ------------------------------------------------------------------ the triggers
    function paintTriggers(m) {
        var me = who();
        var foot = document.getElementById('sidebar-you');
        if (foot) {
            foot.className = 'ui-nav-item shell-me shell-me--reach is-reach-' + m.tone;
            foot.setAttribute('aria-label', me.name + (m.word ? ', ' + m.word : '') + '. You and the network');
            var word = document.getElementById('sidebar-you-word');
            if (word) {
                word.className = NS.tones[m.tone].word;
                word.textContent = m.word;
            }
            var tip = document.getElementById('sidebar-you-tip');
            if (tip) tip.textContent = me.name + (m.word ? ' · ' + m.word : '');
        }
        var tagged = tagShows(m);
        Array.prototype.forEach.call(document.querySelectorAll('.shell-net-tag'), function(tag) { paintTag(tag, m, tagged); });
        paintCoreRow(m);
        speak(m);
    }

    var waitingSince = null, tagTimer = null;
    function tagShows(m) {
        if (!TAG_WAITS[m.key]) { waitingSince = null; return !!TAG_AT_ONCE[m.key]; }
        var now = Date.now();
        if (waitingSince === null) waitingSince = now;
        var left = waitingSince + TAG_WAITS[m.key] - now;
        if (left <= 0) return true;
        clearTimeout(tagTimer);
        tagTimer = setTimeout(paint, left);
        return false;
    }
    function reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    // The tag fades out before it goes (120 ms); it comes in from the right by its CSS.
    function paintTag(tag, m, show) {
        if (show) {
            clearTimeout(tag._leave);
            tag._leave = null;
            tag.className = 'ui-btn ui-btn--sm shell-net-tag is-reach-' + m.tone;
            tag.setAttribute('aria-label', 'Network: ' + m.word);
            var dot = tag.querySelector('.ui-dot');
            if (dot) dot.className = NS.tones[m.tone].dot;
            var word = tag.querySelector('.shell-net-tag-word');
            if (word) word.textContent = m.word;
            tag.hidden = false;
            return;
        }
        if (tag.hidden || tag._leave) return;
        var gone = function() { tag._leave = null; tag.hidden = true; tag.classList.remove('is-leaving'); };
        if (reducedMotion()) { gone(); return; }
        tag.classList.add('is-leaving');
        tag._leave = setTimeout(gone, 120);
    }

    // The Menu's Ratspeak Core row: the reach word in its tone, then a short detail. The row names Ratspeak Core, so
    // off is just Off.
    function coreDetail(m) {
        var reach = m.status ? Number(m.status.reach_count || 0) : 0;
        if (m.key === 'online') return 'Reaching ' + reach + (reach === 1 ? ' peer' : ' peers');
        if (m.key === 'bt') return 'Reaching ' + reach + ' nearby';
        return CORE_DETAIL[m.key] || '';
    }
    function paintCoreRow(m) {
        var row = document.getElementById('more-core');
        if (!row) return;
        var line = document.getElementById('more-core-state');
        var detail = coreDetail(m);
        if (line) {
            line.innerHTML = m.word ? '<span class="' + NS.tones[m.tone].dot + '" aria-hidden="true"></span><span class="' + NS.tones[m.tone].word + '">' +
                esc(m.key === 'coreoff' ? 'Off' : m.word) + '</span>' + (detail ? '<span class="t"> · ' + esc(detail) + '</span>' : '') : '';
        }
        row.setAttribute('aria-label', (m.key === 'coreoff' ? m.word : 'Ratspeak Core' + (m.word ? ', ' + m.word : '')) + '. Network status');
    }

    // The reach word speaks only when its tone changes, and only once that change has held 3 s.
    var spoken = null, speakTimer = null;
    function speak(m) {
        if (!m.key) return;
        if (spoken === null) { spoken = m.tone; return; }
        clearTimeout(speakTimer);
        if (m.tone === spoken) return;
        speakTimer = setTimeout(function() {
            var now = shown();
            if (!now.key || now.tone === spoken) return;
            spoken = now.tone;
            var live = document.getElementById('ns-live');
            if (live) live.textContent = now.word;
        }, LIVE_DELAY);
    }

    function paint() {
        var m = shown();
        paintTriggers(m);
        if (open && current()) refresh(current());
    }

    // ------------------------------------------------------------------ the popover and Quick controls
    function panelOpts() { return { form: 'panel', who: who() }; }
    function settle() {
        if (!open) return;
        // Standalone: one way, only while open, and Ratspeak Core offered.
        var client = RS.iosClient || RS.androidClient;
        if (client) client.adaptNetStatus(open.handle.el, current());
        var line = open.handle.el.querySelector('[data-ns-line]');
        if (line) line.id = open.form === 'quick' ? 'ns-qline' : 'ns-line';
        if (open.form === 'panel' && open.handle.place) open.handle.place();
    }
    function refresh(m) {
        if (!open || !open.handle.isOpen()) { open = null; return; }
        var el = open.handle.el;
        if (open.form === 'quick') {
            NS.update(el, m, { form: 'quick' });
            var title = el.querySelector('.ui-netstatus-qhead [data-ns-title]');
            if (title) {
                var dot = title.querySelector('.ui-dot');
                if (dot) dot.className = NS.tones[m.tone].dot;
                var text = title.querySelector('[data-ns-title-text]');
                if (text) text.textContent = m.title || m.word;
            }
            var qline = el.querySelector('.ui-netstatus-qhead [data-ns-line]');
            if (qline) qline.textContent = m.qline || m.line || '';
        } else {
            NS.update(el, m, panelOpts());
        }
        settle();
    }

    function closeOpen() {
        if (open && open.handle.isOpen()) open.handle.close(false);
        open = null;
    }

    function announce(btn) {
        if (typeof tryTriggerAnnounce !== 'function' || !tryTriggerAnnounce()) return;
        window.addEventListener('ratspeak-manual-announce-result', function result(e) {
            window.removeEventListener('ratspeak-manual-announce-result', result);
            var d = e.detail || {};
            var held = typeof announceStampWorking === 'function' && announceStampWorking();
            if (!d.success || held || d.disposition === 'already_queued' || d.disposition === 'deferred' || !btn.isConnected) return;
            btn.classList.add('is-success');
            btn.innerHTML = RS.kit.icon('check') + '<span>Announced</span>';
            setTimeout(function() {
                btn.classList.remove('is-success');
                btn.innerHTML = RS.kit.icon('megaphone') + '<span>Announce</span>';
                var m = current();
                if (m && m.acts) btn.disabled = !!m.acts.announceDisabled;
            }, 2500);
        });
    }

    function bind(el) {
        NS.bind(el, {
            model: function() { return current() || NS.model(null); },
            invoke: function(name, args) { return RS.invoke(name, args); },
            toast: function(text, tone) {
                if (typeof showToast === 'function') showToast(text, tone === 'error' ? 'toast-error' : 'toast-success', tone === 'error' ? 5000 : 2500);
            },
            open: function(route, arg) {
                closeOpen();
                if (route === 'app') { if (RS.openNetworkApp) RS.openNetworkApp(); return; }
                if (route === 'core_on') { if (RS.turnOnCore) RS.turnOnCore(); return; }
                // Standalone's first server joins here, through the welcome's W5.
                if (route === 'join') { if (RS.welcome && RS.welcome.replay) RS.welcome.replay(); return; }
                if (RS.openNetworkRoute) RS.openNetworkRoute(route, arg);
            },
            profile: function() { closeOpen(); switchView('identity'); },
            share: function() { closeOpen(); if (typeof openActiveIdentityContactCard === 'function') openActiveIdentityContactCard(); },
            announce: announce,
            busy: function(kind, on) {
                if (on) { state.busy[kind] = true; delete state.failed[kind]; } else delete state.busy[kind];
                paint();
            },
            failed: function(kind, err) {
                state.failed[kind] = err && err.message ? String(err.message) : (typeof err === 'string' ? err : '');
                paint();
            }
        });
    }

    // Opens from `trigger` (the foot, or a head's tag; none from the Menu row and other callers); a second
    // press closes it.
    function show(trigger) {
        if (typeof _isHostGated === 'function' && _isHostGated()) return;
        if (!state.status) { load().then(function() { if (state.status) show(trigger); }); return; }
        var m = current();
        var quick = phone();
        var handle = RS.kit.popover(trigger || null, quick ? {
            sheet: true, html: NS.render(m, { form: 'quick' }), head: NS.quickHead(m), sheetClass: 'ui-netstatus-sheet',
            label: 'Network', describedBy: 'ns-qline', focus: '[data-ns-title]', onClose: function() { open = null; }
        } : {
            sheet: false, placement: 'side', html: NS.render(m, panelOpts()), label: 'You and the network', describedBy: 'ns-line',
            focus: '[data-ns-title]', onClose: function() { open = null; }
        });
        if (!handle) { open = null; return; }
        open = { handle: handle, form: quick ? 'quick' : 'panel', trigger: trigger };
        bind(handle.el);
        settle();
    }

    // The trigger a person can see now: the sidebar foot, or the active tab root's tag; else none.
    function visibleTrigger() {
        if (!phone()) return document.getElementById('sidebar-you');
        return document.querySelector('.view.active .shell-net-tag:not([hidden])');
    }

    // ------------------------------------------------------------------ wiring
    document.addEventListener('click', function(e) {
        if (!e.target.closest) return;
        var t = e.target.closest('#sidebar-you, .shell-net-tag');
        if (t) {
            e.preventDefault();
            show(t);
            return;
        }
        if (e.target.closest('#more-core')) {
            e.preventDefault();
            if (RS.shell && RS.shell.closeMore) RS.shell.closeMore();
            show(null);
        }
    });

    RS.listen('network_status', function(status) {
        if (!status || typeof status !== 'object') return;
        state.seq++;
        state.reconnecting = false; state.absent = false;
        adopt(status);
    });
    // While the host is down the gate covers the window: a dropped link reads Reconnecting,
    // a host that is not running reads Network is off.
    var HOST_GONE = ['absent', 'network_starting', 'network_missing'];
    RS.listen('host_state', function(payload) {
        var key = RS.hostState && RS.hostState.presentation ? RS.hostState.presentation(payload) : (payload && payload.state);
        var active = payload && payload.identity ? payload.identity.active : null;
        if (key === 'ready') {
            var changed = state.ready !== true || (active && state.identity && active !== state.identity);
            state.ready = true;
            if (active) state.identity = active;
            if (state.absent) { state.absent = false; paint(); }
            if (changed) load();
        } else {
            state.ready = false;
            closeOpen();
            var absent = HOST_GONE.indexOf(key) !== -1;
            if (state.status && (state.reconnecting !== !absent || state.absent !== absent)) {
                state.absent = absent;
                state.reconnecting = !absent;
                paint();
            }
        }
    });
    RS.listen('host_resync', function() { load(); });
    RS.listen('identity_switched', function() { state.status = null; spoken = null; closeOpen(); load(); });

    // Times in the words move ("22 min left", "Announced 5 minutes ago").
    setInterval(function() {
        if (document.visibilityState === 'visible' && state.status) paint();
    }, 30000);

    function init() {
        if (!document.getElementById('ns-live')) {
            var live = document.createElement('span');
            live.className = 'ui-sr';
            live.id = 'ns-live';
            live.setAttribute('role', 'status');
            live.setAttribute('aria-live', 'polite');
            document.body.appendChild(live);
        }
        paint();
        if (RS.hostState && typeof RS.hostState.whenReady === 'function') RS.hostState.whenReady().then(load);
        else load();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.RS = window.RS || {};
    // One model for every surface (Delivery details reads it too).
    RS.netStatusModel = function() { return current(); };
    RS.netShell = {
        open: function() { show(visibleTrigger()); },
        close: closeOpen,
        paint: paint,
        model: current,
        isOpen: function() { return !!(open && open.handle.isOpen()); },
        // The host's last word, as it sent it (peer rows name a connection's kind from it).
        status: function() { return state.status; },
        trigger: visibleTrigger
    };
})();
