<div align="center">

<img src="src-tauri/icons/128x128.png" width="88" height="88" alt="Ratspeak logo">

# Ratspeak

Ratspeak is a native desktop and mobile client for end-to-end encrypted direct conversations over Reticulum. It includes file/image sharing, experimental voice calls and voice messages, shared Channels, offline inbox support, and turn-based games. The network itself runs in [Ratspeak Core](https://github.com/ratspeak/ratspeak-core), its companion app, which adds local Wi-Fi, Bluetooth, and LoRa radios.

[Get Ratspeak for iPhone and iPad](https://ratspeak.org/download.html)

[Docs](https://docs.ratspeak.org/) |
[Build from source](https://docs.ratspeak.org/docs/reference/building-from-source) |
[rsReticulum](https://github.com/ratspeak/rsReticulum) |
[rsLXMF](https://github.com/ratspeak/rsLXMF) |
[rsLXST](https://github.com/ratspeak/rsLXST)


[![License: Reticulum License](https://img.shields.io/badge/license-Reticulum%20License-blue.svg)](LICENSE)
[![Rust 1.90+](https://img.shields.io/badge/rust-1.90%2B-orange.svg)](https://www.rust-lang.org)
[![Status](https://img.shields.io/badge/status-beta-green.svg)](#current-state)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/ratspeak-banner-dark.png">
  <img src="docs/readme/ratspeak-banner-light.png" width="100%" alt="Ratspeak on a laptop and an iPhone: Sam’s network over the internet, Wi-Fi, Bluetooth, and LoRa, and Alice’s conversation with him on her phone.">
</picture>

</div>

## What It Is

Ratspeak is for private messaging when the normal internet is unavailable,
untrusted, or not the path you want to depend on. When your cell tower is down, when natural disaster hits, or when you just want an alternative. When you know the current system is broken.

It runs on [rsReticulum](https://github.com/ratspeak/rsReticulum) and
[rsLXMF](https://github.com/ratspeak/rsLXMF), Rust ports of
[Reticulum](https://github.com/markqvist/Reticulum) and
[LXMF](https://github.com/markqvist/LXMF). It works over the internet on its
own, and with Ratspeak Core over local Wi-Fi, Bluetooth, and LoRa radios.

There is no account, no central server, and no personal information. Your
identity is a key created on your device.

## Current State

Ratspeak is in beta. That means there are bugs, there are quirks, and things are not perfect. If something isn't working up to your standards, or at all, open an issue with the details needed to reproduce it. Useful, direct feedback helps us fix things faster.

## What You Get

- Direct messages, end-to-end encrypted, with photos, files, and replies.
- Offline delivery through an Offline Inbox.
- Channels for groups and communities.
- Experimental voice calls and voice messages.
- Chess, Tic-Tac-Toe, and Four in a Row.
- Light and dark modes, color themes, and adjustable text size.

## Install

Download it from [ratspeak.org/download.html](https://ratspeak.org/download.html).
For help, see the [docs](https://docs.ratspeak.org/docs/getting-started/install-and-platform-setup).

## Build From Source

Ratspeak needs Ratspeak Core's host running; build it from
[ratspeak-core](https://github.com/ratspeak/ratspeak-core). The full guide is
[Building from Source](https://docs.ratspeak.org/docs/reference/building-from-source).

```bash
mkdir ratspeak-src && cd ratspeak-src
git clone https://github.com/ratspeak/rsReticulum
git clone https://github.com/ratspeak/rsLXMF
git clone https://github.com/ratspeak/rsLXST
git clone https://github.com/ratspeak/lrgp-rs
git clone https://github.com/ratspeak/ratspeak-core
git clone https://github.com/ratspeak/Ratspeak

cd Ratspeak/src-tauri
cargo tauri dev
```

`RATSPEAK_DATA_DIR` chooses the profile. To reproduce a release, see
[Source packaging](docs/source-packaging.md).

## Voice (experimental)

Voice calls run on [rsLXST](https://github.com/ratspeak/rsLXST), a Rust port of
[LXST](https://github.com/markqvist/LXST), directly between devices, with no
servers or relays. Only contacts and nearby peers can call you, and blocked
callers can't ring. Expect rough edges: call quality and audio routing are
still changing.

## License

Ratspeak is licensed under the [Reticulum License](LICENSE), Copyright (c) 2026
Ratspeak LLC. It is built on rsReticulum and rsLXMF, ports of Mark Qvist's
reference implementations of Reticulum and LXMF that carry his copyright under
the same license, and on rsLXST, a port of LXST used under a separate
non-commercial license from its author, so builds that include voice are
non-commercial. The notices are in [NOTICE](NOTICE) and in the app under
Settings → Policies and support → Licenses.
