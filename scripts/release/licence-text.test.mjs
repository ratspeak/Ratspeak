import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { THIRD_PARTY, buildLicenceText, encodeForInstaller } from "./licence-text.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const config = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));

test("the licence page carries the Reticulum License, NOTICE verbatim, then every bundled notice", () => {
  const page = buildLicenceText(root);
  const licence = readFileSync(join(root, "LICENSE"), "utf8").trimEnd();
  const notice = readFileSync(join(root, "NOTICE"), "utf8").trimEnd();
  assert.ok(page.startsWith(licence), "the Reticulum License comes first");
  const noticeAt = page.indexOf(notice);
  const thirdPartyAt = page.indexOf("Third-party components");
  assert.ok(noticeAt > licence.length, "NOTICE follows the licence, verbatim");
  assert.ok(thirdPartyAt > noticeAt, "third-party components come last");
  for (const line of ["LXST Copyright 2026 Mark Qvist.", "PolyForm"]) {
    assert.ok(page.includes(line), `missing: ${line}`);
  }
  const bundled = Object.values(config.bundle.resources).filter((path) => path.startsWith("third-party/"));
  assert.ok(bundled.length > 0);
  for (const installed of bundled) {
    const { component, licence: name } = THIRD_PARTY[installed];
    assert.ok(page.includes(`- ${component}: ${name}`), `missing ${installed}`);
    assert.ok(page.includes(`%LOCALAPPDATA%\\${config.productName}\\${installed.replaceAll("/", "\\")}`),
      `missing path of ${installed}`);
  }
});

test("a notice the app bundles but the page does not name fails the build", () => {
  const fake = mkdtempSync(join(tmpdir(), "licence-text-"));
  mkdirSync(join(fake, "src-tauri"), { recursive: true });
  writeFileSync(join(fake, "LICENSE"), "licence\n");
  writeFileSync(join(fake, "NOTICE"), "notice\n");
  writeFileSync(join(fake, "src-tauri", "tauri.conf.json"), JSON.stringify({
    productName: "Example",
    bundle: { resources: { "../third_party/new/LICENSE": "third-party/new/LICENSE" } },
  }));
  assert.throws(() => buildLicenceText(fake), /does not list/);
});

test("the page is UTF-8 without a BOM, with CRLF breaks", () => {
  const bytes = encodeForInstaller("a\nb ©");
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "Tauri adds the BOM");
  assert.equal(bytes.toString("utf8"), "a\r\nb ©");
});

test("this app's page survives Tauri's BOM and holds no NUL", () => {
  const bytes = encodeForInstaller(buildLicenceText(root));
  assert.equal(bytes.indexOf(0), -1, "a NUL ends the licence page");
  const tauri = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(tauri.subarray(3));
  assert.ok(text.startsWith("Reticulum License"), text.slice(0, 40));
});
