# Rust API

`ratspeak-messenger` is the messenger's core: typed messaging over the
Ratspeak Core host, attachment streaming and channel share links. The
Ratspeak app is a Tauri shell over it, and a command line, another program or a
test can drive messaging through the same crate.

It reaches the host only through `ratspeak_api`, the typed command contract
that Ratspeak Core keeps and checks against the host at compile time, so
the messenger's API cannot drift from what the host serves.

The crate is `provisional`: additions are routine, removals need a reviewed
change of the compatibility floor.

## Compatibility checks

- `stability.json` records the package, its tier, the compatibility floor and
  the snapshot hash; and
- `snapshots/` records the all-feature Apple ARM64 public API plus the
  manifest, feature, dependency and target contract.

```sh
python3 tools/check-api-baseline.py
python3 tools/check-api-manifest.py
python3 tools/check-api-compatibility.py
```

After reviewing an API change, run `python3 tools/check-api-baseline.py
--update` and commit the source and snapshot changes together.
