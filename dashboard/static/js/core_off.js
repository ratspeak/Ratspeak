// Ratspeak while Ratspeak Core is off: the offline host serves storage, so
// reading and writing work and sends wait. One banner says so; what needs the network says so in
// one line and offers the banner's action. The host's own refusals (`core_off`) carry their copy.
(function() {
    'use strict';

    var TITLES = {
        off: 'Ratspeak Core is off.',
        vpn_taken: 'Another VPN is on, so Ratspeak Core is off.',
        failed: 'Ratspeak Core couldn’t start.'
    };
    var LEAD = 'Messages you send wait until it’s on.';
    var REFUSED = 'Turn on Ratspeak Core for this.';
    var NEEDS = 'Needs Ratspeak Core on';

    var state = { active: false, variant: 'off', route: 'app' };

    function ios() { return window.__RATSPEAK_IOS__ === true; }
    function icon(name) { return RS.kit && RS.kit.icon ? RS.kit.icon(name) : ''; }
    function esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // Turn on starts Ratspeak Core where Ratspeak can; on iPhone only Ratspeak Core starts its VPN,
    // and another VPN or a failed start is Ratspeak Core's to show.
    function routeFor(variant, asked) {
        if (variant !== 'off') return 'app';
        if (asked === 'open_core') return 'app';
        if (asked === 'turn_on') return 'core_on';
        return ios() ? 'app' : 'core_on';
    }
    function label() { return state.route === 'core_on' ? 'Turn on' : 'Open Ratspeak Core'; }
    // The attribute host_state.js's one click handler runs.
    function trigger() { return state.route === 'core_on' ? 'data-core-turn-on' : 'data-open-network-app'; }
    function actionHtml(cls, extra) {
        return '<button type="button" class="' + cls + '" ' + trigger() + (extra || '') + '>' + esc(label()) + '</button>';
    }

    function setLine(id) {
        var line = document.getElementById(id);
        if (!line) return;
        line.hidden = !state.active;
        var button = line.querySelector('button');
        if (!button) return;
        button.textContent = label();
        button.removeAttribute('data-core-turn-on');
        button.removeAttribute('data-open-network-app');
        button.setAttribute(trigger(), '');
    }

    // Phones: under the tab's header. Desktop: the top of the main column.
    function place(slot) {
        var compact = typeof isCompactLayout === 'function' ? isCompactLayout() : window.innerWidth <= 768;
        var head = compact ? document.querySelector('.view.active .ui-pane-head') : null;
        var anchor = head ? (head.closest('.ui-scroll-head') || head) : null;
        if (anchor && anchor.nextSibling !== slot) anchor.parentNode.insertBefore(slot, anchor.nextSibling);
        if (!anchor) {
            var main = document.querySelector('.main-content');
            if (main && main.firstElementChild !== slot) main.insertBefore(slot, main.firstElementChild);
        }
    }

    function paint() {
        document.body.classList.toggle('is-core-off', state.active);
        var slot = document.getElementById('core-off-notice');
        if (slot) {
            slot.hidden = !state.active;
            if (state.active) {
                // Not dismissable: it stays while the host is offline.
                slot.innerHTML = '<div class="ui-notice ui-notice--warning" role="status">' + icon('power') +
                    '<div class="ui-notice-body"><b>' + esc(TITLES[state.variant]) + '</b> ' + esc(LEAD) + '</div>' +
                    actionHtml('ui-btn ui-btn--sm', ' data-core-off-action') + '</div>';
                place(slot);
            } else {
                slot.innerHTML = '';
            }
        }
        setLine('channel-core-off');
        if (typeof refreshInboxCard === 'function') refreshInboxCard();
        if (RS.netShell && typeof RS.netShell.paint === 'function') RS.netShell.paint();
    }

    // From host_state.js on every host state: offline while the offline host serves.
    function follow(payload, key) {
        var active = key === 'ready' && !!payload && payload.offline === true;
        var variant = active && Object.prototype.hasOwnProperty.call(TITLES, payload.core_off) ? payload.core_off : 'off';
        var route = routeFor(variant, active ? payload.core_off_action : null);
        if (active === state.active && variant === state.variant && route === state.route) return;
        state.active = active;
        state.variant = variant;
        state.route = route;
        paint();
    }

    // Calls go through Ratspeak Core: a call button says so instead of dialling.
    function refuseCall() {
        if (!RS.kit || !RS.kit.dialog) return;
        RS.kit.dialog({
            title: 'Turn on Ratspeak Core to call',
            className: 'core-off-call',
            body: '<p class="ui-help">Calls go through Ratspeak Core.</p>',
            foot: '<button type="button" class="ui-btn" data-ui-close>Not now</button>' +
                actionHtml('ui-btn ui-btn--primary', ' data-ui-close'),
            focus: '[data-ui-close].ui-btn--primary'
        });
    }

    // Offline Inbox sync and Announce: off, with the reason, while Ratspeak Core is off.
    function needs(button) {
        if (!button) return false;
        if (state.active) {
            button.disabled = true;
            button.title = NEEDS;
            button.setAttribute('aria-description', NEEDS);
        } else if (button.title === NEEDS) {
            button.title = button.getAttribute('aria-label') || '';
            button.removeAttribute('aria-description');
        }
        return state.active;
    }

    window.RS = window.RS || {};
    RS.coreOff = {
        active: function() { return state.active; },
        variant: function() { return state.variant; },
        action: function() { return { label: label(), route: state.route }; },
        follow: follow,
        refuseCall: refuseCall,
        needs: needs,
        needsText: NEEDS,
        refused: REFUSED,
        waitingLabel: 'Waiting for Ratspeak Core',
        deliveryLine: 'It sends when Ratspeak Core is on.'
    };

    if (RS.hostState && typeof RS.hostState.payload === 'function' && RS.hostState.payload()) {
        follow(RS.hostState.payload(), RS.hostState.current());
    }
    // The active tab moves on a phone: the banner moves with it.
    var main = document.querySelector('.main-content');
    if (main && typeof MutationObserver === 'function') {
        new MutationObserver(function() {
            var slot = document.getElementById('core-off-notice');
            if (state.active && slot) place(slot);
        }).observe(main, { attributes: true, attributeFilter: ['class'], subtree: true });
    }
})();
