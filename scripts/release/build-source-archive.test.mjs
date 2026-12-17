import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildSourceArchive, product } from "./build-source-archive.mjs";
import { loadDependencySet } from "./source-integrity.mjs";

async function withTemporaryDirectory(callback) {
  const directory = mkdtempSync(join(tmpdir(), "ratspeak-source-archive-"));
  try {
    await callback(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function repository(directory, files, message = "fixture") {
  mkdirSync(directory, { recursive: true });
  if (!existsSync(join(directory, ".git"))) {
    git(directory, "init", "--quiet");
    git(directory, "config", "user.name", "Source archive fixture");
    git(directory, "config", "user.email", "source-archive@ratspeak.invalid");
  }
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(directory, name, ".."), { recursive: true });
    writeFileSync(join(directory, name), content);
    if (name.endsWith(".sh")) chmodSync(join(directory, name), 0o755);
  }
  git(directory, "add", ".");
  git(directory, "commit", "--quiet", "-m", message);
  return git(directory, "rev-parse", "HEAD");
}

// cargo vendor needs crates.io; the stub records its arguments and vendors one crate.
function cargoStub(directory) {
  const path = join(directory, "cargo-stub.sh");
  writeFileSync(path, `#!/bin/sh
printf '%s\\n' "$@" > "${join(directory, "cargo-args.txt")}"
mkdir -p vendor/fixture-1.0.0
printf '[package]\\nname = "fixture"\\nversion = "1.0.0"\\n' > vendor/fixture-1.0.0/Cargo.toml
printf '[source.crates-io]\\nreplace-with = "vendored-sources"\\n\\n[source.vendored-sources]\\ndirectory = "vendor"\\n'
`);
  chmodSync(path, 0o755);
  return path;
}

const deepPath = `${"nested-directory/".repeat(8)}long-file-name.txt`;

function fixture(directory) {
  const set = structuredClone(loadDependencySet());
  for (const component of set.components) {
    const source = join(directory, component.name);
    const section = component.id === "lrgp" ? "package" : "workspace.package";
    component.commit = repository(source, {
      "Cargo.toml": `[${section}]\nversion = "${component.version}"\n`,
      "api.txt": "pinned API\n",
      "run.sh": "#!/bin/sh\n",
      [deepPath]: "deep\n",
    });
    repository(source, { "api.txt": "later API\n" }, "later work");
  }
  const productRoot = join(directory, product.directory);
  repository(productRoot, {
    "release/dependency-set.json": `${JSON.stringify(set, null, 2)}\n`,
    "VERSION": `${set.product.displayVersion}\n`,
  });
  return { set, productRoot, cargo: cargoStub(directory), output: join(directory, "out") };
}

function extract(archive, directory) {
  mkdirSync(directory);
  execFileSync("tar", ["-xzf", archive, "-C", directory]);
  return join(directory, readdirSync(directory)[0]);
}

test("archives the product and each sibling at its pinned commit with vendored crates", async () => {
  await withTemporaryDirectory(async (directory) => {
    const { set, productRoot, cargo, output } = fixture(directory);
    writeFileSync(join(productRoot, "VERSION"), "uncommitted\n");
    const result = await buildSourceArchive({ output, productRoot, cargo });
    const stem = `${product.assetPrefix}-v${set.product.displayVersion}-source`;
    assert.equal(result.archive, join(output, `${stem}.tar.gz`));
    assert.equal(result.commit, git(productRoot, "rev-parse", "HEAD"));
    assert.match(result.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(readdirSync(output), [`${stem}.tar.gz`]);

    const root = extract(result.archive, join(directory, "extracted"));
    assert.equal(root, join(directory, "extracted", stem));
    assert.deepEqual(
      readdirSync(root).sort(),
      [".cargo", "dependency-set.json", product.directory, ...set.components.map((c) => c.name), "vendor"].sort(),
    );
    assert.equal(readFileSync(join(root, product.directory, "VERSION"), "utf8"), `${set.product.displayVersion}\n`);
    assert.equal(
      readFileSync(join(root, "dependency-set.json"), "utf8"),
      readFileSync(join(productRoot, "release/dependency-set.json"), "utf8"),
    );
    for (const component of set.components) {
      assert.equal(readFileSync(join(root, component.name, "api.txt"), "utf8"), "pinned API\n");
      assert.equal(readFileSync(join(root, component.name, deepPath), "utf8"), "deep\n");
      assert.equal(existsSync(join(root, component.name, ".git")), false);
    }
    assert.match(readFileSync(join(root, ".cargo/config.toml"), "utf8"), /directory = "vendor"/);
    assert.ok(existsSync(join(root, "vendor/fixture-1.0.0/Cargo.toml")));
    const args = readFileSync(join(directory, "cargo-args.txt"), "utf8").trim().split("\n");
    assert.deepEqual(args.slice(0, 5), ["vendor", "--locked", "--versioned-dirs", "--manifest-path", product.manifests[0]]);
    for (const manifest of product.manifests.slice(1)) assert.ok(args.includes(manifest));

    const listing = execFileSync("tar", ["-tvzf", result.archive], { encoding: "utf8" });
    assert.match(listing, /^-rwxr-xr-x\s.*\/run\.sh$/m);
    // bsdtar lists "mode links uid gid", GNU tar "mode uid/gid".
    for (const line of listing.trim().split("\n")) assert.match(line, /^\S+\s+(?:\d+\s+0\s+0|0\/0)\s/, line);

    // The gzip header names Unix on every host, so macOS and Linux archives match.
    assert.deepEqual([...readFileSync(result.archive).subarray(0, 10)], [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3]);
    const again = await buildSourceArchive({ output: join(directory, "again"), productRoot, cargo });
    assert.equal(again.sha256, result.sha256);
    const labelled = await buildSourceArchive({ output: join(directory, "labelled"), label: "candidate-7", productRoot, cargo });
    assert.equal(labelled.archive, join(directory, "labelled", `${product.assetPrefix}-candidate-7-source.tar.gz`));
    await assert.rejects(buildSourceArchive({ output, label: "../escape", productRoot, cargo }), /invalid label/);
  });
});

test("a missing pin or a wrong sibling version leaves no archive", async () => {
  for (const defect of ["missing", "version"]) {
    await withTemporaryDirectory(async (directory) => {
      const { set, productRoot, cargo, output } = fixture(directory);
      if (defect === "missing") set.components[0].commit = "0".repeat(40);
      if (defect === "version") set.components[1].version = "9.9.9";
      repository(productRoot, { "release/dependency-set.json": JSON.stringify(set) }, "defect");
      await assert.rejects(buildSourceArchive({ output, productRoot, cargo }), /is missing|failed|is not 9\.9\.9/);
      assert.deepEqual(readdirSync(output), []);
    });
  }
});
