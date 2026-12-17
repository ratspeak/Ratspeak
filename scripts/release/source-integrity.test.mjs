import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  componentCargoRequirement,
  generateBom,
  githubOutputs,
  loadDependencySet,
  releaseNotesFromChangelog,
  validateDependencySet,
  verifyImmutableActions,
  verifyLocalComponents,
  verifyNetworkSiblingPins,
  verifyProductSurfaces,
  verifyPublishedComponents,
  verifyReleaseRef,
  withTemporaryDirectory,
} from "./source-integrity.mjs";

test("published notes retain the current release's headings and complete wording", () => {
  const body = "### Fixed and improved\n\n- Fixed a transfer error.\n  Preserved a useful continuation.\n\n### Known issue\n\n- A receiver limitation remains.";
  const changelog = `# Changelog\n\n## [Unreleased]\n\n## [1.0.33] - 2026-09-24\n\n${body}\n\n## [1.0.32]\n\n- Historical copy.\n`;
  assert.equal(releaseNotesFromChangelog(changelog, "1.0.33"), `## v1.0.33\n\n${body}\n`);
  assert.throws(() => releaseNotesFromChangelog(changelog, "1.0.34"), /missing/);
});

test("published notes may open with one plain paragraph", () => {
  const body = "Read this first.\n\n### Added\n\n- A feature.";
  assert.equal(releaseNotesFromChangelog(`## [2.0.0]\n\n${body}\n`, "2.0.0"), `## v2.0.0\n\n${body}\n`);
  for (const lead of ["- A list item.", "One.\n\nTwo.", "#### A heading"]) {
    assert.throws(() => releaseNotesFromChangelog(`## [2.0.0]\n\n${lead}\n\n### Added\n\n- A feature.\n`, "2.0.0"));
  }
});

test("published notes reject flat lists and drift from the documented section order", () => {
  for (const body of [
    "- A flat list.",
    "### Fixed\n\n- Wrong heading.",
    "### Known issue\n\n- A limitation.\n\n### Added\n\n- A feature.",
    "### Added\n\n- A feature.\n\n### Added\n\n- A duplicate section.",
    "### Known issue\n\n- One.\n\n### Known issues\n\n- Two.",
  ]) {
    assert.throws(() => releaseNotesFromChangelog(`## [1.0.33]\n\n${body}\n`, "1.0.33"));
  }
});

test("core compatibility is restricted to the reviewed patch line", () => {
  assert.equal(componentCargoRequirement({ id: "rsreticulum", version: "1.3.0" }), "~1.3.0");
  assert.equal(componentCargoRequirement({ id: "rsreticulum", version: "1.4.0" }), "~1.4.0");
  assert.equal(componentCargoRequirement({ id: "rslxmf", version: "1.4.0" }), "~1.4.0");
  assert.equal(componentCargoRequirement({ id: "rslxst", version: "0.3.0" }), "0.3.0");
});

test("dependency-set schema rejects source and platform identity drift", () => {
  const set = loadDependencySet();
  const invalidCommit = structuredClone(set);
  invalidCommit.components[0].commit = "main";
  assert.throws(() => validateDependencySet(invalidCommit), /40-character commit SHA/);

  const splitBuildSequence = structuredClone(set);
  splitBuildSequence.product.platformBuilds.iosBundleVersion = String(
    splitBuildSequence.product.platformBuilds.androidVersionCode + 1,
  );
  assert.throws(
    () => validateDependencySet(splitBuildSequence),
    /share one monotonic build sequence/,
  );

  const mismatchedDisplay = structuredClone(set);
  mismatchedDisplay.product.displayVersion = "1.0.260a";
  assert.throws(() => validateDependencySet(mismatchedDisplay), /exact marketingVersion/);

  const stablePromotion = structuredClone(set);
  stablePromotion.product.predecessor.displayVersion = `${stablePromotion.product.marketingVersion}a`;
  stablePromotion.product.predecessor.tag = `v${stablePromotion.product.marketingVersion}a`;
  stablePromotion.product.displayVersion = stablePromotion.product.marketingVersion;
  assert.doesNotThrow(() => validateDependencySet(stablePromotion));

  const letteredDisplay = structuredClone(set);
  letteredDisplay.product.displayVersion = `${letteredDisplay.product.marketingVersion}a`;
  assert.doesNotThrow(() => validateDependencySet(letteredDisplay));

  const reusedBuild = structuredClone(set);
  reusedBuild.product.platformBuilds.androidVersionCode = 1000040;
  reusedBuild.product.platformBuilds.iosBundleVersion = "1000040";
  assert.throws(() => validateDependencySet(reusedBuild), /must exceed the recorded predecessor/);

  const remappedRepository = structuredClone(set);
  remappedRepository.components[0].repository = "https://example.invalid/rsReticulum.git";
  assert.throws(() => validateDependencySet(remappedRepository), /reviewed mapping/);

  const unsupportedAndroidAbi = structuredClone(set);
  unsupportedAndroidAbi.product.androidArtifactTargets.push("i686");
  assert.throws(() => validateDependencySet(unsupportedAndroidAbi), /i686 is unsupported/);

  const futureRelease = structuredClone(set);
  futureRelease.product.displayVersion = "1.0.29";
  futureRelease.product.marketingVersion = "1.0.29";
  futureRelease.product.predecessor = {
    displayVersion: "1.0.28",
    tag: "v1.0.28",
    commit: "aaa7f176f0de62b497aea503cdff8022ea515218",
    androidVersionCode: 1000043,
    iosBundleVersion: "1000043",
  };
  assert.doesNotThrow(() => validateDependencySet(futureRelease));
  // A component is its exact commit; the retired integration-tag alias is refused.
  futureRelease.components[0].integrationTag = "ratspeak-v1.0.29";
  assert.throws(
    () => validateDependencySet(futureRelease),
    /unexpected component field integrationTag/,
  );
});

test("the messenger pins Ratspeak Core by commit on the same sibling commits", () => {
  const set = loadDependencySet();
  const network = set.components.find((component) => component.id === "ratspeak-core");
  assert.equal("integrationTag" in network, false);

  const retagged = structuredClone(set);
  retagged.components.find((component) => component.id === "ratspeak-core").integrationTag = `v${network.version}`;
  assert.throws(() => validateDependencySet(retagged), /unexpected component field integrationTag/);

  const missing = structuredClone(set);
  missing.components = missing.components.filter((component) => component.id !== "ratspeak-core");
  assert.throws(() => validateDependencySet(missing), /each unique required id/);

  const networkSet = { components: set.components.filter((component) => component.id !== "ratspeak-core") };
  assert.doesNotThrow(() => verifyNetworkSiblingPins(set, networkSet));
  const drifted = structuredClone(networkSet);
  drifted.components.find((component) => component.id === "rslxmf").commit = "0".repeat(40);
  assert.throws(() => verifyNetworkSiblingPins(set, drifted), /rsLXMF pin in Ratspeak Core/);

  assert.match(githubOutputs(set), new RegExp(`^ratspeak_core_ref=${network.commit}$`, "m"));
  assert.match(githubOutputs(set), new RegExp(`^ratspeak_core_version=${network.version}$`, "m"));
});

test("immutable-action guard scans named and anonymous workflow steps", () => {
  const sha = "fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09";
  assert.doesNotThrow(() =>
    verifyImmutableActions("valid.yml", `steps:\n  - uses: actions/checkout@${sha}\n  - name: Local\n    uses: ./actions/local\n`),
  );
  assert.throws(
    () => verifyImmutableActions("mutable.yml", "steps:\n  - uses: actions/checkout@v5\n"),
    /full immutable commit SHA/,
  );
  assert.throws(
    () => verifyImmutableActions("named.yml", "steps:\n  - name: Mutable\n    uses: actions/checkout@v5\n"),
    /full immutable commit SHA/,
  );
});

test("dependency set aligns product and exact local component sources", () => {
  const set = loadDependencySet();
  verifyProductSurfaces(set);
  verifyLocalComponents(set);
});

test("GitHub outputs contain exact commits", () => {
  const set = loadDependencySet();
  const output = githubOutputs(set);
  for (const component of set.components) {
    assert.match(output, new RegExp(`^${component.id.replaceAll("-", "_")}_ref=${component.commit}$`, "m"));
  }
  assert.match(output, /^rust_toolchain=\d+\.\d+\.\d+$/m);
  assert.match(output, /^node_version=\d+\.\d+\.\d+$/m);
  assert.match(output, /^tauri_cli=\d+\.\d+\.\d+$/m);
});

test("publishing requires the exact annotated display-version tag", () => {
  const set = loadDependencySet();
  assert.throws(() => verifyReleaseRef(set, "main"), /Ratspeak release ref/);
  assert.throws(() => verifyReleaseRef(set, "v0.0.0"), /Ratspeak release ref/);
});

test("a release requires each sibling pin to be its annotated v<version> tag", () => {
  withTemporaryDirectory((directory) => {
    const run = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();
    run("init", "-q");
    run("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "one");
    const tagged = run("rev-parse", "HEAD");
    run("-c", "user.name=t", "-c", "user.email=t@example.com", "tag", "-a", "v1.2.3", "-m", "v1.2.3");
    run("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "two");
    const untagged = run("rev-parse", "HEAD");
    run("tag", "v1.2.4");
    const set = (commit, version, id = "rsreticulum") => ({
      components: [{ id, name: "rsReticulum", path: directory, commit, version }],
    });
    verifyPublishedComponents(set(tagged, "1.2.3"));
    assert.throws(() => verifyPublishedComponents(set(untagged, "1.2.3")), /is not its v1\.2\.3 release/);
    assert.throws(() => verifyPublishedComponents(set(untagged, "1.2.4")), /must be an annotated tag/);
    assert.throws(() => verifyPublishedComponents(set(tagged, "9.9.9")), /v9\.9\.9 is not published/);
    // Ratspeak Core is tagged after qualification.
    verifyPublishedComponents(set(untagged, "9.9.9", "ratspeak-core"));
  });
});

test("source BOM is deterministic and records every lockfile hash", () => {
  const set = loadDependencySet();
  assert.throws(
    () => generateBom(set, "v0.0.0", { requireClean: false }),
    /Ratspeak release ref/,
  );
  const first = generateBom(set, null, { requireClean: false });
  const second = generateBom(set, null, { requireClean: false });
  assert.deepEqual(first, second);
  assert.ok(
    first.product.ref === null || first.product.ref === `v${set.product.displayVersion}`,
    `unexpected exact product tag ${first.product.ref}`,
  );
  assert.deepEqual(Object.keys(first.lockfiles), ["src-tauri/Cargo.lock", "crates/ratspeak-messenger/Cargo.lock", "android/alerts/Cargo.lock"]);
  for (const hash of Object.values(first.lockfiles)) assert.match(hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(first.product.androidArtifactTargets, ["aarch64", "armv7", "x86_64"]);
  assert.deepEqual(first.toolchains.declared, set.toolchains);
  assert.match(first.toolchains.observed.rustc, /^rustc \d+\.\d+\.\d+/);
  assert.match(first.toolchains.observed.cargo, /^cargo \d+\.\d+\.\d+/);
  assert.match(first.toolchains.observed.node, /^v\d+\.\d+\.\d+/);
  assert.ok(
    first.toolchains.observed.tauriCli === null ||
      /^tauri-cli \d+\.\d+\.\d+/.test(first.toolchains.observed.tauriCli),
    `unexpected observed Tauri CLI ${first.toolchains.observed.tauriCli}`,
  );

  withTemporaryDirectory((directory) => {
    const path = join(directory, "bom.json");
    const serialized = `${JSON.stringify(first, null, 2)}\n`;
    writeFileSync(path, serialized);
    assert.equal(readFileSync(path, "utf8"), serialized);
  });
});

test("final release artifact gate requires the exact complete checksummed source graph", () => {
  const set = loadDependencySet();
  const releaseTag = `v${set.product.displayVersion}`;
  const platformFiles = new Map([
    ["linux", [
      `Ratspeak-${releaseTag}-linux-amd64.deb`,
      `Ratspeak-${releaseTag}-linux-arm64.deb`,
      `Ratspeak-${releaseTag}-linux-x86_64.rpm`,
      `Ratspeak-${releaseTag}-linux-x86_64.AppImage`,
      `Ratspeak-${releaseTag}-linux-amd64-source-bom.json`,
      `Ratspeak-${releaseTag}-linux-arm64-source-bom.json`,
    ]],
    ["windows", [
      `Ratspeak-${releaseTag}-windows-x64-setup.exe`,
      `Ratspeak-${releaseTag}-windows-source-bom.json`,
    ]],
    ["macos", [
      `Ratspeak-${releaseTag}-macos-arm64.dmg`,
      `Ratspeak-${releaseTag}-macos-x64.dmg`,
      `Ratspeak-${releaseTag}-macos-source-bom.json`,
    ]],
    ["android", [
      `Ratspeak-${releaseTag}-android-arm64.apk`,
      `Ratspeak-${releaseTag}-android-armv7.apk`,
      `Ratspeak-${releaseTag}-android-x86_64.apk`,
      `Ratspeak-${releaseTag}-android-source-bom.json`,
    ]],
  ]);
  const bom = generateBom(set, null, { requireClean: false });
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

  withTemporaryDirectory((directory) => {
    const sourceFiles = [`Ratspeak-${releaseTag}-source.tar.gz`, `Ratspeak-${releaseTag}-dependency-set.json`];
    const dependencySetBytes = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../release/dependency-set.json"));
    const writeFixture = (bomRef, mutateBom = () => {}, pins = dependencySetBytes) => {
      const fixtureBom = structuredClone(bom);
      fixtureBom.product.ref = bomRef;
      mutateBom(fixtureBom);
      const bomBytes = `${JSON.stringify(fixtureBom, null, 2)}\n`;
      for (const [platform, files] of platformFiles) {
        const checksums = [];
        for (const name of files) {
          const bytes = name.endsWith("-source-bom.json") ? bomBytes : `fixture:${name}\n`;
          writeFileSync(join(directory, name), bytes);
          checksums.push(`${sha256(bytes)}  ${name}`);
        }
        writeFileSync(join(directory, `checksums-${platform}.txt`), `${checksums.join("\n")}\n`);
      }
      // Only the promoted release carries the source archive and its pin file.
      for (const name of [...sourceFiles, "checksums-source.txt"]) rmSync(join(directory, name), { force: true });
      if (bomRef !== null) {
        const checksums = sourceFiles.map((name) => {
          const bytes = name.endsWith(".json") ? pins : `fixture:${name}\n`;
          writeFileSync(join(directory, name), bytes);
          return `${sha256(bytes)}  ${name}`;
        });
        writeFileSync(join(directory, "checksums-source.txt"), `${checksums.join("\n")}\n`);
      }
    };

    const script = join(dirname(fileURLToPath(import.meta.url)), "verify-release-artifacts.mjs");
    writeFixture(null);
    assert.doesNotThrow(() =>
      execFileSync(process.execPath, [script, directory, releaseTag, "--qualification"], {
        stdio: "pipe",
      }),
    );
    assert.throws(
      () => execFileSync(process.execPath, [script, directory, releaseTag], { stdio: "pipe" }),
      /Command failed/,
    );

    writeFixture(releaseTag);
    assert.doesNotThrow(() =>
      execFileSync(process.execPath, [script, directory, releaseTag], { stdio: "pipe" }),
    );

    assert.throws(
      () => execFileSync(process.execPath, [script, directory, releaseTag, "--qualification"], { stdio: "pipe" }),
      /Command failed/,
    );

    writeFixture(releaseTag, () => {}, Buffer.from("{}\n"));
    assert.throws(
      () => execFileSync(process.execPath, [script, directory, releaseTag], { stdio: "pipe" }),
      /Command failed/,
    );

    writeFixture(releaseTag, (fixtureBom) => {
      fixtureBom.components[0].commit = "0".repeat(40);
    });
    assert.throws(
      () => execFileSync(process.execPath, [script, directory, releaseTag], { stdio: "pipe" }),
      /Command failed/,
    );

    writeFixture(releaseTag);
    const corrupted = `Ratspeak-${releaseTag}-android-arm64.apk`;
    writeFileSync(join(directory, corrupted), "corrupted\n");
    assert.throws(
      () => execFileSync(process.execPath, [script, directory, releaseTag], { stdio: "pipe" }),
      /Command failed/,
    );
  });
});

test("macOS notarization timeout preserves IDs and resumes without resubmitting", () => {
  const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
  const notarizer = join(scriptsDirectory, "notarize-macos-dmgs.sh");

  withTemporaryDirectory((directory) => {
    const binDirectory = join(directory, "bin");
    const stateDirectory = join(directory, "state");
    const invocationLog = join(directory, "xcrun.log");
    const arm64Dmg = join(directory, "Ratspeak-v1.0.28-macos-arm64.dmg");
    const x64Dmg = join(directory, "Ratspeak-v1.0.28-macos-x64.dmg");
    mkdirSync(binDirectory);
    writeFileSync(arm64Dmg, "signed arm64 fixture\n");
    writeFileSync(x64Dmg, "signed x64 fixture\n");

    const xcrun = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$MOCK_XCRUN_LOG"
if [[ "$1" == "notarytool" && "$2" == "submit" ]]; then
  if [[ "$3" == *arm64* ]]; then
    printf '{"id":"11111111-1111-1111-1111-111111111111"}\\n'
  else
    printf '{"id":"22222222-2222-2222-2222-222222222222"}\\n'
  fi
elif [[ "$1" == "notarytool" && "$2" == "wait" ]]; then
  if [[ "$MOCK_NOTARY_WAIT" == "timeout" ]]; then
    exit 1
  fi
  printf '{"status":"Accepted"}\\n'
elif [[ "$1" == "notarytool" && "$2" == "info" ]]; then
  printf '{"status":"In Progress"}\\n'
elif [[ "$1" == "notarytool" && "$2" == "log" ]]; then
  printf '{"status":"Accepted"}\\n' > "$4"
elif [[ "$1" != "stapler" ]]; then
  exit 2
fi
`;
    const plutil = `#!/usr/bin/env bash
set -euo pipefail
node -e 'const fs = require("fs"); const value = JSON.parse(fs.readFileSync(process.argv[2], "utf8"))[process.argv[1]]; if (!value) process.exit(1); process.stdout.write(String(value));' "$2" "$6"
`;
    const xcrunPath = join(binDirectory, "xcrun");
    const plutilPath = join(binDirectory, "plutil");
    writeFileSync(xcrunPath, xcrun);
    writeFileSync(plutilPath, plutil);
    chmodSync(xcrunPath, 0o755);
    chmodSync(plutilPath, 0o755);

    const environment = {
      ...process.env,
      APPLE_ID: "release@example.invalid",
      APPLE_PASSWORD: "fixture-password",
      APPLE_TEAM_ID: "FIXTURETEAM",
      MOCK_NOTARY_WAIT: "timeout",
      MOCK_XCRUN_LOG: invocationLog,
      NOTARY_WAIT_TIMEOUT: "1s",
      PATH: `${binDirectory}:${process.env.PATH}`,
    };
    assert.throws(() =>
      execFileSync("bash", [notarizer, "submit", stateDirectory, arm64Dmg, x64Dmg], {
        env: environment,
        stdio: "pipe",
      }),
    );

    const submissions = readFileSync(join(stateDirectory, "submissions.tsv"), "utf8")
      .trimEnd()
      .split("\n");
    assert.deepEqual(submissions, [
      "Ratspeak-v1.0.28-macos-arm64.dmg\t11111111-1111-1111-1111-111111111111",
      "Ratspeak-v1.0.28-macos-x64.dmg\t22222222-2222-2222-2222-222222222222",
    ]);
    assert.equal(
      readFileSync(invocationLog, "utf8").split("\n").filter((line) => line.startsWith("notarytool submit ")).length,
      2,
    );

    writeFileSync(invocationLog, "");
    execFileSync("bash", [notarizer, "resume", stateDirectory, arm64Dmg, x64Dmg], {
      env: { ...environment, MOCK_NOTARY_WAIT: "accepted" },
      stdio: "pipe",
    });
    const resumedInvocations = readFileSync(invocationLog, "utf8");
    assert.doesNotMatch(resumedInvocations, /^notarytool submit /m);
    assert.equal(
      resumedInvocations.split("\n").filter((line) => line.startsWith("notarytool wait ")).length,
      2,
    );
    assert.equal(
      resumedInvocations.split("\n").filter((line) => line.startsWith("stapler ")).length,
      4,
    );
  });
});

test("macOS notarization signs in with a notarytool keychain profile instead of an Apple ID", () => {
  const notarizer = join(dirname(fileURLToPath(import.meta.url)), "notarize-macos-dmgs.sh");

  withTemporaryDirectory((directory) => {
    const binDirectory = join(directory, "bin");
    const invocationLog = join(directory, "xcrun.log");
    const dmg = join(directory, "Ratspeak-v1.1.0-macos-arm64.dmg");
    mkdirSync(binDirectory);
    writeFileSync(dmg, "signed fixture\n");
    const xcrun = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$MOCK_XCRUN_LOG"
case "$1 $2" in
  "notarytool submit") printf '{"id":"33333333-3333-3333-3333-333333333333"}\\n' ;;
  "notarytool wait") printf '{"status":"Accepted"}\\n' ;;
  "notarytool log") printf '{"status":"Accepted"}\\n' > "$4" ;;
  stapler*) ;;
  *) exit 2 ;;
esac
`;
    const plutil = `#!/usr/bin/env bash
set -euo pipefail
node -e 'const fs = require("fs"); const value = JSON.parse(fs.readFileSync(process.argv[2], "utf8"))[process.argv[1]]; if (!value) process.exit(1); process.stdout.write(String(value));' "$2" "$6"
`;
    for (const [name, body] of [["xcrun", xcrun], ["plutil", plutil]]) {
      writeFileSync(join(binDirectory, name), body);
      chmodSync(join(binDirectory, name), 0o755);
    }
    const environment = {
      ...process.env,
      MOCK_XCRUN_LOG: invocationLog,
      PATH: `${binDirectory}:${process.env.PATH}`,
    };
    for (const name of ["APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID", "NOTARY_KEYCHAIN_PROFILE"]) {
      delete environment[name];
    }

    assert.throws(
      () =>
        execFileSync("bash", [notarizer, "submit", join(directory, "unauthenticated"), dmg], {
          env: environment,
          stdio: "pipe",
        }),
      /NOTARY_KEYCHAIN_PROFILE/,
    );

    execFileSync("bash", [notarizer, "submit", join(directory, "state"), dmg], {
      env: { ...environment, NOTARY_KEYCHAIN_PROFILE: "ratspeak-notary" },
      stdio: "pipe",
    });
    const calls = readFileSync(invocationLog, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("notarytool "));
    assert.deepEqual(
      calls.map((line) => line.split(" ").slice(0, 2).join(" ")),
      ["notarytool submit", "notarytool wait", "notarytool log"],
    );
    for (const call of calls) {
      assert.match(call, /--keychain-profile ratspeak-notary/);
      assert.doesNotMatch(call, /--apple-id|--password|--team-id/);
    }
  });
});
