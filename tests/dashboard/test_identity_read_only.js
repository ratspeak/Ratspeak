#!/usr/bin/env node
// Profile: the messenger shows the identity in use and edits its name and
// status; Ratspeak Core creates, switches, and protects identities, and
// every other change opens it.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard');
const jsDir = path.join(root, 'static', 'js');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const identitySource = read('static/js/identity.js');
const settingsSource = read('static/js/settings.js');
const eventsSource = read('static/js/tauri_events.js');
const indexSource = read('index.html');
const scripts = fs.readdirSync(jsDir)
    .filter(file => file.endsWith('.js'))
    .map(file => ({ file, source: fs.readFileSync(path.join(jsDir, file), 'utf8') }));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

const MANAGEMENT_COMMANDS = [
    'api_create_identity', 'api_activate_identity', 'switch_identity', 'api_delete_identity',
    'api_set_display_name', 'set_identity_status', 'set_identity_passcode', 'remove_identity_passcode',
    'reveal_identity_mnemonic', 'restore_seed_identity', 'api_import_identity_base64',
    'api_preview_identity_import_base64', 'api_export_identity_backup_base64',
    'api_export_identity_reticulum_base32', 'api_export_identity_reticulum_base64',
    'hw_activate_and_unlock', 'hw_change_pin', 'hw_detect', 'hw_import_existing',
    'hw_provision_hardware_only', 'hw_provision_recoverable', 'hw_remove', 'hw_reset_piv',
    'hw_restore', 'hw_stage_unlock', 'set_hardware_lock_timeout',
    'api_setup_complete', 'api_setup_restart', 'api_setup_status', 'api_factory_reset',
    'api_setup_create', 'set_profile'
];
// Ratspeak's welcome creates the first identity, and only it does. Profile sets the name and status.
const ONLY_IN = { api_setup_create: 'welcome.js', api_setup_restart: 'welcome.js', set_profile: 'identity.js',
    // Without Ratspeak Core, from this app's own host.
    reveal_identity_mnemonic: 'recovery_phrase.js' };

const ACTIVE = {
    hash: 'a1'.repeat(16), lxmf_hash: 'b2'.repeat(16), display_name: 'Rat <One>',
    status: 'Out foraging', is_active: true, is_hardware: false, created_at: Date.UTC(2026, 8, 19, 12) / 1000
};
const OTHER = { hash: 'c3'.repeat(16), lxmf_hash: 'd4'.repeat(16), display_name: 'Spare', is_active: false };

const bytes = value => Buffer.byteLength(String(value || ''), 'utf8');
function trimToBytes(value, limit) {
    let out = '';
    for (const ch of String(value || '')) { if (bytes(out + ch) > limit) break; out += ch; }
    return out;
}

// The kit dialog's controls, as the editor reads and drives them.
function fakeControl(id, init = {}) {
    return Object.assign({
        id, attrs: {}, listeners: {}, hidden: false, disabled: false, value: '', textContent: '', innerHTML: '',
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute(name, value) { this.attrs[name] = String(value); },
        removeAttribute(name) { delete this.attrs[name]; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        focus() {},
        type(text) { this.value = text; if (this.listeners.input) this.listeners.input({}); },
        key(key) { if (this.listeners.keydown) this.listeners.keydown({ key, preventDefault() {} }); },
        click() { if (!this.disabled && this.listeners.click) this.listeners.click({}); }
    }, init);
}

function fakeDialog(opts, dialogs) {
    const body = opts.body;
    const unescape = value => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const el = {
        'pe-name': fakeControl('pe-name', { value: unescape((body.match(/id="pe-name"[^>]*value="([^"]*)"/) || [])[1] || '') }),
        'pe-status': fakeControl('pe-status', { value: unescape((body.match(/<textarea id="pe-status"[^>]*>([^<]*)<\/textarea>/) || [])[1] || '') }),
        'pe-status-count': fakeControl('pe-status-count'),
        'pe-name-error': fakeControl('pe-name-error', { hidden: true }),
        'pe-error': fakeControl('pe-error', { hidden: true }),
        'pe-rename': fakeControl('pe-rename', { hidden: true, body: { textContent: '' } }),
        'pe-save': fakeControl('pe-save', { disabled: / id="pe-save" disabled/.test(opts.foot) })
    };
    el['pe-rename'].querySelector = () => el['pe-rename'].body;
    const sheet = {
        opts, el, closed: [],
        isOpen() { return !this.closed.length; },
        q: selector => el[selector.slice(1)] || null,
        close(value) { this.closed.push(value); if (opts.onClose) opts.onClose(value); }
    };
    dialogs.push(sheet);
    return sheet;
}

function loadIdentityModule(options = {}) {
    const calls = { invoke: [], header: [], strip: 0, settings: 0, confirmed: [], shared: [], toasts: [], reloads: 0, routes: [] };
    const listeners = {};
    const byId = {};
    const dialogs = [];
    const fake = (id, extra) => (byId[id] = Object.assign({ id, listeners: {}, innerHTML: '',
        classList: { toggle() {}, add() {}, remove() {} },
        querySelector: () => null,
        addEventListener(type, fn) { this.listeners[type] = fn; } }, extra));
    const split = fake('identity-split');
    let status = options.status !== undefined ? options.status : ACTIVE.status;
    let appended = null;
    let ready = null;

    const context = {
        Promise, setTimeout: fn => fn(), btoa, Blob, URL,
        navigator: {},
        location: { reload() { calls.reloads++; } },
        escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        isMobile: () => false,
        isCompactLayout: () => !!options.compact,
        requestAnimationFrame: fn => fn(),
        personDlHtml: rows => '<dl>' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>',
        showToast: (message, kind) => calls.toasts.push([message, kind]),
        showCopyConfirmationToast: noun => calls.confirmed.push(noun),
        updateHeaderIdentity: (hash, name, value) => calls.header.push([hash, name, value]),
        profileStatusFromPayload: data => data.status,
        resolveActiveProfileStatus: () => status,
        setActiveProfileStatus: value => { status = value; },
        PROFILE_STATUS_MAX_BYTES: 50,
        profileStatusByteLength: bytes,
        trimProfileStatusToByteLimit: trimToBytes,
        syncSettingsIdentityActions: () => { calls.settings++; },
        renderMsgProfileStrip: () => { calls.strip++; },
        openIdentityShareScreen: hash => calls.shared.push(hash),
        document: {
            getElementById: id => byId[id] || null,
            querySelector: () => null,
            addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; },
            createElement() {
                return {
                    style: {}, innerHTML: '',
                    querySelector: selector => byId[selector.slice(1)],
                    remove() {}
                };
            },
            body: { appendChild(element) { appended = element; } }
        },
        RS: {
            diag() {},
            privateStorage: { setItem() {} },
            kit: {
                avatar: (hash, size) => '<i data-avatar="' + hash + '" data-size="' + size + '"></i>',
                icon: name => '<i data-icon="' + name + '"></i>',
                dialog: opts => fakeDialog(opts, dialogs),
                hash: {
                    short: hash => hash.slice(0, 8),
                    copy: (hash, opts) => '<button data-copy="' + hash + '" aria-label="Copy ' + opts.noun + '">' + hash + '</button>'
                }
            },
            openNetworkRoute: (route, arg) => { calls.routes.push([route, arg]); return Promise.resolve(true); },
            invoke(command, args) {
                calls.invoke.push([command, args]);
                if (command === 'api_list_identities') return Promise.resolve((options.identities || [OTHER, ACTIVE]).map(i => Object.assign({}, i)));
                if (command === 'unlock_identity') return Promise.resolve(options.unlock ? options.unlock.shift() : { ok: true });
                if (options.refuse) return Promise.reject(new Error(options.refuse));
                if (command === 'set_profile') {
                    return Promise.resolve({
                        display_name: args.displayName !== undefined ? args.displayName : ACTIVE.display_name,
                        status: args.status !== undefined ? args.status : status,
                        announced: options.announced !== false
                    });
                }
                return Promise.resolve();
            },
            listen(name, handler) { listeners[name] = handler; return Promise.resolve(() => {}); }
        }
    };
    context.window = context;
    vm.runInNewContext(identitySource, context, { filename: 'identity.js' });
    return { context, calls, listeners, byId, fake, split, dialogs, ready: () => ready, appended: () => appended };
}

test('no dashboard script can create, switch, export or protect an identity', () => {
    for (const { file, source } of scripts) {
        for (const command of MANAGEMENT_COMMANDS) {
            if (ONLY_IN[command] === file) continue;
            assert(!source.includes("'" + command + "'") && !source.includes('"' + command + '"'),
                file + ' must not reference ' + command);
        }
    }
    const welcome = scripts.find(entry => entry.file === 'welcome.js');
    assert(welcome && welcome.source.includes("RS.invoke('api_setup_create', { displayName:"),
        'the welcome creates through api_setup_create');
    const removed = ['switchToIdentity', 'openIdentitySwitcher', 'createNewIdentity', 'importIdentity',
        'exportActiveIdentity', 'openIdentityStatusEditor', 'saveIdentityStatus', 'wireProfileStatusEditorTrigger',
        'renderIdentityList', 'protectIdentityWithPasscode', 'openIdentityAddMenu', 'openRenameIdentityDialog',
        'deleteIdentityByHash', 'openSetPasscodeModal', 'viewRecoveryPhrase', 'exportIdentityBackup',
        'confirmDangerAction', 'setChannelHostingEnabled', 'setDeveloperModeEnabled'];
    for (const { file, source } of scripts) {
        for (const name of removed) {
            assert(!new RegExp('\\bfunction ' + name + '\\b').test(source), file + ' still defines ' + name);
        }
    }
});

test('Profile paints the identity in use: name and status open the editor, the rest opens Ratspeak Core', async () => {
    const h = loadIdentityModule();
    h.context.loadIdentities();
    await flush();
    assert.deepEqual(h.calls.invoke.map(([command]) => command), ['api_list_identities']);
    assert.equal(h.context.identityList.length, 1, 'no other identity is kept');
    assert.equal(h.context.identityList[0].hash, ACTIVE.hash);
    assert.equal(h.context.activeIdentityHash, ACTIVE.hash);
    assert.deepEqual(h.calls.header, [[ACTIVE.lxmf_hash, ACTIVE.display_name, ACTIVE.status]]);
    assert.equal(h.calls.strip, 1);
    assert.equal(h.calls.settings, 1, 'Settings’ Profile row follows');

    const html = h.split.innerHTML;
    assert(html.startsWith('<section class="ui-detail" id="identity-detail" aria-label="Profile">'), 'one page, no list');
    assert(html.includes('<i data-avatar="' + ACTIVE.lxmf_hash + '" data-size="64"></i>'));
    assert(html.includes('<button type="button" class="profile-field-btn" data-identity-action="edit" data-profile-field="name" aria-label="Edit name">Rat &lt;One&gt;</button>'),
        'the name is escaped and opens the editor at Name');
    assert(html.includes('<p class="person-quote"><button type="button" class="profile-field-btn" data-identity-action="edit" data-profile-field="status" aria-label="Edit status">“Out foraging”</button></p>'));
    assert(html.includes('<button type="button" class="ui-btn ui-btn--pair" data-identity-action="edit"><i data-icon="edit"></i>Edit profile</button>' +
        '<button type="button" class="ui-btn ui-btn--primary ui-btn--pair" data-identity-action="share"><i data-icon="qr"></i>Share contact card</button>'));
    assert(html.includes('<h3 class="ui-section-title" id="profile-g-addr">Your address</h3><div class="profile-address"><button data-copy="' + ACTIVE.lxmf_hash + '" aria-label="Copy LXMF address">'));
    assert(html.includes('<span class="ui-dl-hint">Share this so people can message you.</span>'));
    assert(!html.includes('<dt>LXMF address</dt>'), 'the address has no label');
    assert(html.includes('<span class="ui-prop-label">Identities and recovery phrase in Ratspeak Core</span></span><i data-icon="external"></i></button>'),
        'one crossing row, ending in the external glyph');
    assert.equal((html.match(/data-identity-action="network"/g) || []).length, 1);
    assert(html.includes('<dt>Identity hash</dt><dd><button data-copy="' + ACTIVE.hash + '" aria-label="Copy Identity hash">'));
    assert(html.includes('<dt>Created</dt><dd>Sep 19, 2026</dd><dt>Key</dt><dd>Kept on this device</dd>'));
    for (const gone of ['Manage', 'In use', 'managed in Ratspeak Core', 'chevron-right', 'Other identities', 'PIN and auto-lock']) {
        assert(!html.includes(gone), gone + ' is gone');
    }
    assert(!/<input|<textarea|contenteditable/i.test(html), 'the page itself edits nothing');
});

test('Profile says No status, and how the key is kept', async () => {
    for (const [ident, key] of [
        [{ status: '', passcode_protected: true }, 'Kept on this device'],
        [{ status: '', is_hardware: true }, 'Hardware key']
    ]) {
        const h = loadIdentityModule({ identities: [Object.assign({}, ACTIVE, ident)], status: '' });
        h.context.loadIdentities();
        await flush();
        const html = h.split.innerHTML;
        assert(html.includes('<p class="person-status"><button type="button" class="profile-field-btn" data-identity-action="edit" data-profile-field="status" aria-label="Edit status">No status</button></p>'));
        assert(html.includes('<dt>Key</dt><dd>' + key + '</dd>'));
    }
});

test('a phone moves Edit to the pane head and gives Share the row', async () => {
    const h = loadIdentityModule({ compact: true });
    h.context.loadIdentities();
    await flush();
    const html = h.split.innerHTML;
    assert(html.startsWith('<section class="ui-pane profile-pane" aria-labelledby="profile-title"><header class="ui-pane-head"><h2 class="ui-pane-title" id="profile-title">Profile</h2>' +
        '<div class="ui-pane-actions"><button type="button" class="ui-btn ui-btn--sm" data-identity-action="edit" aria-label="Edit profile">Edit</button></div></header><div class="ui-pane-scroll">'));
    assert(!html.includes('Edit profile</button>'), 'no Edit profile beside Share');
    assert(html.includes('<div class="person-actions"><button type="button" class="ui-btn ui-btn--primary ui-btn--pair" data-identity-action="share">'));
});

test('no active identity shows an empty Profile', async () => {
    const h = loadIdentityModule({ identities: [OTHER] });
    h.context.loadIdentities();
    await flush();
    assert.equal(h.context.identityList.length, 0);
    assert(h.split.innerHTML.includes('No identity is loaded.'));
    assert(!h.split.innerHTML.includes('data-identity-action'));
    assert.deepEqual(h.calls.header, []);
});

test('without Ratspeak Core, Profile saves and shows the recovery phrase', async () => {
    const open = async (ident, alone = true) => {
        const h = loadIdentityModule({ identities: [Object.assign({ has_mnemonic: true }, ACTIVE, ident)] });
        const viewed = [], noted = [];
        h.context.RS.iosClient = { standalone: () => alone };
        h.context.RS.recoveryPhrase = { reminder: i => (i.backup === 'unsaved' ? 'REMINDER' : ''), view: i => viewed.push(i.hash), note: (hash, backup) => noted.push([hash, backup]) };
        h.context.loadIdentities();
        await flush();
        return { h, viewed, noted, html: h.split.innerHTML };
    };
    let p = await open({ backup: 'unsaved' });
    assert(p.html.includes('REMINDER'));
    assert(p.html.includes('data-identity-action="phrase">View</button>'));
    assert(p.html.includes('More identities in Ratspeak Core'));
    for (const action of ['phrase', 'reminder-phrase', 'reminder-dismiss']) p.h.context._identityRunAction(action);
    assert.deepEqual([p.viewed, p.noted], [[ACTIVE.hash, ACTIVE.hash], [[ACTIVE.hash, 'dismissed']]]);
    p = await open({ backup: 'saved' });
    assert(!p.html.includes('REMINDER'));
    assert(p.html.includes('data-identity-action="phrase">View</button>'));
    for (const [ident, alone] of [[{ backup: 'unsaved' }, false], [{ is_hardware: true }, true], [{ has_mnemonic: false }, true]]) {
        const { html } = await open(ident, alone);
        assert(!html.includes('data-identity-action="phrase"') && !html.includes('REMINDER'));
    }
});

test('Share opens the contact card; the crossing row opens Ratspeak Core’s Identity', async () => {
    const h = loadIdentityModule();
    h.context.loadIdentities();
    await flush();
    h.context._identityRunAction('share');
    assert.deepEqual(h.calls.shared, [ACTIVE.hash]);
    h.context._identityRunAction('network', { getAttribute: () => null });
    assert.deepEqual(h.calls.routes, [['identity', null]]);
});

async function openEditor(options = {}, field = null) {
    const h = loadIdentityModule(options);
    h.context.loadIdentities();
    await flush();
    h.context._identityRunAction('edit', { getAttribute: name => (name === 'data-profile-field' ? field : null), closest: () => null });
    return Object.assign(h, { sheet: h.dialogs[0] });
}

test('Edit profile: the fields, the counter, and Save only once something changed', async () => {
    const h = await openEditor({}, 'status');
    const { opts, el } = h.sheet;
    assert.equal(opts.title, 'Edit profile');
    assert.equal(opts.size, undefined, 'the 400 dialog; a sheet on a phone');
    assert.equal(opts.focus, '#pe-status', 'opened at the field asked for');
    assert(opts.body.includes('<label class="ui-label" for="pe-name">Name</label>'));
    assert(opts.body.includes('maxlength="32"') && opts.body.includes('value="Rat &lt;One&gt;"'));
    assert(opts.body.includes('<p class="ui-help" id="pe-name-help">Anyone on the network can see it.</p>'));
    assert(opts.body.includes('<textarea id="pe-status" class="ui-input" rows="2" placeholder="Set a status"'));
    assert(opts.body.includes('<p class="ui-help" id="pe-status-help">Shared in every announce.</p>'));
    assert(opts.foot.includes('<button type="button" class="ui-btn ui-btn--quiet ui-desk-only" data-ui-close>Cancel</button>'));
    assert.equal(el['pe-status-count'].textContent, '12/50');
    assert.equal(el['pe-status-count'].attrs['aria-live'], undefined, 'quiet below the limit');
    assert.equal(el['pe-save'].disabled, true, 'nothing changed yet');
    assert.equal(el['pe-rename'].hidden, true);

    el['pe-status'].type('Out foraging ');
    assert.equal(el['pe-save'].disabled, true, 'spaces alone change nothing');
    el['pe-status'].type('Asleep');
    assert.equal(el['pe-save'].disabled, false);
    assert.equal(el['pe-rename'].hidden, true, 'no rename, no notice');
    el['pe-status'].type('Out foraging');
    assert.equal(el['pe-save'].disabled, true, 'back as it was');

    el['pe-status'].type('é'.repeat(30));
    assert.equal(el['pe-status'].value, 'é'.repeat(25), 'trimmed to 50 bytes');
    assert.equal(el['pe-status-count'].textContent, '50/50');
    assert.equal(el['pe-status-count'].attrs['aria-live'], 'polite', 'announced at the limit');

    // Desktop's Edit profile opens at Name; a phone leaves focus to the tap.
    assert.equal((await openEditor({}, null)).sheet.opts.focus, undefined);
    assert.equal((await openEditor({ compact: true }, 'name')).sheet.opts.focus, undefined);
});

test('a new name shows the rename notice; an empty one says Enter a name.', async () => {
    const h = await openEditor({}, 'name');
    const { el } = h.sheet;
    el['pe-name'].type('Sam');
    assert.equal(el['pe-rename'].hidden, false);
    assert.equal(el['pe-rename'].body.textContent, 'Ratspeak announces the new name and stops using “Rat <One>” everywhere it was shared, including channel nicknames and saved hubs that still use it. Names you set for a single hub stay.');
    el['pe-name'].type('   ');
    assert.equal(el['pe-rename'].hidden, true);
    assert.equal(el['pe-save'].disabled, false);
    el['pe-save'].click();
    assert.equal(el['pe-name-error'].hidden, false);
    assert.equal(el['pe-name-error'].textContent, 'Enter a name.');
    assert.equal(el['pe-name'].attrs['aria-invalid'], 'true');
    assert.deepEqual(h.calls.invoke.slice(1), [], 'nothing is sent');
    el['pe-name'].type('Sam');
    assert.equal(el['pe-name-error'].hidden, true, 'the error goes with a name');
});

test('Save sends what changed in one set_profile, then shows it and says it announced', async () => {
    const h = await openEditor({}, 'name');
    const { el } = h.sheet;
    el['pe-name'].type('Sam');
    el['pe-status'].type('Asleep');
    el['pe-name'].key('Enter');
    assert.equal(el['pe-save'].attrs['aria-busy'], 'true');
    assert.match(el['pe-save'].innerHTML, /Saving…$/);
    assert.equal(h.sheet.opts.canClose(), false, 'it stays while saving');
    await flush();
    assert.equal(JSON.stringify(h.calls.invoke.slice(1)), JSON.stringify([['set_profile', { displayName: 'Sam', status: 'Asleep' }]]),
        'one save, one announce');
    assert.deepEqual(h.sheet.closed, [true]);
    assert.deepEqual(h.calls.toasts, [['Profile saved and announced', 'toast-success']]);
    assert(h.split.innerHTML.includes('aria-label="Edit name">Sam</button>') && h.split.innerHTML.includes('“Asleep”'));
    assert.deepEqual(h.calls.header.at(-1), [ACTIVE.lxmf_hash, 'Sam', 'Asleep'], 'the shell follows');

    // A status alone sends the status alone.
    const s = await openEditor({}, 'status');
    s.sheet.el['pe-status'].type('');
    s.sheet.el['pe-save'].click();
    await flush();
    assert.equal(JSON.stringify(s.calls.invoke.slice(1)), JSON.stringify([['set_profile', { status: '' }]]), 'a field left out is unchanged');
    assert(s.split.innerHTML.includes('aria-label="Edit status">No status</button>'));

    // A host that had nothing to announce says only that it saved.
    const q = await openEditor({ announced: false }, 'name');
    q.sheet.el['pe-name'].type('Sam');
    q.sheet.el['pe-save'].click();
    await flush();
    assert.deepEqual(q.calls.toasts, [['Profile saved', 'toast-success']]);
});

test('a refused save keeps the sheet open with the host’s words', async () => {
    const h = await openEditor({ refuse: 'display_name too long' }, 'name');
    const { el } = h.sheet;
    el['pe-name'].type('Sam');
    el['pe-save'].click();
    await flush();
    assert.deepEqual(h.sheet.closed, []);
    assert.equal(el['pe-error'].hidden, false);
    assert.equal(el['pe-error'].textContent, 'display_name too long');
    assert.equal(el['pe-save'].textContent, 'Save');
    assert.equal(el['pe-save'].disabled, false, 'it can be tried again');
    assert.deepEqual(h.calls.toasts, []);
});

test('an identity switched in Ratspeak Core is followed, not offered', async () => {
    const h = loadIdentityModule();
    h.context.lxmfContacts = [{ hash: 'old' }];
    h.listeners.identity_switching({ hash: ACTIVE.hash, generation: '2' });
    assert.equal(h.context.lxmfContacts.length, 0, 'the previous identity\'s contacts are dropped');
    h.listeners.identity_switched({ hash: ACTIVE.hash, lxmf_hash: ACTIVE.lxmf_hash, display_name: 'Rat', status: '' });
    await flush();
    assert.equal(h.context.activeIdentityHash, ACTIVE.hash);
    assert(h.calls.invoke.some(([command]) => command === 'api_list_identities'));
    assert.deepEqual(h.calls.toasts, [['Identity switched', 'toast-success']]);
    assert(h.calls.invoke.every(([command]) => command === 'api_list_identities'));
});

test('a switch leaves the previous identity\'s open conversation, game or room for its list', async () => {
    for (const replace of [
        h => h.listeners.identity_switched({ hash: ACTIVE.hash, lxmf_hash: ACTIVE.lxmf_hash, display_name: 'Rat', status: '' }),
        h => h.context._rsIdentityReplacedUnseen()
    ]) {
        const h = loadIdentityModule();
        const stack = [{ viewId: 'message' }, { viewId: 'chat-detail' }];
        const popped = [];
        h.context.RS.viewStack = {
            top: () => stack[stack.length - 1],
            pop: () => popped.push(stack.pop().viewId)
        };
        replace(h);
        await flush();
        assert.deepEqual(popped, ['chat-detail'], 'no conversation screen is left open on nobody');
        assert.deepEqual(stack, [{ viewId: 'message' }]);
        for (const viewId of ['game-detail', 'channel-detail']) {
            stack.push({ viewId });
            replace(h);
            assert.equal(popped.at(-1), viewId);
            assert.equal(stack.length, 1);
        }
    }
});

test('the unlock prompt only unlocks and hands recovery to Ratspeak Core', async () => {
    const h = loadIdentityModule({ unlock: [{ ok: false, locked: true }, { ok: true }] });
    const input = h.fake('hw-unlock-pin', { value: '', focus() {} });
    const button = h.fake('hw-unlock-btn', { disabled: true, textContent: 'Unlock' });
    const error = h.fake('hw-unlock-error', { textContent: '', style: {} });

    h.listeners.hardware_locked({ kind: 'hardware' });
    const overlay = h.appended();
    assert(overlay, 'the prompt is shown');
    assert(overlay.innerHTML.includes('Unlock your hardware key'));
    assert(/<button class="hw-unlock-cancel" type="button" data-open-network-app>Open Ratspeak Core<\/button>/
        .test(overlay.innerHTML));
    assert(!/Reset|Remove|Switch|Use another/i.test(overlay.innerHTML.replace(/Reset it in Ratspeak Core/, '')));

    input.value = '123456';
    h.context._hwDoUnlock();
    await flush();
    assert.equal(JSON.stringify(h.calls.invoke), JSON.stringify([['unlock_identity', { secret: '123456' }]]));
    assert.equal(error.textContent, 'This key is locked after too many wrong PINs. Reset it in Ratspeak Core.');
    assert.equal(button.disabled, true);

    input.value = '654321';
    h.context._hwDoUnlock();
    await flush();
    assert.equal(h.calls.reloads, 1, 'a successful unlock re-bootstraps the app');
    assert(h.calls.invoke.every(([command]) => command === 'unlock_identity'));

    let shown = 0;
    h.context.RS.appLock = { show() { shown++; } };
    h.listeners.hardware_locked({ kind: 'passcode' });
    assert.equal(shown, 1, 'a passcode has its own screen');
    assert(/^function showHwUnlock\(kind\)/m.test(identitySource));
    assert(eventsSource.includes('showHwUnlock(data.hw_locked_kind);'), 'boot passes the lock kind only');
});

test('markup: Profile in the sidebar and Settings, its page drawn by identity.js', () => {
    const start = indexSource.indexOf('<div class="view" id="view-identity">');
    const end = indexSource.indexOf('<div class="view" id="view-settings">', start);
    assert(start >= 0 && end > start);
    const view = indexSource.slice(start, end);
    assert(view.includes('<div class="ui-split people-split" id="identity-split"></div>'), 'one page, no list or Manage');
    assert(!/data-open-network-app|<input|<textarea|contenteditable/i.test(view));
    assert(indexSource.includes('<a class="ui-nav-item" data-view="identity" href="#identity"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg><span class="lbl">Profile</span>'),
        'the sidebar says Profile, with the person glyph');
    assert(/id="settings-open-identity"><span class="ui-prop-text"><span class="ui-prop-label">Profile<\/span><span class="ui-prop-desc">Your name, status, address, and contact card\.<\/span>/.test(indexSource),
        '§15.1-10: a sentence, as the rows beside it are');
    assert(read('static/js/nav.js').includes("'profile': 'identity'"), '#profile reaches it');

    for (const id of ['identity-add-btn', 'identity-import-btn', 'identity-hardware-btn', 'identity-active-card',
        'identity-modal', 'identity-file-input', 'hw-modal', 'view-setup', 'setup-display-name',
        'settings-manage-identities-btn', 'settings-view-recovery-phrase-btn', 'settings-backup-identity-btn',
        'settings-identity-status-desc', 'panel-settings-identity', 'settings-factory-reset',
        'settings-developer-mode-toggle', 'settings-channel-hosting-toggle', 'transport-mode-seg',
        'identity-list', 'identity-pane', 'settings-privacy-network']) {
        assert(!indexSource.includes('id="' + id + '"'), id + ' must be gone');
    }
    assert(!/profile-status-(editor|input)/.test(indexSource + settingsSource), 'no status editor in Settings');
    assert(/id="settings-storage-network" data-network-route="settings" data-network-arg="storage"/.test(indexSource),
        'Reset Ratspeak and the caches open Ratspeak Core');
});

(async () => {
    let failures = 0;
    for (const { name, fn } of tests) {
        try {
            await fn();
            console.log('  ok  ' + name);
        } catch (error) {
            failures++;
            console.error('FAIL  ' + name);
            console.error(error && error.stack ? error.stack : error);
        }
    }
    if (failures) {
        console.error(failures + ' failure(s)');
        process.exit(1);
    }
    console.log('all ' + tests.length + ' Profile and identity checks passed');
})();
