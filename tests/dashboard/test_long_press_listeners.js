#!/usr/bin/env node
'use strict';
// A long press holds a document listener only while a finger is down, so a row re-rendered
// without detach() leaves nothing behind. Kept byte-identical with the other app's copy.

const assert = require('assert');
const path = require('path');
const harness = require('./fixtures/touch_harness');

const env = harness.load(path.join(__dirname, '..', '..', 'dashboard'));
const doc = env.doc;
env.advance(1000);
const G = env.RS.gestures;
const visibility = () => doc.listeners.filter(l => l.type === 'visibilitychange').length;
const before = visibility();

function row() {
    const el = doc.createElement('div');
    doc.body.appendChild(el);
    return el;
}

// Rows re-rendered a hundred times, each detach() discarded as the callers do.
for (let i = 0; i < 100; i++) G.attachLongPress(row(), { duration: 500 });
assert.strictEqual(visibility(), before, 'an idle long press holds no document listener');

// A press subscribes while held and lets go however it ends.
const events = [];
const el = row();
const detach = G.attachLongPress(el, {
    duration: 500,
    onFire: () => events.push('fire'),
    onCancel: () => events.push('cancel')
});
env.gesture(el, [[50, 50]], { open: true });
assert.strictEqual(visibility(), before + 1, 'a held press listens for the page hiding');
doc.hidden = true;
harness.dispatch(doc, harness.makeEvent('visibilitychange', {}));
doc.hidden = false;
assert.deepStrictEqual(events, ['cancel'], 'hiding the page cancels the press');
assert.strictEqual(visibility(), before, 'a cancelled press lets go');
env.lift(el, 50, 50, 0, true);

env.gesture(el, [[50, 50]], { hold: 120 });
assert.strictEqual(visibility(), before, 'a released press lets go');
env.gesture(el, [[50, 50]], { hold: 600 });
assert.deepStrictEqual(events, ['cancel', 'cancel', 'fire'], 'a held press still fires');
assert.strictEqual(visibility(), before, 'a fired press lets go');

env.gesture(el, [[50, 50]], { open: true });
detach();
assert.strictEqual(visibility(), before, 'detach() lets go mid-press');
console.log('long press listeners ok');
