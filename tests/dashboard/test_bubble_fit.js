// A wrapped bubble is as wide as its widest line, with room for the time on the last line
// when it sits there, sending and sent alike; the text always fills the bubble.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dashboard = path.join(__dirname, '..', '..', 'dashboard');
const source = fs.readFileSync(path.join(dashboard, 'static', 'js', 'bubble_fit.js'), 'utf8');
const css = fs.readFileSync(path.join(dashboard, 'static', 'css', '09-messaging.css'), 'utf8');
const index = fs.readFileSync(path.join(dashboard, 'index.html'), 'utf8');
const lxmf = fs.readFileSync(path.join(dashboard, 'static', 'js', 'lxmf.js'), 'utf8');

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// A text box at x = 0, 200 px wide, 24 px lines; the time is 55 px wide with a 12 px margin.
function text(lines, meta, width) {
    const metaEl = meta && { classList: { contains: (c) => c === 'msg-meta' }, rect: meta };
    return { style: { width: '' }, lines: lines.map((w, i) => rect(0, i * 24, w, 24)), lastElementChild: metaEl,
        getBoundingClientRect: () => rect(0, 0, width || 200, 24 * lines.length) };
}

function fit(texts) {
    const ctx = {
        addEventListener() {}, requestAnimationFrame() {}, getComputedStyle: () => ({ marginLeft: '12px' }),
        document: {
            createRange() {
                let owner = null;
                return {
                    selectNodeContents(node) { owner = node; },
                    setEndBefore() {},
                    getClientRects() { return owner.lines; }
                };
            }
        }
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(source, ctx);
    texts.forEach((t) => { t.lastElementChild && (t.lastElementChild.getBoundingClientRect = () => t.lastElementChild.rect); });
    ctx.RS.bubbleFit.fit({ clientWidth: 400, querySelectorAll: () => texts });
    return texts.map((t) => t.style.width);
}

const onLastLine = text([187, 65], rect(145, 29, 55, 18));
const belowLast = text([190], rect(145, 29, 55, 18));
const longLastLine = text([150, 140], rect(145, 29, 55, 18));
const oneLine = text([92], rect(104.4, 5, 55, 18), 159.4);
const noTime = text([180, 40]);
const full = text([199.5, 120], rect(145, 29, 55, 18));
assert.deepStrictEqual(fit([onLastLine, belowLast, longLastLine, oneLine, noTime, full]),
    ['187px', '190px', '', '', '180px', ''],
    'widest line, time on the last line, or time on its own line');
assert.deepStrictEqual(fit([text([120, 100], rect(145, 29, 55, 18))]), ['167px'],
    'a short widest line still leaves the time its room beside the last line');

assert(/\.msg-text \{[^}]*min-width: 100%;/.test(css), 'the text fills a bubble a quote, file, or picture makes wider');
assert(index.indexOf('/static/js/bubble_fit.js') > 0 && index.indexOf('/static/js/bubble_fit.js') < index.indexOf('/static/js/lxmf.js'),
    'bubble_fit.js loads before lxmf.js');
assert(lxmf.includes('RS.bubbleFit.fit(container);'), 'the conversation fits its bubbles after each render');

console.log('bubble fit: ok');
