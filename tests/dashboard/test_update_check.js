#!/usr/bin/env node
// Check for updates reads Ratspeak's GitHub releases, and About's row says the result.
// The same check reads Ratspeak Core's own releases, and About says when it has an update.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'settings.js'),
    'utf8'
);

function functionSource(name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated ' + name);
}

function varSource(name) {
    const match = source.match(new RegExp('^var ' + name + ' = .*;$', 'm'));
    assert(match, name + ' must exist');
    return match[0];
}

function element(id) {
    return { id, hidden: true, textContent: '' };
}

const OWN_URL = 'https://api.github.com/repos/ratspeak/Ratspeak/releases/latest';
const CORE_URL = 'https://api.github.com/repos/ratspeak/ratspeak-core/releases/latest';

// `network` is Ratspeak Core's latest release as GitHub returns it, or an Error.
function load(release, { network = { tag_name: 'v1.0.0' }, host = '1.0.0' } = {}) {
    const seen = { fetched: [], states: [], recorded: [], stored: {} };
    const elements = { 'settings-network-update': element('settings-network-update'), 'settings-network-update-text': element('settings-network-update-text') };
    const context = {
        setTimeout,
        clearTimeout,
        AbortController,
        _settingsVersionValue: '1.0.0',
        _settingsUpdateCheckInFlight: false,
        _settingsUpdateState: 'idle',
        _settingsUpdateRelease: null,
        _settingsUpdateReason: '',
        _settingsLastChecked: 0,
        _settingsHostVersion: host,
        _settingsNetworkRelease: null,
        renderSettingsUpdateRow() { seen.states.push(context._settingsUpdateState); },
        fetch(url) {
            seen.fetched.push(url);
            const data = url === CORE_URL ? network : release;
            if (data instanceof Error) return Promise.reject(data);
            // Ratspeak's notes may still name a Ratspeak Core; only Core's own releases count.
            const body = url === CORE_URL ? '- Fixes' : '## ' + release + '\n\nWith Ratspeak Core 9.9.9.\n';
            return Promise.resolve({ ok: true, json: () => Promise.resolve(typeof data === 'string' ? { tag_name: data, body } : { ...data, body }) });
        },
        document: { getElementById: id => elements[id] || null, querySelectorAll: () => [], querySelector: () => null },
        localStorage: { getItem: key => seen.stored[key] || null, setItem: (key, value) => { seen.stored[key] = value; } },
        RS: { invoke(name, args) { seen.recorded.push([name, args && args.key]); return Promise.resolve(); } },
        window: { RS: { diag() {} } }
    };
    vm.runInNewContext([
        varSource('RATSPEAK_RELEASE_LATEST_URL'),
        varSource('RATSPEAK_RELEASES_URL'),
        varSource('RATSPEAK_CORE_RELEASE_LATEST_URL'),
        varSource('RATSPEAK_CORE_TAG_RE'),
        varSource('SETTINGS_UPDATE_CHECKED_KEY'),
        functionSource('_settingsNormalizeVersion'),
        functionSource('_settingsVersionParts'),
        functionSource('_settingsVersionSuffixRank'),
        functionSource('_settingsComparePrerelease'),
        functionSource('_settingsCompareVersions'),
        functionSource('_settingsUpdateError'),
        functionSource('_settingsFocusUpdateButton'),
        functionSource('_settingsLatestRelease'),
        functionSource('_settingsUpdateFailureReason'),
        functionSource('_settingsSetUpdateState'),
        functionSource('_settingsRecordUpdateCheck'),
        functionSource('_settingsCheckNetworkUpdate'),
        functionSource('renderSettingsNetworkUpdate'),
        functionSource('checkRatspeakUpdate')
    ].join('\n'), context, { filename: 'settings.js' });
    const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    return { check: () => context.checkRatspeakUpdate('1.0.0').then(settle), seen, context, elements };
}

// Version order: a pre-release sorts below its release, identifiers numerically where they are
// numbers, and the legacy letter suffix (no hyphen) still sorts above its release.
{
    const ctx = {};
    vm.runInNewContext(['_settingsNormalizeVersion', '_settingsVersionParts', '_settingsVersionSuffixRank',
        '_settingsComparePrerelease', '_settingsCompareVersions'].map(functionSource).join('\n'), ctx);
    const ascending = [
        ['1.0.34', '1.0.34a'], ['1.0.34a', '1.0.34b'], ['1.0.34z', '1.0.35'],
        ['1.0.1-beta', '1.0.1'], ['1.0.0', '1.0.1-beta'],
        ['2.0.0-rc.1', '2.0.0'], ['2.0.0-rc1', '2.0.0-rc2'], ['2.0.0-rc2', '2.0.0'],
        ['2.0.0-rc.2', '2.0.0-rc.10'], ['2.0.0-rc2', '2.0.0-rc10'],
        ['1.0.0-alpha', '1.0.0-alpha.1'], ['1.0.0-alpha.1', '1.0.0-alpha.beta'], ['1.0.0-alpha.beta', '1.0.0-beta'],
        ['1.0.0-beta', '1.0.0-beta.2'], ['1.0.0-beta.2', '1.0.0-beta.11'], ['1.0.0-beta.11', '1.0.0-rc.1'],
        ['1.0.0-1', '1.0.0-alpha'], ['1.9.9', '2.0.0-rc.1']
    ];
    for (const [low, high] of ascending) {
        assert.equal(ctx._settingsCompareVersions(low, high), -1, low + ' < ' + high);
        assert.equal(ctx._settingsCompareVersions(high, low), 1, high + ' > ' + low);
    }
    for (const [a, b] of [['2.0.0', 'v2.0.0'], ['1.0.34a', 'Ratspeak 1.0.34a'], ['2.0.0-rc.1', 'v2.0.0-rc.1+build.5'], ['2.0', '2.0.0']]) {
        assert.equal(ctx._settingsCompareVersions(a, b), 0, a + ' == ' + b);
    }
}

(async () => {
    let h = load('v1.0.0');
    await h.check();
    assert.deepEqual(h.seen.fetched.slice().sort(), [OWN_URL, CORE_URL].sort(), 'each app\'s own releases, after one confirm');
    assert.deepEqual(h.seen.states, ['checking', 'current'], 'the row says it is up to date in place');
    assert.deepEqual(h.seen.recorded, [], 'the host\'s shared setting is never written');
    assert.ok(Number(h.seen.stored.ratspeak_update_last_checked) > 0, 'the check is recorded for this app');
    assert.ok(!('ratspeak_core_update_last_checked' in h.seen.stored), 'Ratspeak Core keeps its own');
    assert(!source.includes("'update_last_checked'") && !source.includes('.update_last_checked'), 'nothing reads or writes the host\'s shared key');

    h = load('v1.2.0');
    await h.check();
    assert.deepEqual(h.seen.states, ['checking', 'update']);
    assert.equal(h.context._settingsUpdateRelease.version, '1.2.0');
    assert.equal(h.elements['settings-network-update'].hidden, true, 'Ratspeak Core is current: no notice');

    // A newer Ratspeak Core: About says so, beside Ratspeak's own result.
    h = load('v1.0.0', { network: { tag_name: 'v1.1.0' }, host: '1.0.0' });
    await h.check();
    assert.deepEqual(h.seen.states, ['checking', 'current']);
    assert.equal(h.elements['settings-network-update'].hidden, false);
    assert.equal(h.elements['settings-network-update-text'].textContent, 'Ratspeak Core 1.1.0 is available. You have 1.0.0.');
    // Once it restarts into that version, the notice goes.
    h.context._settingsHostVersion = '1.1.0';
    h.context.renderSettingsNetworkUpdate();
    assert.equal(h.elements['settings-network-update'].hidden, true);

    // Its check failing, a release not tagged v<version>, or no host version to compare, leaves
    // Ratspeak's result alone and shows no notice.
    for (const options of [
        { network: new Error('offline') },
        { network: { tag_name: '9.0.0' } },
        { network: { tag_name: 'ratspeak-core-v9.0.0' } },
        { network: { name: 'v9.0.0' } },
        { network: { tag_name: 'v9.0.0' }, host: '' }
    ]) {
        h = load('v1.2.0', options);
        await h.check();
        assert.deepEqual(h.seen.states, ['checking', 'update']);
        assert.equal(h.elements['settings-network-update'].hidden, true, JSON.stringify(options));
    }
    h = load('v1.0.0', { host: '' });
    await h.check();
    assert.deepEqual(h.seen.fetched, [OWN_URL], 'no host version, nothing to compare');

    // Ratspeak's own check failing still says what Ratspeak Core has.
    h = load(new Error('offline'), { network: { tag_name: 'v1.1.0' } });
    await h.check();
    assert.deepEqual(h.seen.states, ['checking', 'failed']);
    assert.equal(h.elements['settings-network-update'].hidden, false);
    assert(!/RATSPEAK_CORE_IN_NOTES|Ratspeak Core v\?\(/.test(source), 'Ratspeak\'s notes are never read for Ratspeak Core');

    // The notice opens Ratspeak Core at its About, where it updates itself.
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'index.html'), 'utf8');
    assert(/id="settings-network-update-open" data-network-route="settings" data-network-arg="about"><svg[^>]*>.*?<\/svg>Open Ratspeak Core<\/button>/.test(html));

    // iPhone and iPad update from the App Store: no row, no check, no download link (App Review 2.4.5, 2.5.2).
    for (const ios of [true, false]) {
        const group = { hidden: false };
        const row = { closest: () => group };
        const rowElements = { 'settings-update-label': { textContent: '' }, 'settings-update-btn': { className: '', removeAttribute() {}, setAttribute() {} }, 'settings-update-row': row };
        const asked = [];
        const ctx = {
            isIOS: () => ios,
            _settingsUpdateState: 'idle', _settingsUpdateCheckInFlight: false, _settingsUpdateReason: '', _settingsLastChecked: 0,
            _settingsLastCheckedText: () => 'Last checked: never',
            rsConfirm: options => { asked.push(options.title); return Promise.resolve(false); },
            document: { getElementById: id => rowElements[id] || null }
        };
        vm.runInNewContext([
            functionSource('_settingsUpdatesOffered'),
            functionSource('renderSettingsUpdateRow'),
            functionSource('promptRatspeakUpdateCheck')
        ].join('\n'), ctx);
        ctx.renderSettingsUpdateRow();
        ctx.promptRatspeakUpdateCheck('1.0.0');
        assert.equal(group.hidden, ios, 'the update row shows everywhere but iOS');
        assert.deepEqual(asked, ios ? [] : ['Check for updates?']);
    }
    assert(!/testflight|TestFlight/.test(source), 'no TestFlight link or copy in Settings');
    const gate = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'host_state.js'), 'utf8');
    assert(gate.includes("var ownLink = window.__RATSPEAK_IOS__ !== true && !!(spec.update || spec.download);"), 'the gate links to no Ratspeak download on iOS');

    console.log('Update check tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
