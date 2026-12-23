#!/usr/bin/env node
// The phone's top inset names the surface beneath it on .app-layout: the open detail's panel,
// else a split's pane, else the page. Driven by nav.js, not :has(), which iOS 27 WebKit left stale.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const navSource = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'nav.js'), 'utf8');
function functionSource(name) {
    const start = navSource.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = navSource.indexOf('{', start); i < navSource.length; i++) {
        if (navSource[i] === '{') depth++;
        if (navSource[i] === '}' && --depth === 0) return navSource.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}

const views = {
    split: { has: { '.ui-split > .ui-pane': true } },
    detail: { has: { '.ui-split > .ui-pane': true, '.ui-split > .ui-detail.is-open': true } },
    channels: { has: { '.channels-layout > .ui-pane': true } },
    room: { has: { '.channels-layout > .ui-pane': true, '.channels-layout.view-channel-detail': true } },
    plain: { has: {} }
};
let active = views.split;
const view = name => ({ querySelector: sel => (sel.split(', ').some(part => views[name].has[part]) ? {} : null) });
const main = { querySelector: sel => (sel === '.view.active' ? (active ? view(Object.keys(views).find(k => views[k] === active)) : null) : null) };
const layout = { dataset: {} };
let observed = null;
let frames = [];
const context = {
    document: { querySelector: sel => (sel === '.app-layout' ? layout : sel === '.main-content' ? main : null) },
    MutationObserver: function(callback) { this.observe = (target, options) => { observed = { target, options, callback }; }; },
    window: { requestAnimationFrame: fn => frames.push(fn) },
    setTimeout: fn => frames.push(fn)
};
vm.createContext(context);
vm.runInContext(functionSource('initTopInsetSurface'), context);
vm.runInContext('initTopInsetSurface()', context);

assert.equal(layout.dataset.topSurface, 'workspace', 'a split view starts on its pane');
assert.equal(observed.target, main);
assert.deepEqual(JSON.parse(JSON.stringify(observed.options)), { subtree: true, attributes: true, attributeFilter: ['class'] });

const change = next => { active = next; observed.callback(); observed.callback(); assert.equal(frames.length, 1, 'one update per frame'); frames.shift()(); };
change(views.plain);
assert.equal(layout.dataset.topSurface, 'page', 'a view without a split shows the page beneath');
change(views.detail);
assert.equal(layout.dataset.topSurface, 'panel', 'an open detail takes the inset');
change(views.split);
assert.equal(layout.dataset.topSurface, 'workspace', 'closing it gives the inset back to the pane');
change(views.channels);
assert.equal(layout.dataset.topSurface, 'workspace', 'Channels sits on the same pane as Messages');
change(views.room);
assert.equal(layout.dataset.topSurface, 'panel', 'and a room on the same panel as a chat');
change(null);
assert.equal(layout.dataset.topSurface, 'page', 'no active view falls back to the page');

assert(/initTopInsetSurface\(\);\s*\n\s*switchView\(initialView\);/.test(navSource), 'named before the first view shows');
console.log('Top inset tests passed');
