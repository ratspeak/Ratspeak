#!/usr/bin/env python3
"""Copies the bundle resources src-tauri/tauri.conf.json lists, with one
platform's overrides merged as Tauri merges them (RFC 7396), into a folder:
what the Tauri CLI does for builds that bypass it (the iOS Xcode build).

    stage-bundle-resources.py <repo> <platform> <dest>
    stage-bundle-resources.py <repo> <platform> --list
"""
import json
import shutil
import sys
from pathlib import Path


def merge(base, patch):
    if not isinstance(patch, dict):
        return patch
    out = dict(base) if isinstance(base, dict) else {}
    for key, value in patch.items():
        if value is None:
            out.pop(key, None)
        else:
            out[key] = merge(out.get(key), value)
    return out


def main(argv):
    if len(argv) != 4:
        sys.exit("\n".join(line.strip() for line in __doc__.strip().splitlines()[-2:]))
    repo, platform, dest = Path(argv[1]), argv[2], argv[3]
    src_tauri = repo / "src-tauri"
    config = json.loads((src_tauri / "tauri.conf.json").read_text())
    override = src_tauri / f"tauri.{platform}.conf.json"
    if override.is_file():
        config = merge(config, json.loads(override.read_text()))
    resources = (config.get("bundle") or {}).get("resources") or {}
    if not isinstance(resources, dict):
        sys.exit("bundle.resources must map each source to its bundled path")
    if dest == "--list":
        print("\n".join(sorted(resources.values())))
        return
    dest = Path(dest)
    # The folder holds only these, so a removed notice never lingers.
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for source, target in resources.items():
        path = src_tauri / source
        if not path.is_file():
            sys.exit(f"missing bundle resource: {source}")
        out = dest / target
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, out)


if __name__ == "__main__":
    main(sys.argv)
