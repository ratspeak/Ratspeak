'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/propagation.js'), 'utf8');
const calls = [], toasts = [], handlers = {};
const ctx = {
    window: {},
    formatLastHeard: () => 'just now',
    document: { getElementById: id => id === 'prop-retry-deferred-btn' ? {
        addEventListener: (event, fn) => { handlers.retry = fn; }
    } : null },
    escapeHtml: value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    showToast: (...args) => toasts.push(args),
    RS: { invoke: async (command, args) => { calls.push({command,args}); return {}; } },
    setTimeout: () => 0,
};
vm.createContext(ctx);
vm.runInContext(source.slice(0, source.indexOf("RS.listen(")), ctx);
(async () => {
    ctx.propagationStatus = {};
    assert.equal(ctx.renderDeferredDownloads(), '');
    ctx.propagationStatus = {suppressed_count:2,deferred_count:1,admission_paused:true,suppression_full:true,next_retry:1800000000};
    const deferred = ctx.renderDeferredDownloads();
    assert(deferred.includes('2 messages could not be accepted'));
    assert(deferred.includes('1 message will be retried'));
    assert(deferred.includes('retry list is full'));
    assert(deferred.includes('Next retry:'));
    ctx.propagationStatus = {mode:'auto'};
    ctx.discoveredRelayNodes = [];
    const panel = { innerHTML: '', querySelectorAll: () => [] };
    ctx.document.getElementById = id => id === 'settings-propagation-status' ? panel
        : (id === 'prop-retry-deferred-btn' ? { addEventListener: (event, fn) => { handlers.retry = fn; } } : null);
    ctx.renderPropagationStatus();
    assert(!panel.innerHTML.includes('prop-host-toggle'), 'inbox hosting lives in Ratspeak Core');
    assert(!source.includes('set_propagation_hosting') && !source.includes('recover_propagation_host'));
    ctx.wireUpHandlers({querySelectorAll:()=>[]},'manual');
    await handlers.retry();
    assert(calls.some(c => c.command === 'retry_deferred_propagation'));
    assert(calls.some(c => c.command === 'sync_propagation'));
    assert(panel.innerHTML.includes('data-network-route="settings" data-network-arg="offline_inbox"'),
        'hosting an inbox opens Ratspeak Core');
    ctx.discoveredRelayNodes = Array.from({length: 31}, (_, i) => ({hash: String(i).padStart(32, '0'), display_name: i ? 'Inbox ' + i : '<a very long inbox name>', hops: i}));
    const list = ctx.renderDiscoveredList('manual', true, null);
    assert(list.includes('class="ui-prop-label relay-node-name" title="&lt;a very long inbox name&gt;"'), 'a truncated name stays readable on hover');
    assert(list.includes('Showing 30 of 31 inboxes'));
    ctx.inboxCheckRequestedAt = 0;
    var now = 1000000;
    var node = function(extra) { return Object.assign({ last_seen: 990, path_status: 'reachable' }, extra); };
    var state = function(status) { return ctx.inboxCardState(Object.assign({ network_available: true }, status), now * 1000); };
    assert.strictEqual(state({ network_available: false, client_state: 'Receiving' }).dot, 'status-offline');
    assert(state({ client_state: 'ListRequested', active_node: node({}) }).line1.includes('Checking now'));
    var receiving = state({ client_state: 'Receiving', transfer_progress: 0.4, active_node: node({}) });
    assert(receiving.line1.includes('Receiving messages') && receiving.line1.includes('40%') && receiving.busy);
    assert(state({ client_state: 'Idle' }).line1.includes('Not heard on the network yet'));
    assert(state({ active_node: { last_seen: 0 } }).line1.includes('Not heard on the network yet'));
    assert(state({ active_node: node({ last_failure_reason: 'sync_partial', last_success: 900 }) }).line1.includes('Last check incomplete'));
    var failing = state({ active_node: node({ last_failure_reason: 'link establishment timeout', last_success: 900 }) });
    assert(failing.line1.includes('Not working</span> · Couldn&#39;t connect') && failing.line2.includes('Last worked'));
    assert.strictEqual(state({ active_node: node({ last_failure_reason: 'something new' }) }).line1.indexOf('·'), -1, 'unknown reasons stay quiet');
    var working = state({ active_node: node({ last_sync_success: now - 60, last_deposit_success: now - 120 }) });
    assert(working.line1.includes('Working') && working.line2.includes('Stored your last message') && working.dot === 'status-reachable');
    assert(state({ active_node: node({ last_sync_success: now - 901 }) }).line1.includes('Last checked'));
    assert(state({ active_node: node({}) }).line1.includes('Not checked yet'));
    ctx.inboxCheckRequestedAt = now * 1000 - 1000;
    assert(state({ active_node: node({}) }).busy, 'Check Now shows Checking right away');
    // Live updates refresh only the card, so typing and open sections survive.
    ctx.inboxCheckRequestedAt = 0;
    const els = { 'inbox-status-dot': { className: '' }, 'inbox-status-lines': { innerHTML: '' }, 'prop-sync-btn': { disabled: false } };
    let fullRenders = 0;
    ctx.document = { getElementById: id => els[id] || null, querySelector: () => null };
    ctx.renderPropagationStatus = () => { fullRenders++; };
    ctx.propagationStatus = { mode: 'manual', network_available: true, client_state: 'Idle', active_node: { last_seen: 1 } };
    ctx.lastInboxRenderKey = ctx.inboxRenderKey(ctx.propagationStatus);
    ctx.propagationStatus = Object.assign({}, ctx.propagationStatus, { client_state: 'ListRequested' });
    ctx.updateInboxStatus();
    assert.equal(fullRenders, 0, 'a check in progress touches only the card');
    assert(els['inbox-status-lines'].innerHTML.includes('Checking now'));
    assert(els['inbox-status-dot'].className.includes('status-checking') && els['prop-sync-btn'].disabled);
    ctx.propagationStatus = Object.assign({}, ctx.propagationStatus, { mode: 'auto' });
    ctx.updateInboxStatus();
    assert.equal(fullRenders, 1, 'a mode change redraws the panel');
    // The inbox's announced stamp cost, read-only, through the shared formatter.
    ctx.window.RS = ctx.RS;
    const kitSource = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/ui_kit.js'), 'utf8');
    const kitCost = kitSource.slice(kitSource.indexOf('    function stampCost('), kitSource.indexOf('    function sliderFormat('));
    ctx.RS.kit = { stampCost: vm.runInNewContext('(' + kitCost.trim() + ')'), hash: { copy: h => '<span class="ui-hash">' + h + '</span>' }, icon: () => '' };
    const H = 'ab'.repeat(16);
    ctx.discoveredRelayNodes = [
        { hash: H, display_name: 'Harbor', hops: 2, advertised_stamp_cost: 22.5 },
        { hash: 'cd'.repeat(16), display_name: 'Millbrook', hops: 1, advertised_stamp_cost: 23 + 1 / 256 },
        { hash: 'ef'.repeat(16), display_name: 'Lakeside', hops: 3, stamp_cost: 16 }
    ];
    const nearby = ctx.renderDiscoveredList('manual', false, H);
    assert(nearby.includes('Inbox · 2 hops · Stamp cost 22.5</span>'));
    assert(nearby.includes('Inbox · 1 hop · Stamp cost 23</span>'));
    assert(nearby.includes('Inbox · 3 hops</span>'), 'no announced cost, no suffix');
    ctx.propagationStatus = { mode: 'manual', propagation_node: H };
    assert(ctx.renderManualBody(H).includes('<span class="ui-prop-label">Stamp cost</span></span><span class="ui-prop-value">22.5</span>'));
    ctx.propagationStatus = { mode: 'auto', auto_active_node: H, active_node: { hash: H, advertised_stamp_cost: 24.8 } };
    assert(ctx.renderAutoBody(H, true, false).includes('<span class="ui-prop-value">24.8</span>'), 'the active node is read first');
    assert(!ctx.renderManualBody('ef'.repeat(16)).includes('Stamp cost'), 'no row without an announced cost');
    assert(!ctx.renderStampSettings().includes('Stamp cost'), 'Stamp protection keeps its own menu');
    console.log('propagation recovery: 50 assertions passed');
})().catch(error => {console.error(error);process.exitCode=1;});
