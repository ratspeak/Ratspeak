// Delivery details: one sheet for how your message is getting there, opened from the
// message menu or straight from a Not delivered or Waiting mark. Its actions sit inside it, and
// when nothing can send, the switches that fix that sit beside the message. Activity stays in
// Ratspeak Core, one row away.
(function() {
    'use strict';
    window.RS = window.RS || {};

    var METHODS = {
        direct: ['Direct', 'Opens a link first. Best for long text and files.'],
        opportunistic: ['Opportunistic', 'Single packets. Best for short text.'],
        propagated: ['Offline Inbox', 'Held in an Offline Inbox until they collect it.']
    };
    var ERRORS = {
        no_path: function(n) { return 'No route to ' + n + ' yet.'; },
        link_failed: function(n) { return 'Couldn’t open a link to ' + n + '.'; },
        no_proof: function(n) { return possessive(n) + ' didn’t confirm it in time.'; },
        rejected: function(n) { return possessive(n) + ' refused it.'; },
        too_large: function(n) { return 'It’s larger than ' + n + ' accepts.'; },
        network_off: function() { return 'The network is off.'; },
        inbox_unreachable: function() { return 'Couldn’t reach your Offline Inbox.'; },
        attachment_failed: function() { return 'The attachment couldn’t be prepared.'; }
    };
    var OTHER_ERROR = 'Something went wrong. Ratspeak Core’s Activity has the details.';
    // Network fix: the notice's bold first sentence, then what fixes it.
    var FIX = {
        off: ['The network is off.', 'Turn a connection on and Ratspeak sends it.'],
        paused: ['Your connections are paused.', 'Resume them and Ratspeak sends it.'],
        none_up: ['No connection is up.', 'Ratspeak sends it when one is.'],
        not_connected: ['You’re not connected yet.', '']
    };
    var TILES = {
        sending: ['neutral', 'Sending'], sent: ['neutral', 'Sent'], delivered: ['online', 'Delivered'],
        propagated: ['info', 'In the Offline Inbox'], waiting: ['warning', 'Waiting to send'],
        failed: ['error', 'Not delivered'], rejected: ['error', 'Rejected'], cancelled: ['neutral', 'Sending cancelled']
    };
    var ROUTES = { tcp: 'Internet', ble: 'Bluetooth Peer', local: 'Local Network', lora: 'Radio' };

    function esc(v) { return typeof escapeHtml === 'function' ? escapeHtml(String(v == null ? '' : v)) : String(v == null ? '' : v); }
    function icon(name) { return RS.kit && RS.kit.icon ? RS.kit.icon(name) : ''; }
    // "Alice’s device", or "Their device" for a conversation without a name.
    function possessive(name) { return name === 'their device' ? 'Their device' : name + '’s device'; }
    function toMs(ts) { var v = Number(ts); return !isFinite(v) || v <= 0 ? 0 : v < 1e11 ? v * 1000 : v; }
    function clock(ts) { return RS.kit && RS.kit.time ? RS.kit.time.clock(ts) : ''; }
    // Times ahead: "in 2 min", "today at 9:40 AM", "tomorrow at 9:40 AM", "Nov 21 at 9:40 AM".
    function ahead(ts, now) {
        var ms = toMs(ts);
        if (!ms) return '';
        var d = new Date(ms), n = new Date(now);
        var day = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
        if (day <= 0) return 'today at ' + clock(ms);
        if (day === 1) return 'tomorrow at ' + clock(ms);
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' at ' + clock(ms);
    }
    function inMinutes(ts, now) {
        var mins = Math.max(1, Math.round((toMs(ts) - now) / 60000));
        return mins < 60 ? mins + ' min' : Math.round(mins / 60) + (Math.round(mins / 60) === 1 ? ' hour' : ' hours');
    }

    // The state a message is in, as its mark shows it.
    function stateOf(msg, d) {
        var s = (d && d.state) || (msg && msg.state) || '';
        if (s === 'timeout' || s === 'error') return 'failed';
        if (TILES[s]) return s === 'sending' && msg && msg.copy_sent ? 'sent' : s;
        return msg && msg.copy_sent ? 'sent' : 'sending';
    }

    // Why nothing can send right now. The host's read says whether; the status model, which also draws
    // the fix, says why when it agrees, so the notice and the switches under it never disagree.
    var BLOCKS = { alloff: 'off', paused: 'paused', trouble: 'none_up', notconn: 'not_connected', netoff: 'off' };
    function blockedBy(d, net) {
        var seen = net ? BLOCKS[net.key] || null : null;
        if (d && d.network) return d.network.can_send === false ? (seen || d.network.reason || 'none_up') : null;
        return seen;
    }

    // Everything the sheet says, from the message, the host's delivery read (when it has one), and the
    // network model. opts: { name (the conversation's), now (ms) }.
    function model(msg, d, net, opts) {
        opts = opts || {};
        d = d || {};
        var now = opts.now || Date.now();
        var name = opts.name || 'their device';
        var to = name === 'their device' ? 'their device' : name;
        var state = stateOf(msg, d);
        var m = { state: state, tone: TILES[state][0], mark: state, title: TILES[state][1], actions: [], facts: [] };
        var at = d.last_try_at || d.sent_at || (msg && msg.timestamp);
        var attempts = Number(d.attempts || 0);
        var waitingOrFailed = state === 'waiting' || state === 'failed';
        m.blocked = waitingOrFailed ? blockedBy(d, net) : null;
        // The switches show only while the status model sees the same block.
        m.agrees = !!(m.blocked && net && BLOCKS[net.key] === m.blocked);
        // A way coming up: the notice says so before it leaves.
        if (m.blocked && net && net.key === 'connecting') m.connecting = true;
        switch (state) {
            case 'sending': {
                // The bubble's own percent (LXMF keeps the first 10% for setup).
                var pct = d.progress;
                var shown = typeof pct === 'number' && pct > 0 && pct < 1 ? Math.max(1, Math.min(99, Math.round(Math.max(0, (pct - 0.10) / 0.90) * 100)))
                    : typeof _messageProgressPercent === 'function' && msg ? _messageProgressPercent(msg) : null;
                m.line = 'On its way to ' + to + '.' + (shown ? ' ' + shown + '% sent.' : '');
                m.foot = at ? 'Started at ' + clock(at) : '';
                if (opts.canCancel) m.actions.push({ id: 'cancel', label: 'Cancel sending', kind: 'danger' });
                break;
            }
            case 'sent':
                m.line = 'It left this device. ' + possessive(name) + ' hasn’t confirmed it yet.';
                m.foot = at ? 'Sent at ' + clock(at) : '';
                break;
            case 'delivered':
                m.line = possessive(name) + ' confirmed it.';
                m.foot = (d.delivered_at || at) ? 'Delivered at ' + clock(d.delivered_at || at) : '';
                break;
            case 'propagated':
                m.line = (d.inbox_name ? d.inbox_name + '’s Offline Inbox' : 'An Offline Inbox') + ' holds it until ' + to + ' collects it.';
                m.foot = at ? 'Left at ' + clock(at) : '';
                break;
            case 'waiting': {
                // Ratspeak Core is off: the full host sends it once it is on.
                if (net && net.key === 'coreoff') {
                    m.blocked = null;
                    m.agrees = false;
                    m.line = 'It sends when Ratspeak Core is on.';
                    m.foot = '';
                    break;
                }
                m.line = 'Ratspeak keeps trying for up to 24 hours.';
                var stops = d.gives_up_at ? 'Stops trying ' + ahead(d.gives_up_at, now) : '';
                var next = m.blocked ? 'Sends as soon as a connection is up' : d.next_try_at ? 'Next try in ' + inMinutes(d.next_try_at, now) : '';
                m.foot = [next, stops].filter(Boolean).join(' · ');
                if (!m.blocked) m.actions.push({ id: 'try', label: 'Try now', kind: 'primary' });
                m.actions.push({ id: 'stop', label: 'Stop trying', kind: 'quiet' });
                break;
            }
            case 'failed':
                m.line = attempts ? 'Ratspeak stopped trying after ' + attempts + (attempts === 1 ? ' attempt.' : ' attempts.') : 'Ratspeak stopped trying.';
                m.foot = at ? 'Last try at ' + clock(at) : '';
                if (opts.canRetry) m.actions.push({ id: 'retry', label: 'Retry…', kind: 'primary' });
                break;
            case 'rejected':
                m.line = possessive(name) + ' refused it.';
                m.foot = at ? 'At ' + clock(at) : '';
                if (opts.canRetry) m.actions.push({ id: 'retry', label: 'Retry…', kind: 'primary' });
                break;
            case 'cancelled':
                m.line = 'You stopped sending it.';
                m.foot = at ? 'At ' + clock(at) : '';
                if (opts.canRetry) m.actions.push({ id: 'retry', label: 'Retry…', kind: 'primary' });
                break;
        }
        // Facts.
        var method = String(d.method || (msg && msg.delivery_method) || '').toLowerCase();
        if (METHODS[method]) m.facts.push(['Method', METHODS[method][0], METHODS[method][1]]);
        if (attempts > 1 || (waitingOrFailed && attempts)) m.facts.push(['Attempts', String(attempts)]);
        var code = d.last_error_code || null;
        var errorWords = code ? (ERRORS[code] ? ERRORS[code](to) : OTHER_ERROR) : null;
        // Nothing can send: no Last error that only repeats the notice.
        if (errorWords && !(m.blocked && code === 'network_off')) m.facts.push(['Last error', errorWords]);
        var route = d.route || {};
        var hops = route.hops != null ? route.hops : msg && msg.hops;
        if (route.kind || route.interface_name) {
            // Internet and Radio name their connection; Bluetooth Peer and Local Network are one each.
            var named = route.interface_name && (!route.kind || route.kind === 'tcp' || route.kind === 'lora') ? route.interface_name : '';
            var where = [ROUTES[route.kind] || '', named].filter(Boolean).join(' · ');
            var how = route.direct || hops === 1 ? 'Direct' : hops > 1 ? 'Relayed · ' + hops + ' hops' : '';
            m.facts.push(['Route', where, how]);
        } else if (code !== 'no_path' && waitingOrFailed) {
            m.facts.push(['Route', 'Not known yet', 'Ratspeak asks the network for a route before each try.']);
        }
        var rtt = d.rtt_ms || (msg && msg.rtt);
        if (state === 'delivered' && rtt) m.facts.push(['Round trip', (rtt / 1000).toFixed(1).replace(/\.0$/, '') + ' s']);
        m.fold = !!m.blocked;
        return m;
    }

    function factsHtml(facts) {
        if (!facts.length) return '';
        return '<dl class="ui-dl' + (RS.kit && RS.kit.compact && RS.kit.compact() ? ' ui-dl--stack' : '') + '">' + facts.map(function(f) {
            return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + (f[2] ? '<span class="ui-dl-hint">' + esc(f[2]) + '</span>' : '') + '</dd>';
        }).join('') + '</dl>';
    }

    function fixHtml(m, net) {
        if (!m.blocked) return '';
        if (m.connecting) {
            return '<div class="dd-fix"><div class="ui-notice ui-notice--warning"><span class="ui-spin" aria-hidden="true"></span><div class="ui-notice-body">Connecting…</div></div></div>';
        }
        var words = FIX[m.blocked] || FIX.none_up;
        var notice = '<div class="ui-notice ui-notice--warning">' + icon('alert') + '<div class="ui-notice-body"><b>' + esc(words[0]) + '</b>' +
            (words[1] ? ' ' + esc(words[1]) : '') + '</div></div>';
        var below;
        if (m.blocked === 'not_connected') {
            below = '<button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-dd="connect">' + icon('external') + '<span>Connect in Ratspeak Core</span></button>';
        } else if (m.agrees && RS.kit && RS.kit.netStatus) {
            // Switch rows sit in a card; Resume all stands alone.
            below = '<div' + (net.key === 'paused' ? '' : ' class="ui-group"') + ' data-dd-fix>' + RS.kit.netStatus.render(net, { form: 'fix' }) + '</div>';
        } else {
            below = '';
        }
        return '<div class="dd-fix">' + notice + below + '</div>';
    }

    function bodyHtml(m, net) {
        var mark = typeof MSG_MARKS !== 'undefined' && MSG_MARKS[m.mark] ? MSG_MARKS[m.mark][1] : '';
        var status = '<div class="dd-status"><span class="ui-tile ui-tile--' + m.tone + '"><svg class="ui-ico" viewBox="0 0 16 16" aria-hidden="true">' + mark + '</svg></span>' +
            '<div class="dd-status-text"><p class="dd-status-title">' + esc(m.title) + '</p>' +
            '<p class="dd-status-line" id="dd-line">' + esc(m.line) + '</p>' + (m.foot ? '<p class="dd-status-foot">' + esc(m.foot) + '</p>' : '') + '</div></div>';
        var actions = m.actions.length ? '<div class="dd-actions">' + m.actions.map(function(a) {
            return '<button type="button" class="ui-btn' + (a.kind === 'primary' ? ' ui-btn--primary' : a.kind === 'danger' ? ' ui-btn--danger' : a.kind === 'quiet' ? ' ui-btn--quiet' : '') + '" data-dd="' + a.id + '"' +
                (a.id === 'retry' ? ' aria-haspopup="menu"' : '') + '>' + esc(a.label) + '</button>';
        }).join('') + '</div>' : '';
        var facts = factsHtml(m.facts);
        if (facts && m.fold) {
            facts = '<div class="dd-details"><button type="button" class="ui-caption ui-caption--toggle" data-dd="details" aria-expanded="false" aria-controls="dd-facts">' +
                icon('chevron-down') + '<span class="t">Details</span></button><div id="dd-facts" hidden>' + facts + '</div></div>';
        }
        var handoff = '<div class="ui-group"><button type="button" class="ui-prop" data-dd="activity"><span class="ui-prop-text"><span class="ui-prop-label">Open in Ratspeak Core</span></span>' + icon('external') + '</button></div>';
        return status + actions + fixHtml(m, net) + facts + handoff;
    }

    // The network model: the shell's store when it has one, else this sheet's own read.
    var ownNet = null;
    function netModel() {
        return (typeof RS.netStatusModel === 'function' && RS.netStatusModel()) || ownNet;
    }
    function readNet() {
        if (typeof RS.netStatusModel === 'function' && RS.netStatusModel()) return Promise.resolve();
        return Promise.resolve(RS.invoke('api_network_status', {})).then(function(status) {
            ownNet = RS.kit.netStatus.model(status);
        }, function() {});
    }

    var open = null;
    function conversationName() {
        var el = document.getElementById('lxmf-chat-header-name');
        var name = el && el.textContent.trim();
        return name || 'their device';
    }
    function msgFor(id) {
        if (typeof _findLxmfMessageById === 'function') return _findLxmfMessageById(id);
        return null;
    }
    function canRetry(msg) { return typeof _messageCanRetry === 'function' ? _messageCanRetry(msg) : false; }
    function canCancel(msg) { return typeof _messageCanCancelSend === 'function' ? _messageCanCancelSend(msg) : false; }

    function compute(sheet) {
        var msg = msgFor(sheet.msgId) || sheet.msg;
        sheet.msg = msg;
        return model(msg, sheet.delivery, netModel(), { name: sheet.name, canRetry: canRetry(msg), canCancel: canCancel(msg) });
    }

    function paint(sheet, announce) {
        if (!sheet.handle || !sheet.handle.isOpen()) return;
        var m = compute(sheet);
        var body = sheet.handle.body;
        // Focus stays on the control it was on through the redraw, or on the sheet when that control left.
        var active = document.activeElement && body.contains(document.activeElement) ? document.activeElement : null;
        var keep = active ? ['data-dd', 'data-ns-way', 'data-ns-act'].filter(function(k) { return active.hasAttribute(k); })[0] : null;
        var selector = keep ? '[' + keep + '="' + active.getAttribute(keep) + '"]' : null;
        var expanded = body.querySelector('[data-dd="details"]');
        var wasOpen = expanded && expanded.getAttribute('aria-expanded') === 'true';
        body.innerHTML = bodyHtml(m, netModel());
        if (wasOpen) toggleDetails(body, true);
        bindFix(sheet);
        if (active) {
            var again = (selector && body.querySelector(selector)) || sheet.handle.dialog;
            try { again.focus({ preventScroll: true }); } catch (_) {}
        }
        if (announce && m.title !== sheet.lastTitle) sheet.live.textContent = m.title;
        sheet.lastTitle = m.title;
    }

    function bindFix(sheet) {
        var fix = sheet.handle.body.querySelector('[data-dd-fix]');
        if (!fix || !RS.kit.netStatus) return;
        RS.kit.netStatus.bind(fix, {
            model: function() { return netModel() || RS.kit.netStatus.model(null); },
            open: function(route, arg) { if (RS.openNetworkRoute) RS.openNetworkRoute(route, arg); },
            busy: function() {}
        });
    }

    function toggleDetails(body, force) {
        var btn = body.querySelector('[data-dd="details"]');
        var facts = body.querySelector('#dd-facts');
        if (!btn || !facts) return;
        var next = force != null ? force : btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', next ? 'true' : 'false');
        facts.hidden = !next;
    }

    function refresh(sheet, announce) {
        if (!sheet || !sheet.handle || !sheet.handle.isOpen()) return Promise.resolve();
        if (!_isCanonical(sheet.msgId)) { paint(sheet, announce); return Promise.resolve(); }
        return Promise.resolve(RS.invoke('api_message_delivery', { msgId: sheet.msgId })).then(function(d) {
            sheet.delivery = d || null;
        }, function() {
            // An older host has no delivery read: the message row says what it can.
            sheet.delivery = null;
        }).then(function() { paint(sheet, announce); });
    }
    function _isCanonical(id) { return /^[a-f0-9]{64}$/i.test(String(id || '')); }
    function cssId(id) { return String(id || '').replace(/[^a-zA-Z0-9_-]/g, ''); }

    function onClick(sheet, e) {
        var btn = e.target.closest && e.target.closest('[data-dd]');
        if (!btn) return;
        var msg = sheet.msg;
        switch (btn.getAttribute('data-dd')) {
            case 'details': toggleDetails(sheet.handle.body); return;
            case 'try': if (typeof _tryWaitingLxmfMessage === 'function') Promise.resolve(_tryWaitingLxmfMessage(msg)).then(function() { refresh(sheet, true); }); return;
            case 'stop': if (typeof _stopWaitingLxmfMessage === 'function') Promise.resolve(_stopWaitingLxmfMessage(msg)).then(function() { refresh(sheet, true); }); return;
            case 'cancel': if (typeof _cancelLxmfSend === 'function') _cancelLxmfSend(msg.id); return;
            case 'retry': if (typeof _openRetryMethodPopover === 'function') _openRetryMethodPopover(msg, btn); return;
            case 'connect': if (RS.openNetworkRoute) RS.openNetworkRoute('connections_new', 'tcp'); return;
            case 'activity':
                if (RS.openNetworkRoute) RS.openNetworkRoute('message_activity', msg.id + (canRetry(msg) ? '/retryable' : ''));
                return;
        }
    }

    // opts: { returnFocus (the mark or the message to focus on close) }.
    function openSheet(msg, opts) {
        if (!msg) return null;
        opts = opts || {};
        if (open && open.handle && open.handle.isOpen()) open.handle.close(null);
        var sheet = { msgId: msg.id, msg: msg, delivery: null, name: conversationName(), lastTitle: null };
        var m = compute(sheet);
        sheet.lastTitle = m.title;
        sheet.handle = RS.kit.dialog({
            title: 'Delivery details',
            className: 'delivery-details',
            body: bodyHtml(m, netModel()),
            onClose: function() {
                if (open === sheet) open = null;
                // Focus goes back to the mark or the message, redrawn or not.
                var back = opts.returnFocus;
                var id = cssId(sheet.msgId);
                if (back && back.classList && back.classList.contains('msg-mark')) back.setAttribute('aria-expanded', 'false');
                if (!back || !back.isConnected) {
                    back = (back && back.classList && back.classList.contains('msg-mark') && document.querySelector('button.msg-mark[data-msg-id="' + id + '"]')) ||
                        document.querySelector('.msg-bubble[data-msg-id="' + id + '"]');
                }
                if (back && typeof back.focus === 'function') {
                    try { back.focus({ preventScroll: true }); } catch (_) {}
                }
            }
        });
        sheet.handle.dialog.setAttribute('aria-describedby', 'dd-line');
        // Outside the body, which redraws: a state change is said once, politely.
        sheet.live = document.createElement('p');
        sheet.live.className = 'ui-sr';
        sheet.live.setAttribute('role', 'status');
        sheet.live.setAttribute('aria-live', 'polite');
        sheet.handle.dialog.appendChild(sheet.live);
        sheet.handle.body.addEventListener('click', function(e) { onClick(sheet, e); });
        bindFix(sheet);
        open = sheet;
        Promise.all([refresh(sheet, false), readNet()]).then(function() { paint(sheet, false); });
        return sheet.handle;
    }

    // Live: a step, a progress tick, or the network moving.
    var pending = null;
    function changed(data) {
        if (!open || (data && data.msg_id && data.msg_id !== open.msgId && data.client_msg_id !== open.msgId)) return;
        clearTimeout(pending);
        pending = setTimeout(function() { refresh(open, true); }, 120);
    }
    function netChanged(status) {
        if (!open) return;
        if (status && RS.kit && RS.kit.netStatus) ownNet = RS.kit.netStatus.model(status);
        clearTimeout(pending);
        // The host's read says again whether anything can send.
        pending = setTimeout(function() { refresh(open, true); }, 120);
    }
    if (typeof RS.listen === 'function') {
        RS.listen('lxmf_step', changed);
        RS.listen('lxmf_delivery_progress', changed);
        RS.listen('network_status', netChanged);
    }

    RS.deliveryDetails = {
        open: openSheet,
        model: model,
        body: bodyHtml,
        isOpen: function() { return !!(open && open.handle && open.handle.isOpen()); }
    };
})();
