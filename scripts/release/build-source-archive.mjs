#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  createReadStream, createWriteStream, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { Transform } from "node:stream";
import { finished } from "node:stream/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";
import { repoRoot, validateDependencySet } from "./source-integrity.mjs";

// The product's directory in the sibling layout, its asset name, and every Cargo
// workspace a release builds (each with its own committed lockfile).
// Every installer carries Ratspeak Core too, so its workspaces are vendored as well.
export const product = {
  directory: "Ratspeak",
  assetPrefix: "Ratspeak",
  manifests: [
    "Ratspeak/src-tauri/Cargo.toml",
    "Ratspeak/crates/ratspeak-messenger/Cargo.toml",
    "Ratspeak/android/alerts/Cargo.toml",
    "ratspeak-core/Cargo.toml",
    "ratspeak-core/src-tauri/Cargo.toml",
    "ratspeak-core/crates/ratspeak-shell/Cargo.toml",
  ],
};

function run(command, args, cwd, { input, maxBuffer = 64 * 1024 * 1024 } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) delete env[key];
  const result = spawnSync(command, args, { cwd, env, input, maxBuffer, stdio: ["pipe", "pipe", "pipe"] });
  if (result.error || result.status !== 0) {
    const detail = (result.error?.message || result.stderr?.toString() || `exit ${result.status}`).trim();
    throw new Error(`${command} ${args[0]} failed in ${cwd}: ${detail.slice(-2000)}`);
  }
  return result.stdout;
}

const git = (cwd, args) => run("git", args, cwd).toString("utf8").trim();

function extract(repository, commit, destination, scratch) {
  if (git(repository, ["cat-file", "-t", `${commit}^{commit}`]) !== "commit") {
    throw new Error(`${repository}: pinned commit ${commit} is missing`);
  }
  const tarball = join(scratch, "git-archive.tar");
  run("git", ["archive", "--format=tar", "-o", tarball, commit], repository);
  mkdirSync(destination, { recursive: true });
  run("tar", ["-xf", tarball, "-C", destination], scratch);
  rmSync(tarball);
}

function manifestVersion(directory) {
  const source = readFileSync(join(directory, "Cargo.toml"), "utf8");
  const section = source.includes("[workspace.package]") ? "workspace.package" : "package";
  return source.split(`[${section}]`)[1]?.split(/^\s*\[/m)[0]?.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];
}

function octal(value, width) {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body);
  while (`${length}`.length + Buffer.byteLength(body) !== length) length = `${length}`.length + Buffer.byteLength(body);
  return `${length}${body}`;
}

function header(name, { type, mode, size, mtime, linkname = "" }) {
  const block = Buffer.alloc(512);
  block.write(name.slice(0, 100), 0, 100, "utf8");
  block.write(octal(mode, 8), 100);
  block.write(octal(0, 8), 108);
  block.write(octal(0, 8), 116);
  block.write(octal(size, 12), 124);
  block.write(octal(mtime, 12), 136);
  block.fill(" ", 148, 156);
  block.write(type, 156);
  block.write(linkname.slice(0, 100), 157, 100, "utf8");
  block.write("ustar\u000000", 257);
  block.write(octal(0, 8), 329);
  block.write(octal(0, 8), 337);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

function padding(size) {
  return Buffer.alloc((512 - (size % 512)) % 512);
}

function* entries(root, prefix) {
  const names = readdirSync(root).sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  for (const name of names) {
    const path = join(root, name);
    const archived = `${prefix}/${name}`;
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      yield { name: `${archived}/`, type: "5", mode: 0o755 };
      yield* entries(path, archived);
    } else if (stat.isSymbolicLink()) {
      yield { name: archived, type: "2", mode: 0o777, linkname: readlinkSync(path) };
    } else if (stat.isFile()) {
      yield { name: archived, type: "0", mode: stat.mode & 0o111 ? 0o755 : 0o644, path, size: stat.size };
    } else {
      throw new Error(`${path}: unsupported file type`);
    }
  }
}

// zlib writes the host OS into gzip header byte 9 (0x13 on macOS); pin Unix so every host agrees.
function pinGzipOs() {
  let offset = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      if (offset <= 9 && offset + chunk.length > 9) {
        chunk = Buffer.from(chunk);
        chunk[9 - offset] = 0x03;
      }
      offset += chunk.length;
      done(null, chunk);
    },
  });
}

// Sorted entries, owner 0, fixed modes and mtime: same tree, same bytes.
async function writeTarGz(root, stem, mtime, output) {
  const gzip = createGzip({ level: 9 });
  const sink = createWriteStream(output);
  gzip.pipe(pinGzipOs()).pipe(sink);
  const write = async (chunk) => {
    if (!gzip.write(chunk)) await once(gzip, "drain");
  };
  const all = [{ name: `${stem}/`, type: "5", mode: 0o755 }, ...entries(root, stem)];
  for (const entry of all) {
    const size = entry.type === "0" ? entry.size : 0;
    const linkname = entry.linkname ?? "";
    if (Buffer.byteLength(entry.name) > 100 || Buffer.byteLength(linkname) > 100) {
      let records = paxRecord("path", entry.name);
      if (linkname) records += paxRecord("linkpath", linkname);
      const body = Buffer.from(records);
      await write(header("PaxHeader", { type: "x", mode: 0o644, size: body.length, mtime }));
      await write(body);
      await write(padding(body.length));
    }
    await write(header(entry.name, { ...entry, size, mtime, linkname }));
    if (entry.type === "0") {
      const content = readFileSync(entry.path);
      if (content.length !== size) throw new Error(`${entry.path}: changed while archiving`);
      await write(content);
      await write(padding(size));
    }
  }
  await write(Buffer.alloc(1024));
  gzip.end();
  await finished(sink);
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * One source archive for a release: the product at `ref` and every sibling at its
 * pinned commit in the sibling layout, `cargo vendor` output for each workspace a
 * release builds, and the dependency set it was made from.
 */
export async function buildSourceArchive({
  output, ref = "HEAD", label, productRoot = repoRoot, manifests = product.manifests, cargo = "cargo",
}) {
  if (!output) throw new Error("--output is required");
  if (label !== undefined && !/^[A-Za-z0-9._-]+$/.test(label)) throw new Error(`invalid label ${label}`);
  output = resolve(output);
  mkdirSync(output, { recursive: true });
  const commit = git(productRoot, ["rev-parse", "--verify", `${ref}^{commit}`]);
  const setSource = run("git", ["show", `${commit}:release/dependency-set.json`], productRoot);
  const set = JSON.parse(setSource.toString("utf8"));
  validateDependencySet(set);
  const stem = `${product.assetPrefix}-${label ?? `v${set.product.displayVersion}`}-source`;
  const archive = join(output, `${stem}.tar.gz`);
  const mtime = Number(git(productRoot, ["show", "-s", "--format=%ct", commit]));

  const staging = mkdtempSync(join(output, ".source-archive-"));
  try {
    const root = join(staging, stem);
    extract(productRoot, commit, join(root, product.directory), staging);
    for (const component of set.components) {
      const directory = join(root, component.name);
      extract(resolve(productRoot, component.path), component.commit, directory, staging);
      if (manifestVersion(directory) !== component.version) {
        throw new Error(`${component.name}: Cargo version at ${component.commit} is not ${component.version}`);
      }
    }
    writeFileSync(join(root, "dependency-set.json"), setSource);
    const [first, ...rest] = manifests;
    const config = run(cargo, [
      "vendor", "--locked", "--versioned-dirs", "--manifest-path", first,
      ...rest.flatMap((manifest) => ["--sync", manifest]), "vendor",
    ], root).toString("utf8");
    if (!config.includes('replace-with = "vendored-sources"') || !config.includes('directory = "vendor"')) {
      throw new Error(`cargo vendor printed an unexpected source replacement:\n${config}`);
    }
    mkdirSync(join(root, ".cargo"));
    writeFileSync(join(root, ".cargo/config.toml"), `# Builds use only the crates in vendor/.\n${config.trim()}\n`);
    const partial = join(staging, `${stem}.tar.gz`);
    await writeTarGz(root, stem, mtime, partial);
    renameSync(partial, archive);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { archive, commit, sha256: await sha256(archive) };
}

const usage = `Usage: node scripts/release/build-source-archive.mjs --output DIR [--ref REF] [--label LABEL]

Writes DIR/${product.assetPrefix}-<LABEL>-source.tar.gz (LABEL defaults to v<version>) from REF
(default HEAD) and the sibling checkouts named by its release/dependency-set.json, each at
its pinned commit.
Needs Git, tar and Cargo; cargo vendor downloads the locked crates.
`;

async function main(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--help") { process.stdout.write(usage); return; }
    const key = { "--output": "output", "--ref": "ref", "--label": "label" }[flag];
    if (!key || !args[index + 1] || options[key]) throw new Error(`invalid or duplicate argument ${flag}\n${usage}`);
    options[key] = args[++index];
  }
  const result = await buildSourceArchive(options);
  console.log(`${result.sha256}  ${relative(process.cwd(), result.archive) || result.archive}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`source archive: ${error.message}`);
    process.exitCode = 1;
  });
}
