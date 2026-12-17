#!/usr/bin/env node
// Forgetting saved channel hubs and rooms: host calls, local caches and controls.

'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', '..', 'dashboard');
var channelsSource = fs.readFileSync(
    path.join(root, 'static', 'js', 'channels.js'),
    'utf8'
);
var cssSource = fs.readFileSync(
    path.join(root, 'static', 'css', '09-channels.css'),
    'utf8'
);
var messengerCss = fs.readFileSync(
    path.join(root, 'static', 'css', '14-messenger.css'),
    'utf8'
);

function sourceRange(startName, endName) {
    var start = channelsSource.indexOf('function ' + startName);
    var end = channelsSource.indexOf('\nfunction ' + endName, start);
    assert(start !== -1 && end !== -1, startName + ' source range must exist');
    return channelsSource.slice(start, end);
}

function deferred() {
    var resolve;
    var reject;
    var promise = new Promise(function(ok, fail) {
        resolve = ok;
        reject = fail;
    });
    return { promise: promise, resolve: resolve, reject: reject };
}

function flush() {
    return new Promise(function(resolve) { setImmediate(resolve); });
}

function FakeElement(tagName) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    var element = this;
    this.classList = {
        add: function(name) { element.className = (element.className + ' ' + name).trim(); },
        contains: function(name) { return element.className.split(/\s+/).indexOf(name) !== -1; }
    };
}
FakeElement.prototype.appendChild = function(child) {
    this.children.push(child);
    return child;
};
FakeElement.prototype.setAttribute = function(name, value) {
    this.attributes[name] = String(value);
};
FakeElement.prototype.addEventListener = function(name, handler) {
    this.listeners[name] = handler;
};
FakeElement.prototype.click = function() {
    if (!this.disabled && this.listeners.click) this.listeners.click({});
};
FakeElement.prototype.focus = function() {};
FakeElement.prototype.select = function() {};

function find(rootElement, className) {
    var stack = [rootElement];
    while (stack.length) {
        var element = stack.shift();
        if (element.classList && element.classList.contains(className)) return element;
        stack = stack.concat(element.children || []);
    }
    return null;
}

var HUB_A = '00112233445566778899aabbccddeeff';
var HUB_B = '11112222333344445555666677778888';

// ---------------------------------------------------------------- state

function stateHarness(replies) {
    var context = {
        calls: [],
        renders: 0,
        channelsSnapshot: { phase: 'active', hub: { destination_hash: HUB_A } },
        channelsSavedHubs: [],
        channelsSavedRooms: [],
        channelsRoomIndex: [],
        _channelsSavedRoomsHub: null,
        _channelsSaveHubKey: null,
        _channelsSavedRoomKeys: {},
        _channelsHistoryEpoch: 1,
        _channelsRoomIndexRequestSeq: 0
    };
    context.RS = {
        invoke: function(name, payload) {
            context.calls.push({ name: name, payload: JSON.stringify(payload || null) });
            var reply = replies[name];
            if (typeof reply === 'function') reply = reply();
            return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
        }
    };
    context.renderChannels = function() { context.renders++; };
    vm.runInNewContext(
        sourceRange('channelsRefreshRoomIndex', 'channelsRefreshAvailableHubs') + '\n' +
            sourceRange('channelsLoadSavedRooms', '_channelsHistoryEntry'),
        context,
        { filename: 'channels-forget-state.js' }
    );
    return context;
}

function callNames(context) {
    return context.calls.map(function(call) { return call.name; }).join(',');
}

async function forgettingAHubDropsItsBookmarkAndAutoSaveKeys() {
    var context = stateHarness({
        remove_saved_channel_hub: { destination_hash: HUB_B, removed: true },
        api_saved_channel_hubs: [{ destination_hash: HUB_A, label: 'Home' }],
        api_channel_room_index: [
            { hub_destination_hash: HUB_A, room_name: 'general', saved: true, has_history: true },
            { hub_destination_hash: HUB_B, room_name: 'ops', saved: false, has_history: true }
        ],
        api_saved_channel_rooms: [{ hub_destination_hash: HUB_A, room_name: 'general' }]
    });
    context.channelsSavedHubs = [
        { destination_hash: HUB_A, label: 'Home' },
        { destination_hash: HUB_B, label: 'Field' }
    ];
    context._channelsSavedRoomsHub = HUB_A;
    context._channelsSaveHubKey = HUB_B + '\nrat\nField';
    context._channelsSavedRoomKeys[HUB_B + '\nops'] = '';
    context._channelsSavedRoomKeys[HUB_A + '\ngeneral'] = '';

    var result = await context.channelsForgetHub(' ' + HUB_B.toUpperCase() + ' ');
    assert.strictEqual(result.removed, true);
    assert.strictEqual(callNames(context),
        'remove_saved_channel_hub,api_saved_channel_hubs,api_channel_room_index,api_saved_channel_rooms',
        'a forgotten hub reloads hubs, the room index and the live hub saved rooms');
    assert.strictEqual(context.calls[0].payload,
        JSON.stringify({ args: { destination_hash: HUB_B } }));
    assert.strictEqual(context.calls[3].payload,
        JSON.stringify({ args: { hub_destination_hash: HUB_A } }),
        'saved rooms reload even though the live hub list was already loaded');
    assert.strictEqual(context.channelsSavedHubs.length, 1);
    assert.strictEqual(context.channelsSavedHubs[0].destination_hash, HUB_A);
    assert.strictEqual(context._channelsSaveHubKey, null,
        'reconnecting to a forgotten hub must save it again');
    assert(!Object.prototype.hasOwnProperty.call(context._channelsSavedRoomKeys, HUB_B + '\nops'));
    assert(Object.prototype.hasOwnProperty.call(context._channelsSavedRoomKeys, HUB_A + '\ngeneral'),
        'other hubs keep their auto-save keys');
    var retained = context.channelsRoomIndex.find(function(entry) {
        return entry.hub_destination_hash === HUB_B;
    });
    assert(retained && retained.has_history && !retained.saved,
        'local history of a forgotten hub stays browsable');
    assert(context.renders > 0);
}

async function forgettingARoomLeavesTheHubAndOtherRooms() {
    var context = stateHarness({
        remove_saved_channel_room: { room: 'ops', removed: true },
        api_saved_channel_hubs: [{ destination_hash: HUB_A, label: 'Home' }],
        api_channel_room_index: [
            { hub_destination_hash: HUB_A, room_name: 'general', saved: true, has_history: true },
            { hub_destination_hash: HUB_A, room_name: 'ops', saved: false, has_history: true }
        ],
        api_saved_channel_rooms: [{ hub_destination_hash: HUB_A, room_name: 'general' }]
    });
    context.channelsSavedRooms = [
        { hub_destination_hash: HUB_A, room_name: 'general' },
        { hub_destination_hash: HUB_A, room_name: 'ops' }
    ];
    context._channelsSavedRoomsHub = HUB_A;
    context._channelsSaveHubKey = HUB_A + '\nrat\nHome';
    context._channelsSavedRoomKeys[HUB_A + '\nops'] = '';
    context._channelsSavedRoomKeys[HUB_A + '\ngeneral'] = '';

    await context.channelsForgetRoom(HUB_A, ' OPS ');
    assert.strictEqual(context.calls[0].name, 'remove_saved_channel_room');
    assert.strictEqual(context.calls[0].payload,
        JSON.stringify({ args: { hub_destination_hash: HUB_A, room: 'ops' } }));
    assert.strictEqual(context.channelsSavedRooms.length, 1);
    assert.strictEqual(context.channelsSavedRooms[0].room_name, 'general');
    assert.strictEqual(context._channelsSaveHubKey, HUB_A + '\nrat\nHome',
        'forgetting a room must not re-save its hub');
    assert(!Object.prototype.hasOwnProperty.call(context._channelsSavedRoomKeys, HUB_A + '\nops'),
        'rejoining a forgotten room must save it again');
    assert(Object.prototype.hasOwnProperty.call(context._channelsSavedRoomKeys, HUB_A + '\ngeneral'));
    var ops = context.channelsRoomIndex.find(function(entry) { return entry.room_name === 'ops'; });
    assert(ops && !ops.saved && ops.has_history);
}

async function aRefusedForgetChangesNothing() {
    var context = stateHarness({
        remove_saved_channel_hub: new Error('An unlocked identity is required for Channels')
    });
    context._channelsSaveHubKey = HUB_B + '\nrat\nField';
    context._channelsSavedRoomKeys[HUB_B + '\nops'] = '';
    var failure = null;
    await context.channelsForgetHub(HUB_B).catch(function(error) { failure = error; });
    assert(failure && /unlocked identity/.test(failure.message));
    assert.strictEqual(callNames(context), 'remove_saved_channel_hub');
    assert.strictEqual(context._channelsSaveHubKey, HUB_B + '\nrat\nField');
    assert(Object.prototype.hasOwnProperty.call(context._channelsSavedRoomKeys, HUB_B + '\nops'));
}

async function aLateReloadNeverReplacesAnotherIdentitysHubs() {
    var context;
    context = stateHarness({
        remove_saved_channel_hub: { destination_hash: HUB_B, removed: true },
        api_saved_channel_hubs: function() {
            context._channelsHistoryEpoch++;
            return [{ destination_hash: HUB_A, label: 'Previous identity' }];
        },
        api_channel_room_index: [],
        api_saved_channel_rooms: []
    });
    var current = [{ destination_hash: HUB_B, label: 'Current identity' }];
    context.channelsSavedHubs = current;
    await context.channelsForgetHub(HUB_B);
    assert.strictEqual(context.channelsSavedHubs, current,
        'a reply from before an identity change must be discarded');
}

// ---------------------------------------------------------------- hub review sheet

function sheetHarness(options) {
    var context = {
        Object: Object,
        String: String,
        Number: Number,
        sheets: [],
        confirms: [],
        toasts: [],
        timers: [],
        forgets: [],
        hubDetailsOpened: 0,
        document: { createElement: function(tag) { return new FakeElement(tag); } },
        channelsSnapshot: options.snapshot,
        channelsSavedHubs: options.savedHubs,
        channelsPendingShareJoin: null,
        _channelsHistoryEpoch: 1,
        _channelsFieldSeq: 0
    };
    context._rsBuildSheet = function(opts) {
        var title = new FakeElement('div');
        title.textContent = opts.title;
        var sheet = new FakeElement('div');
        sheet.querySelector = function(selector) {
            return selector === '.bottom-sheet-title' ? title : null;
        };
        var built = {
            sheet: sheet,
            body: new FakeElement('div'),
            footer: new FakeElement('div'),
            title: title,
            dismissed: false
        };
        built.dismiss = function() { built.dismissed = true; };
        context.sheets.push(built);
        return built;
    };
    context._channelsPresentSheet = function() {};
    context._channelsNetworkOnline = function() { return true; };
    context._channelsEnsurePublicConsent = function() {
        throw new Error('consent is checked before these sheets open');
    };
    context._channelsIsConnected = function() {
        return context.channelsSnapshot.phase === 'active' ||
            context.channelsSnapshot.phase === 'stale';
    };
    context._channelsHubByDestination = function(hash) {
        return { destination_hash: hash, name: 'Field relay' };
    };
    context._channelsBuildHubMark = function() { return new FakeElement('span'); };
    context._channelsTimelineHubName = function(hub) { return hub.name; };
    context._channelsShortHash = function(hash) { return hash.slice(0, 8); };
    context._channelsHubDistance = function() { return ''; };
    context._channelsDefaultNickname = function() { return 'rat'; };
    context.channelsOpenHubDetails = function() { context.hubDetailsOpened++; };
    context.channelsConnectToHub = function() { return new Promise(function() {}); };
    context.rsConfirm = function(opts) {
        context.confirms.push(opts);
        if (options.beforeConfirm) options.beforeConfirm(context);
        return Promise.resolve(options.confirm !== false);
    };
    context.showToast = function(text, kind) { context.toasts.push(text + '|' + kind); };
    context.setTimeout = function(callback) { context.timers.push(callback); };
    context.channelsForgetHub = function(hash) {
        context.forgets.push(hash);
        return options.forget ? options.forget.promise : Promise.resolve({ removed: true });
    };
    vm.runInNewContext(
        sourceRange('_channelsSavedHub', '_channelsMergedHubs') + '\n' +
            sourceRange('_channelsSelectedHubDestination', '_channelsHubSwitcherModel') + '\n' +
            sourceRange('_channelsConnectCommandBlocked', '_channelsSetText') + '\n' +
            sourceRange('_channelsHubNeedsNetwork', 'channelsConnectToHub') + '\n' +
            sourceRange('channelsOpenConnectSheet', '_channelsSheetField') + '\n' +
            sourceRange('_channelsSheetField', '_channelsPresentSheet'),
        context,
        { filename: 'channels-forget-sheet.js' }
    );
    return context;
}

function openReview(context, destination, extra) {
    context.channelsOpenConnectSheet(Object.assign({
        destination_hash: destination,
        label: 'Field relay',
        public_consent_checked: true
    }, extra || {}));
    var built = context.sheets[context.sheets.length - 1];
    return {
        built: built,
        forget: built && find(built.body, 'channel-connection-forget'),
        connect: built && find(built.footer, 'ui-btn--primary'),
        error: built && find(built.body, 'channel-sheet-error')
    };
}

var savedHubs = [
    { destination_hash: HUB_A, label: 'Home', nickname: 'rat' },
    { destination_hash: HUB_B, label: 'Field relay', nickname: 'rat' }
];
var liveOnA = { phase: 'active', selected_hub_destination: HUB_A, hub: { destination_hash: HUB_A } };

async function aSavedHubCanBeForgottenFromItsReview() {
    var forget = deferred();
    var context = sheetHarness({ snapshot: liveOnA, savedHubs: savedHubs, forget: forget });
    var sheet = openReview(context, HUB_B);
    assert(sheet.forget, 'a saved hub offers Forget in its review');
    assert.strictEqual(sheet.forget.hidden, false,
        'a saved hub other than the live one can be forgotten');
    assert.strictEqual(sheet.forget.attributes['aria-label'], 'Forget this hub');

    sheet.forget.click();
    await flush();
    assert.strictEqual(context.confirms.length, 1);
    assert.strictEqual(context.confirms[0].title, 'Forget Field relay?');
    assert.strictEqual(context.confirms[0].confirmText, 'Forget hub');
    assert.strictEqual(context.confirms[0].danger, true);
    assert(/Local history stays on this device\./.test(context.confirms[0].message));
    assert.strictEqual(context.forgets.join(','), HUB_B);
    assert.strictEqual(sheet.connect.disabled, true, 'no connect while forgetting');
    assert.strictEqual(sheet.forget.disabled, true, 'one forget at a time');
    assert.strictEqual(sheet.built.dismissed, false);

    forget.resolve({ destination_hash: HUB_B, removed: true });
    await flush();
    assert.strictEqual(sheet.built.dismissed, true);
    assert.strictEqual(context.toasts.join(','), 'Hub forgotten|toast-success');
    assert.strictEqual(context.timers.length, 0, 'the hub menu lists the hub no longer; nothing reopens');
}

async function aDeclinedOrFailedForgetKeepsTheReviewOpen() {
    var declined = sheetHarness({ snapshot: liveOnA, savedHubs: savedHubs, confirm: false });
    var sheet = openReview(declined, HUB_B);
    sheet.forget.click();
    await flush();
    assert.strictEqual(declined.forgets.length, 0);
    assert.strictEqual(sheet.built.dismissed, false);

    var forget = deferred();
    var failing = sheetHarness({ snapshot: liveOnA, savedHubs: savedHubs, forget: forget });
    sheet = openReview(failing, HUB_B);
    sheet.forget.click();
    await flush();
    forget.reject(new Error('Channels preferences could not be saved'));
    await flush();
    assert.strictEqual(sheet.built.dismissed, false);
    assert.strictEqual(sheet.error.textContent, 'Channels preferences could not be saved');
    assert.strictEqual(sheet.forget.disabled, false);
    assert.strictEqual(sheet.connect.disabled, false);
    assert.strictEqual(failing.toasts.length, 0);
}

async function anIdentityChangeRetiresTheReviewWithoutForgetting() {
    var context = sheetHarness({
        snapshot: liveOnA,
        savedHubs: savedHubs,
        beforeConfirm: function(ctx) { ctx._channelsHistoryEpoch++; }
    });
    var sheet = openReview(context, HUB_B);
    sheet.forget.click();
    await flush();
    assert.strictEqual(context.forgets.length, 0,
        'a confirmation from the previous identity must not forget the new one\'s hub');
    assert.strictEqual(sheet.built.dismissed, true);
}

function forgetIsOfferedOnlyForAnIdleSavedHub() {
    var unsaved = sheetHarness({ snapshot: liveOnA, savedHubs: [savedHubs[0]] });
    assert.strictEqual(openReview(unsaved, HUB_B).forget, null,
        'an unsaved hub has nothing to forget');

    var manual = sheetHarness({ snapshot: liveOnA, savedHubs: savedHubs });
    let manualEntry = false;
    manual.channelsOpenAddressSheet = () => { manualEntry = true; };
    manual.channelsOpenConnectSheet({ public_consent_checked: true });
    assert(manualEntry && manual.sheets.length === 0, 'manual entry opens the address sheet, without a saved hub to forget');

    var live = sheetHarness({ snapshot: liveOnA, savedHubs: savedHubs });
    assert.strictEqual(openReview(live, HUB_A).built, undefined);
    assert.strictEqual(live.hubDetailsOpened, 1,
        'the live hub goes to its details, which never forget it');

    var recovering = sheetHarness({
        snapshot: { phase: 'reconnecting', selected_hub_destination: HUB_B, hub: { destination_hash: HUB_B } },
        savedHubs: savedHubs
    });
    assert.strictEqual(openReview(recovering, HUB_B).forget.hidden, true,
        'a recovering hub would save itself again');

    var pending = sheetHarness({
        snapshot: { phase: 'connecting', selected_hub_destination: HUB_A, hub: { destination_hash: HUB_A } },
        savedHubs: savedHubs
    });
    assert.strictEqual(openReview(pending, HUB_B).forget.hidden, true,
        'nothing is forgotten while a connection is pending');

    var ended = sheetHarness({
        snapshot: { phase: 'error', selected_hub_destination: HUB_B, hub: null },
        savedHubs: savedHubs
    });
    assert.strictEqual(openReview(ended, HUB_B).forget.hidden, false,
        'an ended selection can be forgotten, which also stops its reconnects');
}

// ---------------------------------------------------------------- room options

function roomHarness(options) {
    var context = {
        menus: [],
        confirms: [],
        toasts: [],
        forgets: [],
        renders: 0,
        stack: [{ viewId: 'channel-detail' }],
        channelsSnapshot: options.snapshot,
        channelsRoomIndex: options.index,
        channelsHistorySelection: options.selection || null,
        channelsActiveRoom: options.activeRoom || null,
        _channelsHistoryEpoch: 1
    };
    context.RS = {
        kit: {
            menu: function(trigger, opts) { context.menus.push(opts.items); }
        },
        viewStack: {
            top: function() { return context.stack[context.stack.length - 1]; },
            pop: function() { context.stack.pop(); }
        }
    };
    context._channelsIsConnected = function() { return context.channelsSnapshot.phase === 'active'; };
    context._channelsRememberedRoomTopic = function() { return ''; };
    context._channelsRoomByName = function(name) {
        return (options.liveRooms || []).find(function(room) { return room.name === name; }) || null;
    };
    context._channelsHubByDestination = function(hash) { return { destination_hash: hash }; };
    context._channelsCompact = function() { return true; };
    context.renderChannels = function() { context.renders++; };
    context.rsConfirm = function(opts) {
        context.confirms.push(opts);
        return Promise.resolve(options.confirm !== false);
    };
    context.showToast = function(text, kind) { context.toasts.push(text + '|' + kind); };
    context.channelsForgetRoom = function(hub, room) {
        context.forgets.push(hub + '/' + room);
        // The host reload: the bookmark goes, history (if any) stays indexed.
        context.channelsRoomIndex = context.channelsRoomIndex.filter(function(entry) {
            return entry.room_name !== room || entry.has_history;
        }).map(function(entry) {
            return entry.room_name === room ? Object.assign({}, entry, { saved: false }) : entry;
        });
        return Promise.resolve({ room: room, removed: true });
    };
    ['channelsOpenRoomDetails', 'channelsOpenChannelShare', 'channelsOpenJoinSheet',
        'channelsOpenConnectSheet', '_channelsPartRoom'].forEach(function(name) {
        context[name] = function() {};
    });
    context._channelsRoomUnreadState = function() { return { notification_level: 'mentions' }; };
    vm.runInNewContext(sourceRange('_channelsNotifiesAll', '_channelsNotifyAllRow'), context,
        { filename: 'channels-notify-all.js' });
    vm.runInNewContext(
        sourceRange('_channelsRoomDisplayName', '_channelsRememberedRoomTopic') + '\n' +
            sourceRange('_channelsHistoryKey', '_channelsUnreadCount') + '\n' +
            sourceRange('_channelsSelectedRoomView', '_channelsAddLocalRoomItem') + '\n' +
            sourceRange('_channelsActionIcon', '_channelsDisconnectFromHub') + '\n' +
            sourceRange('channelsOpenRoomOptions', 'channelsOpenRoomDetails'),
        context,
        { filename: 'channels-forget-room.js' }
    );
    return context;
}

function menuLabels(context) {
    var items = context.menus[context.menus.length - 1] || [];
    return items.filter(function(item) { return !item.separator; })
        .map(function(item) { return item.label; }).join('|');
}

function forgetItem(context) {
    var items = context.menus[context.menus.length - 1] || [];
    return items.find(function(item) { return item.label === 'Forget channel'; }) || null;
}

var trigger = { currentTarget: {} };
var offline = { phase: 'offline', hub: null, rooms: [] };

async function aSavedHistoryRoomCanBeForgotten() {
    var context = roomHarness({
        snapshot: offline,
        selection: { hub_destination_hash: HUB_A, room_name: 'ops' },
        index: [{ hub_destination_hash: HUB_A, room_name: 'ops', saved: true, has_history: true }]
    });
    context.channelsOpenRoomOptions(trigger);
    assert.strictEqual(menuLabels(context),
        'Channel settings|Notify for all messages|Share channel|Connect to hub|Forget channel');
    var item = forgetItem(context);
    assert.strictEqual(item.danger, true);
    assert.strictEqual(item.icon, 'trash', 'a kit icon');

    item.onSelect();
    await flush();
    assert.strictEqual(context.confirms[0].title, 'Forget ops?');
    assert.strictEqual(context.confirms[0].confirmText, 'Forget channel');
    assert.strictEqual(context.forgets.join(','), HUB_A + '/ops');
    assert.strictEqual(context.toasts.join(','), 'Channel forgotten|toast-success');
    assert(context.channelsHistorySelection,
        'a room with local history stays open: its history is still here');
    assert.strictEqual(context.stack.length, 1);
}

async function aForgottenRoomWithoutHistoryCloses() {
    var context = roomHarness({
        snapshot: { phase: 'active', hub: { destination_hash: HUB_A }, rooms: [] },
        selection: { hub_destination_hash: HUB_A, room_name: 'ops' },
        index: [{ hub_destination_hash: HUB_A, room_name: 'ops', saved: true, has_history: false }]
    });
    context.channelsOpenRoomOptions(trigger);
    assert.strictEqual(menuLabels(context),
        'Channel settings|Notify for all messages|Share channel|Rejoin channel|Forget channel');
    forgetItem(context).onSelect();
    await flush();
    assert.strictEqual(context.channelsHistorySelection, null,
        'a room with nothing left to show closes');
    assert.strictEqual(context.stack.length, 0, 'the compact detail view is popped');
    assert(context.renders > 0);
}

async function forgetIsOfferedOnlyForSavedRoomsNotLiveOnes() {
    var declined = roomHarness({
        snapshot: offline,
        selection: { hub_destination_hash: HUB_A, room_name: 'ops' },
        index: [{ hub_destination_hash: HUB_A, room_name: 'ops', saved: true, has_history: true }],
        confirm: false
    });
    declined.channelsOpenRoomOptions(trigger);
    forgetItem(declined).onSelect();
    await flush();
    assert.strictEqual(declined.forgets.length, 0);

    var unsaved = roomHarness({
        snapshot: offline,
        selection: { hub_destination_hash: HUB_B, room_name: 'ops' },
        index: [{ hub_destination_hash: HUB_B, room_name: 'ops', saved: false, has_history: true }]
    });
    unsaved.channelsOpenRoomOptions(trigger);
    assert.strictEqual(forgetItem(unsaved), null, 'history alone is not a saved channel');

    var live = roomHarness({
        snapshot: { phase: 'active', hub: { destination_hash: HUB_A }, rooms: [] },
        activeRoom: 'general',
        liveRooms: [{ name: 'general', phase: 'joined' }],
        index: [{ hub_destination_hash: HUB_A, room_name: 'general', saved: true, has_history: true }]
    });
    live.channelsOpenRoomOptions(trigger);
    assert.strictEqual(menuLabels(live), 'Channel settings|Notify for all messages|Share channel|Leave channel',
        'a joined room saves itself again, so it is left, not forgotten');
}

function sourceContracts() {
    assert(channelsSource.indexOf("RS.invoke('remove_saved_channel_hub'") !== -1);
    assert(channelsSource.indexOf("RS.invoke('remove_saved_channel_room'") !== -1);
    assert(cssSource.indexOf('.channel-connection-change {') !== -1, 'the shared text-button rule');
    var forgetCss = messengerCss.indexOf('.channel-connection-forget {');
    assert(forgetCss !== -1, 'the forget modifier loads after the shared text-button rule');
    assert(messengerCss.indexOf('color: var(--danger-ink);', forgetCss) !== -1);
}

(async function main() {
    await forgettingAHubDropsItsBookmarkAndAutoSaveKeys();
    await forgettingARoomLeavesTheHubAndOtherRooms();
    await aRefusedForgetChangesNothing();
    await aLateReloadNeverReplacesAnotherIdentitysHubs();
    await aSavedHubCanBeForgottenFromItsReview();
    await aDeclinedOrFailedForgetKeepsTheReviewOpen();
    await anIdentityChangeRetiresTheReviewWithoutForgetting();
    forgetIsOfferedOnlyForAnIdleSavedHub();
    await aSavedHistoryRoomCanBeForgotten();
    await aForgottenRoomWithoutHistoryCloses();
    await forgetIsOfferedOnlyForSavedRoomsNotLiveOnes();
    sourceContracts();
    console.log('channel forget tests passed');
})().catch(function(error) {
    console.error(error);
    process.exit(1);
});
