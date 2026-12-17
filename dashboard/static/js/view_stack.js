// Push/pop view navigation. Stack is in-memory only; main tab persists
// via localStorage('ratspeak_view'), drill-down history is ephemeral.

var RS = window.RS || {};
RS.viewStack = RS.viewStack || {};
RS._viewStack = RS._viewStack || [];

(function() {
    var V = RS.viewStack;

    function _toggleViewClass(layoutSelector, className, remove) {
        var l = document.querySelector(layoutSelector);
        if (l) {
            if (remove) l.classList.remove(className);
            else        l.classList.add(className);
        }
        if (remove) document.body.classList.remove(className);
        else        document.body.classList.add(className);
    }

    var CLASS_TOGGLE_VIEWS = {
        'chat-detail': function(remove) {
            _toggleViewClass('.lxmf-layout', 'view-chat-detail', remove);
        },
        'game-detail': function(remove) {
            _toggleViewClass('.games-layout', 'view-game-detail', remove);
        },
        'channel-detail': function(remove) {
            _toggleViewClass('.channels-layout', 'view-channel-detail', remove);
        }
    };

    function _captureScroll(viewId) {
        var el = document.getElementById('view-' + viewId);
        return el ? el.scrollTop : 0;
    }

    function _ensureRoot() {
        if (RS._viewStack.length === 0) {
            var rootView = (typeof currentView === 'string') ? currentView : 'dashboard';
            RS._viewStack.push({ viewId: rootView, scrollY: 0, opts: {} });
        }
    }

    V.push = function(viewId, opts) {
        opts = opts || {};
        _ensureRoot();
        var top = RS._viewStack[RS._viewStack.length - 1];
        if (top) top.scrollY = _captureScroll(top.viewId);
        RS._viewStack.push({ viewId: viewId, scrollY: 0, opts: opts });
        // chat-detail / game-detail are stack-only sentinel views handled
        // via class toggles; real views dispatch through switchView.
        var classToggle = CLASS_TOGGLE_VIEWS[viewId];
        if (classToggle) {
            classToggle(false);
        } else {
            if (typeof switchView === 'function') switchView(viewId, opts);
        }
    };

    // The page each stack-only view shows, over the list it was opened from (for the back swipe).
    var CLASS_TOGGLE_PAGES = {
        'chat-detail': ['#lxmf-chat-area', '.lxmf-layout > .lxmf-sidebar'],
        'game-detail': ['#games-detail', '.games-layout > .games-pane'],
        'channel-detail': ['#channels-layout > .channel-room-pane', '#channels-layout > .channels-sidebar']
    };

    V.pages = function(viewId) {
        var pages = CLASS_TOGGLE_PAGES[viewId];
        return pages ? { top: document.querySelector(pages[0]), under: document.querySelector(pages[1]) } : null;
    };

    // opts.transition: 'none' when a back swipe has already moved the pages.
    V.pop = function(opts) {
        opts = opts || {};
        if (RS._viewStack.length <= 1) return;
        var popped = RS._viewStack.pop();
        var prev = RS._viewStack[RS._viewStack.length - 1];

        var classOff = CLASS_TOGGLE_VIEWS[popped.viewId];
        if (classOff) {
            classOff(true);
            if (popped.viewId === 'chat-detail' && typeof _onChatDetailExit === 'function') {
                _onChatDetailExit(popped);
            }
            if (popped.viewId === 'channel-detail' && typeof _onChannelDetailExit === 'function') {
                _onChannelDetailExit(popped);
            }
            if (typeof opts.onPop === 'function') opts.onPop();
            return;
        }

        if (typeof switchView === 'function') {
            switchView(prev.viewId, { back: true, transition: opts.transition });
            // _animateViewSwitch is async — defer scroll restore one frame.
            requestAnimationFrame(function() {
                var prevEl = document.getElementById('view-' + prev.viewId);
                if (prevEl) prevEl.scrollTop = prev.scrollY;
            });
        }
        if (typeof opts.onPop === 'function') opts.onPop();
    };

    // Back (a Back button, the system Back): a stack page leaves over its list as the back swipe
    // moves it, and pops once it has gone. Always handled while there is something to close.
    V.back = function() {
        var top = V.top();
        if (RS._viewStack.length <= 1) return false;
        var pages = V.pages(top.viewId);
        if (!pages || !pages.top || !RS.gestures || typeof RS.gestures.popPage !== 'function') {
            V.pop();
            return true;
        }
        RS.gestures.popPage({
            top: pages.top,
            under: pages.under,
            commit: function() { if (V.top() === top) V.pop({ transition: 'none' }); }
        });
        return true;
    };

    V.replace = function(viewId, opts) {
        opts = opts || {};
        if (RS._viewStack.length === 0) {
            RS._viewStack.push({ viewId: viewId, scrollY: 0, opts: opts });
        } else {
            RS._viewStack[RS._viewStack.length - 1] = { viewId: viewId, scrollY: 0, opts: opts };
        }
        if (!CLASS_TOGGLE_VIEWS[viewId]) {
            if (typeof switchView === 'function') switchView(viewId, opts);
        }
    };

    V.depth = function() { return RS._viewStack.length; };

    V.top = function() {
        var s = RS._viewStack;
        return s.length ? s[s.length - 1] : null;
    };

    // The entry a pop returns to.
    V.below = function() {
        var s = RS._viewStack;
        return s.length > 1 ? s[s.length - 2] : null;
    };
})();
