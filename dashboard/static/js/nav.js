var currentView = 'dashboard';
var _messageUnreadSources = { direct: 0, channels: 0 };

// Direct LXMF and Channels have distinct destinations and attention indicators.
// Keep one source-aware reducer so asynchronous listeners cannot hide the
// other surface's state.
function setMessageUnreadSource(source, count) {
    if (source !== 'direct' && source !== 'channels') return;
    count = Number(count);
    if (!Number.isFinite(count) || count < 0) count = 0;
    count = Math.floor(count);
    _messageUnreadSources[source] = count;

    var direct = _messageUnreadSources.direct;
    var channels = _messageUnreadSources.channels;
    ['nav-unread-dot', 'bb-unread'].forEach(function(id) {
        var dot = document.getElementById(id);
        if (dot) dot.hidden = direct <= 0;
    });
    ['nav-channels-unread', 'bb-channels-unread'].forEach(function(id) {
        var dot = document.getElementById(id);
        if (dot) dot.hidden = channels <= 0;
    });
    var directTab = document.querySelector('#bottom-bar .ui-tab[data-view="message"]');
    if (directTab) directTab.setAttribute('aria-label', 'Messages' + (direct > 0 ? ', ' + direct + ' unread' : ''));
    var channelsTab = document.querySelector('#bottom-bar .ui-tab[data-view="channels"]');
    if (channelsTab) channelsTab.setAttribute('aria-label', 'Channels' + (channels > 0 ? ', ' + channels + ' unread' : ''));
    _syncUnreadBadge(direct + channels);
}

// The app icon carries what the dots count (macOS Dock, Linux launchers); sent only when it changes.
var _unreadBadgeSent = null;
function _syncUnreadBadge(count) {
    if (!window.__RATSPEAK_DESKTOP__ || count === _unreadBadgeSent || !window.RS || !RS.invoke) return;
    _unreadBadgeSent = count;
    Promise.resolve(RS.invoke('set_unread_badge', { count: count })).catch(function() { _unreadBadgeSent = null; });
}
window.setMessageUnreadSource = setMessageUnreadSource;
// Activity lives in Ratspeak Core.
var VIEWS = ['dashboard', 'message', 'channels', 'calls', 'contacts', 'identity', 'peers', 'games', 'settings'];

// Tab-bar destinations use replaceState; MORE_VIEWS open from the Menu tab's sheet.
var TAB_VIEWS = ['peers', 'message', 'channels', 'calls', 'contacts', 'identity', 'games', 'settings'];
var PRIMARY_TAB_VIEWS = ['peers', 'message', 'channels'];
var MORE_VIEWS = ['calls', 'contacts', 'identity', 'games', 'settings'];
var MOBILE_TAB_SLOTS = ['peers', 'message', 'channels'];
var _lastPrimaryView = 'peers';
try {
    var _savedPrimaryView = localStorage.getItem('ratspeak_last_primary_view');
    if (PRIMARY_TAB_VIEWS.indexOf(_savedPrimaryView) !== -1) _lastPrimaryView = _savedPrimaryView;
} catch(e) {}

function _mobileTabSlot(viewId) {
    return MORE_VIEWS.indexOf(viewId) !== -1 ? 'menu' : viewId;
}

// The tabs a swipe moves between (the Menu tab opens a sheet).
function _mobileTabSlots() {
    return MOBILE_TAB_SLOTS.filter(function(view) {
        var tab = document.querySelector('#bottom-bar .ui-tab[data-view="' + view + '"]');
        return !!tab && !tab.hidden;
    });
}

function _rememberPrimaryView(viewId) {
    if (PRIMARY_TAB_VIEWS.indexOf(viewId) === -1) return;
    _lastPrimaryView = viewId;
    try { localStorage.setItem('ratspeak_last_primary_view', viewId); } catch(e) {}
}

function _lastPrimaryTabView() {
    if (PRIMARY_TAB_VIEWS.indexOf(_lastPrimaryView) !== -1) return _lastPrimaryView;
    return 'peers';
}

// A view that is a list and a detail on a phone: Back closes the detail before leaving the view.
// Level: { pane, active(), close(), capture() -> token, restore(token), reset() }.
var VIEW_DETAIL_LEVELS = {
    settings: {
        pane: '#view-settings .settings-detail-pane',
        active: function() { return typeof isSettingsMobileDetailActive === 'function' && isSettingsMobileDetailActive(); },
        close: function() { if (typeof showSettingsMobileSectionIndex === 'function') showSettingsMobileSectionIndex(); },
        capture: function() { return typeof _settingsShownPanelId === 'string' && _settingsShownPanelId ? _settingsShownPanelId : null; },
        restore: function(panelId) {
            if (typeof selectSettingsSection === 'function') selectSettingsSection(panelId, { showMobileDetail: true, skipStore: true });
        },
        reset: function() { if (typeof showSettingsMobileSectionIndex === 'function') showSettingsMobileSectionIndex({ restoreFocus: false }); }
    }
};

function _activeViewDetail() {
    var level = VIEW_DETAIL_LEVELS[currentView];
    return level && level.active() ? level : null;
}

function _viewDetailSwipeActive() {
    return !!_activeViewDetail();
}

// Where each More destination was opened from, so Back returns there rather than to the last tab.
var _viewTrail = [];
var _viewTrailStarted = false;
var VIEW_TRAIL_MAX = 12;

function _recordViewTrail(fromView, toView, opts) {
    // The first switch is the landing, not a visit.
    if (!_viewTrailStarted) { _viewTrailStarted = true; return; }
    if (MORE_VIEWS.indexOf(toView) === -1) { _viewTrail = []; return; }
    for (var i = 0; i < _viewTrail.length; i++) {
        if (_viewTrail[i].view === toView) { _viewTrail.length = i; return; }
    }
    if (opts.back || fromView === toView) return;
    var level = VIEW_DETAIL_LEVELS[fromView];
    _viewTrail.push({ view: fromView, detail: level && level.active() ? level.capture() : null });
    if (_viewTrail.length > VIEW_TRAIL_MAX) _viewTrail.shift();
}

// A visit opens a view at its list; Back reopens the detail it was left on.
function _prepareViewDetail(viewId, opts) {
    var level = VIEW_DETAIL_LEVELS[viewId];
    _pendingDetailRestore = null;
    if (!level) return;
    if (opts.back && opts.detail != null) {
        level.restore(opts.detail);
        _pendingDetailRestore = { view: viewId, detail: opts.detail };
    } else {
        level.reset();
    }
}

// Legacy hashes that predate the current view names.
var VIEW_ALIASES = {
    'eventlog': 'dashboard',
    // Profile is the identity view's name; its id stays.
    'profile': 'identity',
    // The Network tab went to the status component.
    'network': 'peers'
};

function _normalizeViewId(viewId) {
    var normalized = String(viewId || '').replace(/^#/, '');
    if (VIEW_ALIASES[normalized]) normalized = VIEW_ALIASES[normalized];
    if (VIEWS.indexOf(normalized) === -1) return null;
    // A destination whose screen is not in this build is not a destination.
    return document.getElementById('view-' + normalized) ? normalized : null;
}

function _viewForNavigationSurface(viewId) {
    var normalized = _normalizeViewId(viewId);
    if (normalized === 'dashboard' &&
        typeof appUsesMobileNavigation === 'function' &&
        appUsesMobileNavigation()) {
        return 'peers';
    }
    return normalized;
}

function _resolveInitialView() {
    var hashView = _viewForNavigationSurface(window.location.hash);
    if (hashView) return hashView;
    if (typeof appUsesMobileNavigation === 'function' && appUsesMobileNavigation()) {
        return 'peers';
    }
    var saved = null;
    try { saved = localStorage.getItem('ratspeak_view'); } catch(e) {}
    return _viewForNavigationSurface(saved) ||
        (typeof appLandingView === 'function' ? appLandingView() : 'dashboard');
}

var _navTransitioning = false;
var _navInitialLoad = true;
var _mobileNavigationBlockedUntil = 0;

var TRANSITION_CLASSES = ['entering', 'exiting', 'slide-in-right', 'slide-out-left', 'slide-in-left', 'slide-out-right'];

var _prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (window.matchMedia) {
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', function(e) {
        _prefersReducedMotion = e.matches;
    });
}

function _mobileBlockingOverlayOpen() {
    return !!document.querySelector(
        '.bottom-sheet.open, .bottom-sheet-overlay.active, .ui-modal:not([hidden]), .ui-pop, ' +
        '.modal-overlay.active, .game-modal-overlay, .block-list-overlay, ' +
        '#rs-image-viewer.open, .action-popover.open, ' +
        '[class*="-scrim"].active, .channels-layout.members-open'
    );
}

function _isMobileNavigationBlocked() {
    return isMobile() && (
        Date.now() < _mobileNavigationBlockedUntil ||
        _mobileBlockingOverlayOpen()
    );
}

function blockMobileNavigation(ms) {
    if (!isMobile()) return;
    var until = Date.now() + Math.max(0, ms || 0);
    if (until > _mobileNavigationBlockedUntil) _mobileNavigationBlockedUntil = until;
}

window.RS = window.RS || {};
window.RS.blockMobileNavigation = blockMobileNavigation;
window.RS.isMobileNavigationBlocked = _isMobileNavigationBlocked;

// One vibration setting for every app, stored in the host; this mirrors it.
var _hapticsEnabled = false;

function getHapticsEnabled() {
    return _hapticsEnabled;
}

function adoptHapticsEnabled(enabled) {
    _hapticsEnabled = enabled === true;
}

function setHapticsEnabled(enabled) {
    _hapticsEnabled = !!enabled;
    return RS.invoke('set_haptics_enabled', { enabled: _hapticsEnabled }).catch(function() {});
}

// Ratspeak 1.x kept the choice in this window's storage; hand it to the host once.
(function adoptLegacyHapticsChoice() {
    var key = 'rs-haptics-enabled';
    var legacy = null;
    try { legacy = localStorage.getItem(key); } catch (e) {}
    if (legacy === null) return;
    function forget() {
        try { localStorage.removeItem(key); } catch (e) {}
    }
    if (legacy !== '1') {
        forget();
        return;
    }
    RS.invoke('set_haptics_enabled', { enabled: true }).then(function() {
        adoptHapticsEnabled(true);
        forget();
    }, function() {});
})();

window.RS.haptics = window.RS.haptics || {};
window.RS.haptics.isEnabled = getHapticsEnabled;
window.RS.haptics.setEnabled = setHapticsEnabled;
window.getHapticsEnabled = getHapticsEnabled;
window.setHapticsEnabled = setHapticsEnabled;

// Accepts semantic names, duration-ish intensity numbers, or a vibration-style
// pattern array. Mobile routes through tauri-plugin-haptics on both iOS and
// Android; browser fallback uses navigator.vibrate.
function haptic(pattern) {
    if (!getHapticsEnabled()) return;
    if (!isTauriMobile()) {
        if (navigator.vibrate) {
            var fallback = _hapticFallbackPattern(pattern);
            if (fallback !== null) navigator.vibrate(fallback);
        }
        return;
    }
    _dispatchHaptic(pattern);
}

function _dispatchHaptic(pattern) {
    if (typeof pattern === 'string') {
        var named = _nameToHapticStep(pattern);
        if (named) _fireHapticStep(named);
        return;
    }
    if (typeof pattern === 'number') {
        var step = _patternToHaptic(pattern);
        if (step) _fireHapticStep(step);
        return;
    }
    if (Array.isArray(pattern)) {
        // [vibrate_ms, gap_ms, ...] — iOS lacks pattern-array native support,
        // so decompose into a setTimeout chain of single feedback calls.
        var t = 0;
        for (var i = 0; i < pattern.length; i += 2) {
            var dur = pattern[i];
            var gap = pattern[i + 1] || 0;
            if (dur > 0) {
                var step = _patternToHaptic(dur);
                if (step) setTimeout(_fireHapticStep.bind(null, step), t);
            }
            t += dur + gap;
        }
    }
}

function _nameToHapticStep(name) {
    switch (name) {
        case 'selection':
            return { kind: 'selection' };
        case 'light':
        case 'impactLight':
            return { kind: 'impact', payload: { style: 'light' } };
        case 'medium':
        case 'impactMedium':
            return { kind: 'impact', payload: { style: 'medium' } };
        case 'heavy':
        case 'impactHeavy':
            return { kind: 'impact', payload: { style: 'heavy' } };
        case 'success':
            return { kind: 'notify', payload: { type: 'success' } };
        case 'warning':
            return { kind: 'notify', payload: { type: 'warning' } };
        case 'error':
            return { kind: 'notify', payload: { type: 'error' } };
        default:
            return null;
    }
}

function _hapticFallbackPattern(pattern) {
    if (typeof pattern === 'number' || Array.isArray(pattern)) return pattern;
    if (typeof pattern !== 'string') return null;
    var map = (window.RS && RS.gestures && RS.gestures.HAPTIC_DURATION_MAP) || {};
    return typeof map[pattern] === 'number' ? map[pattern] : null;
}

// Boundaries: ≤12 light, ≤22 medium, ≤35 heavy, 40+ error.
function _patternToHaptic(ms) {
    if (ms <= 12)  return { kind: 'impact',  payload: { style: 'light'  } };
    if (ms <= 22)  return { kind: 'impact',  payload: { style: 'medium' } };
    if (ms <= 35)  return { kind: 'impact',  payload: { style: 'heavy'  } };
    return         { kind: 'notify', payload: { type: 'error' } };
}

function _fireHapticStep(step) {
    try {
        var method = step.kind === 'impact'    ? 'impact_feedback'
                   : step.kind === 'notify'    ? 'notification_feedback'
                   : step.kind === 'vibrate'   ? 'vibrate'
                   :                             'selection_feedback';
        var payload = step.payload || {};
        var result = _rsHapticsInvoke(method, payload);
        if (result && typeof result.catch === 'function') result.catch(function() {});
    } catch (e) { /* swallow — haptics never block a gesture */ }
}

function _cleanTransitionClasses(el) {
    TRANSITION_CLASSES.forEach(function(cls) { el.classList.remove(cls); });
}

function _focusView(viewEl) {
    if (!viewEl) return;
    requestAnimationFrame(function() {
        var target = viewEl.querySelector('.panel-header, h2, h3, [tabindex="-1"].view-focus-target');
        if (target) {
            target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
        } else {
            viewEl.setAttribute('tabindex', '-1');
            viewEl.focus({ preventScroll: true });
        }
    });
}

function _animateViewSwitch(oldView, newView, transitionType) {
    if (!oldView || !newView || oldView === newView || !isCompactLayout()) {
        if (oldView) { oldView.classList.remove('active'); _cleanTransitionClasses(oldView); }
        if (newView) { newView.classList.add('active'); }
        return;
    }

    var enterCls, exitCls;
    if (transitionType === 'slide-right') {
        enterCls = 'slide-in-right';
        exitCls = 'slide-out-left';
    } else if (transitionType === 'slide-left') {
        enterCls = 'slide-in-left';
        exitCls = 'slide-out-right';
    } else {
        if (oldView) { oldView.classList.remove('active'); _cleanTransitionClasses(oldView); }
        if (newView) { newView.classList.add('active'); }
        return;
    }

    _navTransitioning = true;

    newView.classList.add('active', 'entering', enterCls);
    oldView.classList.add('exiting', exitCls);

    var cleaned = false;
    function cleanup() {
        if (cleaned) return;
        cleaned = true;
        oldView.classList.remove('active');
        _cleanTransitionClasses(oldView);
        _cleanTransitionClasses(newView);
        _navTransitioning = false;
        _focusView(newView);
    }

    newView.addEventListener('animationend', cleanup, { once: true });
    // Fallback if animationend is swallowed (background tab, reduced motion).
    setTimeout(cleanup, 350);
}

// One selected look: the fill on the sidebar item (and you, on Identity); the accent tab on a phone.
// A Menu destination makes the Menu tab current, and its row in the sheet.
function _markNavigation(viewId) {
    var mobileSlot = _mobileTabSlot(viewId);
    document.querySelectorAll('#sidebar .ui-nav-item[data-view], #bottom-sheet [data-view]').forEach(function(item) {
        if (item.dataset.view === viewId) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    });
    document.querySelectorAll('#bottom-bar .ui-tab').forEach(function(tab) {
        var slot = tab.classList.contains('shell-tab-menu') ? 'menu' : tab.dataset.view;
        if (slot === mobileSlot) tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
    });
}

function switchView(viewId, opts) {
    viewId = _viewForNavigationSurface(viewId) ||
        (typeof appLandingView === 'function' ? appLandingView() : 'dashboard');
    if (viewId === currentView && !_navInitialLoad) return;
    if (_navTransitioning) return;

    opts = opts || {};
    var previousView = currentView;
    var oldEl = document.getElementById('view-' + previousView);
    var newEl = document.getElementById('view-' + viewId);

    var transitionType = 'fade';
    if (!_navInitialLoad && isCompactLayout()) {
        if (opts.transition) {
            transitionType = opts.transition;
        } else if (opts.back) {
            transitionType = 'slide-left';
        } else if (TAB_VIEWS.indexOf(viewId) !== -1 && TAB_VIEWS.indexOf(previousView) !== -1) {
            // Native-feeling tab-to-tab: no animation.
            transitionType = null;
        }
    }

    if (_navInitialLoad || transitionType === 'none') {
        transitionType = null;
    }

    _recordViewTrail(previousView, viewId, opts);
    _prepareViewDetail(viewId, opts);

    VIEWS.forEach(function(v) {
        var el = document.getElementById('view-' + v);
        if (el && el !== oldEl && el !== newEl) {
            el.classList.remove('active');
            _cleanTransitionClasses(el);
        }
    });

    if (transitionType && !_navInitialLoad) {
        _animateViewSwitch(oldEl, newEl, transitionType);
    } else {
        if (oldEl) { oldEl.classList.remove('active'); _cleanTransitionClasses(oldEl); }
        if (newEl) newEl.classList.add('active');
    }

    _markNavigation(viewId);
    _rememberPrimaryView(viewId);

    // Dismiss keyboard so new view doesn't inherit stale focus/viewport.
    var active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        active.blur();
    }

    ['peers-search', 'contacts-search', 'msg-search-input', 'calls-search'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el && el.value) {
            el.value = '';
            el.dispatchEvent(new Event('input'));
        }
    });
    if (previousView === 'message' && viewId !== 'message') {
        if (typeof _removeGhostRow === 'function') _removeGhostRow();
        if (typeof window._closeFabDial === 'function') window._closeFabDial();
        // Pop chat-detail so view-chat-detail body/layout classes clear.
        var top = RS.viewStack.top();
        if (top && top.viewId === 'chat-detail') RS.viewStack.pop();
    }

    if (previousView === 'channels' && viewId !== 'channels') {
        var topChannel = RS.viewStack.top();
        if (topChannel && topChannel.viewId === 'channel-detail') RS.viewStack.pop();
        if (typeof channelsCloseMemberPane === 'function') channelsCloseMemberPane();
    }

    if (previousView === 'games' && viewId !== 'games') {
        var topGame = RS.viewStack.top();
        if (topGame && topGame.viewId === 'game-detail') RS.viewStack.pop();
    }

    currentView = viewId;
    // The sidebar's call card hides on Calls and over a conversation; it follows the view.
    if (typeof renderVoiceUi === 'function') renderVoiceUi();

    if (!opts.skipHistory) {
        var historyMethod = 'replaceState';
        if (opts.pushState) {
            historyMethod = 'pushState';
        } else if (TAB_VIEWS.indexOf(viewId) !== -1) {
            historyMethod = 'replaceState';
        }
        history[historyMethod]({ view: viewId }, '', '#' + viewId);
    }

    try { localStorage.setItem('ratspeak_view', viewId); } catch(e) {}

    // Defer lifecycle past animation so heavy renders don't fight outgoing frame.
    if (transitionType && !_navInitialLoad && newEl) {
        var _lcFired = false;
        function _fireLc() {
            if (_lcFired) return;
            _lcFired = true;
            if (currentView !== viewId) return;
            _fireViewLifecycle(viewId);
        }
        newEl.addEventListener('animationend', _fireLc, { once: true });
        setTimeout(_fireLc, 400);
    } else {
        _fireViewLifecycle(viewId);
    }
}

// `dirty`: the view's layout changed while hidden, so it re-measures on entry.
var VIEW_LIFECYCLE = {
    dashboard: function(dirty) {
        if (typeof renderDashboardRecentMessages === 'function') renderDashboardRecentMessages();
        if (typeof loadConversations === 'function') loadConversations();
        if (typeof renderDashboardSummaries === 'function' && typeof lastReach !== 'undefined' && lastReach) renderDashboardSummaries(lastReach);
    },

    settings: function() {
        if (typeof initThemeToggle === 'function') initThemeToggle();
        if (typeof initHapticsToggle === 'function') initHapticsToggle();
        if (typeof initPaperMessagesToggle === 'function') initPaperMessagesToggle();
        if (typeof initSettingsSectionNav === 'function') initSettingsSectionNav();
        // Settings is opened through switchView(). Bind backend-backed
        // controls from the real navigation lifecycle so a native radio change
        // cannot look selected without being persisted.
        if (typeof initWindowDecorationsToggle === 'function') initWindowDecorationsToggle();
        if (typeof initLoginItemToggle === 'function') initLoginItemToggle();
        if (typeof initTrayIconToggle === 'function') initTrayIconToggle();
        if (typeof initCloseButtonToggle === 'function') initCloseButtonToggle();
        if (typeof initFirstRunSettings === 'function') initFirstRunSettings();
        if (typeof renderSettingsNetStatus === 'function') renderSettingsNetStatus();
    },

    identity: function() {
        if (typeof loadIdentities === 'function') loadIdentities();
    },

    calls: function() {
        if (RS.calls) RS.calls.enter();
    },

    games: function() {
        if (typeof gamesTabLoad === 'function') gamesTabLoad();
    },

    peers: function(dirty) {
        if (dirty && typeof _invalidatePeerRowMetrics === 'function') _invalidatePeerRowMetrics();
        if (typeof initPeersView === 'function') requestAnimationFrame(initPeersView);
    },

    message: function() {
        // Cache-first; only re-fetch on stuck error state or empty initial load.
        var _convList = document.getElementById('lxmf-conversations-list');
        var _convStuck = _convList && !!_convList.querySelector('[data-list-state="error"]');
        if (_convStuck && typeof loadConversationsForce === 'function') {
            loadConversationsForce();
        } else if (typeof lxmfConversations !== 'undefined' && lxmfConversations.length > 0) {
            if (typeof _renderConversationsFromCache === 'function') {
                _renderConversationsFromCache(lxmfConversations);
            }
        } else if (typeof _conversationsFirstLoadDone !== 'undefined' && !_conversationsFirstLoadDone
                   && typeof loadConversations === 'function') {
            loadConversations();
        }
    },

    channels: function() {
        if (typeof channelsLoad === 'function') {
            Promise.resolve(channelsLoad()).then(function() {
                if (typeof channelsPrepareVisibleRead === 'function') {
                    channelsPrepareVisibleRead();
                }
                if (typeof channelsRefreshDirectory === 'function') {
                    channelsRefreshDirectory(false);
                }
            });
        }
    },

    contacts: function() {
        if (typeof contactsViewActivated === 'function') contactsViewActivated();
    }
};

function _fireViewLifecycle(viewId) {
    var dirty = !!_viewDirty[viewId];
    clearViewDirty(viewId);
    var handler = VIEW_LIFECYCLE[viewId];
    if (handler) handler(dirty);
    _restorePendingDetail(viewId);
    if (typeof _firstRunViewChanged === 'function') _firstRunViewChanged();
}

// Settings' lifecycle reopens its index; a detail restored by Back wins.
var _pendingDetailRestore = null;

function _restorePendingDetail(viewId) {
    if (!_pendingDetailRestore || _pendingDetailRestore.view !== viewId) return;
    var pending = _pendingDetailRestore;
    _pendingDetailRestore = null;
    VIEW_DETAIL_LEVELS[viewId].restore(pending.detail);
}

function _closeOpenBottomSheet() {
    if (window.RS && RS.kit && RS.kit.closeMenu && document.querySelector('.ui-pop:not(.msg-menu)')) {
        RS.kit.closeMenu();
        return true;
    }
    var openSheets = document.querySelectorAll('.rs-sheet-shell.open, .bottom-sheet.open');
    if (openSheets.length) {
        var topSheet = openSheets[openSheets.length - 1];
        if (typeof topSheet._ratspeakDismiss === 'function') {
            topSheet._ratspeakDismiss();
            return true;
        }
    }
    var more = document.getElementById('bottom-sheet-overlay');
    if (!more || more.hidden) return false;
    _closeMoreSheet();
    return true;
}

function _pushCurrentHistoryAnchor() {
    history.pushState({ view: currentView }, '', '#' + currentView);
}

function _handleAppBackNavigation(opts) {
    opts = opts || {};
    var fromPopState = opts.source === 'popstate';
    var state = opts.state || null;

    if (
        (window.RS && typeof RS.closeImageViewer === 'function' && RS.closeImageViewer()) ||
        (window.RS && typeof RS.closeMessageActionMenu === 'function' && RS.closeMessageActionMenu()) ||
        _closeOpenBottomSheet() ||
        (typeof channelsHandleMemberPaneBack === 'function' && channelsHandleMemberPaneBack())
    ) {
        if (fromPopState) _pushCurrentHistoryAnchor();
        return true;
    }

    // Only the view on screen: a detail left open in a hidden view must not swallow Back.
    var detail = _activeViewDetail();
    if (detail) {
        detail.close();
        if (fromPopState) _pushCurrentHistoryAnchor();
        return true;
    }

    // The view stack: a conversation, room or game leaves over its list as the back swipe moves it.
    if (RS.viewStack && typeof RS.viewStack.depth === 'function' && RS.viewStack.depth() > 1) {
        RS.viewStack.back();
        if (fromPopState) _pushCurrentHistoryAnchor();
        return true;
    }

    if (isCompactLayout() && MORE_VIEWS.indexOf(currentView) !== -1) {
        _backFromMoreView(fromPopState, state);
        return true;
    }

    return false;
}

// Where Back from a More destination goes: the screen it was opened from, else the last tab.
function _moreBackTarget(fromPopState, state) {
    var at = _viewTrail.length - 1;
    while (at >= 0 && _viewTrail[at].view === currentView) at--;
    var entry = at >= 0 ? _viewTrail[at] : null;
    var view = entry ? entry.view
        : (fromPopState && state && PRIMARY_TAB_VIEWS.indexOf(state.view) !== -1 ? state.view : _lastPrimaryTabView());
    return { at: at, entry: entry, view: view };
}

// opts.transition: 'none' when a back swipe has already moved the pages.
function _backFromMoreView(fromPopState, state, opts) {
    if (_navTransitioning) {
        if (fromPopState) _pushCurrentHistoryAnchor();
        return;
    }
    var target = _moreBackTarget(fromPopState, state);
    _viewTrail.length = Math.max(0, target.at);
    var entry = target.entry;
    switchView(target.view, {
        back: true,
        skipHistory: !!fromPopState,
        detail: entry ? entry.detail : null,
        transition: opts && opts.transition
    });
    // Still inside More: keep an entry so the next history Back reaches this handler.
    if (fromPopState && MORE_VIEWS.indexOf(currentView) !== -1) _pushCurrentHistoryAnchor();
}

window.RS = window.RS || {};
window.RS.nav = { registerDetail: function(viewId, level) { VIEW_DETAIL_LEVELS[viewId] = level; } };
window.RS.handleAppBackNavigation = _handleAppBackNavigation;
window.RS.handleAndroidBack = function() {
    return _handleAppBackNavigation({ source: 'android' });
};

function _initHistoryNavigation() {
    // Anchor prevents a back-swipe from landing on about:blank.
    history.replaceState({ view: currentView, anchor: true }, '', '#' + currentView);

    window.addEventListener('popstate', function(e) {
        var state = e.state;

        if (_handleAppBackNavigation({ source: 'popstate', state: state })) {
            return;
        }

        if (state && state.view && VIEWS.indexOf(state.view) !== -1) {
            switchView(state.view, { skipHistory: true, back: true });
        } else {
            // Re-push anchor so the WebView doesn't exit on next back.
            history.pushState({ view: currentView, anchor: true }, '', '#' + currentView);
        }
    });
}

function initSidebarCollapse() {
    var btn = document.getElementById('sidebar-collapse-btn');
    var sidebar = document.getElementById('sidebar');
    if (!btn || !sidebar) return;

    // Narrow desktop windows, including small screens the shell zooms out, use the icon rail.
    var narrow = window.matchMedia
        ? window.matchMedia('(min-width: ' + (RS.config.MOBILE_BREAKPOINT + 1) + 'px) and (max-width: 879px)')
        : null;

    function stored() {
        try { return localStorage.getItem('rs-sidebar-collapsed') === '1'; } catch(e) { return false; }
    }

    function apply() {
        var isCollapsed = stored() || !!(narrow && narrow.matches);
        sidebar.classList.toggle('collapsed', isCollapsed);
        var label = isCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }

    apply();
    if (narrow) narrow.addEventListener('change', apply);
    btn.addEventListener('click', function() {
        var next = !sidebar.classList.contains('collapsed');
        try { localStorage.setItem('rs-sidebar-collapsed', next ? '1' : '0'); } catch(e) {}
        apply();
    });
}

var _bbDidLongPress = false;

// Set by long-press completion; settings.js's authoritative IPC completion
// handler reads it to render the burst where the gesture happened.
var _pendingAnnounceOrigin = null;

function initBottomBar() {
    var bar = document.getElementById('bottom-bar');
    if (!bar) return;

    bar.querySelectorAll('.ui-tab[data-view]').forEach(function(item) {
        item.addEventListener('click', function(e) {
            e.preventDefault();
            if (_isMobileNavigationBlocked()) {
                e.stopPropagation();
                return;
            }
            if (_bbDidLongPress) { _bbDidLongPress = false; return; }
            // Tap haptic comes from RS.gestures.attachRipple (RIPPLE_SELECTORS).
            var view = this.dataset.view;
            if (view) switchView(view);
        });
        item.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.click();
            }
        });
    });
    // Menu opens its sheet; it never switches the view by itself.
    var menuTab = bar.querySelector('.shell-tab-menu');
    if (menuTab) menuTab.addEventListener('click', function(e) {
        e.preventDefault();
        if (_isMobileNavigationBlocked()) {
            e.stopPropagation();
            return;
        }
        if (_bbDidLongPress) { _bbDidLongPress = false; return; }
        _openMoreSheet(menuTab);
    });

    var DURATION = RS.gestures.LONG_PRESS_BOTTOM_BAR_MS;
    var DELAY = RS.gestures.LONG_PRESS_BOTTOM_BAR_DELAY_MS;
    var THRESHOLD_PROGRESS = 0.9;
    var ARC_R = 55;
    var ARC_C = 2 * Math.PI * ARC_R;  // ~345.58

    function _easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

    // Home-indicator inset: system swipe-home wins over long-press in that strip.
    // Read per touch; a resize listener forced a style pass on every IME step.
    function _sabPx() {
        return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0;
    }

    // Captured by closures so attachLongPress stays UI-agnostic.
    var ringEl = null;
    var arcEl = null;
    var saturated = false;

    function _disposeRing() {
        if (!ringEl) return;
        var stale = ringEl;
        ringEl = null;
        arcEl = null;
        saturated = false;
        // Only a visible ring (opacity:1 in onProgress) needs the cancel fade.
        if (stale.style.opacity === '1') {
            stale.classList.add('cancelling');
            setTimeout(function() { stale.remove(); }, 120);
        } else {
            stale.remove();
        }
    }

    RS.gestures.attachLongPress(bar, {
        duration: DURATION,
        delayMs: DELAY,
        // Skip when touch lands in the OS home-indicator strip or while gated.
        excludeZone: function(touch) {
            if (typeof _isHostGated === 'function' && _isHostGated()) return true;
            var sab = _sabPx();
            return sab > 0 && touch.clientY > window.innerHeight - sab;
        },
        // begin = at DELAY (ringProgress 0); almost = 70% through post-delay window.
        hapticStages: [
            { at: DELAY / DURATION,                                  level: 'light'  },
            { at: DELAY / DURATION + (1 - DELAY / DURATION) * 0.7,   level: 'medium' }
        ],
        onStart: function(e) {
            _bbDidLongPress = false;
            if (_prefersReducedMotion) return;
            var touch = e.touches[0];
            var ring = document.createElement('div');
            ring.className = 'hold-ring';
            ring.style.left = touch.clientX + 'px';
            ring.style.top = touch.clientY + 'px';
            ring.innerHTML =
                '<svg viewBox="0 0 120 120">' +
                    '<circle class="hold-ring-track" cx="60" cy="60" r="' + ARC_R + '"/>' +
                    '<circle class="hold-ring-arc" cx="60" cy="60" r="' + ARC_R + '" ' +
                        'stroke-dasharray="' + ARC_C + '" ' +
                        'stroke-dashoffset="' + ARC_C + '" ' +
                        'transform="rotate(-90 60 60)"/>' +
                '</svg>';
            document.body.appendChild(ring);
            ringEl = ring;
            arcEl = ring.querySelector('.hold-ring-arc');
            saturated = false;
        },
        onProgress: function(progress) {
            // Convert overall progress to ringProgress (0..1 over post-delay window).
            var ringProgress = Math.min(
                Math.max(0, (progress * DURATION - DELAY) / (DURATION - DELAY)),
                1
            );
            if (ringEl) {
                ringEl.style.opacity = '1';
                ringEl.style.setProperty('--hold-progress', _easeOutCubic(ringProgress));
            }
            if (arcEl) {
                // Linear time fill so the arc reads as a true progress meter.
                arcEl.setAttribute('stroke-dashoffset', String(ARC_C * (1 - ringProgress)));
            }
            if (!saturated && ringEl && ringProgress >= THRESHOLD_PROGRESS) {
                saturated = true;
                ringEl.classList.add('threshold-reached');
            }
        },
        onCancel: _disposeRing,
        onFire: function(touch) {
            _bbDidLongPress = true;

            // Staged hold already primed the gesture; fire with a firm, non-error pop.
            haptic('heavy');

            var hit = document.elementFromPoint(touch.clientX, touch.clientY);
            var bbItem = (hit && hit.closest) ? hit.closest('.ui-tab') : null;
            if (bbItem) {
                bbItem.classList.add('announcing');
                setTimeout(function() { bbItem.classList.remove('announcing'); }, 1500);
            }

            var origin = { el: bar, cx: touch.clientX, cy: touch.clientY, t: Date.now() };
            var fired = tryTriggerAnnounce();
            if (fired) {
                // settings.js plays the burst once the backend confirms success.
                _pendingAnnounceOrigin = origin;
            } else {
                // Frontend gate (rate-limit / no interface); dampened animation only.
                showAnnounceFailAnimation(origin.el, origin.cx, origin.cy);
            }
            _disposeRing();
        }
    });
}

function _wobbleCirclePath(r, seed) {
    var points = 8;
    var d = 'M';
    for (var i = 0; i <= points; i++) {
        var angle = (i % points) * (2 * Math.PI / points);
        var wobble = r * 0.06 * Math.sin(angle * 3 + seed * 2.3);
        var rr = r + wobble;
        var x = 60 + rr * Math.cos(angle);
        var y = 60 + rr * Math.sin(angle);
        if (i === 0) {
            d += x.toFixed(1) + ' ' + y.toFixed(1);
        } else {
            var prevAngle = ((i - 1) % points) * (2 * Math.PI / points);
            var prevWobble = r * 0.06 * Math.sin(prevAngle * 3 + seed * 2.3);
            var prevR = r + prevWobble;
            var step = 2 * Math.PI / points;
            var cpLen = (4 / 3) * Math.tan(step / 4);
            var cp1x = 60 + prevR * (Math.cos(prevAngle) - cpLen * Math.sin(prevAngle));
            var cp1y = 60 + prevR * (Math.sin(prevAngle) + cpLen * Math.cos(prevAngle));
            var cp2x = 60 + rr * (Math.cos(angle) + cpLen * Math.sin(angle));
            var cp2y = 60 + rr * (Math.sin(angle) - cpLen * Math.cos(angle));
            d += ' C' + cp1x.toFixed(1) + ' ' + cp1y.toFixed(1) +
                 ' ' + cp2x.toFixed(1) + ' ' + cp2y.toFixed(1) +
                 ' ' + x.toFixed(1) + ' ' + y.toFixed(1);
        }
    }
    return d + 'Z';
}

function showAnnounceAnimation(originEl, cx, cy) {
    if (!originEl || _prefersReducedMotion) return;
    if (cx === undefined || cy === undefined) {
        var rect = originEl.getBoundingClientRect();
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height / 2;
    }

    originEl.classList.add('announcing');
    setTimeout(function() { originEl.classList.remove('announcing'); }, 1500);

    var overlay = document.createElement('div');
    overlay.className = 'announce-overlay';
    overlay.style.setProperty('--ring-cx', cx + 'px');
    overlay.style.setProperty('--ring-cy', cy + 'px');

    // 3 rings, each with a unique wobbly SVG path
    for (var i = 0; i < 3; i++) {
        var ring = document.createElement('div');
        ring.className = 'announce-ring';
        ring.style.animationDelay = (i * 0.2) + 's';

        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 120 120');
        var path = document.createElementNS(ns, 'path');
        path.setAttribute('d', _wobbleCirclePath(55, i));
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'var(--accent)');
        path.setAttribute('stroke-width', '2.5');
        svg.appendChild(path);
        ring.appendChild(svg);

        overlay.appendChild(ring);
    }

    document.body.appendChild(overlay);
    setTimeout(function() { overlay.remove(); }, 2500);
}

// Subdued ring + head-shake when announce is rejected (rate-limited / offline).
function showAnnounceFailAnimation(originEl, cx, cy) {
    if (!originEl || _prefersReducedMotion) return;
    if (cx === undefined || cy === undefined) {
        var rect = originEl.getBoundingClientRect();
        cx = rect.left + rect.width / 2;
        cy = rect.top + rect.height / 2;
    }

    originEl.classList.add('announce-rejected');
    setTimeout(function() { originEl.classList.remove('announce-rejected'); }, 500);

    var overlay = document.createElement('div');
    overlay.className = 'announce-overlay';
    overlay.style.setProperty('--ring-cx', cx + 'px');
    overlay.style.setProperty('--ring-cy', cy + 'px');

    var ring = document.createElement('div');
    ring.className = 'announce-ring announce-ring-dampened';

    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', _wobbleCirclePath(55, 0));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'var(--text-muted)');
    path.setAttribute('stroke-width', '2');
    svg.appendChild(path);
    ring.appendChild(svg);
    overlay.appendChild(ring);

    document.body.appendChild(overlay);
    setTimeout(function() { overlay.remove(); }, 750);
}

// The phone's Menu sheet, from the Menu tab: you (Profile, and your contact card), Ratspeak Core (the
// network sheet, net_status.js), then Calls, Contacts, Games, and Settings.
var _moreTrigger = null;
function _openMoreSheet(trigger) {
    var modal = document.getElementById('bottom-sheet-overlay');
    var sheet = document.getElementById('bottom-sheet');
    if (!modal || !sheet || !modal.hidden) return;
    _renderMoreYou();
    modal.hidden = false;
    _moreTrigger = trigger || document.getElementById('bb-menu');
    if (_moreTrigger) _moreTrigger.setAttribute('aria-expanded', 'true');
    if (typeof _trapFocus === 'function') _trapFocus(sheet);
    // Push state so OS back closes the sheet before navigating.
    history.pushState({ view: currentView, sheet: true }, '', '#' + currentView);
}

function _closeMoreSheet() {
    var modal = document.getElementById('bottom-sheet-overlay');
    var sheet = document.getElementById('bottom-sheet');
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    if (_moreTrigger) _moreTrigger.setAttribute('aria-expanded', 'false');
    _moreTrigger = null;
    if (sheet && typeof _releaseFocus === 'function') _releaseFocus(sheet);
    if (sheet) { sheet.style.transform = ''; sheet.style.transition = ''; }
}

// The three tab roots' heads (phone): your face at the left opens your contact card; the right holds the
// network's tag while the network needs you (net_status.js).
var SHELL_HEAD_VIEWS = ['peers', 'message', 'channels'];
function initShellHeads() {
    SHELL_HEAD_VIEWS.forEach(function(view) {
        var head = document.querySelector('#view-' + view + ' .ui-pane-head');
        if (!head || head.querySelector('.shell-head-you')) return;
        head.insertAdjacentHTML('afterbegin', '<button type="button" class="shell-head-you" aria-label="Your contact card" aria-haspopup="dialog" aria-expanded="false">' +
            '<span class="ui-avatar ui-avatar--32" aria-hidden="true"></span></button>');
        head.insertAdjacentHTML('beforeend', '<div class="ui-pane-actions shell-head-actions shell-head-status">' +
            '<button type="button" class="ui-btn ui-btn--sm shell-net-tag is-reach-muted" aria-label="Network" aria-haspopup="dialog" aria-expanded="false" hidden>' +
            '<span class="ui-dot" aria-hidden="true"></span><span class="shell-net-tag-word"></span></button></div>');
    });
    _renderHeadFaces();
    _paintMenuTab();
}

// Your face opens your contact card, and Back, the scrim, or Close returns to it.
function _openYourCard(face) {
    if (typeof openActiveIdentityContactCard !== 'function') return;
    openActiveIdentityContactCard({ onClose: function() { face.setAttribute('aria-expanded', 'false'); } });
    if (document.querySelector('.contact-card-dialog')) face.setAttribute('aria-expanded', 'true');
}

function initBottomSheet() {
    var sheet = document.getElementById('bottom-sheet');
    var modal = document.getElementById('bottom-sheet-overlay');
    if (!sheet || !modal) return;
    sheet._ratspeakDismiss = _closeMoreSheet;

    document.addEventListener('click', function(e) {
        var face = e.target.closest && e.target.closest('.shell-head-you');
        if (!face) return;
        e.preventDefault();
        _openYourCard(face);
    });

    modal.addEventListener('click', function(e) {
        if (e.target === modal) _closeMoreSheet();
    });

    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && !modal.hidden) _closeMoreSheet();
    });

    // The sheet extends the tab bar; unfolding or resizing into the sidebar layout retires both.
    if (window.matchMedia) {
        window.matchMedia('(max-width: ' + RS.config.MOBILE_BREAKPOINT + 'px)').addEventListener('change', function(e) {
            if (!e.matches) _closeMoreSheet();
        });
    }

    sheet.querySelectorAll('[data-view]').forEach(function(item) {
        item.addEventListener('click', function(e) {
            e.preventDefault();
            var targetView = this.dataset.view;
            _closeMoreSheet();
            // Let the sheet go before switching views.
            setTimeout(function() {
                // The destination already on screen returns to its list.
                if (targetView === currentView) {
                    var level = VIEW_DETAIL_LEVELS[targetView];
                    if (level) level.reset();
                    history.replaceState({ view: currentView }, '', '#' + currentView);
                    return;
                }
                var isDrillDown = TAB_VIEWS.indexOf(targetView) === -1;
                switchView(targetView, {
                    pushState: isDrillDown,
                    transition: isDrillDown ? 'slide-right' : undefined
                });
            }, 50);
        });
    });

    var copy = document.getElementById('more-copy-address');
    if (copy) copy.addEventListener('click', function() {
        if (!_shellAddress || typeof RS.copyText !== 'function') return;
        Promise.resolve(RS.copyText(_shellAddress)).then(function(ok) {
            if (!ok) {
                if (typeof showToast === 'function') showToast('Could not copy your LXMF address', 'toast-error', 3000);
                return;
            }
            if (typeof showCopyConfirmationToast === 'function') showCopyConfirmationToast('LXMF address');
            copy.innerHTML = RS.kit.icon('check');
            clearTimeout(copy._rsCopiedTimer);
            copy._rsCopiedTimer = setTimeout(function() { copy.innerHTML = RS.kit.icon('copy'); }, 2000);
        });
    });

    var share = document.getElementById('more-share-card');
    if (share) share.addEventListener('click', function() {
        _closeMoreSheet();
        if (typeof openActiveIdentityContactCard === 'function') openActiveIdentityContactCard();
    });

    RS.gestures.attachDragDismiss(sheet, {
        axis: 'y',
        blockIfScrolled: true,
        scrim: modal,
        onCommit: _closeMoreSheet
    });
}

// You, in the sidebar foot (with your reach, net_status.js), the phone heads, and atop the Menu sheet.
var _shellAddress = '';
var _shellName = '';
function renderShellIdentity(hash, name) {
    if (!hash) return;
    var label = name || 'Unnamed';
    _shellAddress = hash;
    _shellName = label;
    var sidebarIcon = document.getElementById('sidebar-identity-icon');
    if (sidebarIcon) sidebarIcon.innerHTML = identityAvatar(hash, 32);
    var moreIcon = document.getElementById('more-identity-icon');
    if (moreIcon) moreIcon.innerHTML = identityAvatar(hash, 48);
    _renderHeadFaces();
    ['sidebar-identity-name', 'more-identity-name'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.textContent = label;
    });
    _renderMoreYou();
    var more = document.getElementById('more-identity');
    if (more) more.setAttribute('aria-label', label + ', open Profile');
    if (RS.netShell) RS.netShell.paint();
}
// The sheet's you: your status, else your address (8…8 fits beside its buttons on any phone).
function _renderMoreYou() {
    var sub = document.getElementById('more-identity-hash');
    if (!sub || !_shellAddress) return;
    var status = typeof _activeProfileStatus === 'string' ? _activeProfileStatus : '';
    sub.textContent = status || RS.kit.hash.mid(_shellAddress);
    sub.classList.toggle('ui-hash', !status);
}
function _renderHeadFaces() {
    if (!_shellAddress) return;
    document.querySelectorAll('.shell-head-you > .ui-avatar').forEach(function(face) {
        if (face.getAttribute('data-seed') === _shellAddress) return;
        face.setAttribute('data-seed', _shellAddress);
        face.innerHTML = identityAvatar(_shellAddress, 32);
    });
}
// Games waiting for you: a dot in the sidebar, the count in the Menu sheet, and the Menu tab's dot.
var _shellGamesWaiting = 0;
function setShellGamesWaiting(count) {
    count = Math.max(0, Math.floor(Number(count) || 0));
    _shellGamesWaiting = count;
    var dot = document.getElementById('nav-games-unread');
    if (dot) dot.hidden = count === 0;
    var badge = document.getElementById('bs-games-unread');
    if (badge) {
        badge.hidden = count === 0;
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.setAttribute('aria-label', count + ' waiting for you');
    }
    _paintMenuTab();
}
// The Menu tab carries the missed-call count (calls.js), else the games dot: never both.
var _shellMissedCalls = 0;
function setShellMissedCalls(count) {
    _shellMissedCalls = Math.max(0, Math.floor(Number(count) || 0));
    _paintMenuTab();
}
function _paintMenuTab() {
    var tab = document.getElementById('bb-menu');
    if (!tab) return;
    var missed = _shellMissedCalls, games = _shellGamesWaiting;
    var count = document.getElementById('bb-menu-count');
    if (count) {
        count.hidden = missed === 0;
        count.textContent = missed > 99 ? '99+' : String(missed);
    }
    var dot = document.getElementById('bb-menu-unread');
    if (dot) dot.hidden = missed > 0 || games === 0;
    tab.setAttribute('aria-label', 'Menu' + (missed ? ', ' + missed + ' missed call' + (missed === 1 ? '' : 's') : '') +
        (games ? ', Games has updates' : ''));
}

window.RS = window.RS || {};
RS.shell = { setIdentity: renderShellIdentity, setGamesWaiting: setShellGamesWaiting, setMissedCalls: setShellMissedCalls,
    openMenu: _openMoreSheet, openMore: _openMoreSheet, closeMore: _closeMoreSheet };

// Wires swipe-down + overlay-tap dismissal in one call.
function initSheetSwipeDismiss(sheetId, overlayId, closeFn) {
    var sheet = document.getElementById(sheetId);
    if (!sheet) return;
    var overlay = overlayId ? document.getElementById(overlayId) : null;
    var close = closeFn || function() {};
    sheet._ratspeakDismiss = close;
    if (overlay && !overlay._sheetDismissWired) {
        overlay.addEventListener('click', close);
        overlay._sheetDismissWired = true;
    }
    return RS.gestures.attachDragDismiss(sheet, {
        axis: 'y',
        blockIfScrolled: true,
        parallaxOverlay: overlay,
        onCommit: close
    });
}

var _waitingForKeyboard = false;
var _keyboardStableTimer = null;
var _focusedFieldRevealFrame = null;
var _maxViewportHeight = 0;
// A viewport unchanged for this long has finished a multi-step IME resize.
var KEYBOARD_SETTLE_MS = 100;

function _visualViewportGeometry(visualHeight, offsetTop, pageTop, bodyTop, scrollTop) {
    var normalizedScroll = Math.max(0, Number(scrollTop) || 0);
    var reportedOffset = Math.max(0, Number(offsetTop) || 0);
    var pageOffset = Math.max(0, (Number(pageTop) || 0) - normalizedScroll);
    var renderedBodyOffset = Math.max(0, -(Number(bodyTop) || 0) - normalizedScroll);
    return {
        height: Math.max(0, Number(visualHeight) || 0),
        offset: Math.max(reportedOffset, pageOffset, renderedBodyOffset)
    };
}

function _keyboardViewportMetrics(innerHeight, visualHeight, offsetTop, maxViewportHeight) {
    var keyboardHeight = innerHeight - visualHeight;
    var heightDrop = maxViewportHeight > 0 ? maxViewportHeight - visualHeight : 0;
    var open = keyboardHeight > 150 || heightDrop > 150;
    return {
        open: open,
        inset: open ? Math.max(0, innerHeight - visualHeight - (offsetTop || 0)) : 0
    };
}

// The layout height fixed sheets sit in. iOS never shrinks it for the keyboard, but as the
// composer takes focus WKWebView briefly reports innerHeight at the shrunk height and sends no
// event when it recovers, so measure from the full height there. Elsewhere the layout really shrinks.
function _sheetLayoutHeight(innerHeight, maxViewportHeight, ios) {
    return ios ? Math.max(innerHeight, maxViewportHeight || 0) : innerHeight;
}

// IME resizes come in steps: open on the first past the threshold, close at full height or once settled.
function _keyboardOpenAfterResize(wasOpen, innerHeight, visualHeight, maxViewportHeight, settled) {
    if (_keyboardViewportMetrics(innerHeight, visualHeight, 0, maxViewportHeight).open) return true;
    return wasOpen && !settled && visualHeight < maxViewportHeight - 1;
}

// A root custom property write restyles the whole page; the inline read is free.
function _setRootStyleProperty(name, value) {
    var style = document.documentElement.style;
    if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
}

function _revealFocusedSheetField(el) {
    if (!el || document.activeElement !== el) return;
    var sheet = el.closest && el.closest('.bottom-sheet.open');
    if (!sheet) {
        el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        return;
    }

    var scrollOwner = el.closest('.bottom-sheet-body') || sheet;
    var ownerRect = scrollOwner.getBoundingClientRect();
    var fieldRect = el.getBoundingClientRect();
    var visibleBottom = window.visualViewport
        ? window.visualViewport.offsetTop + window.visualViewport.height
        : window.innerHeight;
    var ownerBottom = Math.min(ownerRect.bottom, visibleBottom);
    var edge = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--space-6')
    ) || 0;
    if (fieldRect.bottom > ownerBottom - edge) {
        scrollOwner.scrollTop += fieldRect.bottom - ownerBottom + edge;
    } else if (fieldRect.top < ownerRect.top + edge) {
        scrollOwner.scrollTop -= ownerRect.top + edge - fieldRect.top;
    }
}

function _scheduleFocusedFieldReveal(el) {
    if (_focusedFieldRevealFrame) cancelAnimationFrame(_focusedFieldRevealFrame);
    _focusedFieldRevealFrame = requestAnimationFrame(function() {
        _focusedFieldRevealFrame = null;
        _revealFocusedSheetField(el);
    });
}

function _chatMessagesForKeyboard() {
    return document.body.classList.contains('view-channel-detail')
        ? document.getElementById('channel-transcript')
        : document.getElementById('lxmf-messages');
}

function _chatMessagesNearBottomForKeyboard() {
    var msgContainer = _chatMessagesForKeyboard();
    if (!msgContainer) return true;
    return RS.chatScroll.nearBottom(msgContainer);
}

function _chatMessagesFollowingForKeyboard() {
    var msgContainer = _chatMessagesForKeyboard();
    if (!msgContainer) return true;
    return RS.chatScroll.isFollowing(msgContainer);
}

function _pinChatMessagesToBottomForKeyboard() {
    var msgContainer = _chatMessagesForKeyboard();
    if (!msgContainer) return;
    RS.chatScroll.pinToBottom(msgContainer);
}

function initKeyboardDetection() {
    var bar = document.getElementById('bottom-bar');
    document.documentElement.setAttribute(
        'data-keyboard-platform',
        isIOS() ? 'ios' : (isAndroid() ? 'android' : 'other')
    );
    if (!window.visualViewport) return;

    var _prevKeyboardOpen = false;
    var _fullAppHeight = 0;
    var _viewportFrame = null;
    var _viewportFramePending = false;
    var _viewportOffsetTop = window.visualViewport.offsetTop;

    function setKeyboardOpen(open) {
        if (open === _prevKeyboardOpen) return;
        _prevKeyboardOpen = open;
        if (bar) bar.classList.toggle('keyboard-open', open);
        document.documentElement.classList.toggle('keyboard-open', open);
    }

    // Android: IME padding resizes WebView; geometry is read before any write.
    function applyViewport(settled) {
        var currentHeight = window.visualViewport.height;
        var innerHeight = window.innerHeight;
        var mobile = isMobile();
        if (currentHeight > _maxViewportHeight) _maxViewportHeight = currentHeight;
        var inConversationDetail =
            document.body.classList.contains('view-chat-detail') ||
            document.body.classList.contains('view-channel-detail');
        var keyboardOpen = _keyboardOpenAfterResize(
            _prevKeyboardOpen, innerHeight, currentHeight, _maxViewportHeight, settled);
        var documentScrolled = mobile && keyboardOpen && inConversationDetail &&
            (window.scrollY > 0 || document.documentElement.scrollTop > 0);

        if (mobile) {
            if (!keyboardOpen) _fullAppHeight = currentHeight;
            // Outside chat: leave --app-height alone so other inputs don't reflow.
            if (!keyboardOpen || inConversationDetail) {
                _setRootStyleProperty('--app-height', currentHeight + 'px');
            }
            if (documentScrolled) window.scrollTo(0, 0);
        }
        setKeyboardOpen(keyboardOpen);

        clearTimeout(_keyboardStableTimer);
        if (!settled) {
            _keyboardStableTimer = setTimeout(function() { applyViewport(true); }, KEYBOARD_SETTLE_MS);
        }
        if (!_waitingForKeyboard) return;
        if (keyboardOpen) _pinChatMessagesToBottomForKeyboard();
        if (settled) _waitingForKeyboard = false;
    }

    // Apply in the event (a rAF paints a frame of old layout at the new size); coalesce the rest.
    function scheduleViewport() {
        if (_viewportFrame !== null) {
            _viewportFramePending = true;
            return;
        }
        applyViewport(false);
        _viewportFrame = requestAnimationFrame(function() {
            _viewportFrame = null;
            if (!_viewportFramePending) return;
            _viewportFramePending = false;
            applyViewport(false);
        });
    }

    function onResize() {
        if (!isIOS()) {
            scheduleViewport();
            return;
        }
        var vv = window.visualViewport;
        var currentHeight = vv.height;

        if (currentHeight > _maxViewportHeight) {
            _maxViewportHeight = currentHeight;
        }

        var inConversationDetail =
            document.body.classList.contains('view-chat-detail') ||
            document.body.classList.contains('view-channel-detail');
        var activeComposer = document.activeElement;
        // Capture intent before changing viewport geometry. A smaller viewport
        // can create a large bottom gap without the user scrolling at all.
        var followIOSChat = inConversationDetail && activeComposer &&
            _isChatComposerField(activeComposer) &&
            _chatMessagesFollowingForKeyboard();

        var documentScroll = Math.max(
            Number(window.scrollY) || 0,
            Number(document.documentElement.scrollTop) || 0
        );
        if (inConversationDetail && documentScroll > 0) {
            window.scrollTo(0, 0);
            documentScroll = Math.max(
                Number(window.scrollY) || 0,
                Number(document.documentElement.scrollTop) || 0
            );
        }
        var bodyRect = document.body.getBoundingClientRect();
        var visualGeometry = _visualViewportGeometry(
            currentHeight,
            vv.offsetTop,
            vv.pageTop,
            bodyRect.top,
            documentScroll
        );

        // WKWebView can report offsetTop late, so use the effective
        // rendered offset when anchoring fixed sheets and conversations.
        var keyboardMetrics = _keyboardViewportMetrics(
            _sheetLayoutHeight(window.innerHeight, _maxViewportHeight, typeof isIOS === 'function' && isIOS()),
            currentHeight,
            visualGeometry.offset,
            _maxViewportHeight
        );
        var keyboardOpen = keyboardMetrics.open;

        // Fixed sheets are laid out against WKWebView's layout viewport,
        // while the keyboard reduces the visual viewport. Publish both
        // measurements so every canonical form sheet can stay above the
        // IME instead of relying on device-specific offsets.
        document.documentElement.style.setProperty('--visual-viewport-height', currentHeight + 'px');
        document.documentElement.style.setProperty('--visual-viewport-top', visualGeometry.offset + 'px');
        document.documentElement.style.setProperty('--keyboard-inset', keyboardMetrics.inset + 'px');
        if (keyboardOpen && inConversationDetail) {
            // Size and anchor the whole conversation to the visual
            // viewport. On iOS 26 WKWebView can pan the rendered body while
            // scrollTop remains zero; height alone leaves the composer
            // behind the keyboard, so the effective top offset is required.
            document.documentElement.style.setProperty('--app-height', currentHeight + 'px');
        } else if (!keyboardOpen) {
            _fullAppHeight = currentHeight;
            document.documentElement.style.setProperty('--app-height', currentHeight + 'px');
        }
        // Outside chat: leave --app-height alone so other inputs don't reflow.

        if (keyboardOpen) {
            if (bar) bar.classList.add('keyboard-open');
            document.documentElement.classList.add('keyboard-open');

            var active = document.activeElement;
            if (active && active.closest && active.closest('.bottom-sheet.open')) {
                _scheduleFocusedFieldReveal(active);
            }
        } else {
            if (bar) bar.classList.remove('keyboard-open');
            document.documentElement.classList.remove('keyboard-open');
        }

        _prevKeyboardOpen = keyboardOpen;
        // Every iOS viewport adjustment uses the shared cancellable scroll
        // controller, including late keyboard/accessory-bar changes. A real
        // history scroll owns followLatest and cancels its pending pins.
        if (followIOSChat) _pinChatMessagesToBottomForKeyboard();
    }

    window.visualViewport.addEventListener('resize', onResize);
    if (isIOS()) window.addEventListener('resize', onResize);
    window.visualViewport.addEventListener('scroll', function() {
        if (!isIOS()) {
            // A scroll without an offset change cannot move the conversation.
            var offsetTop = window.visualViewport.offsetTop;
            if (offsetTop === _viewportOffsetTop) return;
            _viewportOffsetTop = offsetTop;
            scheduleViewport();
            return;
        }
        // Pin scroll while chat keyboard is open; WKWebView otherwise scrolls
        // the header behind the notch as the viewport pans.
        var inConversationDetail =
            document.body.classList.contains('view-chat-detail') ||
            document.body.classList.contains('view-channel-detail');
        if (document.documentElement.classList.contains('keyboard-open') &&
                inConversationDetail) {
            if (window.scrollY > 0 || document.documentElement.scrollTop > 0) {
                window.scrollTo(0, 0);
            }
        }
        onResize();
    });
    if (isIOS()) onResize();
    else applyViewport(true);

    // Rotating with the keyboard up leaves the layout half-resized.
    window.addEventListener('orientationchange', function() {
        _maxViewportHeight = 0;
        var active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
            active.blur();
        }
        setTimeout(function() {
            if (window.visualViewport) {
                var h = window.visualViewport.height;
                _maxViewportHeight = h;
                _fullAppHeight = h;
                document.documentElement.style.setProperty('--app-height', h + 'px');
            }
        }, 400);
    });

    // Per-input scroll behaviour: search bars float above keyboard already,
    // chat compose only pins messages if the user was already at the latest
    // messages; modal/other inputs scrollIntoView.
    document.addEventListener('focusin', function(e) {
        var el = e.target;
        if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return;

        if (el.closest('.lxmf-sidebar, .ui-pane-search')) {
            return;
        }

        if (_isChatComposerField(el)) {
            // iOS follows viewport changes directly. Its initial focus resize
            // can precede keyboard opening, which cleared the old one-shot flag.
            _waitingForKeyboard = !isIOS() && _chatMessagesNearBottomForKeyboard();
            if (isIOS()) onResize();
            return;
        }

        if (el.closest('.modal, .bottom-sheet')) {
            if (isIOS()) {
                _scheduleFocusedFieldReveal(el);
            } else {
                setTimeout(function() {
                    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                }, 150);
            }
            return;
        }

        if (isIOS()) {
            requestAnimationFrame(function() {
                el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
            });
        } else {
            setTimeout(function() {
                el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }, 300);
        }
    });

    document.addEventListener('focusout', function(e) {
        var el = e.target;
        // The settle timer stays: it may still owe the keyboard-closed state.
        if (_isChatComposerField(el)) {
            _waitingForKeyboard = false;
        }
    });
}

// A chat composer's own fields: the message, and in Messages its optional title.
function _isChatComposerField(el) {
    return !!el && (el.id === 'lxmf-input' || el.id === 'lxmf-title' || el.id === 'channel-message-input');
}

function initTextareaAutoGrow() {
    var textarea = document.getElementById('lxmf-input');
    if (!textarea) return;

    var _growRaf = null;
    textarea.addEventListener('input', function() {
        var ta = this;
        if (RS.composer && typeof RS.composer.resize === 'function') RS.composer.resize(ta);
        // rAF so scroll happens after the browser applies the new height.
        if (document.documentElement.classList.contains('keyboard-open') && _chatMessagesNearBottomForKeyboard()) {
            if (_growRaf) cancelAnimationFrame(_growRaf);
            _growRaf = requestAnimationFrame(function() {
                _growRaf = null;
                _pinChatMessagesToBottomForKeyboard();
            });
        }
    });
}

// What a back swipe closes, as Back would: an open detail, then the view stack (a conversation,
// room or game over its list, or a pushed view), then a More destination. Null when there is
// nothing to close or something sits in front of the page.
function _backSwipeSurface() {
    if (!isCompactLayout() || _isMobileNavigationBlocked() || _navTransitioning) return null;
    if (typeof _isHostGated === 'function' && _isHostGated()) return null;
    var view = document.getElementById('view-' + currentView);
    var detail = _activeViewDetail();
    if (detail) {
        var pane = document.querySelector(detail.pane);
        return pane ? { top: pane, under: _splitPaneBeside(pane), commit: function() { detail.close(); } } : null;
    }
    var stacked = RS.viewStack && RS.viewStack.depth() > 1 ? RS.viewStack.top() : null;
    if (stacked) {
        var pages = RS.viewStack.pages(stacked.viewId);
        var below = RS.viewStack.below();
        if (pages && !pages.top) return null;
        return {
            top: pages ? pages.top : view,
            under: pages ? pages.under : document.getElementById('view-' + below.viewId),
            commit: function() {
                // As the chat's own swipe did: a selection ends with the conversation.
                if (stacked.viewId === 'chat-detail' && typeof _clearMessageSelection === 'function') _clearMessageSelection();
                RS.viewStack.pop({ transition: 'none' });
            }
        };
    }
    if (view && MORE_VIEWS.indexOf(currentView) !== -1) {
        return {
            top: view,
            under: document.getElementById('view-' + _moreBackTarget().view),
            commit: function() { _backFromMoreView(false, null, { transition: 'none' }); }
        };
    }
    return null;
}

// The list a phone's detail covers: the kit split's pane beside it.
function _splitPaneBeside(detail) {
    var siblings = detail.parentElement ? detail.parentElement.children : [];
    for (var i = 0; i < siblings.length; i++) {
        if (siblings[i] !== detail && siblings[i].classList.contains('ui-pane')) return siblings[i];
    }
    return null;
}

// A swipe right from the leading edge, or from anywhere on the page, goes back (see above).
function initViewDetailSwipeBack() {
    if (!isTouchDevice()) return;
    RS.gestures.attachBackSwipe({
        resolve: _backSwipeSurface,
        systemEdges: isAndroid(),
        hapticAt: { commit: 'selection' }
    });
}

function initTabSwipe() {
    if (!isTouchDevice()) return;

    RS.gestures.attachSwipe(document, {
        direction: 'horizontal',
        edgeMargin: RS.gestures.EDGE_MARGIN_TAB_SWIPE_PX,
        distanceThreshold: RS.gestures.SWIPE_DISTANCE_PX,
        skipIf: function(e) {
            if (!isCompactLayout()) return true;
            if (typeof _isHostGated === 'function' && _isHostGated()) return true;
            if (_isMobileNavigationBlocked()) return true;
            if (_navTransitioning) return true;
            if (_viewDetailSwipeActive()) return true;
            if (RS.viewStack && typeof RS.viewStack.depth === 'function' && RS.viewStack.depth() > 1) return true;
            // A Menu destination goes back with the back swipe, not to a neighbouring tab.
            var slot = _mobileTabSlot(currentView);
            if (slot === 'menu' || _mobileTabSlots().indexOf(slot) === -1) return true;
            if (e.target.closest('button, a, input, select, .selector-badge')) return true;
            // Active chat and game sessions own horizontal gestures.
            var lxmfLayout = document.querySelector('.lxmf-layout');
            if (lxmfLayout && lxmfLayout.classList.contains('view-chat-detail')) return true;
            var gamesLayout = document.querySelector('.games-layout');
            if (gamesLayout && gamesLayout.classList.contains('view-game-detail')) return true;
            var channelsLayout = document.querySelector('.channels-layout');
            if (channelsLayout && channelsLayout.classList.contains('view-channel-detail')) return true;
            return false;
        },
        onCommit: function(_target, dx) {
            var slots = _mobileTabSlots();
            var currentIdx = slots.indexOf(currentView);
            if (currentIdx === -1) return;
            var nextIdx = dx < 0 ? currentIdx + 1 : currentIdx - 1;
            if (nextIdx < 0 || nextIdx >= slots.length) return;
            var targetView = slots[nextIdx];
            if (!targetView || targetView === currentView) return;
            haptic('selection');
            switchView(targetView);
        }
    });
}

var FIRST_RUN_ANNOUNCE_HINT_KEY = 'ratspeak_first_run';
var FIRST_RUN_COMPANION_KEY = 'ratspeak_companion_note';
var _firstRunDismiss = null;
var _firstRunHintEl = null;
var _firstRunHintTimer = null;
var _firstRunAnnounceListenerBound = false;
var _firstRunHasConfiguredInterface = false;
// Step 2 of the welcome tour: the tip with its counter, before any connection is up.
var _firstRunTourPending = false;
var _firstRunResultTimer = null;
var FIRST_RUN_ANNOUNCE_ICON = '<svg class="first-run-hint-svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="4" y="16" width="16" height="4.5" rx="2.25"/>' +
        '<circle cx="12" cy="18.25" r="1.15" fill="currentColor" stroke="none"/>' +
        '<path d="M12 16v-3"/>' +
        '<path d="M9.2 12.2a4 4 0 0 1 5.6 0"/>' +
        '<path d="M6.8 9.4a7.4 7.4 0 0 1 10.4 0"/>' +
    '</svg>';
var FIRST_RUN_CHECK_ICON = '<svg class="first-run-hint-svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function _firstRunHintDone() {
    try { return !!localStorage.getItem(FIRST_RUN_ANNOUNCE_HINT_KEY); } catch (_) { return false; }
}

function _setFirstRunHintDone() {
    try { localStorage.setItem(FIRST_RUN_ANNOUNCE_HINT_KEY, 'done'); } catch (_) {}
}

function _firstRunCompanionDone() {
    try { return !!localStorage.getItem(FIRST_RUN_COMPANION_KEY); } catch (_) { return false; }
}

function _setFirstRunCompanionDone() {
    try { localStorage.setItem(FIRST_RUN_COMPANION_KEY, 'done'); } catch (_) {}
}

// Phones point at the bottom bar; desktops at Home's Announce button.
function _firstRunMobileLayout() {
    if (window.__RATSPEAK_DESKTOP__) return false;
    if (window.__RATSPEAK_MOBILE__ === true) return true;
    return typeof isMobile === 'function' && isMobile();
}

// Connections set up and switched on, from network_status: servers, radios, and Local Network.
function _firstRunConfiguredInterfaceCount(status) {
    if (!status || !Array.isArray(status.ways)) return 0;
    return status.ways.reduce(function(count, way) {
        if (!way || way.kind === 'ble' || !Array.isArray(way.items)) return count;
        return count + way.items.filter(function(item) { return item && item.state !== 'off'; }).length;
    }, 0);
}

// The first-run tip and Channels both wait for a connection that is set up.
function updateFirstRunInterfaceHintGate(status) {
    _firstRunHasConfiguredInterface = _firstRunConfiguredInterfaceCount(status) > 0;
    if (typeof channelsNetworkChanged === 'function') channelsNetworkChanged();
    if (_firstRunHasConfiguredInterface &&
            typeof _anyInterfaceOnline !== 'undefined' &&
            _anyInterfaceOnline === true &&
            typeof scheduleFirstRunTooltip === 'function') {
        scheduleFirstRunTooltip(600);
    }
}

function _firstRunVisible(el) {
    if (!el) return false;
    var style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' ||
        style.opacity === '0' || style.pointerEvents === 'none') return false;
    // Inside a hidden view it keeps its own style but has no box on screen.
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
}

function _firstRunAnchor() {
    if (_firstRunMobileLayout()) {
        var bar = document.getElementById('bottom-bar');
        return _firstRunVisible(bar) ? { el: bar, below: false } : null;
    }
    if (typeof currentView !== 'undefined' && currentView !== 'dashboard') return null;
    var button = document.getElementById('dash-announce');
    return _firstRunVisible(button) ? { el: button, below: true } : null;
}

function _firstRunAnnounceHintEligible() {
    if (_firstRunHintDone() || _firstRunHintEl) return false;
    if (typeof _isHostGated === 'function' && _isHostGated()) return false;
    if (!_firstRunTourPending) {
        // Passive: once the first connection is up.
        if (_firstRunHasConfiguredInterface !== true) return false;
        if (typeof _anyInterfaceOnline === 'undefined' || _anyInterfaceOnline !== true) return false;
    }
    return !!_firstRunAnchor();
}

function _firstRunAutoAnnounceText(seconds) {
    seconds = Number(seconds);
    if (!isFinite(seconds) || seconds < 0) return '';
    if (seconds === 0) return 'Automatic announcing is off.';
    var minutes = Math.round(seconds / 60);
    if (minutes < 60) return 'Ratspeak also announces every ' + minutes + ' minutes.';
    var hours = Math.round(minutes / 60);
    return hours === 1 ? 'Ratspeak also announces every hour.' : 'Ratspeak also announces every ' + hours + ' hours.';
}

function _firstRunSay(text) {
    var live = document.getElementById('first-run-hint-status');
    if (live) live.textContent = text || '';
}

function _firstRunPlace(hint, anchor) {
    // A desktop note with nothing to point at centres on the content, not the window.
    if (!anchor && !(typeof isMobile === 'function' && isMobile())) {
        var main = document.querySelector('.main-content');
        if (main) {
            var area = main.getBoundingClientRect();
            hint.style.left = Math.round(area.left + area.width / 2) + 'px';
            hint.style.bottom = 'calc(var(--space-12) + var(--sab))';
        }
        return;
    }
    if (!anchor || !(anchor.below || anchor.above)) return;
    hint.classList.add(anchor.below ? 'first-run-hint--below' : 'first-run-hint--above');
    var rect = anchor.el.getBoundingClientRect();
    var width = hint.offsetWidth || 320;
    var left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16));
    if (anchor.below) hint.style.top = Math.round(rect.bottom + 12) + 'px';
    else hint.style.bottom = Math.round(window.innerHeight - rect.top + 12) + 'px';
    hint.style.left = Math.round(left) + 'px';
    hint.style.setProperty('--first-run-arrow-x', Math.round(Math.max(16, rect.left - left + rect.width / 2)) + 'px');
}

// One tip at a time: the announce coach mark, or the companion note (a note, even when it points).
function _firstRunShow(opts) {
    var hint = document.createElement('div');
    hint.className = 'first-run-hint first-run-hint--coach' + (opts.anchor && !opts.note ? '' : ' first-run-hint--note');
    hint.setAttribute('role', 'region');
    hint.setAttribute('aria-label', opts.label);
    hint.innerHTML = '<span class="first-run-hint-icon" aria-hidden="true">' + (opts.icon || FIRST_RUN_ANNOUNCE_ICON) + '</span>' +
        '<span class="first-run-hint-body">' +
            (opts.counter ? '<span class="first-run-hint-counter">' + opts.counter + '</span>' : '') +
            '<span class="first-run-hint-text"></span>' +
            '<span class="first-run-hint-sub"></span>' +
            '<span class="first-run-hint-actions"></span>' +
        '</span>';
    hint.querySelector('.first-run-hint-text').textContent = opts.line1;
    hint.querySelector('.first-run-hint-sub').textContent = opts.line2 || '';
    var actions = hint.querySelector('.first-run-hint-actions');
    (opts.actions || []).forEach(function(action) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ui-btn ui-btn--quiet ui-btn--sm';
        btn.textContent = action.label;
        btn.dataset.firstRunAction = action.id;
        btn.addEventListener('click', function(event) {
            event.stopPropagation();
            action.run();
        });
        actions.appendChild(btn);
    });
    document.body.appendChild(hint);
    _firstRunPlace(hint, opts.anchor);
    _firstRunHintEl = hint;
    _firstRunSay(opts.line1 + ' ' + (opts.line2 || ''));
    requestAnimationFrame(function() {
        requestAnimationFrame(function() { hint.classList.add('visible'); });
    });

    var dismissed = false;
    function dismiss(dismissOpts) {
        if (dismissed) return;
        dismissOpts = dismissOpts || {};
        dismissed = true;
        _firstRunDismiss = null;
        if (_firstRunHintEl === hint) _firstRunHintEl = null;
        clearTimeout(_firstRunResultTimer);
        _firstRunResultTimer = null;
        if (dismissOpts.persist && opts.onDone) opts.onDone();
        hint.classList.add('dismissing');
        hint.classList.remove('visible');
        setTimeout(function() { hint.remove(); }, 400);
        if (dismissOpts.persist && opts.then) setTimeout(opts.then, 1500);
    }
    _firstRunDismiss = dismiss;
    return hint;
}

function _firstRunSetLines(line1, line2) {
    if (!_firstRunHintEl) return;
    _firstRunHintEl.querySelector('.first-run-hint-text').textContent = line1;
    _firstRunHintEl.querySelector('.first-run-hint-sub').textContent = line2 || '';
    _firstRunSay(line1 + ' ' + (line2 || ''));
}

function showFirstRunTooltip() {
    if (RS.isWeb && RS.isWeb()) return false;
    if (!_firstRunAnnounceHintEligible()) return false;
    var anchor = _firstRunAnchor();
    var mobile = !anchor.below;
    var tour = _firstRunTourPending;
    var line2 = 'Announcing shares your name and Ratspeak address, so people can find you and message you.';
    var actions = [];
    if (mobile) {
        actions.push({ id: 'announce', label: 'Announce now', run: function() {
            if (typeof _pendingAnnounceOrigin !== 'undefined' && _firstRunHintEl) {
                var icon = _firstRunHintEl.querySelector('.first-run-hint-icon').getBoundingClientRect();
                _pendingAnnounceOrigin = { el: document.body, cx: icon.left + icon.width / 2, cy: icon.top + icon.height / 2, t: Date.now() };
            }
            // A refusal reports itself to the tip (settings.js tryTriggerAnnounce).
            if (typeof tryTriggerAnnounce === 'function') tryTriggerAnnounce();
        } });
    }
    actions.push({ id: 'done', label: 'Got it', run: function() {
        _firstRunTourPending = false;
        if (_firstRunDismiss) _firstRunDismiss({ persist: true });
    } });
    var base = {
        label: 'Announce tip',
        anchor: anchor,
        counter: tour ? '2 of 2' : '',
        line1: mobile ? 'Tap and hold the bottom bar to announce' : 'Click Announce to let people find you',
        line2: line2,
        actions: actions,
        onDone: _setFirstRunHintDone,
        then: _firstRunShowCompanionLater
    };
    _firstRunShow(base);
    RS.invoke('api_app_settings').then(function(settings) {
        var auto = _firstRunAutoAnnounceText(settings && settings.auto_announce_interval);
        var sub = _firstRunHintEl && _firstRunHintEl.querySelector('.first-run-hint-sub');
        if (auto && sub && sub.textContent === line2) sub.textContent = line2 + ' ' + auto;
    }).catch(function() {});
    return true;
}

// A refused tap: no connection yet, or announced a moment ago.
function _firstRunAnnounceRefused() {
    if (typeof _anyInterfaceOnline !== 'undefined' && _anyInterfaceOnline === false) {
        _firstRunResult({ success: false, error: 'no_interfaces' });
    } else {
        _firstRunResult({ success: false, error: 'cooldown' });
    }
}

function _firstRunResult(data) {
    if (!_firstRunHintEl || !_firstRunHintEl.classList.contains('first-run-hint--coach') ||
            _firstRunHintEl.classList.contains('first-run-hint--note')) return;
    var hint = _firstRunHintEl;
    clearTimeout(_firstRunResultTimer);
    var line1 = hint.querySelector('.first-run-hint-text').dataset.original || hint.querySelector('.first-run-hint-text').textContent;
    var line2 = hint.querySelector('.first-run-hint-sub').dataset.original || hint.querySelector('.first-run-hint-sub').textContent;
    hint.querySelector('.first-run-hint-text').dataset.original = line1;
    hint.querySelector('.first-run-hint-sub').dataset.original = line2;
    function revertAfter(ms) {
        _firstRunResultTimer = setTimeout(function() {
            if (_firstRunHintEl === hint) _firstRunSetLines(line1, line2);
        }, ms);
    }
    if (data && data.success) {
        _firstRunTourPending = false;
        hint.querySelector('.first-run-hint-icon').innerHTML = FIRST_RUN_CHECK_ICON;
        hint.classList.add('first-run-hint--success');
        _firstRunSetLines('Your announce is on its way.', 'People on the network can now find you.');
        _setFirstRunHintDone();
        _firstRunResultTimer = setTimeout(function() {
            if (_firstRunDismiss && _firstRunHintEl === hint) _firstRunDismiss({ persist: true });
        }, 4000);
        return;
    }
    var error = data && data.error;
    if (error === 'no_interfaces') {
        _firstRunSetLines('Connect to a server first.', '');
        var actions = hint.querySelector('.first-run-hint-actions');
        if (actions && !actions.querySelector('[data-first-run-action="connect"]')) {
            var connect = document.createElement('button');
            connect.type = 'button';
            connect.className = 'ui-btn ui-btn--quiet ui-btn--sm';
            connect.textContent = 'Connect';
            connect.dataset.firstRunAction = 'connect';
            connect.addEventListener('click', function(event) {
                event.stopPropagation();
                if (RS.welcome && RS.welcome.replay) RS.welcome.replay();
            });
            actions.insertBefore(connect, actions.firstChild);
        }
    } else if (error === 'cooldown') {
        _firstRunSetLines('You just announced. Try again in a few seconds.', '');
        revertAfter(3000);
    } else if (error === 'not_ready') {
        _firstRunSetLines('Ratspeak is still starting. Try again in a moment.', '');
        revertAfter(3000);
    } else {
        _firstRunSetLines((data && data.message) || 'Couldn’t announce. Try again.', '');
        revertAfter(4000);
    }
}

function scheduleFirstRunTooltip(delayMs) {
    if (RS.isWeb && RS.isWeb()) return;
    if (_firstRunHintTimer || _firstRunHintDone()) return;
    _firstRunHintTimer = setTimeout(function() {
        _firstRunHintTimer = null;
        showFirstRunTooltip();
    }, delayMs || 0);
}

// The tip goes with its anchor and comes back on the anchor's next visit.
function _firstRunViewChanged() {
    if (_firstRunHintEl && !_firstRunHintEl.classList.contains('first-run-hint--note') && !_firstRunAnchor()) {
        if (_firstRunDismiss) _firstRunDismiss();
        return;
    }
    if (!_firstRunHintEl) scheduleFirstRunTooltip(300);
}

// Where your connections are switched, said once: your name in the sidebar, or the Menu tab on a phone.
function _firstRunCompanionCompact() {
    return typeof isCompactLayout === 'function' && isCompactLayout();
}
function _firstRunCompanionLine() {
    return _firstRunCompanionCompact()
        ? 'Find them in Menu, under Ratspeak Core.'
        : 'Turn them on and off from your name, bottom left.';
}
function _firstRunCompanionAnchor() {
    var trigger = _firstRunCompanionCompact() ? document.getElementById('bb-menu') : RS.netShell ? RS.netShell.trigger() : null;
    if (!trigger || !_firstRunVisible(trigger)) return null;
    return { el: trigger, above: true };
}

function showFirstRunCompanionNote() {
    if (RS.isWeb && RS.isWeb()) return false;
    if (_firstRunCompanionDone() || _firstRunHintEl) return false;
    if (typeof _isHostGated === 'function' && _isHostGated()) return false;
    var anchor = _firstRunCompanionAnchor();
    // On a phone it points at the Menu tab, so it waits for a view that shows it.
    if (!anchor && _firstRunCompanionCompact()) {
        setTimeout(showFirstRunCompanionNote, 1000);
        return true;
    }
    var tourDone = (function() {
        try { return localStorage.getItem('ratspeak_welcome_tour') === 'done'; } catch (_) { return false; }
    })();
    var actions = [{ id: 'done', label: 'Got it', run: function() {
        if (_firstRunDismiss) _firstRunDismiss({ persist: true });
    } }];
    if (!tourDone && RS.welcome && RS.welcome.replay) {
        actions.push({ id: 'tour', label: 'Take the tour', run: function() {
            if (_firstRunDismiss) _firstRunDismiss({ persist: true });
            RS.welcome.replay();
        } });
    }
    _firstRunShow({
        label: 'Your connections',
        icon: '<svg class="first-run-hint-svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>',
        line1: 'Your connections live here',
        line2: _firstRunCompanionLine(),
        anchor: anchor,
        note: true,
        actions: actions,
        onDone: _setFirstRunCompanionDone,
        then: function() { scheduleFirstRunTooltip(600); }
    });
    return true;
}

function _firstRunShowCompanionLater() {
    if (!_firstRunCompanionDone()) setTimeout(showFirstRunCompanionNote, 0);
}

function bindFirstRunAnnounceListener() {
    if (_firstRunAnnounceListenerBound) return;
    _firstRunAnnounceListenerBound = true;
    window.addEventListener('ratspeak-manual-announce-result', function(event) {
        var data = event && event.detail;
        if (!data) return;
        if (_firstRunHintEl) {
            _firstRunResult(data);
            return;
        }
        if (data.success && !_firstRunHintDone()) _setFirstRunHintDone();
    });
}

window.RS = window.RS || {};
RS.firstRun = {
    // The tour's step 2: the tip with its counter, even before a connection is up.
    startTour: function() {
        _firstRunTourPending = true;
        try { localStorage.removeItem(FIRST_RUN_ANNOUNCE_HINT_KEY); } catch (_) {}
        if (_firstRunDismiss) _firstRunDismiss();
        scheduleFirstRunTooltip(600);
    },
    // Skipped, restored elsewhere, or upgraded: the companion note, then the passive tip.
    afterTour: function() {
        setTimeout(function() {
            if (!showFirstRunCompanionNote()) scheduleFirstRunTooltip(600);
        }, 600);
    },
    // The announce result belongs to the tip while it shows.
    showing: function() {
        return !!(_firstRunHintEl && !_firstRunHintEl.classList.contains('first-run-hint--note'));
    },
    autoAnnounceText: _firstRunAutoAnnounceText,
    companionLine: _firstRunCompanionLine
};

// The phone's top inset takes the colour of the surface beneath it. Named here, not through
// :has(): iOS 27 WebKit keeps a :has() match from the previous view.
function initTopInsetSurface() {
    var layout = document.querySelector('.app-layout');
    var main = document.querySelector('.main-content');
    if (!layout || !main || typeof MutationObserver !== 'function') return;
    var pending = false;
    function update() {
        pending = false;
        var view = main.querySelector('.view.active');
        var surface = 'page';
        if (view && view.querySelector('.ui-split > .ui-detail.is-open')) surface = 'panel';
        else if (view && view.querySelector('.ui-split > .ui-pane')) surface = 'workspace';
        if (layout.dataset.topSurface !== surface) layout.dataset.topSurface = surface;
    }
    new MutationObserver(function() {
        if (pending) return;
        pending = true;
        (window.requestAnimationFrame || setTimeout)(update);
    }).observe(main, { subtree: true, attributes: true, attributeFilter: ['class'] });
    update();
}

document.addEventListener('DOMContentLoaded', function() {
    // Native mobile routes Home to Peers at every width, so wide sidebars (iPad, iPhone Duo) omit it.
    if (isTauriMobile()) document.documentElement.dataset.nativeMobile = 'true';
    var initialView = _resolveInitialView();
    // Destinations whose screen is not in this build stay out of the navigation.
    document.querySelectorAll('#sidebar [data-view], #bottom-sheet [data-view], #bottom-bar [data-view]').forEach(function(item) {
        if (!document.getElementById('view-' + item.dataset.view)) item.hidden = true;
    });
    document.querySelectorAll('#sidebar .ui-nav-item[data-view]').forEach(function(item) {
        item.addEventListener('click', function(e) {
            e.preventDefault();
            switchView(this.dataset.view);
        });
    });

    initSidebarCollapse();
    initBottomBar();
    initShellHeads();
    initBottomSheet();
    initKeyboardDetection();
    initTextareaAutoGrow();
    RS.gestures.attachRipple(document, {
        selectors: RS.gestures.RIPPLE_SELECTORS,
        hapticOnTap: 'light'
    });
    initViewDetailSwipeBack();
    initTabSwipe();

    bindFirstRunAnnounceListener();
    // Delay so initial layout settles; actual display waits for an online interface.
    scheduleFirstRunTooltip(2000);

    initTopInsetSurface();
    switchView(initialView);
    _initHistoryNavigation();

    _navInitialLoad = false;
});
