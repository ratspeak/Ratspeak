#!/usr/bin/env node
// The Windows installer's licence page for this repository's app: the Reticulum
// License, then NOTICE verbatim (it carries the LXST and bridge licences), then
// every third-party notice the app bundles, read from its Tauri resources so
// the page cannot drift from the app.
//
// Usage: node licence-text.mjs <app root> <out.txt>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Each bundled third-party text, by its installed path. `evidence` must appear in
// the file, so a name here can only describe the text it points at.
export const THIRD_PARTY = {
  "third-party/btleplug/LICENSE.md": {
    component: "btleplug",
    licence: "BSD-3-Clause",
    evidence: "BSD-3-Clause license",
  },
  "third-party/opus-rs-0.1.42-COPYING.txt": {
    component: "opus (opus-rs 0.1.42)",
    licence: "BSD-3-Clause",
    evidence: "Neither the name of Internet Society, IETF or IETF Trust",
  },
  "third-party/sqlcipher/LICENSE.txt": {
    component: "SQLCipher",
    licence: "BSD-3-Clause",
    evidence: "Copyright (c) 2025, ZETETIC LLC",
  },
  "third-party/ring/LICENSE.txt": {
    component: "ring, with untrusted",
    licence: "ISC AND Apache-2.0",
    evidence: "Copyright 2015-2025 Brian Smith",
  },
  "third-party/lxst-codec2/NOTICE": {
    component: "lxst-codec2 (modified codec2)",
    licence: "LGPL-2.1-only AND MIT (notice)",
    evidence: "LGPL-2.1-only AND MIT",
  },
  "third-party/lxst-codec2/licenses/LGPL-2.1.txt": {
    component: "lxst-codec2",
    licence: "GNU Lesser General Public License 2.1",
    evidence: "GNU LESSER GENERAL PUBLIC LICENSE",
  },
  "third-party/lxst-codec2/licenses/KISS-FFT-BSD-3-Clause.txt": {
    component: "KISS FFT (in lxst-codec2)",
    licence: "BSD-3-Clause",
    evidence: "Mark Borgerding",
  },
  "third-party/lxst-codec2/licenses/upstream-Cargo.toml": {
    component: "lxst-codec2 (upstream manifest)",
    licence: "upstream licence declaration",
    evidence: "license",
  },
  "third-party/lxst-codec2/licenses/upstream-README.md": {
    component: "lxst-codec2 (upstream README)",
    licence: "upstream licence statement",
    evidence: "codec2",
  },
  "third-party/fonts/Outfit.LICENSE.txt": {
    component: "Outfit",
    licence: "SIL Open Font License 1.1",
    evidence: "Outfit Project Authors",
  },
  "third-party/fonts/JetBrainsMono.LICENSE.txt": {
    component: "JetBrains Mono",
    licence: "SIL Open Font License 1.1",
    evidence: "JetBrains Mono Project Authors",
  },
  "third-party/jsQR/LICENSE.txt": {
    component: "jsQR",
    licence: "Apache License 2.0",
    evidence: "Apache License",
  },
};

export function buildLicenceText(appRoot) {
  const licence = readFileSync(join(appRoot, "LICENSE"), "utf8").trimEnd();
  const notice = readFileSync(join(appRoot, "NOTICE"), "utf8").trimEnd();
  const config = JSON.parse(readFileSync(join(appRoot, "src-tauri", "tauri.conf.json"), "utf8"));
  const product = config.productName;
  const resources = config.bundle?.resources ?? {};
  const rows = [];
  for (const [source, installed] of Object.entries(resources)) {
    if (!installed.startsWith("third-party/")) continue;
    const entry = THIRD_PARTY[installed];
    if (!entry) {
      throw new Error(`${product} bundles ${installed}, which the licence page does not list`);
    }
    const text = readFileSync(join(appRoot, "src-tauri", source), "utf8");
    if (!text.toLowerCase().includes(entry.evidence.toLowerCase())) {
      throw new Error(`${installed} does not read as ${entry.licence}`);
    }
    rows.push(
      `- ${entry.component}: ${entry.licence}\n  %LOCALAPPDATA%\\${product}\\${installed.replaceAll("/", "\\")}`,
    );
  }
  return [
    licence,
    "",
    "",
    notice,
    "",
    "",
    "Third-party components",
    "",
    `${product} includes these components. The full text of each licence is installed with it:`,
    "",
    ...rows,
    "",
  ].join("\n");
}

// Tauri reads bundle.licenseFile as UTF-8 and adds its own BOM; CRLF for the RichEdit page.
export function encodeForInstaller(text) {
  return Buffer.from(text.replace(/\r?\n/g, "\r\n"), "utf8");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [appRoot, out] = process.argv.slice(2);
  if (!appRoot || !out) {
    console.error("usage: licence-text.mjs <app root> <out.txt>");
    process.exit(2);
  }
  writeFileSync(out, encodeForInstaller(buildLicenceText(appRoot)));
  console.log(out);
}
