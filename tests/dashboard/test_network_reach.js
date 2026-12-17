#!/usr/bin/env node
// The messenger hears of the network through `network_reach` (whether it is
// up, and its path index's revision); the routes themselves come from
// `get_path_index` and `path_index_delta`. Ratspeak Core's full
// `stats_update` feeds only the temporary Network tab.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const read = file => fs.readFileSync(path.join(js, file), 'utf8');
const events = read('tauri_events.js');

function listenerSource(source, event) {
    const start = source.indexOf("RS.listen('" + event + "'");
    assert.notEqual(start, -1, event + ' must be listened to');
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, source.indexOf(';', index) + 1);
    }
    throw new Error('unterminated listener ' + event);
}

const settle = () => new Promise(resolve => setImmediate(resolve));

const seen = { renders: [], tooltips: 0, revisions: [] };
const handlers = {};
const context = {
    RS: { listen(name, handler) { handlers[name] = handler; } },
    PeersCache: { syncPathIndex(revision) { seen.revisions.push(revision); } },
    lastReach: null,
    _anyInterfaceOnline: null,
    scheduleFirstRunTooltip() { seen.tooltips++; },
    renderStandaloneContactList() { seen.renders.push('contacts'); },
    updatePeersFromStats() { seen.renders.push('peers'); },
    document: { getElementById: () => null }
};
vm.runInNewContext(listenerSource(events, 'network_reach') + listenerSource(events, 'path_index_delta'), context);

const reach = { connected: true, path_index_revision: 7 };
handlers.network_reach(reach);
assert.equal(context.lastReach, reach);
assert.equal(context._anyInterfaceOnline, true);
assert.equal(seen.tooltips, 1);
assert.deepEqual(seen.renders, ['contacts', 'peers']);
assert.deepEqual(seen.revisions, [7], 'each reach checks the index revision');

handlers.network_reach({ connected: false, path_index_revision: 8 });
assert.equal(context._anyInterfaceOnline, false, 'offline');
handlers.network_reach(null);
assert.equal(context._anyInterfaceOnline, false, 'a malformed event changes nothing');

// The bootstrap reads the index on attach, a resync, or an identity change.
const bootstrap = events.slice(events.indexOf('function _rsLoadIdentityViews'), events.indexOf('if (document.readyState'));
assert(bootstrap.includes('PeersCache.refreshPathIndex()'), 'the bootstrap reads the path index');
assert(events.slice(events.indexOf('function _renderPathCacheCleared')).split('\n}')[0].includes('PeersCache.clearPathIndex()'),
    'cleared routes clear the index');

// The cache: one read at a time, a delta only on its base, a hidden window stays stale.
const reads = [];
const visibility = {};
const doc = {
    hidden: false,
    addEventListener(name, fn) { visibility[name] = fn; }
};
const cacheContext = {
    window: { RS: { diag() {} }, addEventListener() {} },
    document: doc,
    setInterval() { return 1; },
    Date,
    console
};
cacheContext.RS = {
    kit: { time: { lastHeard: () => '' }, mark: () => '' },
    invoke(name) {
        assert.equal(name, 'get_path_index');
        return new Promise(resolve => reads.push(resolve));
    }
};
vm.createContext(cacheContext);
vm.runInContext(read('peers_cache.js') + '\nthis.PeersCache = PeersCache;', cacheContext);
const cache = cacheContext.PeersCache;
const hash = 'ab'.repeat(16);
const other = 'cd'.repeat(16);
const entry = hops => ({ hops, via: null, expires: 1, timestamp: 1, interface: 'TCP' });

(async function() {
    cache.refreshPathIndex();
    cache.refreshPathIndex();
    assert.equal(reads.length, 1, 'one read in flight');
    reads.shift()({ revision: 10, entries: { [hash]: entry(2) } });
    await settle();

    cache.applyPathIndexDelta({ base: 10, revision: 11, upsert: { [other]: entry(1) }, remove: [hash] });
    assert.equal(reads.length, 0, 'a delta on its base applies without a read');
    cache.syncPathIndex(11);
    assert.equal(reads.length, 0, 'a reach at the same revision needs no read');

    cache.applyPathIndexDelta({ base: 99, revision: 100, upsert: { [hash]: entry(4) }, remove: [] });
    assert.equal(reads.length, 1, 'a delta on another base marks the index stale and reads it');
    reads.shift()({ revision: 100, entries: { [hash]: entry(4) } });
    await settle();

    doc.hidden = true;
    cache.syncPathIndex(101);
    assert.equal(reads.length, 0, 'a hidden window gets no deltas, so it only goes stale');
    cache.syncPathIndex(102);
    assert.equal(reads.length, 0);
    doc.hidden = false;
    visibility.visibilitychange();
    assert.equal(reads.length, 1, 'shown again, it reads the index once');
    reads.shift()({ revision: 102, entries: {} });
    await settle();
    visibility.visibilitychange();
    assert.equal(reads.length, 0, 'an index read once stays until it goes stale');

    // A prune batch leaves in one redraw; a single removal still has its own event.
    let redraws = 0;
    cache.subscribe(() => redraws++);
    cache.applyBatch([hash, other, 'ef'.repeat(16)].map(h => ({ hash: h, display_name: h.slice(0, 2), last_seen: 1 })));
    redraws = 0;
    const removals = {};
    vm.runInNewContext(listenerSource(events, 'peer_removed') + listenerSource(events, 'peers_removed'),
        { RS: { listen(name, handler) { removals[name] = handler; } }, PeersCache: cache });
    removals.peers_removed({ hashes: [hash, other] });
    assert.equal(redraws, 1, 'a prune batch redraws once');
    assert.equal(cache.get(hash), null);
    assert.equal(cache.get(other), null);
    removals.peers_removed({ hashes: 'not a list' });
    removals.peers_removed(null);
    assert.equal(redraws, 1, 'a malformed batch changes nothing');
    removals.peer_removed({ hash: 'ef'.repeat(16) });
    assert.equal(redraws, 2, 'a single removal still applies');
    assert.equal(cache.get('ef'.repeat(16)), null);

    // The messenger never reads the network app's statistics: reach, and network_status.
    for (const file of fs.readdirSync(js).filter(name => name.endsWith('.js'))) {
        assert(!read(file).includes("'stats_update'"), file + ' must use network_reach or network_status');
    }

    console.log('Network reach tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
