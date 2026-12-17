// iOS: an alert Ratspeak Core posted opens Ratspeak at its link (`ios_alerts.rs` checks
// it first). The link waits there until this page has opened its route: a conversation; for a
// ringing call, the caller's conversation (or Calls) under the call screen the link already drew
// (`ios_call_launch`; an Answer is CallKit's); a missed call's conversation, or its Call back;
// `_routeNotificationTap` opens nothing else. A page still behind the gate or its first navigation
// waits, for up to 30 s.
(function() {
    'use strict';

    if (window.__RATSPEAK_IOS__ !== true) return;

    var WAIT_MS = 30000;
    var attempt = null;

    function navigable() {
        return typeof _notificationDashboardCanNavigate === 'function' && _notificationDashboardCanNavigate();
    }

    function open(delivery) {
        var mine = attempt = { revision: delivery.revision, deadline: performance.now() + WAIT_MS };
        function current() { return attempt === mine && performance.now() < mine.deadline; }
        (function tryOpen() {
            if (!current()) return;
            if (!navigable()) {
                setTimeout(tryOpen, 100);
                return;
            }
            Promise.resolve(_routeNotificationTap({ extra: { route: delivery.route } }, current)).catch(function() {})
                .then(function() {
                    if (attempt === mine) attempt = null;
                    return RS.invoke('ack_native_alert_link', { revision: mine.revision });
                }).catch(function() {});
        })();
    }

    function drain() {
        Promise.resolve(RS.invoke('peek_native_alert_link')).then(function(delivery) {
            if (!delivery || typeof delivery.revision !== 'string' || typeof delivery.route !== 'string') return;
            if (attempt && attempt.revision === delivery.revision) return;
            open(delivery);
        }, function() {});
    }

    Promise.resolve(RS.listen('native_alert_link_available', drain)).catch(function() {});
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible') drain();
    });
    drain();
})();
