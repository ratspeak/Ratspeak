#!/usr/bin/env node
// Settings › Privacy and blocking opens with Announces: Auto-announce and
// Announce Ratspeak features are set here. Settings › Network is the network's
// status, inline, and one row to Ratspeak Core. Every row that opens
// Ratspeak Core ends in the external glyph, never a chevron.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const read = file => fs.readFileSync(path.join(dashboard, file), 'utf8');
const settings = read('static/js/settings.js');
const index = read('index.html');

function functionSource(name) {
    const start = settings.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = settings.indexOf('{', start); i < settings.length; i++) {
        if (settings[i] === '{') depth++;
        if (settings[i] === '}' && --depth === 0) return settings.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}
function blockSource(start) {
    const at = settings.indexOf(start);
    assert.notEqual(at, -1, start);
    return settings.slice(at, settings.indexOf('};', at) + 2);
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const panel = name => {
    const start = index.indexOf('<div class="settings-panel" id="panel-settings-' + name + '"');
    assert.notEqual(start, -1, name);
    return index.slice(start, index.indexOf('<div class="settings-panel"', start + 10));
};
const EXTERNAL = '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
const CHEVRON = '<polyline points="9 18 15 12 9 6"/>';

function control(attrs) {
    return {
        attrs: Object.assign({}, attrs), listeners: {}, checked: true, textContent: '',
        v: { textContent: '' },
        querySelector(selector) { return selector === '.v' ? this.v : null; },
        getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
        setAttribute(name, value) { this.attrs[name] = String(value); },
        addEventListener(type, fn) { this.listeners[type] = fn; }
    };
}

function load({ refuse = false, prompt = null } = {}) {
    const seen = { invoked: [], menus: [], prompts: [], toasts: [] };
    const select = control({ 'data-value': '3600', 'aria-label': 'Auto-announce: 1 hour', 'data-label': 'Auto-announce' });
    select.v.textContent = '1 hour';
    const usage = control({});
    const els = { 'auto-announce-select': select, 'announce-ratspeak-usage-toggle': usage };
    const context = {
        document: { getElementById: id => els[id] || null },
        showToast: (...args) => seen.toasts.push(args),
        rsPrompt: opts => { seen.prompts.push(opts); return Promise.resolve(prompt); },
        RS: {
            kit: { menu: (trigger, opts) => { seen.menus.push(opts); return {}; } },
            invoke(name, args) {
                seen.invoked.push([name, args]);
                if (refuse) return Promise.reject(new Error('host said no'));
                return Promise.resolve(name === 'set_announce_ratspeak_usage' ? { enabled: args.enabled } : {});
            }
        }
    };
    vm.runInNewContext([
        blockSource('var _announceLabels = {'),
        ...['_announceLabel', '_settingsSetSelectValue', '_settingsOpenSelect', 'settingsPickAutoAnnounce', 'initAnnounceSettings'].map(functionSource)
    ].join('\n'), context);
    context.initAnnounceSettings();
    return { context, seen, select, usage };
}

(async () => {
    // Announces come first in Privacy and blocking; the pointer to Ratspeak Core is gone.
    const privacy = panel('privacy');
    assert(privacy.indexOf('<h3 class="ui-section-title">Announces</h3>') < privacy.indexOf('<h3 class="ui-section-title">Blocking</h3>'));
    assert(privacy.includes('<span class="ui-prop-label" id="auto-announce-select-label">Auto-announce</span><span class="ui-prop-desc" id="auto-announce-select-desc">Tells the network you’re here, so people can find you.</span>'));
    assert(/<button type="button" class="ui-select ui-select--inline" id="auto-announce-select" aria-haspopup="menu" aria-expanded="false" aria-label="Auto-announce: 1 hour"[^>]*><span class="v">1 hour<\/span>/.test(privacy));
    assert(privacy.includes('<span class="ui-prop-label" id="announce-ratspeak-usage-toggle-label">Announce Ratspeak features</span><span class="ui-prop-desc" id="announce-ratspeak-usage-toggle-desc">Tells others you can play games and take calls.</span>'));
    assert(privacy.includes('<label class="ui-switch"><input type="checkbox" role="switch" id="announce-ratspeak-usage-toggle"'));
    assert(privacy.includes('</div><p class="ui-group-foot">Your name and status go out with every announce.</p><h3 class="ui-section-title">Blocking</h3>'));
    assert(!privacy.includes('Announces and Activity') && !privacy.includes('data-network-route'));
    assert(index.includes('<span class="lbl">Privacy and blocking<small>Announces, blocking, and links</small></span>'));
    assert(index.includes('data-settings-panel="panel-settings-network" data-settings-title="Network"><span class="lbl">Network<small>Connections and Ratspeak Core</small></span>'));
    assert(!index.includes('data-settings-desc'), 'a section title needs no description');

    // The menu: presets, then Custom… with its range.
    let h = load();
    h.select.listeners.click();
    const menu = h.seen.menus[0];
    assert.equal(menu.title, 'Auto-announce');
    assert.deepEqual(JSON.parse(JSON.stringify(menu.items.map(i => i.separator ? '—' : [i.label, i.hint || '', i.checked]))), [
        ['Never', 'Announce only when you choose.', false], ['15 minutes', '', false], ['30 minutes', '', false],
        ['1 hour', '', true], '—', ['Custom…', 'Between 1 and 48 hours.', false]
    ]);
    await menu.items[1].onSelect();
    await settle();
    assert.equal(JSON.stringify(h.seen.invoked), JSON.stringify([['set_auto_announce', { interval: 900 }]]));
    assert.equal(h.select.v.textContent, '15 minutes');
    assert.equal(h.select.attrs['aria-label'], 'Auto-announce: 15 minutes');

    // Custom asks for hours, from 1 to 48.
    for (const [typed, secs, label] of [['3', 10800, '3 hours'], ['99', 172800, '48 hours'], ['0', 3600, null]]) {
        h = load({ prompt: typed });
        h.select.listeners.click();
        await h.seen.menus[0].items[5].onSelect();
        await settle();
        assert.deepEqual(JSON.parse(JSON.stringify(h.seen.prompts[0])), {
            title: 'Custom interval', message: 'Hours between announces, from 1 to 48.', placeholder: 'e.g. 2', confirmText: 'Set'
        });
        if (label) {
            assert.equal(JSON.stringify(h.seen.invoked), JSON.stringify([['set_auto_announce', { interval: secs }]]));
            assert.equal(h.select.v.textContent, label);
        } else {
            assert.deepEqual(h.seen.invoked, [], 'one hour, as it was: nothing to send');
        }
    }
    h = load({ prompt: null });
    h.select.listeners.click();
    await h.seen.menus[0].items[5].onSelect();
    assert.deepEqual(h.seen.invoked, [], 'cancelled');

    // A custom interval is shown as one, and a refusal puts the old one back.
    h = load({ refuse: true });
    h.select.attrs['data-value'] = '7200';
    h.select.listeners.click();
    assert.equal(h.seen.menus[0].items[5].label, 'Custom: 2 hours');
    assert.equal(h.seen.menus[0].items[5].checked, true);
    await h.seen.menus[0].items[0].onSelect();
    await settle();
    assert.equal(JSON.stringify(h.seen.invoked), JSON.stringify([['set_auto_announce', { interval: 0 }]]));
    assert.equal(h.select.v.textContent, '2 hours');
    assert.deepEqual(h.seen.toasts[0], ['host said no', 'toast-error', 5000]);

    // Announce Ratspeak features.
    h = load();
    h.usage.checked = false;
    h.usage.listeners.change();
    await settle();
    assert.equal(JSON.stringify(h.seen.invoked), JSON.stringify([['set_announce_ratspeak_usage', { enabled: false }]]));
    h = load({ refuse: true });
    h.usage.checked = false;
    h.usage.listeners.change();
    await settle();
    assert.equal(h.usage.checked, true, 'a refusal turns it back');
    assert(settings.includes("if (usageToggle && data.announce_ratspeak_usage !== undefined) usageToggle.checked = !!data.announce_ratspeak_usage;"));
    assert(settings.includes("_settingsSetSelectValue(announce, _announceLabel(secs), secs);"), 'the host’s value shows');

    // Network: the status component, inline, then the pointer row.
    const network = panel('network');
    assert.equal(network, '<div class="settings-panel" id="panel-settings-network" role="region" aria-label="Network"><div class="ui-group" id="settings-net-status">' +
        '<button type="button" class="ui-prop" id="settings-network-open" data-network-route="settings" data-network-arg="network"><span class="ui-prop-text"><span class="ui-prop-label">Network settings are in Ratspeak Core</span></span><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + EXTERNAL + '</button></div></div>');

    function loadNet({ store = true, subscribe = false } = {}) {
        const seen = { renders: [], updates: [], binds: [], invoked: [], listened: {}, opened: [], announced: 0, subscribed: 0, timers: [] };
        let html = '';
        const group = {
            querySelector: selector => (selector === '.ui-netstatus' && html ? {} : null),
            insertAdjacentHTML(where, markup) { seen.where = where; html = markup + html; },
            addEventListener() {}
        };
        const model = () => ({ key: 'online', ways: [{ kind: 'tcp' }, { kind: 'ble' }] });
        const context = {
            document: { getElementById: id => (id === 'settings-net-status' ? group : null) },
            isViewActive: () => true,
            setTimeout: fn => seen.timers.push(fn),
            tryTriggerAnnounce: () => { seen.announced++; },
            settingsOpenNetwork: (route, arg) => seen.opened.push([route, arg]),
            RS: {
                kit: { netStatus: {
                    model: () => ({ key: 'netoff', ways: [] }),
                    render: (m, opts) => { seen.renders.push([m.key, opts.form]); return '<div class="ui-netstatus">'; },
                    update: (root, m, opts) => seen.updates.push([m.key, opts.form, m.ways.filter(w => w.busy).map(w => w.kind)]),
                    bind: (root, opts) => seen.binds.push(opts)
                } },
                openNetworkApp: () => seen.opened.push(['app', null]),
                invoke: name => { seen.invoked.push(name); return Promise.resolve(); },
                listen: (name, fn) => { seen.listened[name] = fn; return Promise.resolve(); }
            }
        };
        if (store) context.RS.netStatusModel = model;
        if (subscribe) context.RS.onNetStatus = () => { seen.subscribed++; };
        vm.runInNewContext(blockSource('var _settingsNet = {') + '\n' +
            ['_settingsNetModel', '_settingsNetListen', 'renderSettingsNetStatus'].map(functionSource).join('\n'), context);
        return { context, seen };
    }
    let n = loadNet();
    n.context.renderSettingsNetStatus();
    assert.deepEqual(n.seen.renders, [['online', 'inline']], 'the shell’s model, in the inline form');
    assert.equal(n.seen.where, 'afterbegin', 'above the pointer row');
    assert.equal(n.seen.binds.length, 1);
    assert.deepEqual(n.seen.invoked, [], 'it reads nothing itself');
    // A status event repaints once the store has it.
    n.seen.listened.network_status({});
    assert.equal(n.seen.timers.length, 1);
    n.seen.timers[0]();
    assert.deepEqual(JSON.parse(JSON.stringify(n.seen.updates)), [['online', 'inline', []]], 'then updated in place');
    // Its own toggles mark their way busy until they land.
    n.seen.binds[0].busy('ble', true);
    n.seen.binds[0].busy('ble', false);
    assert.deepEqual(JSON.parse(JSON.stringify(n.seen.updates.slice(1).map(u => u[2]))), [['ble'], []]);
    n.seen.binds[0].open('connections', null);
    n.seen.binds[0].open('app', null);
    n.seen.binds[0].announce();
    assert.deepEqual(n.seen.opened, [['connections', null], ['app', null]]);
    assert.equal(n.seen.announced, 1, 'Announce is the app’s one announce');
    n = loadNet({ subscribe: true });
    n.context.renderSettingsNetStatus();
    assert.equal(n.seen.subscribed, 1, 'a store that publishes is followed directly');
    assert.deepEqual(Object.keys(n.seen.listened), []);
    // No store yet, or no status yet: nothing is drawn.
    n = loadNet({ store: false });
    n.context.renderSettingsNetStatus();
    assert.deepEqual(n.seen.renders, []);
    assert.deepEqual(n.seen.invoked, []);

    // Every row that opens Ratspeak Core ends in the external glyph.
    const crossings = [...index.matchAll(/<button type="button" class="ui-prop"[^>]*data-network-route="[^"]+"[^>]*>[\s\S]*?<\/button>/g)].map(m => m[0]);
    assert(crossings.length >= 3);
    for (const row of crossings) {
        assert(row.endsWith('<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + EXTERNAL + '</button>'), row.slice(0, 120));
        assert(!row.includes(CHEVRON), row.slice(0, 120));
    }
    assert(read('static/js/propagation.js').includes("RS.kit.icon('external') : '') + '</button></div>';"), 'Host an Offline Inbox');
    assert(read('static/js/identity.js').includes("Identities, PIN, and recovery phrase in Ratspeak Core</span></span>' + RS.kit.icon('external')"));
    for (const gone of ['settings-network-announce', 'settings-network-relay', 'settings-network-discover', 'settings-network-more', 'settings-network-developer']) {
        assert(!index.includes('id="' + gone + '"'), gone);
    }
    assert(!settings.includes('loadSettingsNetworkSummary'), 'no read-only network summary');
    // A settings page does not describe itself; its title does.
    assert(index.includes('<header class="settings-head is-bare" id="settings-head">') && !index.includes('settings-detail-desc'));
    assert(!settings.includes('settingsDesc'), 'no code for page descriptions');
    assert(!index.includes('data-settings-desc='), 'no page intro lines');
    assert(!index.includes('How Ratspeak sends, and what it accepts.'));
    console.log('announces and network settings: ok');
})().catch(error => { console.error(error); process.exit(1); });
