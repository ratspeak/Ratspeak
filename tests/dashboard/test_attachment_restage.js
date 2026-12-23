#!/usr/bin/env node
// An attachment survives a host restart. The send keeps its source; when the host lost the staging, it
// stages the same source once more, prepared as the person chose with no question asked again, and sends
// again under the same client_msg_id. On iPhone, as Ratspeak Core's client, a photo is prepared in this
// window and the 1 MB cap is checked once it is resized.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../dashboard/static/js/lxmf.js'), 'utf8');
function extract(name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw Error('unterminated ' + name);
}
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const expired = () => Object.assign(Error('Attachment staging is incomplete or expired'), { code: 'bad_request' });

function context(extra) {
    const calls = [];
    const ctx = Object.assign({
        lxmfActiveContact: 'peer', lxmfPendingFile: null, _pendingAttachmentToken: 0,
        lxmfLimits: { max_attachment_bytes: 1000000, prepares_images: false },
        document: { activeElement: null },
        renderPendingFile() {}, showToast(text) { calls.push(['toast', text]); }, prettySize: String,
        _imagePreviewUrl: () => 'data:image/jpeg;base64,eA==',
        _chooseImageSize: async () => 'small',
        _chooseImageFileFallback: async () => 'file',
        clearPendingFile() { ctx._pendingAttachmentToken++; ctx.lxmfPendingFile = null; },
        _stageAttachmentBlob: async (blob, name, mime, isImage) => { calls.push(['blob', name, isImage]); return 'blob-token'; },
        RS: { composer: { dismissForReplacement: async () => {} }, invoke: async (name, args) => {
            calls.push([name, ArrayBuffer.isView(args) ? 'bytes:' + args.length : JSON.parse(JSON.stringify(args || null))]);
            if (ctx.replies[name]) return ctx.replies[name](args);
            return {};
        } },
        replies: {}
    }, extra || {});
    ctx.window = ctx;
    vm.createContext(ctx);
    for (const name of ['_attachmentStagingExpired', '_sendStagedOnce', '_restageImage', '_restagePreparedHere',
        '_imagesPreparedHere', '_stageImagePreparedHere', '_isCurrentPendingAttachment', '_attachmentCancelledError',
        '_pendingAttachmentName', '_imageProfileLabel']) {
        vm.runInContext(extract(name), ctx);
    }
    return { ctx, calls };
}

(async () => {
    // Expired, then sent again with the restaged token; the same send function, so the same client_msg_id.
    let { ctx } = context();
    const sent = [];
    const send = async token => { sent.push(token); if (sent.length === 1) throw expired(); return { msg_id: 'm1' }; };
    let restaged = 0;
    const reply = await ctx._sendStagedOnce('first', async () => { restaged++; return 'second'; }, send, () => true);
    assert.deepEqual(reply, { msg_id: 'm1' });
    assert.deepEqual(sent, ['first', 'second']);
    assert.equal(restaged, 1);

    // Once only; never for another failure, without a source, or after the conversation changed.
    for (const [error, restage, current, why] of [
        [expired(), async () => 'again', () => true, 'once only'],
        [Object.assign(Error('Not a valid LXMF address.'), { code: 'invalid_destination' }), async () => 'x', () => true, 'another failure'],
        [expired(), null, () => true, 'no source kept'],
        [expired(), async () => 'x', () => false, 'another conversation']
    ]) {
        const tries = [];
        await assert.rejects(ctx._sendStagedOnce('t', restage, async token => { tries.push(token); throw error; }, current));
        assert.equal(tries.length, why === 'once only' ? 2 : 1, why);
    }
    assert(ctx._attachmentStagingExpired(Object.assign(Error('Attachment staging expired'), { code: 'not_found' })));
    assert(!ctx._attachmentStagingExpired(Object.assign(Error('Attachment staging expired'), { code: 'conflict' })));

    // A host-prepared photo stages its picked file again and prepares it as chosen, with no question.
    ({ ctx, calls: c1 } = context());
    var c1;
    const blob = new Blob([new Uint8Array(10)], { type: 'image/jpeg' });
    blob.name = 'p.jpg';
    let again = ctx._restageImage(blob, { destination: 'peer' }, { profile: 'small' });
    assert.equal(await again(), 'blob-token');
    assert.deepEqual(c1.map(c => c[0]), ['blob', 'prepare_image_attachment_stage']);
    assert.deepEqual(c1[1][1], { args: { token: 'blob-token', profile: 'small', automatic: false } });
    // A share's sealed copy stages again through its own function; a one-shot stage keeps nothing.
    ({ ctx, calls: c1 } = context());
    again = ctx._restageImage(async () => 'sealed-token', { destination: 'peer' }, { as_file: true });
    assert.equal(await again(), 'sealed-token');
    assert.deepEqual(c1.map(c => c[0]), ['mark_image_attachment_stage_as_file']);
    assert.equal(ctx._restageImage({ name: 'shared.jpg' }, { destination: 'peer' }, { profile: 'small' }), null);

    // iPhone as Ratspeak Core's client: the photo is inspected and prepared here, then staged prepared.
    ({ ctx, calls: c1 } = context({ __RATSPEAK_IOS__: true }));
    assert.equal(ctx._imagesPreparedHere(), true);
    ctx.lxmfLimits.prepares_images = true;
    assert.equal(ctx._imagesPreparedHere(), false, 'a host that resizes');
    ctx.lxmfLimits.prepares_images = false;
    ctx.replies.inspect_image_locally = () => ({ token: 'local-1', inspection: { disposition: 'still', should_prompt: true, options: [] } });
    ctx.replies.prepare_image_locally = () => ({ token: 'host-1', file_name: 'p.jpg', mime: 'image/jpeg', size: 400000, profile: 'small', preview_base64: 'eA==', preview_mime: 'image/jpeg' });
    const photo = new Blob([new Uint8Array(3000000)], { type: 'image/jpeg' });
    photo.name = 'camera.jpg';
    let pending = { name: 'camera.jpg', mime: 'image/jpeg', destination: 'peer' };
    ctx.lxmfPendingFile = pending;
    assert.equal(await ctx._stageImagePreparedHere(photo, pending, 0), 'host-1', 'a 3 MB photo is resized, not refused');
    assert.deepEqual(c1.map(c => c[0]), ['inspect_image_locally', 'prepare_image_locally']);
    assert.equal(c1[0][1], 'bytes:3000000');
    assert.deepEqual(c1[1][1], { args: { token: 'local-1', profile: 'small', automatic: false, file_name: 'camera.jpg', dest_hash: 'peer', limit: 1000000 } });
    assert.equal(pending.inline_image, true);
    assert.equal(pending.size, 400000);
    assert.equal(pending.staging_token, 'host-1');
    assert.equal(typeof pending.restage, 'function', 'the source is kept for a restart');

    // Still over the cap once resized: the host's words, and nothing staged.
    ({ ctx, calls: c1 } = context({ __RATSPEAK_IOS__: true }));
    ctx.replies.inspect_image_locally = () => ({ token: 'local-2', inspection: { disposition: 'still', should_prompt: false, options: [] } });
    ctx.replies.prepare_image_locally = () => { throw Object.assign(Error('This photo is still over 1 MB at that size. Choose a smaller size.'), { code: 'attachment_too_large' }); };
    pending = { name: 'big.jpg', mime: 'image/jpeg', destination: 'peer' };
    ctx.lxmfPendingFile = pending;
    assert.equal(await ctx._stageImagePreparedHere(photo, pending, 0), null);
    assert.deepEqual(c1.at(-1), ['toast', 'This photo is still over 1 MB at that size. Choose a smaller size.']);
    assert.equal(ctx.lxmfPendingFile, null);

    // The size choices fit the cap: no actual size over it, and no estimate above it.
    let asked;
    ({ ctx } = context({ rsChoice: async opts => { asked = opts; return 'medium'; }, _imageProfileHint: String }));
    vm.runInContext(extract('_chooseImageSize'), ctx);
    const sizes = [['small', 90000], ['large', 1900000], ['actual', 9600000]].map(([profile, estimated_bytes]) => ({ profile, estimated_bytes }));
    await ctx._chooseImageSize(photo, { source_bytes: 9600000, options: sizes });
    assert.deepEqual(Array.from(asked.choices, choice => [choice.value, choice.meta].join(' ')), ['small ~90000', 'large ~1000000']);
    ctx.lxmfLimits.max_attachment_bytes = 128000000;
    await ctx._chooseImageSize(photo, { source_bytes: 9600000, options: sizes });
    assert.equal(asked.choices.length, 3);

    // An animated photo is sent as a file only within the cap, unchanged.
    ({ ctx, calls: c1 } = context({ __RATSPEAK_IOS__: true }));
    ctx.replies.inspect_image_locally = () => ({ token: 'local-3', inspection: { disposition: 'animated', should_prompt: false, options: [] } });
    pending = { name: 'loop.gif', mime: 'image/gif', destination: 'peer' };
    ctx.lxmfPendingFile = pending;
    ctx._chooseImageFileFallback = () => assert.fail('a file that cannot go is not offered');
    assert.equal(await ctx._stageImagePreparedHere(photo, pending, 0), null, 'over 1 MB as a file');
    assert(c1.some(c => c[0] === 'discard_image_locally'));
    assert(!c1.some(c => c[0] === 'blob'));
    assert.match(c1.at(-1)[1], /too large for this network/);
    const small = new Blob([new Uint8Array(5000)], { type: 'image/gif' });
    ({ ctx, calls: c1 } = context({ __RATSPEAK_IOS__: true }));
    ctx.replies.inspect_image_locally = () => ({ token: 'local-4', inspection: { disposition: 'animated', should_prompt: false, options: [] } });
    pending = { name: 'loop.gif', mime: 'image/gif', destination: 'peer' };
    ctx.lxmfPendingFile = pending;
    assert.equal(await ctx._stageImagePreparedHere(small, pending, 0), 'blob-token');
    assert.deepEqual(c1.find(c => c[0] === 'blob'), ['blob', 'loop.gif', false]);
    assert.equal(pending.inline_image, false);
    await flush();

    // The limits are read on every ready host (`RS.eachHostReady`): an iPhone window loads before its link
    // attaches, so a read at load failed, left `prepares_images` true, and the tunnel refused the photo.
    ({ ctx, calls: c1 } = context({ __RATSPEAK_IOS__: true }));
    ctx.lxmfLimits.prepares_images = true;
    ctx.replies.api_lxmf_limits = () => ({ max_attachment_bytes: 1000000, prepares_images: false });
    vm.runInContext(extract('_loadLxmfLimits'), ctx);
    await ctx._loadLxmfLimits();
    assert.equal(ctx.lxmfLimits.prepares_images, false);
    assert.equal(ctx._imagesPreparedHere(), true, 'an iPhone photo is prepared here once the tunnel says so');
    ctx.replies.api_lxmf_limits = () => { throw Object.assign(Error('down'), { code: 'host_unavailable' }); };
    await ctx._loadLxmfLimits();
    assert.equal(ctx.lxmfLimits.prepares_images, false, 'a failed read keeps what the host last said');
    const lxmfSource = source;
    assert(/RS\.eachHostReady\(_loadLxmfLimits\)/.test(lxmfSource), 'the limits follow every ready host');
    console.log('Attachment restage and iPhone photo preparation passed');
})().catch(error => { console.error(error); process.exit(1); });
