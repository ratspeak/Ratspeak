const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dashboard = path.resolve(__dirname, '..', '..', 'dashboard');
const source = fs.readFileSync(path.join(dashboard, 'static/js/legal_documents.js'), 'utf8');
const css = fs.readFileSync(path.join(dashboard, 'static/css/08-modals.css'), 'utf8');
const index = fs.readFileSync(path.join(dashboard, 'index.html'), 'utf8');

class FakeElement {
    constructor(tag) {
        this.tagName = tag;
        this.children = [];
        this.listeners = {};
        this.attributes = {};
        this.className = '';
        this.innerHTML = '';
        this.scrollTop = -1;
        this.classList = { add: (...names) => { this.addedClasses = names; } };
    }
    appendChild(child) { this.children.push(child); return child; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    setAttribute(name, value) { this.attributes[name] = value; }
    querySelector() { return null; }
}

let builtSheet = null;
// The kit's date words, from the shipped kit.
const kitContext = {
    window: { matchMedia: () => ({ matches: false }), addEventListener() {} },
    document: { readyState: 'loading', addEventListener() {}, body: null, querySelectorAll: () => [] },
    MutationObserver: function() { this.observe = () => {}; },
    Intl, Date, Math, console
};
kitContext.window.window = kitContext.window;
vm.createContext(kitContext);
vm.runInContext(fs.readFileSync(path.join(dashboard, 'static/js/ui_kit.js'), 'utf8') + '\nthis.RS = window.RS;', kitContext);
let openedUrl = '';
let openedSubject = '';
let openedBody = '';
let dragDismiss = null;
const context = {
    console,
    Promise,
    setTimeout,
    window: {
        RS: {
            kit: kitContext.RS.kit,
            openExternalUrl(url) { openedUrl = url; return Promise.resolve(true); },
            openSupportEmail(subject, body) {
                openedSubject = subject;
                openedBody = body;
                return Promise.resolve(true);
            },
            gestures: {
                attachDragDismiss(element, options) {
                    dragDismiss = { element, options };
                    return {};
                }
            }
        }
    },
    document: { createElement(tag) { return new FakeElement(tag); } },
    _rsBuildSheet(options, onClose) {
        builtSheet = {
            options,
            onClose,
            overlay: new FakeElement('overlay'),
            sheet: new FakeElement('sheet'),
            title: new FakeElement('h2'),
            body: new FakeElement('body'),
            footer: new FakeElement('footer'),
            present() { this.wasPresented = true; },
            dismiss() { this.wasDismissed = true; if (onClose) onClose(true); }
        };
        return builtSheet;
    }
};
context.RS = context.window.RS;
vm.runInNewContext(source, context, { filename: 'legal_documents.js' });

const legal = context.window.RS.legal;
assert.strictEqual(legal.version, '2026-11-22');
assert.strictEqual(
    Array.from(Object.keys(legal.documents)).join(','),
    'privacy,terms,guidelines,support,licenses'
);
// The shared documents' text and sections are checked in Ratspeak Core's suite and kept equal by
// test_shared_kit.js; this checks this app's own reader and its Licenses.
function shape(html) {
    const top = [];
    const tags = new Set();
    let depth = 0;
    for (const match of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/g)) {
        const [, close, tag, attrs] = match;
        if (close) { depth--; continue; }
        tags.add(tag);
        if (depth === 0) top.push({ tag, cls: (attrs.match(/class="([^"]*)"/) || [])[1] || '' });
        if (tag !== 'br') depth++;
    }
    assert.strictEqual(depth, 0, 'balanced markup');
    return { top, tags };
}
const html = () => builtSheet.body.children[0].innerHTML;
const ALLOWED = ['p', 'time', 'section', 'h2', 'h3', 'ul', 'li', 'strong', 'button', 'br'];
['privacy', 'terms', 'guidelines', 'support', 'licenses'].forEach((id) => {
    legal.open(id);
    const d = legal.documents[id];
    const { top, tags } = shape(html());
    tags.forEach(tag => assert(ALLOWED.includes(tag), id + ' uses only plain document elements, not <' + tag + '>'));
    assert(!/rs-legal-(principles|notice|contact|hero|content)|ui-notice|<small|<h1|<div|Available offline|—/.test(html()), id + ': a plain document');
    const order = top.map(n => n.cls || n.tag);
    assert.deepStrictEqual(order.slice(0, d.version ? 2 : 1), d.version ? ['rs-legal-effective', 'rs-legal-intro'] : ['rs-legal-intro'], id + ': date first, then the introduction');
    if (d.version) assert(html().startsWith('<p class="rs-legal-effective">Effective <time datetime="' + d.version + '">' + context.window.RS.kit.longDate(d.version) + '</time></p>'));
    const contact = html().lastIndexOf('<h2>Contact</h2>');
    assert.strictEqual(contact !== -1, id !== 'licenses', id + ': Contact in every policy and Support');
    if (contact !== -1) {
        assert.strictEqual(html().indexOf('<section>', contact), -1, id + ': Contact is the last section');
        assert(/data-legal-email="[^"]+">mail@ratspeak.org<\/button>/.test(html().slice(contact)), id + ': the address is an inline link');
    }
});
// Frontend components ship their license texts beside them and in the bundle's resources.
const tauriConfig = JSON.parse(fs.readFileSync(path.join(dashboard, '..', 'src-tauri', 'tauri.conf.json'), 'utf8'));
assert(legal.documents.licenses.content.includes('<h2>Ratspeak</h2><p>Ratspeak is licensed under the Reticulum License'), 'Licenses name this app');
assert(legal.documents.licenses.intro.startsWith('Ratspeak is published under the Reticulum License'));
[
    ['jsQR 1.4.0', 'static/js/vendor/jsQR.LICENSE.txt', 'third-party/jsQR/LICENSE.txt', 'Apache License'],
    ['Outfit', 'static/fonts/Outfit.LICENSE.txt', 'third-party/fonts/Outfit.LICENSE.txt', 'Copyright 2021 The Outfit Project Authors'],
    ['JetBrains Mono', 'static/fonts/JetBrainsMono.LICENSE.txt', 'third-party/fonts/JetBrainsMono.LICENSE.txt', 'Copyright 2020 The JetBrains Mono Project Authors']
].forEach(([name, file, resource, marker]) => {
    assert(legal.documents.licenses.content.includes('<li>' + name + ', '), 'Licenses must list ' + name);
    assert(fs.readFileSync(path.join(dashboard, file), 'utf8').includes(marker), file + ' must carry its license text');
    assert.strictEqual(tauriConfig.bundle.resources['../dashboard/' + file], resource, name + ' license must ship in the bundle');
});
// The host's native components, each with the notice the packages carry.
[['Opus', 'third_party/opus-rs-0.1.42-COPYING', 'Redistribution and use'], ['Codec2', 'third_party/lxst-codec2/licenses/LGPL-2.1.txt', 'LESSER GENERAL PUBLIC LICENSE'],
    ['KISS FFT', 'third_party/lxst-codec2/licenses/KISS-FFT-BSD-3-Clause.txt', 'Mark Borgerding'], ['btleplug 0.13.4', null, null]].forEach(([name, file, marker]) => {
    assert(legal.documents.licenses.content.includes('<li>' + name + ', '), 'Licenses must list ' + name);
    if (file) assert(fs.readFileSync(path.join(dashboard, '..', file), 'utf8').includes(marker), file + ' must carry its license text');
});
['Outfit', 'JetBrainsMono'].forEach((family) => {
    assert(fs.readFileSync(path.join(dashboard, 'static/fonts', family + '.LICENSE.txt'), 'utf8')
        .includes('SIL OPEN FONT LICENSE Version 1.1'), family + ' must ship the OFL text');
});
assert.strictEqual(index.includes('/static/js/legal_documents.js'), true);
assert(!/\.rs-legal-(principles|notice|contact|hero|content|changes)\b/.test(css), 'no styles for the retired elements');
assert(!css.includes('[data-legal-document-id="licenses"]'), 'Licenses read like the others');
assert(!css.includes('.rs-legal-eyebrow'), 'the dialog title names the document; no uppercase eyebrow');

assert.strictEqual(legal.open('privacy'), builtSheet, 'open returns its sheet');
assert.strictEqual(builtSheet.wasPresented, true);
assert.strictEqual(builtSheet.options.size, 'md', 'the Medium dialog keeps a reading measure');
assert.strictEqual(builtSheet.options.sheetClass, 'rs-legal-sheet');
assert.strictEqual(builtSheet.title.textContent, 'Privacy Policy');
assert.strictEqual(builtSheet.body.children.length, 1);
assert.strictEqual(dragDismiss, null, 'the kit dialog owns swipe-to-close; the reader adds no second drag');
['Ratspeak does not currently operate a public channel hub.', 'Vercel Web Analytics', 'is not linked to your Ratspeak identity',
    'connecting IP address', '<h2>Age eligibility</h2>'].forEach(text => assert(html().includes(text), text));

const article = builtSheet.body.children[0];
article.listeners.click({
    preventDefault() {},
    target: {
        closest(selector) {
            if (selector === '[data-legal-document]') {
                return { getAttribute() { return 'guidelines'; } };
            }
            return null;
        }
    }
});
assert.strictEqual(builtSheet.title.textContent, 'Community Guidelines');
assert.strictEqual(article.attributes['data-legal-document-id'], 'guidelines');
assert(article.innerHTML.startsWith('<p class="rs-legal-effective">Effective <time datetime="2026-11-22">November 22, 2026</time></p><p class="rs-legal-intro">'));
assert(article.innerHTML.includes('Violence and targeted harm'));
assert(article.innerHTML.includes('Abuse and exploitation'));
assert(!article.innerHTML.includes('Child sexual abuse and exploitation'));
assert.strictEqual(builtSheet.body.scrollTop, 0);

builtSheet.footer.children[0].listeners.click();
const guidelinesMail = article.innerHTML.match(/data-legal-email="([^"]+)">mail@ratspeak.org</)[1];
article.listeners.click({
    preventDefault() {},
    target: {
        closest(selector) {
            if (selector === '[data-legal-email]') {
                return { getAttribute() { return guidelinesMail; } };
            }
            return null;
        }
    }
});
builtSheet.footer.children[1].listeners.click();
assert.strictEqual(builtSheet.wasDismissed, true);
// Ratspeak's agreement: the three documents, each with its effective date; "What changed" on request.
assert.deepStrictEqual(JSON.parse(JSON.stringify(legal.agreement())).map(row => [row.id, row.name, row.version]), [
    ['terms', 'Terms of Use', '2026-11-22'], ['privacy', 'Privacy Policy', '2026-11-29'], ['guidelines', 'Community Guidelines', '2026-11-22']
]);
const shown = [];
legal.open('privacy', { changed: ['privacy'], onView: id => shown.push(id) });
assert.deepStrictEqual(shape(html()).top.slice(0, 3).map(n => n.cls), ['rs-legal-effective', 'rs-legal-changes', 'rs-legal-intro'],
    'date, what changed, introduction');
assert(html().includes('</time></p><p class="rs-legal-changes"><strong>What changed:</strong> This version says when the apps use the camera'));
// "Ratspeak" in the policy is Ratspeak LLC; what the device keeps, the apps keep.
assert(legal.documents.privacy.content.includes('Depending on the features you use, the apps store information locally such as:'));
assert(!legal.documents.privacy.content.includes('Ratspeak stores information locally'));
['<p>If you use Ratspeak without Ratspeak Core, Ratspeak keeps this data itself. Moving to Ratspeak Core transfers it on your device, without passing through Ratspeak LLC.</p></section>',
    'On iPhone and iPad, Ratspeak Core shows the alerts for Ratspeak. Call alerts show the caller’s name unless you turn on Hide callers in Ratspeak.</p>',
    '<p>Local app data remains until you delete it through Ratspeak or Ratspeak Core, or clear application data. Whether uninstalling removes it depends on the operating system and installation method; device backups may retain copies. Deleting'
].forEach(text => assert(legal.documents.privacy.content.includes(text), 'privacy: ' + text));
assert(legal.documents.support.content.includes('by clearing app data. Preserve any identity backup you still need before clearing data; clearing it can also remove message history. For support correspondence'));
// The Terms (2026-11-22): both apps, agreed in the app rather than through the channel notice, what changed.
const terms = legal.documents.terms;
assert.strictEqual(terms.version, '2026-11-22', 'its effective date');
assert.strictEqual(terms.changes.lead, 'They now cover Ratspeak Core, and each app asks you to agree when you first use it.');
assert(terms.changes.summary.includes('instead of through the public-channel notice. The rules themselves have not changed.'));
assert(terms.intro.startsWith('These terms cover the Ratspeak and Ratspeak Core apps'));
['By installing or using Ratspeak or Ratspeak Core, agreeing when either app asks you to, or using an official Ratspeak service, you agree to these Terms',
    'Ratspeak and Ratspeak Core are not designed or offered for use by children.',
    'You may not use Ratspeak, Ratspeak Core, or an official Ratspeak service to:',
    'Ratspeak, Ratspeak Core, and official beta services are provided “as is”',
    'Ratspeak and Ratspeak Core are not emergency services.'
].forEach(text => assert(terms.content.includes(text), 'terms: ' + text));
assert(!terms.content.includes('public-channel notice'), 'the notice is informational now');
// The tunnel's telemetry file is test-only, so the policy does not describe it.
assert(!legal.documents.privacy.content.includes('memory and performance counts'));
// Apple 5.4: nothing the VPN carries is collected, sold, used otherwise or disclosed.
assert(legal.documents.privacy.content.includes('The VPN is handled by Ratspeak Core on your device, not by a Ratspeak server, and what it carries is end-to-end encrypted to the computers you pair. We don’t collect it, and we never sell it, use it for any other purpose, or disclose it to third parties.'));
// The camera, the public map's location, and update checks, each worded as something the person turns on.
assert.strictEqual(legal.documents.privacy.version, '2026-11-29');
['<section><h2>Camera</h2><p>The apps use the camera only when you choose to:',
    'QR codes are read on your device. A photo or video you take goes only to the conversation you send it in',
    'Ratspeak LLC doesn’t receive or collect anything from your camera.',
    'but only if you turn on Display on public map in that radio’s settings and confirm.',
    'tap Use current location, which asks your device once for its approximate position, if you allow it. The apps don’t read your location at any other time and never track it.',
    'The position is rounded to about 100 meters',
    'public maps, such as the one on ratspeak.org, show radios that announce a position. Turn the switch off to stop. Ratspeak Core doesn’t send your location anywhere else, including to Ratspeak LLC, and the Ratspeak app never asks for it.',
    'On Android 11 and older, Android allows Bluetooth scanning only with the location permission',
    '<section><h2>Checking for updates</h2><p>On computers, each app has Check for updates in its settings. It checks only when you tap it and confirm',
    'the app then asks GitHub for its latest release, and Ratspeak also for Ratspeak Core’s, and compares them with the versions you have, on your device.',
    'The request carries nothing about your identities, contacts, or messages, and nothing goes to Ratspeak LLC. On phones and tablets, the apps don’t check: the App Store or Google Play updates them, or you install a newer version yourself.',
    'camera, approximate location for Ratspeak Core’s public map, photos or files'
].forEach(text => assert(legal.documents.privacy.content.includes(text), 'privacy: ' + text));
assert(!legal.documents.privacy.content.includes('camera access for QR scanning'), 'the camera is not only for QR codes');
assert.strictEqual(legal.documents.privacy.changes.lead, 'It now covers the camera, the public map, and update checks.');


legal.open('privacy');
assert(!html().includes('What changed'));
assert.deepStrictEqual(shown, ['privacy']);

setImmediate(() => {
    assert.strictEqual(openedUrl, 'https://ratspeak.org/community-guidelines.html');
    assert.strictEqual(openedSubject, 'Ratspeak safety report');
    assert.strictEqual(openedBody, '');
    console.log('Offline legal document tests passed');
});
