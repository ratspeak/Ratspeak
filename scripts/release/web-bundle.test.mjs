import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('web packaging reuses the UI with a complete verified manifest and never overwrites a bundle', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const work = mkdtempSync(path.join(tmpdir(), 'ratspeak-web-package-'));
    const out = path.join(work, 'input');
    const command = [path.join(root, 'scripts/release/build-web-bundle.mjs'), '--out', out];
    const result = spawnSync(process.execPath, command, {encoding:'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const directory = path.join(out, 'messenger-web');
    const manifest = JSON.parse(readFileSync(path.join(directory, 'ratspeak-web.json')));
    const contract = readFileSync(path.join(root, '../ratspeak-core/crates/ratspeak-api/src/lib.rs'), 'utf8');
    const [, major, minor] = contract.match(/pub const API_VERSION: ApiVersion = ApiVersion \{ major: (\d+), minor: (\d+) \}/);
    assert.equal(manifest.format, 1); assert.equal(manifest.api, `${major}.${minor}`);
    let size = 0;
    for (const [name, hash] of Object.entries(manifest.files)) {
        const bytes = readFileSync(path.join(directory, name)); size += bytes.length;
        assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, name);
    }
    assert(size < 32 * 1024 * 1024);
    const html = readFileSync(path.join(directory, 'index.html'), 'utf8');
    assert(html.indexOf('/static/js/web_connection.js') < html.indexOf('/static/js/state.js'));
    assert(html.includes('/static/js/web_ui.js')); assert(html.includes('/static/web.css'));
    // The welcome ships for the browser's own agreement gate (its first run stays native).
    assert(html.includes('/static/js/welcome.js')); assert(html.includes('/static/js/legal_documents.js'));
    assert(!html.includes('/static/js/rsnode_device.js'));
    assert(!readFileSync(path.join(root, 'dashboard/index.html'), 'utf8').includes('web_connection.js'));
    const overlay = JSON.parse(readFileSync(result.stdout.trim(), 'utf8'));
    const project = path.resolve(root, '../ratspeak-core/src-tauri');
    const key = path.relative(project, directory).split(path.sep).join('/');
    assert.equal(overlay.bundle.resources[key], 'messenger-web/');
    assert(!path.isAbsolute(key), 'the key is relative to the Tauri project');
    assert.notEqual(spawnSync(process.execPath, command, {encoding:'utf8'}).status, 0, 'existing outputs are preserved');
});
