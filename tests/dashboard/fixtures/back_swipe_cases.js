'use strict';
// RS.gestures.attachBackSwipe over the real Settings page, with simulated touches: what a swipe
// that starts on each kind of row and control does, then the recognizer's rules. Shared by both
// apps' test_back_swipe.js and kept byte-identical with the other app's copy.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const harness = require('./touch_harness');

const W = harness.WIDTH;

function run(dashboardRoot) {
    const env = harness.load(dashboardRoot);
    const { doc, RS } = env;
    const G = RS.gestures;
    const settingsPage = doc.getElementById('settings-page');
    const list = settingsPage.querySelector('.settings-nav-pane');
    const detail = settingsPage.querySelector('.settings-detail-pane');
    assert.ok(list && detail, 'Settings is the kit split: the sections list and the detail beside it');
    detail.classList.add('is-open');
    list.classList.add('is-covered');

    const state = { open: true, commits: 0 };
    G.attachBackSwipe({
        resolve: () => state.open ? { top: detail, under: list, commit: () => { state.commits += 1; } } : null,
        hapticAt: { commit: 'selection' }
    });
    G.attachRipple(doc, { selectors: ['.ui-prop', '.ui-btn', '.ui-row'], hapticOnTap: false });

    function reset() {
        env.settle();
        state.open = true;
        state.commits = 0;
        env.haptics.length = 0;
        env.reducedMotion = false;
        env.selection = null;
        assert.ok(!detail.classList.contains('rs-pop-top') && !doc.querySelector('.rs-pop-dim'),
            'every swipe leaves the page as it found it');
    }
    function clicksOn(el) {
        const counter = { n: 0 };
        el.addEventListener('click', () => { counter.n += 1; });
        return counter;
    }
    // A stray click a WebView might still send after the swipe: it must reach nothing.
    function strayClickReaches(el) {
        const counter = clicksOn(el);
        el.click();
        return counter.n > 0;
    }

    // 1. A swipe that starts on a row or control goes back cleanly; a tap still taps.
    const kinds = [
        ['a chevron row', detail.querySelector('button.ui-prop')],
        ['a toggle inside a row', detail.querySelector('.ui-prop .ui-switch input')],
        ['the text of a toggle row', detail.querySelector('div.ui-prop .ui-prop-label')],
        ['a button', detail.querySelector('.ui-btn')],
        ['the chevron back button', detail.querySelector('.ui-icon-btn')],
        ['a popup select', detail.querySelector('.ui-select')],
        ['a select', detail.querySelector('select')],
        ['a text field', detail.querySelector('input.ui-input')]
    ].filter(([, el]) => el);
    assert.ok(kinds.length >= 6, 'Settings has rows, toggles, buttons, the back chevron and selects');
    for (const [kind, el] of kinds) {
        const clicks = clicksOn(el);
        const tap = env.gesture(el, [[150, 300]], { hold: 80, pointerdown: true });
        if (el.closest('.ui-prop, .ui-btn')) assert.ok(detail.querySelectorAll('.ripple').length > 0, kind + ': a tap ripples');
        assert.ok(tap.clicked && clicks.n === 1, kind + ': a tap without movement still clicks');
        assert.equal(tap.end.defaultPrevented, false, kind + ': a tap is left to the WebView');
        assert.equal(state.commits, 0, kind + ': a tap never goes back');
        reset();

        clicks.n = 0;
        const swipe = env.gesture(el, [[120, 300], [126, 300], [140, 300], [200, 300], [260, 300], [330, 300]], { pointerdown: true });
        assert.equal(swipe.moves[0].defaultPrevented, false, kind + ': inside the slop the touch is still a tap');
        assert.ok(swipe.moves.slice(1).every(m => m.defaultPrevented), kind + ': once claimed, the page does not scroll');
        assert.ok(swipe.end.defaultPrevented, kind + ': the claimed touch is not clicked');
        assert.equal(detail.querySelectorAll('.ripple').length, 0, kind + ': a ripple it started goes with the tap');
        assert.equal(strayClickReaches(el), false, kind + ': a click sent after the swipe is swallowed');
        env.settle();
        assert.equal(state.commits, 1, kind + ': a swipe that starts on it goes back');
        assert.equal(clicks.n, 0, kind + ': it is never clicked');
        reset();
    }

    // While the page follows the finger it is marked, so CSS shows nothing it started on as pressed.
    const row = detail.querySelector('button.ui-prop');
    const marked = env.gesture(row, [[100, 300], [112, 300], [180, 300]], { open: true });
    assert.ok(detail.classList.contains('rs-pop-top'));
    env.lift(row, marked.x, marked.y);
    const css = fs.readFileSync(path.join(dashboardRoot, 'static', 'css', '12-animations.css'), 'utf8');
    for (const rule of ['.rs-pop-top { --row-press: transparent;', '.rs-pop-top .ui-btn:active { background: var(--b-bg); }',
        '.rs-pop-top .ui-icon-btn:active', 'pointer-events: none']) {
        assert.ok(css.includes(rule), 'press styles stand down on the moving page: ' + rule);
    }
    reset();

    // A row with a hold (list items with long-press): the swipe cancels the hold and the tap.
    const held = doc.createElement('button');
    held.className = 'ui-row';
    detail.appendChild(held);
    const heldClicks = clicksOn(held);
    let holds = 0;
    G.attachLongPress(held, { duration: 500, moveCancelPx: 20, onFire: () => { holds += 1; } });
    // Claimed at 360 ms, then still, within the hold's 20 px drift, until well past its 500 ms.
    env.gesture(held, [[120, 300], [121, 300, 200], [126, 300, 100], [132, 300, 60]], { hold: 400 });
    env.settle();
    assert.equal(holds, 0, 'once the pan claims a held row, its hold never fires');
    assert.equal(heldClicks.n, 0, 'nor is it clicked');
    reset();
    env.gesture(held, [[120, 300], [121, 300, 200], [126, 300, 100], [132, 300, 60], [250, 302, 60], [360, 304, 60]], { hold: 700 });
    env.settle();
    assert.equal(holds + heldClicks.n, 0, 'a swipe that starts slowly on a held row fires nothing on it');
    assert.equal(state.commits, 1, 'and goes back');
    reset();
    env.gesture(held, [[120, 300], [121, 300, 650], [140, 300, 16], [260, 300, 16], [380, 300, 16]]);
    env.settle();
    assert.equal(holds, 1, 'a hold that fired first keeps the touch');
    assert.equal(state.commits, 0, 'a fired hold is never followed by a back swipe');
    reset();

    // 2. Direction and slop.
    env.gesture(row, [[100, 300], [110, 306], [160, 330], [240, 360], [320, 380]]);
    env.settle();
    assert.equal(state.commits, 1, 'a slightly diagonal start commits');
    reset();
    env.gesture(row, [[100, 300], [101, 302], [103, 303], [115, 305], [200, 310], [300, 312]]);
    env.settle();
    assert.equal(state.commits, 1, 'jitter inside the slop does not decide the direction');
    reset();
    const vertical = env.gesture(row, [[150, 300], [153, 310], [158, 360], [165, 460]]);
    env.settle();
    assert.equal(state.commits, 0, 'a vertical scroll never pops');
    assert.ok(vertical.moves.every(m => !m.defaultPrevented), 'and is never held back from scrolling');
    reset();
    env.gesture(row, [[300, 300], [290, 300], [200, 300], [100, 300]]);
    env.settle();
    assert.equal(state.commits, 0, 'a leftward swipe never pops');
    reset();
    env.gesture(row, [[150, 300], [155, 300], [158, 302]], { hold: 40 });
    env.settle();
    assert.equal(state.commits, 0, 'movement inside the slop never claims the touch');
    reset();

    // 3. Completion: progress or release speed, measured over the last moments; reversing cancels.
    env.drag(row, 60, 300, 290, 2000);
    env.settle();
    assert.equal(state.commits, 1, 'a slow drag past halfway commits');
    reset();
    env.drag(row, 80, 300, 150, 60);
    env.settle();
    assert.equal(state.commits, 1, 'a short fast flick commits');
    reset();
    env.drag(row, 80, 300, 180, 1200);
    env.settle();
    assert.equal(state.commits, 0, 'a short slow drag cancels');
    reset();
    env.drag(row, 60, 300, 330, 500, { then: [[320, 300, 16], [305, 300, 16], [290, 300, 16]] });
    env.settle();
    assert.equal(state.commits, 0, 'reversing at the end cancels, even past halfway');
    reset();
    env.drag(row, 60, 300, 120, 1500, { then: [[160, 300, 16], [200, 300, 16], [240, 300, 16]] });
    env.settle();
    assert.equal(state.commits, 1, 'a slow start that ends in a flick commits');
    reset();
    env.drag(row, 60, 300, 330, 400, { hold: 200 });
    env.settle();
    assert.equal(state.commits, 1, 'a pause before lifting past halfway still commits');
    reset();
    env.drag(row, 60, 300, 180, 100, { hold: 250 });
    env.settle();
    assert.equal(state.commits, 0, 'a flick that stops before lifting is not a flick');
    reset();
    env.gesture(row, [[100, 300], [101, 300, 1000], [115, 300, 16], [140, 300, 16], [165, 300, 16]]);
    env.settle();
    assert.equal(state.commits, 1, 'a flick after a still hold is still a flick');
    reset();

    // 4. Interactive tracking: the page follows the finger 1:1 over the page beneath, no fade.
    const tracked = env.gesture(row, [[100, 300], [112, 300], [212, 300]], { open: true });
    assert.equal(detail.style.transform, 'translate3d(100.00px, 0, 0)', 'the top page moves with the finger');
    assert.ok(!detail.style.opacity, 'it does not fade');
    assert.ok(list.classList.contains('rs-pop-under'), 'the list is revealed beneath');
    assert.equal(list.style.transform, 'translate3d(' + (-0.3 * W * 0.75).toFixed(2) + 'px, 0, 0)', 'with parallax');
    const dim = doc.querySelector('.rs-pop-dim');
    const order = settingsPage.childNodes;
    assert.ok(dim && order.indexOf(dim) === order.indexOf(detail) - 1, 'a dim sits between the pages');
    assert.equal(dim.style.opacity, (0.1 * 0.75).toFixed(4), 'and fades as the list is revealed');
    env.lift(row, tracked.x, tracked.y);
    reset();

    // 5. Finish and cancel animations start at the release speed and stay short.
    function slopeOf(transition) {
        const m = /transform (\d+)ms cubic-bezier\(0\.333, ([\d.]+), 0\.3, 1\)/.exec(transition);
        assert.ok(m, 'an ease-out settle: ' + transition);
        return { ms: Number(m[1]), y1: Number(m[2]) };
    }
    env.drag(row, 60, 300, 160, 80, { hold: 0 });
    const flick = slopeOf(detail.style.transition);
    const flickSpeed = 3 * flick.y1 * (W - 80) / flick.ms;
    assert.ok(flick.ms <= 350 && flick.ms >= 100, 'a finish lasts 100–350 ms: ' + flick.ms);
    assert.ok(Math.abs(flickSpeed - 1.25) < 0.2, 'and leaves at the finger\'s speed (1.25 px/ms): ' + flickSpeed.toFixed(2));
    assert.equal(detail.style.transform, 'translate3d(' + W.toFixed(2) + 'px, 0, 0)', 'to the far edge');
    reset();
    env.drag(row, 60, 300, 150, 1000, { hold: 150 });
    const back = slopeOf(detail.style.transition);
    assert.equal(back.y1, 0, 'a release at rest settles from rest');
    assert.equal(detail.style.transform, 'translate3d(0.00px, 0, 0)', 'back to where it was');
    reset();
    env.reducedMotion = true;
    const still = env.gesture(row, [[100, 300], [112, 300], [212, 300]], { open: true });
    assert.ok(!list.style.transform, 'Reduce Motion: no parallax beneath');
    assert.equal(detail.style.transform, 'translate3d(100.00px, 0, 0)', 'Reduce Motion: the page still follows the finger');
    env.lift(row, still.x, still.y);
    reset();
    env.reducedMotion = true;
    env.drag(row, 60, 300, 330, 500);
    assert.equal(state.commits, 1, 'Reduce Motion: release finishes at once, without sliding');
    reset();

    // 6. Haptics at the commit only.
    env.drag(row, 60, 300, 330, 400);
    env.settle();
    assert.deepEqual(env.haptics, ['selection'], 'one selection haptic at the commit');
    reset();
    env.drag(row, 60, 300, 140, 1000);
    env.settle();
    assert.deepEqual(env.haptics, [], 'none for a cancel');
    reset();

    // 7. What needs the horizontal drag keeps it; the leading edge pops regardless.
    const scroller = doc.createElement('div');
    scroller.style.overflowX = 'auto';
    scroller.scrollWidth = 900;
    scroller.clientWidth = 400;
    const chip = doc.createElement('button');
    scroller.appendChild(chip);
    detail.appendChild(scroller);
    const kept = env.drag(chip, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'a horizontal scroller keeps its drag');
    assert.ok(kept.moves.every(m => !m.defaultPrevented), 'and scrolls');
    reset();
    env.drag(chip, 12, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 1, 'from the leading edge the pop wins over the scroller');
    reset();
    scroller.style.overflowX = 'hidden';
    env.drag(chip, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 1, 'content that does not scroll sideways lets the page go back');
    reset();

    const slider = doc.createElement('input');
    slider.setAttribute('type', 'range');
    detail.appendChild(slider);
    env.drag(slider, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'a slider keeps its drag');
    reset();

    const field = detail.querySelector('input.ui-input') || detail.appendChild(doc.createElement('input'));
    field.focus();
    env.drag(field, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'a focused text field keeps its drag (caret and selection)');
    field.blur();
    reset();

    const text = detail.querySelector('.ui-prop-label');
    env.selection = { isCollapsed: false, rangeCount: 1, getRangeAt: () => ({ intersectsNode: node => node === text }) };
    env.drag(text, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'selected text keeps its drag');
    reset();

    const own = doc.createElement('div');
    own.setAttribute('data-swipe-back', 'off');
    const ownChild = doc.createElement('span');
    own.appendChild(ownChild);
    detail.appendChild(own);
    env.drag(ownChild, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'data-swipe-back="off" opts an element out');
    reset();

    const pad = doc.createElement('button');
    pad.style.touchAction = 'none';
    detail.appendChild(pad);
    env.drag(pad, 100, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'an element that takes every touch (touch-action: none) keeps it');
    reset();

    // 8. Interruptions.
    env.gesture(row, [[100, 300], [112, 300], [250, 300]], { cancel: true });
    env.settle();
    assert.equal(state.commits, 0, 'a cancelled touch goes back to where it was');
    reset();
    const pinch = env.gesture(row, [[100, 300], [112, 300], [250, 300]], { open: true });
    env.touchstart(row, [[pinch.x, pinch.y], [200, 500]]);
    env.lift(row, pinch.x, pinch.y);
    env.settle();
    assert.equal(state.commits, 0, 'a second finger cancels the swipe');
    reset();
    const outside = doc.querySelector('#bottom-bar .ui-tab, .shell-tabbar .ui-tab');
    if (outside) {
        env.drag(outside, 60, 300, 330, 300);
        env.settle();
        assert.equal(state.commits, 0, 'a swipe that starts outside the page (the tab bar) is not the page\'s');
        reset();
    }
    state.open = false;
    env.drag(row, 60, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 0, 'nothing to go back to: the touch is left alone');
    reset();

    // 9. Claims: a pan that claims the touch makes the other recognizers stand down.
    let tabSwipes = 0;
    G.attachSwipe(doc, { direction: 'horizontal', distanceThreshold: 60, onCommit: () => { tabSwipes += 1; } });
    env.drag(row, 60, 300, 330, 300);
    env.settle();
    assert.equal(state.commits, 1);
    assert.equal(tabSwipes, 0, 'a tab swipe never acts on a touch the back swipe owns');
    reset();

    return env;
}

// Android: the system's back gesture owns both edges.
function runAndroidEdges(dashboardRoot) {
    const env = harness.load(dashboardRoot);
    const { doc, RS } = env;
    const detail = doc.querySelector('#settings-page .settings-detail-pane');
    const list = doc.querySelector('#settings-page .settings-nav-pane');
    let commits = 0;
    RS.gestures.attachBackSwipe({ resolve: () => ({ top: detail, under: list, commit: () => { commits += 1; } }), systemEdges: true });
    const row = detail.querySelector('button.ui-prop');
    env.drag(row, 10, 300, 330, 300);
    env.settle();
    assert.equal(commits, 0, 'Android: a start in the left system strip is the system\'s');
    env.drag(row, 60, 300, 330, 300);
    env.settle();
    assert.equal(commits, 1, 'Android: a rightward swipe on the page still goes back');
}

module.exports = { run, runAndroidEdges };
