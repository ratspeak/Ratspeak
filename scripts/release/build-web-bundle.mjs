#!/usr/bin/env node
// Build assets only. Never starts an app, host, HTTP server or network runtime.
// Usage: node scripts/release/build-web-bundle.mjs --out NEW_DIRECTORY [--network NETWORK_REPO]
import {createHash} from 'node:crypto';
import {mkdir, readFile, readdir, writeFile, lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
let out, network = path.resolve(root, '../ratspeak-core');
while (args.length) {
    const option = args.shift();
    const value = args.shift();
    if (!value) throw new Error('Expected --out NEW_DIRECTORY [--network NETWORK_REPO]');
    if (option === '--out') out = path.resolve(value);
    else if (option === '--network') network = path.resolve(value);
    else throw new Error(`Unknown option: ${option}`);
}
if (!out) throw new Error('Choose a new --out directory. Existing directories are never replaced.');
const contract = await readFile(path.join(network, 'crates/ratspeak-api/src/lib.rs'), 'utf8');
const apiMatch = contract.match(/pub const API_VERSION: ApiVersion = ApiVersion \{ major: (\d+), minor: (\d+) \}/);
if (!apiMatch) throw new Error('Could not read the Network API version');
const api = `${apiMatch[1]}.${apiMatch[2]}`;
const adapter = await readFile(path.join(root, 'dashboard/static/js/web_connection.js'), 'utf8');
if (!adapter.includes(`next.api !== '${api}'`)) throw new Error('Review web_connection.js for the current Network API');
const version = (await readFile(path.join(root, 'VERSION'), 'utf8')).trim();
if (!/^[0-9A-Za-z.+-]{1,64}$/.test(version)) throw new Error('Invalid Messenger version');

const assets = new Map();
async function collect(directory, relative) {
    for (const name of (await readdir(directory)).sort()) {
        if (name.startsWith('.')) continue;
        const source = path.join(directory, name);
        const metadata = await lstat(source);
        if (metadata.isSymbolicLink()) throw new Error(`Web assets may not be symlinks: ${name}`);
        const target = `${relative}/${name}`;
        if (metadata.isDirectory()) await collect(source, target);
        else if (metadata.isFile()) assets.set(target, await readFile(source));
    }
}
await collect(path.join(root, 'dashboard/static'), 'static');
// Build CSS from its actual sources, rather than relying on a previous native build.
const cssRoot = path.join(root, 'dashboard/static/css');
const modules = (await readFile(path.join(cssRoot, 'modules.txt'), 'utf8')).trim().split(/\r?\n/);
assets.set('static/style.css', Buffer.from((await Promise.all(modules.map(async name => {
    if (!/^[\w.-]+\.css$/.test(name)) throw new Error('Invalid CSS module path');
    return (await readFile(path.join(cssRoot, name), 'utf8')) + '\n';
}))).join('')));
let html = await readFile(path.join(root, 'dashboard/index.html'), 'utf8');
const stateTag = '<script src="/static/js/state.js';
if (html.split(stateTag).length !== 2) throw new Error('Cannot find the shared connection entry point');
html = html.replace(stateTag, '<script src="/static/js/web_connection.js"></script>\n' + stateTag);
html = html.replace('</head>', '<link rel="stylesheet" href="/static/web.css">\n</head>');
html = html.replace('<html lang="en"', '<html class="rs-web" lang="en"');
html = html.replace('</body>', '<script src="/static/js/web_ui.js"></script>\n</body>');
// These modules are native presentation/hardware entry points. The shared
// messenger checks their optional exports before using them. The welcome
// ships for its agreement gate; a browser gets no first run from it.
const nativeOnly = ['network', 'channel_hub', 'rsnode_device', 'native_channel_share', 'native_paper_link', 'text_shares'];
for (const name of nativeOnly) html = html.replace(new RegExp(`<script src="/static/js/${name}\\.js[^\"]*"></script>\\s*`, 'g'), '');
assets.set('index.html', Buffer.from(html));

const fileNames = [...assets.keys()].sort();
const total = fileNames.reduce((sum, name) => sum + assets.get(name).length, 0);
if (fileNames.length > 512 || total > 32 * 1024 * 1024) throw new Error('Web bundle exceeds gateway limits');
// All resources named by the page must ship with it. External URLs in message
// content remain user actions; the application itself has no CDN dependency.
for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    const name = match[1].split('?')[0];
    if (!name.startsWith('/')) throw new Error(`Unexpected page resource: ${name}`);
    if (!assets.has(name.slice(1))) throw new Error(`Missing web resource: ${name}`);
}
await mkdir(path.dirname(out), {recursive:true});
await mkdir(out, {recursive:false});
const bundle = path.join(out, 'messenger-web');
await mkdir(bundle);
const files = {};
for (const name of fileNames) {
    const data = assets.get(name);
    const target = path.join(bundle, name);
    await mkdir(path.dirname(target), {recursive:true});
    await writeFile(target, data, {flag:'wx'});
    files[name] = createHash('sha256').update(data).digest('hex');
}
await writeFile(path.join(bundle, 'ratspeak-web.json'), JSON.stringify({format:1, api, messenger_version:version, files}, null, 2) + '\n', {flag:'wx'});
const overlay = path.join(out, 'network-web.tauri.json');
// Relative to Core's Tauri project, which resolves it: Windows' CLI drops an absolute key's drive letter.
const project = path.join(network, 'src-tauri');
const relative = path.relative(project, bundle);
const key = path.parse(project).root === path.parse(bundle).root ? relative.split(path.sep).join('/') : bundle;
await writeFile(overlay, JSON.stringify({bundle:{resources:{[key]:'messenger-web/'}}}, null, 2) + '\n', {flag:'wx'});
process.stderr.write(`Messenger web bundle: ${fileNames.length} files, ${total} bytes, API ${api}, version ${version}\n`);
process.stdout.write(overlay + '\n');
