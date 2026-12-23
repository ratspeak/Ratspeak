// Helpers for the ui-* components: the app's identicon, icons by name, the
// four time formats, the copyable hash, and avatars with presence. Loads early;
// RS.copyText and the toasts are reached only when a copy runs.

// Blockies-style SVG identicon. Adapted from https://github.com/download13/blockies (MIT).
var blockies = (function() {
    function seedRand(seed) {
        var s = [0, 0, 0, 0];
        for (var i = 0; i < seed.length; i++) {
            s[i % 4] = (s[i % 4] << 5) - s[i % 4] + seed.charCodeAt(i);
        }
        return function() {
            var t = s[0] ^ (s[0] << 11);
            s[0] = s[1]; s[1] = s[2]; s[2] = s[3];
            s[3] = (s[3] ^ (s[3] >> 19) ^ t ^ (t >> 8)) >>> 0;
            return s[3] / ((1 << 31) >>> 0);
        };
    }

    function createColor(rand) {
        var h = Math.floor(rand() * 360);
        var s = ((rand() * 60) + 40);
        var l = ((rand() + rand() + rand() + rand()) * 25);
        return 'hsl(' + h + ',' + s + '%,' + l + '%)';
    }

    function createImageData(rand, gridSize) {
        var w = gridSize, h = gridSize;
        var halfW = Math.ceil(w / 2);
        var data = [];
        for (var y = 0; y < h; y++) {
            var row = [];
            for (var x = 0; x < halfW; x++) {
                // 0 = bg, 1 = primary, 2 = spot
                row.push(Math.floor(rand() * 2.3));
            }
            var fullRow = row.slice();
            for (var x = Math.floor(w / 2) - 1; x >= 0; x--) {
                fullRow.push(row[x]);
            }
            data.push(fullRow);
        }
        return data;
    }

    var fn = function(seed, svgSize) {
        var gridSize = 8;
        var rand = seedRand(seed || '');
        var color = createColor(rand);
        var bgcolor = createColor(rand);
        var spotcolor = createColor(rand);
        var grid = createImageData(rand, gridSize);

        var rects = '';
        for (var y = 0; y < gridSize; y++) {
            for (var x = 0; x < gridSize; x++) {
                var val = grid[y][x];
                var fill = val === 0 ? bgcolor : val === 1 ? color : spotcolor;
                rects += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + fill + '"/>';
            }
        }

        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + svgSize +
            '" height="' + svgSize + '" viewBox="0 0 ' + gridSize + ' ' + gridSize +
            '" shape-rendering="crispEdges" style="display:block;border-radius:50%;clip-path:circle(50% at 50% 50%);overflow:hidden;">' +
            rects + '</svg>';
    };
    return fn;
})();

// Cache avatars per (hash, size) — blockies PRNG + 64 SVG rects is expensive per call.
var _avatarCache = {};
function identityAvatar(hashValue, size) {
    if (!hashValue) {
        var color = 'var(--text-muted)';
        var radius = size / 2;
        return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size +
            '" style="display:block;border-radius:50%;clip-path:circle(50% at 50% 50%);overflow:hidden;">' +
            '<circle cx="' + radius + '" cy="' + radius + '" r="' + radius + '" fill="' + color + '" opacity="0.3"/>' +
            '</svg>';
    }
    var key = hashValue + '|' + size;
    if (_avatarCache[key]) return _avatarCache[key];
    var svg = blockies(hashValue, size);
    _avatarCache[key] = svg;
    return svg;
}

(function() {
    'use strict';
    window.RS = window.RS || {};
    var RS = window.RS;
    var kit = RS.kit = RS.kit || {};

    // Stroke glyphs on a 24 px grid.
    var GLYPHS = {
        search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
        sliders: '<line x1="4" y1="7" x2="13" y2="7"/><line x1="19" y1="7" x2="20" y2="7"/><circle cx="16" cy="7" r="2.5"/><line x1="4" y1="17" x2="5" y2="17"/><line x1="11" y1="17" x2="20" y2="17"/><circle cx="8" cy="17" r="2.5"/>',
        x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
        plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
        'phone-incoming': '<polyline points="16 2 16 8 22 8"/><line x1="23" y1="1" x2="16" y2="8"/><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.91.33 1.8.63 2.65a2 2 0 0 1-.45 2.11L8.09 9.69a16 16 0 0 0 6.22 6.22l1.21-1.2a2 2 0 0 1 2.11-.45c.85.3 1.74.51 2.65.63A2 2 0 0 1 22 16.92z"/>',
        'phone-outgoing': '<polyline points="23 7 23 1 17 1"/><line x1="16" y1="8" x2="23" y2="1"/><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.91.33 1.8.63 2.65a2 2 0 0 1-.45 2.11L8.09 9.69a16 16 0 0 0 6.22 6.22l1.21-1.2a2 2 0 0 1 2.11-.45c.85.3 1.74.51 2.65.63A2 2 0 0 1 22 16.92z"/>',
        'phone-missed': '<line x1="23" y1="1" x2="17" y2="7"/><line x1="17" y1="1" x2="23" y2="7"/><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.91.33 1.8.63 2.65a2 2 0 0 1-.45 2.11L8.09 9.69a16 16 0 0 0 6.22 6.22l1.21-1.2a2 2 0 0 1 2.11-.45c.85.3 1.74.51 2.65.63A2 2 0 0 1 22 16.92z"/>',
        'phone-plus': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.91.33 1.8.63 2.65a2 2 0 0 1-.45 2.11L8.09 9.69a16 16 0 0 0 6.22 6.22l1.21-1.2a2 2 0 0 1 2.11-.45c.85.3 1.74.51 2.65.63A2 2 0 0 1 22 16.92z"/><line x1="18" y1="2" x2="18" y2="8"/><line x1="15" y1="5" x2="21" y2="5"/>',
        more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
        battery: '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/>',
        'battery-half': '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/><rect class="bar" x="4" y="9" width="5.25" height="6" rx="1"/>',
        'battery-full': '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/><rect class="bar" x="4" y="9" width="5.25" height="6" rx="1"/><rect class="bar" x="10.75" y="9" width="5.25" height="6" rx="1"/>',
        'battery-charging': '<path d="M5 18H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.19M15 6h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3.19"/><line x1="23" y1="13" x2="23" y2="11"/><polyline points="11 6 7 12 13 12 9 18"/>',
        'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
        'chevron-right': '<polyline points="9 18 15 12 9 6"/>',
        'chevron-left': '<polyline points="15 18 9 12 15 6"/>',
        updown: '<polyline points="7 15 12 20 17 15"/><polyline points="7 9 12 4 17 9"/>',
        'chevron-up': '<polyline points="18 15 12 9 6 15"/>',
        megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
        // A radio tower: a lattice mast, one brace, a beacon, and two pairs of signal arcs.
        tower: '<path d="M7.8 21 12 10l4.2 11"/><path d="M9.5 16.5h5"/><circle cx="12" cy="7.5" r="1.6"/><path d="M8.4 4.7a4.6 4.6 0 0 0 0 5.6"/><path d="M15.6 4.7a4.6 4.6 0 0 1 0 5.6"/><path d="M5.6 2.5a7.8 7.8 0 0 0 0 10"/><path d="M18.4 2.5a7.8 7.8 0 0 1 0 10"/>',
        gem: '<path d="M7.2 3h9.6L22 8.8 12 21 2 8.8 7.2 3Z"/><path d="M7.2 3 9.5 8.8 12 21"/><path d="M16.8 3 14.5 8.8 12 21"/><path d="M2 8.8h20"/><path d="M9.5 8.8 12 3l2.5 5.8"/>',
        discover: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/><path d="M11 8v6M8 11h6"/>',
        people: '<circle cx="12" cy="8" r="3"/><path d="M6.5 20a5.5 5.5 0 0 1 11 0"/><circle cx="5" cy="10" r="2.2"/><path d="M1.5 18a4 4 0 0 1 3.6-3.4"/><circle cx="19" cy="10" r="2.2"/><path d="M22.5 18a4 4 0 0 0-3.6-3.4"/>',
        shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
        bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
        'bell-off': '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="2" y1="2" x2="22" y2="22"/>',
        palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20c.93 0 1.5-.75 1.5-1.6 0-.42-.16-.8-.44-1.1-.27-.3-.43-.68-.43-1.1 0-.88.72-1.6 1.6-1.6H16a6 6 0 0 0 6-6c0-4.97-4.48-8.6-10-8.6z"/>',
        database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
        code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
        external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
        power: '<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>',
        usb: '<circle cx="12" cy="20" r="2"/><path d="M12 18V4"/><path d="M9 7l3-3 3 3"/><path d="M12 14l-4-2V9"/><path d="M12 12l4-2V8"/><rect x="14.5" y="6" width="3" height="2"/><circle cx="8" cy="9" r="1"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        compose: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
        'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>',
        'user-minus': '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/>',
        phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.91.33 1.8.63 2.65a2 2 0 0 1-.45 2.11L8.09 9.69a16 16 0 0 0 6.22 6.22l1.21-1.2a2 2 0 0 1 2.11-.45c.85.3 1.74.51 2.65.63A2 2 0 0 1 22 16.92z"/>',
        message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
        ban: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
        activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
        announce: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
        globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
        bluetooth: '<polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5"/>',
        wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>',
        radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14"/>',
        server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/>',
        info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
        alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
        'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
        'x-circle': '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
        users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
        home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
        channels: '<path d="M8.5 16.5a6 6 0 0 1 0-9"/><path d="M15.5 7.5a6 6 0 0 1 0 9"/><path d="M5.5 19.5a10 10 0 0 1 0-15"/><path d="M18.5 4.5a10 10 0 0 1 0 15"/><circle cx="12" cy="12" r="1.7"/>',
        games: '<path d="M6 11h4M8 9v4"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258A4 4 0 0 0 17.32 5z"/>',
        network: '<rect x="2" y="2" width="6" height="6" rx="1"/><rect x="16" y="2" width="6" height="6" rx="1"/><rect x="9" y="16" width="6" height="6" rx="1"/><path d="M5 8v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><line x1="12" y1="13" x2="12" y2="16"/>',
        key: '<path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8A6.5 6.5 0 1 0 9.4 10.6z"/><circle cx="16.5" cy="7.5" r="1.5"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        menu: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
        refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
        pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
        play: '<polygon points="6 4 20 12 6 20 6 4"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
        moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
        monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
        // Auto colour mode: a half-filled circle.
        contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
        qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
        mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/>',
        clip: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
        'arrow-up': '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
        reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
        hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
        inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
        face: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1M15 10v1M12 10v3h-1M9.5 15.5a3.6 3.6 0 0 0 5 0"/>',
        fingerprint: '<path d="M6 17c1-1.7 1.500-3.400 1.500-5.500a4.500 4.500 0 0 1 9 0c0 1 0 2-.2 3M12 11.500c0 3.300-.8 6-2.300 8.500M15.900 17.500c-.3 1.200-.7 2.300-1.200 3.300M4 13.500c.2-.7.200-1.300.2-2A7.800 7.800 0 0 1 16.500 5.200M18.900 7.800c.6 1.100.9 2.400.9 3.700 0 1.800-.1 3.400-.5 5"/>',
        lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
        edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
        flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
        clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
        eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
        // The Ratspeak mark: a filled face with drooping whiskers, legible at 14-18 px.
        ratspeak: '<g fill="currentColor" stroke="none"><circle cx="6.2" cy="7" r="4.2"/><circle cx="17.8" cy="7" r="4.2"/><path fill-rule="evenodd" d="M12 22.5c-2.3 0-7-4.6-7-9.2C5 9.6 8.1 7.4 12 7.4s7 2.2 7 5.9c0 4.6-4.7 9.2-7 9.2zM9.4 12a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3zm5.2 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z"/></g><path d="M5.3 15.1 1.2 16.3M5.9 17.5 1.9 18.9M18.7 15.1 22.8 16.3M18.1 17.5 22.1 18.9" fill="none" stroke-width="1.8"/>',
        sidebar: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/>',
        'more-v': '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
        'message-plus': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v6"/><path d="M9 10h6"/>',
        tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1"/>',
        'square-check': '<rect x="3" y="3" width="18" height="18" rx="3"/><polyline points="8 12.5 11 15.5 16 9.5"/>',
        smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
        'smile-plus': '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/><path d="M16 5h6"/><path d="M19 2v6"/>',
        stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
        file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
        camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
        video: '<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
        opportunistic: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
        direct: '<path d="M8 19V5"/><path d="m4 9 4-4 4 4"/><path d="M16 5v14"/><path d="m12 15 4 4 4-4"/>',
        envelope: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
        trophy: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h2.5a1.5 1.5 0 0 1 1.5 1.5V7a4 4 0 0 1-4 4"/><path d="M7 5H4.5A1.5 1.5 0 0 0 3 6.5V7a4 4 0 0 0 4 4"/>',
        // The call's controls and audio outputs.
        'mic-off': '<line x1="2" y1="2" x2="22" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V4a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" y1="19" x2="12" y2="23"/>',
        volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
        headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z"/><path d="M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
        smartphone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="11" y1="18" x2="13" y2="18"/>'
    };

    function esc(value) {
        return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // A live view's refresh: root's children become `content` (an HTML string, or a built element whose
    // children are the new ones) while every node still there is kept. WKWebView clicks only if the node
    // a finger went down on still answers where it lifts, so a control a refresh replaces under a finger
    // never clicks. Siblings match by tag and key (data-key, id, data-hash); a keyed node is never reused
    // for another key. From HTML, unkeyed elements match in order and update in place, so their handlers
    // must be delegated or bound once. From built elements, whose handlers close over their data, an
    // unkeyed one is kept only if it is identical and a keyed one only for its key, so a key must name
    // everything its handlers act on. A switch or field keeps what the person set unless the markup
    // changes it, and a tap's ripple stays.
    var MORPH_KEEP_CLASSES = ['ripple-host', 'is-press'];
    function morphKey(n) {
        return n.nodeType === 1 ? (n.getAttribute('data-key') || n.getAttribute('id') || n.getAttribute('data-hash') || null) : null;
    }
    function morphClass(had, v) {
        var next = (v || '').split(/\s+/).filter(Boolean);
        (had || '').split(/\s+/).forEach(function(c) {
            if (MORPH_KEEP_CLASSES.indexOf(c) !== -1 && next.indexOf(c) === -1) next.push(c);
        });
        return next.join(' ');
    }
    function morphAttrs(from, to) {
        var had = {};
        from.getAttributeNames().forEach(function(name) {
            had[name] = from.getAttribute(name);
            if (!to.hasAttribute(name) && name !== 'class') from.removeAttribute(name);
        });
        to.getAttributeNames().forEach(function(name) {
            var v = name === 'class' ? morphClass(had['class'], to.getAttribute(name)) : to.getAttribute(name);
            if (from.getAttribute(name) !== v) from.setAttribute(name, v);
        });
        if (!to.hasAttribute('class') && from.hasAttribute('class')) {
            var kept = morphClass(from.getAttribute('class'), '');
            if (kept) from.setAttribute('class', kept); else from.removeAttribute('class');
        }
        // What a person set stays theirs unless the markup changes it.
        if ('checked' in from && (had.checked != null) !== to.hasAttribute('checked')) from.checked = to.hasAttribute('checked');
        if ('value' in from && from.tagName === 'INPUT' && (had.value == null ? null : had.value) !== to.getAttribute('value')) from.value = to.getAttribute('value') || '';
        if ('selected' in from && (had.selected != null) !== to.hasAttribute('selected')) from.selected = to.hasAttribute('selected');
    }
    function morphNode(from, to, built) {
        if (from.nodeType !== 1) {
            if (from.data !== to.data) from.data = to.data;
            return;
        }
        // Drawn by its own code (a map's plane): kept as it is.
        if (from.getAttribute('data-morph') === 'keep' && to.getAttribute('data-morph') === 'keep') return;
        morphAttrs(from, to);
        if (from.tagName === 'TEXTAREA') return;
        morphChildren(from, to, built);
    }
    function isRipple(n) {
        return n.nodeType === 1 && n.classList && n.classList.contains('ripple');
    }
    function sameNode(a, b) {
        return typeof a.isEqualNode === 'function' ? a.isEqualNode(b) : a.outerHTML === b.outerHTML;
    }
    function morphChildren(from, to, built) {
        var old = Array.prototype.slice.call(from.childNodes).filter(function(n) { return !isRipple(n); });
        var keyed = {};
        old.forEach(function(n) {
            var k = morphKey(n);
            if (k != null) (keyed[k] = keyed[k] || []).push(n);
        });
        var used = new Set();
        var scan = 0;
        var at = null;
        Array.prototype.slice.call(to.childNodes).forEach(function(next) {
            var k = morphKey(next);
            var match = null;
            if (k != null) {
                match = (keyed[k] || []).filter(function(n) { return n.tagName === next.tagName && !used.has(n); })[0] || null;
            } else if (next.nodeType === 1 || next.nodeType === 3) {
                for (var i = scan; i < old.length; i++) {
                    var n = old[i];
                    if (used.has(n) || n.nodeType !== next.nodeType || morphKey(n) != null) continue;
                    if (n.nodeType === 1 && (n.tagName !== next.tagName || n.getAttribute('type') !== next.getAttribute('type'))) continue;
                    if (built && n.nodeType === 1 && !sameNode(n, next)) continue;
                    match = n;
                    scan = i + 1;
                    break;
                }
            }
            var place = at ? at.nextSibling : from.firstChild;
            while (place && isRipple(place)) place = place.nextSibling;
            if (match) {
                used.add(match);
                morphNode(match, next, built);
                if (match !== place) from.insertBefore(match, place);
                at = match;
            } else {
                to.removeChild(next);
                from.insertBefore(next, place);
                at = next;
            }
        });
        old.forEach(function(n) { if (!used.has(n) && n.parentNode === from) from.removeChild(n); });
    }
    function morph(root, content) {
        if (!root) return root;
        var built = typeof content !== 'string';
        var doc = root.ownerDocument;
        if (!doc || typeof root.getAttributeNames !== 'function') {
            if (!built) { root.innerHTML = content; return root; }
            root.textContent = '';
            while (content.firstChild) root.appendChild(content.firstChild);
            return root;
        }
        var next = content;
        if (!built) {
            next = doc.createElement(root.tagName);
            next.innerHTML = content;
        }
        morphChildren(root, next, built);
        return root;
    }
    // The element itself becomes `html`'s one element, in place.
    function morphElement(el, html) {
        var tmp = el.ownerDocument.createElement('div');
        tmp.innerHTML = html;
        var next = tmp.firstElementChild;
        if (!next) return el;
        if (typeof el.getAttributeNames !== 'function' || next.tagName !== el.tagName) {
            el.parentNode.replaceChild(next, el);
            return next;
        }
        morphNode(el, next, false);
        return el;
    }

    // "Address" reads "address" mid-sentence; "LXMF address" keeps its acronym.
    function lowerFirst(text) {
        return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
    }

    // An unknown name returns '' so an empty slot never pushes a label off centre.
    function icon(name, cls) {
        var glyph = Object.prototype.hasOwnProperty.call(GLYPHS, name) ? GLYPHS[name] : '';
        if (!glyph) return '';
        return '<svg class="ui-ico' + (cls ? ' ' + esc(cls) : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + glyph + '</svg>';
    }

    // A theme family's swatch: its light page and accent on the left, its dark ones on the right, from
    // theme.js's preview colours. family: an entry of RS.appearance.families, or its id. Decorative.
    function swatch(family) {
        var entry = family && family.preview ? family : null;
        if (!entry && RS.appearance) {
            entry = RS.appearance.families.filter(function(f) { return f.id === family; })[0] || null;
        }
        if (!entry) return '';
        var l = entry.preview.light, d = entry.preview.dark;
        return '<svg class="ui-swatch" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
            '<path d="M12 0a12 12 0 0 0 0 24z" fill="' + esc(l[0]) + '"/><path d="M12 0a12 12 0 0 1 0 24z" fill="' + esc(d[0]) + '"/>' +
            '<circle cx="7.2" cy="12" r="3.2" fill="' + esc(l[2]) + '"/><circle cx="16.8" cy="12" r="3.2" fill="' + esc(d[2]) + '"/>' +
            '<circle cx="12" cy="12" r="11.5" fill="none" stroke="currentColor" stroke-opacity=".22"/></svg>';
    }

    // Times: Unix seconds as the runtime sends them; milliseconds are accepted too.
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var use12Hour = (function() {
        try {
            var cycle = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
            return cycle === 'h12' || cycle === 'h11';
        } catch (_) { return false; }
    })();

    function toMs(ts) {
        var value = Number(ts);
        if (!isFinite(value) || value <= 0) return 0;
        return value < 1e11 ? value * 1000 : value;
    }

    function dayDiff(ms, now) {
        var then = new Date(ms), today = new Date(now);
        var a = new Date(then.getFullYear(), then.getMonth(), then.getDate());
        var b = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        return Math.round((b - a) / 86400000);
    }

    function monthDay(date, now) {
        var text = MONTHS[date.getMonth()] + ' ' + date.getDate();
        return date.getFullYear() === new Date(now).getFullYear() ? text : text + ', ' + date.getFullYear();
    }

    function clock(ts) {
        var ms = toMs(ts);
        if (!ms) return '';
        var date = new Date(ms), minutes = String(date.getMinutes()).padStart(2, '0'), hours = date.getHours();
        if (use12Hour) return ((hours % 12) || 12) + ':' + minutes + ' ' + (hours >= 12 ? 'PM' : 'AM');
        return String(hours).padStart(2, '0') + ':' + minutes;
    }

    var time = {
        // Rows: now, 4m, 3h, Yesterday, Tue, Nov 2, Nov 2, 2025.
        row: function(ts) {
            var ms = toMs(ts);
            if (!ms) return '';
            var now = Date.now(), seconds = Math.max(0, (now - ms) / 1000), days = dayDiff(ms, now);
            if (seconds < 60) return 'now';
            if (seconds < 3600) return Math.floor(seconds / 60) + 'm';
            if (days <= 0) return Math.floor(seconds / 3600) + 'h';
            if (days === 1) return 'Yesterday';
            if (days < 7) return DAYS[new Date(ms).getDay()].slice(0, 3);
            return monthDay(new Date(ms), now);
        },
        // Mid-sentence: just now, 4 minutes ago, today at 9:12, yesterday at 9:12, Tuesday at 9:12, Nov 2 at 9:12.
        sentence: function(ts, nowMs) {
            var ms = toMs(ts);
            if (!ms) return '';
            var now = nowMs || Date.now(), seconds = Math.max(0, (now - ms) / 1000), days = dayDiff(ms, now);
            if (seconds < 60) return 'just now';
            if (seconds < 3600) {
                var minutes = Math.floor(seconds / 60);
                return minutes + (minutes === 1 ? ' minute ago' : ' minutes ago');
            }
            if (days <= 0) return 'today at ' + clock(ms);
            if (days === 1) return 'yesterday at ' + clock(ms);
            if (days < 7) return DAYS[new Date(ms).getDay()] + ' at ' + clock(ms);
            return monthDay(new Date(ms), now) + ' at ' + clock(ms);
        },
        lastHeard: function(ts) {
            return toMs(ts) ? 'Last heard ' + time.sentence(ts) : 'Not heard yet';
        },
        // Message bubbles: 9:12 or 09:12, following the system clock.
        clock: clock,
        // Date separators: Today, Yesterday, Tuesday, Nov 2.
        date: function(ts) {
            var ms = toMs(ts);
            if (!ms) return '';
            var now = Date.now(), days = dayDiff(ms, now);
            if (days <= 0) return 'Today';
            if (days === 1) return 'Yesterday';
            if (days < 7) return DAYS[new Date(ms).getDay()];
            return monthDay(new Date(ms), now);
        },
        // The tooltip every displayed time carries.
        full: function(ts) {
            var ms = toMs(ts);
            if (!ms) return '';
            var date = new Date(ms);
            return date.getDate() + ' ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear() + ', ' + clock(ms);
        }
    };

    // One ladder for presence dots, group captions, and headers.
    function presenceFor(lastHeard) {
        var ms = toMs(lastHeard);
        if (!ms) return 'older';
        var age = (Date.now() - ms) / 1000;
        if (age < 2 * 3600) return 'active';
        if (age < 24 * 3600) return 'recent';
        return 'older';
    }

    // Rows mark Active and Seen recently; Older / unknown gets no dot there, only in detail views.
    function rowPresence(lastHeard) {
        var tier = presenceFor(lastHeard);
        return tier === 'older' ? null : tier;
    }

    var PRESENCE = {
        active: ['', 'Active'],
        recent: [' ui-presence--warning', 'Seen recently'],
        older: [' ui-presence--older', 'Older / unknown']
    };
    var AVATAR_SIZES = { 24: 'ui-avatar--24', 32: 'ui-avatar--32', 40: 'ui-avatar--40', 48: 'ui-avatar--48', 64: 'ui-avatar--64', 112: 'ui-avatar--112', row: 'ui-avatar--row', compact: 'ui-avatar--compact' };
    var AVATAR_FACE = { row: 48, compact: 40 };

    // size: 24, 32, 40, 48, 64, 112 (a call's face), 'row' (40 desktop, 48 touch), or 'compact' (32 desktop, 40 touch).
    // presence: 'active', 'recent', 'older', or true for active; omit it for no dot. heard adds
    // "last heard …" to the label.
    function avatar(seed, size, presence, heard) {
        var key = AVATAR_SIZES[size] ? size : 40;
        var face = identityAvatar(seed || '', AVATAR_FACE[key] || key);
        var tier = presence === true ? PRESENCE.active : PRESENCE[presence];
        var label = tier ? tier[1] + (heard ? ', ' + lowerFirst(time.lastHeard(heard)) : '') : '';
        var dot = tier ? '<span class="ui-presence' + tier[0] + '" role="img" aria-label="' + esc(label) + '"></span>' : '';
        return '<span class="ui-avatar ' + AVATAR_SIZES[key] + '">' + face + dot + '</span>';
    }

    // Hashes. Every truncated hash outside a list row is the copy component, and it copies in full.
    function cleanHash(value) { return String(value == null ? '' : value).replace(/\s+/g, ''); }
    function hashGroups(value) { return cleanHash(value).match(/.{1,8}/g) || []; }

    // Mid and short are fixed text, so only full and fit need their own rules.
    var HASH_FORMS = { fit: ' ui-hash--fit', full: ' ui-hash--full', mid: '', short: '' };

    var hash = {
        // 4f9a2c71…e0b3: tight list rows, where the row's detail offers the copy.
        short: function(value) {
            var h = cleanHash(value);
            return h.length <= 12 ? h : h.slice(0, 8) + '…' + h.slice(-4);
        },
        mid: function(value) {
            var h = cleanHash(value);
            return h.length <= 16 ? h : h.slice(0, 8) + '…' + h.slice(-8);
        },
        // Markup in two unbreakable halves, so a wrap is always 2 groups over 2.
        full: function(value) {
            var groups = hashGroups(value);
            if (groups.length <= 2) return esc(groups.join(' '));
            return '<span class="ui-hash-g">' + esc(groups.slice(0, 2).join(' ')) + '</span> ' +
                '<span class="ui-hash-g">' + esc(groups.slice(2).join(' ')) + '</span>';
        },
        // Plain text of a form, for titles and labels.
        text: function(value, form) {
            if (form === 'short') return hash.short(value);
            if (form === 'mid') return hash.mid(value);
            return hashGroups(value).join(' ');
        },
        // The component. opts: { form: 'fit' (default) | 'full' | 'mid' | 'short', noun: 'Address' }.
        copy: function(value, opts) {
            opts = opts || {};
            var full = cleanHash(value);
            if (!full) return '<span class="ui-hash">—</span>';
            var form = Object.prototype.hasOwnProperty.call(HASH_FORMS, opts.form) ? opts.form : 'fit';
            var noun = opts.noun || 'Address';
            var action = esc('Copy ' + lowerFirst(noun));
            var body = form === 'full' ? hash.full(full) : esc(hash.text(full, form === 'fit' ? 'full' : form));
            return '<span class="ui-hash-copy" data-hash="' + esc(full) + '" data-noun="' + esc(noun) + '" data-hash-form="' + form + '">' +
                '<span class="ui-hash' + HASH_FORMS[form] + '" dir="ltr" title="' + action + '">' + body + '</span>' +
                '<button type="button" class="ui-hash-btn" aria-label="' + action + '" title="' + action + '">' + icon('copy') + '</button></span>';
        }
    };

    function copyHash(wrap) {
        var full = wrap.getAttribute('data-hash') || '';
        var noun = wrap.getAttribute('data-noun') || 'Address';
        var pending = typeof RS.copyText === 'function' ? RS.copyText(full) : Promise.resolve(false);
        Promise.resolve(pending).then(function(ok) {
            if (!ok) {
                if (typeof showToast === 'function') showToast('Could not copy ' + lowerFirst(noun), 'toast-error', 3000);
                return;
            }
            if (typeof showCopyConfirmationToast === 'function') showCopyConfirmationToast(noun);
            var button = wrap.querySelector('.ui-hash-btn');
            if (!button) return;
            button.innerHTML = icon('check');
            button.classList.add('is-done');
            clearTimeout(button._rsCopiedTimer);
            button._rsCopiedTimer = setTimeout(function() {
                button.innerHTML = icon('copy');
                button.classList.remove('is-done');
            }, 2000);
        });
    }

    // Fit: the longest of full, 8…8, and 8…4 that fits the width the layout already gives it.
    var FIT = '.ui-hash-copy[data-hash-form="fit"]';
    var fitted = new Set();

    function fitHash(wrap) {
        var value = wrap.firstElementChild;
        if (!value || !wrap.clientWidth) return;
        var full = wrap.getAttribute('data-hash');
        var forms = [hash.text(full), hash.mid(full), hash.short(full)];
        for (var i = 0; i < forms.length; i++) {
            if (value.textContent !== forms[i]) value.textContent = forms[i];
            if (value.scrollWidth <= value.clientWidth + 0.5) return;
        }
    }

    var resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(function(entries) {
        entries.forEach(function(entry) {
            if (!entry.target.isConnected) release(entry.target);
            else fitHash(entry.target);
        });
    }) : null;

    function release(wrap) {
        fitted.delete(wrap);
        if (resizeObserver) resizeObserver.unobserve(wrap);
    }

    function watch(wrap) {
        if (fitted.has(wrap)) return;
        fitted.add(wrap);
        if (resizeObserver) resizeObserver.observe(wrap);
        else fitHash(wrap);
    }

    function refitAll() {
        fitted.forEach(function(wrap) {
            if (!wrap.isConnected) release(wrap);
            else fitHash(wrap);
        });
    }

    function watchAdded(records) {
        var added = false;
        records.forEach(function(record) {
            Array.prototype.forEach.call(record.addedNodes, function(node) {
                if (node.nodeType !== 1) return;
                if (node.matches(FIT)) { watch(node); added = true; }
                if (node.firstElementChild) {
                    Array.prototype.forEach.call(node.querySelectorAll(FIT), function(wrap) { watch(wrap); added = true; });
                }
            });
        });
        // Wraps removed since the last pass are released here, so the set never outgrows the screen.
        if (added) fitted.forEach(function(wrap) { if (!wrap.isConnected) release(wrap); });
    }

    function start() {
        Array.prototype.forEach.call(document.querySelectorAll(FIT), watch);
        if (typeof MutationObserver === 'function') {
            new MutationObserver(watchAdded).observe(document.body, { childList: true, subtree: true });
        }
        window.addEventListener('ratspeak-text-scale-changed', refitAll);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(refitAll);
    }

    document.addEventListener('click', function(event) {
        var target = event.target && event.target.closest &&
            event.target.closest('.ui-hash-copy > .ui-hash, .ui-hash-copy > .ui-hash-btn');
        if (target) copyHash(target.parentNode);
    });

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);

    // The mark after a Ratspeak user's name, at the name's size.
    function mark() {
        return '<span class="ui-name-mark" role="img" aria-label="Ratspeak user" title="Ratspeak user">' + icon('ratspeak') + '</span>';
    }

    function compact() {
        return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches;
    }

    // A stamp cost as people read it: one decimal, no trailing zero (22.5, 23.2, 13).
    function stampCost(value) {
        var v = Number(value);
        if (value === null || value === undefined || value === '' || !isFinite(v)) return '';
        return String(Math.round(v * 10) / 10);
    }

    function sliderFormat(fmt) {
        return fmt === 'int' ? function(v) { return String(Math.round(Number(v))); } : stampCost;
    }

    function sliderAt(v, min, max) {
        return (max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0).toFixed(4);
    }

    function sliderValueText(v, o, fmt) {
        var s = fmt(v);
        if (Math.abs(v - o.def) < 1e-9) return s + ', the default';
        if (v <= o.min) return s + ', the lowest';
        if (v >= o.max) return s + ', the highest';
        return s;
    }

    function sliderScaleAt(changed, disabled, def, fmt) {
        return changed && !disabled
            ? '<button type="button" class="ui-link at" data-slider-reset aria-label="Use the default, ' + esc(fmt(def)) + '">Use default</button>'
            : '<span class="at" aria-hidden="true">Default</span>';
    }

    // One number on a range, as a stacked property row. o: { id, label, desc, help (text), value, min, max,
    // step, def, ticks (a tick per step), format: 'cost' | 'int', disabled }. RS.kit.wireSlider makes it live.
    function slider(o) {
        var fmt = sliderFormat(o.format);
        var value = Number(o.value), min = Number(o.min), max = Number(o.max), def = Number(o.def), step = Number(o.step) || 1;
        var changed = Math.abs(value - def) > 1e-9;
        var ticks = '';
        if (o.ticks) {
            for (var t = min; t <= max + 1e-9; t += step) {
                if (Math.abs(t - def) > 1e-9) ticks += '<span class="ui-slider-tick" style="--at:' + sliderAt(t, min, max) + '"></span>';
            }
        }
        var described = [o.desc ? o.id + '-desc' : '', o.help ? o.id + '-help' : ''].filter(Boolean).join(' ');
        return '<div class="ui-prop settings-prop-stack ui-prop--slider' + (o.disabled ? ' is-disabled' : '') + '" id="' + esc(o.id) + '-row"' +
                ' data-min="' + min + '" data-max="' + max + '" data-def="' + def + '" data-step="' + step + '" data-fmt="' + (o.format === 'int' ? 'int' : 'cost') + '">' +
            '<span class="ui-prop-text"><span class="ui-slider-head"><span class="ui-prop-label" id="' + esc(o.id) + '-label">' + esc(o.label) + '</span>' +
                '<span class="ui-prop-value" aria-hidden="true" data-slider-value>' + esc(fmt(value)) + '</span></span>' +
                (o.desc ? '<span class="ui-prop-desc" id="' + esc(o.id) + '-desc">' + esc(o.desc) + '</span>' : '') + '</span>' +
            '<div class="ui-slider-box">' +
                '<div class="ui-slider" style="--v:' + sliderAt(value, min, max) + '">' + ticks +
                    '<span class="ui-slider-mark" style="--at:' + sliderAt(def, min, max) + '"></span>' +
                    '<input type="range" id="' + esc(o.id) + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '"' +
                        ' aria-labelledby="' + esc(o.id) + '-label"' + (described ? ' aria-describedby="' + esc(described) + '"' : '') +
                        ' aria-valuetext="' + esc(sliderValueText(value, { min: min, max: max, def: def }, fmt)) + '"' + (o.disabled ? ' disabled' : '') + '>' +
                '</div>' +
                '<div class="ui-slider-scale" style="--at:' + sliderAt(def, min, max) + '">' +
                    '<span class="min" aria-hidden="true">' + esc(fmt(min)) + '</span>' +
                    sliderScaleAt(changed, o.disabled, def, fmt) +
                    '<span class="max" aria-hidden="true">' + esc(fmt(max)) + '</span>' +
                '</div>' +
                (o.help ? '<p class="ui-help" id="' + esc(o.id) + '-help" data-slider-help>' + esc(o.help) + '</p>' : '') +
            '</div></div>';
    }

    // Makes a slider row live. opts: { onInput(v), onCommit(v) }. Pointer changes commit on release; keys
    // commit 500 ms after the last press. Page Up/Down move ten steps, Home/End to the ends.
    // Returns { value(), set(v), setDisabled(on), setHelp(text) }.
    function wireSlider(row, opts) {
        opts = opts || {};
        var input = row && row.querySelector('input[type=range]');
        if (!input) return null;
        if (row._rsSlider) { row._rsSlider.opts = opts; return row._rsSlider.api; }
        var o = { min: Number(row.dataset.min), max: Number(row.dataset.max), def: Number(row.dataset.def), step: Number(row.dataset.step) || 1 };
        var fmt = sliderFormat(row.dataset.fmt);
        var state = { opts: opts, timer: null, keyed: false };
        function value() { return Number(input.value); }
        function paint(restoreFocus) {
            var v = value();
            row.querySelector('.ui-slider').style.setProperty('--v', sliderAt(v, o.min, o.max));
            row.querySelector('[data-slider-value]').textContent = fmt(v);
            input.setAttribute('aria-valuetext', sliderValueText(v, o, fmt));
            var at = row.querySelector('.ui-slider-scale .at');
            var changed = Math.abs(v - o.def) > 1e-9;
            var wantButton = changed && !input.disabled;
            if (at && (at.tagName === 'BUTTON') !== wantButton) {
                var hadFocus = document.activeElement === at;
                var holder = document.createElement('div');
                holder.innerHTML = sliderScaleAt(changed, input.disabled, o.def, fmt);
                at.parentNode.insertBefore(holder.firstChild, at);
                at.parentNode.removeChild(at);
                if (hadFocus || restoreFocus) input.focus();
            } else if (restoreFocus) {
                input.focus();
            }
        }
        function commit() {
            clearTimeout(state.timer);
            state.timer = null;
            if (typeof state.opts.onCommit === 'function') state.opts.onCommit(value());
        }
        function later() {
            clearTimeout(state.timer);
            state.timer = setTimeout(commit, 500);
        }
        function moved() {
            paint(false);
            if (typeof state.opts.onInput === 'function') state.opts.onInput(value());
        }
        input.addEventListener('input', moved);
        input.addEventListener('change', function() {
            if (state.keyed) later();
            else commit();
        });
        input.addEventListener('pointerdown', function() { state.keyed = false; });
        input.addEventListener('keydown', function(event) {
            state.keyed = true;
            var to = null;
            if (event.key === 'PageUp') to = value() + o.step * 10;
            else if (event.key === 'PageDown') to = value() - o.step * 10;
            else if (event.key === 'Home') to = o.min;
            else if (event.key === 'End') to = o.max;
            if (to === null || input.disabled) return;
            event.preventDefault();
            input.value = String(Math.min(o.max, Math.max(o.min, to)));
            moved();
            later();
        });
        row.addEventListener('click', function(event) {
            if (!event.target.closest || !event.target.closest('[data-slider-reset]') || input.disabled) return;
            input.value = String(o.def);
            paint(true);
            if (typeof state.opts.onInput === 'function') state.opts.onInput(value());
            commit();
        });
        var api = {
            value: value,
            set: function(v) {
                clearTimeout(state.timer);
                state.timer = null;
                input.value = String(v);
                paint(false);
            },
            setDisabled: function(on) {
                input.disabled = !!on;
                row.classList.toggle('is-disabled', !!on);
                paint(false);
            },
            setHelp: function(text) {
                var help = row.querySelector('[data-slider-help]');
                if (help) help.textContent = text;
            },
            busy: function() { return state.timer !== null; }
        };
        state.api = api;
        row._rsSlider = state;
        return api;
    }

    var FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    var dialogSeq = 0;

    // A dialog on desktop and a bottom sheet on a phone. opts: { title, size: 'md' | 'lg', className,
    // body, foot, sheet (markup in place of body and foot), onClose(value), focus: selector (false leaves
    // focus, and a phone's keyboard, where it is), locked (no close button; only its own actions close it),
    // canClose() (false while it must stay open, as during a send), closeButton: false (Escape, the scrim,
    // a swipe, and Back still close it; with no title or head the head is left out), labelledBy (the id
    // that names it when it has no head) }.
    // Returns { modal, dialog, body, foot, close(value), q(selector) }.
    function dialog(opts) {
        opts = opts || {};
        var titleId = 'ui-dialog-title-' + (++dialogSeq);
        var previous = document.activeElement;
        var modal = document.createElement('div');
        var closeButton = !opts.locked && opts.closeButton !== false;
        var head = !!(opts.head || opts.title || closeButton);
        // rs-sheet-shell + open: native Back closes the top sheet through _ratspeakDismiss.
        modal.className = 'ui-modal rs-sheet-shell open';
        modal.setAttribute('role', 'presentation');
        modal.innerHTML = '<div class="ui-dialog' + (opts.size ? ' ui-dialog--' + esc(opts.size) : '') + (opts.className ? ' ' + esc(opts.className) : '') +
            '" role="dialog" aria-modal="true" aria-labelledby="' + (head ? titleId : esc(opts.labelledBy || '')) + '" tabindex="-1">' +
            '<div class="ui-dialog-handle" aria-hidden="true"></div>' +
            (head ? '<div class="ui-dialog-head">' + (opts.head || '<h2 class="ui-dialog-title">' + esc(opts.title || '') + '</h2>') +
                (closeButton ? '<button type="button" class="ui-icon-btn" data-ui-close aria-label="Close" title="Close">' + icon('x') + '</button>' : '') + '</div>' : '') +
            (opts.sheet != null ? opts.sheet
                : '<div class="ui-dialog-body">' + (opts.body || '') + '</div>' + (opts.foot ? '<div class="ui-dialog-foot">' + opts.foot + '</div>' : '')) +
            '</div>';
        var box = modal.firstElementChild;
        var heading = box.querySelector('.ui-dialog-head h2, .ui-dialog-head .ui-dialog-title');
        if (heading) heading.id = titleId;
        var closed = false;

        // Every way a person can close it (Close, Escape, the scrim, a swipe, Back) asks first.
        function allowed() { return typeof opts.canClose !== 'function' || opts.canClose() !== false; }
        function dismissible() { return !opts.locked && allowed(); }

        function onKey(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (dismissible()) close(null);
            } else if (e.key === 'Tab') {
                var items = Array.prototype.filter.call(box.querySelectorAll(FOCUSABLE), function(el) { return el.offsetParent !== null; });
                if (!items.length) return;
                var first = items[0], last = items[items.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        }

        function close(value) {
            if (closed) return;
            closed = true;
            modal.removeEventListener('keydown', onKey);
            // It fades out (.is-closing) and then leaves the page; native Back no longer sees it.
            modal.classList.remove('open');
            modal.classList.add('is-closing');
            setTimeout(function() { if (modal.parentNode) modal.parentNode.removeChild(modal); }, 200);
            if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
                try { previous.focus({ preventScroll: true }); } catch (_) {}
            }
            if (typeof opts.onClose === 'function') opts.onClose(value);
        }

        modal.addEventListener('keydown', onKey);
        modal.addEventListener('click', function(e) {
            // A data-ui-close button is the dialog's own action, so it works in a locked dialog too.
            if (e.target.closest && e.target.closest('[data-ui-close]')) { if (allowed()) close(null); }
            else if (e.target === modal && dismissible()) close(null);
        });
        modal._ratspeakDismiss = function() { if (dismissible()) close(null); return true; };
        document.body.appendChild(modal);
        if (!opts.locked && compact() && RS.gestures && typeof RS.gestures.attachDragDismiss === 'function') {
            RS.gestures.attachDragDismiss(box, {
                axis: 'y',
                blockIfScrolled: true,
                skipIf: function(e) { return !dismissible() || !!(e.target.closest && e.target.closest('button, input, textarea, select, a, video')); },
                scrim: modal,
                onCommit: function() { if (!dismissible()) return false; close(null); }
            });
        }
        if (opts.focus !== false) {
            var target = (opts.focus && box.querySelector(opts.focus)) || (!compact() && box.querySelector('input:not([type="checkbox"]):not([type="radio"]), textarea')) || box;
            try { target.focus({ preventScroll: true }); } catch (_) {}
        }
        return {
            modal: modal,
            dialog: box,
            body: box.querySelector('.ui-dialog-body'),
            foot: box.querySelector('.ui-dialog-foot'),
            close: close,
            isOpen: function() { return !closed; },
            q: function(selector) { return box.querySelector(selector); }
        };
    }

    // Detail header: back (phone), one identity button (avatar or tile, name, one status line), trailing icon buttons.
    // o: { back (label), lead, name | nameHtml, sub (html), label (aria), actions, after, rule, id, cls }.
    function detailHead(o) {
        o = o || {};
        return '<header class="ui-detail-head' + (o.rule ? ' ui-detail-head--rule' : '') + (o.cls ? ' ' + esc(o.cls) : '') + '"' + (o.id ? ' id="' + esc(o.id) + '"' : '') + '>' +
            (o.back ? '<button type="button" class="ui-icon-btn ui-phone-only" aria-label="' + esc(o.back) + '" title="Back">' + icon('chevron-left') + '</button>' : '') +
            '<button type="button" class="ui-who" aria-label="' + esc(o.label || o.name || 'Details') + '">' + (o.lead || '') +
                '<span class="ui-who-text"><span class="ui-who-name">' + (o.nameHtml || esc(o.name)) + '</span>' +
                (o.sub ? '<span class="ui-who-sub">' + o.sub + '</span>' : '') + '</span></button>' +
            (o.actions ? '<div class="ui-pane-actions">' + o.actions + '</div>' : '') + (o.after || '') +
        '</header>';
    }

    // A call control: a disc with its label under it, the whole box the target. kind: answer, end (the
    // handset turned down), toggle (Mute, Speaker, the audio route, Message, Close) or hold (Hold to talk).
    // o: { pressed (aria-pressed; a pressed toggle says so in its label too), menu (opens one), disabled,
    // aria (a name beyond the label), sub (a second line), id, cls, data ({ name: value }) }.
    function callBtn(kind, glyphName, label, o) {
        o = o || {};
        var data = o.data ? Object.keys(o.data).map(function(key) { return ' data-' + esc(key) + '="' + esc(o.data[key]) + '"'; }).join('') : '';
        return '<button type="button" class="ui-call-btn ui-call-btn--' + esc(kind) + (o.cls ? ' ' + esc(o.cls) : '') + '"' +
            (o.id ? ' id="' + esc(o.id) + '"' : '') + data +
            (o.pressed != null ? ' aria-pressed="' + (o.pressed ? 'true' : 'false') + '"' : '') +
            (o.menu ? ' aria-haspopup="menu"' : '') + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + (o.disabled ? ' disabled' : '') + '>' +
            '<span class="disc" aria-hidden="true">' + icon(glyphName) + '</span>' +
            '<span class="lbl">' + esc(label) + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span></button>';
    }

    function glyph(value) { return /^\s*</.test(value || '') ? value : icon(value); }

    // A menu under its trigger on desktop, a sheet on a phone. opts: { title (the sheet's head and the
    // menu's name), label (its name when there is no title), caption, items, align: 'end' (default) or
    // 'start', placement: 'top', rect (an anchor box in place of the trigger's), sheet (true or false
    // forces one), around ({ el, rect(), band(), scroller, end }: a message, so a phone shows the menu
    // at it with placeAround in place of the sheet), hints (show hints on desktop too), keepFocus
    // (leave focus, and a phone's keyboard, where it is), cls, onClose(item | null) }.
    // Item: { label, hint, icon (glyph name or svg), checked (radio items), danger, disabled, onSelect }
    // or { separator: true }. Returns { trigger, el, close() }, or null when a second press closed it.
    var openMenu = null;
    function closeMenu() {
        if (openMenu) openMenu.close(null);
    }

    function menuItemsHtml(items, hints) {
        return items.map(function(item, index) {
            if (item.separator) return '<div class="ui-menu-sep" role="separator"></div>';
            var radio = Object.prototype.hasOwnProperty.call(item, 'checked');
            return '<button type="button" class="ui-menu-item' + (item.danger ? ' ui-menu-item--danger' : '') + '" role="' + (radio ? 'menuitemradio' : 'menuitem') + '"' +
                (radio ? ' aria-checked="' + (item.checked ? 'true' : 'false') + '"' : '') + (item.disabled ? ' disabled' : '') + ' data-ui-menu-index="' + index + '">' +
                (item.icon ? glyph(item.icon) : '') + '<span class="lbl">' + esc(item.label) + (hints && item.hint ? '<small>' + esc(item.hint) + '</small>' : '') + '</span>' +
                (radio && item.checked ? icon('check', 'check') : '') + '</button>';
        }).join('');
    }

    function placeMenu(pop, rect, opts) {
        var safe = typeof safeAreaInsets === 'function' ? safeAreaInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
        var m = 8, w = pop.offsetWidth, h = pop.offsetHeight;
        var minX = safe.left + m, maxX = window.innerWidth - safe.right - m;
        var minY = safe.top + m, maxY = window.innerHeight - safe.bottom - m;
        var start = opts.align === 'start';
        var left = Math.max(minX, Math.min(start ? rect.left : rect.right - w, maxX - w));
        var above = rect.top - 4 - h, below = rect.bottom + 4;
        var up = opts.placement === 'top' ? above >= minY : (below + h > maxY && above >= minY);
        pop.style.left = Math.round(left) + 'px';
        pop.style.top = Math.round(Math.max(minY, Math.min(up ? above : below, maxY - h))) + 'px';
    }

    // Panels at a message (a phone's long press): `upper` (optional) just above it, `lower` just below;
    // both below, or both above, when a side lacks room, the upper one always nearest the message;
    // docked in the band when nothing fits. o: { rect() (the message box), band() ({ top, bottom }: the
    // visible transcript), upper, lower, end (align right edges), scroller, scroll (it may move to make
    // room) }. Returns 'split', 'below', 'above', or 'dock'.
    var AT_GAP = 8, AT_EDGE = 12;
    function placeAround(o, settled) {
        var g = AT_GAP, band = o.band(), r = o.rect();
        var upper = o.upper || null, lower = o.lower;
        var uh = upper ? upper.offsetHeight : 0, ua = upper ? uh + g : 0, lh = lower.offsetHeight;
        function fits(t, h) { return t >= band.top && t + h <= band.bottom; }
        var placement = null, upperTop, lowerTop;
        if ((!upper || fits(r.top - ua, uh)) && fits(r.bottom + g, lh)) {
            placement = upper ? 'split' : 'below';
            upperTop = r.top - ua;
            lowerTop = r.bottom + g;
        } else if (fits(r.bottom + g, ua + lh)) {
            placement = 'below';
            upperTop = r.bottom + g;
            lowerTop = upperTop + ua;
        } else if (fits(r.top - ua - g - lh, lh + ua)) {
            placement = 'above';
            upperTop = r.top - ua;
            lowerTop = upperTop - g - lh;
        }
        // The smallest transcript shift (+ scrolls down) that fits split, then below; it also reveals a
        // message partly under the header or composer.
        if (o.scroll && o.scroller && !settled && (!placement || r.top < band.top || r.bottom > band.bottom)) {
            var ranges = [
                [r.bottom + g + lh - band.bottom, r.top - ua - band.top],
                [r.bottom + g + ua + lh - band.bottom, r.top - band.top]
            ];
            for (var i = 0; i < ranges.length; i++) {
                var lo = ranges[i][0], hi = ranges[i][1];
                if (lo > hi) continue;
                var delta = lo > 0 ? lo : (hi < 0 ? hi : 0);
                var before = o.scroller.scrollTop;
                if (delta) o.scroller.scrollTop = before + delta;
                if (o.scroller.scrollTop !== before) return placeAround(o, true);
                break;
            }
        }
        if (!placement) {
            placement = 'dock';
            lowerTop = band.bottom - lh;
            upperTop = lowerTop - ua;
            if (upperTop < band.top) {
                upperTop = band.top;
                lowerTop = upperTop + ua;
            }
        }
        var safe = typeof safeAreaInsets === 'function' ? safeAreaInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
        function put(panel, top, below) {
            var w = panel.offsetWidth;
            var left = Math.max(AT_EDGE + safe.left, Math.min(o.end ? r.right - w : r.left, window.innerWidth - w - AT_EDGE - safe.right));
            panel.style.left = Math.round(left) + 'px';
            panel.style.top = Math.round(top) + 'px';
            panel.style.setProperty('--ui-at-origin', (below ? 'top ' : 'bottom ') + (o.end ? 'right' : 'left'));
            panel.style.setProperty('--ui-at-shift', (below ? -4 : 4) + 'px');
        }
        if (upper) put(upper, upperTop, placement === 'below');
        put(lower, lowerTop, placement === 'split' || placement === 'below');
        return placement;
    }

    function menu(trigger, opts) {
        opts = opts || {};
        var items = opts.items || [];
        // A second press on the same trigger closes its menu.
        if (openMenu && trigger && openMenu.trigger === trigger) {
            closeMenu();
            return null;
        }
        closeMenu();
        var useSheet = opts.sheet != null ? !!opts.sheet : compact();
        // A message's actions open at the message, never in a sheet.
        var around = useSheet && opts.around ? opts.around : null;
        if (around) useSheet = false;
        var name = opts.title || opts.label || '';
        var caption = opts.caption ? '<div class="ui-menu-caption">' + esc(opts.caption) + '</div>' : '';
        var handle = { trigger: trigger, closed: false };
        var expands = !!(trigger && trigger.setAttribute);
        function choose(index) {
            var item = items[index];
            if (!item || item.disabled || item.separator) return;
            handle.close(item);
            if (typeof item.onSelect === 'function') item.onSelect();
        }
        function finish(value) {
            if (openMenu === handle) openMenu = null;
            if (expands) trigger.setAttribute('aria-expanded', 'false');
            if (typeof opts.onClose === 'function') opts.onClose(value || null);
        }
        if (expands) trigger.setAttribute('aria-expanded', 'true');
        if (useSheet) {
            var sheet = dialog({
                title: opts.title || '',
                className: opts.cls,
                focus: opts.keepFocus ? false : null,
                sheet: '<div class="ui-menu ui-menu--sheet" role="menu"' + (name ? ' aria-label="' + esc(name) + '"' : '') + '>' + caption + menuItemsHtml(items, true) + '</div>',
                onClose: function(value) { handle.closed = true; finish(value); }
            });
            // Focus stays in the field behind, so its keyboard stays up: the sheet rides above it.
            if (opts.keepFocus) sheet.modal.classList.add('ui-modal--keeps-keyboard');
            sheet.dialog.addEventListener('mousedown', function(e) { if (opts.keepFocus) e.preventDefault(); });
            sheet.dialog.addEventListener('click', function(e) {
                var btn = e.target.closest && e.target.closest('[data-ui-menu-index]');
                if (btn) choose(Number(btn.getAttribute('data-ui-menu-index')));
            });
            handle.el = sheet.dialog;
            handle.close = function(value) { sheet.close(value); };
            openMenu = handle;
            return handle;
        }
        var pop = document.createElement('div');
        pop.className = 'ui-menu ui-pop' + (around ? ' ui-pop--at' : '') + (opts.cls ? ' ' + opts.cls : '');
        pop.setAttribute('role', 'menu');
        if (name) pop.setAttribute('aria-label', name);
        pop.innerHTML = caption + menuItemsHtml(items, !!opts.hints);
        document.body.appendChild(pop);
        var at = around && {
            rect: around.rect || function() { return around.el.getBoundingClientRect(); },
            band: around.band, lower: pop, end: !!around.end, scroller: around.scroller, scroll: true
        };
        if (at) {
            around.el.classList.add('is-pressed');
            if (around.scroller) around.scroller.classList.add('is-acting');
            placeAround(at);
            at.scroll = false;
        } else {
            placeMenu(pop, opts.rect || trigger.getBoundingClientRect(), opts);
        }
        function reflow() {
            if (handle.closed) return;
            if (at) {
                var r = around.el.isConnected ? at.rect() : null, band = at.band();
                if (!r || r.bottom < band.top || r.top > band.bottom) handle.close(null);
                else placeAround(at);
            } else if (!opts.rect && trigger.isConnected) {
                placeMenu(pop, trigger.getBoundingClientRect(), opts);
            }
        }
        function outside(e) {
            if (pop.contains(e.target) || (!at && trigger && trigger.contains && trigger.contains(e.target))) return;
            handle.close(null);
        }
        function onKey(e) {
            var buttons = Array.prototype.slice.call(pop.querySelectorAll('.ui-menu-item:not([disabled])'));
            var at = buttons.indexOf(document.activeElement);
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                handle.close(null, true);
            } else if (e.key === 'Tab') {
                handle.close(null);
            } else if (/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key) && buttons.length) {
                e.preventDefault();
                var next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
                    at === -1 && e.key === 'ArrowUp' ? buttons.length - 1 :
                    (at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next].focus();
            }
        }
        pop.addEventListener('mousedown', function(e) { if (opts.keepFocus) e.preventDefault(); });
        pop.addEventListener('click', function(e) {
            var btn = e.target.closest && e.target.closest('[data-ui-menu-index]');
            if (btn) choose(Number(btn.getAttribute('data-ui-menu-index')));
        });
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', reflow);
        window.addEventListener('scroll', reflow, true);
        handle.el = pop;
        handle.close = function(value, returnFocus) {
            if (handle.closed) return;
            handle.closed = true;
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', reflow);
            window.removeEventListener('scroll', reflow, true);
            var hadFocus = pop.contains(document.activeElement);
            if (pop.parentNode) pop.parentNode.removeChild(pop);
            if (at) {
                around.el.classList.remove('is-pressed');
                if (around.scroller) around.scroller.classList.remove('is-acting');
            }
            if ((hadFocus || returnFocus) && trigger && trigger.focus && trigger.isConnected) {
                try { trigger.focus({ preventScroll: true }); } catch (_) { trigger.focus(); }
            }
            finish(value);
        };
        openMenu = handle;
        if (!opts.keepFocus) {
            // The checked item when there is one, else the first that can be picked.
            var first = pop.querySelector('.ui-menu-item[aria-checked="true"]:not([disabled])') ||
                pop.querySelector('.ui-menu-item:not([disabled])');
            if (first) try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); }
        }
        return handle;
    }

    // ------------------------------------------------------------------ RS.kit.popover
    // An anchored, non-modal panel above or below its trigger on desktop; a kit.dialog sheet on a
    // phone. opts: { html, label, describedBy, className, sheetClass, head (sheet head markup), sheet
    // (force true or false), focus (selector), align: 'end' (right edges together; default the left
    // edges), placement: 'below' (under the trigger; default above when there is room) or 'side' (beside
    // the trigger's sidebar, bottoms level; the other side when there is no room), onClose() }.
    // Escape, an outside click, or a second press on the trigger closes it, and focus returns to the
    // trigger. Returns { el, close(), isOpen() }.
    var openPopover = null;
    function popover(trigger, opts) {
        opts = opts || {};
        if (openPopover && openPopover.trigger === trigger) { openPopover.close(true); return null; }
        if (openPopover) openPopover.close(false);
        var handle = { trigger: trigger, closed: false };
        var expands = !!(trigger && trigger.setAttribute);
        if (expands) trigger.setAttribute('aria-expanded', 'true');
        function finish() {
            if (openPopover === handle) openPopover = null;
            if (expands) trigger.setAttribute('aria-expanded', 'false');
            if (typeof opts.onClose === 'function') opts.onClose();
        }
        var useSheet = opts.sheet != null ? !!opts.sheet : compact();
        if (useSheet) {
            var sheet = dialog({
                className: opts.sheetClass || opts.className,
                head: opts.head,
                title: opts.head ? null : opts.label,
                body: opts.html,
                focus: opts.focus || null,
                onClose: function() { handle.closed = true; finish(); }
            });
            if (opts.describedBy) sheet.dialog.setAttribute('aria-describedby', opts.describedBy);
            if (opts.label) sheet.dialog.setAttribute('aria-label', opts.label);
            handle.el = sheet.dialog;
            handle.close = function() { sheet.close(null); };
            handle.isOpen = function() { return !handle.closed; };
            openPopover = handle;
            return handle;
        }
        var pop = document.createElement('div');
        pop.className = 'ui-pop ui-pop--panel' + (opts.className ? ' ' + opts.className : '');
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-modal', 'false');
        if (opts.label) pop.setAttribute('aria-label', opts.label);
        if (opts.describedBy) pop.setAttribute('aria-describedby', opts.describedBy);
        pop.innerHTML = opts.html || '';
        document.body.appendChild(pop);
        function place() {
            if (handle.closed || !trigger.isConnected) return;
            var r = trigger.getBoundingClientRect(), m = 8;
            if (opts.placement === 'side') {
                var rail = (trigger.closest && trigger.closest('.ui-sidebar')) || trigger;
                var box = rail.getBoundingClientRect();
                var foot = Math.max(8, window.innerHeight - r.bottom);
                pop.style.bottom = Math.round(foot) + 'px';
                pop.style.top = '';
                pop.style.maxHeight = Math.round(Math.min(640, window.innerHeight - foot - 16)) + 'px';
                var flip = box.right + m + pop.offsetWidth > window.innerWidth - 8;
                pop.style.left = Math.round(flip ? Math.max(8, box.left - m - pop.offsetWidth) : box.right + m) + 'px';
                pop.style.transformOrigin = 'bottom ' + (flip ? 'right' : 'left');
                return;
            }
            var room = r.top - m - 16;
            var below = opts.placement === 'below';
            if (below) {
                var under = window.innerHeight - r.bottom - m - 16;
                pop.style.maxHeight = Math.round(Math.max(240, Math.min(640, under))) + 'px';
                pop.style.top = Math.round(Math.max(16, Math.min(r.bottom + m, window.innerHeight - pop.offsetHeight - 16))) + 'px';
                pop.style.bottom = '';
            } else if (room < 240) {
                pop.style.top = Math.round(Math.min(r.bottom + m, window.innerHeight - pop.offsetHeight - 16)) + 'px';
                pop.style.bottom = '';
            } else {
                pop.style.bottom = Math.round(window.innerHeight - r.top + m) + 'px';
                pop.style.top = '';
                pop.style.maxHeight = Math.round(Math.min(640, room)) + 'px';
            }
            var end = opts.align === 'end';
            pop.style.left = Math.round(Math.max(8, Math.min(end ? r.right - pop.offsetWidth : r.left, window.innerWidth - pop.offsetWidth - 8))) + 'px';
            if (below || end) pop.style.transformOrigin = (below ? 'top ' : 'bottom ') + (end ? 'right' : 'left');
        }
        place();
        function outside(e) {
            if (pop.contains(e.target) || (trigger && trigger.contains && trigger.contains(e.target))) return;
            // A menu or dialog opened from inside the popover keeps it open.
            if (e.target.closest && e.target.closest('.ui-pop, .ui-modal')) return;
            handle.close(false);
        }
        function onKey(e) {
            if (e.key === 'Escape') {
                if (document.querySelector('.ui-modal.open, .ui-menu.ui-pop')) return;
                e.preventDefault();
                handle.close(true);
            } else if (e.key === 'Tab' && pop.contains(document.activeElement)) {
                var items = Array.prototype.filter.call(pop.querySelectorAll(FOCUSABLE), function(el) { return el.offsetParent !== null; });
                if (!items.length) return;
                var first = items[0], last = items[items.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        }
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', place);
        handle.el = pop;
        handle.place = place;
        handle.isOpen = function() { return !handle.closed; };
        handle.close = function(returnFocus) {
            if (handle.closed) return;
            handle.closed = true;
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', place);
            var hadFocus = pop.contains(document.activeElement);
            pop.classList.add('is-closing');
            setTimeout(function() { if (pop.parentNode) pop.parentNode.removeChild(pop); }, 120);
            if ((hadFocus || returnFocus) && trigger && trigger.focus && trigger.isConnected) {
                try { trigger.focus({ preventScroll: true }); } catch (_) { trigger.focus(); }
            }
            finish();
        };
        openPopover = handle;
        var target = (opts.focus && pop.querySelector(opts.focus)) || pop;
        if (target === pop) pop.setAttribute('tabindex', '-1');
        try { target.focus({ preventScroll: true }); } catch (_) {}
        return handle;
    }

    // ------------------------------------------------------------------ RS.kit.netStatus
    // One status component for every client: you and the network. It shows and
    // switches existing connections; it never adds, edits, or hosts. model(status, ctx) turns the
    // host's api_network_status (and network_status events) into words; render(model, opts) draws a
    // form; update(root, model, opts) changes it in place; bind(root, opts) runs its controls.
    // While the offline host serves (status.core 'off') it is one line and ctx.coreOffAction ({ label, route }).
    var WAYS = {
        tcp: { label: 'Internet', tile: 'info', glyph: 'globe' },
        ble: { label: 'Bluetooth Peer', tile: 'purple', glyph: 'bluetooth' },
        local: { label: 'Local Network', tile: 'warning', glyph: 'wifi' },
        lora: { label: 'Radio', tile: 'online', glyph: 'tower' }
    };
    var WAY_ORDER = ['tcp', 'ble', 'local', 'lora'];
    var STAY = [[600, '10 min'], [1800, '30 min'], [3600, '1 hour'], [0, 'Always']];
    var TONES = {
        online: { dot: 'ui-dot ui-dot--online', word: 'ui-netstatus-word ui-netstatus-word--online' },
        warning: { dot: 'ui-dot ui-dot--warning', word: 'ui-netstatus-word ui-netstatus-word--warning' },
        muted: { dot: 'ui-dot', word: 'ui-netstatus-word' },
        error: { dot: 'ui-dot ui-dot--error', word: 'ui-netstatus-word ui-netstatus-word--error' }
    };
    // Plain words for the host's trouble codes; its own text wins when it sends one.
    var TROUBLE = {
        refused: 'Couldn’t reach the server', timed_out: 'Couldn’t reach the server', dns: 'Server name not found',
        unreachable: 'Couldn’t reach the server', closed_by_peer: 'The server closed the connection', other: 'Couldn’t connect',
        blocked: 'Blocked by the server', unverified: 'Failed verification', bluetooth_off: 'Bluetooth is off',
        permission: 'Needs Bluetooth permission. Tap to allow it in Ratspeak Core.', multicast: 'Multicast unavailable', usb: 'Waiting for USB', wifi: 'Waiting for Wi-Fi',
        start: 'Couldn’t start. Turn it off and on to try again.'
    };
    // Conditions take the warning ink; everything else in trouble is a failure.
    var CONDITIONS = { bluetooth_off: 1, permission: 1, multicast: 1, usb: 1, wifi: 1 };
    var SHORT = { bluetooth_off: 'Bluetooth is off', permission: 'Needs permission', multicast: 'Unavailable', usb: 'Waiting for USB', wifi: 'Needs Wi-Fi', start: 'Can’t start' };

    function oxford(names) {
        if (names.length <= 1) return names.join('');
        if (names.length === 2) return names[0] + ' and ' + names[1];
        return names.slice(0, -1).join(', ') + ', and ' + names[names.length - 1];
    }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function minutesLeft(expiresAt, now) {
        if (!expiresAt) return null;
        var secs = Math.max(0, Number(expiresAt) - now / 1000);
        return Math.max(1, Math.round(secs / 60));
    }
    function stayLabel(duration) {
        for (var i = 0; i < STAY.length; i++) if (STAY[i][0] === Number(duration || 0)) return STAY[i][1];
        return duration ? Math.round(duration / 60) + ' min' : 'Always';
    }
    function itemState(item) {
        var state = String(item.state || 'off');
        if (state !== 'up' && state !== 'paused' && state !== 'off' && (item.trouble_code || item.trouble)) return 'trouble';
        return state === 'connecting' || state === 'starting' ? 'pending' : state;
    }
    function troubleText(item) { return item.trouble || TROUBLE[item.trouble_code] || TROUBLE.other; }
    function battery(item) {
        var b = item.battery;
        if (b == null) return null;
        var pct = typeof b === 'object' ? b.percent : b;
        return pct == null ? null : Math.round(Number(pct));
    }

    // One way's row and tile words.
    function wayModel(kind, items, status, now) {
        var w = { kind: kind, label: WAYS[kind].label, glyph: WAYS[kind].glyph, tile: WAYS[kind].tile, items: items };
        var states = items.map(itemState);
        var up = states.filter(function(s) { return s === 'up'; }).length;
        var pending = states.filter(function(s) { return s === 'pending'; }).length;
        var paused = states.filter(function(s) { return s === 'paused'; }).length;
        var trouble = states.filter(function(s) { return s === 'trouble'; }).length;
        var on = states.filter(function(s) { return s !== 'off'; }).length;
        w.on = on > 0;
        w.state = !w.on ? 'off' : up ? 'up' : paused === on ? 'paused' : trouble && !pending ? 'trouble' : 'pending';
        var names = items.filter(function(it, i) { return states[i] !== 'off' && it.name; }).map(function(it) { return it.name; });
        var firstTrouble = items.filter(function(it, i) { return states[i] === 'trouble'; })[0];
        w.t = null; w.st = null; w.stTone = null;
        if (kind === 'ble') {
            var ble = status.ble || {};
            var left = ble.duration ? minutesLeft(ble.expires_at, now) : null;
            var time = ble.duration ? (left ? left + ' min left' : '') : 'Stays on';
            var peers = Number(ble.peer_count || 0);
            // Linked, but no signed announce yet: connected, just not named.
            var unnamed = peers ? 0 : Number(ble.unnamed || 0);
            var bleTrouble = ble.state === 'bluetooth_off' ? 'bluetooth_off' : ble.permission === 'needed' || ble.state === 'permission_needed' ? 'permission' : null;
            if (!w.on && !ble.on) { w.on = false; w.state = 'off'; w.st = 'Off'; }
            else if (ble.paused || w.state === 'paused') { w.on = true; w.state = 'paused'; w.st = 'Paused'; }
            else if (bleTrouble) { w.on = true; w.state = 'trouble'; w.st = TROUBLE[bleTrouble]; w.stTone = 'warning'; w.code = bleTrouble; }
            else {
                w.on = true;
                w.state = peers || unnamed ? 'up' : 'pending';
                var who = peers === 1 && ble.peers && ble.peers[0] ? ble.peers[0] : peers ? plural(peers, 'peer', 'peers')
                    : unnamed ? plural(unnamed, 'device connected', 'devices connected') : 'Looking nearby…';
                w.t = who; w.st = time;
            }
            w.stay = w.on && (w.state === 'up' || w.state === 'pending') ? { value: Number(ble.duration || 0), label: stayLabel(ble.duration), left: left } : null;
            w.short = w.state === 'off' ? 'Off' : w.state === 'paused' ? 'Paused' : w.state === 'trouble' ? SHORT[w.code] :
                (peers ? plural(peers, 'peer', 'peers') : unnamed ? plural(unnamed, 'device', 'devices') : 'Looking') + ' · ' + (ble.duration ? (left || 0) + ' min' : 'Always');
            w.full = w.state === 'off' ? 'Off' : w.state === 'paused' ? 'Paused. Tap to resume.' : w.state === 'trouble' ? w.st : (w.t + ', ' + (ble.duration ? left + ' min left' : 'stays on'));
            return w;
        }
        if (!w.on) {
            w.st = 'Off';
        } else if (kind === 'local') {
            var lpeers = items.reduce(function(n, it) { return n + Number(it.peers || 0); }, 0);
            if (w.state === 'paused') { w.t = names.join(', ') || null; w.st = 'Paused'; }
            else if (firstTrouble && !lpeers) { w.st = troubleText(firstTrouble); w.stTone = CONDITIONS[firstTrouble.trouble_code] ? 'warning' : 'trouble'; w.code = firstTrouble.trouble_code; w.state = 'trouble'; }
            else if (lpeers) { w.t = names.join(', ') || null; w.st = plural(lpeers, 'peer', 'peers'); w.state = 'up'; }
            else { w.st = 'Looking for peers…'; w.state = 'pending'; }
            w.peers = lpeers;
        } else {
            // Names while all are up; one name with its state; a count with a state;
            // trouble's reason alone. The names stay in the tooltip and the switch's description.
            w.names = names.length ? oxford(names) : null;
            w.t = w.names;
            if (w.state === 'paused') w.st = 'Paused';
            else if (w.state === 'pending') { w.st = 'Connecting…'; w.stTone = 'warning'; }
            else if (w.state === 'trouble') { w.st = troubleText(firstTrouble); w.stTone = CONDITIONS[firstTrouble.trouble_code] ? 'warning' : 'trouble'; w.code = firstTrouble.trouble_code; w.t = null; }
            else if (up < on) { w.t = null; w.st = up + ' of ' + on + ' connected'; }
            if (w.t && w.st && on > 1) w.t = kind === 'lora' ? plural(on, 'radio', 'radios') : plural(on, 'server', 'servers');
            if (kind === 'lora') {
                var b = items.map(battery).filter(function(v) { return v != null; });
                if (b.length === 1 && names.length === 1) w.batt = b[0];
            }
        }
        // Short tile words.
        if (w.state === 'off') w.short = 'Off';
        else if (w.state === 'paused') w.short = 'Paused';
        else if (w.state === 'pending') w.short = kind === 'local' ? 'Looking…' : 'Connecting…';
        else if (w.state === 'trouble') w.short = SHORT[w.code] || (kind === 'tcp' ? 'Can’t connect' : 'Can’t start');
        else if (kind === 'tcp') w.short = up === 1 ? (items.filter(function(it, i) { return states[i] === 'up'; })[0].name || '1 server') : up + ' servers';
        else if (kind === 'local') w.short = plural(w.peers, 'peer', 'peers');
        else w.short = up === 1 ? (items.filter(function(it, i) { return states[i] === 'up'; })[0].name || 'Radio') + (w.batt != null ? ' · ' + w.batt + '%' : '') : up + ' radios';
        w.full = w.state === 'off' ? 'Off' : w.state === 'paused' ? 'Paused. Tap to resume.' :
            w.state === 'trouble' ? w.st : [w.names || w.t, w.st].filter(Boolean).join(', ') + (w.state === 'up' && kind !== 'local' && !w.st ? ', connected' : '') + (w.batt != null ? ', battery ' + w.batt + '%' : '');
        return w;
    }

    // ctx: { now (ms), reconnecting, absent (the host is gone where no gate covers) }.
    function netModel(status, ctx) {
        ctx = ctx || {};
        var now = ctx.now || Date.now();
        var m = { status: status || null, now: now, ways: [] };
        if (ctx.absent || !status) {
            m.key = 'netoff'; m.tone = 'error'; m.word = 'Network is off'; m.empty = 'netoff';
            return m;
        }
        // The offline host (API 1.1): Ratspeak Core is off, so nothing here is the network's.
        if (status.core === 'off') {
            m.key = 'coreoff'; m.tone = 'muted'; m.word = m.title = 'Ratspeak Core is off'; m.empty = 'coreoff';
            m.action = ctx.coreOffAction && ctx.coreOffAction.label ? ctx.coreOffAction : { label: 'Open Ratspeak Core', route: 'app' };
            return m;
        }
        var byKind = {};
        (status.ways || []).forEach(function(way) { if (way && WAYS[way.kind]) byKind[way.kind] = (way.items || []).slice(); });
        var ble = status.ble || {};
        var hasServer = (byKind.tcp || []).length > 0, hasRadio = (byKind.lora || []).length > 0;
        WAY_ORDER.forEach(function(kind) {
            var items = byKind[kind] || [];
            if (kind === 'ble') { if (!ble.available && !ble.on) return; }
            else if (kind === 'local') { if (status.local && status.local.available === false && !items.length) return; }
            else if (!items.length) return;
            m.ways.push(wayModel(kind, items, status, now));
        });
        var ago = status.last_announce_at ? time.sentence(status.last_announce_at, now) : '';
        m.foot = ago ? 'Announced ' + ago : 'Not announced yet';
        m.footTitle = status.last_announce_at ? time.full(status.last_announce_at) : '';
        var bleWay = m.ways.filter(function(w) { return w.kind === 'ble'; })[0];
        m.stay = bleWay && bleWay.stay ? bleWay.stay : null;
        var reach = Number(status.reach_count || 0);
        var upWays = m.ways.filter(function(w) { return w.state === 'up'; });
        var onWays = m.ways.filter(function(w) { return w.on; });
        var connections = m.ways.reduce(function(n, w) {
            return n + (w.kind === 'ble' ? (w.state === 'up' ? 1 : 0) : w.items.filter(function(it) { return itemState(it) === 'up'; }).length);
        }, 0);
        if (ctx.reconnecting) {
            m.key = 'reconnecting'; m.tone = 'warning'; m.word = m.title = 'Reconnecting…';
            m.line = 'Reconnecting to Ratspeak Core.'; m.foot = '';
            m.disabled = true;
            m.acts = { pauseDisabled: 'Reconnecting', announceDisabled: 'Reconnecting' };
            return m;
        }
        if (!hasServer && !hasRadio && !upWays.length && !(status.paused_all)) {
            m.key = 'notconn'; m.tone = 'muted'; m.word = 'Not connected'; m.empty = 'notconn';
            m.title = 'Not connected'; m.line = 'Join a server to reach people anywhere.';
            return m;
        }
        if (status.paused_all) {
            var n = Number(status.paused_count || onWays.length);
            m.key = 'paused'; m.tone = 'muted'; m.word = m.title = 'Paused';
            m.line = plural(n, 'connection', 'connections') + ' paused. Messages wait until you resume.';
            m.qline = 'Messages wait until you resume.';
            m.acts = { resume: true, announceDisabled: 'Resume to announce' };
            m.ways.forEach(function(w) { if (w.on) { w.state = 'paused'; w.st = 'Paused'; w.stTone = null; w.short = 'Paused'; w.full = 'Paused. Tap to resume.'; w.stay = null; } });
            m.stay = null;
            return m;
        }
        if (upWays.length) {
            var bleOnly = upWays.length === 1 && upWays[0].kind === 'ble';
            m.tone = 'online';
            m.acts = {};
            if (bleOnly) {
                var left = bleWay && bleWay.stay ? bleWay.stay.left : null;
                m.key = 'bt'; m.title = 'Bluetooth only';
                m.word = bleWay && bleWay.stay && bleWay.stay.value ? 'Bluetooth · ' + (left || 0) + ' min' : 'Bluetooth only';
                m.line = 'Reaching ' + plural(reach, 'peer', 'peers') + ' nearby';
                m.qline = m.line + ' · ' + m.foot;
            } else {
                m.key = 'online'; m.word = m.title = 'Online';
                m.line = 'Reaching ' + plural(reach, 'peer', 'peers') + ' through ' + plural(connections, 'connection', 'connections');
                m.qline = 'Reaching ' + plural(reach, 'peer', 'peers') + ' · ' + m.foot;
            }
            return m;
        }
        if (!onWays.length) {
            m.key = 'alloff'; m.tone = 'muted'; m.word = m.title = 'Offline';
            m.line = 'Every connection is off. Turn one on to send and receive.';
            m.qline = 'Every connection is off. Turn one on to send.';
            m.acts = null;
            return m;
        }
        var pendingWays = onWays.filter(function(w) { return w.state === 'pending'; });
        // Bluetooth Peer and Local Network that hear nobody yet are working: they look, nothing starts.
        var looking = pendingWays.filter(function(w) { return w.kind === 'ble' || w.kind === 'local'; });
        if (looking.length && looking.length === pendingWays.length) {
            var kinds = looking.map(function(w) { return w.kind; });
            m.key = 'looking'; m.tone = 'warning'; m.word = m.title = 'Looking nearby…';
            m.line = m.qline = kinds.length > 1 ? 'Looking for people nearby and on this network.'
                : kinds[0] === 'ble' ? 'Bluetooth Peer is looking for people nearby.' : 'Local Network is looking for devices on this network.';
            m.acts = { announceDisabled: 'Nobody nearby yet' };
            return m;
        }
        if (pendingWays.length) {
            m.key = 'connecting'; m.tone = 'warning'; m.word = m.title = 'Connecting…';
            m.line = m.qline = 'Your connections are starting.';
            m.acts = { announceDisabled: 'Connect first' };
            return m;
        }
        // Bluetooth Peer alone, waiting for the phone's permission: it says so, as its tile does.
        if (onWays.length === 1 && onWays[0].kind === 'ble' && onWays[0].code === 'permission') {
            m.key = 'permission'; m.tone = 'warning'; m.word = m.title = SHORT.permission;
            m.line = m.qline = 'Bluetooth Peer needs permission to find people nearby.';
            m.acts = { announceDisabled: SHORT.permission };
            return m;
        }
        m.key = 'trouble'; m.tone = 'error'; m.word = m.title = 'Offline';
        m.line = 'No connection is up. Messages wait on this device and send when one is.';
        m.qline = 'Messages wait and send when a connection is up.';
        m.acts = { announceDisabled: 'Connect first' };
        m.ways.forEach(function(w) { if (w.state === 'trouble') w.stay = null; });
        m.stay = null;
        return m;
    }

    // { word, tone, title, line, footnote } for a trigger, a tray line, or a sidebar foot.
    function netSummary(m) {
        return { key: m.key, word: m.word, tone: m.tone, title: m.title || m.word, line: m.line || '', footnote: m.foot || '' };
    }

    function nsSwitch(w, id, m) {
        var busy = !!w.busy;
        return '<label class="ui-switch' + (busy ? ' is-busy' : '') + '"><input type="checkbox" role="switch" data-ns-way="' + w.kind + '"' +
            ' aria-labelledby="' + id + '-l" aria-describedby="' + id + '-d"' + (w.on ? ' checked' : '') + (busy || m.disabled ? ' disabled' : '') +
            '><span class="track"></span></label>';
    }
    function nsBattery(pct) {
        var level = pct >= 60 ? 'high' : pct >= 25 ? 'mid' : 'low';
        return '<span class="ui-row-trail batt batt--' + level + '" aria-hidden="true" title="Battery ' + pct + '%"><span class="n">' + pct + '%</span>' +
            icon(pct >= 60 ? 'battery-full' : pct >= 25 ? 'battery-half' : 'battery') + '</span>';
    }
    // A count or a reason stands in for the names; the tooltip and the switch's description keep them.
    function nsDesc(w, id) {
        var shown = [w.t, w.st].filter(Boolean).join(' · ');
        var full = w.names && w.t !== w.names ? [w.names, w.st].filter(Boolean).join(' · ') : '';
        var t = w.t ? '<span class="t">' + esc(w.t) + '</span>' : '';
        var st = w.st ? '<span class="st">' + (w.t ? '<span aria-hidden="true">·</span> ' : '') +
            '<span' + (w.stTone ? ' class="is-' + w.stTone + '"' : '') + '>' + esc(w.st) + '</span></span>' : '';
        if (full && full !== shown) {
            return '<span class="ui-prop-desc ui-netstatus-desc" id="' + id + '-d" title="' + esc(full) + '">' +
                '<span class="ui-netstatus-desc-shown" aria-hidden="true">' + t + st + '</span><span class="ui-sr">' + esc(full) + '</span></span>';
        }
        return '<span class="ui-prop-desc ui-netstatus-desc" id="' + id + '-d">' + t + st + '</span>';
    }
    function nsStay(stay, id) {
        return '<div class="ui-netstatus-stay" data-ns-stay><span class="ui-label" id="' + id + '-stay-l">Stay on for</span>' +
            '<div class="ui-seg ui-seg--block" role="radiogroup" aria-labelledby="' + id + '-stay-l">' +
            STAY.map(function(o) {
                var on = o[0] === stay.value;
                return '<button type="button" role="radio" data-ns-stay-value="' + o[0] + '" aria-checked="' + on + '"' + (on ? '' : ' tabindex="-1"') + '>' + o[1] + '</button>';
            }).join('') + '</div></div>';
    }
    function nsWayRow(w, m, pre) {
        var id = (pre || 'ns') + '-' + w.kind;
        var row = '<div class="ui-prop" data-way="' + w.kind + '"' + (w.busy ? ' aria-busy="true"' : '') + '><span class="ui-tile ui-tile--' + w.tile + '">' + icon(w.glyph) + '</span>' +
            '<span class="ui-prop-text"><span class="ui-prop-label" id="' + id + '-l">' + esc(w.label) + '</span>' + nsDesc(w, id) + '</span>' +
            (w.batt != null ? nsBattery(w.batt) : '') + nsSwitch(w, id, m) + '</div>';
        if (w.kind === 'ble' && w.stay) row += nsStay(w.stay, id);
        return row;
    }
    function nsWays(m, ways, pre) {
        return '<div class="ui-netstatus-ways">' + ways.map(function(w) { return nsWayRow(w, m, pre); }).join('') + '</div>';
    }
    function nsSummary(m) {
        return '<div class="ui-netstatus-sum"><h2 class="ui-netstatus-title" data-ns-title tabindex="-1"><span class="' + TONES[m.tone].dot + '" aria-hidden="true"></span>' +
            '<span data-ns-title-text>' + esc(m.title) + '</span></h2>' +
            '<p class="ui-netstatus-line" data-ns-line>' + esc(m.line || '') + '</p>' +
            '<p class="ui-netstatus-foot" data-ns-foot>' + (m.foot ? '<time' + (m.footTitle ? ' title="' + esc(m.footTitle) + '"' : '') + '>' + esc(m.foot) + '</time>' : '') + '</p></div>';
    }
    function nsActions(m) {
        if (!m.acts) return '';
        var a = m.acts;
        var left = a.resume
            ? '<button type="button" class="ui-btn ui-btn--primary" data-ns-act="resume">' + icon('play') + '<span>Resume all</span></button>'
            : '<button type="button" class="ui-btn ui-btn--quiet" data-ns-act="pause"' + (a.pauseDisabled ? ' disabled title="' + esc(a.pauseDisabled) + '"' : '') + '>' + icon('pause') + '<span>Pause all</span></button>';
        var right = '<button type="button" class="ui-btn" data-ns-act="announce"' + (a.announceDisabled ? ' disabled title="' + esc(a.announceDisabled) + '"' : '') + '>' + icon('megaphone') + '<span>Announce</span></button>';
        return '<div class="ui-netstatus-acts">' + left + right + '</div>';
    }
    function nsHandoff(label, route, arg) {
        return '<button type="button" class="ui-prop ui-netstatus-handoff" data-ns-open="' + esc(route || 'connections') + '"' + (arg ? ' data-ns-arg="' + esc(arg) + '"' : '') + '>' + icon('network', 'lead') +
            '<span class="ui-prop-text"><span class="ui-prop-label">' + esc(label) + '</span></span>' + icon('external') + '</button>';
    }
    // Ratspeak Core is off: one line and the way to turn it on, and nothing to switch.
    function nsCoreOff(m) {
        return '<button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-ns-open="' + esc(m.action.route || 'app') + '">' +
            icon('power') + '<span>' + esc(m.action.label) + '</span></button>';
    }
    function nsEmpty(kind, opts, m) {
        if (kind === 'coreoff') {
            return '<div class="ui-empty"><p class="ui-empty-title" data-ns-title tabindex="-1">' + esc(m.title) + '</p>' +
                '<div class="ui-empty-actions">' + nsCoreOff(m) + '</div></div>';
        }
        if (kind === 'netoff') {
            return '<div class="ui-empty"><span class="ui-tile ui-tile--lg ui-tile--error">' + icon('power') + '</span>' +
                '<p class="ui-empty-title" data-ns-title tabindex="-1">' + esc(opts.offTitle || 'Ratspeak Core isn’t running') + '</p><p class="ui-empty-body">' + esc(opts.offBody || 'Ratspeak sends and receives messages through it.') + '</p>' +
                '<div class="ui-empty-actions"><button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-ns-open="app">' + icon('external') + '<span>' + esc(opts.offAction || 'Open Ratspeak Core') + '</span></button></div></div>';
        }
        return '<div class="ui-empty"><span class="ui-tile ui-tile--lg">' + icon('globe') + '</span>' +
            '<p class="ui-empty-title" data-ns-title tabindex="-1">Connect to start messaging</p><p class="ui-empty-body">Join a server to reach people anywhere, or turn on Bluetooth Peer to reach people nearby.</p>' +
            '<div class="ui-empty-actions"><button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-ns-open="connections_new" data-ns-arg="tcp">' + icon('external') + '<span>Connect in Ratspeak Core</span></button></div></div>';
    }
    // The ringed face that marks your reach; rows keep their dots.
    function nsRing(seed, size, m, cls) {
        return '<span class="ui-avatar ui-avatar--' + size + ' shell-reach-ring' + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + esc(m.word) + '">' +
            (typeof identityAvatar === 'function' ? identityAvatar(seed, size) : '') + '</span>';
    }
    function nsWho(m, who) {
        var sub = who.status ? esc(who.status) : esc(who.short || '');
        return '<div class="ui-netstatus-who is-reach-' + m.tone + '"><button type="button" class="ui-row" data-ns-profile aria-label="' + esc(who.name) + (who.status ? ', ' + esc(who.status) : '') + '. Open Profile">' +
            nsRing(who.hash, 40, m) +
            '<span class="ui-row-main"><span class="ui-row-top"><span class="ui-row-title">' + esc(who.name) + '</span></span>' +
            '<span class="ui-row-sub"><span class="t">' + sub + '</span></span></span>' + icon('chevron-right') + '</button>' +
            (who.share === false ? '' : '<button type="button" class="ui-icon-btn ui-icon-btn--sm" data-ns-share aria-label="Share your contact card" title="Share your contact card">' + icon('qr') + '</button>') + '</div>';
    }
    // Quick controls tile: trying tiles take the primary fill.
    function nsTile(w, m) {
        var id = 'ns-qt-' + w.kind, trying = w.state === 'up' || w.state === 'pending' || w.state === 'trouble';
        var glyphName = w.state === 'paused' ? 'pause' : w.state === 'trouble' ? 'alert' : w.glyph;
        return '<button type="button" class="ui-qtile' + (w.state === 'paused' ? ' is-paused' : '') + '" role="switch" data-ns-tile="' + w.kind + '" aria-checked="' + trying + '" aria-describedby="' + id + '-d"' +
            (w.busy ? ' aria-busy="true" disabled' : m.disabled ? ' disabled' : '') + '>' + (w.busy ? '<span class="ui-spin" aria-hidden="true"></span>' : icon(glyphName)) +
            '<span class="lbl">' + esc(w.label) + '</span><span class="st" aria-hidden="true">' + esc(w.short) + '</span>' +
            '<span class="ui-sr" id="' + id + '-d">' + esc(w.full) + '</span></button>';
    }
    function nsQuickHead(m) {
        return '<div class="ui-netstatus-qhead"><h2 class="ui-dialog-title" data-ns-title tabindex="-1"><span class="' + TONES[m.tone].dot + '" aria-hidden="true"></span><span data-ns-title-text>' +
            esc(m.empty === 'netoff' ? 'Ratspeak Core isn’t running' : m.title || m.word) + '</span></h2>' +
            '<p class="ui-netstatus-qline" id="ns-qline" data-ns-line>' + esc(m.empty === 'netoff' ? 'Ratspeak sends and receives messages through it.' : m.qline || m.line || '') + '</p></div>';
    }
    function nsQuick(m, opts) {
        if (m.empty === 'coreoff') return '<div class="ui-netstatus ui-netstatus--quick">' + nsCoreOff(m) + '</div>';
        if (m.empty === 'netoff') {
            return '<div class="ui-netstatus ui-netstatus--quick"><button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-ns-open="app">' + icon('external') + '<span>' + esc(opts.offAction || 'Open Ratspeak Core') + '</span></button></div>';
        }
        if (m.empty === 'notconn') {
            return '<div class="ui-netstatus ui-netstatus--quick"><button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-ns-open="connections_new" data-ns-arg="tcp">' + icon('external') + '<span>Connect in Ratspeak Core</span></button>' +
                (m.ways.length ? '<p class="ui-caption">Nearby</p><div class="ui-qtiles">' + m.ways.map(function(w) { return nsTile(w, m); }).join('') + '</div>' : '') + '</div>';
        }
        var bleWay = m.ways.filter(function(w) { return w.kind === 'ble'; })[0];
        var stay = bleWay && bleWay.stay ? '<div class="ui-netstatus-qstay"><span class="lbl">Bluetooth Peer stays on for</span>' +
            '<button type="button" class="ui-select ui-select--inline" data-ns-stay-menu aria-haspopup="menu" aria-expanded="false" aria-label="Bluetooth Peer stays on for, ' + esc(bleWay.stay.label) + '">' +
            '<span class="v">' + esc(bleWay.stay.label) + '</span>' + icon('updown') + '</button></div>' : '';
        return '<div class="ui-netstatus ui-netstatus--quick"><div class="ui-qtiles">' + m.ways.map(function(w) { return nsTile(w, m); }).join('') + '</div>' + stay +
            nsActions(m) +
            (opts.handoff === false ? '' : '<button type="button" class="ui-link ui-netstatus-qlink" data-ns-open="connections">' + icon('external') + 'Open Ratspeak Core</button>') + '</div>';
    }

    // form: 'panel' (desktop popover), 'inline' (Settings), 'fix' (Delivery details), 'quick' (phone).
    // opts: { form, who: { name, status, hash, share } , handoff (false hides it),
    // offTitle, offBody, offAction }.
    function netRender(m, opts) {
        opts = opts || {};
        var form = opts.form || 'panel';
        if (form === 'quick') return nsQuick(m, opts);
        if (form === 'fix' && m.empty === 'coreoff') return '<div class="ui-netstatus ui-netstatus--fix" data-reach="coreoff"></div>';
        if (form === 'fix') {
            var fixWays = m.ways.filter(function(w) { return m.empty !== 'notconn' || w.kind === 'ble' || w.kind === 'local'; });
            return '<div class="ui-netstatus ui-netstatus--fix" data-reach="' + esc(m.key) + '">' +
                (m.key === 'paused' ? '<div class="ui-netstatus-acts">' + '<button type="button" class="ui-btn ui-btn--primary" data-ns-act="resume">' + icon('play') + '<span>Resume all</span></button></div>' : nsWays(m, fixWays, 'nsfix')) + '</div>';
        }
        var body;
        if (m.empty) {
            body = nsEmpty(m.empty, opts, m) + (m.empty === 'notconn' && m.ways.length ? '<div class="ui-netstatus-ways"><p class="ui-caption">Nearby</p>' +
                m.ways.map(function(w) { return nsWayRow(w, m); }).join('') + '</div>' : '');
        } else {
            body = nsSummary(m) + nsWays(m, m.ways) + nsActions(m);
        }
        return '<div class="ui-netstatus ui-netstatus--' + form + '" data-reach="' + esc(m.key) + '">' +
            (opts.who ? nsWho(m, opts.who) : '') +
            (form === 'inline' ? body : '<div class="ui-netstatus-body ui-scroll">' + body + '</div>') +
            (opts.handoff === false || m.empty || form === 'inline' ? '' : nsHandoff('Open Ratspeak Core', 'connections')) + '</div>';
    }

    // Change a rendered form in place, so focus and an open menu survive. A change of shape (empty
    // state, ways added or removed, Stay on for shown or hidden) re-renders and restores focus.
    function netUpdate(root, m, opts) {
        if (!root) return;
        opts = opts || {};
        var form = opts.form || 'panel';
        var shape = [m.empty || '', m.ways.map(function(w) { return w.kind + (w.stay ? '+' : ''); }).join(','), m.acts ? (m.acts.resume ? 'r' : 'p') : '-'].join('|');
        var host = root.matches && root.matches('.ui-netstatus') ? root : root.querySelector('.ui-netstatus');
        if (!host || host.getAttribute('data-shape') !== shape) {
            var focused = document.activeElement && root.contains(document.activeElement) ? focusKey(document.activeElement) : null;
            var html = netRender(m, opts);
            if (host && host.parentNode) {
                host = morphElement(host, html);
            } else {
                root.innerHTML = html;
                host = root.querySelector('.ui-netstatus');
            }
            if (host) host.setAttribute('data-shape', shape);
            if (focused) {
                var again = root.querySelector(focused);
                if (again) try { again.focus({ preventScroll: true }); } catch (_) {}
            }
            return;
        }
        host.setAttribute('data-reach', m.key || '');
        var title = root.querySelector('[data-ns-title]');
        if (title) {
            var dot = title.querySelector('.ui-dot');
            if (dot) dot.className = TONES[m.tone].dot;
            var tt = title.querySelector('[data-ns-title-text]');
            if (tt) tt.textContent = form === 'quick' ? (m.title || m.word) : m.title;
        }
        var line = root.querySelector('[data-ns-line]');
        if (line) line.textContent = form === 'quick' ? (m.qline || m.line || '') : (m.line || '');
        var foot = root.querySelector('[data-ns-foot]');
        if (foot) foot.innerHTML = m.foot ? '<time' + (m.footTitle ? ' title="' + esc(m.footTitle) + '"' : '') + '>' + esc(m.foot) + '</time>' : '';
        var who = root.querySelector('.ui-netstatus-who');
        if (who) who.className = 'ui-netstatus-who is-reach-' + m.tone;
        m.ways.forEach(function(w) {
            var row = root.querySelector('[data-way="' + w.kind + '"]');
            if (row) {
                var id = (form === 'fix' ? 'nsfix' : 'ns') + '-' + w.kind;
                var desc = row.querySelector('.ui-netstatus-desc');
                if (desc) desc.outerHTML = nsDesc(w, id);
                var input = row.querySelector('input[data-ns-way]');
                if (input) { input.checked = !!w.on; input.disabled = !!w.busy || !!m.disabled; }
                var sw = row.querySelector('.ui-switch');
                if (sw) sw.classList.toggle('is-busy', !!w.busy);
                if (w.busy) row.setAttribute('aria-busy', 'true'); else row.removeAttribute('aria-busy');
                var trail = row.querySelector('.batt');
                if (trail && w.batt != null) trail.outerHTML = nsBattery(w.batt);
            }
            var tile = root.querySelector('[data-ns-tile="' + w.kind + '"]');
            if (tile) {
                morphElement(tile, nsTile(w, m));
            }
            var stay = w.stay && root.querySelector('[data-ns-stay]');
            if (stay) Array.prototype.forEach.call(stay.querySelectorAll('[data-ns-stay-value]'), function(b) {
                var on = Number(b.getAttribute('data-ns-stay-value')) === w.stay.value;
                b.setAttribute('aria-checked', on ? 'true' : 'false');
                if (on) b.removeAttribute('tabindex'); else b.setAttribute('tabindex', '-1');
            });
            var sel = w.stay && root.querySelector('[data-ns-stay-menu]');
            if (sel) {
                sel.querySelector('.v').textContent = w.stay.label;
                sel.setAttribute('aria-label', 'Bluetooth Peer stays on for, ' + w.stay.label);
            }
        });
        var acts = root.querySelector('.ui-netstatus-acts');
        if (acts && m.acts) {
            var pause = acts.querySelector('[data-ns-act="pause"]'), ann = acts.querySelector('[data-ns-act="announce"]');
            if (pause) { pause.disabled = !!m.acts.pauseDisabled; if (m.acts.pauseDisabled) pause.title = m.acts.pauseDisabled; else pause.removeAttribute('title'); }
            if (ann && !ann.classList.contains('is-success')) { ann.disabled = !!m.acts.announceDisabled; if (m.acts.announceDisabled) ann.title = m.acts.announceDisabled; else ann.removeAttribute('title'); }
        }
    }
    function focusKey(el) {
        var attrs = ['data-ns-way', 'data-ns-tile', 'data-ns-act', 'data-ns-stay-value', 'data-ns-open', 'data-ns-profile', 'data-ns-share', 'data-ns-stay-menu', 'data-ns-title'];
        for (var i = 0; i < attrs.length; i++) {
            if (el.hasAttribute(attrs[i])) {
                var v = el.getAttribute(attrs[i]);
                return '[' + attrs[i] + (v ? '="' + v.replace(/"/g, '') + '"' : '') + ']';
            }
        }
        return null;
    }

    // The commands behind each control. opts: { model() (current), invoke(name, args),
    // toast(text, tone), open(route, arg), profile(), share(), busy(kind, on) (redraw), announced() }.
    function netCommands(kind, turnOn, m) {
        var way = m.ways.filter(function(w) { return w.kind === kind; })[0];
        if (!way) return [];
        if (kind === 'ble') {
            if (!turnOn) return [['disable_ble_peer_interface', {}]];
            var ble = (m.status && m.status.ble) || {};
            if (way.state === 'paused') return [['resume_interface', { args: { name: 'Bluetooth Peer', iface_type: 'ble_peer' } }]];
            return [['enable_ble_peer_interface', { args: { duration: ble.duration != null && ble.duration !== '' ? Number(ble.duration) : 1800 } }]];
        }
        if (kind === 'local') {
            var paused = way.items.filter(function(it) { return itemState(it) === 'paused'; });
            if (turnOn && paused.length) return paused.map(function(it) { return ['resume_interface', { args: { name: it.name, iface_type: it.iface_type || null } }]; });
            if (turnOn) return [['enable_auto_interface', {}]];
            return [['disable_auto_interface', way.items[0] && way.items[0].name ? { name: way.items[0].name } : {}]];
        }
        return way.items.filter(function(it) {
            var st = itemState(it);
            return turnOn ? (st === 'off' || st === 'paused') : st !== 'off';
        }).map(function(it) {
            return turnOn ? ['resume_interface', { args: { name: it.name, iface_type: it.iface_type || null } }]
                : ['pause_interface', { args: { name: it.name, iface_type: it.iface_type || null, off: true } }];
        });
    }
    var OFF_TOAST = { tcp: 'Internet is off', ble: 'Bluetooth Peer is off', local: 'Local Network is off', lora: 'Radio is off' };
    function netBind(root, opts) {
        if (!root || root._nsBound) return;
        root._nsBound = true;
        var invoke = opts.invoke || function(name, args) { return RS.invoke(name, args); };
        var toast = opts.toast || function(text, tone) { if (typeof showToast === 'function') showToast(text, tone === 'error' ? 'toast-error' : 'toast-success', tone === 'error' ? 5000 : 2500); };
        function run(list) {
            return list.reduce(function(p, c) { return p.then(function() { return invoke(c[0], c[1]); }); }, Promise.resolve());
        }
        function setWay(kind, turnOn) {
            var m = opts.model();
            var cmds = netCommands(kind, turnOn, m);
            if (!cmds.length) return;
            if (opts.busy) opts.busy(kind, true);
            run(cmds).then(function() {
                if (!turnOn) toast(OFF_TOAST[kind]);
            }, function(err) {
                toast(turnOn ? 'Could not turn it on' : 'Could not turn it off', 'error');
                if (opts.failed) opts.failed(kind, err);
            }).then(function() { if (opts.busy) opts.busy(kind, false); });
        }
        root.addEventListener('change', function(e) {
            var input = e.target.closest && e.target.closest('input[data-ns-way]');
            if (!input) return;
            setWay(input.getAttribute('data-ns-way'), input.checked);
        });
        root.addEventListener('click', function(e) {
            var t = e.target.closest ? e.target : null;
            if (!t) return;
            var tile = t.closest('[data-ns-tile]');
            if (tile && !tile.disabled) {
                var kind = tile.getAttribute('data-ns-tile');
                var w = opts.model().ways.filter(function(x) { return x.kind === kind; })[0];
                // A permission only Ratspeak Core can ask for: it asks, then turns it on.
                if (w && w.code === 'permission' && opts.open) { opts.open('connections_new', kind); return; }
                if (w) setWay(kind, w.state === 'off' || w.state === 'paused');
                return;
            }
            var stay = t.closest('[data-ns-stay-value]');
            if (stay) { setStay(Number(stay.getAttribute('data-ns-stay-value'))); return; }
            var stayMenu = t.closest('[data-ns-stay-menu]');
            if (stayMenu) {
                var mm = opts.model(), bw = mm.ways.filter(function(x) { return x.kind === 'ble'; })[0];
                menu(stayMenu, {
                    title: 'Bluetooth Peer stays on for',
                    caption: bw && bw.stay && bw.stay.value && bw.stay.left ? 'Turns off in ' + bw.stay.left + ' min' : '',
                    items: STAY.map(function(o) { return { label: o[1], checked: bw && bw.stay && bw.stay.value === o[0], onSelect: function() { setStay(o[0]); } }; })
                });
                return;
            }
            var act = t.closest('[data-ns-act]');
            if (act && !act.disabled) {
                var which = act.getAttribute('data-ns-act');
                if (which === 'announce') {
                    if (opts.announce) opts.announce(act); return;
                }
                var mc = opts.model();
                var count = mc.ways.filter(function(w) { return w.on; }).length;
                act.disabled = true;
                // Pause all leaves the servers this device hosts running; they live on Ratspeak Core's Hosting.
                invoke(which === 'resume' ? 'resume_all_interfaces' : 'pause_all_interfaces', which === 'resume' ? {} : { keepHosted: true }).then(function(reply) {
                    var n = reply && typeof reply.count === 'number' ? reply.count : Number((mc.status && mc.status.paused_count) || count);
                    toast(which === 'resume' ? 'Resumed ' + plural(n, 'connection', 'connections') + '.' : (n === 1 ? 'Paused 1 connection.' : 'Paused all ' + n + ' connections.'));
                }, function() {
                    toast(which === 'resume' ? 'Could not resume connections' : 'Could not pause connections', 'error');
                }).then(function() { act.disabled = false; });
                return;
            }
            var open = t.closest('[data-ns-open]');
            if (open) { if (opts.open) opts.open(open.getAttribute('data-ns-open'), open.getAttribute('data-ns-arg') || null); return; }
            if (t.closest('[data-ns-profile]')) { if (opts.profile) opts.profile(); return; }
            if (t.closest('[data-ns-share]')) { if (opts.share) opts.share(); return; }
        });
        root.addEventListener('keydown', function(e) {
            var b = e.target.closest && e.target.closest('[data-ns-stay-value]');
            if (!b || !/^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown)$/.test(e.key)) return;
            var all = Array.prototype.slice.call(b.parentNode.querySelectorAll('[data-ns-stay-value]'));
            var i = all.indexOf(b) + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1);
            var next = all[(i + all.length) % all.length];
            e.preventDefault();
            next.focus();
            setStay(Number(next.getAttribute('data-ns-stay-value')));
        });
        function setStay(secs) {
            invoke('set_ble_peer_duration', { durationSecs: secs }).then(function() {
                toast(secs ? 'Bluetooth Peer stays on for ' + stayLabel(secs) + ' from now.' : 'Bluetooth Peer stays on until you turn it off.');
            }, function() { toast('Could not change the time', 'error'); });
        }
    }

    // ------------------------------------------------------------------ RS.kit.ringMap
    // The network map's rules: you in the middle, a node per connection on one ring, each way's nodes together,
    // clockwise from the first way at the top.
    var RING_D2R = Math.PI / 180;
    // Every gap inside a way is one size and every gap between ways another, twice as wide when there is room, so the
    // ring reads level whatever its labels say. `within` (degrees) is the least an inside gap may be, up to an even spread.
    // The middle of the first way's best-ranked nodes (`rank[i]`: 0 connected, then connecting, paused, off) sits at the
    // top, so the way's one connected server is exactly there whatever else the way holds.
    function ringAngles(kinds, within, rank) {
        var n = kinds.length, same = [], ns = 0, last = 0, i;
        if (n < 2) return kinds.map(function() { return -90; });
        for (i = 0; i < n; i++) { same[i] = kinds[i] === kinds[(i + 1) % n]; if (same[i]) ns++; }
        var s = Math.min(360 / n, Math.max(within || 0, 360 / (2 * n - ns))), b = ns < n ? (360 - ns * s) / (n - ns) : s, at = [0];
        for (i = 1; i < n; i++) at.push(at[i - 1] + (same[i - 1] ? s : b));
        while (last < n - 1 && same[last]) last++;
        var best = Infinity, lo = 0, hi = last;
        for (i = 0; rank && i <= last; i++) {
            if (rank[i] < best) { best = rank[i]; lo = hi = i; } else if (rank[i] === best) hi = i;
        }
        var mid = (at[lo] + at[hi]) / 2;
        return at.map(function(a) { return a - 90 - mid; });
    }
    // A label is centred on its node: above it on the ring's upper part, below it elsewhere, whatever its width.
    function ringSide(a) { return Math.sin(a * RING_D2R) < -0.25 ? 'at-top' : 'at-bottom'; }
    // The room a node and its label (lw × lh, measured) take along the ring at angle a.
    function ringAlong(it, a, nodeR) {
        var w = Math.max(2 * nodeR, it.lw || 0), h = 2 * nodeR + 8 + (it.lh || 0);
        return Math.abs(Math.sin(a * RING_D2R)) * w + Math.abs(Math.cos(a * RING_D2R)) * h;
    }
    // Gives each item ({ kind, rank, lw, lh }) its angle `a` and label side `at`. The gaps inside ways widen, all alike,
    // until the widest neighbours in any way clear each other.
    function ringSpread(items, r, nodeR) {
        var kinds = items.map(function(it) { return it.kind; }), rank = items.map(function(it) { return it.rank; }), within = 0, ang = ringAngles(kinds, 0, rank);
        for (var pass = 0; pass < 4; pass++) {
            var need = 2 * nodeR + 12;
            items.forEach(function(it, i) {
                var j = (i + 1) % items.length;
                if (j !== i && kinds[j] === it.kind) need = Math.max(need, (ringAlong(it, ang[i], nodeR) + ringAlong(items[j], ang[j], nodeR)) / 2 + 10);
            });
            if (need <= within + 0.5) break;
            within = need;
            ang = ringAngles(kinds, within / r / RING_D2R, rank);
        }
        items.forEach(function(it, i) { it.a = ang[i]; it.at = ringSide(ang[i]); });
        return items;
    }
    // Groups are a way's connections ({ all, shown }). "+N" always stands for two or more. A way keeps one node of its
    // own until nothing else can fold; then a whole way folds into its "+N". Each fold leaves one node fewer.
    function ringFold(groups) {
        var pick = function(min) {
            var best = null;
            groups.forEach(function(g) {
                var folded = g.shown < g.all.length;
                if (g.shown > min && (folded || g.shown >= min + 2) && (!best || g.shown > best.shown)) best = g;
            });
            return best;
        };
        var g = pick(1) || pick(0);
        if (!g) return false;
        g.shown -= g.shown < g.all.length ? 1 : 2;
        return true;
    }
    function ringRect(el) { var r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }
    function ringMeets(a, b, pad) { return a.l < b.r + pad && b.l < a.r + pad && a.t < b.b + pad && b.t < a.b + pad; }
    // A box against a node or your face, which are round: their corners are empty.
    function ringMeetsRound(a, c, pad) {
        var x = (c.l + c.r) / 2, y = (c.t + c.b) / 2, rad = (c.r - c.l) / 2 + pad;
        var dx = Math.max(a.l - x, 0, x - a.r), dy = Math.max(a.t - y, 0, y - a.b);
        return dx * dx + dy * dy < rad * rad;
    }
    function ringRank(node) {
        var c = node.classList;
        return c.contains('is-ghost') ? 4 : c.contains('is-paused') ? 3 : c.contains('is-more') ? 2 : c.contains('is-pending') ? 1 : 0;
    }
    // Nodes never move. A label past the map's side slides back in; one that meets another label, a node, or the
    // middle gives way: first its second line, then its width, then it hides. Returns how many hid.
    function ringGiveWay(plane, map) {
        var edge = map.getBoundingClientRect();
        for (var pass = 0; pass < 5; pass++) {
            var labels = Array.prototype.slice.call(plane.querySelectorAll('.netmap-label:not(.is-quiet)')), moved = false;
            labels.forEach(function(l) { l.style.marginLeft = ''; });
            var boxes = labels.map(ringRect);
            boxes.forEach(function(a, i) {
                var dx = a.l < edge.left + 8 ? edge.left + 8 - a.l : a.r > edge.right - 8 ? edge.right - 8 - a.r : 0;
                if (dx) { labels[i].style.marginLeft = Math.round(dx) + 'px'; a.l += dx; a.r += dx; }
            });
            var fixed = Array.prototype.map.call(plane.querySelectorAll('.netmap-node-btn, .netmap-you-ring, .netmap-you-name'), function(el) {
                return { el: el, r: ringRect(el), round: !el.classList.contains('netmap-you-name') };
            });
            labels.forEach(function(l, i) {
                var a = boxes[i], own = l.parentNode.firstChild;
                var lose = fixed.some(function(f) { return f.el !== own && (f.round ? ringMeetsRound(a, f.r, 2) : ringMeets(a, f.r, 2)); }) || labels.some(function(o, j) {
                    if (j === i || !ringMeets(a, boxes[j], 3)) return false;
                    var mine = ringRank(l.parentNode), theirs = ringRank(o.parentNode);
                    return mine > theirs || (mine === theirs && i > j);
                });
                if (!lose) return;
                moved = true;
                l.classList.add(!l.classList.contains('is-short') ? 'is-short' : !l.classList.contains('is-tight') ? 'is-tight' : 'is-quiet');
            });
            if (!moved) break;
        }
        return plane.querySelectorAll('.netmap-label.is-quiet').length;
    }
    // Draws (draw() paints the groups as they stand and returns the plane), then folds one node more while a label
    // has to hide or two nodes touch, and keeps whichever drawing does least of that.
    function ringFit(groups, draw, map) {
        var best = null, plane;
        var score = function() {
            plane = draw();
            var quiet = ringGiveWay(plane, map), btns = Array.prototype.map.call(plane.querySelectorAll('.netmap-node-btn'), ringRect), touching = 0;
            btns.forEach(function(a, i) {
                for (var j = i + 1; j < btns.length; j++) {
                    var b = btns[j];
                    if (Math.hypot((a.l + a.r - b.l - b.r) / 2, (a.t + a.b - b.t - b.b) / 2) < (a.r - a.l + b.r - b.l) / 2 + 4) touching++;
                }
            });
            return quiet + touching;
        };
        for (var tries = 0; tries < 24; tries++) {
            var bad = score();
            if (!best || bad < best.bad) best = { bad: bad, shown: groups.map(function(g) { return g.shown; }) };
            if (!bad || !ringFold(groups)) break;
        }
        if (best.shown.some(function(n, i) { return n !== groups[i].shown; })) {
            groups.forEach(function(g, i) { g.shown = best.shown[i]; });
            plane = draw();
            ringGiveWay(plane, map);
        }
        return plane;
    }
    // How far the drawing reaches above and below, from the plane's top: nodes, the labels left, and you.
    function ringExtent(plane) {
        var top = plane.getBoundingClientRect().top, lo = Infinity, hi = -Infinity;
        Array.prototype.forEach.call(plane.querySelectorAll('.netmap-node-btn, .netmap-label:not(.is-quiet), .netmap-you-ring, .netmap-you-name'), function(el) {
            var r = el.getBoundingClientRect();
            lo = Math.min(lo, r.top - top); hi = Math.max(hi, r.bottom - top);
        });
        return { lo: lo, hi: hi };
    }

    // ---- The first-run agreement: each document is opened before Agree works ----

    var LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    // "2026-11-21" reads "November 21, 2026"; anything else comes back as it is.
    function longDate(iso) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso));
        if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return String(iso == null ? '' : iso);
        return LONG_MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1];
    }

    var AGREE_TITLES = { first: 'Before you start', rest: 'Before you start', existing: 'Before you continue', update: 'Updated policies' };
    var AGREE_CONSENT = 'By continuing, you confirm you’re 18 or older and agree to the Terms of Use and Community Guidelines.';
    var agreeSeq = 0;

    // What an app's acceptance still needs. docs: [{ id, version }], versions being effective dates;
    // accepted: the stored record ({ documents: { id: version } }) or null. With no record every document
    // is required ('first'; a caller with a profile already in use shows it as 'existing'); with one, only
    // those newer than accepted ('update') or not in it yet ('rest' when there is nothing else), and nothing
    // when none is (variant null).
    function agreementPlan(docs, accepted) {
        var ids = docs.map(function(doc) { return doc.id; });
        var versions = accepted && accepted.documents && typeof accepted.documents === 'object' ? accepted.documents : null;
        function seen(id) { return versions && typeof versions[id] === 'string'; }
        if (!ids.some(seen)) return { variant: 'first', required: ids, updated: [] };
        var updated = docs.filter(function(doc) { return seen(doc.id) && versions[doc.id] < doc.version; })
            .map(function(doc) { return doc.id; });
        var required = ids.filter(function(id) { return !seen(id) || updated.indexOf(id) !== -1; });
        return { variant: updated.length ? 'update' : required.length ? 'rest' : null, required: required, updated: updated };
    }

    // What someone has accepted of docs, in this app (accepted) or in the other (elsewhere): the newest of each.
    function agreementHeld(docs, accepted, elsewhere) {
        var held = {};
        [accepted, elsewhere].forEach(function(record) {
            var versions = record && record.documents;
            if (!versions || typeof versions !== 'object') return;
            docs.forEach(function(doc) {
                var version = versions[doc.id];
                if (typeof version === 'string' && !(held[doc.id] >= version)) held[doc.id] = version;
            });
        });
        return Object.keys(held).length ? { documents: held } : null;
    }

    // What Agree stores: each document's version as this app shows it.
    function agreementRecord(docs) {
        var record = {};
        docs.forEach(function(doc) { record[doc.id] = doc.version; });
        return record;
    }

    // How a row is named mid-sentence: "the Privacy Policy", or its own phrase (“Your data”).
    function agreementPhrase(row) {
        return row.phrase || 'the ' + row.name;
    }

    // "The Privacy Policy changed on March 1, 2027. It now covers …"
    function agreementUpdateLead(rows, updated) {
        var changed = rows.filter(function(row) { return updated.indexOf(row.id) !== -1; });
        if (!changed.length) return '';
        var dates = changed.map(function(row) { return row.version; })
            .filter(function(date, i, all) { return all.indexOf(date) === i; });
        var names = oxford(changed.map(agreementPhrase));
        var lead = names.charAt(0).toUpperCase() + names.slice(1) + ' changed' +
            (dates.length === 1 && dates[0] ? ' on ' + longDate(dates[0]) : '') + '.';
        return changed.length === 1 && changed[0].change ? lead + ' ' + changed[0].change : lead;
    }

    // Short facts before a choice or in a one-time notice: rows of [glyph, label, desc]; label names the list.
    function agreementFacts(rows, label) {
        return '<ul class="ui-agreement-facts"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + rows.map(function(row) {
            return '<li class="ui-agreement-fact">' + icon(row[0]) + '<span><span class="ui-agreement-fact-label">' + esc(row[1]) +
                '</span><span class="ui-agreement-fact-desc">' + esc(row[2]) + '</span></span></li>';
        }).join('') + '</ul>';
    }

    // The step, rendered into opts.root. opts: { root, variant ('first' | 'rest' | 'existing' | 'update'),
    // rows: [{ id, name, summary, version, change, phrase (mid-sentence, default "the " + name) }], required (ids to view; default all), updated (ids
    // tagged Updated), viewed (an object the caller keeps, so marks last across renders), lead, titleId,
    // titleClass, label, consent ('' for no line), busy (the button's words while agree runs), next (the line once ready), back
    // (shows Back), open(id) → a promise of the ids it showed once its sheet closes, agree() → a promise,
    // onBack() }. Waiting is aria-disabled, never disabled: a press explains and moves to the first row left.
    function agreement(opts) {
        opts = opts || {};
        var p = 'ui-agree-' + (++agreeSeq) + '-';
        var rows = opts.rows || [];
        var required = (opts.required || rows.map(function(row) { return row.id; })).slice();
        var updated = opts.updated || [];
        var viewed = opts.viewed || {};
        var variant = AGREE_TITLES[opts.variant] ? opts.variant : 'first';
        var label = opts.label || 'Agree and continue';
        var titleId = opts.titleId || p + 'title';
        var consent = typeof opts.consent === 'string' ? opts.consent : AGREE_CONSENT;
        var opening = false;
        var saving = false;

        function row(id) { return rows.filter(function(r) { return r.id === id; })[0] || null; }
        function seen(id) { return required.indexOf(id) === -1 || viewed[id] === true; }
        function left() { return required.filter(function(id) { return viewed[id] !== true; }); }
        function ready() { return left().length === 0; }
        function rowLabel(r) {
            return r.name + (updated.indexOf(r.id) !== -1 ? ', updated' : '') + (seen(r.id) ? ', viewed' : ', not viewed yet');
        }
        function hint() {
            if (ready()) return opts.next || '';
            if (required.length === 1) {
                var only = row(required[0]) || { name: '' };
                var phrase = agreementPhrase(only);
                if (updated.indexOf(required[0]) === -1) return 'View “' + only.name + '” to continue.';
                return /^the /.test(phrase) ? 'View the updated ' + phrase.slice(4) + ' to continue.' : 'View ' + phrase + ' again to continue.';
            }
            return 'View each one to continue. ' + (required.length - left().length) + ' of ' + required.length + ' viewed.';
        }
        function rowHtml(r) {
            var on = seen(r.id);
            return '<div role="listitem"><button type="button" class="ui-menu-item' + (on ? ' is-viewed' : '') + '" data-agreement-doc="' + esc(r.id) + '"' +
                ' aria-label="' + esc(rowLabel(r)) + '" aria-describedby="' + p + 'sub-' + esc(r.id) + '">' +
                '<span class="ui-agreement-mark" aria-hidden="true" data-on="' + on + '">' + (on ? icon('check') : '') + '</span>' +
                '<span class="lbl"><span>' + esc(r.name) + (updated.indexOf(r.id) !== -1 ? '<span class="ui-tag">Updated</span>' : '') + '</span>' +
                '<small id="' + p + 'sub-' + esc(r.id) + '">' + esc(r.summary || '') + '</small></span>' +
                icon('chevron-right', 'chev') + '</button></div>';
        }

        var el = document.createElement('div');
        el.className = 'ui-agreement';
        el.setAttribute('data-variant', variant);
        el.innerHTML =
            '<h1 class="solo-title' + (opts.titleClass ? ' ' + esc(opts.titleClass) : '') + '" id="' + esc(titleId) + '" tabindex="-1">' +
                esc(opts.title || AGREE_TITLES[variant]) + '</h1>' +
            '<p class="solo-lead">' + esc(opts.lead || '') + '</p>' +
            '<div class="ui-choices ui-agreement-docs" role="list" aria-label="Before you agree, view each one">' + rows.map(rowHtml).join('') + '</div>' +
            (consent ? '<p class="ui-agreement-consent" id="' + p + 'consent">' + esc(consent) + '</p>' : '') +
            '<p class="ui-error" id="' + p + 'error" role="alert" hidden></p>' +
            '<div class="solo-actions">' +
                '<button type="button" class="ui-btn ui-btn--primary ui-btn--lg ui-btn--block" data-agreement-agree>' + esc(label) + '</button>' +
                '<p class="ui-agreement-hint" id="' + p + 'hint"></p>' +
                (opts.back ? '<button type="button" class="ui-link" data-agreement-back>Back</button>' : '') +
            '</div>' +
            '<p class="ui-sr" role="status" aria-live="polite" data-agreement-live></p>';
        var button = el.querySelector('[data-agreement-agree]');
        var hintEl = el.querySelector('.ui-agreement-hint');
        var errorEl = el.querySelector('.ui-error');
        var live = el.querySelector('[data-agreement-live]');
        var liveTimer = null;

        function focus(target) {
            try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
        }

        // Cleared first, so the same words are said again.
        function say(text) {
            live.textContent = '';
            clearTimeout(liveTimer);
            liveTimer = setTimeout(function() { live.textContent = text; }, 50);
        }

        function sync() {
            var ok = ready();
            var text = hint();
            hintEl.textContent = text;
            hintEl.hidden = !text;
            if (ok) button.removeAttribute('aria-disabled');
            else button.setAttribute('aria-disabled', 'true');
            var describes = [consent ? p + 'consent' : '', text ? p + 'hint' : ''];
            button.setAttribute('aria-describedby', (ok ? describes : describes.reverse()).filter(Boolean).join(' '));
            rows.forEach(function(r) {
                var b = el.querySelector('[data-agreement-doc="' + r.id + '"]');
                if (!b) return;
                var on = seen(r.id);
                b.classList.toggle('is-viewed', on);
                b.setAttribute('aria-label', rowLabel(r));
                var mark = b.querySelector('.ui-agreement-mark');
                if (mark && mark.getAttribute('data-on') !== String(on)) {
                    mark.setAttribute('data-on', String(on));
                    mark.innerHTML = on ? icon('check') : '';
                }
            });
        }

        // The mark changes as the sheet closes, on the row the person comes back to.
        function openRow(target) {
            var id = target.getAttribute('data-agreement-doc');
            if (opening || typeof opts.open !== 'function') return;
            opening = true;
            Promise.resolve().then(function() { return opts.open(id); }).then(function(shown) {
                opening = false;
                var wasReady = ready();
                var fresh = (Array.isArray(shown) ? shown : []).filter(function(x) {
                    return required.indexOf(x) !== -1 && viewed[x] !== true;
                });
                fresh.forEach(function(x) { viewed[x] = true; });
                sync();
                var active = document.activeElement;
                if (target.isConnected !== false && (!active || active === document.body || !el.contains(active))) focus(target);
                if (!fresh.length) return;
                if (ready() && !wasReady) say('All viewed. You can agree now.');
                else {
                    var name = row(fresh.indexOf(id) !== -1 ? id : fresh[0]);
                    say((name ? name.name : '') + ' viewed. ' + (required.length - left().length) + ' of ' + required.length + '.');
                }
            }, function() { opening = false; });
        }

        // A programmatic focus shows no ring, so the row also looks focused until focus leaves it.
        function explain() {
            var first = el.querySelector('[data-agreement-doc="' + left()[0] + '"]');
            if (first) {
                first.classList.add('is-focus');
                focus(first);
            }
            say(hint());
        }

        function agree() {
            if (!ready()) return explain();
            if (saving) return;
            saving = true;
            errorEl.hidden = true;
            errorEl.textContent = '';
            var slow = setTimeout(function() {
                button.setAttribute('aria-busy', 'true');
                button.innerHTML = '<span class="ui-spin" aria-hidden="true"></span>' + esc(opts.busy || 'Saving…');
            }, 300);
            function settle() {
                clearTimeout(slow);
                saving = false;
                button.removeAttribute('aria-busy');
                button.textContent = label;
            }
            Promise.resolve().then(function() { return opts.agree ? opts.agree() : null; }).then(settle, function(error) {
                settle();
                errorEl.textContent = (error && error.message) || 'Couldn’t save your agreement. Try again.';
                errorEl.hidden = false;
            });
        }

        el.addEventListener('click', function(event) {
            var target = event.target && event.target.closest &&
                event.target.closest('[data-agreement-doc], [data-agreement-agree], [data-agreement-back]');
            if (!target || !el.contains(target)) return;
            event.preventDefault();
            if (target.hasAttribute('data-agreement-doc')) openRow(target);
            else if (target.hasAttribute('data-agreement-agree')) agree();
            // Back waits out a save in flight, which continues on its own.
            else if (!saving && typeof opts.onBack === 'function') opts.onBack();
        });
        el.addEventListener('focusout', function(event) {
            var row = event.target && event.target.closest && event.target.closest('[data-agreement-doc]');
            if (row) row.classList.remove('is-focus');
        });

        sync();
        if (opts.root) {
            opts.root.innerHTML = '';
            opts.root.appendChild(el);
        }
        return {
            el: el,
            ready: ready,
            viewed: viewed,
            title: el.querySelector('#' + titleId),
            press: agree
        };
    }
    // Settings' footnote under the policies, from the record's time in local days; '' without a record.
    agreement.agreedLine = function(accepted) {
        var at = accepted && Number(accepted.at);
        if (!at || !isFinite(at)) return '';
        var day = new Date(at * 1000);
        return 'You agreed on ' + LONG_MONTHS[day.getMonth()] + ' ' + day.getDate() + ', ' + day.getFullYear() + '.';
    };
    agreement.plan = agreementPlan;
    agreement.held = agreementHeld;
    agreement.record = agreementRecord;
    agreement.updateLead = agreementUpdateLead;
    agreement.facts = agreementFacts;
    agreement.titles = AGREE_TITLES;
    agreement.consent = AGREE_CONSENT;

    kit.popover = popover;
    kit.netStatus = {
        model: netModel,
        summary: netSummary,
        render: netRender,
        update: netUpdate,
        bind: netBind,
        commands: netCommands,
        ring: nsRing,
        quickHead: nsQuickHead,
        stayLabel: stayLabel,
        ways: WAYS,
        tones: TONES
    };
    kit.ringMap = { angles: ringAngles, side: ringSide, spread: ringSpread, fold: ringFold, fit: ringFit, extent: ringExtent };

    kit.esc = esc;
    kit.morph = morph;
    kit.morphElement = morphElement;
    kit.longDate = longDate;
    kit.agreement = agreement;
    kit.mark = mark;
    kit.compact = compact;
    kit.stampCost = stampCost;
    kit.slider = slider;
    kit.wireSlider = wireSlider;
    kit.dialog = dialog;
    kit.menu = menu;
    kit.closeMenu = closeMenu;
    kit.placeAround = placeAround;
    kit.detailHead = detailHead;
    kit.callBtn = callBtn;
    kit.icon = icon;
    kit.swatch = swatch;
    kit.icons = Object.keys(GLYPHS);
    kit.time = time;
    kit.presenceFor = presenceFor;
    kit.rowPresence = rowPresence;
    kit.avatar = avatar;
    kit.hash = hash;
})();
