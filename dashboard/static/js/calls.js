// Calls: the active identity's call log, kept by the host, grouped by day. A row opens
// the conversation in Messages; its phone button calls back; New call (the title's button, the phone's
// floating one, the empty states') picks anyone to call; the search filters by name or address. The
// sidebar item and the phone's Menu row appear once the host reports calls, and stay; a host without
// them later shows a notice in the view. On a computer the detail area is the call: No active call
// between calls (here), the live call while there is one (lxmf.js, `calls-live`).
(function() {
    'use strict';

    var SEEN_KEY = 'ratspeak_calls_seen';
    var LIMIT = 100;
    var state = { calls: null, missed: 0, voice: null, seq: 0, query: '' };

    function esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function seenBefore() { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch (_) { return false; } }

    function duration(secs) {
        var m = Math.max(1, Math.round(Number(secs || 0) / 60));
        if (m < 60) return m + ' min';
        var h = Math.floor(m / 60), r = m % 60;
        return h + ' h' + (r ? ' ' + r + ' min' : '');
    }
    var OUTCOME = { missed: 'Missed', declined: 'Declined', no_answer: 'No answer', failed: 'Couldn’t connect' };
    function words(rec) {
        return OUTCOME[rec.outcome] || (rec.direction === 'outgoing' ? 'Outgoing' : 'Incoming') + ' · ' + duration(rec.duration_secs);
    }
    function glyph(rec) {
        if (rec.outcome === 'missed') return 'phone-missed';
        return rec.direction === 'outgoing' ? 'phone-outgoing' : 'phone-incoming';
    }
    // Today's calls show their time; then Yesterday, a weekday, a date.
    function when(ts) {
        var t = RS.kit.time, day = t.date(ts);
        return day === 'Today' ? t.clock(ts) : day === 'Yesterday' ? day : t.row(ts);
    }
    function nameOf(rec) {
        if (rec.name) return rec.name;
        if (typeof _getContactName === 'function') return _getContactName(rec.peer);
        return RS.kit.hash.short(rec.peer || '');
    }
    function presence(peer) {
        var entry = typeof PeersCache !== 'undefined' && PeersCache && PeersCache.get ? PeersCache.get(peer) : null;
        return entry ? RS.kit.rowPresence(entry.last_seen) : null;
    }

    function rowsHtml(calls) {
        var day = null, out = [];
        calls.forEach(function(rec) {
            var label = RS.kit.time.date(rec.started_at);
            if (label !== day) { day = label; out.push('<p class="ui-caption" role="presentation">' + esc(label) + '</p>'); }
            var name = nameOf(rec), w = words(rec), time = when(rec.started_at);
            out.push('<div class="calls-item" role="listitem" data-key="call-' + esc(rec.id) + '"><button type="button" class="ui-row calls-row' + (rec.outcome === 'missed' ? ' is-missed' : '') + '" data-call-open="' + esc(rec.peer) + '"' +
                ' data-call-id="' + esc(rec.id) + '"' +
                ' aria-label="' + esc(name + ', ' + w + ', ' + time + '. Open the conversation') + '">' + RS.kit.avatar(rec.peer, 'row', presence(rec.peer)) +
                '<span class="ui-row-main"><span class="ui-row-top"><span class="ui-row-title">' + esc(name) + '</span>' +
                '<span class="ui-time" title="' + esc(RS.kit.time.full(rec.started_at)) + '">' + esc(time) + '</span></span>' +
                '<span class="ui-row-sub">' + RS.kit.icon(glyph(rec), 'calls-dir') + '<span class="t">' + esc(w) + '</span></span></span></button>' +
                '<button type="button" class="ui-icon-btn calls-back" data-call-back="' + esc(rec.peer) + '" aria-label="Call ' + esc(name) + '" title="Call ' + esc(name) + '">' + RS.kit.icon('phone') + '</button></div>');
        });
        return '<div class="ui-list calls-list" role="list" aria-label="Calls">' + out.join('') + '</div>';
    }
    function newCallButton() {
        return '<div class="ui-empty-actions"><button type="button" class="ui-btn ui-btn--primary" data-call-new' + (state.voice === 'off' ? ' disabled' : '') + '>' +
            RS.kit.icon('phone-plus') + 'New call</button></div>';
    }
    // The log with nothing in it: on a phone it offers New call; on a computer the detail area does.
    function emptyHtml() {
        return '<div class="ui-empty ui-empty--center calls-empty"><span class="ui-tile ui-tile--lg">' + RS.kit.icon('phone') + '</span>' +
            '<p class="ui-empty-title">No calls yet</p><p class="ui-empty-body">Call a contact, or anyone by their LXMF address.</p>' +
            (desk() ? '' : newCallButton()) + '</div>';
    }
    function idleHtml() {
        return '<div class="ui-empty ui-empty--center calls-empty"><span class="ui-tile ui-tile--lg">' + RS.kit.icon('phone') + '</span>' +
            '<p class="ui-empty-title">No active call</p><p class="ui-empty-body">When you’re on a call, it shows here.</p>' + newCallButton() + '</div>';
    }
    function noMatchHtml() {
        return '<div class="ui-empty"><h3 class="ui-empty-title">No calls match “' + esc(state.query) + '”</h3>' +
            '<p class="ui-empty-body">Search checks names and addresses.</p></div>';
    }
    function matching(calls) {
        var q = state.query.trim().toLowerCase();
        if (!q) return calls;
        var compact = q.replace(/\s+/g, '');
        return calls.filter(function(rec) {
            return nameOf(rec).toLowerCase().indexOf(q) !== -1 || String(rec.peer || '').indexOf(compact) !== -1;
        });
    }

    function desk() { return !(typeof isCompactLayout === 'function' && isCompactLayout()); }

    function openCall(peer) {
        if (peer && typeof openConversationWith === 'function') openConversationWith(peer);
    }

    function render() {
        var scroll = document.getElementById('calls-scroll');
        var off = document.getElementById('calls-off');
        if (off) off.hidden = state.voice !== 'off';
        // While calls are off, nothing offers to start one.
        document.querySelectorAll('#view-calls [data-call-new]').forEach(function(btn) { btn.disabled = state.voice === 'off'; });
        var search = document.getElementById('calls-search-wrap');
        if (search) search.hidden = !(state.calls && state.calls.length) && !state.query;
        if (!scroll) return;
        var idle = document.getElementById('calls-idle');
        if (idle) RS.kit.morph(idle, idleHtml());
        if (state.calls === null) {
            RS.kit.morph(scroll, '<div class="ui-empty ui-empty--inline" role="status"><span class="ui-spin ui-spin--ring" aria-hidden="true"></span><span>Loading calls</span></div>');
        } else if (!state.calls.length) {
            RS.kit.morph(scroll, emptyHtml());
        } else {
            var shown = matching(state.calls);
            RS.kit.morph(scroll, shown.length ? rowsHtml(shown) : noMatchHtml());
        }
    }

    function setMissed(n) {
        state.missed = Math.max(0, Math.floor(Number(n) || 0));
        var text = state.missed > 99 ? '99+' : String(state.missed);
        var nav = document.getElementById('nav-calls-count');
        if (nav) {
            nav.hidden = state.missed === 0;
            nav.textContent = text;
            nav.setAttribute('aria-label', state.missed + ' missed');
        }
        var row = document.getElementById('bs-calls-count');
        if (row) { row.hidden = state.missed === 0; row.textContent = text; }
        var rowBtn = document.querySelector('#bottom-sheet [data-view="calls"]');
        if (rowBtn) rowBtn.setAttribute('aria-label', 'Calls' + (state.missed ? ', ' + state.missed + ' missed' : ''));
        if (RS.shell && RS.shell.setMissedCalls) RS.shell.setMissedCalls(state.missed);
    }

    function showNav(on) {
        document.querySelectorAll('#sidebar [data-view="calls"], #bottom-sheet [data-view="calls"]').forEach(function(el) { el.hidden = !on; });
    }

    function active() { return typeof isViewActive === 'function' ? isViewActive('calls') : (typeof currentView !== 'undefined' && currentView === 'calls'); }

    function load() {
        var seq = ++state.seq;
        return Promise.resolve(RS.invoke('api_call_history', { limit: LIMIT })).then(function(reply) {
            if (seq !== state.seq) return;
            var calls = Array.isArray(reply) ? reply : reply && Array.isArray(reply.calls) ? reply.calls : [];
            state.calls = calls.slice().sort(function(a, b) { return Number(b.started_at) - Number(a.started_at); });
            if (reply && typeof reply.missed_unseen === 'number') setMissed(reply.missed_unseen);
            render();
            if (active()) markSeen();
        }, function() {
            if (seq !== state.seq) return;
            if (state.calls === null) state.calls = [];
            render();
        });
    }

    // Opening Calls counts every missed call so far as seen.
    function markSeen() {
        if (!state.missed) return;
        Promise.resolve(RS.invoke('call_log_mark_seen', { until: Date.now() / 1000 })).then(function(reply) {
            setMissed(reply && typeof reply.missed_unseen === 'number' ? reply.missed_unseen : 0);
        }, function() {});
    }

    // Whether the host has calls: once it has, Calls stays in the navigation.
    function probe() {
        return Promise.resolve(RS.invoke('voice_status')).then(function(status) {
            state.voice = status && status.enabled === false ? 'off' : 'on';
            try { localStorage.setItem(SEEN_KEY, '1'); } catch (_) {}
            showNav(true);
            render();
            load();
        }, function() {
            state.voice = seenBefore() ? 'off' : null;
            showNav(state.voice === 'off');
            if (state.voice === 'off') { if (state.calls === null) state.calls = []; render(); }
        });
    }

    // The list is read again on every entry, so it can never lag the missed count beside it.
    function enter() {
        render();
        load();
    }

    // Anyone to call: the people called most recently first, then contacts, or a pasted address.
    function newCall() {
        if (state.voice === 'off' || typeof openPersonPicker !== 'function') return;
        var seen = {}, recent = [];
        (state.calls || []).forEach(function(rec) {
            if (!rec.peer || seen[rec.peer]) return;
            seen[rec.peer] = true;
            recent.push({ hash: rec.peer, name: rec.name || '' });
        });
        openPersonPicker({
            title: 'New call',
            recent: recent,
            scan: false,
            emptyHint: 'Paste an LXMF address to call anyone.',
            onPick: function(hash) { if (typeof _voiceStartCall === 'function') _voiceStartCall(hash); }
        });
    }

    function setQuery(value) {
        state.query = String(value || '');
        var clear = document.getElementById('calls-search-clear');
        if (clear) clear.hidden = !state.query;
        render();
    }
    document.addEventListener('input', function(e) {
        if (e.target && e.target.id === 'calls-search') setQuery(e.target.value);
    });

    document.addEventListener('click', function(e) {
        var view = document.getElementById('view-calls');
        if (!view || !e.target.closest || !view.contains(e.target)) return;
        if (e.target.closest('[data-call-new]')) { newCall(); return; }
        if (e.target.closest('#calls-search-clear')) {
            var input = document.getElementById('calls-search');
            if (input) { input.value = ''; input.focus(); }
            setQuery('');
            return;
        }
        var back = e.target.closest('[data-call-back]');
        if (back) {
            if (typeof _voiceStartCall === 'function') _voiceStartCall(back.getAttribute('data-call-back'));
            return;
        }
        var row = e.target.closest('[data-call-open]');
        if (row) openCall(row.getAttribute('data-call-open'));
    });

    RS.listen('call_log_changed', function(summary) {
        if (summary && typeof summary.missed_unseen === 'number') setMissed(summary.missed_unseen);
        if (state.voice === 'on') load();
    });
    RS.listen('identity_switched', function() {
        state.calls = null;
        state.query = '';
        setMissed(0);
        if (state.voice === 'on') load();
    });
    RS.listen('host_state', function(payload) {
        if (payload && payload.state === 'ready' && state.voice !== 'on') probe();
    });

    function init() {
        showNav(seenBefore());
        if (RS.hostState && typeof RS.hostState.whenReady === 'function') RS.hostState.whenReady().then(probe);
        else probe();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.RS = window.RS || {};
    RS.calls = { enter: enter, load: load, words: words, when: when, rowsHtml: rowsHtml, missed: function() { return state.missed; },
        newCall: newCall };
})();
