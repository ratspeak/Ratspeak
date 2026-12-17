#!/usr/bin/env node
'use strict';

var assert = require('assert');
var childProcess = require('child_process');
var fs = require('fs');
var path = require('path');

var dashboardRoot = path.join(__dirname, '..', '..', 'dashboard');
var cssRoot = path.join(dashboardRoot, 'static', 'css');
// One ordered list, read by both builders.
var modules = fs.readFileSync(path.join(cssRoot, 'modules.txt'), 'utf8')
    .split('\n')
    .map(function(line) { return line.trim(); })
    .filter(Boolean);
assert.deepStrictEqual(
    fs.readdirSync(cssRoot).filter(function(name) { return name.endsWith('.css'); }).sort(),
    modules.slice().sort(),
    'every stylesheet in static/css must be in modules.txt, once'
);

var sources = modules.map(function(name) {
    return {
        name: name,
        text: fs.readFileSync(path.join(cssRoot, name), 'utf8')
    };
});
var sourceByName = Object.fromEntries(sources.map(function(source) {
    return [source.name, source.text];
}));
var expectedBundle = sources.map(function(source) { return source.text + '\n'; }).join('');
var shellBuilder = fs.readFileSync(path.join(dashboardRoot, 'build-css.sh'), 'utf8');
assert(shellBuilder.includes('done < "$CSS_DIR/modules.txt"') && !/[0-9][^\s"]*\.css/.test(shellBuilder),
    'the shell CSS builder must read modules.txt, not a list of its own');
assert(!/\bsed\b|\bminif/i.test(shellBuilder), 'the shell CSS builder must not rewrite only its output');

var rustBuilder = fs.readFileSync(path.join(dashboardRoot, '..', 'src-tauri', 'build.rs'), 'utf8');
assert(rustBuilder.includes('css_dir.join("modules.txt")') && !/"[0-9][^"]*\.css"/.test(rustBuilder),
    'the Cargo CSS builder must read modules.txt, not a list of its own');

if (process.platform !== 'win32') {
    childProcess.execFileSync(path.join(dashboardRoot, 'build-css.sh'), [], {
        cwd: path.dirname(dashboardRoot),
        stdio: 'pipe'
    });
}
var bundlePath = path.join(dashboardRoot, 'static', 'style.css');
var actualBundle = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, 'utf8') : expectedBundle;
assert.strictEqual(actualBundle, expectedBundle,
    'static/style.css must be the exact deterministic module concatenation');

var allCss = sources.map(function(source) { return source.text; }).join('\n');
var defined = new Set();
var definitionRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
var match;
while ((match = definitionRe.exec(allCss))) defined.add(match[1]);

var missing = [];
sources.forEach(function(source) {
    var referenceRe = /var\(\s*(--[a-zA-Z0-9_-]+)\s*([^)]*)\)/g;
    var ref;
    while ((ref = referenceRe.exec(source.text))) {
        if (/^\s*,/.test(ref[2])) continue;
        if (!defined.has(ref[1])) missing.push(source.name + ': ' + ref[1]);
    }
});
assert.deepStrictEqual(missing, [], 'every no-fallback CSS variable reference must be defined');

var keyframes = new Map();
sources.forEach(function(source) {
    var keyframeRe = /@keyframes\s+([a-zA-Z0-9_-]+)/g;
    var frame;
    while ((frame = keyframeRe.exec(source.text))) {
        var owners = keyframes.get(frame[1]) || [];
        owners.push(source.name);
        keyframes.set(frame[1], owners);
    }
});
var duplicates = [];
keyframes.forEach(function(owners, name) {
    if (owners.length > 1) duplicates.push(name + ': ' + owners.join(', '));
});
assert.deepStrictEqual(duplicates, [], 'animation keyframes must have one owner');

var tokens = sourceByName['00-tokens.css'];
assert(/--text-base:\s*1\.0625rem/.test(tokens) && /--text-base:\s*1rem/.test(tokens),
    'text tokens must scale from rem units at the platform body sizes (17 mobile, 16 desktop)');
assert(/--text-2xs:\s*0\.75rem/.test(tokens), 'no text token may fall below Caption 1 (12px)');
assert(/--type-msg-meta-size:\s*var\(--text-xs\)/.test(tokens), 'message timestamps use Footnote (13px)');
assert(/--text-3xl:\s*1\.75rem/.test(tokens), 'the complete text scale must be defined');
assert(!/font-weight:\s*800\b/.test(allCss), 'CSS must not request an unloaded Outfit weight');
assert(!/--font-sans\s*:/.test(sourceByName['09-channels.css']), 'Channels must inherit the app font contract');
assert(/\.ui-nav-item\s*\{[^}]*min-height:\s*40px/s.test(sourceByName['07-ui-components.css']) &&
    /\.ui-nav-item \.lbl\s*\{[^}]*padding:\s*6px 0/s.test(sourceByName['07-ui-components.css']),
    'navigation labels must grow instead of clipping scaled text');
var settingsFieldRule = sourceByName['06-forms.css'].match(/\.view-grid-settings input\[type="text"\][\s\S]*?\.view-grid-settings \.modal-input\s*\{([^}]*)\}/);
assert(settingsFieldRule && /min-height:\s*34px/.test(settingsFieldRule[1]) && /height:\s*auto/.test(settingsFieldRule[1]),
    'settings fields must grow with scaled text');
assert(/data-text-scale-tier="xlarge"[\s\S]*?\.channels-layout/.test(sourceByName['13-responsive.css']),
    'the largest text tier must simplify the Channels layout');
assert(/\.settings-choices--sizes\s*\{[^}]*repeat\(7,/.test(sourceByName['10-network-settings.css']),
    'text sizing must expose seven deliberate presets (90-150%) instead of a continuous slider');
assert(/data-scale="90"\][^{]*\{[^}]*font-size:\s*14\.4px/.test(sourceByName['10-network-settings.css']) &&
    /data-scale="150"\][^{]*\{[^}]*font-size:\s*24px/.test(sourceByName['10-network-settings.css']),
    'text-size specimens must make the preset progression visually distinct');
assert(/\.channel-join-sheet \.channel-private-access\s*\{[^}]*border-top:\s*0;[^}]*border-bottom:\s*0;/s
    .test(sourceByName['09-channels.css']),
    'join-channel details must rely on the preview and footer dividers instead of drawing duplicate rules');
assert(/\.rs-help-popover\s*\{[^}]*position:\s*fixed;[^}]*max-width:/s.test(sourceByName['07-components.css']),
    'contextual help must use one viewport-clamped anchored popover');
assert(!allCss.includes('.tooltip-backdrop'),
    'contextual help must not create a modal dimming layer');
assert(/\.section-subtab-btn\s*\{[^}]*border-bottom:\s*2px solid transparent/s
    .test(sourceByName['07-components.css']),
    'compact subviews and filters must share the underline navigation primitive');
assert(!/\.games-tab\.active\s*\{/.test(sourceByName['11-games.css']),
    'Games filters must not maintain a parallel selected-tab treatment');
assert(/\.ui-agreement-fact\s*\{[^}]*display:\s*grid;/s.test(sourceByName['07-ui-components.css']),
    'the agreement\u2019s facts are the kit\u2019s compact information rows');
assert(!/channel-(consent|notice)-/.test(sourceByName['09-channels.css']),
    'public channels have no notice of their own: the app\u2019s agreement covers them');
assert(/\.bottom-sheet\.rs-dialog-sheet\s*\{[^}]*overflow:\s*hidden;[^}]*padding-bottom:\s*0;/s
    .test(sourceByName['13-responsive.css']) &&
    /\.bottom-sheet\.rs-dialog-sheet \.bottom-sheet-body\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;[^}]*scrollbar-gutter:\s*stable;/s
        .test(sourceByName['13-responsive.css']),
    'rich mobile sheets must have one inner touch-scroll owner with a stable themed scrollbar lane');
assert(/\.bottom-sheet-body > \*\s*\{[^}]*flex-shrink:\s*0;/s
    .test(sourceByName['08-modals.css']),
    'scrolling sheet content must overflow instead of collapsing bounded controls');

var gamesCss = sourceByName['11-games.css'];
assert(/\.four-board\s*\{[\s\S]*?grid-template-columns:\s*repeat\(7,/.test(gamesCss) &&
    /grid-template-rows:\s*repeat\(6,/.test(gamesCss),
    'Four in a Row must preserve its responsive 7 by 6 signal matrix');
assert(/\.four-lane-action\s*\{[\s\S]*?min-height:\s*44px/.test(gamesCss),
    'Four in a Row lanes must keep mobile-safe touch targets');
assert(/\.four-token-a\s*\{[\s\S]*?background:\s*var\(--accent\)/.test(gamesCss) &&
    /\.four-token-b\s*\{[\s\S]*?border:[\s\S]*?var\(--ble-accent-fg\)/.test(gamesCss),
    'Four in a Row sides must differ by solid-node versus ring geometry');
assert(/prefers-reduced-motion:[^)]*reduce[\s\S]*?\.four-token[\s\S]*?animation:\s*none\s*!important/.test(gamesCss),
    'Four in a Row placement and win motion must honor reduced motion');
assert(!/\.game-(?:fit|board|stage)\s*\{[^}]*overflow:\s*hidden/.test(gamesCss) &&
    !/100s?vh - 2\d\dpx/.test(gamesCss),
    'game boards must never clip or guess the surrounding chrome from the viewport height');
assert(/@supports \(width: 1cqmin\)\s*\{\s*\.game-fit\s*\{\s*container-type:\s*size;/.test(gamesCss) &&
    /\.game-board\s*\{\s*width:\s*clamp\([^;]*100cqh - var\(--game-chrome\)/.test(gamesCss) &&
    /\.game-board--ttt\s*\{\s*width:\s*clamp\([^;]*100cqh - var\(--game-chrome\)/.test(gamesCss) &&
    /\.game-board--four_in_a_row\s*\{\s*width:\s*clamp\([^;]*\(100cqh - var\(--game-chrome\)\) \* 7 \/ 6/.test(gamesCss),
    'game boards must fit the space between the player rows and the controls');
assert(/body\.view-game-detail \.shell-tabbar\s*\{\s*display:\s*none;/
    .test(sourceByName['13-responsive.css']),
    'an open game must take the whole phone screen, as a conversation does');

var layoutCss = sourceByName['04-layout.css'];
var responsiveCss = sourceByName['13-responsive.css'];
assert(/@media \(min-width: 769px\)\s*\{\s*\.app-layout\s*\{[^}]*padding:\s*var\(--sat\) 0 0 var\(--sal\);/.test(layoutCss) &&
    !/\.app-layout\s*\{[^}]*var\(--sar\)/.test(layoutCss),
    'the shell must not pad the side insets, or a side status bar leaves an empty band (iPhone Duo)');
var phoneInset = layoutCss.slice(layoutCss.indexOf('/* Phone: the top inset'));
phoneInset = phoneInset.slice(0, phoneInset.indexOf('\n}\n') + 2);
assert(/\.app-layout::before\s*\{[^}]*position:\s*absolute;\s*z-index:\s*-1;[^}]*height:\s*var\(--sat\);/.test(phoneInset) &&
    /\.app-layout::before\s*\{[^}]*background-color:\s*var\(--surface-page\);/.test(phoneInset) &&
    /\.app-layout\[data-top-surface="workspace"\]::before\s*\{\s*background-color:\s*var\(--surface-workspace\);\s*\}/.test(phoneInset) &&
    /\.app-layout\[data-top-surface="panel"\]::before\s*\{\s*background-color:\s*var\(--surface-panel\);\s*\}/.test(phoneInset) &&
    !/:has\(/.test(phoneInset),
    'a phone\'s top inset is a plain band of the surface beneath, behind the page');
assert(!/gradient\(/.test(phoneInset), 'iOS WebKit kept a var() gradient\'s old colours after a theme change');
var safeEdges = responsiveCss.slice(responsiveCss.lastIndexOf('/* Safe-area edges.'));
var wideEdges = safeEdges.slice(safeEdges.indexOf('@media (min-width: 769px)'));
var rightEdges = wideEdges.split('border-right: var(--sar) solid transparent;')[0];
var bottomEdges = wideEdges.split('border-right: var(--sar) solid transparent;')[1].split('border-bottom: var(--sab) solid transparent;')[0];
['.lxmf-chat,', '.people-split > .ui-detail,', '.games-detail,', '.channel-members-pane,', '.channel-room-pane > .cmp,', '.settings-page > .ui-detail {'].forEach(function(selector) {
    assert(rightEdges.includes(selector), selector + ' must paint under the right inset where it meets the screen edge');
});
['.lxmf-sidebar,', '.lxmf-chat,', '.people-split > .ui-pane,', '.people-split > .ui-detail,', '.settings-page > .ui-pane,', '.settings-page > .ui-detail {'].forEach(function(selector) {
    assert(bottomEdges.includes(selector), selector + ' must paint under the bottom inset');
});
assert(/\.shell-sidebar\s*\{\s*padding-bottom:\s*max\(8px, var\(--sab\)\);/.test(safeEdges),
    'the sidebar footer must clear the home indicator without stacking the inset on its padding');
assert(/body\.view-chat-detail \.msg-chat-top > \*,\s*body\.view-chat-detail \.lxst-call-strip\s*\{[^}]*margin-right:\s*var\(--sar\);/.test(safeEdges) &&
    /body\.view-chat-detail \.cmp\s*\{[^}]*var\(--sar\)/.test(safeEdges),
    'phone top bars must stop at a side status column so the camera never sits on their divider');
assert(/@media \(max-width: 768px\)\s*\{\s*\.main-content\s*\{\s*border-left:\s*var\(--sal\) solid transparent;\s*border-right:\s*var\(--sar\) solid transparent;/
    .test(safeEdges),
    'phone views must keep content inside the side insets');
assert(/\.shell-tabbar\s*\{[^}]*padding:\s*0 calc\(4px \+ var\(--sar\)\) var\(--sab\) calc\(4px \+ var\(--sal\)\);/
    .test(layoutCss),
    'the fixed bottom bar must keep its tabs inside the side insets');

var paletteCss = sourceByName['00-palettes.css'];
var themeSource = fs.readFileSync(path.join(dashboardRoot, 'static', 'js', 'theme.js'), 'utf8');
var themeFamilies = ['ratspeak', 'nord', 'everforest', 'gruvbox', 'catppuccin', 'rose-pine', 'burrow', 'broadsheet', 'delft', 'funhouse'];
var familySource = themeSource.slice(themeSource.indexOf('var FAMILIES = ['), themeSource.indexOf('];', themeSource.indexOf('var FAMILIES = [')));
var registeredFamilies = Array.from(familySource.matchAll(/\bid:\s*'([^']+)'/g), function(entry) {
    return entry[1];
});
assert.deepStrictEqual(registeredFamilies, themeFamilies,
    'the appearance registry must expose the canonical ordered family set');

var requiredPaletteTokens = [
    '--theme-page-rgb', '--theme-ink-rgb', '--theme-border-rgb',
    '--theme-strong-border-rgb', '--theme-focus',
    '--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-card', '--bg-dark',
    '--border', '--border-light', '--border-subtle', '--border-card', '--border-control',
    '--text-primary', '--text-secondary', '--text-muted', '--text-disabled',
    '--accent', '--accent-dim', '--accent-dark', '--accent-light', '--accent-rgb', '--on-accent',
    '--status-online', '--status-online-fg', '--status-online-rgb',
    '--status-error', '--status-error-fg', '--status-error-rgb',
    '--status-warning', '--status-warning-fg', '--status-warning-rgb',
    '--status-info', '--status-info-fg', '--status-info-rgb',
    '--status-purple', '--status-purple-fg', '--status-purple-rgb',
    '--ble-accent', '--ble-accent-fg', '--ble-accent-rgb',
    '--surface-elevation-0', '--surface-elevation-1', '--surface-elevation-2',
    '--surface-elevation-3', '--surface-elevation-4', '--surface-elevation-5',
    '--chess-light', '--chess-dark', '--chess-border',
    '--chess-coord-light', '--chess-coord-dark',
    '--status-discovered', '--status-discovered-rgb', '--surface-game-gradient'
];

function paletteValue(body, token) {
    var match = body.match(new RegExp(token + '\\s*:\\s*([^;]+)\\s*;'));
    assert(match, 'missing value for ' + token);
    var value = match[1].trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(value)) return value;
    var alias = value.match(/^var\((--[a-zA-Z0-9_-]+)\)$/);
    assert(alias, 'expected a hex value or direct alias for ' + token + ', got ' + value);
    return paletteValue(body, alias[1]);
}

function channel(value) {
    value /= 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
    var value = parseInt(hex.slice(1), 16);
    return 0.2126 * channel((value >> 16) & 255) +
        0.7152 * channel((value >> 8) & 255) +
        0.0722 * channel(value & 255);
}

function contrast(a, b) {
    var first = luminance(a);
    var second = luminance(b);
    var lighter = Math.max(first, second);
    var darker = Math.min(first, second);
    return (lighter + 0.05) / (darker + 0.05);
}

function requireContrast(body, foreground, background, minimum, label) {
    var ratio = contrast(paletteValue(body, foreground), paletteValue(body, background));
    assert(ratio >= minimum, label + ' contrast is ' + ratio.toFixed(2) + ':1; expected ' + minimum + ':1');
}

function paletteBody(family, mode) {
    var source;
    var selector;
    if (family === 'ratspeak') {
        source = tokens;
        selector = mode === 'light' ? ':root {' : '[data-theme="dark"] {';
    } else {
        source = paletteCss;
        selector = ':root[data-theme-family="' + family + '"][data-theme="' + mode + '"]';
    }
    var start = source.indexOf(selector);
    assert(start >= 0, family + ' must define a ' + mode + ' palette');
    var bodyStart = source.indexOf('{', start);
    var bodyEnd = source.indexOf('\n}', bodyStart);
    return source.slice(bodyStart + 1, bodyEnd);
}

themeFamilies.forEach(function(family) {
    var familyStart = themeSource.indexOf("id: '" + family + "'");
    var nextFamilyStart = themeSource.indexOf("\n        {\n            id:", familyStart + 1);
    var familySource = themeSource.slice(
        familyStart,
        nextFamilyStart >= 0 ? nextFamilyStart : themeSource.indexOf('\n    ];', familyStart)
    );
    ['light', 'dark'].forEach(function(mode) {
        var body = paletteBody(family, mode);
        requiredPaletteTokens.forEach(function(token) {
            assert(new RegExp(token + '\\s*:').test(body),
                family + '/' + mode + ' is missing ' + token);
        });
        ['--text-primary', '--text-secondary', '--text-muted', '--accent', '--accent-dim'].forEach(function(token) {
            requireContrast(body, token, '--bg-primary', 4.5, family + '/' + mode + ' ' + token + ' on page');
            requireContrast(body, token, '--bg-card', 4.5, family + '/' + mode + ' ' + token + ' on panel');
        });
        requireContrast(body, '--on-accent', '--accent', 4.5,
            family + '/' + mode + ' accent foreground');
        requireContrast(body, '--on-accent', '--accent-dim', 4.5,
            family + '/' + mode + ' accent hover foreground');
        requireContrast(body, '--theme-focus', '--bg-primary', 3,
            family + '/' + mode + ' focus ring');
        requireContrast(body, '--border-control', '--bg-primary', 3,
            family + '/' + mode + ' control border on page');
        ['--status-online-fg', '--status-error-fg', '--status-warning-fg',
            '--status-info-fg', '--status-purple-fg', '--ble-accent-fg'].forEach(function(token) {
            requireContrast(body, token, '--bg-primary', 4.5,
                family + '/' + mode + ' ' + token + ' on page');
        });

        var previewMatch = familySource.match(new RegExp(
            mode + ": \\['(#[0-9A-Fa-f]{6})', '(#[0-9A-Fa-f]{6})', '(#[0-9A-Fa-f]{6})'\\]"
        ));
        assert(previewMatch, family + '/' + mode + ' must expose one picker preview triplet');
        assert.deepStrictEqual(
            previewMatch.slice(1).map(function(value) { return value.toUpperCase(); }),
            ['--bg-primary', '--bg-card', '--accent'].map(function(token) {
                return paletteValue(body, token).toUpperCase();
            }),
            family + '/' + mode + ' preview and native chrome colors must match its palette'
        );
    });
});

// Funhouse moves only with motion allowed; Reduce Motion, or an engine without @property, holds hue 330deg.
var funhouseCss = paletteCss.slice(paletteCss.indexOf('@property --fh-hue'));
assert(/@property --fh-hue \{ syntax: '<angle>'; inherits: true; initial-value: 330deg; \}/.test(funhouseCss),
    'the Funhouse hue is a registered angle whose still frame is 330deg');
assert(/@keyframes fh-cycle \{ from \{ --fh-hue: 330deg; \} to \{ --fh-hue: 690deg; \} \}/.test(funhouseCss),
    'one cycle ends on the colour it starts from, so a discrete fallback never jumps');
assert(!/var\(--fh-hue\)/.test(funhouseCss), 'every use of the Funhouse hue falls back to the still frame');
assert(!/:is\([^)]*::/.test(funhouseCss), 'no pseudo-element hides inside :is(), which would drop it');
var motionStart = funhouseCss.indexOf('@media (prefers-reduced-motion: no-preference) {');
assert(motionStart > 0, 'Funhouse has one motion block');
var depth = 0, motionEnd = motionStart;
for (var i = funhouseCss.indexOf('{', motionStart); i < funhouseCss.length; i += 1) {
    if (funhouseCss[i] === '{') depth += 1;
    if (funhouseCss[i] === '}') { depth -= 1; if (depth === 0) { motionEnd = i; break; } }
}
var animated = (funhouseCss.match(/\banimation\s*:/g) || []).length;
var animatedInBlock = (funhouseCss.slice(motionStart, motionEnd).match(/\banimation\s*:/g) || []).length;
assert(animated > 0 && animated === animatedInBlock, 'every Funhouse animation sits inside the motion block');
// No loop is quicker than 2 s, and a stepped one changes at most ten times a second.
var loops = funhouseCss.slice(motionStart, motionEnd).match(/fh-[a-z]+ [\d.]+s [^,;]*infinite/g) || [];
assert(loops.length >= 6, 'Funhouse has its loops');
loops.forEach(function(loop) {
    var seconds = parseFloat(loop.split(' ')[1]);
    var steps = loop.match(/steps\((\d+)\)/);
    assert(seconds >= 2, loop + ' is a slow loop');
    if (steps) assert(parseInt(steps[1], 10) / seconds <= 10, loop + ' changes at most ten times a second');
});
assert(/@property --fh-tilt \{ syntax: '<angle>'; inherits: false; initial-value: 105deg; \}/.test(funhouseCss) &&
    !/var\(--fh-tilt\)/.test(funhouseCss), 'the mirror tilt is registered and falls back to its still frame');
assert(!/\.ui-brand::before/.test(funhouseCss) && !/fh-wobble/.test(funhouseCss) &&
    /\.ui-brand svg \{\s*animation: fh-cycle 16s steps\(128\) infinite;\s*\}/.test(funhouseCss),
    'the mark only changes colour: no ring around it and no wobble');
assert(!/(shell-brand-row|msg-chat-top)::after|ui-tabbar::before/.test(funhouseCss),
    'Funhouse hangs no scalloped flags under the brand, the header or over the tab bar');
assert(!/font-family|font:/.test(fs.readFileSync(path.join(cssRoot, '00-palettes.css'), 'utf8')),
    'themes change colours, never fonts');
assert(/@media \(max-width: 768px\) \{\s*:root\[data-theme-family="funhouse"\] \.ui-pane-head::after \{\s*left: 0; right: 0;/.test(funhouseCss),
    'on a phone the rainbow title rule runs edge to edge');

assert(/data-theme-family', family/.test(themeSource) &&
    /data-theme-preference', preference/.test(themeSource),
    'family, preference, and resolved mode must remain independent appearance axes');
assert(/ratspeak-theme-changed/.test(themeSource),
    'appearance changes must publish one shared frontend event');
assert(/\.settings-choices\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(140px,\s*1fr\)\)/
    .test(sourceByName['10-network-settings.css']),
    'theme families must form a wrapping grid of choice tiles');
assert(/@media \(max-width: 768px\)[\s\S]*?\.settings-choices\s*\{\s*grid-template-columns:\s*repeat\(2,/
    .test(sourceByName['10-network-settings.css']),
    'phone theme families must form a two-column grid');

// The shared menu wraps its items (and an optional header): the wrapper keeps the item spacing.
assert(/\.action-popover-items \{[^}]*flex-direction: column;[^}]*gap: var\(--space-2\);/.test(sourceByName['10-views.css']),
    'action popover items keep their column and spacing inside the menu wrapper');

// A pane's lone empty state centres between its header and the pane's foot: one kit chain, no :has().
var kitCss = sourceByName['07-ui-components.css'];
assert(kitCss.includes('.ui-empty--center { margin: auto; width: 100%; }'), 'a centred empty state keeps the block width');
assert(kitCss.includes('.ui-fill { display: flex; flex-direction: column; }') &&
    kitCss.includes('.ui-fill > *, .ui-fill::before { flex-shrink: 0; }') &&
    kitCss.includes('.ui-fill > .ui-fill { flex-grow: 1; }'), 'the fill chain: columns that fill, children that never shrink, so tall content scrolls');
sources.forEach(function(source) {
    assert(!/:has\([^)]*(ui-empty|calls-empty|ch-empty|ui-fill)/.test(source.text), source.name + ' centres empty states structurally, never with :has()');
});
var indexHtml = fs.readFileSync(path.join(dashboardRoot, 'index.html'), 'utf8');
['<div class="ui-pane-scroll ui-fill" id="msg-pane-scroll">', '<div class="ui-fill" id="msg-search-results" hidden>',
    '<div class="ui-fill" id="lxmf-conversations-list">', '<div class="ui-pane-scroll ui-fill" id="peers-list-scroll">',
    '<div class="ui-list peers-vlist ui-fill" id="peers-list-body">', '<div class="ui-pane-scroll ui-fill" id="contacts-standalone-list">',
    '<div class="ui-pane-scroll ui-fill" id="calls-scroll">', '<div class="ui-pane-scroll ui-fill games-scroll">',
    '<div class="games-session-list ui-fill" id="games-session-list">', '<div class="channels-list ui-fill" id="channels-list"',
].forEach(function(tag) { assert(indexHtml.includes(tag), 'the pane fills to its foot: ' + tag); });
assert(!/#peers-list-body,/.test(sourceByName['13-responsive.css']), 'the peer list never shrinks under its rows, or its captions stop sticking');
var peersJs = fs.readFileSync(path.join(dashboardRoot, 'static', 'js', 'peers.js'), 'utf8');
assert(peersJs.includes('return \'<div class="ui-empty ui-empty--center"><span class="ui-tile ui-tile--lg" aria-hidden="true">\' + RS.kit.icon(\'globe\')') &&
    !peersJs.includes('person-onboard'), 'Peers’ first run is the kit empty state, centred');
assert(/\.ui-empty\.person-onboard \{ max-width: 560px; padding: 32px; \}/.test(sourceByName['10-views.css']),
    'Contacts’ first run is the kit empty state, only wider');
assert(/@media \(max-width: 768px\) \{[\s\S]*?\.ch-hub\.is-first-view \{\s*display: none;\s*\}/.test(sourceByName['09-channels.css']),
    'a phone’s Channels first view stands alone, without the no-hub strip');

console.log('CSS contract tests passed');
