'use strict';
// Runs the shipped gesture code (constants.js, gestures.js) in a vm over mini_dom and the real
// index.html, with a fake clock and touch sequences delivered as a phone's WebView delivers them.
// Kept byte-identical with the other app's copy.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createDocument, makeEvent, dispatch, Element } = require('./mini_dom');

const WIDTH = 400;
const HEIGHT = 800;
// The WebView clicks a touch that ends unprevented within this distance of where it began.
const TAP_SLOP = 10;

// Every box is the phone's viewport: pages, panes and their hosts fill it.
Element.prototype.getBoundingClientRect = function() {
    return { left: 0, top: 0, right: WIDTH, bottom: HEIGHT, width: WIDTH, height: HEIGHT };
};

function load(dashboardRoot, opts) {
    opts = opts || {};
    const read = name => fs.readFileSync(path.join(dashboardRoot, name), 'utf8');
    const body = /<body[^>]*>([^]*)<\/body>/.exec(read('index.html'))[1].replace(/<script[^]*?<\/script>/g, '');
    const doc = createDocument(body);
    const env = { doc, haptics: [], reducedMotion: false, selection: null, now: 0, timers: [], frames: [] };
    let nextId = 1;

    const context = {
        document: doc,
        console,
        performance: { now: () => env.now },
        innerWidth: WIDTH,
        innerHeight: HEIGHT,
        setTimeout(fn, ms) { const id = nextId++; env.timers.push({ id, at: env.now + (ms || 0), fn }); return id; },
        clearTimeout(id) { env.timers = env.timers.filter(t => t.id !== id); },
        requestAnimationFrame(fn) { const id = nextId++; env.frames.push({ id, fn }); return id; },
        cancelAnimationFrame(id) { env.frames = env.frames.filter(f => f.id !== id); },
        matchMedia: query => ({ matches: /reduce/.test(query) ? env.reducedMotion : false, addEventListener() {} }),
        getSelection: () => env.selection || { isCollapsed: true, rangeCount: 0 },
        getComputedStyle(el) {
            const s = (el && el.style) || {};
            return {
                position: s.position || 'static',
                zIndex: s.zIndex || 'auto',
                touchAction: s.touchAction || 'auto',
                overflowX: s.overflowX || 'visible',
                transform: s.transform || 'none',
                getPropertyValue: name => (s[name] || '')
            };
        },
        haptic: name => env.haptics.push(name),
        isMobile: () => true
    };
    context.window = context;
    Object.assign(context, opts.globals || {});
    vm.createContext(context);
    for (const name of ['static/js/constants.js', 'static/js/gestures.js'].concat(opts.scripts || [])) {
        vm.runInContext(read(name), context, { filename: name });
    }
    env.context = context;
    env.RS = context.RS;

    // Time moves a millisecond at a time; frames run every 16 ms, timers when due.
    env.advance = function(ms) {
        const end = env.now + ms;
        while (env.now < end) {
            env.now += 1;
            if (env.now % 16 === 0 && env.frames.length) {
                const frames = env.frames;
                env.frames = [];
                frames.forEach(f => f.fn(env.now));
            }
            let due;
            while ((due = env.timers.filter(t => t.at <= env.now).sort((a, b) => a.at - b.at)[0])) {
                env.timers = env.timers.filter(t => t !== due);
                due.fn();
            }
        }
    };

    function touch(target, x, y) { return { identifier: 0, target, clientX: x, clientY: y }; }

    // points: [[x, y], [x, y, ms after the previous point], ...]; the first is where the finger lands.
    // opts.hold: ms still before lifting. Returns the events and whether the WebView clicked.
    env.gesture = function(target, points, gestureOpts) {
        gestureOpts = gestureOpts || {};
        const [x0, y0] = points[0];
        const start = makeEvent('touchstart', { touches: [touch(target, x0, y0)], changedTouches: [touch(target, x0, y0)], cancelable: true });
        if (gestureOpts.pointerdown) dispatch(target, makeEvent('pointerdown', { clientX: x0, clientY: y0, pointerType: 'touch' }));
        dispatch(target, start);
        const moves = [];
        let x = x0, y = y0, travelled = 0;
        for (const point of points.slice(1)) {
            env.advance(point[2] || 16);
            x = point[0];
            y = point[1];
            travelled = Math.max(travelled, Math.hypot(x - x0, y - y0));
            const move = makeEvent('touchmove', { touches: [touch(target, x, y)], changedTouches: [touch(target, x, y)], cancelable: true });
            dispatch(target, move);
            moves.push(move);
        }
        env.advance(gestureOpts.hold || 0);
        if (gestureOpts.open) return { start, moves, x, y };
        return Object.assign({ start, moves }, env.lift(target, x, y, travelled, gestureOpts.cancel));
    };

    // The finger leaves (or the system cancels the touch); travelled < TAP_SLOP and unprevented: a click.
    env.lift = function(target, x, y, travelled, cancel) {
        const end = makeEvent(cancel ? 'touchcancel' : 'touchend',
            { touches: [], changedTouches: [touch(target, x, y)], cancelable: true });
        dispatch(target, end);
        let clicked = false;
        if (!cancel && !end.defaultPrevented && (travelled || 0) < TAP_SLOP) {
            target.click();
            clicked = true;
        }
        return { end, clicked };
    };

    env.touchstart = function(target, points) {
        const touches = points.map(([x, y]) => touch(target, x, y));
        const event = makeEvent('touchstart', { touches, changedTouches: touches.slice(-1), cancelable: true });
        dispatch(target, event);
        return event;
    };

    // A drag at a steady pace: from (x0, y) to (x1, y + dy) in steps of 16 ms over ms.
    env.drag = function(target, x0, y, x1, ms, dragOpts) {
        dragOpts = dragOpts || {};
        const steps = Math.max(1, Math.round(ms / 16));
        const dy = dragOpts.dy || 0;
        const points = [[x0, y]];
        for (let i = 1; i <= steps; i++) points.push([x0 + (x1 - x0) * i / steps, y + dy * i / steps, 16]);
        return env.gesture(target, points.concat(dragOpts.then || []), dragOpts);
    };

    env.settle = () => env.advance(600);
    return env;
}

module.exports = { load, WIDTH, HEIGHT, makeEvent, dispatch };
