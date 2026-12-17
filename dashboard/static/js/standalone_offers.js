// Ratspeak without Ratspeak Core (iOS and Android standalone): Quick controls and Settings › Network say
// what it has, one way, only while open, and offer Ratspeak Core. Each platform's client decides when
// it is standalone and answers `data-get-network`.
(function() {
    'use strict';

    window.RS = window.RS || {};

    function adaptNetStatus(root, model) {
        if (!root) return;
        var link = root.querySelector('.ui-netstatus-qlink');
        if (link) {
            link.setAttribute('data-ns-open', 'background');
            link.innerHTML = RS.kit.icon('external') + 'Get Ratspeak Core';
        }
        var handoff = root.querySelector('.ui-netstatus-handoff');
        if (handoff) {
            handoff.setAttribute('data-ns-open', 'background');
            var label = handoff.querySelector('.ui-prop-label');
            if (label) label.textContent = 'Get Ratspeak Core';
        }
        var server = model && model.ways ? model.ways.filter(function(way) { return way.kind === 'tcp'; })
            .map(function(way) { return (way.items || []).filter(function(item) { return item && item.state === 'up'; })[0]; })
            .filter(Boolean)[0] : null;
        var line = root.querySelector('.ui-netstatus-qhead [data-ns-line]');
        if (line && server && server.name) line.textContent = 'Through ' + server.name + ', only while Ratspeak is open.';
        var join = root.querySelector('[data-ns-open="connections_new"]');
        if (join) {
            join.setAttribute('data-ns-open', 'join');
            var words = join.querySelector('span');
            if (words) words.textContent = 'Join a Ratspeak server';
            var body = root.querySelector('.ui-empty-body');
            if (body) body.textContent = 'Join a Ratspeak server to reach people anywhere.';
        }
    }

    // Settings › Network's first group: Ratspeak Core, not installed, with Get.
    function paintSettings(on) {
        var panel = document.getElementById('panel-settings-network');
        if (!panel) return;
        var block = document.getElementById('settings-standalone-network');
        if (!on) {
            if (block) block.remove();
            return;
        }
        if (block) return;
        block = document.createElement('div');
        block.id = 'settings-standalone-network';
        block.innerHTML = '<h3 class="ui-section-title">Ratspeak Core</h3><div class="ui-group"><div class="ui-prop"><span class="ui-prop-text">' +
            '<span class="ui-prop-label">Not installed</span><span class="ui-prop-desc">It keeps Ratspeak connected while it’s closed, with radios and backups.</span></span>' +
            '<button type="button" class="ui-btn ui-btn--sm" data-get-network>Get</button></div></div>';
        panel.insertBefore(block, panel.firstElementChild);
    }

    RS.standaloneOffers = { adaptNetStatus: adaptNetStatus, paintSettings: paintSettings };
})();
