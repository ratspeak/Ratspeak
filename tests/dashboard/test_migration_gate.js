#!/usr/bin/env node
// The network data move: Ratspeak shows its progress over the host gate, and a
// stopped move hands off to Ratspeak Core, which alone may retry or skip it.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const source = fs.readFileSync(path.join(dashboard, 'static/js/migration.js'), 'utf8');
const css = fs.readFileSync(path.join(dashboard, 'static/css/14-messenger.css'), 'utf8');

const context = {
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    document: { querySelector: selector => (selector === '#host-gate .solo-mark' ? { outerHTML: '<span class="solo-mark"></span>' } : null) },
    Intl,
    RS: {}
};
vm.runInNewContext(source.slice(0, source.indexOf('\n(function() {')), context, { filename: 'migration.js' });

const running = context.migrationModel({ state: 'running', phase: 'peers', done: 10, total: 40, fraction: 0.4, elapsed_ms: 2000 }, 0);
assert.equal(running.title, 'Finishing the update');
assert.match(running.lead, /^Ratspeak Core is moving its network data/);
assert.equal(running.pct, 40);

const failed = context.migrationModel({ state: 'failed', phase: 'keys', error: { code: 'no_permission', can_skip: true } }, 0.2);
assert.equal(failed.fraction, 0.2, 'the bar never moves back');
assert.match(failed.lead, /Ratspeak Core can’t save to its data folder\./);
assert.match(failed.lead, /Open Ratspeak Core to try again\.$/);

const markup = context._migrationMarkup(failed);
assert(markup.includes('<span class="solo-mark"></span>'), 'the card carries the gate’s mark');
assert(/id="migration-open-network" data-open-network-app>Open Ratspeak Core</.test(markup), 'a stopped move opens Ratspeak Core');
assert(!/migration-retry|migration-skip/.test(markup), 'retry and skip are Ratspeak Core’s');
assert(!source.includes("'retry_network_migration'") && !source.includes("'skip_network_migration'"),
    'the messenger never asks for administration commands');
assert(context._migrationMarkup(running).includes('Keep Ratspeak Core running until this finishes.'));

assert(/\.migration-screen \{ z-index: calc\(var\(--z-host-gate\) \+ 1\); \}/.test(css), 'the card covers the host gate');
console.log('migration gate: ok');
