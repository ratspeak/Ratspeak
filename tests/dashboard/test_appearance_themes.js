#!/usr/bin/env node
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'theme.js'),
    'utf8'
);

function bootTheme(storage, prefersDark) {
    var attrs = {};
    var events = [];
    var mediaListeners = [];
    var media = { matches: !!prefersDark };
    var meta = {
        content: '',
        setAttribute: function(name, value) {
            if (name === 'content') this.content = value;
        }
    };
    var root = {
        setAttribute: function(name, value) { attrs[name] = value; },
        getAttribute: function(name) { return attrs[name] || null; },
        removeAttribute: function(name) { delete attrs[name]; }
    };
    function CustomEvent(name, options) {
        this.type = name;
        this.detail = options.detail;
    }
    var context = {
        CustomEvent: CustomEvent,
        localStorage: {
            getItem: function(key) {
                return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
            },
            setItem: function(key, value) { storage[key] = String(value); },
            removeItem: function(key) { delete storage[key]; }
        },
        document: {
            documentElement: root,
            querySelector: function(selector) {
                return selector === 'meta[name="theme-color"]' ? meta : null;
            },
            addEventListener: function() {}
        },
        window: {
            CustomEvent: CustomEvent,
            dispatchEvent: function(event) { events.push(event); },
            matchMedia: function() {
                return {
                    get matches() { return media.matches; },
                    addEventListener: function(type, listener) {
                        if (type === 'change') mediaListeners.push(listener);
                    }
                };
            }
        }
    };
    context.window.window = context.window;
    context.window.document = context.document;
    context.window.localStorage = context.localStorage;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'theme.js' });
    return {
        appearance: context.window.RS.appearance,
        attrs: attrs,
        events: events,
        media: media,
        mediaListeners: mediaListeners,
        meta: meta,
        storage: storage
    };
}

var storage = {
    'rs-theme': 'sepia',
    'rs-theme-family': 'unknown'
};
var firstBoot = bootTheme(storage, true);
var appearance = firstBoot.appearance;

assert.strictEqual(
    JSON.stringify(appearance.families.map(function(family) { return family.id; })),
    JSON.stringify(['ratspeak', 'nord', 'everforest', 'gruvbox', 'catppuccin', 'rose-pine', 'burrow', 'broadsheet', 'delft', 'funhouse'])
);
assert.strictEqual(storage['rs-theme'], undefined, 'invalid legacy mode cache must be removed');
assert.strictEqual(storage['rs-theme-family'], undefined, 'invalid family cache must be removed');
assert.strictEqual(firstBoot.attrs['data-theme-family'], 'nord');
assert.strictEqual(firstBoot.attrs['data-theme-preference'], 'auto');
assert.strictEqual(firstBoot.attrs['data-theme'], 'dark');
assert.strictEqual(firstBoot.meta.content, '#252A34');

appearance.commit('nord', 'light');
assert.strictEqual(storage['rs-theme-family'], undefined, 'the default family is not cached');
assert.strictEqual(storage['rs-theme'], 'light');
assert.strictEqual(firstBoot.attrs['data-theme-family'], 'nord');
assert.strictEqual(firstBoot.attrs['data-theme'], 'light');
assert.strictEqual(firstBoot.meta.content, '#ECEFF4');
assert.strictEqual(firstBoot.events[firstBoot.events.length - 1].type, 'ratspeak-theme-changed');
assert.strictEqual(firstBoot.events[firstBoot.events.length - 1].detail.family, 'nord');
assert.strictEqual(firstBoot.events[firstBoot.events.length - 1].detail.preference, 'light');

appearance.commit('everforest', 'dark');
assert.strictEqual(storage['rs-theme-family'], 'everforest');
assert.strictEqual(storage['rs-theme'], 'dark');
assert.strictEqual(firstBoot.meta.content, '#232A2E');

appearance.commit('rose-pine', 'dark');
assert.strictEqual(storage['rs-theme-family'], 'rose-pine');
assert.strictEqual(firstBoot.attrs['data-theme-family'], 'rose-pine');
assert.strictEqual(firstBoot.meta.content, '#232136');
var roseRestart = bootTheme(storage, false);
assert.strictEqual(roseRestart.attrs['data-theme-family'], 'rose-pine');
assert.strictEqual(roseRestart.attrs['data-theme'], 'dark');
assert.strictEqual(roseRestart.meta.content, '#232136');

// The families added 2026-11-23 restore across a restart like the others.
[['funhouse', 'light', '#FFF6EC'], ['funhouse', 'dark', '#160E26'], ['burrow', 'dark', '#1C1613'],
    ['broadsheet', 'light', '#F4F2EC'], ['delft', 'dark', '#0D1530']].forEach(function(entry) {
    appearance.commit(entry[0], entry[1]);
    assert.strictEqual(storage['rs-theme-family'], entry[0]);
    var restarted = bootTheme(storage, entry[1] !== 'dark');
    assert.strictEqual(restarted.attrs['data-theme-family'], entry[0]);
    assert.strictEqual(restarted.attrs['data-theme'], entry[1]);
    assert.strictEqual(restarted.meta.content, entry[2]);
});

appearance.commit('everforest', 'dark');

// A fresh JS realm models a fully closed and relaunched app. The pre-paint
// cache must restore both axes before settings hydration can reach SQLite.
var coldRestart = bootTheme(storage, false);
assert.strictEqual(coldRestart.attrs['data-theme-family'], 'everforest');
assert.strictEqual(coldRestart.attrs['data-theme-preference'], 'dark');
assert.strictEqual(coldRestart.attrs['data-theme'], 'dark');
assert.strictEqual(coldRestart.meta.content, '#232A2E');

coldRestart.appearance.commit('everforest', 'auto');
assert.strictEqual(storage['rs-theme-family'], 'everforest');
assert.strictEqual(storage['rs-theme'], undefined, 'system mode should preserve missing-key semantics');
var autoRestart = bootTheme(storage, false);
assert.strictEqual(autoRestart.attrs['data-theme-family'], 'everforest');
assert.strictEqual(autoRestart.attrs['data-theme-preference'], 'auto');
assert.strictEqual(autoRestart.attrs['data-theme'], 'light');
assert.strictEqual(autoRestart.meta.content, '#EFEBD4');
autoRestart.media.matches = true;
autoRestart.mediaListeners.forEach(function(listener) { listener({ matches: true }); });
assert.strictEqual(autoRestart.attrs['data-theme'], 'dark', 'system-mode changes must resolve immediately');
assert.strictEqual(autoRestart.meta.content, '#232A2E');

var legacyStorage = {
    'rs-theme-family': 'solarized',
    'rs-theme': 'light'
};
var migratedBoot = bootTheme(legacyStorage, false);
assert.strictEqual(migratedBoot.attrs['data-theme-family'], 'everforest');
assert.strictEqual(legacyStorage['rs-theme-family'], 'everforest',
    'the retired Solarized cache must migrate without losing the selected family');

autoRestart.appearance.commit('ratspeak', 'auto');
assert.strictEqual(storage['rs-theme-family'], 'ratspeak', 'the Ratspeak family is a choice now, not the default');
autoRestart.appearance.commit('nord', 'auto');
assert.strictEqual(storage['rs-theme-family'], undefined, 'default family should not need a cache entry');
assert.strictEqual(storage['rs-theme'], undefined, 'default mode should not need a cache entry');

// Conversation backgrounds: none by default with no attribute, set before paint from the cache,
// and an unknown value (a newer client's, or a bad cache) reads as none.
var plain = bootTheme({}, false);
assert.strictEqual(plain.attrs['data-chat-bg'], undefined, 'none draws no attribute');
assert.strictEqual(plain.appearance.background(), 'none');
assert.strictEqual(plain.appearance.DEFAULT_BACKGROUND, 'none');
assert.strictEqual(
    JSON.stringify(plain.appearance.backgrounds.map(function(entry) { return [entry.id, entry.name]; })),
    JSON.stringify([['none', 'None'], ['polka', 'Polka dots'], ['radio', 'Radio'], ['ratspeak', 'Ratspeak']])
);
var bgStorage = { 'rs-conversation-background': 'radio' };
var bgBoot = bootTheme(bgStorage, false);
assert.strictEqual(bgBoot.attrs['data-chat-bg'], 'radio', 'the cached background paints before CSS');
assert.strictEqual(bgBoot.appearance.background(), 'radio');
['plaid', 'none', 'Radio'].forEach(function(value) {
    var unknownStorage = { 'rs-conversation-background': value };
    var unknownBoot = bootTheme(unknownStorage, false);
    assert.strictEqual(unknownBoot.attrs['data-chat-bg'], undefined, value + ' reads as none');
    assert.strictEqual(unknownBoot.appearance.background(), 'none');
    assert.strictEqual(unknownStorage['rs-conversation-background'], undefined, value + ' leaves the cache');
});
assert.strictEqual(bgBoot.appearance.commitBackground('polka'), 'polka');
assert.strictEqual(bgStorage['rs-conversation-background'], 'polka');
assert.strictEqual(bgBoot.attrs['data-chat-bg'], 'polka');
var bgEvent = bgBoot.events[bgBoot.events.length - 1];
assert.strictEqual(bgEvent.type, 'ratspeak-chat-background-changed');
assert.strictEqual(bgEvent.detail.background, 'polka');
assert.strictEqual(bgEvent.detail.committed, true);
assert.strictEqual(bgBoot.appearance.previewBackground('ratspeak'), 'ratspeak');
assert.strictEqual(bgStorage['rs-conversation-background'], 'polka', 'a preview is not cached');
assert.strictEqual(bgBoot.appearance.commitBackground('stripes'), 'none');
assert.strictEqual(bgBoot.attrs['data-chat-bg'], undefined);
assert.strictEqual(bgStorage['rs-conversation-background'], undefined, 'none is not cached');
// The theme and the background are separate: picking Funhouse turns nothing on.
bgBoot.appearance.commit('funhouse', 'light');
assert.strictEqual(bgBoot.attrs['data-chat-bg'], undefined, 'Funhouse does not switch on Polka dots');

console.log('Appearance theme tests passed');
