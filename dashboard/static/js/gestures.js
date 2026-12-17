// Gesture primitives: attachSwipe, attachBackSwipe, attachLongPress, attachDragDismiss,
// attachPullToRefresh, attachRipple. Thresholds from RS.gestures.* (constants.js);
// Haptics route through nav.js::haptic(). Browser zoom remains available as
// an accessibility fallback alongside Ratspeak's independent text scaling.

var RS = window.RS || {};
RS.gestures = RS.gestures || {};

(function() {
    var G = RS.gestures;

    // Names map to native feedback semantics in nav.js::haptic().
    function _hapticByName(name) {
        if (!name) return;
        if (typeof haptic === 'function') haptic(name);
    }
    G._hapticByName = _hapticByName;

    // One touch, one owner: once a recognizer claims the touch, the others stand down. Each
    // recognizer's touchstart opens the next touch, so no listener elsewhere has to see it.
    var _touchOwner = null;
    function _touchBegins(e) {
        if (!e.touches || e.touches.length <= 1) _touchOwner = null;
    }
    G.claimTouch = function(owner) { _touchOwner = owner; };
    G.touchTaken = function(owner) { return _touchOwner !== null && _touchOwner !== owner; };

    // One slop for every recognizer: a touch that travels less than G.TAP_SLOP_PX is a tap. Below it nothing
    // moves, prevents, claims or cancels anything, so the click WebKit makes at touchend lands.
    function _pastSlop(dx, dy) {
        return dx * dx + dy * dy >= G.TAP_SLOP_PX * G.TAP_SLOP_PX;
    }
    G.pastSlop = _pastSlop;

    // A touch a recognizer took never clicks what it started on, on engines that click anyway.
    function _swallowNextClick() {
        var until = performance.now() + 600;
        function off() {
            document.removeEventListener('click', swallow, true);
            document.removeEventListener('touchstart', off, true);
        }
        function swallow(e) {
            off();
            if (performance.now() > until) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        }
        document.addEventListener('click', swallow, true);
        document.addEventListener('touchstart', off, true);
    }
    G.swallowNextClick = _swallowNextClick;

    G.bindViewFabClick = function(target, handler, opts) {
        var el = (typeof target === 'string') ? document.getElementById(target) : target;
        if (!el) return null;
        opts = opts || {};
        var feedback = opts.haptic || 'selection';
        el.addEventListener('click', function(e) {
            _hapticByName(feedback);
            if (typeof handler === 'function') return handler.call(this, e);
        });
        return el;
    };

    function _prefersReducedMotionNow() {
        return window.matchMedia &&
               window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    // attachRipple — pointerdown ripple over a delegated selector list.
    G.attachRipple = function(rootEl, opts) {
        opts = opts || {};
        var root = rootEl || document;
        var selectors = opts.selectors || G.RIPPLE_SELECTORS;
        var hapticSelectors = opts.hapticSelectors || G.RIPPLE_HAPTIC_SELECTORS || selectors;
        var hapticOnTap = (opts.hapticOnTap === undefined) ? 'light' : opts.hapticOnTap;

        if (!isMobile()) return function() {};

        function _spawnRipple(event, element) {
            if (!element || _prefersReducedMotionNow()) return;
            var rect = element.getBoundingClientRect();
            var size = Math.max(rect.width, rect.height) * 2;
            var px = (event.clientX || (event.touches && event.touches[0] && event.touches[0].clientX) || (rect.left + rect.width / 2));
            var py = (event.clientY || (event.touches && event.touches[0] && event.touches[0].clientY) || (rect.top + rect.height / 2));
            var x = px - rect.left - size / 2;
            var y = py - rect.top - size / 2;

            var ripple = document.createElement('span');
            ripple.className = 'ripple';
            ripple.style.width = ripple.style.height = size + 'px';
            ripple.style.left = x + 'px';
            ripple.style.top = y + 'px';

            element.classList.add('ripple-host');
            element.appendChild(ripple);

            ripple.addEventListener('animationend', function() { ripple.remove(); });
            // Backstop in case animationend never fires (e.g. visibility loss).
            setTimeout(function() { if (ripple.parentNode) ripple.remove(); }, 500);
        }

        function _onPointerDown(e) {
            var target = e.target;
            for (var i = 0; i < selectors.length; i++) {
                var el = target.closest && target.closest(selectors[i]);
                if (el) {
                    _spawnRipple(e, el);
                    if (hapticOnTap && _matchesAnySelector(el, hapticSelectors)) {
                        _hapticByName(hapticOnTap);
                    }
                    break;
                }
            }
        }

        function _matchesAnySelector(el, selectorList) {
            if (!el || !selectorList) return false;
            for (var i = 0; i < selectorList.length; i++) {
                if (el.matches && el.matches(selectorList[i])) return true;
            }
            return false;
        }

        root.addEventListener('pointerdown', _onPointerDown, { passive: true });

        return function detach() {
            root.removeEventListener('pointerdown', _onPointerDown);
        };
    };

    // attachLongPress — duration-based hold, cancelled past the slop, with staged haptics. It never prevents
    // the touch, so a tap under it still clicks; once it fires, that touch's click is swallowed.
    G.attachLongPress = function(el, opts) {
        opts = opts || {};
        var duration = opts.duration || G.LONG_PRESS_BOTTOM_BAR_MS;
        var delayMs = opts.delayMs || 0;
        var excludeZone = opts.excludeZone || null;
        var hapticStages = (opts.hapticStages || []).slice();
        var onStart = opts.onStart || function() {};
        var onProgress = opts.onProgress || function() {};
        var onFire = opts.onFire || function() {};
        var onCancel = opts.onCancel || function() {};

        var raf = null;
        var startT = 0;
        var fired = false;
        var startTouch = null;
        var moves = 0;
        var firedStages = [];
        var token = {};

        function _loop(now) {
            if (!startT) return;
            if (G.touchTaken(token)) { _reset(true); return; }
            var elapsed = now - startT;
            var progress = Math.min(elapsed / duration, 1);

            if (elapsed >= delayMs) {
                onProgress(progress, startTouch);
                for (var i = 0; i < hapticStages.length; i++) {
                    var stage = hapticStages[i];
                    if (!firedStages[i] && progress >= stage.at) {
                        firedStages[i] = true;
                        _hapticByName(stage.level);
                    }
                }
            }

            if (progress >= 1 && !fired) {
                fired = true;
                G.claimTouch(token);
                _swallowNextClick();
                try { onFire(startTouch); } finally { _reset(false); }
                return;
            }

            raf = requestAnimationFrame(_loop);
        }

        function _reset(notifyCancel) {
            if (raf) { cancelAnimationFrame(raf); raf = null; }
            document.removeEventListener('visibilitychange', _onVisibilityChange);
            var hadStart = !!startT;
            startT = 0;
            firedStages = [];
            if (hadStart && !fired && notifyCancel) onCancel();
        }

        function _onTouchStart(e) {
            _touchBegins(e);
            fired = false;
            moves = 0;
            startTouch = e.touches[0];
            if (!startTouch) return;

            if (excludeZone && excludeZone(startTouch)) {
                startT = 0;
                startTouch = null;
                return;
            }

            startT = performance.now();
            // Only a press holds a document listener, so a row re-rendered without detach() is collectable.
            document.addEventListener('visibilitychange', _onVisibilityChange);
            onStart(e);
            raf = requestAnimationFrame(_loop);
        }

        function _onTouchEnd() {
            if (!fired) _reset(true);
        }

        function _onTouchMove(e) {
            if (fired || !startT) return;
            var t = e.touches[0];
            if (!t || !startTouch) return;
            var dx = t.clientX - startTouch.clientX;
            var dy = t.clientY - startTouch.clientY;
            moves++;

            // Early upward flick = system home gesture claiming the touch.
            if (moves <= 3 && dy < -8 && Math.abs(dy) > Math.abs(dx)) {
                _reset(true);
                return;
            }
            if (_pastSlop(dx, dy)) _reset(true);
        }

        function _onTouchCancel() { _reset(true); }
        function _onVisibilityChange() { if (document.hidden) _reset(true); }

        el.addEventListener('touchstart', _onTouchStart, { passive: true });
        el.addEventListener('touchend', _onTouchEnd);
        el.addEventListener('touchmove', _onTouchMove);
        el.addEventListener('touchcancel', _onTouchCancel);

        return function detach() {
            _reset(false);
            el.removeEventListener('touchstart', _onTouchStart, { passive: true });
            el.removeEventListener('touchend', _onTouchEnd);
            el.removeEventListener('touchmove', _onTouchMove);
            el.removeEventListener('touchcancel', _onTouchCancel);
        };
    };

    // attachSwipe — directional recognizer with optional edge gating,
    // dwell pre-condition, distance + velocity thresholds.
    G.attachSwipe = function(el, opts) {
        opts = opts || {};
        var direction = opts.direction || 'horizontal';
        var distanceThreshold = opts.distanceThreshold || G.SWIPE_DISTANCE_PX;
        var velocityThreshold = opts.velocityThreshold || G.SWIPE_VELOCITY_PX_MS;
        var skipIf = opts.skipIf || null;
        // edgeZone: only touches in the leading-edge strip are recognized.
        var edgeZone = opts.edgeZone || 0;
        // edgeMargin: inverse — touches inside the margin are rejected.
        var edgeMargin = opts.edgeMargin || 0;
        // dwellMs: must remain still inside edgeZone for dwellMs before arming.
        var dwellMs = opts.dwellMs || 0;
        var delegated = opts.delegated || null;
        var hapticAt = opts.hapticAt || {};
        var onProgress = opts.onProgress || function() {};
        var onCommit = opts.onCommit || function() {};
        var onCancel = opts.onCancel || function() {};

        var startX = 0, startY = 0, startT = 0, tracking = false, gestureTarget = null;
        var dwellTimer = null, dwellArmed = false;
        var token = {};

        function _passesEdgeGate(touch) {
            if (edgeZone > 0) {
                if (direction === 'right') return touch.clientX <= edgeZone;
                if (direction === 'left')  return touch.clientX >= window.innerWidth - edgeZone;
                if (direction === 'up')    return touch.clientY >= window.innerHeight - edgeZone;
                if (direction === 'down')  return touch.clientY <= edgeZone;
                // 'horizontal' accepts either edge.
                return touch.clientX <= edgeZone ||
                       touch.clientX >= window.innerWidth - edgeZone;
            }
            if (edgeMargin > 0) {
                if (direction === 'horizontal' || direction === 'left' || direction === 'right') {
                    return touch.clientX >= edgeMargin &&
                           touch.clientX <= window.innerWidth - edgeMargin;
                }
                return touch.clientY >= edgeMargin &&
                       touch.clientY <= window.innerHeight - edgeMargin;
            }
            return true;
        }

        function _clearDwell() {
            if (dwellTimer) { clearTimeout(dwellTimer); dwellTimer = null; }
        }

        function _onTouchStart(e) {
            _touchBegins(e);
            if (skipIf && skipIf(e)) return;
            var t = e.touches[0];
            if (!t) return;
            if (!_passesEdgeGate(t)) return;
            // matched element is passed to onCommit so consumer knows the target.
            if (delegated) {
                gestureTarget = e.target.closest && e.target.closest(delegated);
                if (!gestureTarget) return;
            } else {
                gestureTarget = e.target;
            }
            startX = t.clientX;
            startY = t.clientY;
            startT = performance.now();
            tracking = true;
            if (dwellMs > 0) {
                dwellArmed = false;
                _clearDwell();
                dwellTimer = setTimeout(function() {
                    dwellArmed = true;
                    if (hapticAt.dwellHit) _hapticByName(hapticAt.dwellHit);
                }, dwellMs);
            } else {
                dwellArmed = true;
            }
        }

        function _onTouchMove(e) {
            if (!tracking) return;
            var t = e.touches[0];
            if (!t) return;
            var dx = t.clientX - startX;
            var dy = t.clientY - startY;
            if (!_pastSlop(dx, dy)) return;
            // Moving before the dwell fires aborts.
            if (dwellMs > 0 && !dwellArmed) {
                tracking = false;
                _clearDwell();
                onCancel(dx, dy);
                return;
            }
            // Axis-lock: perpendicular drift > parallel = user is scrolling, abort.
            var horizontal = (direction === 'left' || direction === 'right' || direction === 'horizontal');
            if (horizontal && Math.abs(dy) > Math.abs(dx)) {
                tracking = false;
                onCancel(dx, dy, gestureTarget);
                return;
            }
            if (!horizontal && Math.abs(dx) > Math.abs(dy)) {
                tracking = false;
                onCancel(dx, dy, gestureTarget);
                return;
            }
            var progress = _signedProgress(direction, dx, dy) / distanceThreshold;
            onProgress(dx, dy, Math.max(0, Math.min(1, progress)), gestureTarget);
        }

        function _onTouchEnd(e) {
            if (!tracking) return;
            tracking = false;
            _clearDwell();
            var t = (e.changedTouches && e.changedTouches[0]) || null;
            var dx = t ? t.clientX - startX : 0;
            var dy = t ? t.clientY - startY : 0;
            var elapsed = Math.max(1, performance.now() - startT);
            var distance = _signedProgress(direction, dx, dy);
            var velocity = distance / elapsed;
            if (G.touchTaken(token) || (dwellMs > 0 && !dwellArmed) || !_pastSlop(dx, dy)) {
                onCancel(dx, dy);
                return;
            }
            if (distance >= distanceThreshold || velocity >= velocityThreshold) {
                if (hapticAt.commit) _hapticByName(hapticAt.commit);
                onCommit(gestureTarget, dx, dy, velocity);
            } else {
                if (hapticAt.cancel) _hapticByName(hapticAt.cancel);
                onCancel(dx, dy, gestureTarget);
            }
        }

        function _onTouchCancel() {
            if (!tracking) return;
            tracking = false;
            _clearDwell();
            onCancel(0, 0);
        }

        // Negative/off-axis travel reads as zero.
        function _signedProgress(dir, dx, dy) {
            if (dir === 'left')       return Math.max(0, -dx);
            if (dir === 'right')      return Math.max(0,  dx);
            if (dir === 'up')         return Math.max(0, -dy);
            if (dir === 'down')       return Math.max(0,  dy);
            if (dir === 'horizontal') return Math.abs(dx);
            return 0;
        }

        el.addEventListener('touchstart', _onTouchStart, { passive: true });
        el.addEventListener('touchmove', _onTouchMove, { passive: true });
        el.addEventListener('touchend', _onTouchEnd);
        el.addEventListener('touchcancel', _onTouchCancel);

        return function detach() {
            tracking = false;
            el.removeEventListener('touchstart', _onTouchStart);
            el.removeEventListener('touchmove', _onTouchMove);
            el.removeEventListener('touchend', _onTouchEnd);
            el.removeEventListener('touchcancel', _onTouchCancel);
        };
    };

    // The pop that attachBackSwipe and popPage share; one moves at a time.
    var _popOwner = null;

    // Absolute over the top page's box, whichever positioned ancestor holds it.
    function _placeOver(el, rect) {
        el.style.position = 'absolute';
        var cb = el.offsetParent || document.body;
        var cbRect = cb.getBoundingClientRect();
        el.style.left = (rect.left - cbRect.left - (cb.clientLeft || 0) + (cb.scrollLeft || 0)) + 'px';
        el.style.top = (rect.top - cbRect.top - (cb.clientTop || 0) + (cb.scrollTop || 0)) + 'px';
        el.style.width = rect.width + 'px';
        el.style.height = rect.height + 'px';
    }

    function _begin(tr) {
        _popOwner = tr;
        var top = tr.surface.top;
        var host = top.parentElement;
        var under = tr.surface.under && tr.surface.under.parentElement === host ? tr.surface.under : null;
        var rect = top.getBoundingClientRect();
        var cs = getComputedStyle(top);
        tr.under = under;
        tr.width = rect.width || window.innerWidth;
        tr.reduced = _prefersReducedMotionNow();
        tr.saved = { position: top.style.position, zIndex: top.style.zIndex };
        top.classList.add('rs-pop-top');
        if (cs.position === 'static') top.style.position = 'relative';
        top.style.zIndex = String(Math.max(2, parseInt(cs.zIndex, 10) || 0));
        top.style.transition = 'none';
        if (under) {
            under.classList.add('rs-pop-under');
            under.style.transition = 'none';
            _placeOver(under, rect);
        }
        tr.dim = document.createElement('div');
        tr.dim.className = 'rs-pop-dim';
        host.insertBefore(tr.dim, top);
        _placeOver(tr.dim, rect);
        // A tap's ripple started with the touch; the page no longer belongs to the tap.
        Array.prototype.forEach.call(top.querySelectorAll('.ripple'), function(r) { r.remove(); });
    }

    function _move(tr, x) {
        tr.offset = Math.max(0, Math.min(tr.width, x));
        var left = 1 - tr.offset / tr.width;
        tr.surface.top.style.transform = 'translate3d(' + tr.offset.toFixed(2) + 'px, 0, 0)';
        if (tr.under && !tr.reduced) {
            tr.under.style.transform = 'translate3d(' + (-G.BACK_SWIPE_PARALLAX * tr.width * left).toFixed(2) + 'px, 0, 0)';
        }
        tr.dim.style.opacity = (G.BACK_SWIPE_DIM * left).toFixed(4);
    }

    function _end(tr) {
        var top = tr.surface.top;
        top.classList.remove('rs-pop-top');
        top.style.transform = '';
        top.style.transition = '';
        top.style.position = tr.saved.position;
        top.style.zIndex = tr.saved.zIndex;
        if (tr.under) {
            tr.under.classList.remove('rs-pop-under');
            ['transform', 'transition', 'position', 'left', 'top', 'width', 'height'].forEach(function(p) { tr.under.style[p] = ''; });
        }
        if (tr.dim.parentNode) tr.dim.parentNode.removeChild(tr.dim);
        if (_popOwner === tr) _popOwner = null;
    }

    // Ease-out to rest that leaves at the release speed: longer for more of the width,
    // shorter for a faster release; the curve's start slope is the speed over the average.
    function _settleTiming(distance, speed, width) {
        if (!(distance > 0.5)) return null;
        var v = Math.max(0, speed);
        var ms = G.BACK_SWIPE_SETTLE_MAX_MS * Math.sqrt(Math.min(1, distance / width));
        if (v > 0) ms = Math.min(ms, 3 * distance / v);
        ms = Math.round(Math.max(G.BACK_SWIPE_SETTLE_MIN_MS, ms));
        var slope = Math.min(3, v * ms / distance);
        return { ms: ms, easing: 'cubic-bezier(0.333, ' + (slope / 3).toFixed(3) + ', 0.3, 1)' };
    }

    function _release(tr, velocity, commit, haptic) {
        var to = commit ? tr.width : 0;
        var timing = tr.reduced ? null
            : _settleTiming(Math.abs(to - tr.offset), commit ? velocity : -velocity, tr.width);
        if (haptic) _hapticByName(haptic);
        function done() {
            if (_popOwner !== tr) return;
            try { if (commit) tr.surface.commit(); } finally { _end(tr); }
        }
        if (!timing) { _move(tr, to); done(); return; }
        var top = tr.surface.top;
        // Flush style so the transition starts where the finger left the page.
        getComputedStyle(top).transform;
        var curve = timing.ms + 'ms ' + timing.easing;
        top.style.transition = 'transform ' + curve;
        if (tr.under) tr.under.style.transition = 'transform ' + curve;
        tr.dim.style.transition = 'opacity ' + curve;
        _move(tr, to);
        // Settling, the page already belongs to where it goes: a new touch ends the pop at once, before
        // WebKit hit-tests it, so the tab bar or a row under that touch takes it.
        top.classList.add('rs-pop-settling');
        var timer = setTimeout(finish, timing.ms + 80);
        function finish(e) {
            if (e && e.type === 'transitionend' && (e.target !== top || e.propertyName !== 'transform')) return;
            clearTimeout(timer);
            top.removeEventListener('transitionend', finish);
            document.removeEventListener('touchstart', finish, true);
            document.removeEventListener('pointerdown', finish, true);
            top.classList.remove('rs-pop-settling');
            done();
        }
        top.addEventListener('transitionend', finish);
        document.addEventListener('touchstart', finish, true);
        document.addEventListener('pointerdown', finish, true);
    }

    // popPage — the same pop without a finger (a Back button, the system Back): the page leaves from
    // rest over the page beneath; Reduce Motion closes it at once. False while another pop moves.
    G.popPage = function(surface) {
        if (_popOwner || !surface || !surface.top || !surface.top.parentElement) return false;
        var tr = { surface: surface };
        _begin(tr);
        _move(tr, 0);
        _release(tr, 0, true);
        return true;
    };

    // attachBackSwipe — the interactive pop, after iOS. A rightward pan from the leading edge,
    // or from anywhere in the page, moves the page with the finger over the page beneath, which
    // slides in with parallax under a fading dim; release finishes or cancels at the finger's speed.
    // opts.resolve(event) -> { top, under, commit } for what Back would close now, or null.
    // A touch that never passes the slop is a tap; once the pan claims it, nothing under the
    // finger is pressed, clicked or held. opts.systemEdges: leave both edges to the system (Android).
    G.attachBackSwipe = function(opts) {
        opts = opts || {};
        var resolve = opts.resolve || function() { return null; };
        var hapticAt = opts.hapticAt || {};
        var token = {};
        var track = null;

        function _now() { return performance.now(); }

        // In landscape the strip widens to the safe area beside the notch.
        function _edgeWidth() {
            var inset = typeof safeAreaInsets === 'function' ? safeAreaInsets().left : 0;
            return Math.max(G.BACK_SWIPE_EDGE_PX, inset);
        }

        function _rightward(dx, dy, degrees) {
            return dx > 0 && Math.abs(dy) <= dx * Math.tan(degrees * Math.PI / 180);
        }

        // What needs the horizontal drag itself keeps it; a start at the edge pops regardless.
        function _ownsHorizontalDrag(node, top) {
            var sel = window.getSelection ? window.getSelection() : null;
            if (sel && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).intersectsNode(node)) return true;
            for (var n = node; n && n.nodeType === 1; n = n.parentElement) {
                if (n.getAttribute('data-swipe-back') === 'off') return true;
                var type = String(n.getAttribute('type') || '').toLowerCase();
                if (n.tagName === 'INPUT' && type === 'range') return true;
                var editable = n.tagName === 'TEXTAREA' || n.isContentEditable === true ||
                    (n.tagName === 'INPUT' && /^(|text|search|email|url|tel|password|number)$/.test(type));
                if (editable && n === document.activeElement) return true;
                var cs = getComputedStyle(n);
                if (cs.touchAction === 'none') return true;
                if (/^(auto|scroll)$/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
                if (n === top) break;
            }
            return false;
        }

        // Px/ms over the last moments of travel: what the finger was doing as it let go.
        function _releaseVelocity(samples, now) {
            var last = samples[samples.length - 1], from = samples[0];
            for (var i = samples.length - 1; i >= 0; i--) {
                if (now - samples[i].t >= G.BACK_SWIPE_VELOCITY_WINDOW_MS) { from = samples[i]; break; }
            }
            var dt = now - from.t;
            return dt > 0 ? (last.x - from.x) / dt : 0;
        }

        function _cancelTracking() {
            var tr = track;
            track = null;
            if (tr && tr.began) _release(tr, 0, false);
        }

        function _onTouchStart(e) {
            _touchBegins(e);
            if (track) _cancelTracking();
            if (_popOwner || !e.touches || e.touches.length !== 1) return;
            var t = e.touches[0];
            if (opts.systemEdges && (t.clientX < G.BACK_SWIPE_SYSTEM_EDGE_PX ||
                    t.clientX > window.innerWidth - G.BACK_SWIPE_SYSTEM_EDGE_PX)) return;
            if (!resolve(e)) return;
            track = { x0: t.clientX, y0: t.clientY, target: e.target, began: false };
        }

        function _onTouchMove(e) {
            if (!track) return;
            var t = e.touches && e.touches[0];
            if (!t || e.touches.length !== 1) { _cancelTracking(); return; }
            if (!track.began) {
                var dx = t.clientX - track.x0, dy = t.clientY - track.y0;
                if (G.touchTaken(token)) { track = null; return; }
                if (!_pastSlop(dx, dy)) return;
                var edge = track.x0 <= _edgeWidth();
                var surface = _rightward(dx, dy, edge ? G.BACK_SWIPE_EDGE_ANGLE_DEG : G.BACK_SWIPE_CONTENT_ANGLE_DEG)
                    ? resolve(e) : null;
                if (!surface || !surface.top || !surface.top.contains(track.target) ||
                        (!edge && _ownsHorizontalDrag(track.target, surface.top))) {
                    track = null;
                    return;
                }
                if (_popOwner) { track = null; return; }
                G.claimTouch(token);
                track.began = true;
                track.surface = surface;
                track.origin = t.clientX;
                // Speed counts from here: a hold before the pan is not part of it.
                track.samples = [];
                _begin(track);
            }
            if (e.cancelable) e.preventDefault();
            var now = _now();
            track.samples.push({ x: t.clientX, t: now });
            while (track.samples.length > 2 && now - track.samples[1].t > 2 * G.BACK_SWIPE_VELOCITY_WINDOW_MS) {
                track.samples.shift();
            }
            _move(track, t.clientX - track.origin);
        }

        function _onTouchEnd(e) {
            var tr = track;
            track = null;
            if (!tr || !tr.began) return;
            if (e.cancelable) e.preventDefault();
            _swallowNextClick();
            var t = e.changedTouches && e.changedTouches[0];
            var now = _now();
            if (t) {
                tr.samples.push({ x: t.clientX, t: now });
                _move(tr, t.clientX - tr.origin);
            }
            var v = _releaseVelocity(tr.samples, now);
            var commit = v >= G.BACK_SWIPE_FLICK_PX_MS ||
                (v > -G.BACK_SWIPE_REVERSE_PX_MS && tr.offset > tr.width / 2);
            _release(tr, v, commit, commit && hapticAt.commit);
        }

        function _onVisibility() { if (document.hidden) _cancelTracking(); }

        document.addEventListener('touchstart', _onTouchStart, { passive: true });
        document.addEventListener('touchmove', _onTouchMove, { passive: false });
        document.addEventListener('touchend', _onTouchEnd, { passive: false });
        document.addEventListener('touchcancel', _cancelTracking, { passive: true });
        document.addEventListener('visibilitychange', _onVisibility);

        return function detach() {
            track = null;
            document.removeEventListener('touchstart', _onTouchStart);
            document.removeEventListener('touchmove', _onTouchMove);
            document.removeEventListener('touchend', _onTouchEnd);
            document.removeEventListener('touchcancel', _cancelTracking);
            document.removeEventListener('visibilitychange', _onVisibility);
        };
    };

    // Shared drag-dismiss behavior for sheets and modals. Keeps threshold,
    // rubber-band, scroll-blocking, and haptic behavior in one place.
    // Past the threshold the sheet carries on from the release point to off-screen, onCommit runs
    // once it is there (false keeps it open), and its inline styles clear only after the owner has
    // hidden or removed it. Below it, the sheet settles back. `scrim`: an ancestor whose own
    // background dims the page (a kit .ui-modal); it fades with the exit.
    G.attachDragDismiss = function(el, opts) {
        opts = opts || {};
        var axis = opts.axis || 'y';
        var handle = el;
        if (opts.handleSelector) {
            var queried = el.querySelector(opts.handleSelector);
            if (queried) {
                handle = queried;
                // touch-action:none on the handle only — body stays scrollable.
                handle.style.touchAction = 'none';
            }
        }
        var threshold = opts.dismissThreshold || G.DRAG_DISMISS_THRESHOLD_PX;
        var opacityDenom = G.DRAG_DISMISS_OPACITY_DENOM_PX;
        var blockIfScrolled = (opts.blockIfScrolled !== false);
        var hapticAt = opts.hapticAt || {};
        var rubberBand = !!opts.rubberBand;
        var rubberBandFactor = G.PULL_TO_REFRESH_RUBBER_BAND_FACTOR;
        var parallaxOverlay = opts.parallaxOverlay || null;
        var scrim = opts.scrim || null;
        var skipIf = opts.skipIf || null;
        var snapPoints = opts.snapPoints || [0, 1];
        if (snapPoints.length > 2) {
            window.RS.diag('warn', '[gestures] attachDragDismiss: multi-snap snapPoints not yet implemented; treating as binary [0, 1]', snapPoints);
        }

        var onProgress = opts.onProgress || function() {};
        var onCommit = opts.onCommit || function() {};
        var onCancel = opts.onCancel || function() {};

        var startX = 0, startY = 0, currentDelta = 0, tracking = false, dragging = false, startT = 0;
        var scrollOwner = null, scrollLocked = false;
        var exiting = false, settleSeq = 0, moves = [];
        var VELOCITY_WINDOW_MS = 80;
        var exitMinMs = G.DRAG_DISMISS_EXIT_MIN_MS || 140;
        var exitMaxMs = G.DRAG_DISMISS_EXIT_MAX_MS || 260;
        var settleMs = G.DRAG_DISMISS_SETTLE_MS || 220;
        // Initial slope 3: the exit leaves at 3 * distance / duration, matched to the release speed.
        var EXIT_EASE = 'cubic-bezier(.2, .6, .4, 1)';
        var SETTLE_EASE = 'cubic-bezier(.16, 1, .3, 1)';

        function _readDelta(t) {
            if (axis === 'y') return t.clientY - startY;
            return t.clientX - startX;
        }

        function _scrollPos(node) {
            if (!node) return 0;
            return axis === 'y' ? node.scrollTop : node.scrollLeft;
        }

        function _isScrollable(node) {
            if (!node || node.nodeType !== 1) return false;
            var style = window.getComputedStyle ? window.getComputedStyle(node) : null;
            var overflow = style ? (axis === 'y' ? style.overflowY : style.overflowX) : '';
            if (!/(auto|scroll|overlay)/.test(overflow)) return false;
            var scrollSize = axis === 'y' ? node.scrollHeight : node.scrollWidth;
            var clientSize = axis === 'y' ? node.clientHeight : node.clientWidth;
            return scrollSize > clientSize + 1;
        }

        function _findScrollableOwner(target) {
            var preferredSelector = opts.scrollContainerSelector || '[data-sheet-scroll], .bottom-sheet-body';
            if (target && target.closest && preferredSelector) {
                var closestPreferred = target.closest(preferredSelector);
                if (closestPreferred && el.contains(closestPreferred) && _isScrollable(closestPreferred)) {
                    return closestPreferred;
                }
            }

            var node = target;
            while (node && node !== document && node !== el.parentNode) {
                if (node.nodeType === 1 && el.contains(node) && _isScrollable(node)) return node;
                if (node === el) break;
                node = node.parentElement;
            }

            if (preferredSelector) {
                var primary = el.querySelector(preferredSelector);
                if (_isScrollable(primary)) return primary;
            }
            return _isScrollable(el) ? el : null;
        }

        function _translate(px) {
            return (axis === 'y' ? 'translateY(' : 'translateX(') + px + 'px)';
        }

        function _clearStyles() {
            el.style.transition = '';
            el.style.transform = '';
            el.style.opacity = '';
            if (parallaxOverlay) {
                parallaxOverlay.style.transition = '';
                parallaxOverlay.style.opacity = '';
            }
            if (scrim) {
                scrim.style.transition = '';
                scrim.style.backgroundColor = '';
            }
        }

        // What is on screen, so a second handler on the same sheet aims at the same exit.
        function _renderedTranslate() {
            var t = window.getComputedStyle ? window.getComputedStyle(el).transform : '';
            var m = t && /^matrix(3d)?\((.+)\)$/.exec(t);
            if (!m) return 0;
            var v = m[2].split(',');
            return parseFloat(v[m[1] ? (axis === 'y' ? 13 : 12) : (axis === 'y' ? 5 : 4)]) || 0;
        }

        function _rendered() {
            if (!el.isConnected || !el.getClientRects().length) return false;
            return !window.getComputedStyle || window.getComputedStyle(el).visibility !== 'hidden';
        }

        // Px/ms over the last moments of travel: what the finger was doing as it let go.
        function _releaseVelocity(now) {
            var from = moves[0];
            for (var i = moves.length - 1; i >= 0; i--) {
                if (now - moves[i].t >= VELOCITY_WINDOW_MS) { from = moves[i]; break; }
            }
            var dt = from ? now - from.t : 0;
            return dt > 0 ? Math.max(0, (currentDelta - from.d) / dt) : 0;
        }

        // Overlay and scrim can be one element shared with a second handler; add to its transitions.
        function _addTransition(node, prop, timing) {
            var keep = (node.style.transition || '').split(/,(?![^(]*\))/).filter(function(part) {
                part = part.trim();
                return part && part !== 'none' && part.split(/\s+/)[0] !== prop;
            });
            keep.push(prop + ' ' + timing);
            node.style.transition = keep.join(', ');
        }

        function _afterTransform(ms, done) {
            var finished = false;
            var timer = setTimeout(finish, ms + 80);
            function finish(e) {
                if (finished || (e && (e.target !== el || e.propertyName !== 'transform'))) return;
                finished = true;
                clearTimeout(timer);
                el.removeEventListener('transitionend', finish);
                el.removeEventListener('transitioncancel', finish);
                done();
            }
            el.addEventListener('transitionend', finish);
            el.addEventListener('transitioncancel', finish);
        }

        function _settle() {
            var token = ++settleSeq;
            if (_prefersReducedMotionNow()) { _clearStyles(); return; }
            var timing = settleMs + 'ms ' + SETTLE_EASE;
            el.style.transition = 'transform ' + timing + ', opacity ' + timing;
            el.style.transform = '';
            el.style.opacity = '';
            if (parallaxOverlay) {
                _addTransition(parallaxOverlay, 'opacity', timing);
                parallaxOverlay.style.opacity = '';
            }
            _afterTransform(settleMs, function() {
                if (token === settleSeq && !dragging && !exiting) _clearStyles();
            });
        }

        // Never clear the exit transform while the sheet is still painted: that is the snap-back.
        function _releaseWhenGone(deadline) {
            if (!_rendered()) { exiting = false; _clearStyles(); return; }
            // The owner kept it on screen; bring it back rather than strand it off-screen.
            if (Date.now() >= deadline) { exiting = false; _settle(); return; }
            setTimeout(function() { _releaseWhenGone(deadline); }, 50);
        }

        function _commit(velocity) {
            // Already closed some other way (Back, the scrim) while it was leaving.
            if (_rendered() && onCommit(currentDelta, velocity) === false) {
                exiting = false;
                _settle();
                return;
            }
            _releaseWhenGone(Date.now() + 1000);
        }

        function _exit(velocity) {
            exiting = true;
            settleSeq++;
            var rect = el.getBoundingClientRect();
            var visual = _renderedTranslate();
            var base = (axis === 'y' ? rect.top : rect.left) - visual;
            // Past the far edge, shadow included.
            var target = Math.round((axis === 'y' ? window.innerHeight : window.innerWidth) - base + 40);
            var ms = 0;
            if (!_prefersReducedMotionNow() && target > visual) {
                ms = Math.round(Math.min(exitMaxMs, Math.max(exitMinMs, 3 * (target - visual) / Math.max(velocity, 0.01))));
            }
            if (!ms) { _commit(velocity); return; }
            var timing = ms + 'ms ' + EXIT_EASE;
            el.style.transition = 'transform ' + timing;
            el.style.transform = _translate(target);
            if (parallaxOverlay) {
                _addTransition(parallaxOverlay, 'opacity', timing);
                parallaxOverlay.style.opacity = '0';
            }
            if (scrim) {
                _addTransition(scrim, 'background-color', timing);
                scrim.style.backgroundColor = 'transparent';
            }
            _afterTransform(ms, function() { _commit(velocity); });
        }

        function _applyDrag(delta) {
            // Drag-dismiss only commits in positive direction; negative rubber-bands.
            var visual = delta;
            if (delta < 0) visual = rubberBand ? delta / rubberBandFactor : 0;
            el.style.transform = _translate(visual);
            var op = Math.max(0.5, 1 - Math.max(0, delta) / opacityDenom);
            el.style.opacity = String(op);
            if (parallaxOverlay) parallaxOverlay.style.opacity = String(op);
            onProgress(delta, Math.max(0, Math.min(1, delta / threshold)));
        }

        function _onTouchStart(e) {
            if (exiting || (skipIf && skipIf(e))) return;
            var t = e.touches[0];
            if (!t) return;
            startX = t.clientX;
            startY = t.clientY;
            startT = performance.now();
            currentDelta = 0;
            moves = [{ t: startT, d: 0 }];
            scrollOwner = _findScrollableOwner(e.target);
            scrollLocked = !!(blockIfScrolled && scrollOwner && _scrollPos(scrollOwner) > 0);
            tracking = true;
            dragging = false;
        }

        function _onTouchMove(e) {
            if (!tracking) return;
            var t = e.touches[0];
            if (!t) return;
            var delta = _readDelta(t);

            if (!dragging) {
                if (scrollLocked) return;
                if (Math.abs(delta) < G.TAP_SLOP_PX) return;

                // Upward/leftward movement belongs to content scrolling. Once
                // a gesture is classified that way, never convert the same
                // touch into a dismiss after the content reaches scrollTop 0.
                if (delta < 0) {
                    tracking = false;
                    scrollOwner = null;
                    scrollLocked = false;
                    return;
                }

                dragging = true;
                settleSeq++;
                el.style.transition = 'none';
                if (parallaxOverlay) parallaxOverlay.style.transition = '';
            }

            if (e.cancelable) e.preventDefault();
            currentDelta = delta;
            var now = performance.now();
            moves.push({ t: now, d: delta });
            while (moves.length > 2 && now - moves[1].t >= VELOCITY_WINDOW_MS) moves.shift();
            _applyDrag(currentDelta);
        }

        function _onTouchEnd() {
            if (!tracking) return;
            tracking = false;
            if (!dragging) {
                scrollOwner = null;
                scrollLocked = false;
                return;
            }
            dragging = false;
            var velocity = _releaseVelocity(performance.now());
            scrollOwner = null;
            scrollLocked = false;
            if (currentDelta > threshold) {
                if (hapticAt.commit) _hapticByName(hapticAt.commit);
                _exit(velocity);
            } else {
                if (hapticAt.snap) _hapticByName(hapticAt.snap);
                _settle();
                onCancel(currentDelta, velocity);
            }
        }

        function _onTouchCancel() {
            if (!tracking && !dragging) return;
            tracking = false;
            scrollOwner = null;
            scrollLocked = false;
            if (!dragging) return;
            dragging = false;
            _settle();
            onCancel(currentDelta, 0);
        }

        handle.addEventListener('touchstart', _onTouchStart, { passive: true });
        handle.addEventListener('touchmove', _onTouchMove, { passive: false });
        handle.addEventListener('touchend', _onTouchEnd);
        handle.addEventListener('touchcancel', _onTouchCancel);

        return {
            detach: function() {
                tracking = false;
                dragging = false;
                scrollOwner = null;
                scrollLocked = false;
                handle.removeEventListener('touchstart', _onTouchStart);
                handle.removeEventListener('touchmove', _onTouchMove);
                handle.removeEventListener('touchend', _onTouchEnd);
                handle.removeEventListener('touchcancel', _onTouchCancel);
            },
            snapTo: function(point) {
                if (point === 0) {
                    _clearStyles();
                } else if (point === 1) {
                    onCommit(threshold + 1);
                }
            },
            close: function() { onCommit(threshold + 1); }
        };
    };

    // attachPullToRefresh — async onRefresh hook (sync or Promise).
    // Idempotent via `el._ptrAttached`.
    //
    // State machine:
    //   idle → (touchstart on scrollTop===0) pulling → (touchend ≥ threshold)
    //   refreshing → (settle chain done) idle.
    //
    // All exits route through `_reset()` so a single reset path handles
    // touchcancel, watchdog timeouts, and detach. The watchdog catches the
    // case where an in-flight refresh's setTimeouts get throttled (background
    // tab) or the `onRefresh` promise leaks — without it, `refreshing=true`
    // can pin and block every subsequent pull until reload.
    G.attachPullToRefresh = function(el, opts) {
        opts = opts || {};
        if (!isMobile()) return function() {};
        if (!el || el._ptrAttached) return function() {};

        var refreshDistance = opts.refreshDistance || G.PULL_TO_REFRESH_DISTANCE_PX;
        var rubberBandFactor = opts.rubberBandFactor || G.PULL_TO_REFRESH_RUBBER_BAND_FACTOR;
        var minRefreshMs = opts.minRefreshMs || G.PULL_TO_REFRESH_MIN_MS;
        var successMs = opts.successMs || G.PULL_TO_REFRESH_SUCCESS_MS;
        var hapticAt = opts.hapticAt || {};
        var onRefresh = opts.onRefresh || function() {};
        var skipIf = opts.skipIf || null;
        // Watchdog grace = expected total settle time + 2s slack. Anything
        // longer than this is a stuck state and we forcibly reset.
        var WATCHDOG_GRACE_MS = 2000;

        var indicator = document.createElement('div');
        indicator.className = 'ptr-indicator';
        indicator.innerHTML =
            '<div class="ptr-arrow"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="7 13 12 18 17 13"/><line x1="12" y1="2" x2="12" y2="18"/></svg></div>' +
            '<div class="ptr-spinner"></div>' +
            '<div class="ptr-check"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 12 10 18 20 6"/></svg></div>';
        el.style.position = el.style.position || 'relative';
        el.appendChild(indicator);
        var arrowSvg = indicator.querySelector('.ptr-arrow svg');

        var startX = 0, startY = 0, pulling = false, refreshing = false, ptrToken = {};
        // All in-flight setTimeouts are tracked so `_reset()` can cancel them
        // atomically. Without this, a stale `setTimeout` fires after reset
        // and re-pollutes the indicator state.
        var settleTimers = [];
        var watchdogTimer = null;

        function _trackTimer(id) {
            settleTimers.push(id);
            return id;
        }

        function _clearTimers() {
            for (var i = 0; i < settleTimers.length; i++) {
                clearTimeout(settleTimers[i]);
            }
            settleTimers = [];
            if (watchdogTimer) {
                clearTimeout(watchdogTimer);
                watchdogTimer = null;
            }
        }

        function _reset() {
            _clearTimers();
            pulling = false;
            refreshing = false;
            indicator.classList.remove('dragging', 'pulling', 'refreshing', 'success');
            indicator.style.top = '';
            if (arrowSvg) arrowSvg.style.transform = '';
        }

        // What scrolls may be a pane around the list; a pull counts only from its top.
        function _scroller() {
            for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
                var overflow = getComputedStyle(n).overflowY;
                if ((overflow === 'auto' || overflow === 'scroll') && n.scrollHeight > n.clientHeight) return n;
            }
            return document.scrollingElement || document.documentElement;
        }

        function _onTouchStart(e) {
            _touchBegins(e);
            if (skipIf && skipIf(e)) return;
            if (refreshing) return;
            if (_scroller().scrollTop > 0) return;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            pulling = true;
        }

        function _onTouchMove(e) {
            if (!pulling || refreshing) return;
            var dy = e.touches[0].clientY - startY;
            if (!indicator.classList.contains('dragging')) {
                if (!_pastSlop(e.touches[0].clientX - startX, dy)) return;
                // Past the slop, only a pull down is a pull.
                if (dy < Math.abs(e.touches[0].clientX - startX)) dy = -1;
            }
            if (dy < 0 || G.touchTaken(ptrToken)) {
                pulling = false;
                indicator.classList.remove('dragging');
                indicator.style.top = '';
                return;
            }
            // Past the slop the pull owns the touch, so the page doesn't scroll out from under us.
            e.preventDefault();
            G.claimTouch(ptrToken);
            var damped = dy > refreshDistance
                ? refreshDistance + (dy - refreshDistance) / rubberBandFactor
                : dy;
            indicator.style.top = (damped - 40) + 'px';
            indicator.classList.add('dragging');
            var progress = Math.min(dy / refreshDistance, 1);
            arrowSvg.style.transform = 'rotate(' + (progress * 180) + 'deg)';
        }

        function _settleRefreshState() {
            indicator.classList.remove('refreshing');
            indicator.classList.add('success');
            if (hapticAt.success) _hapticByName(hapticAt.success);
            _trackTimer(setTimeout(function() {
                indicator.classList.remove('success');
                indicator.style.top = '-40px';
                _trackTimer(setTimeout(function() {
                    refreshing = false;
                    indicator.style.top = '';
                    if (watchdogTimer) {
                        clearTimeout(watchdogTimer);
                        watchdogTimer = null;
                    }
                }, 350));
            }, successMs));
        }

        function _onTouchEnd() {
            if (!pulling) return;
            pulling = false;
            indicator.classList.remove('dragging');

            var currentTop = parseFloat(indicator.style.top) || -40;
            if (currentTop >= refreshDistance - 40) {
                refreshing = true;
                indicator.classList.add('pulling');
                indicator.style.top = '12px';
                if (hapticAt.trigger) _hapticByName(hapticAt.trigger);

                _trackTimer(setTimeout(function() {
                    indicator.classList.remove('pulling');
                    indicator.classList.add('refreshing');
                    arrowSvg.style.transform = '';
                }, 50));

                // Wait for refresh promise + minimum-visible-duration.
                var refreshStarted = performance.now();
                var refreshResult;
                try { refreshResult = onRefresh(); } catch (_) {}
                var refreshDone = (refreshResult && typeof refreshResult.then === 'function')
                    ? refreshResult.catch(function() {})
                    : Promise.resolve();
                refreshDone.then(function() {
                    if (!refreshing) return;       // _reset() raced us
                    var elapsed = performance.now() - refreshStarted;
                    var remaining = Math.max(0, minRefreshMs - elapsed);
                    _trackTimer(setTimeout(_settleRefreshState, remaining));
                });

                // Watchdog: forcibly reset if the settle chain hasn't completed
                // within the expected total + 2s slack. Defends against:
                //   - browser timer throttling when the tab is backgrounded
                //   - `onRefresh` returning a Promise that never resolves
                //   - any code path that leaves `refreshing=true` orphaned
                var watchdogBudget = minRefreshMs + successMs + 350 + WATCHDOG_GRACE_MS;
                watchdogTimer = setTimeout(function() {
                    if (refreshing) {
                        if (window.RS && typeof window.RS.diag === 'function') {
                            window.RS.diag('warn', '[gestures] PTR watchdog firing — forcing reset');
                        }
                        _reset();
                    }
                }, watchdogBudget);
            } else {
                indicator.style.top = '-40px';
                arrowSvg.style.transform = '';
                _trackTimer(setTimeout(function() { indicator.style.top = ''; }, 350));
            }
        }

        function _onTouchCancel() {
            // System gesture arbitration, modal opening, or app backgrounding
            // can cancel the touch sequence without dispatching touchend. If
            // we were mid-pull, fully reset so the indicator does not get
            // pinned at a stale top value. If we were already refreshing,
            // touchcancel can't fire (no active touch) — but if it somehow
            // does, leave the in-flight settle chain + watchdog to handle it.
            if (pulling) _reset();
        }

        function _onVisibilityChange() {
            // Coming back from background: a settle chain that crossed the
            // visibility transition may have been throttled. The watchdog
            // already covers this, but eagerly resetting on visibility
            // restore avoids the user seeing a still-spinning indicator
            // for the full watchdog grace window.
            if (!document.hidden && refreshing) {
                // Give the settle chain ~250ms to complete naturally before
                // we force-reset, in case timers fire on the next tick.
                setTimeout(function() {
                    if (!document.hidden && refreshing) _reset();
                }, 250);
            }
        }

        el.addEventListener('touchstart', _onTouchStart, { passive: true });
        el.addEventListener('touchmove', _onTouchMove, { passive: false });
        el.addEventListener('touchend', _onTouchEnd, { passive: true });
        el.addEventListener('touchcancel', _onTouchCancel, { passive: true });
        document.addEventListener('visibilitychange', _onVisibilityChange);
        el._ptrAttached = true;

        return function detach() {
            _reset();
            el.removeEventListener('touchstart', _onTouchStart);
            el.removeEventListener('touchmove', _onTouchMove);
            el.removeEventListener('touchend', _onTouchEnd);
            el.removeEventListener('touchcancel', _onTouchCancel);
            document.removeEventListener('visibilitychange', _onVisibilityChange);
            if (indicator.parentNode) indicator.parentNode.removeChild(indicator);
            el._ptrAttached = false;
        };
    };
})();
