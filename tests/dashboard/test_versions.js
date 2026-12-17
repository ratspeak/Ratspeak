#!/usr/bin/env node
// The messenger and Ratspeak Core have their own versions, so Settings
// shows both, whether or not they match.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const settingsSource = fs.readFileSync(path.join(root, 'settings.js'), 'utf8');

function functionSource(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, `missing ${name}`);
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index++) {
        if (source[index] === '{') depth++;
        if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('unterminated ' + name);
}

// Settings › About: the line under this app's own version, once that is known.
const settings = { _settingsVersionValue: '1.0.34' };
vm.runInNewContext(functionSource(settingsSource, '_settingsHostVersionNote'), settings);
assert.equal(settings._settingsHostVersionNote('1.0.34'), 'Ratspeak Core v.1.0.34',
    'the network version shows even when it matches the app');
assert.equal(settings._settingsHostVersionNote('1.2.0'), 'Ratspeak Core v.1.2.0');
assert.equal(settings._settingsHostVersionNote(''), '', 'no host version, no line');

// About reads both: this app's own version (app_info) and Ratspeak Core's (api_version).
const render = functionSource(settingsSource, 'renderSettingsVersion');
assert(render.includes("RS.invoke('app_info')") && render.includes("RS.invoke('api_version')"),
    'About asks this window for its version and the host for its own');
assert(render.includes("'Version ' + _settingsVersionValue") && render.includes('_settingsHostVersionNote(hostVersion)'),
    'About names both versions');

console.log('Version display tests passed');
