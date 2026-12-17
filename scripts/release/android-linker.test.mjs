import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("the actual build script emits 16 KiB flags only for Android 64-bit targets", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ratspeak-android-linker-"));
  try {
    // Compile the real build script as Cargo does, with only the unrelated
    // Tauri build dependency stubbed, and run its tests.
    const source = path.join(root, "src-tauri/build.rs");
    mkdirSync(path.join(directory, "tauri-build"));
    writeFileSync(
      path.join(directory, "tauri-build/Cargo.toml"),
      '[package]\nname = "tauri-build"\nversion = "2.0.0"\nedition = "2024"\n\n[lib]\npath = "lib.rs"\n',
    );
    writeFileSync(path.join(directory, "tauri-build/lib.rs"), "pub fn build() {}\n");
    writeFileSync(
      path.join(directory, "Cargo.toml"),
      '[package]\nname = "build-script"\nversion = "0.0.0"\nedition = "2024"\n\n[lib]\npath = "lib.rs"\n\n' +
        '[dependencies]\ntauri-build = { path = "tauri-build" }\n\n[workspace]\n',
    );
    writeFileSync(
      path.join(directory, "lib.rs"),
      `#![allow(dead_code)]\n#[path = ${JSON.stringify(source)}]\nmod build_script;\n`,
    );
    const result = spawnSync(
      "cargo",
      ["test", "--quiet", "--manifest-path", path.join(directory, "Cargo.toml")],
      { encoding: "utf8", timeout: 300_000, maxBuffer: 8 * 1024 * 1024 },
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /4 passed; 0 failed/);

    const build = readFileSync(source, "utf8");
    assert.match(build, /fn main\(\) \{[^}]*\n    configure_android_page_size\(\);/);
    assert.match(build, /env::var\("CARGO_CFG_TARGET_OS"\)/);
    assert.match(build, /env::var\("CARGO_CFG_TARGET_POINTER_WIDTH"\)/);
    assert.match(build, /for argument in android_page_size_link_args\(&target_os, &pointer_width\) \{\s*println!\("cargo:rustc-link-arg=\{argument\}"\);/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
