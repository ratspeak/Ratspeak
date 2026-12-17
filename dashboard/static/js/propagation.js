// Settings › Offline Inbox: Off / Automatic / Manual, the Ratspeak-inbox preference,
// the inbox in use with Check now, inboxes nearby, hosting, and stamp protection.

var propagationStatus = {
    enabled: false,
    mode: 'auto',
    favor_static: true,
    auto_active_node: null,
    awaiting_discovery: false,
    static_nodes_known: 0,
    pn_parse_failures: 0,
    propagation_node: null,
    message_count: 0,
    enforce_stamps: false,
    required_stamp_cost: 0,
};

var discoveredRelayNodes = [];
var refreshInFlight = false;
var refreshWatchdog = null;
var RELAY_REFRESH_WATCHDOG_MS = 15000;

// Backend trims to 512 with a 48h TTL; UI shows top 30 (rest still tracked).
var MAX_RELAY_ROWS = 30;

function propagationNodePriority(node) {
    var parsed = parseInt(node && node.priority, 10);
    return isNaN(parsed) ? 1000 : parsed;
}

var INBOX_IN_FLIGHT_STATES = ['LinkEstablishing', 'LinkEstablished', 'ListRequested',
    'GetRequested', 'Receiving', 'PurgeRequested', 'AwaitingAdmission'];
// Three missed automatic checks (every 5 minutes) and "Working" becomes "Last checked".
var INBOX_WORKING_WINDOW_SECS = 900;
var INBOX_CHECK_OPTIMISTIC_MS = 15000;
var INBOX_CLOCK_MS = 30000;
var INBOX_REASON_TEXT = {
    path_unavailable: 'No route found',
    active_relay_path_missing: 'No route found',
    path_probe_timeout: 'No route found',
    link_not_established: "Couldn't connect",
    'link establishment timeout': "Couldn't connect",
    link_closed: 'Connection dropped',
    'link closed': 'Connection dropped',
    proof_timed_out: 'No confirmation',
    'delivery timeout': 'No confirmation',
    'direct fallback timeout': 'No confirmation',
    inbox_rejected: 'Refused your message',
    'resource rejected': 'Refused your message',
    'propagation node rejected stamp': 'Refused your message',
    transfer_failed: 'Sending stopped partway',
    resource_failed: 'Sending stopped partway',
    too_large: 'Over the size limit',
    no_interface: 'No network connection',
    sync_failed: 'Check failed',
    sync_failure_threshold: 'Checks keep failing'
};
var inboxCheckRequestedAt = 0;
var inboxClock = null;

function inboxTime(ts) {
    var date = new Date(ts * 1000);
    var iso = isNaN(date.getTime()) ? '' : date.toISOString();
    var kit = window.RS && RS.kit && RS.kit.time;
    var full = kit ? kit.full(ts) : (isNaN(date.getTime()) ? '' : date.toLocaleString());
    var words = kit ? kit.sentence(ts) : formatLastHeard(ts);
    return '<time datetime="' + escapeHtml(iso) + '" title="' + escapeHtml(full) + '">' + escapeHtml(words) + '</time>';
}

/** The Offline Inbox card's state, first match wins. */
function inboxCardState(status, nowMs) {
    var node = status.active_node || null;
    var cs = status.client_state;
    var offline = status.network_available === false ||
        (status.network_available == null && typeof _anyInterfaceOnline !== 'undefined' && _anyInterfaceOnline === false);
    var stored = node && node.last_deposit_success ? 'Stored your last message ' + inboxTime(node.last_deposit_success) : '';
    var worked = node && node.last_success ? 'Last worked ' + inboxTime(node.last_success) : '';
    var word = function(text) { return '<span class="relay-status-word">' + text + '</span>'; };
    if (offline) {
        return { dot: 'status-offline', line1: word('Offline') + ' · Checks resume when you reconnect', line2: '', busy: false };
    }
    var progress = Number(status.transfer_progress);
    if (cs === 'Receiving' && progress > 0 && progress < 1) {
        var percent = Math.min(99, Math.max(1, Math.round(progress * 100)));
        return { dot: 'status-checking', line1: word('Receiving messages') + ' · ' + percent + '%', line2: '', busy: true };
    }
    if (INBOX_IN_FLIGHT_STATES.indexOf(cs) !== -1 || nowMs - inboxCheckRequestedAt < INBOX_CHECK_OPTIMISTIC_MS) {
        return { dot: 'status-checking', line1: word('Checking now…'), line2: '', busy: true };
    }
    if (!node || (!(node.last_seen > 0) && !node.last_success)) {
        return { dot: 'status-unknown', line1: word('Not heard on the network yet'), line2: '', busy: false };
    }
    if (node.last_failure_reason === 'sync_partial') {
        return { dot: 'status-stale', line1: word('Last check incomplete'), line2: worked, busy: false };
    }
    if (node.last_failure_reason || node.path_status === 'failed' || node.path_status === 'missing') {
        var reason = INBOX_REASON_TEXT[node.last_failure_reason];
        return {
            dot: 'status-unreachable',
            line1: word('Not working') + (reason ? ' · ' + escapeHtml(reason) : ''),
            line2: worked,
            busy: false
        };
    }
    if (node.last_sync_success) {
        if (nowMs / 1000 - node.last_sync_success <= INBOX_WORKING_WINDOW_SECS) {
            return { dot: 'status-reachable', line1: word('Working') + ' · checked ' + inboxTime(node.last_sync_success), line2: stored, busy: false };
        }
        return { dot: 'status-stale', line1: word('Last checked') + ' ' + inboxTime(node.last_sync_success), line2: stored, busy: false };
    }
    return { dot: 'status-unknown', line1: word('Not checked yet'), line2: stored, busy: false };
}

function inboxStatusLines(state) {
    return '<span class="ui-status">' + inboxDot(state) + '<span>' + state.line1 + '</span></span>' +
        (state.line2 ? '<span class="settings-inbox-sub">' + state.line2 + '</span>' : '');
}

function inboxStatusHtml(state) {
    return '<span class="settings-inbox-status" id="inbox-status-lines">' + inboxStatusLines(state) + '</span>';
}

// The card's state as a kit status dot; the words beside it carry the meaning.
var INBOX_DOT_TONES = {
    'status-reachable': ' ui-dot--online',
    'status-checking': ' ui-dot--online ui-dot--pulse',
    'status-stale': ' ui-dot--warning',
    'status-unreachable': ' ui-dot--error'
};

function inboxDotClass(state) {
    return 'ui-dot ' + state.dot + (INBOX_DOT_TONES[state.dot] || '');
}

function inboxDot(state) {
    return '<span class="' + inboxDotClass(state) + '" id="inbox-status-dot" aria-hidden="true"></span>';
}

function inboxPanelVisible() {
    var panel = document.getElementById('panel-settings-offline-inbox');
    return !!panel && panel.offsetParent !== null && !document.hidden;
}

// Relative times age, so re-render while the card is on screen, and only then.
function keepInboxClock() {
    if (inboxClock || !inboxPanelVisible()) return;
    inboxClock = setInterval(function() {
        if (!inboxPanelVisible()) {
            clearInterval(inboxClock);
            inboxClock = null;
            return;
        }
        refreshInboxCard();
    }, INBOX_CLOCK_MS);
}

function propSwitch(id, label, desc, checked, extra) {
    return '<div class="ui-prop"' + (extra || '') + '><span class="ui-prop-text"><span class="ui-prop-label" id="' + id + '-label">' + escapeHtml(label) + '</span>' +
        (desc ? '<span class="ui-prop-desc" id="' + id + '-desc">' + escapeHtml(desc) + '</span>' : '') + '</span>' +
        '<label class="ui-switch"><input type="checkbox" role="switch" id="' + id + '"' + (checked ? ' checked' : '') +
        ' aria-labelledby="' + id + '-label"' + (desc ? ' aria-describedby="' + id + '-desc"' : '') + '><span class="track"></span></label></div>';
}

function propTitle(text) {
    return '<h3 class="ui-section-title">' + escapeHtml(text) + '</h3>';
}

var INBOX_MODE_DESC = {
    off: 'Messages wait on the sender’s device until you’re reachable.',
    auto: 'Automatic picks a reachable inbox for you.',
    manual: 'You choose the inbox.'
};

function renderPropagationStatus(targetId) {
    var container = document.getElementById(targetId || 'settings-propagation-status');
    if (!container) return;
    if (RS.isWeb && RS.isWeb()) {
        var webState = inboxCardState(propagationStatus, Date.now());
        container.innerHTML = '<p class="ui-help">Offline Inbox settings are managed in Ratspeak Core on the host computer.</p>' +
            '<div class="ui-group"><div class="ui-prop"><span class="ui-prop-text">' + inboxDot(webState) + inboxStatusHtml(webState) + '</span></div></div>';
        keepInboxClock();
        return;
    }

    var mode = propagationStatus.mode || 'auto';
    var favorStatic = propagationStatus.favor_static !== false;
    var nodeHash = propagationStatus.propagation_node || null;
    var autoActive = propagationStatus.auto_active_node || null;
    var selectedNodeHash = mode === 'auto' ? autoActive : nodeHash;
    var awaiting = !!propagationStatus.awaiting_discovery;

    var html = '<div class="ui-group">' +
        '<div class="ui-prop settings-prop-wrap"><span class="ui-prop-text"><span class="ui-prop-label" id="prop-mode-label">Use an Offline Inbox</span>' +
            '<span class="ui-prop-desc">' + escapeHtml(INBOX_MODE_DESC[mode] || '') + '</span></span>' +
            '<div class="ui-seg" role="radiogroup" id="prop-mode-seg" aria-labelledby="prop-mode-label">' +
                modeBtnHtml('off', 'Off', mode === 'off') +
                modeBtnHtml('auto', 'Automatic', mode === 'auto') +
                modeBtnHtml('manual', 'Manual', mode === 'manual') +
            '</div></div>' +
        (mode === 'auto' ? renderFavorStatic(favorStatic) : '') +
    '</div>';

    if (mode === 'auto') {
        html += renderAutoBody(autoActive, favorStatic, awaiting);
    } else if (mode === 'manual') {
        html += renderManualBody(nodeHash);
        html += renderDiscoveredList(mode, favorStatic, selectedNodeHash);
    }

    if (mode !== 'off') html += renderDeferredDownloads();
    html += renderStampSettings();
    html += renderHostingHandoff();

    // A redraw must not take what the user is doing: typed text or focus.
    var input = document.getElementById('prop-node-input');
    var typed = input && input.value !== '' ? input.value : null;
    var focused = document.activeElement && container.contains(document.activeElement)
        ? document.activeElement.id : '';

    container.innerHTML = html;
    lastInboxRenderKey = inboxRenderKey(propagationStatus);
    wireUpHandlers(container, mode);

    var nextInput = document.getElementById('prop-node-input');
    if (nextInput && typed !== null) nextInput.value = typed;
    var nextFocus = focused ? document.getElementById(focused) : null;
    if (nextFocus && typeof nextFocus.focus === 'function') {
        try { nextFocus.focus({ preventScroll: true }); } catch (_) { nextFocus.focus(); }
    }
    keepInboxClock();
}

// Fields only the selected card shows; a change in any other field redraws
// the whole panel.
var INBOX_CARD_FIELDS = ['client_state', 'sync_state', 'connected', 'transfer_progress',
    'transfer_size', 'transfer_result', 'active_node', 'network_available'];
var lastInboxRenderKey = null;

function inboxRenderKey(status) {
    var rest = {};
    Object.keys(status || {}).sort().forEach(function(key) {
        if (INBOX_CARD_FIELDS.indexOf(key) === -1) rest[key] = status[key];
    });
    return JSON.stringify(rest);
}

/** Updates just the card's dot, status lines, and Check Now; false when the card isn't drawn. */
function refreshInboxCard() {
    var dot = document.getElementById('inbox-status-dot');
    var lines = document.getElementById('inbox-status-lines');
    if (!dot || !lines) return false;
    var state = inboxCardState(propagationStatus, Date.now());
    dot.className = inboxDotClass(state);
    lines.innerHTML = inboxStatusLines(state);
    var check = document.getElementById('prop-sync-btn');
    if (check && !(RS.coreOff && RS.coreOff.needs(check))) check.disabled = state.busy;
    return true;
}

function updateInboxStatus() {
    if (lastInboxRenderKey === inboxRenderKey(propagationStatus) && refreshInboxCard()) return;
    renderPropagationStatus();
}

function modeBtnHtml(value, label, active) {
    return '<button type="button" role="radio" aria-checked="' + (active ? 'true' : 'false') + '" data-mode="' + value + '">' +
        escapeHtml(label) + '</button>';
}

function renderFavorStatic(favorStatic) {
    return propSwitch('prop-favor-static-toggle', 'Prefer Ratspeak inboxes',
        'Uses another reachable inbox when these can’t be reached.', favorStatic, ' id="prop-favor-static-row"');
}

// Two arrows in a circle; a spinner takes its place while a check runs.
var INBOX_CHECK_ICON = '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>' +
    '<path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>';

/** The inbox in use: its name and status, with Check now beside them. `title` is escaped HTML. */
function inboxCardTop(title, state) {
    return '<div class="ui-prop settings-inbox-row"><span class="ui-prop-text"><span class="ui-prop-label">' + title + '</span>' +
            inboxStatusHtml(state) + '</span>' +
        '<button type="button" class="ui-icon-btn" id="prop-sync-btn" aria-label="Check now" title="Check now"' +
            (state.busy ? ' disabled' : '') + '>' + INBOX_CHECK_ICON + '</button>' +
    '</div>';
}

function inboxAddressRow(hash) {
    var copy = window.RS && RS.kit ? RS.kit.hash.copy(hash, { noun: 'Inbox address' }) : '<span class="ui-hash">' + escapeHtml(hash) + '</span>';
    return '<div class="ui-prop"><span class="ui-prop-text"><span class="ui-prop-label">Inbox address</span>' + copy + '</span></div>';
}

// The cost the inbox announced, read-only; nothing when it announced none.
function inboxStampCost(node) {
    return node && window.RS && RS.kit ? RS.kit.stampCost(node.advertised_stamp_cost) : '';
}

function inboxStampCostRow(hash) {
    var active = propagationStatus && propagationStatus.active_node;
    var cost = inboxStampCost(active && active.hash === hash ? active : findNode(hash));
    if (!cost) return '';
    return '<div class="ui-prop" id="prop-node-cost"><span class="ui-prop-text"><span class="ui-prop-label">Stamp cost</span></span>' +
        '<span class="ui-prop-value">' + escapeHtml(cost) + '</span></div>';
}

function renderAutoBody(autoActive, favorStatic, awaiting) {
    var html = propTitle('In use');
    if (autoActive) {
        var activeNode = findNode(autoActive);
        var nodeName = activeNode ? (activeNode.display_name || findNodeName(autoActive)) : findNodeName(autoActive);
        var autoState = inboxCardState(propagationStatus, Date.now());
        var fallback = activeNode && !activeNode.static && favorStatic;
        html += '<div class="ui-group">' + inboxCardTop(escapeHtml(nodeName) + (fallback ? ' <span class="settings-inbox-note">(fallback)</span>' : ''), autoState) +
            inboxAddressRow(autoActive) + inboxStampCostRow(autoActive) + '</div>';
    } else {
        html += '<div class="ui-group"><div class="ui-prop"><span class="ui-prop-text"><span class="ui-prop-desc">' +
            (awaiting
                ? 'Looking for an Offline Inbox. Ratspeak inboxes are checked carefully to save network traffic; Automatic uses another reachable inbox if one appears first.'
                : 'Looking for a reachable Offline Inbox…') +
        '</span></span></div></div>';
    }
    return html;
}

function renderManualBody(nodeHash) {
    var html = propTitle('Your inbox');
    if (nodeHash) {
        var manualState = inboxCardState(propagationStatus, Date.now());
        html += '<div class="ui-group">' + inboxCardTop(escapeHtml(findNodeName(nodeHash)), manualState) + inboxAddressRow(nodeHash) + inboxStampCostRow(nodeHash) +
            '<button type="button" class="ui-prop ui-prop--danger" id="prop-clear-btn"><span class="ui-prop-text"><span class="ui-prop-label">Stop using this inbox</span></span></button>' +
        '</div>';
    } else {
        html += '<div class="ui-group"><div class="ui-prop"><span class="ui-prop-text"><span class="ui-prop-desc">Choose an inbox nearby, or paste its address.</span></span></div></div>';
    }
    return html;
}

function renderDiscoveredList(mode, favorStatic, activeHash) {
    var html = '<div class="settings-sec">' + propTitle('Inboxes nearby') +
        '<button type="button" class="ui-icon-btn ui-icon-btn--sm" id="prop-refresh-btn" aria-label="Look again" title="Look again"' +
            (refreshInFlight ? ' disabled aria-busy="true">' + '<span class="ui-spin" aria-hidden="true"></span>' : '>' + INBOX_CHECK_ICON) + '</button></div>';

    var rows = [];
    var sorted = discoveredRelayNodes.slice().sort(function(a, b) {
        if (mode === 'auto' && favorStatic) {
            var aStatic = a.static ? 1 : 0;
            var bStatic = b.static ? 1 : 0;
            if (aStatic !== bStatic) return bStatic - aStatic;
            if (aStatic && bStatic) {
                var aPriority = propagationNodePriority(a);
                var bPriority = propagationNodePriority(b);
                if (aPriority !== bPriority) return aPriority - bPriority;
            }
        }
        var aHops = (a.hops == null) ? 99 : a.hops;
        var bHops = (b.hops == null) ? 99 : b.hops;
        return aHops - bHops;
    });

    var visible = sorted.slice(0, MAX_RELAY_ROWS);
    var truncated = sorted.length > MAX_RELAY_ROWS;

    if (!visible.length) {
        rows.push('<div class="ui-prop"><span class="ui-prop-text"><span class="ui-prop-desc">No inboxes found yet. Look again, or wait for them to announce.</span></span></div>');
    }
    visible.forEach(function(node) {
        var isActive = activeHash && node.hash === activeHash;
        var hopLabel;
        if (node.hops === 0) {
            hopLabel = 'Direct';
        } else if (node.hops === null || node.hops === undefined) {
            hopLabel = node.static_status === 'probing' ? 'Checking' : 'Not reached';
        } else {
            hopLabel = node.hops + (node.hops === 1 ? ' hop' : ' hops');
        }
        var name = node.display_name || ('Inbox ' + (node.hash || '').substring(0, 8));
        var cost = inboxStampCost(node);
        var action = isActive
            ? '<span class="ui-prop-value">In use</span>'
            : (mode === 'manual'
                ? '<button type="button" class="ui-btn ui-btn--sm relay-select-btn" data-hash="' + escapeHtml(node.hash) + '" aria-label="Use ' + escapeHtml(name) + '">Use</button>'
                : '');
        rows.push('<div class="ui-prop" data-hash="' + escapeHtml(node.hash) + '"><span class="ui-prop-text">' +
            '<span class="ui-prop-label relay-node-name" title="' + escapeHtml(name) + '">' + escapeHtml(name) + '</span>' +
            '<span class="ui-prop-desc">' + (node.static ? 'Ratspeak inbox' : 'Inbox') + ' · ' + hopLabel +
            (cost ? ' · Stamp cost ' + escapeHtml(cost) : '') + '</span></span>' + action + '</div>');
    });

    rows.push('<div class="ui-prop settings-prop-stack"><span class="ui-prop-text"><label class="ui-prop-label" for="prop-node-input">Inbox address</label></span>' +
        '<div class="settings-inline-field"><input type="text" id="prop-node-input" class="ui-input ui-input--mono" placeholder="Paste an inbox address" ' +
            'autocomplete="off" autocapitalize="none" spellcheck="false">' +
        '<button type="button" class="ui-btn" id="prop-set-btn">Use</button></div></div>');
    html += '<div class="ui-group">' + rows.join('') + '</div>';

    var footnotes = [];
    if (truncated) {
        footnotes.push('Showing ' + MAX_RELAY_ROWS + ' of ' + sorted.length +
            ' inboxes. Lower-ranked inboxes are still tracked.');
    }
    var failures = propagationStatus.pn_parse_failures || 0;
    if (failures > 0) {
        footnotes.push(failures + ' announce' + (failures === 1 ? '' : 's') +
            ' ignored this session (unparseable PN format).');
    }
    if (footnotes.length) {
        html += '<p class="ui-group-foot">' + footnotes.map(escapeHtml).join('<br>') + '</p>';
    }
    return html;
}

function renderDeferredDownloads() {
    var suppressed = Math.max(0, Number(propagationStatus.suppressed_count) || 0);
    var deferred = Math.max(0, Number(propagationStatus.deferred_count) || 0);
    var paused = !!propagationStatus.admission_paused;
    var rejected = Math.max(0, Number(propagationStatus.rejected_count) || 0);
    var committed = Math.max(0, Number(propagationStatus.committed_count) || 0);
    if (!suppressed && !deferred && !paused && !rejected) return '';
    var lines = ['<b>' + (paused ? 'Inbox downloads paused' : 'Some messages are waiting') + '</b>'];
    if (rejected) lines.push('Last check: ' + committed + ' new message' + (committed === 1 ? '' : 's') + ' saved; ' + rejected + ' could not be saved.');
    if (suppressed) lines.push(suppressed + ' message' + (suppressed === 1 ? '' : 's') + ' could not be accepted. They remain in the Offline Inbox and will be checked again when your keys or settings change.');
    if (deferred) lines.push(deferred + ' message' + (deferred === 1 ? '' : 's') + ' will be retried after a temporary problem.');
    if (propagationStatus.suppression_full) lines.push('The retry list is full. New downloads will resume when entries expire or you retry them.');
    else if (paused) lines.push('Local storage is being checked. Messages stay in the Offline Inbox until they can be saved safely.');
    var next = Number(propagationStatus.next_retry);
    if (Number.isFinite(next) && next > 0) {
        var date = new Date(next * 1000);
        if (!isNaN(date.getTime())) lines.push('Next retry: ' + escapeHtml(date.toLocaleString()));
    }
    return '<div class="ui-notice ui-notice--warning settings-inbox-notice">' +
        '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
        '<div class="ui-notice-body">' + lines.map(function(line) { return '<p>' + line + '</p>'; }).join('') + '</div>' +
        '<button type="button" class="ui-btn ui-btn--sm" id="prop-retry-deferred-btn">Retry waiting messages</button></div>';
}

// Hosting an inbox for others belongs to Ratspeak Core, which runs the network.
function renderHostingHandoff() {
    return propTitle('Host an inbox') + '<div class="ui-group"><button type="button" class="ui-prop" data-network-route="settings" data-network-arg="offline_inbox">' +
        '<span class="ui-prop-text"><span class="ui-prop-label">Host an Offline Inbox</span>' +
        '<span class="ui-prop-desc">Store messages for other people. Set up in Ratspeak Core.</span></span>' +
        (window.RS && RS.kit ? RS.kit.icon('external') : '') + '</button></div>';
}

function renderStampSettings() {
    var enforce = !!propagationStatus.enforce_stamps;
    var cost = propagationStatus.required_stamp_cost || 0;
    var label = enforce && cost > 0 ? ('Cost ' + cost) : 'Off';
    return propTitle('Stamp protection') + '<div class="ui-group">' +
        propSwitch('stamp-enforce-toggle', 'Require stamps', 'Senders do a little work first, which stops spam.', enforce) +
        '<div class="ui-prop"' + (enforce ? '' : ' hidden') + '><span class="ui-prop-text"><span class="ui-prop-label">Required work</span>' +
            '<span class="ui-prop-desc">More work stops more spam, but slows senders down.</span></span>' +
            '<button type="button" class="ui-select ui-select--inline" id="stamp-cost-btn" aria-haspopup="menu" aria-expanded="false" aria-label="Required work: ' + escapeHtml(label) + '">' +
                '<span class="v">' + escapeHtml(label) + '</span>' + (window.RS && RS.kit ? RS.kit.icon('chevron-down') : '') + '</button></div>' +
    '</div>';
}

function wireUpHandlers(container, mode) {
    container.querySelectorAll('#prop-mode-seg [data-mode]').forEach(function(btn) {
        btn.addEventListener('click', function() {
            var newMode = this.getAttribute('data-mode');
            if (!newMode || newMode === mode) return;
            applyPropagationMode(newMode);
        });
    });

    var favorToggle = document.getElementById('prop-favor-static-toggle');
    if (favorToggle) {
        favorToggle.addEventListener('change', function() {
            applyPropagationMode('auto', { favor_static: !!this.checked });
        });
    }

    var syncBtn = document.getElementById('prop-sync-btn');
    if (syncBtn) syncBtn.addEventListener('click', syncPropagationMailbox);
    var retryDeferredBtn = document.getElementById('prop-retry-deferred-btn');
    if (retryDeferredBtn) retryDeferredBtn.addEventListener('click', async function() {
        retryDeferredBtn.disabled = true;
        try {
            await RS.invoke('retry_deferred_propagation');
            showToast('Waiting messages will be checked again.', 'toast-success', 3000);
            await syncPropagationMailbox();
        } catch (err) {
            showToast('Could not retry messages: ' + ((err && err.message) || String(err)), 'toast-error', 4000);
        } finally { retryDeferredBtn.disabled = false; }
    });

    var clearBtn = document.getElementById('prop-clear-btn');
    if (clearBtn) clearBtn.addEventListener('click', clearPropagationNode);

    var refreshBtn = document.getElementById('prop-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', refreshRelayNodes);

    var setBtn = document.getElementById('prop-set-btn');
    if (setBtn) setBtn.addEventListener('click', setPropagationNode);

    container.querySelectorAll('.relay-select-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
            var hash = this.getAttribute('data-hash');
            if (hash) selectRelayNode(hash);
        });
    });

    var stampToggle = document.getElementById('stamp-enforce-toggle');
    if (stampToggle) {
        stampToggle.addEventListener('change', function() {
            setStampSettings(!!this.checked);
        });
    }

    var stampCostBtn = document.getElementById('stamp-cost-btn');
    if (stampCostBtn) stampCostBtn.addEventListener('click', chooseMessageStampCost);
}

function stampCostChoice(title, current, includeOff, anchor, onPick) {
    var choices = includeOff ? [{ label: 'Off', value: 0, hint: 'Don’t require any work.' }] : [];
    choices = choices.concat([
        { label: 'Cost 8', value: 8, hint: 'Light protection.' },
        { label: 'Cost 12', value: 12, hint: 'Balanced protection.' },
        { label: 'Cost 16', value: 16, hint: 'Strong protection.' }
    ]);
    if (!anchor || !window.RS || !RS.kit || typeof RS.kit.menu !== 'function') return;
    RS.kit.menu(anchor, {
        title: title,
        items: choices.map(function(c) {
            return { label: c.label, hint: c.hint, checked: c.value === current, onSelect: function() { onPick(c.value); } };
        })
    });
}

function setStampSettings(enforce, cost) {
    var currentCost = propagationStatus.required_stamp_cost || 8;
    RS.invoke('set_stamp_settings', {
        args: {
            enforce: !!enforce,
            required_cost: cost === undefined ? currentCost : cost
        }
    }).catch(function(err) {
        showToast('Could not update stamps: ' + ((err && err.message) || 'Unknown'),
            'toast-error', 4000);
    });
}

function chooseMessageStampCost() {
    var current = propagationStatus.required_stamp_cost || 0;
    stampCostChoice('Required work', current, true, document.getElementById('stamp-cost-btn'), function(cost) {
        if (cost === null || isNaN(cost)) return;
        cost = Math.max(0, Math.min(32, cost));
        setStampSettings(cost > 0, cost);
    });
}

function findNodeName(hash) {
    var node = findNode(hash);
    if (node) return node.display_name || 'Inbox ' + hash.substring(0, 8);
    if (!hash) return '';
    return hash.length > 16 ? hash.substring(0, 8) + '...' + hash.substring(hash.length - 4) : hash;
}

function findNode(hash) {
    if (!hash) return '';
    for (var i = 0; i < discoveredRelayNodes.length; i++) {
        if (discoveredRelayNodes[i].hash === hash) {
            return discoveredRelayNodes[i];
        }
    }
    return null;
}

function clearRelayRefreshWatchdog() {
    if (refreshWatchdog) {
        clearTimeout(refreshWatchdog);
        refreshWatchdog = null;
    }
}

function beginRelayRefresh(timeoutMs) {
    refreshInFlight = true;
    clearRelayRefreshWatchdog();
    refreshWatchdog = setTimeout(function() {
        refreshInFlight = false;
        refreshWatchdog = null;
        renderPropagationStatus();
    }, timeoutMs || RELAY_REFRESH_WATCHDOG_MS);
}

function finishRelayRefresh() {
    refreshInFlight = false;
    clearRelayRefreshWatchdog();
    renderPropagationStatus();
}

function applyPropagationMode(mode, opts) {
    var args = { mode: mode };
    if (opts && opts.favor_static !== undefined) args.favorStatic = !!opts.favor_static;
    propagationStatus.mode = mode;
    if (mode === 'off') {
        propagationStatus.connected = false;
    } else if (opts && opts.favor_static !== undefined) {
        propagationStatus.favor_static = !!opts.favor_static;
    }
    renderPropagationStatus();
    RS.invoke('set_propagation_mode', args).catch(function(err) {
        showToast('Could not change Offline Inbox mode: ' + (err && err.message ? err.message : 'Unknown'),
            'toast-error', 4000);
        RS.invoke('api_propagation').then(function(data) {
            propagationStatus = data || propagationStatus;
            renderPropagationStatus();
        }).catch(function() {
            renderPropagationStatus();
        });
    });
}

function selectRelayNode(hash) {
    RS.invoke('set_propagation_node', { hash: hash })
        .then(function() {
            if (propagationStatus.mode !== 'manual') {
                applyPropagationMode('manual');
            }
        })
        .catch(function(err) {
            showPreConditionToast((err && err.message) || 'Invalid Offline Inbox address');
        });
}

function setPropagationNode() {
    var input = document.getElementById('prop-node-input');
    var hash = (input.value || '').trim();
    if (!hash || hash.length !== 32 || !/^[0-9a-fA-F]+$/.test(hash)) {
        showPreConditionToast('Enter a valid Offline Inbox address (32 hex characters)');
        return;
    }
    selectRelayNode(hash);
}

function clearPropagationNode() {
    RS.invoke('set_propagation_node', { hash: '' }).catch(function(err) {
        showToast((err && err.message) || 'Couldn’t stop using this Offline Inbox',
            'toast-error', 4000);
    });
}

function syncPropagationMailbox() {
    if (window.RS && RS.coreOff && RS.coreOff.active()) return;
    inboxCheckRequestedAt = Date.now();
    refreshInboxCard();
    // Clears the optimistic Checking state if no update arrives.
    setTimeout(refreshInboxCard, INBOX_CHECK_OPTIMISTIC_MS + 50);
    RS.invoke('sync_propagation').catch(function() {});
}

function refreshRelayNodes() {
    if (refreshInFlight) return;
    beginRelayRefresh(RELAY_REFRESH_WATCHDOG_MS);
    var btn = document.getElementById('prop-refresh-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Refreshing…';
    }
    RS.invoke('refresh_propagation_nodes').then(function(outcome) {
        outcome = outcome || { kind: 'sent', count: 0 };
        if (outcome.kind === 'offline') {
            showToast('Connect to a server before checking Offline Inbox.',
                'toast-warning', 4000);
        } else if (outcome.kind === 'throttled') {
            showToast('Wait a few seconds before checking again.',
                'toast-warning', 3000);
        }
        // Re-pull so newly-arrived nodes appear without waiting for the
        // ~4s propagation_update follow-up emit.
        return RS.invoke('api_propagation_nodes');
    }).then(function(data) {
        if (Array.isArray(data)) {
            discoveredRelayNodes = data;
        }
        finishRelayRefresh();
    }).catch(function() {
        finishRelayRefresh();
    });
}

RS.listen('propagation_update', function(data) {
    propagationStatus = data || propagationStatus;
    inboxCheckRequestedAt = 0;
    refreshInFlight = false;
    clearRelayRefreshWatchdog();
    updateInboxStatus();
});

document.addEventListener('click', function(event) {
    var item = event.target && event.target.closest
        ? event.target.closest('[data-settings-panel="panel-settings-offline-inbox"]')
        : null;
    if (item) setTimeout(renderPropagationStatus, 0);
});

document.addEventListener('visibilitychange', function() {
    if (!document.hidden && inboxPanelVisible()) renderPropagationStatus();
});

RS.listen('propagation_refresh_started', function(data) {
    var count = (data && data.count) || 0;
    beginRelayRefresh(Math.max(RELAY_REFRESH_WATCHDOG_MS, 8000 + count * 2000));
    var btn = document.getElementById('prop-refresh-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Requesting ' + count + ' path(s)…';
    }
});

RS.listen('propagation_sync_result', function(data) {
    if (!(data && data.started)) inboxCheckRequestedAt = 0;
    if (data && (data.success || data.ok)) {
        if (data.started) {
            return;
        }
        var count = data.downloaded || 0;
        if (count > 0) {
            showToast(count + ' message' + (count > 1 ? 's' : '') + ' downloaded from Offline Inbox', 'toast-success', 4000);
        } else {
            showToast(data.message || 'No new messages in Offline Inbox', 'toast-info', 3000);
        }
    } else {
        showToast('Offline Inbox check failed: ' + ((data && (data.error || data.message)) || 'Unknown'), 'toast-error', 4000);
    }
    refreshInboxCard();
});

function loadPropagationStatus() {
    return RS.invoke('api_propagation').then(function(data) {
        propagationStatus = data || propagationStatus;
        return RS.invoke('api_propagation_nodes');
    }).then(function(data) {
        if (Array.isArray(data)) {
            discoveredRelayNodes = data;
        }
        renderPropagationStatus();
    }).catch(function() {
        renderPropagationStatus();
    });
}
