# Packaging an exact Ratspeak release

Ratspeak builds from six repositories side by side: Ratspeak, Ratspeak Core
(`ratspeak-core`, whose app and host every installer carries), and the four
protocol siblings rsReticulum, rsLXMF, rsLXST, and lrgp-rs. The
`release/dependency-set.json` committed at the **product release tag** (`v2.0.0`)
names the exact commit of every other repository. Those repositories carry no
release tags for Ratspeak; the commits in that file are their only identity.

| Manifest field | Packaging meaning |
| --- | --- |
| `components[].commit` | Exact, lowercase, 40-character Git commit to fetch. |
| `components[].version` | Cargo package version metadata; it is **not** a source revision or a tag selector. |
| `components[].repository` and `path` | Reviewed upstream repository and required sibling location. |
| `toolchains` | Toolchain versions used to qualify the release. |

A component's package version can match one of its own standalone tags while the
release needs a later commit with newer APIs. Never choose a component's latest
tag, branch tip, or nearest commit by date: use the pinned commit.

## The source archive

Every GitHub release carries one source archive and its pin file next to the
installers, with their hashes in `checksums-source.txt`:

- `Ratspeak-v2.0.0-source.tar.gz`
- `Ratspeak-v2.0.0-dependency-set.json`

The archive holds everything a build needs, without Git or network access:

```text
Ratspeak-v2.0.0-source/
  .cargo/config.toml      source replacement: crates.io comes from vendor/
  dependency-set.json     the pin file the archive was made from
  Ratspeak/               the product at the release tag
  ratspeak-core/          each component at its pinned commit
  rsReticulum/
  rsLXMF/
  rsLXST/
  lrgp-rs/
  vendor/                 cargo vendor output for every workspace below
```

`vendor/` covers every Cargo workspace a release builds, each with its own
committed lockfile: Ratspeak's `src-tauri` (the app), `crates/ratspeak-messenger`,
and `android/alerts`; Ratspeak Core's root (`ratspeakd`, `ratspeakctl`), its
`src-tauri`, and `crates/ratspeak-shell`. Entries are sorted and owned by 0:0 with
fixed modes and one timestamp (the product commit's), so the same inputs give the
same bytes.

To build:

```sh
sha256sum --strict -c checksums-source.txt
tar -xzf Ratspeak-v2.0.0-source.tar.gz
cd Ratspeak-v2.0.0-source/Ratspeak/src-tauri
cargo tauri build -- --locked
```

Build each part from its own workspace with `--locked`; do not substitute one
lockfile for another or regenerate them while packaging. Platform prerequisites are
in the [build guide](https://docs.ratspeak.org/docs/reference/building-from-source).
The archive establishes the release's sources; it does not replace platform
libraries, a platform build, device tests, or distribution packaging checks.

The release workflow makes the archive with
`node scripts/release/build-source-archive.mjs --output DIR [--ref REF] [--label vX.Y.Z]`,
from the product at `REF` and checkouts beside it at their pinned commits
(`git archive` of each; the script refuses a missing commit or a version that does
not match the pin file). `cargo vendor` downloads the locked crates.

## Reconstructing Git checkouts

To work from Git instead, the Node.js helper fetches an annotated Ratspeak release
tag, reads its dependency set, and fetches each component by its pinned commit:

```sh
node scripts/release/checkout-release-source.mjs \
  --tag v2.0.0 --destination ../ratspeak-v2.0.0-source --plan

node scripts/release/checkout-release-source.mjs \
  --tag v2.0.0 --destination ../ratspeak-v2.0.0-source
```

The destination's parent directory must already exist; the layout matches the
archive without `vendor/`. The JSON result names each pin `fetchCommit`. Plan mode
fetches only the product release and predecessor tags, reports the pins, and
leaves the destination unchanged; `componentCommitsVerified` stays `false` until a
full checkout. Use `--checkout /path/to/Ratspeak` instead of `--tag` to start from
a clean product checkout at its exact release tag, and `--local-sources DIR` to
fetch from local repositories named as above. These checks establish consistency,
not a signature or a mirror's provenance.

The helper never builds, resets, cleans, or pushes. Existing destination checkouts
are reused only when their commits and worktrees already match; modified,
untracked, or ignored files, unrelated entries, wrong revisions, and symlinked
targets are refused. The product keeps its full history for the product-surface
ancestry checks; component fetches are shallow. In the completed tree,
`node Ratspeak/scripts/release/source-integrity.mjs verify-local` checks the
components against the pins.

## Nix packaging

Either fetch the source archive with its published hash and build offline from
it, or keep the product source immutable and derive each component fetch from the
pin file's `commit`, each with its Nix fixed-output hash:

```nix
let
  # ratspeakSrc is the already pinned source for the selected Ratspeak release.
  dependencySet = builtins.fromJSON
    (builtins.readFile "${ratspeakSrc}/release/dependency-set.json");
  componentSources = builtins.listToAttrs (map (component: {
    name = component.id;
    value = fetchgit {
      url = component.repository;
      rev = component.commit;
      hash = componentHashes.${component.id};
    };
  }) dependencySet.components);
in
  # Assemble the sibling layout above and build from Ratspeak/src-tauri
  # (cargoLock.lockFile = "${ratspeakSrc}/src-tauri/Cargo.lock").
  ...
```

An updater reads the pin file of each new release and updates the commits and
their hashes together. Do not derive `rev = "v${component.version}"` or select
revisions by date. GitHub's automatic source archive contains only Ratspeak; use
the release's source archive or the five component fetches.
