// Applies appearance before CSS paints. Keep this file dependency-free: it runs
// in <head>, before the rest of the dashboard runtime is available.
(function() {
    'use strict';

    var MODE_STORAGE_KEY = 'rs-theme';
    var FAMILY_STORAGE_KEY = 'rs-theme-family';
    var DEFAULT_FAMILY = 'nord';
    var DEFAULT_MODE = 'auto';
    var MODES = ['light', 'auto', 'dark'];
    var lastNativeMode = null;
    var desiredNativeMode = null;
    var nativeModePending = false;
    var FAMILIES = [
        {
            id: 'ratspeak',
            name: 'Ratspeak',
            preview: {
                light: ['#FAF7F3', '#FFFFFF', '#B14F24'],
                dark: ['#18171A', '#1D1B1E', '#D2693B']
            }
        },
        {
            id: 'nord',
            name: 'Nord',
            preview: {
                light: ['#ECEFF4', '#F8FAFC', '#46658A'],
                dark: ['#252A34', '#3B4252', '#88C0D0']
            }
        },
        {
            id: 'everforest',
            name: 'Everforest',
            preview: {
                light: ['#EFEBD4', '#FDF6E3', '#526B2F'],
                dark: ['#232A2E', '#2D353B', '#A7C080']
            }
        },
        {
            id: 'gruvbox',
            name: 'Gruvbox',
            preview: {
                light: ['#FBF1C7', '#F9F5D7', '#076678'],
                dark: ['#1D2021', '#32302F', '#83A598']
            }
        },
        {
            id: 'catppuccin',
            name: 'Catppuccin',
            preview: {
                light: ['#EFF1F5', '#F8F9FC', '#8839EF'],
                dark: ['#11111B', '#313244', '#CBA6F7']
            }
        },
        {
            id: 'rose-pine',
            name: 'Rosé Pine',
            preview: {
                light: ['#FAF4ED', '#FFFAF3', '#9C4D69'],
                dark: ['#232136', '#2A273F', '#EA9A97']
            }
        },
        {
            id: 'burrow',
            name: 'Burrow',
            preview: {
                light: ['#F6EFE6', '#FFFBF5', '#18694E'],
                dark: ['#1C1613', '#29211C', '#7FD8B2']
            }
        },
        {
            id: 'broadsheet',
            name: 'Broadsheet',
            preview: {
                light: ['#F4F2EC', '#FBFAF6', '#B5121A'],
                dark: ['#121212', '#1C1C1B', '#FF5A4F']
            }
        },
        {
            id: 'delft',
            name: 'Delft',
            preview: {
                light: ['#F5F7FB', '#FFFFFF', '#1F48B8'],
                dark: ['#0D1530', '#16214A', '#E2B657']
            }
        },
        {
            id: 'funhouse',
            name: 'Funhouse',
            preview: {
                light: ['#FFF6EC', '#FFFFFF', '#B3105A'],
                dark: ['#160E26', '#221838', '#FF6BD6']
            }
        }
    ];

    // Conversation backgrounds (the messenger's): one tile behind direct conversations. None has no attribute.
    var BACKGROUND_STORAGE_KEY = 'rs-conversation-background';
    var DEFAULT_BACKGROUND = 'none';
    var BACKGROUNDS = [
        { id: 'none', name: 'None' },
        { id: 'polka', name: 'Polka dots' },
        { id: 'radio', name: 'Radio' },
        { id: 'ratspeak', name: 'Ratspeak' }
    ];

    function isFamily(value) {
        return FAMILIES.some(function(family) { return family.id === value; });
    }

    function normalizeFamily(value) {
        // Solarized shipped in an early preview. Preserve that preference by
        // moving it to the family that replaced it instead of silently falling
        // back to the default family on the next cold start.
        if (value === 'solarized') return 'everforest';
        return isFamily(value) ? value : DEFAULT_FAMILY;
    }

    function normalizeMode(value) {
        return MODES.indexOf(value) !== -1 ? value : DEFAULT_MODE;
    }

    // An unknown background, from a newer client or a bad cache, reads as None.
    function normalizeBackground(value) {
        return BACKGROUNDS.some(function(entry) { return entry.id === value; }) ? value : DEFAULT_BACKGROUND;
    }

    function readStored(key) {
        try { return localStorage.getItem(key); } catch (_) {}
        return null;
    }

    function removeStored(key) {
        try { localStorage.removeItem(key); } catch (_) {}
    }

    function storedFamily() {
        var value = readStored(FAMILY_STORAGE_KEY);
        var normalized = normalizeFamily(value);
        if (value === 'solarized') {
            try { localStorage.setItem(FAMILY_STORAGE_KEY, normalized); } catch (_) {}
        } else if (value && !isFamily(value)) {
            removeStored(FAMILY_STORAGE_KEY);
        }
        return normalized;
    }

    function storedMode() {
        var value = readStored(MODE_STORAGE_KEY);
        if (value && MODES.indexOf(value) === -1) removeStored(MODE_STORAGE_KEY);
        return normalizeMode(value);
    }

    function storedBackground() {
        var value = readStored(BACKGROUND_STORAGE_KEY);
        var normalized = normalizeBackground(value);
        if (value && normalized === DEFAULT_BACKGROUND) removeStored(BACKGROUND_STORAGE_KEY);
        return normalized;
    }

    function resolvedMode(preference) {
        var mode = normalizeMode(preference);
        if (mode !== 'auto') return mode;
        var prefersDark = window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;
        return prefersDark ? 'dark' : 'light';
    }

    function familyById(id) {
        var normalized = normalizeFamily(id);
        for (var i = 0; i < FAMILIES.length; i += 1) {
            if (FAMILIES[i].id === normalized) return FAMILIES[i];
        }
        return FAMILIES[0];
    }

    function updateThemeColor(family, mode) {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (!meta) return;
        var entry = familyById(family);
        var preview = entry.preview[mode] || entry.preview.light;
        meta.setAttribute('content', preview[0]);
    }

    function flushNativeMode() {
        if (nativeModePending || desiredNativeMode === lastNativeMode) return;
        var requested = desiredNativeMode;
        nativeModePending = true;
        function complete(succeeded) {
            nativeModePending = false;
            lastNativeMode = succeeded ? requested : null;
            if (succeeded && requested === 'auto') {
                // Rapid native changes can coalesce into no media event when
                // they end at the original colour (for example save rollback).
                // Re-read after releasing the override and at the next paint;
                // normal later OS changes still use the media-query listener.
                refreshSystemAppearance();
                if (typeof window.requestAnimationFrame === 'function') {
                    window.requestAnimationFrame(refreshSystemAppearance);
                }
            }
            // One owner and one latest desired value: an older IPC cannot
            // finish after and overwrite a newer preference. Do not spin on
            // failure; retry that value only on another explicit sync.
            if (desiredNativeMode !== requested) flushNativeMode();
        }
        try {
            Promise.resolve(window.RS.invoke('set_native_theme', { theme: requested }))
                .then(function() { complete(true); }, function() { complete(false); });
        } catch (_) { complete(false); }
    }

    function syncNativeMode(preference, mode) {
        if (window.RatspeakAndroid &&
            typeof window.RatspeakAndroid.setColorMode === 'function') {
            if (lastNativeMode === mode) return;
            try {
                // Android only paints system bars; it needs the resolved colour.
                window.RatspeakAndroid.setColorMode(mode);
                lastNativeMode = mode;
            } catch (_) {}
            return;
        }
        if (window.__RATSPEAK_DESKTOP__ === true && window.RS &&
            typeof window.RS.invoke === 'function') {
            // Windows/macOS must inherit in System mode. Pinning the resolved
            // colour overrides the same media query used to detect OS changes.
            // Pinned GTK/Tao treats None as light, not inheritance: preserve
            // its existing resolved-colour path via the native capability.
            desiredNativeMode = window.__RATSPEAK_NATIVE_THEME_AUTO__ === false ? mode : preference;
            flushNativeMode();
        }
    }

    function writePreference(family, mode) {
        try {
            if (family === DEFAULT_FAMILY) localStorage.removeItem(FAMILY_STORAGE_KEY);
            else localStorage.setItem(FAMILY_STORAGE_KEY, family);
            if (mode === DEFAULT_MODE) localStorage.removeItem(MODE_STORAGE_KEY);
            else localStorage.setItem(MODE_STORAGE_KEY, mode);
        } catch (_) {}
    }

    function apply(familyValue, modeValue, committed, announce) {
        var family = normalizeFamily(familyValue);
        var preference = normalizeMode(modeValue);
        var mode = resolvedMode(preference);
        var root = document.documentElement;

        root.setAttribute('data-theme-family', family);
        root.setAttribute('data-theme', mode);
        root.setAttribute('data-theme-preference', preference);

        if (committed) writePreference(family, preference);
        updateThemeColor(family, mode);
        syncNativeMode(preference, mode);

        if (announce !== false && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('ratspeak-theme-changed', {
                detail: {
                    family: family,
                    preference: preference,
                    mode: mode,
                    committed: !!committed
                }
            }));
        }
        return { family: family, preference: preference, mode: mode };
    }

    function applyBackground(value, committed, announce) {
        var background = normalizeBackground(value);
        var root = document.documentElement;
        if (background === DEFAULT_BACKGROUND) root.removeAttribute('data-chat-bg');
        else root.setAttribute('data-chat-bg', background);
        if (committed) {
            try {
                if (background === DEFAULT_BACKGROUND) localStorage.removeItem(BACKGROUND_STORAGE_KEY);
                else localStorage.setItem(BACKGROUND_STORAGE_KEY, background);
            } catch (_) {}
        }
        if (announce !== false && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('ratspeak-chat-background-changed', {
                detail: { background: background, committed: !!committed }
            }));
        }
        return background;
    }

    function refreshSystemAppearance() {
        var current = window.RS.appearance.get();
        if (current.preference === 'auto' && current.mode !== resolvedMode('auto')) {
            apply(current.family, 'auto', false, true);
        }
    }

    window.RS = window.RS || {};
    window.RS.appearance = {
        DEFAULT_FAMILY: DEFAULT_FAMILY,
        DEFAULT_MODE: DEFAULT_MODE,
        families: FAMILIES,
        modes: MODES.slice(),
        get: function() {
            return {
                family: normalizeFamily(document.documentElement.getAttribute('data-theme-family')),
                preference: normalizeMode(document.documentElement.getAttribute('data-theme-preference')),
                mode: document.documentElement.getAttribute('data-theme') || 'light'
            };
        },
        preview: function(family, mode) { return apply(family, mode, false, true); },
        commit: function(family, mode) { return apply(family, mode, true, true); },
        normalizeFamily: normalizeFamily,
        normalizeMode: normalizeMode,
        DEFAULT_BACKGROUND: DEFAULT_BACKGROUND,
        backgrounds: BACKGROUNDS,
        background: function() {
            return normalizeBackground(document.documentElement.getAttribute('data-chat-bg'));
        },
        previewBackground: function(value) { return applyBackground(value, false, true); },
        commitBackground: function(value) { return applyBackground(value, true, true); },
        normalizeBackground: normalizeBackground
    };

    // Compatibility for callers that only know about the original mode API.
    window.setTheme = function(mode) {
        return window.RS.appearance.commit(window.RS.appearance.get().family, mode);
    };
    window.setThemeFamily = function(family) {
        var current = window.RS.appearance.get();
        return window.RS.appearance.commit(family, current.preference);
    };
    window.getTheme = function() {
        return window.RS.appearance.get().mode;
    };
    window.getThemePreference = function() {
        return window.RS.appearance.get().preference;
    };
    window.getThemeFamily = function() {
        return window.RS.appearance.get().family;
    };

    apply(storedFamily(), storedMode(), false, false);
    applyBackground(storedBackground(), false, false);

    if (window.matchMedia) {
        var colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
        var handleColorSchemeChange = function() {
            var current = window.RS.appearance.get();
            if (current.preference === 'auto') apply(current.family, 'auto', false, true);
        };
        if (typeof colorSchemeQuery.addEventListener === 'function') {
            colorSchemeQuery.addEventListener('change', handleColorSchemeChange);
        } else if (typeof colorSchemeQuery.addListener === 'function') {
            colorSchemeQuery.addListener(handleColorSchemeChange);
        }
    }

    document.addEventListener('DOMContentLoaded', function() {
        var current = window.RS.appearance.get();
        syncNativeMode(current.preference, current.mode);
    });
})();

// Android injects the system bars' insets; a reload drops them, and an older WebView's env()
// reports no bottom inset, so the page asks as it loads (0 = not measured yet; env() stands).
(function() {
    var bridge = window.RatspeakAndroid;
    if (!bridge || typeof bridge.insets !== 'function') return;
    var parts = String(bridge.insets()).split(',');
    var top = parseInt(parts[0], 10);
    var bottom = parseInt(parts[1], 10);
    var root = document.documentElement;
    if (top > 0) root.style.setProperty('--sat', top + 'px');
    if (bottom > 0) root.style.setProperty('--sab', bottom + 'px');
})();
