'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'channel_hub.js'),
    'utf8'
);

function sourceRange(firstName, lastName) {
    var start = source.indexOf('function ' + firstName);
    var end = source.indexOf('\nfunction ' + lastName, start);
    assert(start >= 0 && end > start, 'missing source range ' + firstName + '..' + lastName);
    return source.slice(start, end);
}

var statusContext = {
    window: {
        ratspeakChannelHostingEnabled: function() { return true; }
    }
};
vm.runInNewContext(
    sourceRange('_channelHubPlural', '_channelHubApplyOverview') +
        '\nthis.statusModel = _channelHubStatusModel;' +
        '\nthis.hostingEnabled = _channelHubHostingEnabled;' +
        '\nthis.homeVisible = _channelHubHomeVisible;',
    statusContext,
    { filename: 'channel-hub-status.js' }
);

var hosting = statusContext.statusModel({
    settings: { enabled: true },
    status: { running: true, welcomed_sessions: 2, registered_rooms: 3, registry_degraded: false }
});
assert.strictEqual(hosting.label, 'Hosting');
assert.strictEqual(hosting.detail, '2 people here · 3 channels');
assert.strictEqual(hosting.tone, 'online');
assert.strictEqual(hosting.action, 'stop');

var pendingSave = statusContext.statusModel({
    settings: { enabled: true },
    status: { running: true, welcomed_sessions: 1, registered_rooms: 1, registry_degraded: true }
});
assert.strictEqual(pendingSave.tone, 'warning');

var waiting = statusContext.statusModel({
    settings: { enabled: true },
    status: { running: false }
});
assert.strictEqual(waiting.label, 'Waiting for network');
assert.strictEqual(waiting.action, 'stop');

var stopped = statusContext.statusModel({
    settings: { enabled: false },
    status: { running: false }
});
assert.strictEqual(stopped.label, 'Not running');
assert.strictEqual(stopped.detail, 'Create a place for your community');
assert.strictEqual(stopped.action, 'start');

assert.strictEqual(statusContext.hostingEnabled({ hosting_enabled: false }), true);
assert.strictEqual(statusContext.hostingEnabled({ hosting_enabled: true }), true);
assert.strictEqual(statusContext.hostingEnabled({}), true);
assert.strictEqual(statusContext.homeVisible({ supported: true, created: false }), true,
    'hosting ON must reveal the first-run hub card before a hub exists');
assert.strictEqual(statusContext.homeVisible({ supported: false, created: true }), false,
    'hosting controls stay hidden on unsupported platforms');
statusContext.window.ratspeakChannelHostingEnabled = undefined;
assert.strictEqual(statusContext.hostingEnabled({ hosting_enabled: true }), false,
    'hosting defaults closed until the network app preference is mirrored');
statusContext.window.ratspeakChannelHostingEnabled = function() { return false; };
assert.strictEqual(statusContext.hostingEnabled({ hosting_enabled: true }), false,
    'a stale overview must not resurrect hosting after it is turned off');
assert.strictEqual(statusContext.homeVisible({ supported: true, created: true }), false,
    'hosting OFF must hide an existing hub card');

assert(source.indexOf(
    'var visible = _channelHubHomeVisible(overview);'
) !== -1);
// Hosting is reached from the Your hub row; the Manage Hub sheet behind the old "+" is gone.
assert(source.indexOf('function channelsOpenAddSheet') === -1);

// Ratspeak Core runs and manages the hub; the messenger only hands off, at its hosting view.
var ownHubContext = {
    channelHubOverview: { settings: { hub_name: 'Ridge' }, status: { running: false } },
    routes: [],
    RS: {}
};
ownHubContext.RS.openNetworkRoute = function(route, arg) { ownHubContext.routes.push([route, arg]); };
ownHubContext.RS.openNetworkApp = function() { throw new Error('the hosting route is preferred'); };
vm.runInNewContext(
    sourceRange('channelHubOwnDestinationHash', '_channelHubHomeVisible') +
        sourceRange('channelHubOpenOwnHub', '_channelHubBindHome') +
        '\nthis.openOwnHub = channelHubOpenOwnHub;' +
        '\nthis.openHosting = _channelHubOpenHosting;',
    ownHubContext,
    { filename: 'channel-hub-handoff.js' }
);
ownHubContext.openOwnHub();
assert.deepStrictEqual(ownHubContext.routes, [['hosting', null]],
    'a hub that is not running opens Ratspeak Core at Hosting to set it up');
ownHubContext.openHosting();
assert.strictEqual(ownHubContext.routes.length, 2, 'Manage opens the same place');
assert(source.indexOf('function channelHubOpenManager') === -1,
    'hub operation and moderation live in Ratspeak Core');
assert(source.indexOf("RS.invoke('channel_hub_start'") === -1);
assert(source.indexOf("RS.invoke('api_channel_hub_admin'") === -1);
assert(/manage\.addEventListener\('click', _channelHubOpenHosting\)/.test(source),
    'the hosting card manage action opens Ratspeak Core at Hosting');

var index = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'index.html'),
    'utf8'
);
assert(/<button class="ui-icon-btn" id="channel-owned-hub-manage"/.test(index),
    'the hosting card keeps its Manage button');

function deferred() {
    var resolve;
    var promise = new Promise(function(ok) { resolve = ok; });
    return { promise: promise, resolve: resolve };
}

// The hosting card must never show a hub loaded for the previous identity.
async function testIdentityGenerationFence() {
    var oldRequest = deferred();
    var newRequest = deferred();
    var requests = [oldRequest, newRequest];
    var applied = [];
    var loadContext = {
        channelHubOverview: null,
        _channelHubOverviewLoadedAt: 0,
        _channelHubOverviewPromise: null,
        _channelHubIdentityGeneration: 7,
        _channelHubApplyOverview: function(overview) {
            applied.push(overview);
            loadContext.channelHubOverview = overview;
            return overview;
        },
        RS: {
            invoke: function(command) {
                assert.strictEqual(command, 'api_channel_hub');
                return requests.shift().promise;
            }
        },
        Date: Date,
        Promise: Promise
    };
    vm.runInNewContext(
        sourceRange('channelHubLoad', 'channelHubOpenOwnHub'),
        loadContext,
        { filename: 'channel-hub-identity-load.js' }
    );

    var stale = loadContext.channelHubLoad(true);
    loadContext._channelHubIdentityGeneration += 1;
    loadContext._channelHubOverviewPromise = null;
    var current = loadContext.channelHubLoad(true);

    oldRequest.resolve({ destination_hash: 'old-identity-hub' });
    assert.strictEqual(await stale, null,
        'a response captured before identity replacement must be discarded');
    assert.deepStrictEqual(applied, []);

    newRequest.resolve({ destination_hash: 'current-identity-hub' });
    assert.strictEqual((await current).destination_hash, 'current-identity-hub');
    assert.deepStrictEqual(applied, [{ destination_hash: 'current-identity-hub' }]);
    await Promise.resolve();
    assert.strictEqual(loadContext._channelHubOverviewPromise, null);
}

testIdentityGenerationFence().then(function() {
    console.log('channel hub UI tests passed');
}).catch(function(error) {
    console.error(error);
    process.exitCode = 1;
});
