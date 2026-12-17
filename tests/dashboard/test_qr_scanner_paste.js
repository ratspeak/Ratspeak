#!/usr/bin/env node
'use strict';
// The QR scanner takes a pasted image or link as it takes a chosen photo: one
// decode path, one at a time, an inline message when the clipboard is refused
// or empty, and no paste listener left behind when the sheet closes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = path.join(__dirname, '..', '..', 'dashboard', 'static', 'js');
const jsQR = require(path.join(js, 'vendor', 'jsQR.js'));
const contactSource = fs.readFileSync(path.join(js, 'contact_card.js'), 'utf8');
const state = fs.readFileSync(path.join(js, 'state.js'), 'utf8');
const helpersStart = state.indexOf('function _rsRawIpcBytes(');
const helpersEnd = state.indexOf('\n}\n', state.indexOf('function _rsReadNativeClipboardImage(')) + 2;
assert(helpersStart > 0 && helpersEnd > helpersStart, 'clipboard helpers must stay extractable');

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15';
const CARD = 'RSCP1:' + 'Ab9_'.repeat(20);
const LINK = 'lxma://0123456789abcdef0123456789abcdef:' + 'ab'.repeat(64);
const DEFAULT_INVALID = 'That isn\'t a contact card, paper message, or lxma:// address.';
const EMPTY = 'No QR image or link on the clipboard.';
const REFUSED = 'Clipboard access was unavailable. Choose an image instead.';

function element(name) {
    const el = {
        name, textContent: '', hidden: false, disabled: false, isConnected: false, value: '',
        listeners: {}, children: {}, classes: new Set(),
    };
    el.classList = {
        toggle: (cls, on) => { if (on) el.classes.add(cls); else el.classes.delete(cls); },
        add: cls => el.classes.add(cls),
        remove: cls => el.classes.delete(cls),
    };
    el.addEventListener = (type, fn) => { (el.listeners[type] = el.listeners[type] || []).push(fn); };
    el.querySelector = selector => el.children[selector] || (el.children[selector] = element(selector));
    el.fire = (type, event) => (el.listeners[type] || []).forEach(fn => fn.call(el, event || { target: el }));
    el.click = () => el.fire('click');
    el.setAttribute = () => {};
    el.pause = () => {};
    el.play = () => Promise.resolve();
    return el;
}

function harness(opts) {
    opts = opts || {};
    const invokes = [], diags = [], images = [], documentListeners = [], previews = [];
    const urls = new Map();
    let shell = null;
    const context = {
        Array, ArrayBuffer, Uint8Array, Uint8ClampedArray, Promise, Math, Error, String, Object, JSON,
        TextEncoder, setTimeout, jsQR,
        Path2D: function(d) { this.d = d; },
        File: function(parts, name, options) { this.parts = parts; this.name = name; this.type = options.type; },
        requestAnimationFrame: fn => setImmediate(fn),
        escapeHtml: value => String(value),
        isTauriDesktop: () => !!opts.desktop,
        navigator: { userAgent: opts.userAgent || MAC, clipboard: opts.clipboard, mediaDevices: opts.mediaDevices },
        URL: {
            createObjectURL: blob => { const url = 'blob:' + (urls.size + 1); urls.set(url, blob); return url; },
            revokeObjectURL: () => {},
        },
        Image: function() {
            const image = this;
            images.push(image);
            Object.defineProperty(image, 'src', { set(url) {
                const blob = urls.get(url);
                const raster = blob && (blob.raster || (blob.parts && blob.parts[0].raster));
                setImmediate(() => {
                    if (!raster) { image.onerror(); return; }
                    image.raster = raster;
                    image.naturalWidth = image.naturalHeight = raster.n;
                    image.onload();
                });
            } });
        },
        document: {
            createElement: () => {
                let drawn = null;
                return { getContext: () => ({
                    drawImage: image => { drawn = image; },
                    getImageData: () => ({ data: drawn.raster.data }),
                }) };
            },
            addEventListener: (type, fn, capture) => documentListeners.push({ type, fn, capture }),
            removeEventListener: (type, fn, capture) => {
                const at = documentListeners.findIndex(l => l.type === type && l.fn === fn && l.capture === capture);
                if (at !== -1) documentListeners.splice(at, 1);
            },
        },
        RS: {
            diag: (level, message, detail) => diags.push([message.replace('[contact-scan] ', ''), detail && detail.source]),
            invoke: (command, args) => {
                invokes.push([command, args && args.payload]);
                if (command === 'read_clipboard_image') {
                    return opts.native instanceof Error ? Promise.reject(opts.native) : Promise.resolve(opts.native);
                }
                return opts.reject ? Promise.reject(new Error('not a card')) : Promise.resolve({ ok: args.payload });
            },
            // The kit dialog: one surface, a foot, and close, which runs onClose.
            kit: {
                icon: () => '',
                dialog: options => {
                    const sheet = element('dialog');
                    sheet.isConnected = true;
                    const built = {
                        dialog: sheet,
                        foot: element('foot'),
                        q: selector => sheet.querySelector(selector),
                        isOpen: () => sheet.isConnected,
                        close: value => {
                            if (!sheet.isConnected) return;
                            sheet.isConnected = false;
                            if (options.onClose) options.onClose(value);
                        },
                    };
                    shell = { sheet, built };
                    return built;
                },
            },
        },
    };
    if (opts.barcodeDetector) context.BarcodeDetector = opts.barcodeDetector;
    context.window = context;
    vm.createContext(context);
    vm.runInContext(state.slice(helpersStart, helpersEnd) + '\n' + contactSource, context);
    context.RS.qr.openScanner(Object.assign({
        onPreview: (body, payload, preview, closeAll) => previews.push([payload, preview.ok, typeof closeAll]),
    }, opts.options));

    const sheet = shell.sheet;
    const pasteListeners = () => documentListeners.filter(l => l.type === 'paste');
    return {
        context, invokes, diags, images, previews, sheet,
        status: () => sheet.querySelector('.qr-scan-status').querySelector('.t').textContent,
        pasteButton: sheet.querySelector('#contact-scan-paste'),
        fileInput: sheet.querySelector('.contact-scan-file-input'),
        built: shell.built,
        close: () => shell.built.close(null),
        video: sheet.querySelector('video'),
        pasteListeners,
        // What a WebView hands the page for Ctrl+V / Cmd+V.
        paste(clip) {
            const event = {
                prevented: false, stopped: false,
                clipboardData: {
                    items: (clip.files || []).map(file => ({ kind: 'file', getAsFile: () => file })),
                    getData: type => (type === 'text/plain' ? (clip.text || '') : ''),
                },
                preventDefault() { event.prevented = true; },
                stopPropagation() { event.stopped = true; },
            };
            pasteListeners().forEach(l => l.fn(event));
            return event;
        },
    };
}

// Long enough for an image load, the paint-then-retry timer, and the payload check.
async function settle() {
    for (let turn = 0; turn < 6; turn++) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setTimeout(resolve, 4));
    for (let turn = 0; turn < 6; turn++) await new Promise(resolve => setImmediate(resolve));
}

// A scanner whose automatic camera start has ended (no live scanning in this harness).
async function settled(opts) {
    const h = harness(opts);
    await settle();
    // No camera in this harness: the notice says so, and the status line is empty.
    assert.equal(h.status(), '');
    assert.equal(h.sheet.querySelector('.qr-scan-nocam').hidden, false);
    return h;
}

// A square-module QR image of `text`, as the pixels a canvas would hand back.
const encoder = harness();
function qrImage(text) {
    const symbol = encoder.context.RS.qr.encode(text, { version: 13, ecc: 'Q', mask: 0 });
    const ppm = 4;
    const n = (symbol.size + 8) * ppm;
    const data = new Uint8ClampedArray(n * n * 4).fill(255);
    for (let y = 0; y < symbol.size; y++) {
        for (let x = 0; x < symbol.size; x++) {
            if (!symbol.modules[y][x]) continue;
            for (let dy = 0; dy < ppm; dy++) {
                for (let dx = 0; dx < ppm; dx++) {
                    const i = (((y + 4) * ppm + dy) * n + (x + 4) * ppm + dx) * 4;
                    data[i] = data[i + 1] = data[i + 2] = 0;
                }
            }
        }
    }
    return { type: 'image/png', size: 1, raster: { data, n } };
}
const blankImage = () => ({ type: 'image/png', size: 1, raster: { data: new Uint8ClampedArray(64 * 64 * 4).fill(255), n: 64 } });
function clipboardItem(type, value) {
    return { types: [type], getType: () => Promise.resolve(type === 'text/plain' ? { text: () => Promise.resolve(value) } : value) };
}

(async function() {
    // The control: a kit button beside Choose image, hidden in the markup, and shown only where the clipboard can be read.
    assert(contactSource.includes(
        "'<button type=\"button\" class=\"ui-btn ui-btn--quiet\" id=\"contact-scan-paste\" hidden>' + RS.kit.icon('clip') + 'Paste</button>'"));
    assert(contactSource.indexOf('id="contact-scan-paste"') < contactSource.indexOf('id="contact-scan-file"'));
    assert.equal(harness().pasteButton.hidden, true, 'no clipboard API, no Paste');
    assert.equal(harness({ clipboard: {} }).pasteButton.hidden, true);
    assert.equal(harness({ clipboard: { read: () => Promise.resolve([]) } }).pasteButton.hidden, false);
    assert.equal(harness({ clipboard: { readText: () => Promise.resolve('') } }).pasteButton.hidden, false);
    assert.equal(harness({ desktop: true, userAgent: LINUX }).pasteButton.hidden, false, 'Linux reads the GTK clipboard');

    // A pasted image takes the chosen photo's path, step for step.
    const chosen = harness();
    chosen.fileInput.files = [qrImage(CARD)];
    chosen.fileInput.fire('change');
    await settle();
    assert.deepEqual(chosen.invokes, [['api_preview_contact_card', CARD]]);
    assert.deepEqual(chosen.previews, [[CARD, CARD, 'function']]);

    const pasted = harness();
    assert.equal(pasted.pasteListeners().length, 1);
    assert.equal(pasted.pasteListeners()[0].capture, true, 'the paste is taken before the composer sees it');
    const imagePaste = pasted.paste({ files: [qrImage(CARD)] });
    assert(imagePaste.prevented && imagePaste.stopped, 'the paste stays in the scanner');
    assert.equal(pasted.status(), 'Reading the image…');
    await settle();
    assert.deepEqual(pasted.invokes, chosen.invokes);
    assert.deepEqual(pasted.previews, chosen.previews);
    assert.deepEqual(pasted.diags.filter(d => /^(file_|payload_)/.test(d[0])),
        chosen.diags.filter(d => /^(file_|payload_)/.test(d[0])), 'one decode path for chosen and pasted images');
    assert.deepEqual(pasted.diags.filter(d => d[0] === 'payload_detected'), [['payload_detected', 'file']]);
    assert.equal(pasted.pasteListeners().length, 0, 'an accepted scan stops listening');
    assert.equal(pasted.paste({ files: [qrImage(CARD)] }).prevented, false);
    assert.equal(pasted.images.length, 1);

    // Images with no code, and images that will not open, say so in the sheet.
    const unreadable = harness();
    unreadable.paste({ files: [blankImage()] });
    await settle();
    assert.equal(unreadable.status(), 'No QR code found in that image.');
    unreadable.paste({ files: [{ type: 'application/pdf', size: 1 }] });
    await settle();
    assert.equal(unreadable.status(), 'Could not open that image.');
    assert.deepEqual(unreadable.invokes, []);
    assert.equal(unreadable.pasteListeners().length, 1, 'and the scanner keeps listening');
    unreadable.paste({ files: [qrImage(CARD)] });
    await settle();
    assert.deepEqual(unreadable.previews, [[CARD, CARD, 'function']], 'a good image after a bad one is read');

    // One image at a time: a second paste during a decode or its check is dropped.
    const twice = harness({ reject: true });
    twice.paste({ files: [qrImage(CARD)] });
    twice.paste({ files: [qrImage(LINK)] });
    twice.paste({ text: LINK });
    assert.equal(twice.images.length, 1, 'never two decodes at once');
    await settle();
    assert.deepEqual(twice.invokes, [['api_preview_contact_card', CARD]]);
    assert.equal(twice.status(), 'That QR isn\'t a contact card, paper message, or lxma:// address.');
    twice.paste({ files: [qrImage(LINK)] });
    await settle();
    assert.deepEqual(twice.invokes.map(call => call[1]), [CARD, LINK], 'the next paste is read once the first is done');

    // Pasted text is handled as a scanned payload.
    const link = harness();
    const linkPaste = link.paste({ text: '  ' + LINK + '\n' });
    assert(linkPaste.prevented && linkPaste.stopped);
    assert.equal(link.status(), 'Checking QR…');
    await settle();
    assert.deepEqual(link.invokes, [['api_preview_contact_card', LINK]]);
    assert.deepEqual(link.previews, [[LINK, LINK, 'function']]);
    assert.deepEqual(link.diags.filter(d => d[0] === 'payload_detected'), [['payload_detected', 'paste']]);
    assert.equal(link.pasteListeners().length, 0);

    const channel = harness({ options: { previewCommand: 'api_preview_channel_share', checkingText: 'Checking link…' } });
    channel.paste({ text: 'ratspeak://channel?x=1' });
    assert.equal(channel.status(), 'Checking link…');
    await settle();
    assert.deepEqual(channel.invokes, [['api_preview_channel_share', 'ratspeak://channel?x=1']]);

    const paperCalls = [];
    const paper = harness();
    paper.context.RS.paper = {
        preview: uri => { paperCalls.push(['preview', uri]); return Promise.resolve({ title: 'note' }); },
        renderResult: (body, uri) => paperCalls.push(['render', uri]),
    };
    paper.paste({ text: 'lxm://abc' });
    await settle();
    assert.deepEqual(paperCalls, [['preview', 'lxm://abc'], ['render', 'lxm://abc']]);
    assert.deepEqual(paper.invokes, []);

    // Text the scanner does not accept gets the inline message, and the scanner stays usable.
    // (Pasted in the scanner's first frame: the automatic camera start must not talk over the answer.)
    const invalid = harness({ reject: true });
    invalid.paste({ text: 'hello there' });
    await settle();
    assert.equal(invalid.status(), DEFAULT_INVALID);
    assert.deepEqual(invalid.previews, []);
    invalid.paste({ text: 'x'.repeat(4097) });
    await settle();
    assert.equal(invalid.invokes.length, 1, 'text longer than any payload is never sent to be checked');
    assert.equal(invalid.status(), DEFAULT_INVALID);
    assert.equal(invalid.pasteListeners().length, 1);
    invalid.paste({ text: '   ' });
    assert.equal(invalid.status(), EMPTY);
    const callerWords = harness({ reject: true, options: { invalidText: 'That QR is not a valid Ratspeak link.' } });
    callerWords.paste({ text: 'nope' });
    await settle();
    assert.equal(callerWords.status(), 'That QR is not a valid Ratspeak link.');
    const broken = harness({ options: { onPreview: () => { throw new Error('no preview'); } } });
    broken.paste({ text: CARD });
    await settle();
    assert.equal(broken.status(), DEFAULT_INVALID);
    assert.equal(broken.pasteListeners().length, 1, 'a result that could not be shown is not an accepted scan');
    const pasteWords = harness({ reject: true, options: { invalidText: 'a', invalidPasteText: 'b' } });
    pasteWords.paste({ text: 'nope' });
    await settle();
    assert.equal(pasteWords.status(), 'b');

    // The Paste control reads the clipboard: an image, else text, else it says there is nothing.
    let reads = 0;
    let clipboardItems = [clipboardItem('text/html', '<b>x</b>'), clipboardItem('image/png', qrImage(CARD))];
    const tapped = harness({ clipboard: {
        read: () => { reads++; return Promise.resolve(clipboardItems); },
        readText: () => { throw new Error('read() is preferred'); },
    } });
    tapped.pasteButton.fire('click');
    assert.equal(tapped.pasteButton.disabled, true, 'one clipboard read at a time');
    await settle();
    assert.equal(tapped.pasteButton.disabled, false);
    assert.deepEqual(tapped.invokes, [['api_preview_contact_card', CARD]]);
    assert.deepEqual(tapped.diags.filter(d => /^(file_|payload_)/.test(d[0])),
        chosen.diags.filter(d => /^(file_|payload_)/.test(d[0])), 'the tapped image takes the chosen photo\'s path too');
    assert.equal(reads, 1);

    clipboardItems = [clipboardItem('text/plain', LINK)];
    const tappedText = harness({ clipboard: { read: () => Promise.resolve(clipboardItems) } });
    tappedText.pasteButton.fire('click');
    await settle();
    assert.deepEqual(tappedText.previews, [[LINK, LINK, 'function']]);

    const textOnly = harness({ clipboard: { readText: () => Promise.resolve(LINK) } });
    textOnly.pasteButton.fire('click');
    await settle();
    assert.deepEqual(textOnly.previews, [[LINK, LINK, 'function']]);

    const nothing = await settled({ clipboard: { read: () => Promise.resolve([clipboardItem('text/html', '<b>x</b>')]) } });
    nothing.pasteButton.fire('click');
    await settle();
    assert.equal(nothing.status(), EMPTY);
    assert.deepEqual(nothing.invokes, []);

    // A refused read says so inside the sheet and leaves every way in working.
    let refuse = true;
    const refused = await settled({ clipboard: { read: () => {
        return refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve([clipboardItem('image/png', qrImage(CARD))]);
    } } });
    refused.pasteButton.fire('click');
    await settle();
    assert.equal(refused.status(), REFUSED);
    assert.equal(refused.pasteButton.disabled, false);
    assert.equal(refused.pasteListeners().length, 1);
    assert.deepEqual(refused.invokes, []);
    refuse = false;
    refused.pasteButton.fire('click');
    await settle();
    assert.deepEqual(refused.previews, [[CARD, CARD, 'function']]);
    const thrown = await settled({ clipboard: { read: () => { throw new Error('unsupported'); } } });
    thrown.pasteButton.fire('click');
    await settle();
    assert.equal(thrown.status(), REFUSED);
    assert.equal(thrown.pasteButton.disabled, false);

    // Linux: WebKitGTK pastes an image as nothing, so the GTK clipboard is read instead.
    const nativeBytes = new Uint8Array([0x89, 0x50]);
    nativeBytes.raster = qrImage(CARD).raster;
    const linux = harness({ desktop: true, userAgent: LINUX, native: nativeBytes });
    assert.equal(linux.paste({}).prevented, true);
    await settle();
    assert.deepEqual(linux.invokes, [['read_clipboard_image', undefined], ['api_preview_contact_card', CARD]]);
    const linuxText = harness({ desktop: true, userAgent: LINUX, native: nativeBytes });
    linuxText.paste({ text: LINK });
    await settle();
    assert.deepEqual(linuxText.invokes, [['api_preview_contact_card', LINK]], 'text never asks for the native image');
    const linuxTap = harness({ desktop: true, userAgent: LINUX, native: nativeBytes,
        clipboard: { read: () => { throw new Error('WebKitGTK read() gives no image'); } } });
    linuxTap.pasteButton.fire('click');
    await settle();
    assert.deepEqual(linuxTap.invokes, [['read_clipboard_image', undefined], ['api_preview_contact_card', CARD]]);
    const linuxEmpty = await settled({ desktop: true, userAgent: LINUX, native: new ArrayBuffer(0) });
    linuxEmpty.paste({});
    await settle();
    assert.equal(linuxEmpty.status(), EMPTY);
    linuxEmpty.pasteButton.fire('click');
    await settle();
    assert.equal(linuxEmpty.status(), EMPTY);
    const linuxGone = await settled({ desktop: true, userAgent: LINUX, native: new Error('The clipboard is unavailable') });
    linuxGone.paste({});
    await settle();
    assert.equal(linuxGone.status(), REFUSED);
    const mac = await settled({ desktop: true, userAgent: MAC });
    mac.paste({});
    await settle();
    assert.deepEqual(mac.invokes, [], 'only WebKitGTK needs the native read');
    assert.equal(mac.status(), EMPTY);

    // Closing removes the listener; a paste after that is not the scanner's.
    const closing = harness({ clipboard: { read: () => Promise.resolve([]) } });
    assert.equal(closing.pasteListeners().length, 1);
    const stale = closing.pasteListeners()[0].fn;
    closing.close();
    assert.equal(closing.pasteListeners().length, 0, 'no paste listener is left on the document');
    assert.equal(closing.sheet.isConnected, false);
    const late = { clipboardData: { items: [], getData: () => LINK },
        preventDefault() { late.prevented = true; }, stopPropagation() {} };
    stale(late);
    await settle();
    assert(!late.prevented && closing.invokes.length === 0);
    const back = harness();
    back.close();
    assert.equal(back.pasteListeners().length, 0, 'Escape, the scrim, and Android Back take the kit dialog\'s one close');
    // A check still in flight when the sheet closes shows nothing.
    const closedEarly = harness();
    closedEarly.paste({ text: LINK });
    closedEarly.close();
    await settle();
    assert.deepEqual(closedEarly.previews, []);

    // A camera that was still opening does not come up over a paste.
    let grantCamera = null;
    const track = { stopped: false, stop() { track.stopped = true; } };
    const detector = function() {};
    detector.getSupportedFormats = () => Promise.resolve(['qr_code']);
    const opening = harness({ reject: true, barcodeDetector: detector,
        mediaDevices: { getUserMedia: () => new Promise(resolve => { grantCamera = resolve; }) } });
    await settle();
    assert.equal(opening.status(), 'Opening the camera…');
    assert.equal(typeof grantCamera, 'function');
    opening.paste({ text: 'hello there' });
    await settle();
    assert.equal(opening.status(), DEFAULT_INVALID);
    grantCamera({ getTracks: () => [track], getVideoTracks: () => [track] });
    await settle();
    assert.equal(track.stopped, true, 'the late camera is released');
    assert.equal(opening.video.srcObject, null, 'and never shown');
    assert.equal(opening.status(), DEFAULT_INVALID, 'and the message stays');

    // Ratspeak Core's Add a device: its own camera-denied words, a close hook, and the dialog for the pairing steps.
    const closes = [], dialogs = [];
    const device = harness({
        mediaDevices: { getUserMedia: () => Promise.reject(new Error('the camera was never allowed')) },
        options: {
            cameraDeniedText: 'Allow the camera to add a device.',
            onClose: () => closes.push('closed'),
            onPreview: (body, payload, preview, closeAll, built) => dialogs.push(built),
        },
    });
    device.context.RS.mediaPermissions = { ensure: () => Promise.resolve(false) };
    await settle();
    assert.equal(device.status(), 'Allow the camera to add a device.');
    device.paste({ text: CARD });
    await settle();
    assert.equal(dialogs.length, 1);
    assert.equal(dialogs[0], device.built, 'onPreview gets the scanner dialog');
    assert.deepEqual(closes, []);
    device.close();
    assert.deepEqual(closes, ['closed'], 'closing the scanner calls onClose once');

    console.log('QR scanner paste tests passed.');
})().catch(err => { console.error(err); process.exit(1); });
