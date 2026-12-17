#!/usr/bin/env node
// A photo you send shows the host's stored copy once the host has it, not the
// 192 px preview it was sent with; the preview never dies under its row; the
// viewer reads the stored photo, not whatever URL the bubble holds; and a photo
// that does not load says so with Try again.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createDocument, Element } = require('./fixtures/mini_dom');

const lxmf = fs.readFileSync(path.join(__dirname, '..', '..', 'dashboard', 'static', 'js', 'lxmf.js'), 'utf8');

function functionSource(name) {
    const start = lxmf.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    let depth = 0;
    for (let i = lxmf.indexOf('{', start); i < lxmf.length; i++) {
        if (lxmf[i] === '{') depth++;
        if (lxmf[i] === '}' && --depth === 0) return lxmf.slice(start, i + 1);
    }
    throw new Error('unterminated ' + name);
}

if (!Element.prototype.insertAdjacentHTML) {
    Element.prototype.insertAdjacentHTML = function(where, html) {
        assert.equal(where, 'beforeend');
        const holder = this.ownerDocument.createElement('div');
        holder.innerHTML = html;
        holder.childNodes.slice().forEach(node => this.appendChild(node));
    };
}
// A browser reflects `src` into the attribute.
if (!Object.getOwnPropertyDescriptor(Element.prototype, 'src')) {
    Object.defineProperty(Element.prototype, 'src', {
        get() { return this.getAttribute('src') || ''; },
        set(value) { this.setAttribute('src', value); },
    });
}

const settle = async () => { for (let i = 0; i < 50; i++) await new Promise(resolve => setImmediate(resolve)); };
const PREVIEW = '/9j/4AAQSkZJRg==';
const STORED = 'IMG_1_a1b2c3d4.jpg';

function load() {
    const document = createDocument('<div id="lxmf-messages"></div>');
    const downloads = [];
    let urls = 0;
    const host = { failMetadata: false, failDownload: false, inline: true };
    const context = {
        document, Promise, Object, Math, Error, JSON, Date, Number, String, Array, setTimeout, clearTimeout,
        URL: { createObjectURL: () => 'blob:full-' + (++urls), revokeObjectURL() {} },
        escapeHtml: value => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        isTauriMobile: () => true, isMobile: () => true, isTauriDesktop: () => false, isAndroid: () => true,
        lxmfConversation: [], _conversationCache: {}, _pendingLxmfCancelByClientId: {},
        _imageBlobUrlCache: {}, _imageBlobUrlLru: [], _imageBlobUrlMax: 64, _imageBlobUrlBytes: 0,
        _imageCacheGeneration: 0, _imageHydrationInFlight: {}, _imageHydrationQueue: [],
        _imageHydrationActive: 0, _imageHydrationMax: 3, _imageHydrationObserver: null,
        IntersectionObserver: undefined, navigator: {},
        renders: 0,
        renderConversation() { context.renders++; },
        _flushPendingLxmfCancel() {},
        _conversationOwnerIdentityIsCurrent: () => true,
        _conversationMessagesFor: () => ({ messages: context.lxmfConversation, active: true }),
        _commitConversationMessages() {},
        _wireImageViewerSwipeDismiss() {},
        _setPageZoomAllowed() {},
        showToast() {}, showCopyConfirmationToast() {},
        RS: {
            kit: { icon: name => '<svg data-icon="' + name + '"></svg>' },
            fileMetadata: async name => {
                if (host.failMetadata) throw { code: 'host_unavailable', message: 'gone' };
                return { size: 1000, mime: 'image/jpeg', filename: 'IMG_1.jpg', inline_image: host.inline };
            },
            fileDownload: async name => {
                downloads.push(name);
                if (host.failDownload) throw { code: 'host_unavailable', message: 'gone' };
                return { url: URL_FOR(name), blob: null, size: 1000, filename: 'IMG_1.jpg', mime: 'image/jpeg' };
            },
        },
    };
    const URL_FOR = () => context.URL.createObjectURL();
    context.window = context;
    vm.createContext(context);
    for (const name of [
        '_imagePreviewUrl', '_adoptCanonicalMessageId', '_adoptStoredFile', '_dropImagePreview',
        '_handleLxmfSendAccepted', '_messageImageHtml',
        '_imageBlobUrlBudget', '_evictImageBlobUrl', '_rememberImageBlobUrl', '_getImageBlobUrl',
        '_getImageDownloadFile', '_makeImageBlobUrlRoom', '_imageHydrationPromise', '_drainImageHydrationQueue',
        '_showImageLoadFailed', '_retryImageLoad', '_queueImageHydration', '_observeImageHydration',
        '_imageStoredName', '_fileFromImageElement', '_canCopyDownloadedImages', '_syncImageViewerActions',
        '_ensureImageViewer', '_showImageViewerPhoto', '_showImageViewerFailed', 'openImageViewer', 'closeImageViewer',
    ]) {
        vm.runInContext(functionSource(name), context);
    }
    return { context, document, downloads, host };
}

// The bubble as renderConversation draws it, hydrated as its pass after render does.
function render(t, msg, hydrate = true) {
    const box = t.document.getElementById('lxmf-messages');
    box.innerHTML = '<div class="msg-bubble" data-msg-id="' + msg.id + '">' + t.context._messageImageHtml(msg, '', '') + '</div>';
    const img = box.querySelector('img.msg-img');
    if (hydrate && img && img.getAttribute('data-stored-name')) t.context._observeImageHydration(img, img.getAttribute('data-stored-name'));
    return img;
}

function optimistic(t) {
    const msg = {
        id: 'out_1', direction: 'outbound', state: 'sending',
        image: { mime_type: 'image/jpeg', filename: 'IMG_1.jpg', preview_url: t.context._imagePreviewUrl(PREVIEW, 'image/jpeg') },
    };
    t.context.lxmfConversation.push(msg);
    return msg;
}

(async () => {
    // The preview is the host's own small JPEG as a data URL: nothing can revoke it under its row.
    {
        const t = load();
        assert.equal(t.context._imagePreviewUrl(PREVIEW, 'image/jpeg'), 'data:image/jpeg;base64,' + PREVIEW);
        assert(!/revokeObjectURL\(optimisticImageUrl\)/.test(lxmf), 'a sent photo\'s preview is never revoked on a timer');
    }

    // Accepted: the row takes the host's stored file and loads it; the preview holds the place meanwhile.
    {
        const t = load();
        const msg = optimistic(t);
        t.context._handleLxmfSendAccepted({ msg_id: 'ab'.repeat(32), client_msg_id: 'out_1',
            file: { filename: 'IMG_1.jpg', stored_name: STORED } }, 'out_1', 'peer');
        assert.equal(msg.id, 'ab'.repeat(32));
        assert.equal(msg.image.stored_name, STORED, 'the row names the host\'s stored copy');
        assert(t.context.renders > 0, 'the open conversation redraws with it');
        const img = render(t, msg);
        assert.equal(img.getAttribute('data-stored-name'), STORED);
        assert.match(img.getAttribute('src'), /^data:image\/jpeg;base64,/, 'the preview shows until the photo loads');
        await settle();
        assert.match(img.getAttribute('src'), /^blob:full-/, 'the bubble shows the host\'s photo');
        assert.equal(msg.image.preview_url, undefined, 'the row lets go of the preview once the photo shows');
    }

    // A file send's row gets its stored name too, so Save is offered at once.
    {
        const t = load();
        const msg = { id: 'out_2', direction: 'outbound', attachments: [{ filename: 'notes.pdf', size: 10 }] };
        t.context.lxmfConversation.push(msg);
        t.context._handleLxmfSendAccepted({ msg_id: 'cd'.repeat(32), file: { filename: 'notes.pdf', stored_name: 'notes_1.pdf' } }, 'out_2', 'peer');
        assert.deepEqual(JSON.parse(JSON.stringify(msg.attachments)), [{ filename: 'notes.pdf', stored_name: 'notes_1.pdf', size: 10 }]);
    }

    // The viewer reads the stored photo, never the URL the bubble holds (revoked by a memory trim, say).
    {
        const t = load();
        const msg = { id: 'm1', image: { filename: 'IMG_1.jpg', stored_name: STORED } };
        const img = render(t, msg, false);
        img.setAttribute('src', 'blob:revoked');
        t.context.openImageViewer(img);
        const viewer = t.document.getElementById('rs-image-viewer');
        const shown = viewer.querySelector('#image-viewer-img');
        assert(viewer.classList.contains('is-loading'));
        assert.notEqual(shown.getAttribute('src'), 'blob:revoked', 'the viewer never shows a URL it was not given by the cache or the host');
        await settle();
        assert.deepEqual(t.downloads, [STORED]);
        assert.match(shown.getAttribute('src'), /^blob:full-/);
        assert(!viewer.classList.contains('is-loading'));
        t.context.closeImageViewer();

        // Cached: shown at once from the cache.
        t.downloads.length = 0;
        t.context.openImageViewer(img);
        assert.equal(shown.getAttribute('src'), t.context._getImageBlobUrl(STORED));
        assert.deepEqual(t.downloads, []);
        t.context.closeImageViewer();
    }

    // The viewer's load fails: it says so plainly and Try again loads it.
    {
        const t = load();
        const img = render(t, { id: 'm1', image: { filename: 'IMG_1.jpg', stored_name: STORED,
            preview_url: t.context._imagePreviewUrl(PREVIEW, 'image/jpeg') } }, false);
        t.host.failDownload = true;
        t.context.openImageViewer(img);
        assert.match(t.document.querySelector('#image-viewer-img').getAttribute('src'), /^data:/, 'the preview holds the place while it loads');
        await settle();
        const viewer = t.document.getElementById('rs-image-viewer');
        const failed = viewer.querySelector('.image-viewer-failed');
        assert(viewer.classList.contains('is-failed'));
        assert.equal(failed.hidden, false);
        assert.match(failed.textContent, /Photo didn’t load/);
        assert.equal(viewer.querySelector('#image-viewer-img').getAttribute('src'), null, 'no broken image behind the message');
        t.host.failDownload = false;
        failed.querySelector('[data-image-viewer-retry]').click();
        await settle();
        assert(!viewer.classList.contains('is-failed'));
        assert.equal(failed.hidden, true);
        assert.match(viewer.querySelector('#image-viewer-img').getAttribute('src'), /^blob:full-/);
    }

    // The bubble's load fails: the message and Try again in its place; the viewer stays shut; Try again loads it.
    {
        const t = load();
        t.host.failMetadata = true;
        const msg = optimistic(t);
        msg.image.stored_name = STORED;
        const img = render(t, msg);
        await settle();
        const frame = img.closest('.msg-image');
        assert(frame.classList.contains('is-failed'));
        assert.match(frame.textContent, /Photo didn’t load/);
        assert.equal(img.getAttribute('src'), null, 'no blurred preview or dead image stands in for the photo');
        const retry = frame.querySelector('[data-image-retry]');
        assert(retry, 'Try again is offered');
        t.context.openImageViewer(img);
        assert.equal(t.document.getElementById('rs-image-viewer'), null, 'a failed photo does not open an empty viewer');
        t.host.failMetadata = false;
        t.context._retryImageLoad(retry.closest('.msg-image'));
        await settle();
        assert(!frame.classList.contains('is-failed'));
        assert.equal(frame.querySelector('.msg-image-failed'), null);
        assert.match(img.getAttribute('src'), /^blob:full-/);
        assert(lxmf.includes("t.closest('[data-image-retry]')"), 'the transcript routes Try again');
    }

    // One only a file can show offers Save instead.
    {
        const t = load();
        t.host.inline = false;
        const img = render(t, { id: 'm1', image: { filename: 'IMG_1.jpg', stored_name: STORED } });
        await settle();
        const frame = img.closest('.msg-image');
        assert.match(frame.textContent, /can only be saved as a file/);
        assert.equal(frame.querySelector('.msg-file-save').getAttribute('data-stored-name'), STORED);
        assert.equal(frame.querySelector('[data-image-retry]'), null);

        // Tapped before its bubble learned that, the viewer neither downloads nor shows it.
        const early = load();
        early.host.inline = false;
        early.context.openImageViewer(render(early, { id: 'm2', image: { filename: 'IMG_1.jpg', stored_name: STORED } }, false));
        await settle();
        assert.deepEqual(early.downloads, []);
        assert(early.document.getElementById('rs-image-viewer').classList.contains('is-failed'));
    }

    // Save and copy take the stored photo, never the preview.
    {
        const t = load();
        const msg = optimistic(t);
        const img = render(t, msg);
        await assert.rejects(t.context._fileFromImageElement(img), /not ready/);
    }

    console.log('test_sent_image: ok');
})().catch(error => { console.error(error); process.exit(1); });
