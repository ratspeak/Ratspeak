#!/usr/bin/env node
// One shared component per UI concept: the kit, the base styles, fonts, theme, gestures, text scale, the QR scanner
// and contact card, the vendored jsQR, and the suites' shared harness and tests are Ratspeak Core's, byte for byte,
// and both apps carry the same Terms, Privacy Policy, Community Guidelines, Support, and Licenses text at the same
// versions. Change them there, then copy here. App-specific forks (index.html, modules.txt, the views) are not checked.
// Reads ../ratspeak-core beside this checkout, as the UI contracts do.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const here = path.join(__dirname, '..', '..');
const network = path.join(here, '..', 'ratspeak-core');
assert(fs.existsSync(path.join(network, 'dashboard')), 'Ratspeak Core must be checked out beside this repo at ../ratspeak-core');

const SHARED = [
    'dashboard/build-css.sh',
    'dashboard/static/css/00-ui-tokens.css',
    'dashboard/static/css/01-reset.css',
    'dashboard/static/css/02-typography.css',
    'dashboard/static/css/03-scrollbar.css',
    'dashboard/static/css/05-panels.css',
    'dashboard/static/css/06-forms.css',
    'dashboard/static/css/07-components.css',
    'dashboard/static/css/07-ui-components.css',
    'dashboard/static/css/08-modals.css',
    'dashboard/static/js/action_popover.js',
    'dashboard/static/js/contact_card.js',
    'dashboard/static/js/gestures.js',
    'dashboard/static/js/text_scale.js',
    'dashboard/static/js/theme.js',
    'dashboard/static/js/ui_kit.js',
    'tests/dashboard/fixtures/back_swipe_cases.js',
    'tests/dashboard/fixtures/mini_dom.js',
    'tests/dashboard/fixtures/touch_harness.js',
    'tests/dashboard/test_appearance_themes.js',
    'tests/dashboard/test_long_press_listeners.js',
    'tests/dashboard/test_native_theme.js',
];
// Every file in these folders is shared, so both apps carry the same set.
const SHARED_DIRS = ['dashboard/static/fonts', 'dashboard/static/js/vendor'];
for (const dir of SHARED_DIRS) {
    const listing = root => fs.readdirSync(path.join(root, dir)).filter(name => !name.startsWith('.')).sort();
    assert.deepEqual(listing(here), listing(network), dir + ' holds different files from Ratspeak Core’s');
    for (const name of listing(here)) SHARED.push(dir + '/' + name);
}
assert(SHARED.length >= 31, 'the shared set lost files');
for (const file of SHARED) {
    assert(fs.readFileSync(path.join(here, file)).equals(fs.readFileSync(path.join(network, file))),
        file + ' differs from Ratspeak Core’s; copy it from ../ratspeak-core');
}

function legal(root) {
    const context = { window: { RS: {} }, console };
    context.RS = context.window.RS;
    vm.runInNewContext(fs.readFileSync(path.join(root, 'dashboard/static/js/legal_documents.js'), 'utf8'), context);
    return context.window.RS.legal;
}
const mine = legal(here);
const theirs = legal(network);
assert.equal(mine.version, theirs.version, 'the bundled snapshot version');
for (const id of ['privacy', 'terms', 'guidelines', 'support']) {
    for (const field of ['title', 'summary', 'version', 'intro', 'content', 'url']) {
        assert.equal(mine.documents[id][field], theirs.documents[id][field], id + '.' + field + ' differs between the apps');
    }
    assert.equal(JSON.stringify(mine.documents[id].changes), JSON.stringify(theirs.documents[id].changes), id + '.changes');
}
// Licenses differ only where each names its own app, its source, and what jsQR reads in it.
const ownApp = (doc, app) => ({
    version: doc.version,
    intro: doc.intro.replace(app + ' is published', 'The app is published'),
    content: doc.content.replace(/<section><h2>[^<]+<\/h2>[^]*?<\/section>/, '').replace(/which reads [a-z-]+ QR codes/, 'which reads QR codes')
});
assert.deepEqual(ownApp(mine.documents.licenses, 'Ratspeak'), ownApp(theirs.documents.licenses, 'Ratspeak Core'), 'licenses differs between the apps');
const rows = list => JSON.stringify(list.filter(row => row.id !== 'data'));
assert.equal(rows(mine.agreement()), rows(theirs.agreement()), 'the shared rows of each app’s agreement');
assert.equal(mine.agreement().map(row => row.id).join(), 'terms,privacy,guidelines');
assert.equal(theirs.agreement().map(row => row.id).join(), 'data,terms,privacy,guidelines');
console.log('Shared kit and documents match Ratspeak Core');
