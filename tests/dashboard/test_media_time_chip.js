// An image's time sits on a small chip in its bottom-right corner, never a strip down its right side.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'css', '09-messaging.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

// The cascade for one single-class selector: every rule naming it, in source order.
function resolve(selector) {
    const props = {};
    const rule = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = rule.exec(css))) {
        const named = m[1].split(',').some(function(s) { return s.trim() === selector; });
        if (!named) continue;
        m[2].split(';').forEach(function(decl) {
            const i = decl.indexOf(':');
            if (i > 0) props[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
        });
    }
    return props;
}

const chip = resolve('.msg-meta--media');
assert.strictEqual(chip.position, 'absolute', 'the chip floats over the image');
assert.strictEqual(chip.right, '8px');
assert.strictEqual(chip.bottom, '8px');
// With top: 0 and bottom: 8px an absolute box stretches the image's full height.
assert.ok(chip.top === undefined || chip.top === 'auto', 'the chip is anchored at the bottom only, top is ' + chip.top);

console.log('media time chip: ok');
